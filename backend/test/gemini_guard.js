'use strict';

/**
 * Suite CLI obligatoria de Etapa 5 — Dominó WLOPERA v2 (`GeminiGuard`)
 * Valida:
 * 1. Cupo rotativo de 2 plazas con 5 mesas GUEST simultáneas (2 en IA + 3 en motor local).
 * 2. Reasignación automática FIFO al bajar de < 2 plazas con aviso "IA avanzada activada en tu mesa.".
 * 3. Integración en vivo con `sesionGuest.js` (3 mesas: al cerrar mesa #1, mesa #3 pasa de local -> IA).
 * 4. Simulación HTTP 429 / RESOURCE_EXHAUSTED: apaga Gemini globalmente en SQLite y memoria,
 *    notifica a todas las mesas activas, registra en `security_events` y dispara alerta a SUPER_ADMIN.
 * 5. Prioridad de toggle manual (`setGeminiManual`): reactivar tras 429 promueve hasta 2 mesas y
 *    desactivar manualmente degrada todas las mesas a motor táctico local.
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const {
  obtenerDB,
  inicializarEsquema,
  cerrarDB,
} = require('../db/sqlite');
const {
  MAX_PLAZAS_GUEST,
  MENSAJES,
  solicitarPlazaGemini,
  liberarPlazaGemini,
  reportarErrorCuota429,
  setGeminiManual,
  obtenerEstadoGeminiGuard,
  tienePlazaGemini,
  esErrorCuota429,
  registrarListenerAlertaSuperAdmin,
  resetearEstadoGeminiGuard,
} = require('../services/geminiGuard');
const { ROLES_VALIDOS } = require('../services/authService');
const { crearInvitacion } = require('../services/inviteService');
const {
  sesionesGuest,
  timersGraciaGuest,
  registrarSocketGuest,
} = require('../bot-engine/sesionGuest');

const TEST_DB_PATH = path.join(__dirname, '..', 'data', `test_gemini_guard_${process.pid}.db`);

function limpiarArchivosTest() {
  for (const timer of timersGraciaGuest.values()) {
    clearTimeout(timer);
  }
  timersGraciaGuest.clear();
  for (const sesion of sesionesGuest.values()) {
    try {
      sesion.stop();
    } catch {
      // noop
    }
  }
  sesionesGuest.clear();
  resetearEstadoGeminiGuard();

  cerrarDB();
  for (const sufijo of ['', '-wal', '-shm']) {
    const ruta = `${TEST_DB_PATH}${sufijo}`;
    if (fs.existsSync(ruta)) {
      try {
        fs.unlinkSync(ruta);
      } catch {
        // noop
      }
    }
  }
}

function crearMockIo() {
  const rooms = new Map();
  const allSockets = new Map();
  return {
    sockets: {
      adapter: { rooms },
      sockets: allSockets,
    },
    to(roomName) {
      return {
        emit(event, payload) {
          const set = rooms.get(roomName);
          if (!set) return;
          for (const sock of set) {
            sock._received.push({ event, payload });
          }
        },
      };
    },
  };
}

function crearMockSocket(io, authV2) {
  const handlers = new Map();
  const joinedRooms = new Set();
  const id = `sock_${Math.random().toString(36).slice(2, 8)}`;
  const socket = {
    id,
    authV2,
    role: authV2 ? authV2.role : null,
    tipo: authV2 && authV2.role === ROLES_VALIDOS.GUEST ? 'GUEST' : 'OBSERVADOR',
    handshake: {
      auth: { modo: authV2 && authV2.role === ROLES_VALIDOS.GUEST ? 'GUEST' : 'BOTS_IA' },
      headers: { 'cf-connecting-ip': '203.0.113.55' },
      address: '127.0.0.1',
    },
    _received: [],
    join(roomName) {
      joinedRooms.add(roomName);
      if (!io.sockets.adapter.rooms.has(roomName)) {
        io.sockets.adapter.rooms.set(roomName, new Set());
      }
      io.sockets.adapter.rooms.get(roomName).add(socket);
    },
    emit(event, payload) {
      socket._received.push({ event, payload });
    },
    on(event, fn) {
      handlers.set(event, fn);
    },
    disconnect() {
      for (const r of joinedRooms) {
        const set = io.sockets.adapter.rooms.get(r);
        if (set) set.delete(socket);
      }
      joinedRooms.clear();
      io.sockets.sockets.delete(id);
      const fn = handlers.get('disconnect');
      if (fn) fn();
    },
    trigger(event, payload) {
      return new Promise((resolve) => {
        const fn = handlers.get(event);
        if (!fn) return resolve({ ok: false, error: `Sin handler para ${event}` });
        fn(payload, (ack) => resolve(ack));
      });
    },
  };
  io.sockets.sockets.set(id, socket);
  return socket;
}

async function main() {
  limpiarArchivosTest();

  try {
    const db = obtenerDB(TEST_DB_PATH);
    inicializarEsquema(db);
    resetearEstadoGeminiGuard(db);

    assert.strictEqual(MAX_PLAZAS_GUEST, 2, 'El tope de plazas GUEST debe ser 2');

    // -----------------------------------------------------------------------
    // 1. 5 mesas simultáneas: 2 con Gemini, 3 en motor táctico local
    // -----------------------------------------------------------------------
    const avisos = { m1: [], m2: [], m3: [], m4: [], m5: [] };
    const r1 = solicitarPlazaGemini('mesa_1', { notify: (p) => avisos.m1.push(p), dbOpcional: db });
    const r2 = solicitarPlazaGemini('mesa_2', { notify: (p) => avisos.m2.push(p), dbOpcional: db });
    const r3 = solicitarPlazaGemini('mesa_3', { notify: (p) => avisos.m3.push(p), dbOpcional: db });
    const r4 = solicitarPlazaGemini('mesa_4', { notify: (p) => avisos.m4.push(p), dbOpcional: db });
    const r5 = solicitarPlazaGemini('mesa_5', { notify: (p) => avisos.m5.push(p), dbOpcional: db });

    assert.strictEqual(r1.granted, true);
    assert.strictEqual(r1.mode, 'GEMINI');
    assert.strictEqual(r2.granted, true);
    assert.strictEqual(r2.mode, 'GEMINI');

    for (const [idx, r] of [[3, r3], [4, r4], [5, r5]]) {
      assert.strictEqual(r.granted, false, `Mesa ${idx} no debe recibir plaza Gemini`);
      assert.strictEqual(r.mode, 'LOCAL', `Mesa ${idx} debe jugar en modo LOCAL`);
      assert.strictEqual(r.reason, 'HIGH_DEMAND');
      assert.strictEqual(r.message, MENSAJES.ALTA_DEMANDA);
    }

    const estado5 = obtenerEstadoGeminiGuard(db);
    assert.strictEqual(estado5.activeSlots, 2);
    assert.strictEqual(estado5.waitingCount, 3);
    assert.strictEqual(tienePlazaGemini('mesa_1'), true);
    assert.strictEqual(tienePlazaGemini('mesa_2'), true);
    assert.strictEqual(tienePlazaGemini('mesa_3'), false);

    // -----------------------------------------------------------------------
    // 2. Reasignación automática al bajar < 2 (FIFO: mesa_3 y luego mesa_4)
    // -----------------------------------------------------------------------
    const lib1 = liberarPlazaGemini('mesa_1', { dbOpcional: db });
    assert.strictEqual(lib1.released, true);
    assert.deepStrictEqual(lib1.promotedTableIds, ['mesa_3'], 'mesa_3 debe ser promovida automáticamente');
    assert.strictEqual(tienePlazaGemini('mesa_1'), false);
    assert.strictEqual(tienePlazaGemini('mesa_3'), true);
    assert.strictEqual(avisos.m3.length, 1, 'mesa_3 debe recibir notificación de promoción');
    assert.strictEqual(avisos.m3[0].mode, 'GEMINI');
    assert.strictEqual(avisos.m3[0].promoted, true);
    assert.strictEqual(avisos.m3[0].message, MENSAJES.PROMOVIDA);

    const lib2 = liberarPlazaGemini('mesa_2', { dbOpcional: db });
    assert.deepStrictEqual(lib2.promotedTableIds, ['mesa_4'], 'mesa_4 debe ser promovida al salir mesa_2');
    assert.strictEqual(tienePlazaGemini('mesa_4'), true);
    assert.strictEqual(tienePlazaGemini('mesa_5'), false);
    assert.strictEqual(avisos.m4[0].message, MENSAJES.PROMOVIDA);

    // -----------------------------------------------------------------------
    // 3. Simulación HTTP 429 / RESOURCE_EXHAUSTED
    // -----------------------------------------------------------------------
    assert.strictEqual(esErrorCuota429({ httpStatus: 429 }), true);
    assert.strictEqual(esErrorCuota429('HTTP 429 RESOURCE_EXHAUSTED'), true);
    assert.strictEqual(esErrorCuota429({ error: 'Timeout Gemini (1500 ms)', httpStatus: 0 }), false);

    const ioAlert = crearMockIo();
    const superAdminSocket = crearMockSocket(ioAlert, { role: ROLES_VALIDOS.SUPER_ADMIN, username: 'admin' });
    const alertasCapturadas = [];
    const desuscribir = registrarListenerAlertaSuperAdmin((a) => alertasCapturadas.push(a));

    const res429 = reportarErrorCuota429({
      tableId: 'mesa_3',
      detalle: 'HTTP 429 RESOURCE_EXHAUSTED: Quota exceeded',
      model: 'gemini-2.5-flash',
      httpStatus: 429,
      dbOpcional: db,
      io: ioAlert,
    });
    desuscribir();

    assert.strictEqual(res429.ok, true);
    assert.strictEqual(res429.geminiEnabled, false);
    assert.strictEqual(res429.notifiedCount, 3, 'Debe notificar a las 3 mesas activas (mesa_3, mesa_4, mesa_5)');

    // SQLite debe reflejar gemini_enabled = 'false'
    const setting429 = db.prepare("SELECT value FROM app_settings WHERE key = 'gemini_enabled'").get();
    assert.strictEqual(setting429.value, 'false', 'SQLite debe guardar gemini_enabled=false tras 429');

    // Todas las mesas activas deben quedar sin plaza y notificadas con QUOTA_429
    assert.strictEqual(tienePlazaGemini('mesa_3'), false);
    assert.strictEqual(tienePlazaGemini('mesa_4'), false);
    assert.strictEqual(avisos.m3[avisos.m3.length - 1].reason, 'QUOTA_429');
    assert.strictEqual(avisos.m4[avisos.m4.length - 1].reason, 'QUOTA_429');
    assert.strictEqual(avisos.m5[avisos.m5.length - 1].reason, 'QUOTA_429');

    // Evento registrado en security_events
    const secEvt = db
      .prepare("SELECT event_type, severity, details_json FROM security_events WHERE event_type = 'GEMINI_QUOTA_EXHAUSTED' ORDER BY id DESC LIMIT 1")
      .get();
    assert.ok(secEvt, 'Debe registrar GEMINI_QUOTA_EXHAUSTED en security_events');
    assert.strictEqual(secEvt.severity, 'HIGH');

    // Alerta enviada a listener y socket SUPER_ADMIN
    assert.strictEqual(alertasCapturadas.length, 1);
    assert.strictEqual(alertasCapturadas[0].type, 'GEMINI_QUOTA_EXHAUSTED');
    assert.ok(
      superAdminSocket._received.some((m) => m.event === 'admin_security_alert' && m.payload.type === 'GEMINI_QUOTA_EXHAUSTED'),
      'SUPER_ADMIN conectado debe recibir admin_security_alert en tiempo real',
    );

    // Una mesa nueva solicitando plaza mientras está apagado por 429 queda en LOCAL
    const r6 = solicitarPlazaGemini('mesa_6', { dbOpcional: db });
    assert.strictEqual(r6.granted, false);
    assert.strictEqual(r6.mode, 'LOCAL');
    assert.strictEqual(r6.reason, 'QUOTA_429');

    // -----------------------------------------------------------------------
    // 4. Prioridad de toggle manual (`setGeminiManual`)
    // -----------------------------------------------------------------------
    // 4a. Reactivación manual tras 429 -> debe reactivar SQLite y promover exactamente 2 mesas en espera
    const resEnable = setGeminiManual(true, { actor: 'superadmin', dbOpcional: db });
    assert.strictEqual(resEnable.ok, true);
    assert.strictEqual(resEnable.geminiEnabled, true);
    assert.strictEqual(resEnable.promotedTableIds.length, 2, 'Debe promover exactamente 2 mesas en espera');

    const settingOn = db.prepare("SELECT value FROM app_settings WHERE key = 'gemini_enabled'").get();
    assert.strictEqual(settingOn.value, 'true', 'Toggle manual ON debe persistir true en SQLite');
    assert.strictEqual(obtenerEstadoGeminiGuard(db).activeSlots, 2);

    // 4b. Desactivación manual -> degrada las 2 mesas activas a LOCAL (MANUAL_DISABLED)
    const resDisable = setGeminiManual(false, { actor: 'superadmin', dbOpcional: db });
    assert.strictEqual(resDisable.ok, true);
    assert.strictEqual(resDisable.geminiEnabled, false);
    assert.strictEqual(resDisable.demotedTableIds.length, 2);
    assert.strictEqual(obtenerEstadoGeminiGuard(db).activeSlots, 0);

    const settingOff = db.prepare("SELECT value FROM app_settings WHERE key = 'gemini_enabled'").get();
    assert.strictEqual(settingOff.value, 'false', 'Toggle manual OFF debe persistir false en SQLite');

    // Re-habilitar para prueba de integración con sesionGuest.js
    resetearEstadoGeminiGuard(db);
    setGeminiManual(true, { actor: 'superadmin', dbOpcional: db });

    // -----------------------------------------------------------------------
    // 5. Integración en vivo con `sesionGuest.js`: 3 pestañas GUEST
    // -----------------------------------------------------------------------
    const ioGuest = crearMockIo();
    const mockDecisionService = {
      async getMove() {
        return { tile: null, extreme: null, pasar: true, decisionMeta: { usoGemini: false } };
      },
    };

    const invitados = [];
    for (let i = 1; i <= 3; i += 1) {
      const inv = crearInvitacion({ label: `Invitado ${i}`, maxUses: 5, expiresInHours: 4 }, db);
      const auth = {
        role: ROLES_VALIDOS.GUEST,
        inviteId: inv.invite.id,
        inviteToken: inv.invite.token,
        nickname: `Jugador${i}`,
      };
      const sock = crearMockSocket(ioGuest, auth);
      registrarSocketGuest(sock, ioGuest, {
        graceMs: 120,
        sinTiemposAnimacion: true,
        dbOpcional: db,
        decisionService: mockDecisionService,
      });
      const resInit = await sock.trigger('guest_iniciar_partida', { nickname: auth.nickname });
      assert.strictEqual(resInit.ok, true);
      invitados.push({ inv: inv.invite, sock, resInit });
    }

    assert.strictEqual(invitados[0].resInit.geminiGuard.mode, 'GEMINI', 'Guest 1 debe iniciar con Gemini');
    assert.strictEqual(invitados[1].resInit.geminiGuard.mode, 'GEMINI', 'Guest 2 debe iniciar con Gemini');
    assert.strictEqual(invitados[2].resInit.geminiGuard.mode, 'LOCAL', 'Guest 3 debe iniciar con motor local');
    assert.strictEqual(invitados[2].resInit.geminiGuard.message, MENSAJES.ALTA_DEMANDA);

    // Al abandonar Guest 1, Guest 3 debe recibir automáticamente `gemini_guard_status` promovido a GEMINI
    await invitados[0].sock.trigger('guest_abandonar', {});

    const eventosGuardG3 = invitados[2].sock._received.filter((m) => m.event === 'gemini_guard_status');
    const ultimoG3 = eventosGuardG3[eventosGuardG3.length - 1];
    assert.ok(ultimoG3, 'Guest 3 debe recibir evento gemini_guard_status');
    assert.strictEqual(ultimoG3.payload.mode, 'GEMINI', 'Guest 3 debe promocionarse a GEMINI');
    assert.strictEqual(ultimoG3.payload.promoted, true);
    assert.strictEqual(ultimoG3.payload.message, MENSAJES.PROMOVIDA);

    // Limpiar invitados restantes
    await invitados[1].sock.trigger('guest_abandonar', {});
    await invitados[2].sock.trigger('guest_abandonar', {});
    assert.strictEqual(obtenerEstadoGeminiGuard(db).activeSlots, 0, 'Al cerrar todas las mesas, activeSlots debe volver a 0');

    console.log('✅ OK: backend/test/gemini_guard.js (5 mesas simultáneas, reasignación < 2, integración 3 guests, HTTP 429 + SQLite + alerta SUPER_ADMIN y prioridad de toggle manual)');
  } finally {
    limpiarArchivosTest();
  }
}

main().catch((err) => {
  console.error('❌ FALLO en gemini_guard.js:', err);
  process.exit(1);
});
