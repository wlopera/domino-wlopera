'use strict';

/**
 * Suite CLI automatizada — Etapa 6 (Seguridad Activa en 6 Capas + Kill Switch).
 *
 * Verifica:
 * 1. Socket sin JWT rechazado en io.use.
 * 2. Tope global de 16 sockets simultáneos (socket #17 rechazado + SOCKET_CAP_REACHED + alerta SUPER_ADMIN).
 * 3. trust proxy + extracción IP real (CF-Connecting-IP / X-Forwarded-For) + protección de 127.0.0.1.
 * 4. Blacklist automática tras 5 intentos fallidos de login Admin (blocked_ips + 403 + alerta SUPER_ADMIN).
 * 5. Blacklist automática tras 10 consultas con token de invitación inválido (blocked_ips + 403).
 * 6. Cabeceras de seguridad HTTP (X-Frame-Options, nosniff, Referrer-Policy) + payload gigante (> 32 KB -> 413).
 * 7. Anti-flood en Socket.IO (desconexión automática + SOCKET_FLOOD + alerta SUPER_ADMIN).
 * 8. Kill Switch Nivel A (lock_public: expulsa GUEST con public_access_locked, 503 público, mantiene SUPER_ADMIN vivo, ADMIN -> 403).
 * 9. Kill Switch Nivel B (ejecutarApagadoLimpio: registra KILL_SWITCH_LEVEL_B, cierra server/DB y llama exitFn(0)).
 */

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { io: ioClient } = require(path.join(
  __dirname,
  '..',
  '..',
  'frontend',
  'node_modules',
  'socket.io-client',
));

const { crearAplicacionV2 } = require('../server');
const { cerrarDB, obtenerDB } = require('../db/sqlite');
const { crearUsuarioAdmin, autenticarCredenciales } = require('../services/authService');
const { crearInvitacion } = require('../services/inviteService');
const {
  extraerIpReal,
  estaIpBloqueada,
  listarEventosSeguridad,
  ejecutarApagadoLimpio,
  _resetEstadoMemoriaSeguridad,
} = require('../services/securityService');

function conectarSocket(url, auth = {}, extraHeaders = {}) {
  return new Promise((resolve, reject) => {
    const socket = ioClient(url, {
      auth,
      extraHeaders,
      transports: ['websocket'],
      reconnection: false,
      timeout: 4000,
    });

    const onConnect = () => {
      cleanup();
      resolve(socket);
    };
    const onError = (err) => {
      cleanup();
      socket.disconnect();
      reject(err);
    };
    const cleanup = () => {
      socket.off('connect', onConnect);
      socket.off('connect_error', onError);
    };

    socket.on('connect', onConnect);
    socket.on('connect_error', onError);
  });
}

function esperarEvento(socket, evento, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(evento, onEv);
      reject(new Error(`Timeout esperando evento "${evento}"`));
    }, timeoutMs);

    const onEv = (payload) => {
      clearTimeout(timer);
      resolve(payload);
    };
    socket.once(evento, onEv);
  });
}

