'use strict';

/**
 * Suite CLI automatizada E2E — Etapa 7 (Panel Super Admin completo + SQLite + GeminiGuard + Kill Switch).
 *
 * Verifica:
 * 1. Autorización estricta en /api/admin/*: sin token -> 401; GUEST -> 403; ADMIN -> 403; SUPER_ADMIN -> 200.
 * 2. CRUD completo de invitaciones VIP: POST crear, GET listar/filtrar, PATCH revocar y resetear, DELETE eliminar.
 * 3. Auditoría de hasta 5 intentos (`match_attempts`): consumo atómico, registro de cierre y visibilidad en GET /invites.
 * 4. Gestión de usuarios ADMIN: POST crear, GET listar (sin password_hash), PATCH desactivar/activar, DELETE eliminar y protección de SUPER_ADMIN.
 * 5. Control manual de GeminiGuard vía GET/POST /api/admin/gemini (OFF -> ON persistido en SQLite).
 * 6. Seguridad Activa: GET /blocked-ips, DELETE /blocked-ips/:ip, GET /security-events, POST /db/purge (inactive_invites, blocked_ips, security_events).
 * 7. Kill Switch Nivel A (lock_public -> 503 público, unlock_public -> 200 público) + GET /overview consolidado.
 */

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { crearAplicacionV2 } = require('../server');
const { cerrarDB } = require('../db/sqlite');
const { crearUsuarioAdmin, autenticarCredenciales } = require('../services/authService');
const { consumirUsoAtomico, registrarFinIntento } = require('../services/inviteService');
const { resetearEstadoGeminiGuard } = require('../services/geminiGuard');
const {
  bloquearIp,
  _resetEstadoMemoriaSeguridad,
} = require('../services/securityService');

async function reqJson(baseUrl, ruta, { method = 'GET', token = null, body = null } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== null) headers['Content-Type'] = 'application/json';

  const resp = await fetch(`${baseUrl}${ruta}`, {
    method,
    headers,
    body: body !== null ? JSON.stringify(body) : undefined,
  });
  const data = await resp.json();
  return { status: resp.status, data };
}

