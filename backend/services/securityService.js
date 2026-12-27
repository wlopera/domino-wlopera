'use strict';

/**
 * SecurityService — Arquitectura de Seguridad Activa en 6 Capas para Dominó WLOPERA v2.
 *
 * Capas gestionadas:
 * 1. Zero Trust / Bloqueo Público (503 en rutas públicas cuando Nivel A está activo).
 * 2. Tope global de 16 sockets simultáneos + verificación de IP bloqueada en Socket.IO.
 * 3. Extracción de IP real (`trust proxy` + `CF-Connecting-IP` / `X-Forwarded-For`),
 *    rate limiting y auto-blacklist en SQLite (`blocked_ips`):
 *    - >= 5 intentos fallidos de login Admin en 15 min
 *    - >= 10 consultas con tokens inválidos/expirados/agotados/revocados en 1 min
 *    - Nunca autobloquea `127.0.0.1` / `::1` por ausencia de cabeceras de proxy.
 * 4. Cabeceras HTTP de endurecimiento (`X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`,
 *    `Referrer-Policy: no-referrer`), CORS estricto y anti-flood en Socket.IO.
 * 5. Detector de anomalías + emisión en tiempo real `admin_security_alert` al `SUPER_ADMIN`
 *    (+ notificación opcional por Telegram).
 * 6. Kill Switch en 2 niveles:
 *    - Nivel A (`lock_public`): expulsa sockets GUEST, bloquea rutas públicas con 503 y mantiene
 *      vivo al `SUPER_ADMIN`.
 *    - Nivel B (`shutdown`): cierre limpio de Socket.IO, HTTP, SQLite (`cerrarDB()`) y Node.js.
 */

const { obtenerDB, cerrarDB } = require('../db/sqlite');

const MAX_SOCKETS_GLOBAL = 16;

const UMBRALES_SEGURIDAD = Object.freeze({
  ADMIN_LOGIN_MAX: 5,
  ADMIN_LOGIN_WINDOW_MS: 15 * 60 * 1000, // 15 minutos
  INVALID_INVITE_MAX: 10,
  INVALID_INVITE_WINDOW_MS: 60 * 1000,   // 1 minuto
  SOCKET_FLOOD_MAX: Number(process.env.SOCKET_FLOOD_MAX) || 30,
  SOCKET_FLOOD_WINDOW_MS: Number(process.env.SOCKET_FLOOD_WINDOW_MS) || 2000,
});

const ROOM_SUPER_ADMIN_ALERTS = 'v2_super_admin_alerts';

// Estado en memoria (ventanas deslizantes, caché de acceso público y referencia IO)
const ventanasAdminLogin = new Map();    // ip -> number[] (timestamps ms)
const ventanasInvalidInvite = new Map(); // ip -> number[] (timestamps ms)

let publicAccessEnabledCache = null; // boolean | null
let ioRef = null;

/**
 * Normaliza una IP (elimina prefijo IPv4-mapped IPv6 `::ffff:`).
 * @param {string} raw
 * @returns {string}
 */
function normalizarIp(raw) {
  const texto = String(raw || '').trim();
  if (!texto) return '';
  if (texto.startsWith('::ffff:')) {
    return texto.slice(7);
  }
  return texto;
}

/**
 * Indica si la IP corresponde a loopback local (`127.0.0.1`, `::1`, `localhost`).
 * @param {string} ip
 * @returns {boolean}
 */
function esIpLocal(ip) {
  const norm = normalizarIp(ip).toLowerCase();
  return norm === '127.0.0.1' || norm === '::1' || norm === 'localhost';
}

/**
 * Extrae la IP real detrás de Cloudflare Tunnel o proxy inverso (`trust proxy = 1`).
 * Prioridad: `CF-Connecting-IP` -> primer valor de `X-Forwarded-For` -> `req.ip` / socket address.
 * @param {object} reqOrSocket
 * @returns {string}
 */
