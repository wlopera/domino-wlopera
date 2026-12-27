'use strict';

/**
 * Router Express `/api/admin/*` — Exclusivo para `SUPER_ADMIN` (Etapa 7).
 *
 * Agrupa:
 * - Resumen operativo (`/overview`)
 * - CRUD y auditoría de invitaciones VIP e intentos (`1..5`) (`/invites`)
 * - Gestión de usuarios `ADMIN` (`/users`)
 * - Control manual de `GeminiGuard` (`/gemini`)
 * - Seguridad activa: estado, `blocked_ips`, `security_events` y Kill Switch Niveles A y B
 * - Depuración auditable de tablas SQLite (`/db/purge`)
 */
const express = require('express');
const { obtenerDB } = require('../db/sqlite');
const {
  ROLES_VALIDOS,
  requerirRol,
  crearUsuarioAdmin,
  listarUsuarios,
  actualizarUsuarioAdmin,
  eliminarUsuarioAdmin,
} = require('../services/authService');
const {
  crearInvitacion,
  listarInvitacionesConIntentos,
  actualizarODepurarInvitacion,
  depurarInvitaciones,
  depurarIntentos,
} = require('../services/inviteService');
const {
  obtenerEstadoGeminiGuard,
  setGeminiManual,
} = require('../services/geminiGuard');
const {
  obtenerEstadoSeguridad,
  listarIpsBloqueadas,
  desbloquearIp,
  limpiarIpsBloqueadas,
  listarEventosSeguridad,
  limpiarEventosSeguridad,
  registrarEventoSeguridad,
  activarBloqueoPublico,
  desactivarBloqueoPublico,
  ejecutarApagadoLimpio,
} = require('../services/securityService');

function obtenerContadoresDB() {
  const db = obtenerDB();
  const contar = (sql) => Number((db.prepare(sql).get() || {}).total || 0);
  return {
    invites: contar('SELECT COUNT(*) AS total FROM invites'),
    activeInvites: contar("SELECT COUNT(*) AS total FROM invites WHERE status = 'ACTIVE'"),
    attempts: contar('SELECT COUNT(*) AS total FROM match_attempts'),
    users: contar('SELECT COUNT(*) AS total FROM users'),
    blockedIps: contar('SELECT COUNT(*) AS total FROM blocked_ips'),
    securityEvents: contar('SELECT COUNT(*) AS total FROM security_events'),
  };
}