async function ejecutarPruebas() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'domino-v2-sec-'));
  const tmpDbPath = path.join(tmpDir, 'test_security.db');

  process.env.SUPER_ADMIN_USER = 'superadmin_test';
  process.env.SUPER_ADMIN_KEY = 'ClaveSuperSecreta2026!';
  _resetEstadoMemoriaSeguridad();

  const { server, io } = crearAplicacionV2({
    dbPath: tmpDbPath,
    socketFloodMax: 8,
    socketFloodWindowMs: 1500,
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  const socketsAbiertos = [];
  const registrarSocket = (s) => {
    socketsAbiertos.push(s);
    return s;
  };
  const cerrarTodosSockets = () => {
    while (socketsAbiertos.length > 0) {
      const s = socketsAbiertos.pop();
      try { s.disconnect(); } catch { /* noop */ }
    }
  };

  try {
    // Autenticar SUPER_ADMIN y crear ADMIN regular para pruebas de roles
    const loginSuper = autenticarCredenciales('superadmin_test', 'ClaveSuperSecreta2026!');
    assert.strictEqual(loginSuper.ok, true, 'SUPER_ADMIN debe autenticarse');
    const superToken = loginSuper.token;

    const adminCreado = crearUsuarioAdmin({ username: 'admin_regular', password: 'AdminPass2026!' });
    assert.strictEqual(adminCreado.ok, true, 'Debe crear ADMIN regular');
    const loginAdmin = autenticarCredenciales('admin_regular', 'AdminPass2026!');
    assert.strictEqual(loginAdmin.ok, true, 'ADMIN regular debe autenticarse');
    const adminToken = loginAdmin.token;

    // Crear invitación válida para pruebas GUEST
    const inv = crearInvitacion({ label: 'Test Seguridad', maxUses: 5, expiresInHours: 4 });
    assert.strictEqual(inv.ok, true, 'Debe crear invitación VIP');
    const inviteToken = inv.invite.token;

    // ------------------------------------------------------------------
    // 1. Socket sin JWT rechazado (Capa 2)
    // ------------------------------------------------------------------
    let falloSinJwt = false;
    try {
      await conectarSocket(baseUrl, {});
    } catch (err) {
      falloSinJwt = true;
      assert.match(
        String(err.message || ''),
        /JWT|Autenticación|Token/i,
        'Error de socket sin JWT debe indicar falta de autenticación',
      );
    }
    assert.strictEqual(falloSinJwt, true, 'Socket sin JWT debe ser rechazado en io.use');
    console.log('✓ 1. Socket sin JWT rechazado en io.use');

    // ------------------------------------------------------------------
    // 2. Cabeceras HTTP de endurecimiento + Payload gigante (> 32 KB -> 413) (Capa 4)
    // ------------------------------------------------------------------
    const respStatus = await fetch(`${baseUrl}/api/auth/public-status`);
    assert.strictEqual(respStatus.status, 200);
    assert.strictEqual(respStatus.headers.get('x-frame-options'), 'DENY');
    assert.strictEqual(respStatus.headers.get('x-content-type-options'), 'nosniff');
    assert.strictEqual(respStatus.headers.get('referrer-policy'), 'no-referrer');

    const payloadGigante = JSON.stringify({
      username: 'atacante',
      password: 'A'.repeat(40 * 1024), // > 32 KB
    });
    const respGigante = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'CF-Connecting-IP': '203.0.113.40',
      },
      body: payloadGigante,
    });
    assert.strictEqual(respGigante.status, 413, 'Payload > 32 KB debe responder 413');
    const bodyGigante = await respGigante.json();
    assert.strictEqual(bodyGigante.code, 'PAYLOAD_TOO_LARGE');
    console.log('✓ 2. Cabeceras de seguridad HTTP y rechazo de payload > 32 KB (413)');

    // ------------------------------------------------------------------
    // 3. trust proxy + extracción IP real + protección de 127.0.0.1 (Capa 3)
    // ------------------------------------------------------------------
    assert.strictEqual(
      extraerIpReal({ headers: { 'cf-connecting-ip': '198.51.100.7' }, ip: '127.0.0.1' }),
      '198.51.100.7',
      'CF-Connecting-IP debe tener máxima prioridad',
    );
    assert.strictEqual(
      extraerIpReal({ headers: { 'x-forwarded-for': '198.51.100.8, 10.0.0.1' }, ip: '127.0.0.1' }),
      '198.51.100.8',
      'Primer IP de X-Forwarded-For debe usarse si no hay CF-Connecting-IP',
    );

    // 6 intentos fallidos desde 127.0.0.1 sin cabeceras proxy NO deben autobloquear localhost
    for (let i = 0; i < 6; i += 1) {
      const rLocal = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'superadmin_test', password: 'mal' }),
      });
      assert.strictEqual(rLocal.status, 401, '127.0.0.1 nunca debe autobloquearse con 403');
    }
    assert.strictEqual(estaIpBloqueada('127.0.0.1'), false, '127.0.0.1 no debe entrar en blocked_ips');
    console.log('✓ 3. trust proxy, IP real y protección contra autobloqueo de 127.0.0.1');

    // Conectar monitor SUPER_ADMIN para recibir alertas en vivo
    const superMonitor = registrarSocket(
      await conectarSocket(baseUrl, { modo: 'SUPER_ADMIN_MONITOR', authToken: superToken }),
    );

    // ------------------------------------------------------------------
    // 4. Blacklist automática tras 5 intentos fallidos de login Admin (Capa 3 & 5)
    // ------------------------------------------------------------------
    const alertaIpAdminPromise = esperarEvento(superMonitor, 'admin_security_alert');
    for (let i = 1; i <= 5; i += 1) {
      const r = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'CF-Connecting-IP': '203.0.113.50',
        },
        body: JSON.stringify({ username: 'superadmin_test', password: `wrong_${i}` }),
      });
      if (i < 5) {
        assert.strictEqual(r.status, 401, `Intento #${i} debe retornar 401`);
      } else {
        assert.strictEqual(r.status, 403, 'Intento #5 debe bloquear IP con 403');
        const data = await r.json();
        assert.strictEqual(data.code, 'IP_BLOCKED');
      }
    }
    assert.strictEqual(estaIpBloqueada('203.0.113.50'), true, 'IP debe quedar persistida en blocked_ips');
    const alertaAdmin = await alertaIpAdminPromise;
    assert.strictEqual(alertaAdmin.eventType, 'IP_BLOCKED');
    assert.strictEqual(alertaAdmin.clientIp, '203.0.113.50');

    // Solicitud posterior desde la IP bloqueada es rechazada de inmediato con 403
    const rPostBloqueo = await fetch(`${baseUrl}/api/auth/public-status`, {
      headers: { 'CF-Connecting-IP': '203.0.113.50' },
    });
    assert.strictEqual(rPostBloqueo.status, 403);
    console.log('✓ 4. Auto-blacklist 5 intentos fallidos Admin + alerta en vivo a SUPER_ADMIN');

    // ------------------------------------------------------------------
    // 5. Blacklist automática tras 10 consultas con token de invitación inválido (Capa 3)
    // ------------------------------------------------------------------
    for (let i = 1; i <= 10; i += 1) {
      const r = await fetch(`${baseUrl}/api/invite/validar/token_invalido_${i}`, {
        headers: { 'X-Forwarded-For': '203.0.113.60' },
      });
      if (i < 10) {
        assert.strictEqual(r.status, 404, `Consulta inválida #${i} debe responder 404`);
      } else {
        assert.strictEqual(r.status, 403, 'Consulta inválida #10 debe bloquear IP con 403');
        const data = await r.json();
        assert.strictEqual(data.code, 'IP_BLOCKED');
      }
    }
    assert.strictEqual(estaIpBloqueada('203.0.113.60'), true, 'IP escaneando invites debe quedar en blocked_ips');
    console.log('✓ 5. Auto-blacklist 10 consultas de invitaciones inválidas');

    // ------------------------------------------------------------------
    // 6. Tope global de 16 sockets simultáneos: socket #17 rechazado (Capa 2 & 5)
    // ------------------------------------------------------------------
    // Ya tenemos 1 socket conectado (superMonitor); conectamos 15 más -> total 16
    for (let i = 0; i < 15; i += 1) {
      registrarSocket(
        await conectarSocket(baseUrl, { modo: 'BOTS_IA', authToken: adminToken }),
      );
    }
    assert.strictEqual(io.sockets.sockets.size, 16, 'Deben existir exactamente 16 sockets activos');

    const alertaCapPromise = esperarEvento(superMonitor, 'admin_security_alert');
    let rechazo17 = false;
    try {
      await conectarSocket(baseUrl, { modo: 'BOTS_IA', authToken: adminToken });
    } catch (err) {
      rechazo17 = true;
      assert.match(String(err.message || ''), /Capacidad máxima|16/i);
    }
    assert.strictEqual(rechazo17, true, 'El socket #17 debe ser rechazado');
    const alertaCap = await alertaCapPromise;
    assert.strictEqual(alertaCap.eventType, 'SOCKET_CAP_REACHED');
    console.log('✓ 6. Tope global de 16 sockets: socket #17 rechazado + SOCKET_CAP_REACHED');

    // Liberar los 15 sockets auxiliares (mantener superMonitor activo)
    while (socketsAbiertos.length > 1) {
      const s = socketsAbiertos.pop();
      try { s.disconnect(); } catch { /* noop */ }
    }
    await new Promise((r) => setTimeout(r, 150));

    // ------------------------------------------------------------------
    // 7. Anti-flood en Socket.IO (Capa 4 & 5)
    // ------------------------------------------------------------------
    const floodSocket = registrarSocket(
      await conectarSocket(baseUrl, { modo: 'BOTS_IA', authToken: adminToken }),
    );
    const floodDisconnectPromise = esperarEvento(floodSocket, 'disconnect');
    const alertaFloodPromise = esperarEvento(superMonitor, 'admin_security_alert');

    // Enviar ráfaga > socketFloodMax (8)
    for (let i = 0; i < 12; i += 1) {
      floodSocket.emit('ping_flood_test', { seq: i });
    }
    await floodDisconnectPromise;
    const alertaFlood = await alertaFloodPromise;
    assert.strictEqual(alertaFlood.eventType, 'SOCKET_FLOOD');
    console.log('✓ 7. Anti-flood Socket.IO desconecta cliente abusivo + registra SOCKET_FLOOD');

    // ------------------------------------------------------------------
    // 8. Kill Switch Nivel A (lock_public) + protección de rol ADMIN (Capa 6)
    // ------------------------------------------------------------------
    // ADMIN regular no puede invocar /api/admin/kill-switch (403)
    const rAdminForbidden = await fetch(`${baseUrl}/api/admin/kill-switch`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ level: 'lock_public' }),
    });
    assert.strictEqual(rAdminForbidden.status, 403, 'ADMIN regular debe recibir 403 en /api/admin/*');

    // Emitir JWT GUEST y conectar socket GUEST
    const rIngresar = await fetch(`${baseUrl}/api/invite/ingresar`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'CF-Connecting-IP': '198.51.100.25',
      },
      body: JSON.stringify({ token: inviteToken, nickname: 'InvitadoVIP' }),
    });
    assert.strictEqual(rIngresar.status, 200);
    const { token: guestToken } = await rIngresar.json();

    const guestSocket = registrarSocket(
      await conectarSocket(baseUrl, { modo: 'GUEST', authToken: guestToken }),
    );
    const guestLockedPromise = esperarEvento(guestSocket, 'public_access_locked');
    const guestDisconnectPromise = esperarEvento(guestSocket, 'disconnect');

    // SUPER_ADMIN activa Kill Switch Nivel A
    const rKillA = await fetch(`${baseUrl}/api/admin/kill-switch`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${superToken}`,
      },
      body: JSON.stringify({ level: 'lock_public', reason: 'TEST_ETAPA_6' }),
    });
    assert.strictEqual(rKillA.status, 200);
    const dataKillA = await rKillA.json();
    assert.strictEqual(dataKillA.publicAccessEnabled, false);
    assert.ok(dataKillA.disconnectedCount >= 1, 'Debe expulsar al menos al GUEST conectado');

    const lockPayload = await guestLockedPromise;
    assert.strictEqual(lockPayload.code, 'PUBLIC_ACCESS_LOCKED');
    await guestDisconnectPromise;

    // Nuevas rutas públicas responden 503 mientras Nivel A está activo
    const rPublico503 = await fetch(`${baseUrl}/api/invite/validar/${inviteToken}`);
    assert.strictEqual(rPublico503.status, 503, 'Ruta pública debe responder 503 en Nivel A');
    const data503 = await rPublico503.json();
    assert.strictEqual(data503.code, 'PUBLIC_ACCESS_LOCKED');

    // SUPER_ADMIN permanece vivo y puede auditar /api/admin/security/status
    assert.strictEqual(superMonitor.connected, true, 'Socket SUPER_ADMIN debe permanecer vivo');
    const rAdminStatus = await fetch(`${baseUrl}/api/admin/security/status`, {
      headers: { Authorization: `Bearer ${superToken}` },
    });
    assert.strictEqual(rAdminStatus.status, 200);
    const statusData = await rAdminStatus.json();
    assert.strictEqual(statusData.publicAccessEnabled, false);
    assert.ok(statusData.blockedIps.length >= 2);

    // Reabrir acceso público
    const rUnlock = await fetch(`${baseUrl}/api/admin/kill-switch`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${superToken}`,
      },
      body: JSON.stringify({ level: 'unlock_public' }),
    });
    assert.strictEqual(rUnlock.status, 200);
    const rPublico200 = await fetch(`${baseUrl}/api/invite/validar/${inviteToken}`);
    assert.strictEqual(rPublico200.status, 200, 'Acceso público restaurado debe responder 200');
    console.log('✓ 8. Kill Switch Nivel A (expulsa GUEST, 503 público, SUPER_ADMIN vivo, ADMIN 403)');

    // ------------------------------------------------------------------
    // 9. Kill Switch Nivel B (cierre limpio de HTTP/IO/SQLite + exitFn)
    // ------------------------------------------------------------------
    let dbCerrada = false;
    let codigoSalida = null;
    let serverCerrado = false;
    const mockServer = {
      close(cb) {
        serverCerrado = true;
        if (typeof cb === 'function') cb();
      },
    };
    const dbActiva = obtenerDB(tmpDbPath);
    ejecutarApagadoLimpio({
      reason: 'TEST_NIVEL_B',
      actor: 'superadmin_test',
      io: { sockets: { sockets: new Map() }, close() {} },
      server: mockServer,
      dbOpcional: dbActiva,
      cerrarDbFn: () => { dbCerrada = true; },
      exitFn: (code) => { codigoSalida = code; },
    });
    assert.strictEqual(serverCerrado, true, 'Nivel B debe cerrar HTTP server');
    assert.strictEqual(dbCerrada, true, 'Nivel B debe invocar cerrarDB()');
    assert.strictEqual(codigoSalida, 0, 'Nivel B debe invocar exitFn(0)');

    const eventos = listarEventosSeguridad(50, dbActiva);
    assert.ok(
      eventos.some((e) => e.event_type === 'KILL_SWITCH_LEVEL_B'),
      'Debe registrar KILL_SWITCH_LEVEL_B en security_events',
    );
    console.log('✓ 9. Kill Switch Nivel B (cierre limpio HTTP + SQLite + proceso)');

    console.log('\n✅ TODAS LAS PRUEBAS DE SEGURIDAD ACTIVA (ETAPA 6) PASARON CORRECTAMENTE.');
  } finally {
    cerrarTodosSockets();
    if (typeof server.closeAllConnections === 'function') {
      server.closeAllConnections();
    }
    await new Promise((resolve) => io.close(() => resolve()));
    if (server.listening) {
      await new Promise((resolve) => server.close(() => resolve()));
    }
    cerrarDB();
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // noop
    }
  }
}

ejecutarPruebas()
  .then(() => {
    process.exit(0);
  })
  .catch((err) => {
    console.error('❌ Error en backend/test/security_layers.js:', err);
    process.exit(1);
  });