function extraerIpReal(reqOrSocket) {
  if (!reqOrSocket) return '';

  const headers =
    (reqOrSocket.headers) ||
    (reqOrSocket.handshake && reqOrSocket.handshake.headers) ||
    {};

  const cfIp = headers['cf-connecting-ip'];
  if (typeof cfIp === 'string' && cfIp.trim()) {
    return normalizarIp(cfIp.trim());
  }

  const xff = headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff.trim()) {
    const primera = xff.split(',')[0].trim();
    if (primera) return normalizarIp(primera);
  }

  if (typeof reqOrSocket.ip === 'string' && reqOrSocket.ip.trim()) {
    return normalizarIp(reqOrSocket.ip);
  }

  if (reqOrSocket.handshake && typeof reqOrSocket.handshake.address === 'string') {
    return normalizarIp(reqOrSocket.handshake.address);
  }

  if (reqOrSocket.socket && typeof reqOrSocket.socket.remoteAddress === 'string') {
    return normalizarIp(reqOrSocket.socket.remoteAddress);
  }

  return '';
}

function vincularIoSeguridad(io) {
  ioRef = io || null;
}

function leerPublicAccessDeDB(dbOpcional) {
  try {
    const db = dbOpcional || obtenerDB();
    const row = db
      .prepare("SELECT value FROM app_settings WHERE key = 'public_access_enabled' LIMIT 1")
      .get();
    if (!row) return true;
    return String(row.value).trim().toLowerCase() !== 'false';
  } catch {
    return true;
  }
}

function guardarPublicAccessEnDB(enabled, dbOpcional) {
  const db = dbOpcional || obtenerDB();
  const valor = enabled ? 'true' : 'false';
  db.prepare(`
    INSERT INTO app_settings (key, value, updated_at)
    VALUES ('public_access_enabled', ?, CURRENT_TIMESTAMP)
    ON CONFLICT(key) DO UPDATE SET
      value = excluded.value,
      updated_at = CURRENT_TIMESTAMP
  `).run(valor);
}

function sincronizarSeguridadDesdeDB(dbOpcional) {
  publicAccessEnabledCache = leerPublicAccessDeDB(dbOpcional);
  return publicAccessEnabledCache;
}

function estaAccesoPublicoHabilitado(dbOpcional) {
  if (dbOpcional) {
    return leerPublicAccessDeDB(dbOpcional);
  }
  if (publicAccessEnabledCache === null) {
    publicAccessEnabledCache = leerPublicAccessDeDB();
  }
  return publicAccessEnabledCache;
}

/**
 * Registra un evento en la tabla `security_events` de SQLite.
 */
function registrarEventoSeguridad({
  eventType,
  severity = 'INFO',
  clientIp = '',
  details = {},
  dbOpcional = null,
}) {
  try {
    const db = dbOpcional || obtenerDB();
    const res = db.prepare(`
      INSERT INTO security_events (event_type, severity, client_ip, details_json)
      VALUES (?, ?, ?, ?)
    `).run(
      String(eventType || 'SECURITY_EVENT'),
      ['INFO', 'WARN', 'HIGH', 'CRITICAL'].includes(severity) ? severity : 'INFO',
      normalizarIp(clientIp),
      JSON.stringify(details || {}),
    );
    return Number(res.lastInsertRowid);
  } catch (err) {
    console.error('[SecurityService] Error registrando security_events:', err.message);
    return null;
  }
}

/**
 * Envía alerta opcional a Telegram si `TELEGRAM_BOT_TOKEN` y `TELEGRAM_CHAT_ID` están configurados.
 */
function notificarTelegramOpcional(alerta) {
  const botToken = process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_BOT_TOKEN.trim();
  const chatId = process.env.TELEGRAM_CHAT_ID && process.env.TELEGRAM_CHAT_ID.trim();
  if (!botToken || !chatId || typeof fetch !== 'function') return;

  const texto = [
    `[Dominó WLOPERA v2] Alerta de Seguridad (${alerta.severity || 'HIGH'})`,
    `Evento: ${alerta.eventType || 'ANOMALY'}`,
    alerta.clientIp ? `IP: ${alerta.clientIp}` : null,
    alerta.message ? `Detalle: ${alerta.message}` : null,
  ].filter(Boolean).join('\n');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000);

  fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: chatId, text: texto }),
    signal: controller.signal,
  })
    .catch(() => {
      // Silencioso: nunca interrumpir el flujo por fallo de red hacia Telegram
    })
    .finally(() => clearTimeout(timer));
}

