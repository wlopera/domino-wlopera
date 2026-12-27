'use strict';

/**
 * GeminiGuard — Controlador centralizado de cuota Gemini AI para Dominó WLOPERA v2.
 *
 * Responsabilidades:
 * 1. Cupo rotativo estricto de 2 plazas simultáneas para mesas GUEST.
 *    - Mesas #3+ juegan con motor táctico local N4 y reciben notificación clara.
 *    - Al finalizar o expirar una mesa con plaza (< 2 activas), promueve automáticamente
 *      a la siguiente mesa activa en espera (FIFO) y la notifica.
 * 2. Detección automática de cuota agotada (HTTP 429 / RESOURCE_EXHAUSTED):
 *    - Apaga Gemini globalmente (`gemini_enabled = false` en SQLite y memoria).
 *    - Notifica a todas las mesas activas.
 *    - Registra evento `GEMINI_QUOTA_EXHAUSTED` en `security_events`.
 *    - Dispara alerta en tiempo real al SUPER_ADMIN (y Telegram si está configurado).
 * 3. Control manual prioritario para SUPER_ADMIN (`setGeminiManual`).
 */

const { obtenerDB } = require('../db/sqlite');

const MAX_PLAZAS_GUEST = 2;

const MENSAJES = Object.freeze({
  ACTIVA: 'IA avanzada activa en tu mesa.',
  PROMOVIDA: 'IA avanzada activada en tu mesa.',
  ALTA_DEMANDA: 'Alta demanda: jugando con motor táctico local.',
  CUOTA_429: 'Cuota de IA agotada temporalmente: jugando con motor táctico local.',
  DESACTIVADA_MANUAL: 'IA avanzada desactivada: jugando con motor táctico local.',
});

// Estado en memoria del cupo rotativo
const plazasActivas = new Map(); // tableId -> { tableId, notify, acquiredAt }
const colaEspera = [];           // Array<{ tableId, notify, requestedAt }>
const listenersAlertaAdmin = new Set();

let geminiHabilitadoCache = null; // boolean | null (null => leer de SQLite)
let motivoDeshabilitado = null;   // null | 'QUOTA_429' | 'MANUAL_DISABLED'
let ultimoEvento429At = null;
let ioRef = null;

function normalizarTableId(tableId) {
  return String(tableId || '').trim();
}

function leerGeminiEnabledDeDB(dbOpcional) {
  try {
    const db = dbOpcional || obtenerDB();
    const row = db
      .prepare("SELECT value FROM app_settings WHERE key = 'gemini_enabled' LIMIT 1")
      .get();
    if (!row) return true;
    return String(row.value).trim().toLowerCase() !== 'false';
  } catch {
    return true;
  }
}

function guardarGeminiEnabledEnDB(enabled, dbOpcional) {
  const db = dbOpcional || obtenerDB();
  const valor = enabled ? 'true' : 'false';
  db.prepare(`
    INSERT INTO app_settings (key, value, updated_at)
    VALUES ('gemini_enabled', ?, CURRENT_TIMESTAMP)
    ON CONFLICT(key) DO UPDATE SET
      value = excluded.value,
      updated_at = CURRENT_TIMESTAMP
  `).run(valor);
}

function registrarEventoSeguridad(eventType, severity, details, dbOpcional) {
  try {
    const db = dbOpcional || obtenerDB();
    db.prepare(`
      INSERT INTO security_events (event_type, severity, client_ip, details_json)
      VALUES (?, ?, '', ?)
    `).run(eventType, severity, JSON.stringify(details || {}));
  } catch (err) {
    console.error('[GeminiGuard] Error registrando security_events:', err.message);
  }
}

function estaGeminiHabilitadoGlobal(dbOpcional) {
  if (dbOpcional) {
    // Cuando se inyecta una DB específica (ej. tests), sincronizar si aún no se cargó
    if (geminiHabilitadoCache === null) {
      geminiHabilitadoCache = leerGeminiEnabledDeDB(dbOpcional);
    }
    return geminiHabilitadoCache;
  }
  if (geminiHabilitadoCache === null) {
    geminiHabilitadoCache = leerGeminiEnabledDeDB();
  }
  return geminiHabilitadoCache;
}

