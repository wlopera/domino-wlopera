'use strict';

/**
 * Router Express `/api/invite/*` para validación de invitaciones VIP,
 * emisión de JWT GUEST y consumo atómico de partidas.
 */
const express = require('express');
const {
  ROLES_VALIDOS,
  firmarTokenRol,
  requerirRol,
} = require('../services/authService');
const {
  sanitizarApodo,
  crearInvitacion,
  validarInvitacion,
  consumirUsoAtomico,
  listarInvitacionesConIntentos,
} = require('../services/inviteService');
const { obtenerSesionGuestActiva } = require('../bot-engine/sesionGuest');
const {
  CANALES_BOTS,
  validarNivelParaCanal,
} = require('../bot-engine/catalogoNivelesBot');
const {
  extraerIpReal,
  registrarIntentoFallido,
  middlewareAccesoPublico,
} = require('../services/securityService');

function construirResumenPublico(invite) {
  if (!invite) return null;
  return {
    label: invite.label,
    maxUses: invite.maxUses,
    usedCount: invite.usedCount,
    remainingUses: invite.remainingUses,
    status: invite.status,
    expiresAt: invite.expiresAt,
    remainingMs: invite.remainingMs,
  };
}

function rutasInvitaciones() {
  const router = express.Router();

  // GET /api/invite/validar/:token -> consulta pública de estado (no descuenta uso)
  router.get('/validar/:token', middlewareAccesoPublico(), (req, res) => {
    const token = req.params && req.params.token;
    const validacion = validarInvitacion(token);
    const sesionActiva = obtenerSesionGuestActiva(token);

    // Si hay una partida viva en RAM (ej. recarga F5 en la partida 5/5), permitir reanudar
    if (sesionActiva) {
      return res.json({
        ok: true,
        code: 'ACTIVE',
        hasActiveSession: true,
        activeNickname: sesionActiva.nickname,
        activeAttemptNumber: sesionActiva.attemptNumber,
        activeBotLevel: sesionActiva.nivelBots,
        invite: construirResumenPublico(validacion.invite),
      });
    }

    if (!validacion.ok) {
      const ip = extraerIpReal(req);
      const registro = registrarIntentoFallido(ip, 'INVALID_INVITE', {
        detalle: `Consulta de token ${validacion.code || 'INVALID'}`,
      });
      if (registro.blocked) {
        return res.status(403).json({
          ok: false,
          code: 'IP_BLOCKED',
          hasActiveSession: false,
          error: 'IP bloqueada por múltiples consultas con invitaciones inválidas.',
        });
      }
      const httpStatus = validacion.code === 'INVALID' ? 404 : 403;
      return res.status(httpStatus).json({
        ok: false,
        code: validacion.code,
        hasActiveSession: false,
        error: validacion.error,
        invite: construirResumenPublico(validacion.invite),
      });
    }

    return res.json({
      ok: true,
      code: validacion.code,
      hasActiveSession: false,
      invite: construirResumenPublico(validacion.invite),
    });
  });

  // POST /api/invite/ingresar -> valida token + sanitiza apodo y emite JWT GUEST (sin descontar aún)
  router.post('/ingresar', middlewareAccesoPublico(), (req, res) => {
    const body = req.body || {};
    const token = String(body.token || '').trim().toLowerCase();
    const sesionActiva = obtenerSesionGuestActiva(token);
    const nickname = sanitizarApodo(body.nickname || body.apodo || (sesionActiva && sesionActiva.nickname) || '');

    if (!nickname) {
      return res.status(400).json({
        ok: false,
        code: 'INVALID_NICKNAME',
        error: 'Escribe un apodo válido (solo letras, números y espacios, máx. 20 caracteres)',
      });
    }

    const validacion = validarInvitacion(token);
    if (!validacion.ok && !sesionActiva) {
      const ip = extraerIpReal(req);
      const registro = registrarIntentoFallido(ip, 'INVALID_INVITE', {
        detalle: `Ingreso con token ${validacion.code || 'INVALID'}`,
      });
      if (registro.blocked) {
        return res.status(403).json({
          ok: false,
          code: 'IP_BLOCKED',
          error: 'IP bloqueada por múltiples intentos con invitaciones inválidas.',
        });
      }
      const httpStatus = validacion.code === 'INVALID' ? 404 : 403;
      return res.status(httpStatus).json({
        ok: false,
        code: validacion.code,
        error: validacion.error,
        invite: construirResumenPublico(validacion.invite),
      });
    }

    const inviteObj = validacion.invite || { id: sesionActiva.inviteId, token };
    const jwtToken = firmarTokenRol({
      role: ROLES_VALIDOS.GUEST,
      inviteId: inviteObj.id,
      inviteToken: inviteObj.token,
      nickname: sesionActiva ? sesionActiva.nickname : nickname,
    });

    return res.json({
      ok: true,
      token: jwtToken,
      hasActiveSession: Boolean(sesionActiva),
      guest: {
        role: ROLES_VALIDOS.GUEST,
        nickname: sesionActiva ? sesionActiva.nickname : nickname,
        invite: construirResumenPublico(validacion.invite),
      },
    });
  });

  // POST /api/invite/iniciar-partida -> descuento atómico +1 al pulsar "Iniciar Nueva Partida"
  router.post('/iniciar-partida', middlewareAccesoPublico(), requerirRol(ROLES_VALIDOS.GUEST), (req, res) => {
    const auth = req.auth;
    const sesionActiva = obtenerSesionGuestActiva(auth.inviteToken);

    // Si ya existe una partida activa en RAM dentro de la ventana de gracia, reanudar sin doble cobro
    if (sesionActiva) {
      const estadoInv = validarInvitacion(auth.inviteToken);
      return res.json({
        ok: true,
        resumed: true,
        attemptId: sesionActiva.attemptId,
        attemptNumber: sesionActiva.attemptNumber,
        nickname: sesionActiva.nickname,
        activeBotLevel: sesionActiva.nivelBots,
        invite: construirResumenPublico(estadoInv.invite),
      });
    }

    const body = req.body || {};
    const nivelSolicitado = body.nivelBots !== undefined ? body.nivelBots : body.botLevel;
    if (nivelSolicitado !== undefined) {
      const validacionNivel = validarNivelParaCanal(nivelSolicitado, CANALES_BOTS.GUEST, 5);
      if (!validacionNivel.ok) {
        return res.status(400).json({
          ok: false,
          code: validacionNivel.code,
          error: validacionNivel.error,
        });
      }
    }

    const nickname = sanitizarApodo(body.nickname || auth.nickname);
    const clientIp = extraerIpReal(req);

    const consumo = consumirUsoAtomico({
      token: auth.inviteToken,
      nickname,
      clientIp,
    });

    if (!consumo.ok) {
      const httpStatus = consumo.code === 'INVALID_NICKNAME' ? 400 : 409;
      return res.status(httpStatus).json({
        ok: false,
        code: consumo.code,
        error: consumo.error,
        invite: construirResumenPublico(consumo.invite),
      });
    }

    return res.json({
      ok: true,
      resumed: false,
      attemptId: consumo.attemptId,
      attemptNumber: consumo.attemptNumber,
      nickname: consumo.nickname,
      invite: construirResumenPublico(consumo.invite),
    });
  });

  // POST /api/invite/crear -> exclusivo SUPER_ADMIN
  router.post('/crear', requerirRol(ROLES_VALIDOS.SUPER_ADMIN), (req, res) => {
    const body = req.body || {};
    const creada = crearInvitacion({
      label: body.label,
      maxUses: body.maxUses,
      expiresInHours: body.expiresInHours,
    });
    return res.status(201).json(creada);
  });

  // GET /api/invite/listar -> exclusivo SUPER_ADMIN
  router.get('/listar', requerirRol(ROLES_VALIDOS.SUPER_ADMIN), (req, res) => {
    const invites = listarInvitacionesConIntentos();
    return res.json({ ok: true, invites });
  });

  return router;
}

module.exports = {
  rutasInvitaciones,
};
