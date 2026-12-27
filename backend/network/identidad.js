'use strict';

// ============================================================
// IDENTIDAD (network/identidad.js)
//
// Emisión y validación de tokens JWT para los humanos que entran
// a las salas de la red local. Especificación: el token viaja en
// socket.handshake.auth.token; el middleware inyecta en el socket:
//   - id_usuario      (identificador único de la sesión)
//   - nombre_usuario  (nombre que eligió el jugador)
//   - tipo            ('HUMANO')
//
// Los sockets SIN token pasan como 'OBSERVADOR' (ambiente de
// estudio local, sin identidad) y no pueden operar sobre salas.
//
// El secreto es EFÍMERO (se regenera en cada arranque del backend):
// entorno local sin publicación externa, suficiente para la red V1.
// ============================================================

const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const { verificarTokenRol, ROLES_VALIDOS } = require('../services/authService');
const { estaAccesoPublicoHabilitado } = require('../services/securityService');

const SECRETO = crypto.randomBytes(32).toString('hex');
const EXPIRACION = '12h';

// Tope de longitud de un nombre de jugador. Es el MISMO contrato que
// MAX_NOMBRE en frontend/src/utils/nombre.js: el popup del menú deja escribir
// hasta 25 y el backend recorta aquí para que ninguna otra vía (API, cliente
// viejo, curl) pueda meter un nombre más largo en el token.
const MAX_NOMBRE = 25;

/**
 * Normaliza un nombre de jugador: primera letra en mayúscula, resto en
 * minúscula, sin espacios redundantes y sin pasar de 25 caracteres.
 *
 * El Camel Case se aplica AQUÍ, en el servidor, y no solo en el <input> del
 * menú: es el punto donde el nombre entra al sistema y desde donde se emite
 * el token que luego leen todas las salas. Normalizar en el servidor garantiza
 * que el dato guardado ya viene limpio, aunque el cliente no lo haya hecho.
 * OJO: NO se toca `id_usuario`, que se deriva del nombre en minúsculas y es
 * la identidad estable de la sesión (ver generarToken).
 */
function normalizarNombre(nombre) {
  const texto = String(nombre == null ? '' : nombre).replace(/\s+/g, ' ').trim();
  if (!texto) return '';
  return texto
    .split(' ')
    .map((palabra) => (palabra ? palabra.charAt(0).toUpperCase() + palabra.slice(1).toLowerCase() : ''))
    .join(' ')
    .slice(0, MAX_NOMBRE);
}

// Genera { token, id_usuario } para el nombre recibido en el menú de acceso.
function generarToken(nombre_usuario) {
  // El id se deriva del nombre en minúsculas (identidad estable, como antes);
  // el `nombre_usuario` que viaja en el token sí va normalizado.
  const base = normalizarNombre(nombre_usuario).toLowerCase()
    .replace(/[^a-z0-9]+/g, '_') || 'jugador';
  const id_usuario = `${base}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
  const nombre = normalizarNombre(nombre_usuario);
  const token = jwt.sign({ id_usuario, nombre_usuario: nombre }, SECRETO, { expiresIn: EXPIRACION });
  return { token, id_usuario, nombre_usuario: nombre };
}

// Express: POST /api/token { nombre_usuario } -> { token, id_usuario }.
function rutaToken(req, res) {
  const nombreLimpio = normalizarNombre((req.body && req.body.nombre_usuario) || '');
  if (!nombreLimpio) {
    return res.status(400).json({ ok: false, error: 'nombre_usuario es obligatorio' });
  }
  return res.json({ ok: true, ...generarToken(nombreLimpio) });
}

// Middleware de Socket.IO para el handshake. Se registra con io.use(...).
// Capa 2 (Seguridad Activa v2): exige JWT válido (authToken v2 o token de red)
// antes de asignar recursos o aceptar la conexión.
function autenticarSocket(socket, next) {
  const auth = (socket.handshake && socket.handshake.auth) || {};

  // 1. Autenticación v2 por JWT de rol (SUPER_ADMIN / ADMIN / GUEST)
  if (auth.authToken || auth.modo === 'GUEST') {
    const payloadV2 = verificarTokenRol(auth.authToken);
    if (!payloadV2 || !payloadV2.role) {
      return next(new Error('Token de autenticación v2 inválido o expirado'));
    }

    socket.authV2 = payloadV2;
    socket.role = payloadV2.role;

    if (payloadV2.role === ROLES_VALIDOS.GUEST) {
      if (!estaAccesoPublicoHabilitado()) {
        return next(new Error('PUBLIC_ACCESS_LOCKED'));
      }
      // Un GUEST solo puede entrar al canal aislado 'GUEST' (nunca a Bots IA Admin, Torneo IA ni Red)
      if (auth.modo !== 'GUEST') {
        return next(new Error('Acceso denegado: los invitados solo pueden acceder a la mesa VIP'));
      }
      socket.id_usuario = null;
      socket.nombre_usuario = payloadV2.nickname || 'Invitado';
      socket.tipo = 'GUEST';
      return next();
    }

    // SUPER_ADMIN o ADMIN: si también envían token de sala multijugador, validarlo
    if (auth.token) {
      try {
        const payload = jwt.verify(auth.token, SECRETO);
        socket.id_usuario = payload.id_usuario;
        socket.nombre_usuario = payload.nombre_usuario;
        socket.tipo = 'HUMANO';
        return next();
      } catch {
        return next(new Error('Token de sesión multijugador inválido o expirado'));
      }
    }

    socket.id_usuario = null;
    socket.nombre_usuario = payloadV2.username || payloadV2.role;
    socket.tipo = payloadV2.role;
    return next();
  }

  // 2. Autenticación de sala multijugador por JWT HS256 (POST /api/token)
  const token = auth.token;
  if (!token) {
    return next(new Error('Autenticación JWT requerida'));
  }

  try {
    const payload = jwt.verify(token, SECRETO);
    socket.id_usuario = payload.id_usuario;
    socket.nombre_usuario = payload.nombre_usuario;
    socket.tipo = 'HUMANO';
    return next();
  } catch {
    return next(new Error('Token de sesión inválido o expirado'));
  }
}

module.exports = {
  generarToken,
  rutaToken,
  autenticarSocket,
  normalizarNombre,
  MAX_NOMBRE,
};