function sincronizarDesdeDB(dbOpcional) {
  geminiHabilitadoCache = leerGeminiEnabledDeDB(dbOpcional);
  if (geminiHabilitadoCache) {
    motivoDeshabilitado = null;
  }
  return geminiHabilitadoCache;
}

function vincularIoGeminiGuard(io) {
  ioRef = io || null;
}

function registrarListenerAlertaSuperAdmin(fn) {
  if (typeof fn !== 'function') return () => {};
  listenersAlertaAdmin.add(fn);
  return () => listenersAlertaAdmin.delete(fn);
}

function notificarMesa(entry, payload) {
  if (!entry || typeof entry.notify !== 'function') return;
  try {
    entry.notify(payload);
  } catch {
    // noop: evitar que un error de socket rompa la rotación
  }
}

function construirPayloadEstado({ granted, reason, message, promoted = false, queuePosition = null }) {
  return {
    granted: Boolean(granted),
    mode: granted ? 'GEMINI' : 'LOCAL',
    reason,
    promoted: Boolean(promoted),
    message,
    geminiEnabled: Boolean(geminiHabilitadoCache),
    activeSlots: plazasActivas.size,
    maxSlots: MAX_PLAZAS_GUEST,
    waitingCount: colaEspera.length,
    queuePosition,
    timestamp: new Date().toISOString(),
  };
}

function eliminarDeCola(tableId) {
  const idx = colaEspera.findIndex((item) => item.tableId === tableId);
  if (idx !== -1) {
    const [removed] = colaEspera.splice(idx, 1);
    return removed;
  }
  return null;
}

function promoverDesdeCola(reason = 'PROMOTED') {
  const promovidas = [];
  if (!geminiHabilitadoCache) return promovidas;

  while (plazasActivas.size < MAX_PLAZAS_GUEST && colaEspera.length > 0) {
    const siguiente = colaEspera.shift();
    if (!siguiente) break;

    const entry = {
      tableId: siguiente.tableId,
      notify: siguiente.notify,
      acquiredAt: Date.now(),
    };
    plazasActivas.set(siguiente.tableId, entry);
    promovidas.push(entry);
  }

  for (let i = 0; i < promovidas.length; i += 1) {
    const entry = promovidas[i];
    const payload = construirPayloadEstado({
      granted: true,
      reason,
      promoted: true,
      message: MENSAJES.PROMOVIDA,
      queuePosition: null,
    });
    notificarMesa(entry, payload);
  }

  return promovidas;
}

/**
 * Solicita una plaza Gemini para una mesa GUEST activa.
 * Si hay < 2 plazas ocupadas y Gemini está activo, la otorga; de lo contrario,
 * encola la mesa en modo táctico local.
 */
function solicitarPlazaGemini(tableIdRaw, opciones = {}) {
  const tableId = normalizarTableId(tableIdRaw);
  const { notify = null, dbOpcional = null } = opciones;

  if (!tableId) {
    return construirPayloadEstado({
      granted: false,
      reason: 'INVALID_TABLE',
      message: MENSAJES.ALTA_DEMANDA,
    });
  }

  const habilitado = estaGeminiHabilitadoGlobal(dbOpcional);

  // Si ya tenía plaza activa
  if (plazasActivas.has(tableId)) {
    const actual = plazasActivas.get(tableId);
    if (typeof notify === 'function') actual.notify = notify;
    if (habilitado) {
      return construirPayloadEstado({
        granted: true,
        reason: 'ACTIVE_SLOT',
        message: MENSAJES.ACTIVA,
      });
    }
    // Si Gemini fue apagado mientras tanto, mover a cola
    plazasActivas.delete(tableId);
    colaEspera.unshift({ tableId, notify: actual.notify, requestedAt: Date.now() });
  }

  // Si Gemini está deshabilitado globalmente (por 429 o por toggle manual)
  if (!habilitado) {
    const existenteCola = colaEspera.find((item) => item.tableId === tableId);
    if (existenteCola) {
      if (typeof notify === 'function') existenteCola.notify = notify;
    } else {
      colaEspera.push({ tableId, notify, requestedAt: Date.now() });
    }
    const pos = colaEspera.findIndex((item) => item.tableId === tableId) + 1;
    const reason = motivoDeshabilitado === 'QUOTA_429' ? 'QUOTA_429' : 'GEMINI_DISABLED';
    const message = motivoDeshabilitado === 'QUOTA_429'
      ? MENSAJES.CUOTA_429
      : MENSAJES.DESACTIVADA_MANUAL;
    return construirPayloadEstado({
      granted: false,
      reason,
      message,
      queuePosition: pos,
    });
  }

  // Gemini habilitado y hay plaza disponible (< 2)
  if (plazasActivas.size < MAX_PLAZAS_GUEST) {
    eliminarDeCola(tableId);
    plazasActivas.set(tableId, {
      tableId,
      notify,
      acquiredAt: Date.now(),
    });
    return construirPayloadEstado({
      granted: true,
      reason: 'ACTIVE_SLOT',
      message: MENSAJES.ACTIVA,
    });
  }

  // Cupo lleno (2/2): encolar en espera y jugar con motor táctico local
  const existenteCola = colaEspera.find((item) => item.tableId === tableId);
  if (existenteCola) {
    if (typeof notify === 'function') existenteCola.notify = notify;
  } else {
    colaEspera.push({ tableId, notify, requestedAt: Date.now() });
  }
  const pos = colaEspera.findIndex((item) => item.tableId === tableId) + 1;

  return construirPayloadEstado({
    granted: false,
    reason: 'HIGH_DEMAND',
    message: MENSAJES.ALTA_DEMANDA,
    queuePosition: pos,
  });
}

