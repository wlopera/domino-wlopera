'use strict';

/**
 * Servicio de autenticación y roles Zero Trust (SUPER_ADMIN / ADMIN / GUEST)
 * para Dominó WLOPERA v2.
 */
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const { obtenerDB } = require('../db/sqlite');

const JWT_SECRET = (process.env.JWT_SECRET && process.env.JWT_SECRET.trim())
  || crypto.randomBytes(32).toString('hex');

const EXPIRACION_ADMIN = '12h';
const EXPIRACION_GUEST = '6h';

const ROLES_VALIDOS = Object.freeze({
  SUPER_ADMIN: 'SUPER_ADMIN',
  ADMIN: 'ADMIN',
  GUEST: 'GUEST',
});

/**
 * Genera hash seguro scrypt con salt aleatorio de 16 bytes.
 * Formato almacenado: "scrypt:<saltHex>:<derivedKeyHex>".
 * @param {string} password
 * @returns {string}
 */
function hashPassword(password) {
  const texto = String(password || '');
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(texto, salt, 64).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

/**
 * Verifica una contraseña contra un hash generado con hashPassword.
 * @param {string} password
 * @param {string} storedHash
 * @returns {boolean}
 */
function verifyPassword(password, storedHash) {
  if (!storedHash || typeof storedHash !== 'string') return false;
  const partes = storedHash.split(':');
  if (partes.length !== 3 || partes[0] !== 'scrypt') return false;

  const salt = partes[1];
  const expectedHex = partes[2];
  const derived = crypto.scryptSync(String(password || ''), salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');

  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

/**
 * Siembra o sincroniza el único registro SUPER_ADMIN desde variables de entorno.
 * Nunca crea un segundo SUPER_ADMIN.
 * @param {import('node:sqlite').DatabaseSync} [dbOpcional]
 * @returns {{ id: number, username: string, role: string }}
 */
function inicializarSuperAdmin(dbOpcional) {
  const db = dbOpcional || obtenerDB();

  const username = String(process.env.SUPER_ADMIN_USER || 'superadmin').trim().toLowerCase();
  const claveRaw = process.env.SUPER_ADMIN_KEY || process.env.CLAVE_ADMIN_SALA || '12345';
  const passwordHash = hashPassword(String(claveRaw).trim());

  const existente = db
    .prepare("SELECT id, username, role FROM users WHERE role = 'SUPER_ADMIN' LIMIT 1")
    .get();

  if (!existente) {
    const res = db
      .prepare("INSERT INTO users (username, password_hash, role, active) VALUES (?, ?, 'SUPER_ADMIN', 1)")
      .run(username, passwordHash);
    return { id: Number(res.lastInsertRowid), username, role: ROLES_VALIDOS.SUPER_ADMIN };
  }

  db.prepare("UPDATE users SET username = ?, password_hash = ?, active = 1 WHERE id = ?")
    .run(username, passwordHash, existente.id);

  return { id: existente.id, username, role: ROLES_VALIDOS.SUPER_ADMIN };
}

/**
 * Crea un usuario con rol ADMIN (nunca SUPER_ADMIN).
 * @param {{ username: string, password: string }} datos
 * @param {import('node:sqlite').DatabaseSync} [dbOpcional]
 */
function crearUsuarioAdmin({ username, password }, dbOpcional) {
  const db = dbOpcional || obtenerDB();
  const usuarioLimpio = String(username || '').trim().toLowerCase();
  const claveLimpia = String(password || '').trim();

  if (!usuarioLimpio || usuarioLimpio.length < 3 || usuarioLimpio.length > 40) {
    return { ok: false, error: 'El usuario debe tener entre 3 y 40 caracteres' };
  }
  if (!claveLimpia || claveLimpia.length < 4) {
    return { ok: false, error: 'La contraseña debe tener al menos 4 caracteres' };
  }

  const yaExiste = db.prepare('SELECT id FROM users WHERE username = ?').get(usuarioLimpio);
  if (yaExiste) {
    return { ok: false, error: 'El nombre de usuario ya existe' };
  }

  const passwordHash = hashPassword(claveLimpia);
  const res = db
    .prepare("INSERT INTO users (username, password_hash, role, active) VALUES (?, ?, 'ADMIN', 1)")
    .run(usuarioLimpio, passwordHash);

  return {
    ok: true,
    user: {
      id: Number(res.lastInsertRowid),
      username: usuarioLimpio,
      role: ROLES_VALIDOS.ADMIN,
      active: 1,
    },
  };
}

/**
 * Lista todos los usuarios registrados sin exponer hashes de contraseña.
 * @param {import('node:sqlite').DatabaseSync} [dbOpcional]
 */
function listarUsuarios(dbOpcional) {
  const db = dbOpcional || obtenerDB();
  return db
    .prepare('SELECT id, username, role, active, created_at FROM users ORDER BY id ASC')
    .all();
}

/**
 * Activa o desactiva un usuario con rol ADMIN (nunca permite desactivar SUPER_ADMIN).
 * @param {number} userId
 * @param {{ active: boolean }} datos
 * @param {import('node:sqlite').DatabaseSync} [dbOpcional]
 */
function actualizarUsuarioAdmin(userId, { active }, dbOpcional) {
  const db = dbOpcional || obtenerDB();
  const id = Number(userId);
  const existente = db
    .prepare('SELECT id, username, role, active, created_at FROM users WHERE id = ?')
    .get(id);

  if (!existente) {
    return { ok: false, status: 404, error: 'Usuario no encontrado' };
  }
  if (existente.role === ROLES_VALIDOS.SUPER_ADMIN) {
    return { ok: false, status: 400, error: 'No se puede desactivar al SUPER_ADMIN' };
  }

  const nuevoActivo = active ? 1 : 0;
  db.prepare('UPDATE users SET active = ? WHERE id = ?').run(nuevoActivo, id);
  const actualizado = db
    .prepare('SELECT id, username, role, active, created_at FROM users WHERE id = ?')
    .get(id);
  return { ok: true, user: actualizado };
}

/**
 * Elimina un usuario con rol ADMIN (nunca permite eliminar SUPER_ADMIN).
 * @param {number} userId
 * @param {import('node:sqlite').DatabaseSync} [dbOpcional]
 */
function eliminarUsuarioAdmin(userId, dbOpcional) {
  const db = dbOpcional || obtenerDB();
  const id = Number(userId);
  const existente = db
    .prepare('SELECT id, username, role FROM users WHERE id = ?')
    .get(id);

  if (!existente) {
    return { ok: false, status: 404, error: 'Usuario no encontrado' };
  }
  if (existente.role === ROLES_VALIDOS.SUPER_ADMIN) {
    return { ok: false, status: 400, error: 'No se puede eliminar al SUPER_ADMIN' };
  }

  db.prepare('DELETE FROM users WHERE id = ?').run(id);
  return { ok: true, deletedId: id };
}

/**
 * Autentica credenciales contra la tabla users (SUPER_ADMIN o ADMIN).
 * @param {string} username
 * @param {string} password
 * @param {import('node:sqlite').DatabaseSync} [dbOpcional]
 */
function autenticarCredenciales(username, password, dbOpcional) {
  const db = dbOpcional || obtenerDB();
  const usuarioLimpio = String(username || '').trim().toLowerCase();
  const claveLimpia = String(password || '').trim();

  if (!usuarioLimpio || !claveLimpia) {
    return { ok: false, error: 'Usuario y contraseña obligatorios' };
  }

  const fila = db
    .prepare('SELECT id, username, password_hash, role, active FROM users WHERE username = ? LIMIT 1')
    .get(usuarioLimpio);

  if (!fila || !fila.active) {
    return { ok: false, error: 'Credenciales inválidas' };
  }

  if (!verifyPassword(claveLimpia, fila.password_hash)) {
    return { ok: false, error: 'Credenciales inválidas' };
  }

  const user = {
    id: fila.id,
    username: fila.username,
    role: fila.role,
  };

  const token = firmarTokenRol({
    userId: user.id,
    username: user.username,
    role: user.role,
  });

  return { ok: true, token, user };
}

/**
 * Firma un JWT HS256 con el rol correspondiente.
 * @param {object} payload
 * @returns {string}
 */
function firmarTokenRol(payload) {
  const esGuest = payload && payload.role === ROLES_VALIDOS.GUEST;
  const expiresIn = esGuest ? EXPIRACION_GUEST : EXPIRACION_ADMIN;
  return jwt.sign(payload, JWT_SECRET, { expiresIn });
}

/**
 * Verifica y decodifica un JWT v2. Retorna null si es inválido o expirado.
 * @param {string} token
 * @returns {object|null}
 */
function verificarTokenRol(token) {
  if (!token || typeof token !== 'string') return null;
  try {
    return jwt.verify(token, JWT_SECRET);
  } catch {
    return null;
  }
}

/**
 * Extrae el token Bearer del header Authorization o x-auth-token.
 * @param {import('express').Request} req
 * @returns {string|null}
 */
function extraerTokenHttp(req) {
  const authHeader = req.headers && req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  const altHeader = req.headers && req.headers['x-auth-token'];
  if (typeof altHeader === 'string' && altHeader.trim()) {
    return altHeader.trim();
  }
  return null;
}

/**
 * Middleware Express que exige JWT válido y uno de los roles permitidos.
 * @param  {...string} rolesPermitidos
 */
function requerirRol(...rolesPermitidos) {
  return (req, res, next) => {
    const token = extraerTokenHttp(req);
    if (!token) {
      return res.status(401).json({ ok: false, error: 'Autenticación requerida' });
    }

    const payload = verificarTokenRol(token);
    if (!payload || !payload.role) {
      return res.status(401).json({ ok: false, error: 'Token inválido o expirado' });
    }

    if (rolesPermitidos.length > 0 && !rolesPermitidos.includes(payload.role)) {
      return res.status(403).json({ ok: false, error: 'Acceso denegado para este rol' });
    }

    req.auth = payload;
    return next();
  };
}

/**
 * Helper de verificación JWT v2 para Socket.IO (compatible con handshake.auth.authToken).
 * @param {import('socket.io').Socket} socket
 * @param {Function} next
 */
function autenticarSocketV2(socket, next) {
  const token = socket.handshake && socket.handshake.auth
    && (socket.handshake.auth.authToken || socket.handshake.auth.v2Token);
  if (!token) {
    return next(new Error('Token de autenticación v2 requerido'));
  }
  const payload = verificarTokenRol(token);
  if (!payload || !payload.role) {
    return next(new Error('Token de autenticación v2 inválido o expirado'));
  }
  socket.authV2 = payload;
  socket.role = payload.role;
  return next();
}

module.exports = {
  ROLES_VALIDOS,
  hashPassword,
  verifyPassword,
  inicializarSuperAdmin,
  crearUsuarioAdmin,
  listarUsuarios,
  actualizarUsuarioAdmin,
  eliminarUsuarioAdmin,
  autenticarCredenciales,
  firmarTokenRol,
  verificarTokenRol,
  extraerTokenHttp,
  requerirRol,
  autenticarSocketV2,
};