/**
 * Emite `admin_security_alert` en tiempo real a todos los sockets SUPER_ADMIN conectados.
 */
function emitirAlertaSuperAdmin(alerta, { io = null } = {}) {
  const ioObjetivo = io || ioRef;
  const payload = {
    id: `sec_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    eventType: alerta.eventType || 'SECURITY_ALERT',
    severity: alerta.severity || 'HIGH',
    clientIp: normalizarIp(alerta.clientIp || ''),
    attemptsCount: typeof alerta.attemptsCount === 'number' ? alerta.attemptsCount : null,
    message: alerta.message || 'Anomalía de seguridad detectada en el servidor.',
    details: alerta.details || {},
    publicAccessEnabled: estaAccesoPublicoHabilitado(),
    timestamp: new Date().toISOString(),
  };

  if (ioObjetivo && ioObjetivo.sockets && ioObjetivo.sockets.sockets) {
    for (const sock of ioObjetivo.sockets.sockets.values()) {
      if (sock.role === 'SUPER_ADMIN') {
        try {
          sock.emit('admin_security_alert', payload);
        } catch {
          // noop
        }
      }
    }
  }

  notificarTelegramOpcional(payload);
  return payload;
}

/**
 * Verifica si una IP está bloqueada en la tabla `blocked_ips`.
 */
function estaIpBloqueada(ipRaw, dbOpcional) {
  const ip = normalizarIp(ipRaw);
  if (!ip) return false;
  try {
    const db = dbOpcional || obtenerDB();
    const row = db
      .prepare('SELECT ip, reason, attempts_count, blocked_at FROM blocked_ips WHERE ip = ? LIMIT 1')
      .get(ip);
    return Boolean(row);
  } catch {
    return false;
  }
}

/**
 * Inserta o actualiza una IP en `blocked_ips`, registra el evento y alerta al SUPER_ADMIN.
 */
function bloquearIp(ipRaw, {
  reason = 'AUTO_BLACKLIST',
  attemptsCount = 1,
  dbOpcional = null,
  io = null,
  emitirAlerta = true,
} = {}) {
  const ip = normalizarIp(ipRaw);
  if (!ip) return { ok: false, skipped: true, reason: 'IP_VACIA' };

  const db = dbOpcional || obtenerDB();
  db.prepare(`
    INSERT INTO blocked_ips (ip, reason, attempts_count, blocked_at)
    VALUES (?, ?, ?, CURRENT_TIMESTAMP)
    ON CONFLICT(ip) DO UPDATE SET
      reason = excluded.reason,
      attempts_count = excluded.attempts_count,
      blocked_at = CURRENT_TIMESTAMP
  `).run(ip, String(reason), Number(attemptsCount) || 1);

  registrarEventoSeguridad({
    eventType: 'IP_BLOCKED',
    severity: 'HIGH',
    clientIp: ip,
    details: { reason, attemptsCount },
    dbOpcional: db,
  });

  if (emitirAlerta) {
    emitirAlertaSuperAdmin({
      eventType: 'IP_BLOCKED',
      severity: 'HIGH',
      clientIp: ip,
      attemptsCount,
      message: `IP ${ip} bloqueada automáticamente (${reason}, ${attemptsCount} intentos).`,
      details: { reason, attemptsCount },
    }, { io });
  }

  return { ok: true, ip, reason, attemptsCount };
}

function desbloquearIp(ipRaw, dbOpcional) {
  const ip = normalizarIp(ipRaw);
  if (!ip) return { ok: false, deleted: 0 };
  const db = dbOpcional || obtenerDB();
  const res = db.prepare('DELETE FROM blocked_ips WHERE ip = ?').run(ip);
  ventanasAdminLogin.delete(ip);
  ventanasInvalidInvite.delete(ip);
  return { ok: true, ip, deleted: Number(res.changes || 0) };
}

function listarIpsBloqueadas(dbOpcional) {
  const db = dbOpcional || obtenerDB();
  return db
    .prepare('SELECT ip, reason, attempts_count, blocked_at FROM blocked_ips ORDER BY blocked_at DESC')
    .all();
}

function limpiarIpsBloqueadas(dbOpcional) {
  const db = dbOpcional || obtenerDB();
  const res = db.prepare('DELETE FROM blocked_ips').run();
  ventanasAdminLogin.clear();
  ventanasInvalidInvite.clear();
  return { ok: true, deletedCount: Number(res.changes || 0) };
}

function listarEventosSeguridad(limit = 50, dbOpcional) {
  const db = dbOpcional || obtenerDB();
  const tope = Math.max(1, Math.min(200, Number(limit) || 50));
  return db
    .prepare(`
      SELECT id, event_type, severity, client_ip, details_json, created_at
      FROM security_events
      ORDER BY id DESC
      LIMIT ?
    `)
    .all(tope);
}

function limpiarEventosSeguridad(dbOpcional) {
  const db = dbOpcional || obtenerDB();
  const res = db.prepare('DELETE FROM security_events').run();
  return { ok: true, deletedCount: Number(res.changes || 0) };
}

/**
 * Registra un intento fallido en ventana deslizante y aplica auto-blacklist si supera el umbral.
 * Tipos soportados: `'ADMIN_LOGIN'` (>= 5 en 15 min) y `'INVALID_INVITE'` (>= 10 en 1 min).
 * Nunca autobloquea `127.0.0.1` / `::1` para evitar auto-bloqueos locales sin cabeceras proxy.
 */
function registrarIntentoFallido(ipRaw, tipo, {
  detalle = '',
  dbOpcional = null,
  io = null,
  ahoraMs = Date.now(),
} = {}) {
  const ip = normalizarIp(ipRaw);
  if (!ip) {
    return { blocked: false, count: 0, localProtected: false };
  }

  const esAdminLogin = tipo === 'ADMIN_LOGIN';
  const mapa = esAdminLogin ? ventanasAdminLogin : ventanasInvalidInvite;
  const maxIntentos = esAdminLogin
    ? UMBRALES_SEGURIDAD.ADMIN_LOGIN_MAX
    : UMBRALES_SEGURIDAD.INVALID_INVITE_MAX;
  const ventanaMs = esAdminLogin
    ? UMBRALES_SEGURIDAD.ADMIN_LOGIN_WINDOW_MS
    : UMBRALES_SEGURIDAD.INVALID_INVITE_WINDOW_MS;

  const historial = (mapa.get(ip) || []).filter((ts) => (ahoraMs - ts) <= ventanaMs);
  historial.push(ahoraMs);
  mapa.set(ip, historial);

  const count = historial.length;

  // Protección obligatoria: nunca autobloquear loopback local por falta de proxy headers
  if (esIpLocal(ip)) {
    if (count >= maxIntentos) {
      registrarEventoSeguridad({
        eventType: esAdminLogin ? 'ADMIN_LOGIN_FAIL_LOCAL' : 'INVALID_INVITE_LOCAL',
        severity: 'WARN',
        clientIp: ip,
        details: { count, detalle, localProtected: true },
        dbOpcional,
      });
    }
    return { blocked: false, count, localProtected: true };
  }

  if (count >= maxIntentos) {
    const reason = esAdminLogin
      ? 'ADMIN_LOGIN_BRUTE_FORCE'
      : 'INVALID_INVITE_SCAN';
    bloquearIp(ip, {
      reason,
      attemptsCount: count,
      dbOpcional,
      io,
      emitirAlerta: true,
    });
    mapa.delete(ip);
    return { blocked: true, count, reason, localProtected: false };
  }

  return { blocked: false, count, localProtected: false };
}

function limpiarIntentosExitosos(ipRaw, tipo = 'ADMIN_LOGIN') {
  const ip = normalizarIp(ipRaw);
  if (!ip) return;
  if (tipo === 'ADMIN_LOGIN') {
    ventanasAdminLogin.delete(ip);
  } else {
    ventanasInvalidInvite.delete(ip);
  }
}

/**
 * Middleware Express: rechaza con 403 inmediato cualquier IP presente en `blocked_ips`.
 */
function middlewareBloqueoIp({ dbOpcional = null } = {}) {
  return (req, res, next) => {
    const ip = extraerIpReal(req);
    if (ip && !esIpLocal(ip) && estaIpBloqueada(ip, dbOpcional)) {
      return res.status(403).json({
        ok: false,
        code: 'IP_BLOCKED',
        error: 'Acceso bloqueado por política de seguridad',
      });
    }
    return next();
  };
}

/**
 * Middleware Express: bloquea rutas públicas/invitados con 503 cuando Nivel A está activo.
 */
function middlewareAccesoPublico({ dbOpcional = null } = {}) {
  return (req, res, next) => {
    if (!estaAccesoPublicoHabilitado(dbOpcional)) {
      return res.status(503).json({
        ok: false,
        code: 'PUBLIC_ACCESS_LOCKED',
        error: 'Acceso público pausado temporalmente por el administrador.',
      });
    }
    return next();
  };
}

/**
 * Middleware Express: inyecta cabeceras de endurecimiento HTTP (Capa 4).
 */
function middlewareCabecerasSeguridad() {
  return (req, res, next) => {
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-XSS-Protection', '0');
    res.setHeader('Permissions-Policy', 'geolocation=(), microphone=(), camera=()');
    return next();
  };
}

/**
 * Construye lista de orígenes permitidos y opciones CORS estrictas (Capa 4).
 */
function obtenerOrigenesPermitidos() {
  const port = String(process.env.PORT || 3001).trim();
  const base = new Set([
    `http://localhost:${port}`,
    `http://127.0.0.1:${port}`,
    'http://localhost:5173',
    'http://127.0.0.1:5173',
  ]);

  const extrasRaw = [
    process.env.TUNNEL_ORIGIN || '',
    process.env.ALLOWED_ORIGINS || '',
  ].join(',');

  extrasRaw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .forEach((origin) => base.add(origin.replace(/\/+$/, '')));

  return base;
}

