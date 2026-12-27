'use strict';

/**
 * Suite CLI obligatoria de Etapa 3 — Dominó WLOPERA v2
 * Valida: SQLite WAL, roles SUPER_ADMIN/ADMIN/GUEST, invitaciones (5 partidas / 4h),
 * expiración, revocación, 10 clics concurrentes (consumo atómico), estado EXHAUSTED 5/5
 * y sanitización de apodos.
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const {
  obtenerDB,
  inicializarEsquema,
  cerrarDB,
  formatearFechaSqliteUtc,
} = require('../db/sqlite');
const {
  ROLES_VALIDOS,
  inicializarSuperAdmin,
  crearUsuarioAdmin,
  autenticarCredenciales,
  firmarTokenRol,
  verificarTokenRol,
  requerirRol,
} = require('../services/authService');
const {
  MAX_APODO_GUEST,
  sanitizarApodo,
  crearInvitacion,
  validarInvitacion,
  consumirUsoAtomico,
  registrarFinIntento,
  actualizarODepurarInvitacion,
} = require('../services/inviteService');

const TEST_DB_PATH = path.join(__dirname, '..', 'data', `test_sqlite_invites_${process.pid}.db`);

function limpiarArchivosTest() {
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

function probarMiddlewareRol(middleware, token) {
  let statusCode = 200;
  let body = null;
  let nextLlamado = false;

  const req = {
    headers: token ? { authorization: `Bearer ${token}` } : {},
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

  return { statusCode, body, nextLlamado, auth: req.auth };
}

async function main() {
  limpiarArchivosTest();

  try {
    // 1. SQLite WAL y esquema completo de 6 tablas
    const db = obtenerDB(TEST_DB_PATH);
    inicializarEsquema(db);

    const modoWal = db.prepare('PRAGMA journal_mode;').get();
    assert.strictEqual(String(modoWal.journal_mode).toLowerCase(), 'wal', 'SQLite debe estar en modo WAL');

    const tablas = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all()
      .map((r) => r.name);
    for (const esperada of ['users', 'invites', 'match_attempts', 'blocked_ips', 'security_events', 'app_settings']) {
      assert.ok(tablas.includes(esperada), `Falta tabla requerida: ${esperada}`);
    }

    // 2. Roles SUPER_ADMIN único, ADMIN y middleware de autorización
    process.env.SUPER_ADMIN_USER = 'wlopera_root';
    process.env.SUPER_ADMIN_KEY = 'ClaveMaestra2026';

    const sa1 = inicializarSuperAdmin(db);
    const sa2 = inicializarSuperAdmin(db);
    assert.strictEqual(sa1.id, sa2.id, 'Debe existir un único SUPER_ADMIN en SQLite');

    const countSA = db.prepare("SELECT COUNT(*) AS total FROM users WHERE role = 'SUPER_ADMIN'").get();
    assert.strictEqual(Number(countSA.total), 1, 'Solo se permite 1 SUPER_ADMIN');

    const loginSA = autenticarCredenciales('wlopera_root', 'ClaveMaestra2026', db);
    assert.strictEqual(loginSA.ok, true, 'Login SUPER_ADMIN debe tener éxito');
    assert.strictEqual(loginSA.user.role, ROLES_VALIDOS.SUPER_ADMIN);

    const loginFallido = autenticarCredenciales('wlopera_root', 'incorrecta', db);
    assert.strictEqual(loginFallido.ok, false, 'Login con clave incorrecta debe fallar');

    const adminCreado = crearUsuarioAdmin({ username: 'moderador', password: 'AdminPass123' }, db);
    assert.strictEqual(adminCreado.ok, true, 'Debe permitir crear ADMIN');
    const loginAdmin = autenticarCredenciales('moderador', 'AdminPass123', db);
    assert.strictEqual(loginAdmin.ok, true);
    assert.strictEqual(loginAdmin.user.role, ROLES_VALIDOS.ADMIN);

    const guestToken = firmarTokenRol({ role: ROLES_VALIDOS.GUEST, inviteId: 1, inviteToken: 'a'.repeat(48), nickname: 'Invitado' });
    assert.strictEqual(verificarTokenRol(guestToken).role, ROLES_VALIDOS.GUEST);

    const soloSuperAdmin = requerirRol(ROLES_VALIDOS.SUPER_ADMIN);
    assert.strictEqual(probarMiddlewareRol(soloSuperAdmin, loginSA.token).nextLlamado, true);
    assert.strictEqual(probarMiddlewareRol(soloSuperAdmin, loginAdmin.token).statusCode, 403, 'ADMIN debe recibir 403 en ruta SUPER_ADMIN');
    assert.strictEqual(probarMiddlewareRol(soloSuperAdmin, guestToken).statusCode, 403, 'GUEST debe recibir 403 en ruta SUPER_ADMIN');
    assert.strictEqual(probarMiddlewareRol(soloSuperAdmin, null).statusCode, 401, 'Sin token debe recibir 401');

    // 3. Invitación válida (defaults: 5 partidas, 4h, token 48 hex)
    const invValida = crearInvitacion({ label: 'Invitado VIP Prueba' }, db);
    assert.strictEqual(invValida.ok, true);
    assert.strictEqual(invValida.invite.token.length, 48, 'Token debe tener 48 caracteres hex');
    assert.match(invValida.invite.token, /^[a-f0-9]{48}$/);
    assert.strictEqual(invValida.invite.maxUses, 5);
    assert.strictEqual(invValida.invite.usedCount, 0);
    assert.strictEqual(invValida.invite.remainingUses, 5);
    assert.ok(invValida.invite.remainingMs > 3.9 * 3600 * 1000 && invValida.invite.remainingMs <= 4.05 * 3600 * 1000, 'Expiración por defecto debe ser ~4h');

    const checkValida = validarInvitacion(invValida.invite.token, db);
    assert.strictEqual(checkValida.ok, true);
    assert.strictEqual(checkValida.code, 'ACTIVE');

    // 4. Token inválido
    const checkInvalida = validarInvitacion('token_que_no_existe_1234', db);
    assert.strictEqual(checkInvalida.ok, false);
    assert.strictEqual(checkInvalida.code, 'INVALID');

    const checkInvalidaHex = validarInvitacion('f'.repeat(48), db);
    assert.strictEqual(checkInvalidaHex.ok, false);
    assert.strictEqual(checkInvalidaHex.code, 'INVALID');

    // 5. Invitación expirada (4h vencidas)
    const haceCincoHoras = formatearFechaSqliteUtc(new Date(Date.now() - 5 * 3600 * 1000));
    const invExpirada = crearInvitacion({ label: 'Expirada', expiresAt: haceCincoHoras }, db);
    const checkExpirada = validarInvitacion(invExpirada.invite.token, db);
    assert.strictEqual(checkExpirada.ok, false);
    assert.strictEqual(checkExpirada.code, 'EXPIRED');

    const consumoExpirada = consumirUsoAtomico({ token: invExpirada.invite.token, nickname: 'Pedro' }, db);
    assert.strictEqual(consumoExpirada.ok, false);
    assert.strictEqual(consumoExpirada.code, 'EXPIRED');

    // 6. Invitación revocada
    const invRevocada = crearInvitacion({ label: 'Revocada' }, db);
    const resRevoke = actualizarODepurarInvitacion(invRevocada.invite.id, 'revoke', {}, db);
    assert.strictEqual(resRevoke.ok, true);
    assert.strictEqual(resRevoke.invite.status, 'REVOKED');

    const checkRevocada = validarInvitacion(invRevocada.invite.token, db);
    assert.strictEqual(checkRevocada.ok, false);
    assert.strictEqual(checkRevocada.code, 'REVOKED');

    const consumoRevocada = consumirUsoAtomico({ token: invRevocada.invite.token, nickname: 'Maria' }, db);
    assert.strictEqual(consumoRevocada.ok, false);
    assert.strictEqual(consumoRevocada.code, 'REVOKED');

    // 7. 10 clics concurrentes sobre invitación de 5 usos (consumo atómico sin doble cobro)
    const promesasConcurrentes = Array.from({ length: 10 }, (_, idx) =>
      Promise.resolve().then(() =>
        consumirUsoAtomico({
          token: invValida.invite.token,
          nickname: `Jugador ${idx + 1}`,
          clientIp: '198.51.100.10',
        }, db),
      ),
    );

    const resultados = await Promise.all(promesasConcurrentes);
    const exitosos = resultados.filter((r) => r.ok);
    const rechazados = resultados.filter((r) => !r.ok);

    assert.strictEqual(exitosos.length, 5, `Deben aprobarse exactamente 5 de 10 clics concurrentes (obtenido: ${exitosos.length})`);
    assert.strictEqual(rechazados.length, 5, 'Los 5 clics excedentes deben ser rechazados');

    const numerosIntento = exitosos.map((r) => r.attemptNumber).sort((a, b) => a - b);
    assert.deepStrictEqual(numerosIntento, [1, 2, 3, 4, 5], 'Los números de intento deben ser secuenciales 1..5');

    // 8. Estado 5/5 EXHAUSTED y registro de fin de intento
    const checkAgotada = validarInvitacion(invValida.invite.token, db);
    assert.strictEqual(checkAgotada.ok, false);
    assert.strictEqual(checkAgotada.code, 'EXHAUSTED');
    assert.strictEqual(checkAgotada.invite.usedCount, 5);
    assert.strictEqual(checkAgotada.invite.remainingUses, 0);

    const totalIntentosDb = db
      .prepare('SELECT COUNT(*) AS total FROM match_attempts WHERE invite_id = ?')
      .get(invValida.invite.id);
    assert.strictEqual(Number(totalIntentosDb.total), 5, 'Debe haber exactamente 5 filas en match_attempts');

    const cierreIntento = registrarFinIntento({
      attemptId: exitosos[0].attemptId,
      status: 'COMPLETED',
      scoreHuman: 104,
      scoreBots: 72,
      winner: 'HUMAN',
      usedGemini: true,
    }, db);
    assert.strictEqual(cierreIntento.ok, true);

    // 9. Sanitización estricta de apodos (XSS, símbolos, espacios, tope 20 chars)
    assert.strictEqual(sanitizarApodo('<script>alert(1)</script> Carlos   Pérez!'), 'alert1 Carlos Pérez');
    assert.strictEqual(sanitizarApodo('   Ana   María   '), 'Ana María');
    assert.strictEqual(sanitizarApodo('NombreDemasiadoLargo1234567890').length, MAX_APODO_GUEST);
    assert.strictEqual(sanitizarApodo('<b></b>!!!@@@'), '');

    const consumoApodoInvalido = consumirUsoAtomico({ token: invValida.invite.token, nickname: '<script></script>!!!' }, db);
    assert.strictEqual(consumoApodoInvalido.ok, false);
    assert.strictEqual(consumoApodoInvalido.code, 'INVALID_NICKNAME');

    console.log('✅ OK: backend/test/sqlite_invites.js (WAL, roles, 5/5, 4h expiración, revocación, 10 clics concurrentes, EXHAUSTED y sanitización)');
  } finally {
    limpiarArchivosTest();
  }
}

main().catch((err) => {
  console.error('❌ FALLO en sqlite_invites.js:', err);
  process.exit(1);
});
