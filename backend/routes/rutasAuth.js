'use strict';

/**
 * Router Express `/api/auth/*` para autenticación v2 (SUPER_ADMIN / ADMIN / GUEST).
 */
const express = require('express');
const {
  ROLES_VALIDOS,
  autenticarCredenciales,
  requerirRol,
} = require('../services/authService');
const { validarInvitacion } = require('../services/inviteService');
const {
  extraerIpReal,
  registrarIntentoFallido,
  limpiarIntentosExitosos,
  estaAccesoPublicoHabilitado,
} = require('../services/securityService');

function rutasAuth() {
  const router = express.Router();

  // GET /api/auth/public-status -> estado mínimo para pantalla Zero Trust (sin exponer datos sensibles)
  router.get('/public-status', (req, res) => {
    return res.json({
      ok: true,
      publicAccessEnabled: estaAccesoPublicoHabilitado(),
    });
  });

  // POST /api/auth/login -> { username, password }
  router.post('/login', (req, res) => {
    const body = req.body || {};
    const username = body.username || body.usuario || '';
    const password = body.password || body.clave || '';
    const ip = extraerIpReal(req);

    const resultado = autenticarCredenciales(username, password);
    if (!resultado.ok) {
      const registro = registrarIntentoFallido(ip, 'ADMIN_LOGIN', {
        detalle: `Login fallido para usuario "${String(username).slice(0, 32)}"`,
      });
      if (registro.blocked) {
        return res.status(403).json({
          ok: false,
          code: 'IP_BLOCKED',
          error: 'IP bloqueada por múltiples intentos fallidos de acceso.',
        });
      }
      return res.status(401).json({ ok: false, error: resultado.error });
    }

    limpiarIntentosExitosos(ip, 'ADMIN_LOGIN');

    return res.json({
      ok: true,
      token: resultado.token,
      user: resultado.user,
    });
  });

  // GET /api/auth/me -> valida JWT vigente y retorna perfil del rol actual
  router.get(
    '/me',
    requerirRol(ROLES_VALIDOS.SUPER_ADMIN, ROLES_VALIDOS.ADMIN, ROLES_VALIDOS.GUEST),
    (req, res) => {
      const auth = req.auth;

      if (auth.role === ROLES_VALIDOS.GUEST) {
        const estadoInv = validarInvitacion(auth.inviteToken);
        return res.json({
          ok: true,
          user: {
            role: ROLES_VALIDOS.GUEST,
            nickname: auth.nickname,
            inviteId: auth.inviteId,
            inviteToken: auth.inviteToken,
            invite: estadoInv.invite || null,
            inviteCode: estadoInv.code,
          },
        });
      }

      return res.json({
        ok: true,
        user: {
          id: auth.userId,
          username: auth.username,
          role: auth.role,
        },
      });
    },
  );

  // POST /api/auth/logout -> cierre limpio en cliente
  router.post('/logout', (req, res) => {
    return res.json({ ok: true });
  });

  return router;
}

module.exports = {
  rutasAuth,
};