function esOrigenPermitido(origin) {
  // Peticiones same-origin o clientes sin cabecera Origin (curl, mobile apps, Node tests)
  if (!origin) return true;
  const limpio = String(origin).trim().replace(/\/+$/, '');
  const permitidos = obtenerOrigenesPermitidos();
  if (permitidos.has(limpio)) return true;

  // Permitir dominio Cloudflare Tunnel si está en modo túnel HTTPS
  if (/^https:\/\/[a-z0-9-]+\.trycloudflare\.com$/i.test(limpio)) {
    return true;
  }

  return false;
}

function crearOpcionesCors() {
  return {
    origin(origin, callback) {
      if (esOrigenPermitido(origin)) {
        return callback(null, true);
      }
      const err = new Error('Origen no permitido por política CORS');
      err.status = 403;
      return callback(err, false);
    },
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'x-auth-token', 'x-clave-bots'],
    credentials: true,
  };
}

/**
 * Middleware Express para errores de payload gigante (413) o CORS (403).
 */
function middlewareErroresSeguridad(err, req, res, next) {
  if (!err) return next();

  if (err.type === 'entity.too.large' || err.status === 413) {
    const ip = extraerIpReal(req);
    registrarEventoSeguridad({
      eventType: 'PAYLOAD_TOO_LARGE',
      severity: 'WARN',
      clientIp: ip,
      details: { path: req.originalUrl, method: req.method, limit: err.limit || null },
    });
    return res.status(413).json({
      ok: false,
      code: 'PAYLOAD_TOO_LARGE',
      error: 'El cuerpo de la solicitud excede el límite permitido.',
    });
  }

  if (err.status === 403 && /CORS/i.test(err.message || '')) {
    return res.status(403).json({
      ok: false,
      code: 'CORS_DENIED',
      error: 'Origen no permitido.',
    });
  }

  if (err.type === 'entity.parse.failed' || err.status === 400) {
    return res.status(400).json({
      ok: false,
      code: 'INVALID_JSON',
      error: 'JSON malformado.',
    });
  }

  return next(err);
}