function rutasAdmin({ getIo = null, getServer = null } = {}) {
  const router = express.Router();

  // Toda ruta /api/admin/* requiere estrictamente rol SUPER_ADMIN (ADMIN/GUEST -> 403)
  router.use(requerirRol(ROLES_VALIDOS.SUPER_ADMIN));

  // ---- 1. Resumen general del Panel Super Admin -----------------------------
  router.get('/overview', (req, res) => {
    const io = typeof getIo === 'function' ? getIo() : null;
    return res.json({
      ok: true,
      security: obtenerEstadoSeguridad({ io }),
      gemini: obtenerEstadoGeminiGuard(),
      counts: obtenerContadoresDB(),
    });
  });

  // ---- 2. Invitaciones VIP (CRUD + auditoría de intentos 1..5) --------------
  router.get('/invites', (req, res) => {
    const statusFilter = String((req.query && req.query.status) || '').trim().toUpperCase();
    const q = String((req.query && req.query.q) || '').trim().toLowerCase();

    let lista = listarInvitacionesConIntentos();
    if (statusFilter && statusFilter !== 'ALL') {
      lista = lista.filter((inv) => inv.status === statusFilter);
    }
    if (q) {
      lista = lista.filter((inv) => {
        const enLabel = String(inv.label || '').toLowerCase().includes(q);
        const enToken = String(inv.token || '').toLowerCase().includes(q);
        const enIntentos = Array.isArray(inv.attempts) && inv.attempts.some(
          (a) => String(a.guest_nickname || '').toLowerCase().includes(q)
            || String(a.client_ip || '').toLowerCase().includes(q),
        );
        return enLabel || enToken || enIntentos;
      });
    }

    return res.json({ ok: true, invites: lista, total: lista.length });
  });

  router.post('/invites', (req, res) => {
    const body = req.body || {};
    const actor = (req.auth && req.auth.username) || 'SUPER_ADMIN';

    const resultado = crearInvitacion({
      label: body.label,
      maxUses: body.maxUses,
      expiresInHours: body.expiresInHours,
    });

    registrarEventoSeguridad({
      eventType: 'ADMIN_INVITE_CREATED',
      severity: 'INFO',
      clientIp: '',
      details: {
        actor,
        inviteId: resultado.invite.id,
        label: resultado.invite.label,
        maxUses: resultado.invite.maxUses,
        expiresAt: resultado.invite.expiresAt,
      },
    });

    return res.status(201).json(resultado);
  });

  router.patch('/invites/:id', (req, res) => {
    const id = Number(req.params && req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ ok: false, error: 'ID de invitación inválido' });
    }

    const body = req.body || {};
    const action = String(body.action || '').trim().toLowerCase();
    if (!['revoke', 'reset'].includes(action)) {
      return res.status(400).json({ ok: false, error: 'Acción inválida. Usa revoke o reset.' });
    }

    const resultado = actualizarODepurarInvitacion(id, action, {
      expiresInHours: body.expiresInHours,
      maxUses: body.maxUses,
    });
    if (!resultado.ok) {
      return res.status(404).json(resultado);
    }

    const actor = (req.auth && req.auth.username) || 'SUPER_ADMIN';
    registrarEventoSeguridad({
      eventType: 'ADMIN_INVITE_UPDATED',
      severity: 'INFO',
      clientIp: '',
      details: { actor, inviteId: id, action },
    });

    return res.json(resultado);
  });

  router.delete('/invites/:id', (req, res) => {
    const id = Number(req.params && req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ ok: false, error: 'ID de invitación inválido' });
    }

    const resultado = actualizarODepurarInvitacion(id, 'delete');
    if (!resultado.ok) {
      return res.status(404).json(resultado);
    }

    const actor = (req.auth && req.auth.username) || 'SUPER_ADMIN';
    registrarEventoSeguridad({
      eventType: 'ADMIN_INVITE_DELETED',
      severity: 'INFO',
      clientIp: '',
      details: { actor, inviteId: id },
    });

    return res.json(resultado);
  });

  // ---- 3. Gestión de usuarios ADMIN -----------------------------------------
  router.get('/users', (req, res) => {
    return res.json({ ok: true, users: listarUsuarios() });
  });

  router.post('/users', (req, res) => {
    const body = req.body || {};
    const resultado = crearUsuarioAdmin({
      username: body.username,
      password: body.password,
    });

    if (!resultado.ok) {
      return res.status(400).json(resultado);
    }

    const actor = (req.auth && req.auth.username) || 'SUPER_ADMIN';
    registrarEventoSeguridad({
      eventType: 'ADMIN_USER_CREATED',
      severity: 'INFO',
      clientIp: '',
      details: { actor, username: resultado.user.username },
    });

    return res.status(201).json(resultado);
  });

  router.patch('/users/:id', (req, res) => {
    const id = Number(req.params && req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ ok: false, error: 'ID de usuario inválido' });
    }

    const body = req.body || {};
    if (typeof body.active !== 'boolean') {
      return res.status(400).json({ ok: false, error: 'El campo active (boolean) es obligatorio' });
    }

    const resultado = actualizarUsuarioAdmin(id, { active: body.active });
    if (!resultado.ok) {
      return res.status(resultado.status || 400).json({ ok: false, error: resultado.error });
    }

    return res.json(resultado);
  });

  router.delete('/users/:id', (req, res) => {
    const id = Number(req.params && req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ ok: false, error: 'ID de usuario inválido' });
    }

    const resultado = eliminarUsuarioAdmin(id);
    if (!resultado.ok) {
      return res.status(resultado.status || 400).json({ ok: false, error: resultado.error });
    }

    const actor = (req.auth && req.auth.username) || 'SUPER_ADMIN';
    registrarEventoSeguridad({
      eventType: 'ADMIN_USER_DELETED',
      severity: 'INFO',
      clientIp: '',
      details: { actor, deletedUserId: id },
    });

    return res.json(resultado);
  });

  // ---- 4. Switch manual GeminiGuard -----------------------------------------
  router.get('/gemini', (req, res) => {
    return res.json({ ok: true, gemini: obtenerEstadoGeminiGuard() });
  });

  router.post('/gemini', (req, res) => {
    const body = req.body || {};
    if (typeof body.enabled !== 'boolean') {
      return res.status(400).json({ ok: false, error: 'El campo enabled (boolean) es obligatorio' });
    }
    const actor = (req.auth && req.auth.username) || 'SUPER_ADMIN';
    const resultado = setGeminiManual(body.enabled, { actor });
    return res.json(resultado);
  });

  // ---- 5. Seguridad Activa, blocked_ips y security_events -------------------
  router.get('/security/status', (req, res) => {
    const io = typeof getIo === 'function' ? getIo() : null;
    const estado = obtenerEstadoSeguridad({ io });
    return res.json({ ok: true, ...estado });
  });

  router.get('/blocked-ips', (req, res) => {
    return res.json({ ok: true, blockedIps: listarIpsBloqueadas() });
  });

  router.delete('/blocked-ips', (req, res) => {
    const resultado = limpiarIpsBloqueadas();
    const actor = (req.auth && req.auth.username) || 'SUPER_ADMIN';
    registrarEventoSeguridad({
      eventType: 'ADMIN_BLOCKED_IPS_CLEARED',
      severity: 'INFO',
      clientIp: '',
      details: { actor, deletedCount: resultado.deletedCount },
    });
    return res.json(resultado);
  });

  router.delete('/blocked-ips/:ip', (req, res) => {
    const ip = decodeURIComponent(String((req.params && req.params.ip) || '')).trim();
    if (!ip) {
      return res.status(400).json({ ok: false, error: 'IP requerida' });
    }
    const resultado = desbloquearIp(ip);
    return res.json(resultado);
  });

  router.get('/security-events', (req, res) => {
    const limit = Number((req.query && req.query.limit) || 60);
    const severity = String((req.query && req.query.severity) || '').trim().toUpperCase();
    let eventos = listarEventosSeguridad(limit);
    if (severity && severity !== 'ALL') {
      eventos = eventos.filter((ev) => ev.severity === severity);
    }
    return res.json({ ok: true, events: eventos, total: eventos.length });
  });

  router.delete('/security-events', (req, res) => {
    const resultado = limpiarEventosSeguridad();
    return res.json(resultado);
  });

  // ---- 6. Depuración auditable de SQLite ------------------------------------
  router.post('/db/purge', (req, res) => {
    const body = req.body || {};
    const target = String(body.target || '').trim().toLowerCase();
    const actor = (req.auth && req.auth.username) || 'SUPER_ADMIN';

    let resultado;
    if (target === 'inactive_invites') {
      resultado = depurarInvitaciones('inactive');
    } else if (target === 'all_invites') {
      resultado = depurarInvitaciones('all');
    } else if (target === 'finished_attempts') {
      resultado = depurarIntentos('finished');
    } else if (target === 'all_attempts') {
      resultado = depurarIntentos('all');
    } else if (target === 'blocked_ips') {
      resultado = limpiarIpsBloqueadas();
    } else if (target === 'security_events') {
      resultado = limpiarEventosSeguridad();
    } else {
      return res.status(400).json({
        ok: false,
        error: 'Target de depuración inválido.',
      });
    }

    if (target !== 'security_events') {
      registrarEventoSeguridad({
        eventType: 'ADMIN_DB_PURGE',
        severity: 'WARN',
        clientIp: '',
        details: { actor, target, deletedCount: resultado.deletedCount },
      });
    }

    return res.json({
      ok: true,
      target,
      deletedCount: resultado.deletedCount,
      counts: obtenerContadoresDB(),
    });
  });

  // ---- 7. Kill Switch (Nivel A: Bloqueo Público / Nivel B: Apagado Total) ---
  router.post('/kill-switch', (req, res) => {
    const body = req.body || {};
    const nivelRaw = String(body.level || 'lock_public').trim().toLowerCase();
    const reason = String(body.reason || 'MANUAL_SUPER_ADMIN').trim().slice(0, 120);
    const actor = (req.auth && req.auth.username) || 'SUPER_ADMIN';
    const io = typeof getIo === 'function' ? getIo() : null;
    const server = typeof getServer === 'function' ? getServer() : null;

    if (nivelRaw === 'a' || nivelRaw === 'lock_public') {
      const resultado = activarBloqueoPublico({ reason, actor, io });
      return res.json(resultado);
    }

    if (nivelRaw === 'unlock_public' || nivelRaw === 'restore_public') {
      const resultado = desactivarBloqueoPublico({ actor, io });
      return res.json(resultado);
    }

    if (nivelRaw === 'b' || nivelRaw === 'shutdown') {
      res.json({
        ok: true,
        level: 'B',
        shuttingDown: true,
        message: 'Apagado total limpio iniciado.',
      });
      setTimeout(() => {
        ejecutarApagadoLimpio({ reason, actor, io, server });
      }, 150);
      return undefined;
    }

    return res.status(400).json({
      ok: false,
      error: 'Nivel de Kill Switch inválido. Usa lock_public (A), unlock_public o shutdown (B).',
    });
  });

  return router;
}

module.exports = {
  rutasAdmin,
};