/**
 * Libera una plaza Gemini (al finalizar partida, abandonar o vencer gracia de 5 min)
 * y reasigna automáticamente a la siguiente mesa activa en espera si corresponde.
 */
function liberarPlazaGemini(tableIdRaw, opciones = {}) {
  const tableId = normalizarTableId(tableIdRaw);
  const { dbOpcional = null } = opciones;

  if (!tableId) {
    return {
      released: false,
      promotedTableIds: [],
      activeSlots: plazasActivas.size,
      waitingCount: colaEspera.length,
    };
  }

  const teniaPlaza = plazasActivas.delete(tableId);
  const estabaEnCola = Boolean(eliminarDeCola(tableId));

  let promovidas = [];
  if (teniaPlaza && estaGeminiHabilitadoGlobal(dbOpcional) && plazasActivas.size < MAX_PLAZAS_GUEST) {
    promovidas = promoverDesdeCola('PROMOTED');
  }

  return {
    released: teniaPlaza || estabaEnCola,
    hadSlot: teniaPlaza,
    promotedTableIds: promovidas.map((p) => p.tableId),
    activeSlots: plazasActivas.size,
    waitingCount: colaEspera.length,
  };
}

/**
 * Indica si una mesa GUEST específica posee actualmente una plaza Gemini activa.
 */
function tienePlazaGemini(tableIdRaw) {
  const tableId = normalizarTableId(tableIdRaw);
  if (!tableId || !geminiHabilitadoCache) return false;
  return plazasActivas.has(tableId);
}

/**
 * Determina si un error o respuesta fallida de Gemini corresponde a HTTP 429 / RESOURCE_EXHAUSTED.
 */
function esErrorCuota429(errOResultado) {
  if (!errOResultado) return false;
  if (typeof errOResultado === 'string') {
    return /\b429\b/i.test(errOResultado) || /RESOURCE_EXHAUSTED/i.test(errOResultado);
  }
  if (errOResultado.cuotaAgotada === true) return true;
  if (Number(errOResultado.httpStatus) === 429) return true;

  const texto = String(errOResultado.error || errOResultado.message || '');
  if (/\b429\b/i.test(texto) || /RESOURCE_EXHAUSTED/i.test(texto)) {
    return true;
  }

  if (Array.isArray(errOResultado.intentosFallidos)) {
    return errOResultado.intentosFallidos.some(
      (it) => it && (Number(it.httpStatus) === 429 || /\b429\b|RESOURCE_EXHAUSTED/i.test(String(it.error || ''))),
    );
  }

  return false;
}