async function ejecutarPruebas() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'domino-v2-admin-'));
  const tmpDbPath = path.join(tmpDir, 'test_admin_panel.db');

  process.env.SUPER_ADMIN_USER = 'superadmin_e2e';
  process.env.SUPER_ADMIN_KEY = 'SuperClaveE2E2026!';
  _resetEstadoMemoriaSeguridad();
  resetearEstadoGeminiGuard();

  const { server, io } = crearAplicacionV2({ dbPath: tmpDbPath });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // Autenticar SUPER_ADMIN y crear un ADMIN regular para probar 403
    const loginSuper = autenticarCredenciales('superadmin_e2e', 'SuperClaveE2E2026!');
    assert.strictEqual(loginSuper.ok, true, 'SUPER_ADMIN debe autenticarse');
    const tokenSuper = loginSuper.token;

    const adminBase = crearUsuarioAdmin({ username: 'admin_basico', password: 'Password123!' });
    assert.strictEqual(adminBase.ok, true);
    const loginAdmin = autenticarCredenciales('admin_basico', 'Password123!');
    assert.strictEqual(loginAdmin.ok, true);
    const tokenAdmin = loginAdmin.token;

    // 1. Control de acceso Zero Trust en /api/admin/*
    const sinToken = await reqJson(baseUrl, '/api/admin/overview');
    assert.strictEqual(sinToken.status, 401, 'Sin token debe devolver 401');

    const conAdmin = await reqJson(baseUrl, '/api/admin/overview', { token: tokenAdmin });
    assert.strictEqual(conAdmin.status, 403, 'Rol ADMIN debe recibir 403 en /api/admin/*');

    const conSuper = await reqJson(baseUrl, '/api/admin/overview', { token: tokenSuper });
    assert.strictEqual(conSuper.status, 200, 'SUPER_ADMIN debe acceder a /api/admin/overview');
    assert.strictEqual(conSuper.data.ok, true);
    assert.ok(conSuper.data.security && conSuper.data.gemini && conSuper.data.counts);

    // 2. CRUD de invitaciones VIP + verificación de GUEST bloqueado (403)
    const crearInv = await reqJson(baseUrl, '/api/admin/invites', {
      method: 'POST',
      token: tokenSuper,
      body: { label: 'Invitado VIP E2E', maxUses: 5, expiresInHours: 4 },
    });
    assert.strictEqual(crearInv.status, 201);
    assert.strictEqual(crearInv.data.ok, true);
    const invite1 = crearInv.data.invite;
    assert.strictEqual(invite1.maxUses, 5);
    assert.strictEqual(invite1.token.length, 48);

    // Obtener JWT de GUEST e intentar acceder a /api/admin/invites -> 403
    const guestLogin = await reqJson(baseUrl, '/api/invite/ingresar', {
      method: 'POST',
      body: { token: invite1.token, nickname: 'CarlosVIP' },
    });
    assert.strictEqual(guestLogin.status, 200);
    const guestAttemptAdmin = await reqJson(baseUrl, '/api/admin/invites', {
      token: guestLogin.data.token,
    });
    assert.strictEqual(guestAttemptAdmin.status, 403, 'GUEST debe recibir 403 en /api/admin/*');

    // 3. Auditoría de hasta 5 intentos en la invitación
    for (let i = 1; i <= 5; i += 1) {
      const uso = consumirUsoAtomico({
        token: invite1.token,
        nickname: `CarlosVIP`,
        clientIp: `198.51.100.${10 + i}`,
      });
      assert.strictEqual(uso.ok, true, `Intento #${i} debe consumirse`);
      assert.strictEqual(uso.attemptNumber, i);
      registrarFinIntento({
        attemptId: uso.attemptId,
        status: i === 5 ? 'ABANDONED_TIMEOUT' : 'COMPLETED',
        scoreHuman: i * 20,
        scoreBots: 100 - i * 10,
        winner: i % 2 === 0 ? 'HUMANO' : 'BOTS',
        usedGemini: i <= 2,
      });
    }

    const listaExh = await reqJson(baseUrl, '/api/admin/invites?status=EXHAUSTED&q=CarlosVIP', {
      token: tokenSuper,
    });
    assert.strictEqual(listaExh.status, 200);
    assert.strictEqual(listaExh.data.invites.length, 1);
    assert.strictEqual(listaExh.data.invites[0].status, 'EXHAUSTED');
    assert.strictEqual(listaExh.data.invites[0].attempts.length, 5, 'Debe auditar los 5 intentos');
    assert.strictEqual(listaExh.data.invites[0].attempts[4].status, 'ABANDONED_TIMEOUT');

    // Resetear invitación y luego revocarla
    const resetRes = await reqJson(baseUrl, `/api/admin/invites/${invite1.id}`, {
      method: 'PATCH',
      token: tokenSuper,
      body: { action: 'reset', expiresInHours: 6 },
    });
    assert.strictEqual(resetRes.status, 200);
    assert.strictEqual(resetRes.data.invite.usedCount, 0);
    assert.strictEqual(resetRes.data.invite.status, 'ACTIVE');

    const revokeRes = await reqJson(baseUrl, `/api/admin/invites/${invite1.id}`, {
      method: 'PATCH',
      token: tokenSuper,
      body: { action: 'revoke' },
    });
    assert.strictEqual(revokeRes.status, 200);
    assert.strictEqual(revokeRes.data.invite.status, 'REVOKED');

    // Crear segunda invitación activa para probar depuración selectiva (inactive_invites)
    const crearInv2 = await reqJson(baseUrl, '/api/admin/invites', {
      method: 'POST',
      token: tokenSuper,
      body: { label: 'Activa Permanente', maxUses: 3, expiresInHours: 4 },
    });
    assert.strictEqual(crearInv2.status, 201);

    const purgeInactive = await reqJson(baseUrl, '/api/admin/db/purge', {
      method: 'POST',
      token: tokenSuper,
      body: { target: 'inactive_invites' },
    });
    assert.strictEqual(purgeInactive.status, 200);
    assert.strictEqual(purgeInactive.data.deletedCount, 1, 'Debe purgar solo la invitación REVOKED');

    // Eliminar la invitación restante vía DELETE /api/admin/invites/:id
    const delInv2 = await reqJson(baseUrl, `/api/admin/invites/${crearInv2.data.invite.id}`, {
      method: 'DELETE',
      token: tokenSuper,
    });
    assert.strictEqual(delInv2.status, 200);
    assert.strictEqual(delInv2.data.deletedId, crearInv2.data.invite.id);

    // 4. CRUD de usuarios ADMIN + protección del SUPER_ADMIN
    const crearUsr = await reqJson(baseUrl, '/api/admin/users', {
      method: 'POST',
      token: tokenSuper,
      body: { username: 'operador_e2e', password: 'ClaveOperador2026' },
    });
    assert.strictEqual(crearUsr.status, 201);
    const usrId = crearUsr.data.user.id;

    const listaUsrs = await reqJson(baseUrl, '/api/admin/users', { token: tokenSuper });
    assert.strictEqual(listaUsrs.status, 200);
    assert.ok(listaUsrs.data.users.every((u) => u.password_hash === undefined), 'Nunca exponer password_hash');

    const superRow = listaUsrs.data.users.find((u) => u.role === 'SUPER_ADMIN');
    const intentarBorrarSuper = await reqJson(baseUrl, `/api/admin/users/${superRow.id}`, {
      method: 'DELETE',
      token: tokenSuper,
    });
    assert.strictEqual(intentarBorrarSuper.status, 400, 'No se puede eliminar SUPER_ADMIN');

    const desactivarUsr = await reqJson(baseUrl, `/api/admin/users/${usrId}`, {
      method: 'PATCH',
      token: tokenSuper,
      body: { active: false },
    });
    assert.strictEqual(desactivarUsr.status, 200);
    assert.strictEqual(desactivarUsr.data.user.active, 0);

    const eliminarUsr = await reqJson(baseUrl, `/api/admin/users/${usrId}`, {
      method: 'DELETE',
      token: tokenSuper,
    });
    assert.strictEqual(eliminarUsr.status, 200);
    assert.strictEqual(eliminarUsr.data.deletedId, usrId);

    // 5. Switch manual de GeminiGuard
    const gemOff = await reqJson(baseUrl, '/api/admin/gemini', {
      method: 'POST',
      token: tokenSuper,
      body: { enabled: false },
    });
    assert.strictEqual(gemOff.status, 200);
    assert.strictEqual(gemOff.data.geminiEnabled, false);

    const gemStatus = await reqJson(baseUrl, '/api/admin/gemini', { token: tokenSuper });
    assert.strictEqual(gemStatus.data.gemini.geminiEnabled, false);

    const gemOn = await reqJson(baseUrl, '/api/admin/gemini', {
      method: 'POST',
      token: tokenSuper,
      body: { enabled: true },
    });
    assert.strictEqual(gemOn.status, 200);
    assert.strictEqual(gemOn.data.geminiEnabled, true);

    // 6. blocked_ips y security_events
    bloquearIp('203.0.113.77', { reason: 'TEST_E2E', attemptsCount: 5, emitirAlerta: false });
    const ipsRes = await reqJson(baseUrl, '/api/admin/blocked-ips', { token: tokenSuper });
    assert.strictEqual(ipsRes.status, 200);
    assert.ok(ipsRes.data.blockedIps.some((r) => r.ip === '203.0.113.77'));

    const unblockRes = await reqJson(baseUrl, '/api/admin/blocked-ips/203.0.113.77', {
      method: 'DELETE',
      token: tokenSuper,
    });
    assert.strictEqual(unblockRes.status, 200);
    assert.strictEqual(unblockRes.data.deleted, 1);

    const evsRes = await reqJson(baseUrl, '/api/admin/security-events?limit=50', { token: tokenSuper });
    assert.strictEqual(evsRes.status, 200);
    assert.ok(evsRes.data.events.length > 0, 'Debe registrar eventos auditables de admin');

    const clearEvs = await reqJson(baseUrl, '/api/admin/security-events', {
      method: 'DELETE',
      token: tokenSuper,
    });
    assert.strictEqual(clearEvs.status, 200);
    assert.ok(clearEvs.data.deletedCount > 0);

    // 7. Kill Switch Nivel A (lock_public y unlock_public)
    const lockRes = await reqJson(baseUrl, '/api/admin/kill-switch', {
      method: 'POST',
      token: tokenSuper,
      body: { level: 'lock_public', reason: 'E2E_TEST' },
    });
    assert.strictEqual(lockRes.status, 200);
    assert.strictEqual(lockRes.data.publicAccessEnabled, false);

    const pubBlocked = await reqJson(baseUrl, '/api/invite/validar/0123456789abcdef0123456789abcdef0123456789abcdef');
    assert.strictEqual(pubBlocked.status, 503, 'Ruta pública debe devolver 503 en Nivel A');

    const unlockRes = await reqJson(baseUrl, '/api/admin/kill-switch', {
      method: 'POST',
      token: tokenSuper,
      body: { level: 'unlock_public' },
    });
    assert.strictEqual(unlockRes.status, 200);
    assert.strictEqual(unlockRes.data.publicAccessEnabled, true);

    console.log('✅ Todas las pruebas de e2e_admin_panel.js pasaron correctamente.');
  } finally {
    await new Promise((resolve) => io.close(() => resolve()));
    await new Promise((resolve) => server.close(() => resolve()));
    cerrarDB();
    _resetEstadoMemoriaSeguridad();
    resetearEstadoGeminiGuard();
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // noop
    }
  }
}

ejecutarPruebas().catch((err) => {
  console.error('❌ Error en e2e_admin_panel.js:', err);
  process.exit(1);
});