/**
 * Valida tope global de sockets (16) y bloqueo de IP antes de completar el handshake Socket.IO.
 */
function validarConexionSocketCapas(socket, io, {
  maxSockets = MAX_SOCKETS_GLOBAL,
  dbOpcional = null,
} = {}) {
  const ip = extraerIpReal(socket);
  if (ip && !esIpLocal(ip) && estaIpBloqueada(ip, dbOpcional)) {
    return {
      ok: false,
      code: 'IP_BLOCKED',
      error: 'IP bloqueada por política de seguridad',
    };
  }

  const ioObjetivo = io || ioRef;
  const activos = ioObjetivo && ioObjetivo.sockets && ioObjetivo.sockets.sockets
    ? ioObjetivo.sockets.sockets.size
    : 0;

  if (activos >= maxSockets) {
    registrarEventoSeguridad({
      eventType: 'SOCKET_CAP_REACHED',
      severity: 'HIGH',
      clientIp: ip,
      details: { activeSockets: activos, maxSockets },
      dbOpcional,
    });
    emitirAlertaSuperAdmin({
      eventType: 'SOCKET_CAP_REACHED',
      severity: 'HIGH',
      clientIp: ip,
      attemptsCount: activos,
      message: `Tope global de ${maxSockets} sockets simultáneos alcanzado. Conexión rechazada.`,
      details: { activeSockets: activos, maxSockets },
    }, { io: ioObjetivo });

    return {
      ok: false,
      code: 'SOCKET_CAP_REACHED',
      error: `Capacidad máxima de conexiones alcanzada (${maxSockets})`,
    };
  }

  return { ok: true, ip };
}