function enviarAlertaTelegramOpcional(texto) {
  const botToken = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (!botToken || !chatId || typeof fetch !== 'function') return;

  fetch(`https://api.telegram.org/bot${encodeURIComponent(botToken)}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: chatId,
      text: texto,
    }),
  }).catch(() => {
    // noop: alerta opcional no bloqueante
  });
}

function emitirAlertaSuperAdmin(alerta, ioOpcional = null) {
  for (const fn of listenersAlertaAdmin) {
    try {
      fn(alerta);
    } catch {
      // noop
    }
  }

  const io = ioOpcional || ioRef;
  if (io && io.sockets && io.sockets.sockets) {
    for (const sock of io.sockets.sockets.values()) {
      if (sock && (sock.role === 'SUPER_ADMIN' || (sock.authV2 && sock.authV2.role === 'SUPER_ADMIN'))) {
        try {
          sock.emit('admin_security_alert', alerta);
        } catch {
          // noop
        }
      }
    }
  }
}

/**
 * Reporta un error de cuota agotada (HTTP 429 / RESOURCE_EXHAUSTED):
 * - Apaga Gemini globalmente en SQLite y memoria.
 * - Mueve las mesas con plaza a espera y notifica a todas las mesas activas.
 * - Registra el evento en `security_events` y alerta al SUPER_ADMIN.
 */
function reportarErrorCuota429(opciones = {}) {
  const {
    tableId = null,
    detalle = 'HTTP 429 RESOURCE_EXHAUSTED',
    model = null,
    httpStatus = 429,
    dbOpcional = null,
    io = null,
  } = opciones;

  geminiHabilitadoCache = false;
  motivoDeshabilitado = 'QUOTA_429';
  ultimoEvento429At = new Date().toISOString();

  try {
    guardarGeminiEnabledEnDB(false, dbOpcional);
  } catch (err) {
    console.error('[GeminiGuard] Error persistiendo gemini_enabled=false:', err.message);
  }

  // Conservar mesas activas al frente de la cola para que puedan promocionarse si SUPER_ADMIN reactiva
  const activasPrevias = Array.from(plazasActivas.values());
  plazasActivas.clear();

  for (let i = activasPrevias.length - 1; i >= 0; i -= 1) {
    const entry = activasPrevias[i];
    if (!colaEspera.some((c) => c.tableId === entry.tableId)) {
      colaEspera.unshift({
        tableId: entry.tableId,
        notify: entry.notify,
        requestedAt: entry.acquiredAt || Date.now(),
      });
    }
  }

  // Notificar a todas las mesas activas (las que tenían plaza y las que esperaban)
  const notificadas = [];
  for (let i = 0; i < colaEspera.length; i += 1) {
    const item = colaEspera[i];
    const payload = construirPayloadEstado({
      granted: false,
      reason: 'QUOTA_429',
      message: MENSAJES.CUOTA_429,
      queuePosition: i + 1,
    });
    notificarMesa(item, payload);
    notificadas.push(item.tableId);
  }

  const detallesEvento = {
    tableId,
    model,
    httpStatus,
    detalle: String(detalle || 'HTTP 429 RESOURCE_EXHAUSTED'),
    notifiedTables: notificadas.length,
  };

  registrarEventoSeguridad('GEMINI_QUOTA_EXHAUSTED', 'HIGH', detallesEvento, dbOpcional);

  const alerta = {
    type: 'GEMINI_QUOTA_EXHAUSTED',
    severity: 'HIGH',
    title: 'Cuota de Gemini AI agotada (HTTP 429)',
    message: 'Gemini fue desactivado automáticamente. Todas las mesas GUEST pasaron a motor táctico local N4.',
    details: detallesEvento,
    timestamp: ultimoEvento429At,
  };

  emitirAlertaSuperAdmin(alerta, io);
  enviarAlertaTelegramOpcional(
    `⚠️ Dominó WLOPERA v2: Cuota Gemini agotada (429). Gemini desactivado globalmente. Mesas notificadas: ${notificadas.length}.`,
  );

  return {
    ok: true,
    geminiEnabled: false,
    reason: 'QUOTA_429',
    notifiedCount: notificadas.length,
    alerta,
  };
}

/**
 * Control manual prioritario para SUPER_ADMIN: activa o desactiva Gemini globalmente.
 */
function setGeminiManual(enabled, opciones = {}) {
  const { actor = 'SUPER_ADMIN', dbOpcional = null } = opciones;
  const nuevoEstado = Boolean(enabled);

  geminiHabilitadoCache = nuevoEstado;
  motivoDeshabilitado = nuevoEstado ? null : 'MANUAL_DISABLED';

  guardarGeminiEnabledEnDB(nuevoEstado, dbOpcional);

  const promovidas = [];
  const degradadas = [];

  if (!nuevoEstado) {
    const activasPrevias = Array.from(plazasActivas.values());
    plazasActivas.clear();

    for (let i = activasPrevias.length - 1; i >= 0; i -= 1) {
      const entry = activasPrevias[i];
      if (!colaEspera.some((c) => c.tableId === entry.tableId)) {
        colaEspera.unshift({
          tableId: entry.tableId,
          notify: entry.notify,
          requestedAt: entry.acquiredAt || Date.now(),
        });
      }
      degradadas.push(entry.tableId);
    }

    for (let i = 0; i < colaEspera.length; i += 1) {
      const item = colaEspera[i];
      const payload = construirPayloadEstado({
        granted: false,
        reason: 'MANUAL_DISABLED',
        message: MENSAJES.DESACTIVADA_MANUAL,
        queuePosition: i + 1,
      });
      notificarMesa(item, payload);
    }
  } else {
    // Reactivación manual: promover hasta 2 mesas en espera y actualizar estado a las restantes
    const recienPromovidas = promoverDesdeCola('MANUAL_ENABLED');
    for (let i = 0; i < recienPromovidas.length; i += 1) {
      promovidas.push(recienPromovidas[i].tableId);
    }

    for (let i = 0; i < colaEspera.length; i += 1) {
      const item = colaEspera[i];
      const payload = construirPayloadEstado({
        granted: false,
        reason: 'HIGH_DEMAND',
        message: MENSAJES.ALTA_DEMANDA,
        queuePosition: i + 1,
      });
      notificarMesa(item, payload);
    }
  }

  registrarEventoSeguridad(
    'GEMINI_MANUAL_TOGGLE',
    'INFO',
    {
      actor,
      geminiEnabled: nuevoEstado,
      promotedTables: promovidas.length,
      demotedTables: degradadas.length,
    },
    dbOpcional,
  );

  return {
    ok: true,
    geminiEnabled: nuevoEstado,
    promotedTableIds: promovidas,
    demotedTableIds: degradadas,
    estado: obtenerEstadoGeminiGuard(dbOpcional),
  };
}

/**
 * Devuelve un snapshot completo del estado actual de GeminiGuard.
 */
function obtenerEstadoGeminiGuard(dbOpcional = null) {
  const enabled = estaGeminiHabilitadoGlobal(dbOpcional);
  return {
    geminiEnabled: enabled,
    disabledReason: enabled ? null : motivoDeshabilitado,
    maxSlots: MAX_PLAZAS_GUEST,
    activeSlots: plazasActivas.size,
    waitingCount: colaEspera.length,
    activeTables: Array.from(plazasActivas.keys()),
    waitingTables: colaEspera.map((c) => c.tableId),
    lastQuotaErrorAt: ultimoEvento429At,
  };
}

/**
 * Limpia el estado en memoria de GeminiGuard (uso en pruebas automatizadas o reinicio limpio).
 */
function resetearEstadoGeminiGuard(dbOpcional = null) {
  plazasActivas.clear();
  colaEspera.length = 0;
  listenersAlertaAdmin.clear();
  geminiHabilitadoCache = null;
  motivoDeshabilitado = null;
  ultimoEvento429At = null;
  if (dbOpcional) {
    sincronizarDesdeDB(dbOpcional);
  }
}

module.exports = {
  MAX_PLAZAS_GUEST,
  MENSAJES,
  solicitarPlazaGemini,
  liberarPlazaGemini,
  reportarErrorCuota429,
  setGeminiManual,
  obtenerEstadoGeminiGuard,
  tienePlazaGemini,
  estaGeminiHabilitadoGlobal,
  sincronizarDesdeDB,
  esErrorCuota429,
  vincularIoGeminiGuard,
  registrarListenerAlertaSuperAdmin,
  resetearEstadoGeminiGuard,
};
