'use strict';

/**
 * Suite CLI obligatoria de Etapa 4 — Dominó WLOPERA v2
 * Valida:
 * 1. Sesión aislada GUEST 1 humano vs 3 Bots N4 + enmascaramiento estricto de manos y dealtHands.
 * 2. Reconexión dentro de la ventana de gracia SIN doble cobro en SQLite.
 * 3. Expiración de ventana de gracia (> 5 min) -> destrucción en RAM + ABANDONED_TIMEOUT en SQLite.
 * 4. Abandono voluntario -> destrucción inmediata + ABANDONED en SQLite.
 * 5. Bloqueo estricto de rutas Admin, Torneo Bots IA, Bots IA Admin y sockets no-GUEST para rol GUEST.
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
  ROLES_VALIDOS,
  firmarTokenRol,
  requerirRol,
} = require('../services/authService');
const {
  crearInvitacion,
} = require('../services/inviteService');
const {
  HUMAN_GUEST_ID,
  sesionesGuest,
  timersGraciaGuest,
  registrarSocketGuest,
} = require('../bot-engine/sesionGuest');
const { autenticarSocket } = require('../network/identidad');
const { validarClaveBots: validarTorneoIA } = require('../torneo-ia/rutasTorneoIA');
const { rutasBotsAvanzados } = require('../bot-engine/rutasBotsAvanzados');

const TEST_DB_PATH = path.join(__dirname, '..', 'data', `test_guest_session_${process.pid}.db`);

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

function esperar(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function crearMockIo() {
  const rooms = new Map(); // roomName -> Set(socket)
  return {
    sockets: {
      adapter: { rooms },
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
  const socket = {
    id: `sock_${Math.random().toString(36).slice(2, 8)}`,
    authV2,
    role: authV2 ? authV2.role : null,
    tipo: authV2 && authV2.role === ROLES_VALIDOS.GUEST ? 'GUEST' : 'OBSERVADOR',
    handshake: {
      auth: { modo: 'GUEST' },
      headers: { 'cf-connecting-ip': '203.0.113.42' },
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
  return socket;
}

function probarMiddlewareHttp(middleware, token) {
  let statusCode = 200;
  let body = null;
  let nextLlamado = false;

  const req = {
    headers: token ? { authorization: `Bearer ${token}` } : {},
    body: {},
    query: {},
  };
  const res = {
    status(code) {
      statusCode = code;
      return this;
    },
    json(payload) {
      body = payload;
      return this;
    },
  };

  middleware(req, res, () => {
    nextLlamado = true;
  });

  return { statusCode, body, nextLlamado };
}

function probarAutenticarSocket(authObj) {
  return new Promise((resolve) => {
    const fakeSocket = { handshake: { auth: authObj } };
    autenticarSocket(fakeSocket, (err) => {
      resolve({ ok: !err, err: err ? err.message : null, socket: fakeSocket });
    });
  });
}

async function main() {
  limpiarArchivosTest();

  try {
    const db = obtenerDB(TEST_DB_PATH);
    inicializarEsquema(db);

    const invCreada = crearInvitacion({ label: 'Prueba Etapa 4', maxUses: 5, expiresInHours: 4 }, db);
    assert.strictEqual(invCreada.ok, true);
    const { invite } = invCreada;

    const guestPayload = {
      role: ROLES_VALIDOS.GUEST,
      inviteId: invite.id,
      inviteToken: invite.token,
      nickname: 'CarlosVIP',
    };
    const guestJwt = firmarTokenRol(guestPayload);

    // Servicio determinista instantáneo para que los bots no consuman Gemini ni bloqueen la prueba
    const mockDecisionService = {
      async getMove() {
        return { accion: 'PASO', ficha: null, extremo: null };
      },
    };

    const io = crearMockIo();
    const GRACE_TEST_MS = 120;

    // -----------------------------------------------------------------------
    // 1. Inicio de partida GUEST (N4) + Enmascaramiento estricto anti-trampas
    // -----------------------------------------------------------------------
    const sock1 = crearMockSocket(io, guestPayload);
    registrarSocketGuest(sock1, io, {
      graceMs: GRACE_TEST_MS,
      sinTiemposAnimacion: true,
      dbOpcional: db,
      decisionService: mockDecisionService,
    });

    const inicio1 = await sock1.trigger('guest_iniciar_partida', { nickname: 'CarlosVIP' });
    assert.strictEqual(inicio1.ok, true, 'Debe iniciar partida GUEST correctamente');
    assert.strictEqual(inicio1.resumed, false, 'Primera partida no es reanudación');
    assert.strictEqual(inicio1.attemptNumber, 1, 'Debe consumir intento #1');

    const estado1 = inicio1.state;
    assert.ok(estado1, 'Debe retornar estado inicial de la mesa');
    assert.strictEqual(estado1.gameOver, false, 'La partida recién iniciada no debe estar terminada');

    // Verificar los 3 bots en nivel N5 (default Fase 3)
    const bots = estado1.players.filter((p) => p.type === 'bot');
    assert.strictEqual(bots.length, 3, 'Debe haber exactamente 3 bots');
    for (const b of bots) {
      assert.strictEqual(b.nivel, 5, `Bot ${b.name} debe estar fijado en N5 por defecto`);
    }
    assert.strictEqual(estado1.guestMeta.nivelBots, 5, 'guestMeta debe exponer nivelBots=5 por defecto');

    // Verificar enmascaramiento estricto mientras gameOver === false
    for (const bot of bots) {
      const manoBot = estado1.hands[bot.id] || [];
      for (const ficha of manoBot) {
        assert.strictEqual(ficha.left, null, 'left de bot debe viajar enmascarado como null');
        assert.strictEqual(ficha.right, null, 'right de bot debe viajar enmascarado como null');
        assert.strictEqual(ficha.masked, true, 'ficha viva de bot debe tener masked=true');
      }
      const dealtBot = estado1.dealtHands[bot.id] || [];
      for (const ficha of dealtBot) {
        assert.strictEqual(ficha.left, null, 'dealtHands.left de bot debe viajar enmascarado como null');
        assert.strictEqual(ficha.right, null, 'dealtHands.right de bot debe viajar enmascarado como null');
      }
    }

    // Mano del humano debe ser visible
    const manoHumano = estado1.hands[HUMAN_GUEST_ID] || [];
    assert.ok(manoHumano.length > 0, 'El humano debe recibir su mano visible');
    assert.strictEqual(typeof manoHumano[0].left, 'number', 'Las fichas del humano deben tener valores reales');

    // Confirmar exactamente 1 uso consumido en SQLite
    const invTrasInicio = db.prepare('SELECT used_count FROM invites WHERE id = ?').get(invite.id);
    assert.strictEqual(Number(invTrasInicio.used_count), 1, 'used_count debe ser 1 tras iniciar');

    // -----------------------------------------------------------------------
    // 2. Desconexión y reconexión dentro de la ventana de gracia SIN doble cobro
    // -----------------------------------------------------------------------
    sock1.disconnect();
    assert.ok(timersGraciaGuest.has(invite.token), 'Debe iniciar el temporizador de gracia tras desconexión');
    assert.ok(sesionesGuest.has(invite.token), 'La sesión debe seguir viva en RAM durante la gracia');

    await esperar(40); // Menos de GRACE_TEST_MS (120 ms)

    const sock2 = crearMockSocket(io, guestPayload);
    registrarSocketGuest(sock2, io, {
      graceMs: GRACE_TEST_MS,
      sinTiemposAnimacion: true,
      dbOpcional: db,
      decisionService: mockDecisionService,
    });

    assert.strictEqual(timersGraciaGuest.has(invite.token), false, 'Al reconectar a tiempo debe cancelar el timer de gracia');

    const estadoReanudado = await sock2.trigger('guest_obtener_estado', {});
    assert.strictEqual(estadoReanudado.ok, true);
    assert.strictEqual(estadoReanudado.hasActiveSession, true, 'Debe detectar la partida viva');
    assert.strictEqual(estadoReanudado.attemptId, inicio1.attemptId, 'Debe reanudar el mismo attemptId');

    // Reintentar guest_iniciar_partida NO debe cobrar otro uso
    const reintento = await sock2.trigger('guest_iniciar_partida', { nickname: 'CarlosVIP' });
    assert.strictEqual(reintento.ok, true);
    assert.strictEqual(reintento.resumed, true, 'Debe marcar resumed=true');
    assert.strictEqual(reintento.attemptId, inicio1.attemptId);

    const invTrasReconexion = db.prepare('SELECT used_count FROM invites WHERE id = ?').get(invite.id);
    assert.strictEqual(Number(invTrasReconexion.used_count), 1, 'Reconexión dentro de 5 min NO debe cobrar doble');

    // -----------------------------------------------------------------------
    // 3. Expiración de la ventana de gracia -> destrucción + ABANDONED_TIMEOUT
    // -----------------------------------------------------------------------
    const sesionVivaRef = sesionesGuest.get(invite.token);
    sock2.disconnect();
    await esperar(GRACE_TEST_MS + 80);

    assert.strictEqual(sesionesGuest.has(invite.token), false, 'Tras vencer la gracia debe borrarse de sesionesGuest');
    assert.strictEqual(sesionVivaRef.estaDetenida(), true, 'La sesión debe quedar detenida y liberada');

    const intento1Db = db.prepare('SELECT status, ended_at FROM match_attempts WHERE id = ?').get(inicio1.attemptId);
    assert.strictEqual(intento1Db.status, 'ABANDONED_TIMEOUT', 'El intento debe quedar como ABANDONED_TIMEOUT en SQLite');
    assert.ok(intento1Db.ended_at, 'ended_at debe quedar registrado');

    // -----------------------------------------------------------------------
    // 4. Abandono voluntario explícito -> destrucción inmediata + ABANDONED
    // -----------------------------------------------------------------------
    const sock3 = crearMockSocket(io, guestPayload);
    registrarSocketGuest(sock3, io, {
      graceMs: GRACE_TEST_MS,
      sinTiemposAnimacion: true,
      dbOpcional: db,
      decisionService: mockDecisionService,
    });

    const inicio2 = await sock3.trigger('guest_iniciar_partida', { nickname: 'CarlosVIP', nivelBots: 4 });
    assert.strictEqual(inicio2.ok, true);
    assert.strictEqual(inicio2.attemptNumber, 2, 'Debe consumir intento #2');
    assert.strictEqual(inicio2.nivelBots, 4, 'Debe respetar selección uniforme N4');
    assert.strictEqual(inicio2.state.guestMeta.nivelBots, 4, 'guestMeta debe reflejar nivelBots=4');

    const resAbandono = await sock3.trigger('guest_abandonar', {});
    assert.strictEqual(resAbandono.ok, true);
    assert.strictEqual(sesionesGuest.has(invite.token), false, 'Abandono explícito debe liberar RAM de inmediato');

    const intento2Db = db.prepare('SELECT status FROM match_attempts WHERE id = ?').get(inicio2.attemptId);
    assert.strictEqual(intento2Db.status, 'ABANDONED', 'Abandono voluntario debe quedar como ABANDONED');
    sock3.disconnect();

    // -----------------------------------------------------------------------
    // 5. Bloqueo estricto de rutas Admin, Torneo Bots IA y Bots IA Admin a GUEST
    // -----------------------------------------------------------------------
    // 5a. Ruta Admin (requerirRol SUPER_ADMIN) -> 403
    const resAdmin = probarMiddlewareHttp(requerirRol(ROLES_VALIDOS.SUPER_ADMIN), guestJwt);
    assert.strictEqual(resAdmin.statusCode, 403, 'GUEST debe recibir 403 en rutas SUPER_ADMIN');
    assert.strictEqual(resAdmin.nextLlamado, false);

    // 5b. Ruta Torneo Bots IA (validarClaveBots) -> 403 para GUEST
    const resTorneo = probarMiddlewareHttp(validarTorneoIA, guestJwt);
    assert.strictEqual(resTorneo.statusCode, 403, 'GUEST debe recibir 403 en /api/torneo-ia/*');
    assert.strictEqual(resTorneo.nextLlamado, false);

    // 5c. Ruta Bots Avanzados Admin (/api/bots-ia/*) -> 403 para GUEST
    const routerBotsIA = rutasBotsAvanzados();
    const middlewareBotsIA = routerBotsIA.stack[0].handle;
    const resBotsIA = probarMiddlewareHttp(middlewareBotsIA, guestJwt);
    assert.strictEqual(resBotsIA.statusCode, 403, 'GUEST debe recibir 403 en /api/bots-ia/*');
    assert.strictEqual(resBotsIA.nextLlamado, false);

    // 5d. Socket.IO handshake: GUEST permitido en modo GUEST, bloqueado en BOTS_IA y TORNEO_IA
    const hsGuestOk = await probarAutenticarSocket({ modo: 'GUEST', authToken: guestJwt });
    assert.strictEqual(hsGuestOk.ok, true, 'GUEST con authToken válido debe poder conectar a modo GUEST');
    assert.strictEqual(hsGuestOk.socket.tipo, 'GUEST');

    const hsBotsBloq = await probarAutenticarSocket({ modo: 'BOTS_IA', authToken: guestJwt });
    assert.strictEqual(hsBotsBloq.ok, false, 'GUEST debe ser rechazado en socket modo BOTS_IA');

    const hsTorneoBloq = await probarAutenticarSocket({ modo: 'TORNEO_IA', authToken: guestJwt });
    assert.strictEqual(hsTorneoBloq.ok, false, 'GUEST debe ser rechazado en socket modo TORNEO_IA');

    const hsGuestSinToken = await probarAutenticarSocket({ modo: 'GUEST' });
    assert.strictEqual(hsGuestSinToken.ok, false, 'Modo GUEST sin authToken debe ser rechazado');

    console.log('✅ OK: backend/test/guest_session.js (N4, enmascaramiento estricto, reconexión sin doble cobro, ABANDONED_TIMEOUT, ABANDONED y bloqueo de rutas Admin/Torneo a GUEST)');
  } finally {
    limpiarArchivosTest();
  }
}

main().catch((err) => {
  console.error('❌ FALLO en guest_session.js:', err);
  process.exit(1);
});