/**
 * Instala protección anti-flood por socket (Capa 4).
 * Si un socket supera `maxEventos` dentro de `ventanaMs`, registra el evento,
 * alerta al SUPER_ADMIN y desconecta forzosamente el socket.
 */
function instalarAntiFloodSocket(socket, io, {
  maxEventos = UMBRALES_SEGURIDAD.SOCKET_FLOOD_MAX,
  ventanaMs = UMBRALES_SEGURIDAD.SOCKET_FLOOD_WINDOW_MS,
  dbOpcional = null,
} = {}) {
  const marcas = [];
  let desconectadoPorFlood = false;

  socket.use((packet, next) => {
    if (desconectadoPorFlood) {
      return next(new Error('Socket desconectado por flood'));
    }

    const ahora = Date.now();
    while (marcas.length > 0 && (ahora - marcas[0]) > ventanaMs) {
      marcas.shift();
    }
    marcas.push(ahora);

    if (marcas.length > maxEventos) {
      desconectadoPorFlood = true;
      const ip = extraerIpReal(socket);
      const eventoNombre = Array.isArray(packet) ? String(packet[0] || '') : '';

      registrarEventoSeguridad({
        eventType: 'SOCKET_FLOOD',
        severity: 'HIGH',
        clientIp: ip,
        details: {
          socketId: socket.id,
          role: socket.role || socket.tipo || 'UNKNOWN',
          event: eventoNombre,
          eventsInWindow: marcas.length,
          windowMs: ventanaMs,
        },
        dbOpcional,
      });

      emitirAlertaSuperAdmin({
        eventType: 'SOCKET_FLOOD',
        severity: 'HIGH',
        clientIp: ip,
        attemptsCount: marcas.length,
        message: `Ráfaga anormal (anti-flood) detectada en socket ${socket.id} (${marcas.length} eventos en ${ventanaMs}ms).`,
        details: { socketId: socket.id, event: eventoNombre },
      }, { io });

      try {
        socket.emit('security_flood_disconnect', {
          code: 'SOCKET_FLOOD',
          error: 'Desconectado por exceso de solicitudes.',
        });
      } catch {
        // noop
      }

      setImmediate(() => {
        try {
          socket.disconnect(true);
        } catch {
          // noop
        }
      });

      return next(new Error('Exceso de eventos (anti-flood)'));
    }

    return next();
  });
}

/**
 * Kill Switch — Nivel A: Bloqueo Público (por defecto).
 * Expulsa todos los sockets GUEST (y cualquier no-SUPER_ADMIN público), bloquea nuevas entradas
 * públicas con 503 y mantiene vivo únicamente al SUPER_ADMIN para auditoría.
 */
function activarBloqueoPublico({
  reason = 'MANUAL_SUPER_ADMIN',
  actor = 'SUPER_ADMIN',
  io = null,
  dbOpcional = null,
} = {}) {
  const ioObjetivo = io || ioRef;
  publicAccessEnabledCache = false;
  guardarPublicAccessEnDB(false, dbOpcional);

  let disconnectedCount = 0;
  if (ioObjetivo && ioObjetivo.sockets && ioObjetivo.sockets.sockets) {
    for (const sock of ioObjetivo.sockets.sockets.values()) {
      if (sock.role === 'SUPER_ADMIN') {
        try {
          sock.emit('public_access_status', {
            publicAccessEnabled: false,
            reason,
            updatedAt: new Date().toISOString(),
          });
        } catch {
          // noop
        }
        continue;
      }

      if (sock.role === 'GUEST' || sock.tipo === 'GUEST') {
        try {
          sock.emit('public_access_locked', {
            code: 'PUBLIC_ACCESS_LOCKED',
            reason,
            message: 'El administrador ha pausado el acceso público temporalmente.',
          });
          sock.disconnect(true);
          disconnectedCount += 1;
        } catch {
          // noop
        }
      }
    }
  }

  registrarEventoSeguridad({
    eventType: 'KILL_SWITCH_LEVEL_A',
    severity: 'CRITICAL',
    clientIp: '',
    details: { reason, actor, disconnectedCount },
    dbOpcional,
  });

  return {
    ok: true,
    level: 'A',
    publicAccessEnabled: false,
    disconnectedCount,
    reason,
  };
}

/**
 * Revierte el Nivel A y reabre el acceso público.
 */
function desactivarBloqueoPublico({
  actor = 'SUPER_ADMIN',
  io = null,
  dbOpcional = null,
} = {}) {
  const ioObjetivo = io || ioRef;
  publicAccessEnabledCache = true;
  guardarPublicAccessEnDB(true, dbOpcional);

  if (ioObjetivo && ioObjetivo.sockets && ioObjetivo.sockets.sockets) {
    for (const sock of ioObjetivo.sockets.sockets.values()) {
      if (sock.role === 'SUPER_ADMIN') {
        try {
          sock.emit('public_access_status', {
            publicAccessEnabled: true,
            updatedAt: new Date().toISOString(),
          });
        } catch {
          // noop
        }
      }
    }
  }

  registrarEventoSeguridad({
    eventType: 'PUBLIC_ACCESS_RESTORED',
    severity: 'INFO',
    clientIp: '',
    details: { actor },
    dbOpcional,
  });

  return {
    ok: true,
    publicAccessEnabled: true,
  };
}

/**
 * Kill Switch — Nivel B: Apagado Total Limpio.
 * Cierra Socket.IO, Express HTTP, SQLite (`cerrarDB()`) y finaliza el proceso Node.js.
 */
function ejecutarApagadoLimpio({
  reason = 'MANUAL_SHUTDOWN',
  actor = 'SUPER_ADMIN',
  io = null,
  server = null,
  dbOpcional = null,
  cerrarDbFn = cerrarDB,
  exitFn = (code) => process.exit(code),
} = {}) {
  const ioObjetivo = io || ioRef;

  registrarEventoSeguridad({
    eventType: 'KILL_SWITCH_LEVEL_B',
    severity: 'CRITICAL',
    clientIp: '',
    details: { reason, actor },
    dbOpcional,
  });

  if (ioObjetivo && ioObjetivo.sockets && ioObjetivo.sockets.sockets) {
    for (const sock of ioObjetivo.sockets.sockets.values()) {
      try {
        sock.emit('server_shutdown', {
          code: 'SERVER_SHUTDOWN',
          message: 'El servidor está ejecutando un apagado total de seguridad.',
        });
        sock.disconnect(true);
      } catch {
        // noop
      }
    }
  }

  let finalizado = false;
  const finalizar = () => {
    if (finalizado) return;
    finalizado = true;
    try {
      if (typeof cerrarDbFn === 'function') cerrarDbFn();
    } catch {
      // noop
    }
    if (typeof exitFn === 'function') {
      exitFn(0);
    }
  };

  if (ioObjetivo && typeof ioObjetivo.close === 'function') {
    try {
      ioObjetivo.close();
    } catch {
      // noop
    }
  }

  if (server && typeof server.close === 'function') {
    try {
      server.close(() => finalizar());
      if (typeof server.closeAllConnections === 'function') {
        server.closeAllConnections();
      }
      // Guardia de seguridad para no colgar si hay conexiones keep-alive
      const timer = setTimeout(finalizar, 1000);
      if (typeof timer.unref === 'function') timer.unref();
      return { ok: true, level: 'B', shuttingDown: true };
    } catch {
      finalizar();
      return { ok: true, level: 'B', shuttingDown: true };
    }
  }

  finalizar();
  return { ok: true, level: 'B', shuttingDown: true };
}

function obtenerEstadoSeguridad({ io = null, dbOpcional = null } = {}) {
  const ioObjetivo = io || ioRef;
  const activeSockets = ioObjetivo && ioObjetivo.sockets && ioObjetivo.sockets.sockets
    ? ioObjetivo.sockets.sockets.size
    : 0;

  return {
    publicAccessEnabled: estaAccesoPublicoHabilitado(dbOpcional),
    activeSockets,
    maxSockets: MAX_SOCKETS_GLOBAL,
    blockedIps: listarIpsBloqueadas(dbOpcional),
    recentEvents: listarEventosSeguridad(30, dbOpcional),
  };
}

/**
 * Reinicia contadores en memoria (exclusivo para suites de pruebas).
 */
function _resetEstadoMemoriaSeguridad() {
  ventanasAdminLogin.clear();
  ventanasInvalidInvite.clear();
  publicAccessEnabledCache = null;
}

module.exports = {
  MAX_SOCKETS_GLOBAL,
  UMBRALES_SEGURIDAD,
  ROOM_SUPER_ADMIN_ALERTS,
  normalizarIp,
  esIpLocal,
  extraerIpReal,
  vincularIoSeguridad,
  sincronizarSeguridadDesdeDB,
  estaAccesoPublicoHabilitado,
  registrarEventoSeguridad,
  emitirAlertaSuperAdmin,
  estaIpBloqueada,
  bloquearIp,
  desbloquearIp,
  listarIpsBloqueadas,
  limpiarIpsBloqueadas,
  listarEventosSeguridad,
  limpiarEventosSeguridad,
  registrarIntentoFallido,
  limpiarIntentosExitosos,
  middlewareBloqueoIp,
  middlewareAccesoPublico,
  middlewareCabecerasSeguridad,
  obtenerOrigenesPermitidos,
  esOrigenPermitido,
  crearOpcionesCors,
  middlewareErroresSeguridad,
  validarConexionSocketCapas,
  instalarAntiFloodSocket,
  activarBloqueoPublico,
  desactivarBloqueoPublico,
  ejecutarApagadoLimpio,
  obtenerEstadoSeguridad,
  _resetEstadoMemoriaSeguridad,
};
