'use strict';

/**
 * Servicio de invitaciones VIP (5 partidas por defecto, 4h de expiración,
 * consumo atómico en SQLite WAL y registro de intentos en match_attempts).
 */
const crypto = require('crypto');
const { obtenerDB, formatearFechaSqliteUtc } = require('../db/sqlite');

const MAX_APODO_GUEST = 20;
const DEFAULT_MAX_USES = 5;
const DEFAULT_EXPIRES_HOURS = 4;

/**
 * Sanitiza el apodo de un invitado VIP:
 * - Solo letras (incl. español), números, espacios, guion y guion bajo.
 * - Colapsa espacios múltiples, recorta extremos y limita a 20 caracteres.
 * @param {string} apodoRaw
 * @returns {string}
 */
function sanitizarApodo(apodoRaw) {
  const texto = String(apodoRaw == null ? '' : apodoRaw);
  // Elimina etiquetas HTML completas antes de filtrar caracteres
  const sinTags = texto.replace(/<[^>]*>/g, ' ');
  const soloPermitidos = sinTags.replace(/[^a-zA-Z0-9áéíóúÁÉÍÓÚñÑüÜ _-]/g, '');
  const limpio = soloPermitidos.replace(/\s+/g, ' ').trim();
  return limpio.slice(0, MAX_APODO_GUEST).trim();
}

/**
 * Parsea una fecha SQLite UTC ("YYYY-MM-DD HH:MM:SS") a timestamp ms.
 * @param {string} fechaSqlite
 * @returns {number}
 */
function parsearFechaSqliteUtc(fechaSqlite) {
  if (!fechaSqlite) return 0;
  const iso = String(fechaSqlite).includes('T')
    ? String(fechaSqlite)
    : `${String(fechaSqlite).replace(' ', 'T')}Z`;
  const ts = Date.parse(iso);
  return Number.isNaN(ts) ? 0 : ts;
}

/**
 * Construye el resumen público seguro de una fila de `invites`.
 * @param {object} row
 * @param {number} [ahoraMs]
 */
function resumirInvitacion(row, ahoraMs = Date.now()) {
  const expMs = parsearFechaSqliteUtc(row.expires_at);
  const remainingMs = Math.max(0, expMs - ahoraMs);
  const remainingUses = Math.max(0, Number(row.max_uses) - Number(row.used_count));

  return {
    id: row.id,
    token: row.token,
    label: row.label || '',
    maxUses: Number(row.max_uses),
    usedCount: Number(row.used_count),
    remainingUses,
    status: row.status,
    expiresAt: row.expires_at,
    remainingMs,
    createdAt: row.created_at,
    lastUsedAt: row.last_used_at || null,
  };
}

/**
 * Crea una nueva invitación VIP con token de 48 caracteres hexadecimales.
 * @param {{ label?: string, maxUses?: number, expiresInHours?: number, expiresAt?: string }} [opciones]
 * @param {import('node:sqlite').DatabaseSync} [dbOpcional]
 */
function crearInvitacion(opciones = {}, dbOpcional) {
  const db = dbOpcional || obtenerDB();
  const label = String(opciones.label || '').trim().slice(0, 60);
  const maxUsesRaw = Number(opciones.maxUses);
  const maxUses = Number.isInteger(maxUsesRaw) && maxUsesRaw > 0 && maxUsesRaw <= 100
    ? maxUsesRaw
    : DEFAULT_MAX_USES;

  const horasRaw = Number(opciones.expiresInHours);
  const horas = Number.isFinite(horasRaw) && horasRaw > 0 && horasRaw <= 720
    ? horasRaw
    : DEFAULT_EXPIRES_HOURS;

  const expiresAt = opciones.expiresAt
    ? String(opciones.expiresAt)
    : formatearFechaSqliteUtc(new Date(Date.now() + Math.round(horas * 3600 * 1000)));

  const token = crypto.randomBytes(24).toString('hex'); // 48 hex chars

  const res = db
    .prepare(`
      INSERT INTO invites (token, label, max_uses, used_count, status, expires_at)
      VALUES (?, ?, ?, 0, 'ACTIVE', ?)
    `)
    .run(token, label, maxUses, expiresAt);

  const fila = db.prepare('SELECT * FROM invites WHERE id = ?').get(Number(res.lastInsertRowid));
  return { ok: true, invite: resumirInvitacion(fila) };
}

/**
 * Sincroniza estados derivados (EXPIRED / EXHAUSTED) si la fila sigue marcada ACTIVE.
 * @param {object} row
 * @param {import('node:sqlite').DatabaseSync} db
 */
function sincronizarEstadoInvitacion(row, db) {
  if (!row || row.status !== 'ACTIVE') return row;

  const ahoraMs = Date.now();
  const expMs = parsearFechaSqliteUtc(row.expires_at);

  if (expMs <= ahoraMs) {
    db.prepare("UPDATE invites SET status = 'EXPIRED' WHERE id = ? AND status = 'ACTIVE'").run(row.id);
    return { ...row, status: 'EXPIRED' };
  }

  if (Number(row.used_count) >= Number(row.max_uses)) {
    db.prepare("UPDATE invites SET status = 'EXHAUSTED' WHERE id = ? AND status = 'ACTIVE'").run(row.id);
    return { ...row, status: 'EXHAUSTED' };
  }

  return row;
}

/**
 * Valida un token de invitación y retorna su estado actualizado.
 * @param {string} tokenRaw
 * @param {import('node:sqlite').DatabaseSync} [dbOpcional]
 */
function validarInvitacion(tokenRaw, dbOpcional) {
  const db = dbOpcional || obtenerDB();
  const token = String(tokenRaw || '').trim().toLowerCase();

  if (!token || !/^[a-f0-9]{16,96}$/.test(token)) {
    return { ok: false, code: 'INVALID', error: 'Enlace de invitación inválido' };
  }

  const filaRaw = db.prepare('SELECT * FROM invites WHERE token = ? LIMIT 1').get(token);
  if (!filaRaw) {
    return { ok: false, code: 'INVALID', error: 'Enlace de invitación no encontrado' };
  }

  const fila = sincronizarEstadoInvitacion(filaRaw, db);
  const invite = resumirInvitacion(fila);

  if (fila.status === 'REVOKED') {
    return { ok: false, code: 'REVOKED', error: 'Esta invitación fue revocada', invite };
  }
  if (fila.status === 'EXPIRED') {
    return { ok: false, code: 'EXPIRED', error: 'Esta invitación ha expirado', invite };
  }
  if (fila.status === 'EXHAUSTED') {
    return { ok: false, code: 'EXHAUSTED', error: 'Ya utilizaste todas tus partidas disponibles', invite };
  }

  return { ok: true, code: 'ACTIVE', invite };
}

/**
 * Consume atómicamente 1 uso de una invitación (UPDATE condicional en SQLite)
 * y crea el registro correspondiente en `match_attempts`.
 * Garantiza ausencia de doble cobro ante clics concurrentes.
 *
 * @param {{ token: string, nickname: string, clientIp?: string }} params
 * @param {import('node:sqlite').DatabaseSync} [dbOpcional]
 */
function consumirUsoAtomico({ token, nickname, clientIp = '' }, dbOpcional) {
  const db = dbOpcional || obtenerDB();
  const tokenLimpio = String(token || '').trim().toLowerCase();
  const apodoLimpio = sanitizarApodo(nickname);

  if (!apodoLimpio) {
    return { ok: false, code: 'INVALID_NICKNAME', error: 'Ingresa un apodo válido (máx. 20 caracteres)' };
  }

  if (!tokenLimpio || !/^[a-f0-9]{16,96}$/.test(tokenLimpio)) {
    return { ok: false, code: 'INVALID', error: 'Invitación inválida' };
  }

  db.exec('BEGIN IMMEDIATE');
  try {
    const previa = db.prepare('SELECT * FROM invites WHERE token = ? LIMIT 1').get(tokenLimpio);
    if (!previa) {
      db.exec('ROLLBACK');
      return { ok: false, code: 'INVALID', error: 'Invitación no encontrada' };
    }

    const ahoraUtc = formatearFechaSqliteUtc(new Date());

    // Actualización previa si venció por tiempo
    if (previa.status === 'ACTIVE' && previa.expires_at <= ahoraUtc) {
      db.prepare("UPDATE invites SET status = 'EXPIRED' WHERE id = ? AND status = 'ACTIVE'").run(previa.id);
      const expirada = db.prepare('SELECT * FROM invites WHERE id = ?').get(previa.id);
      db.exec('COMMIT');
      return {
        ok: false,
        code: 'EXPIRED',
        error: 'Esta invitación ha expirado',
        invite: resumirInvitacion(expirada),
      };
    }

    // UPDATE condicional atómico (invariante v2)
    const upd = db.prepare(`
      UPDATE invites
      SET used_count = used_count + 1,
          last_used_at = ?,
          status = CASE WHEN used_count + 1 >= max_uses THEN 'EXHAUSTED' ELSE status END
      WHERE token = ?
        AND status = 'ACTIVE'
        AND used_count < max_uses
        AND expires_at > ?
    `).run(ahoraUtc, tokenLimpio, ahoraUtc);

    if (upd.changes === 0) {
      const actual = db.prepare('SELECT * FROM invites WHERE id = ?').get(previa.id);
      db.exec('ROLLBACK');
      const code = actual ? actual.status : 'INVALID';
      const mensajes = {
        EXHAUSTED: 'Ya utilizaste todas tus partidas disponibles',
        EXPIRED: 'Esta invitación ha expirado',
        REVOKED: 'Esta invitación fue revocada',
      };
      return {
        ok: false,
        code,
        error: mensajes[code] || 'No se pudo consumir la invitación',
        invite: actual ? resumirInvitacion(actual) : null,
      };
    }

    const actualizada = db.prepare('SELECT * FROM invites WHERE id = ?').get(previa.id);
    const attemptNumber = Number(actualizada.used_count);

    const insIntento = db.prepare(`
      INSERT INTO match_attempts (
        invite_id, attempt_number, guest_nickname, client_ip, status, started_at
      ) VALUES (?, ?, ?, ?, 'IN_PROGRESS', ?)
    `).run(actualizada.id, attemptNumber, apodoLimpio, String(clientIp || '').slice(0, 64), ahoraUtc);

    db.exec('COMMIT');

    return {
      ok: true,
      attemptId: Number(insIntento.lastInsertRowid),
      attemptNumber,
      nickname: apodoLimpio,
      invite: resumirInvitacion(actualizada),
    };
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // noop
    }
    throw err;
  }
}

/**
 * Actualiza el marcador parcial y uso de Gemini de un intento en curso (`IN_PROGRESS`),
 * permitiendo reflejar el avance tras cada ronda en el Panel Super Admin.
 * @param {{ attemptId: number, scoreHuman?: number, scoreBots?: number, usedGemini?: boolean }} params
 * @param {import('node:sqlite').DatabaseSync} [dbOpcional]
 */
function actualizarProgresoIntento({
  attemptId,
  scoreHuman = 0,
  scoreBots = 0,
  usedGemini = false,
}, dbOpcional) {
  const db = dbOpcional || obtenerDB();
  const res = db.prepare(`
    UPDATE match_attempts
    SET score_human = ?,
        score_bots = ?,
        used_gemini = CASE WHEN used_gemini = 1 OR ? = 1 THEN 1 ELSE 0 END
    WHERE id = ? AND status = 'IN_PROGRESS'
  `).run(
    Number(scoreHuman) || 0,
    Number(scoreBots) || 0,
    usedGemini ? 1 : 0,
    Number(attemptId),
  );

  return { ok: res.changes > 0 };
}

/**
 * Registra el cierre de un intento de partida en `match_attempts`.
 * @param {{ attemptId: number, status: string, scoreHuman?: number, scoreBots?: number, winner?: string|null, usedGemini?: boolean }} params
 * @param {import('node:sqlite').DatabaseSync} [dbOpcional]
 */
function registrarFinIntento({
  attemptId,
  status,
  scoreHuman = 0,
  scoreBots = 0,
  winner = null,
  usedGemini = false,
}, dbOpcional) {
  const db = dbOpcional || obtenerDB();
  const estadosValidos = ['COMPLETED', 'ABANDONED_TIMEOUT', 'ABANDONED'];
  const estadoFinal = estadosValidos.includes(status) ? status : 'ABANDONED';
  const ahoraUtc = formatearFechaSqliteUtc(new Date());

  const res = db.prepare(`
    UPDATE match_attempts
    SET status = ?,
        score_human = ?,
        score_bots = ?,
        winner = ?,
        used_gemini = ?,
        ended_at = ?
    WHERE id = ?
  `).run(
    estadoFinal,
    Number(scoreHuman) || 0,
    Number(scoreBots) || 0,
    winner ? String(winner) : null,
    usedGemini ? 1 : 0,
    ahoraUtc,
    Number(attemptId),
  );

  return { ok: res.changes > 0 };
}

/**
 * Lista todas las invitaciones con sus intentos asociados (uso exclusivo SUPER_ADMIN).
 * @param {import('node:sqlite').DatabaseSync} [dbOpcional]
 */
function listarInvitacionesConIntentos(dbOpcional) {
  const db = dbOpcional || obtenerDB();
  const filas = db.prepare('SELECT * FROM invites ORDER BY id DESC').all();
  const stmtIntentos = db.prepare('SELECT * FROM match_attempts WHERE invite_id = ? ORDER BY attempt_number ASC, id ASC');

  return filas.map((filaRaw) => {
    const fila = sincronizarEstadoInvitacion(filaRaw, db);
    const intentos = stmtIntentos.all(fila.id);
    return {
      ...resumirInvitacion(fila),
      attempts: intentos,
    };
  });
}

/**
 * Operaciones administrativas sobre una invitación: revocar, resetear usos o eliminar.
 * @param {number} inviteId
 * @param {'revoke'|'reset'|'delete'} accion
 * @param {object} [datos]
 * @param {import('node:sqlite').DatabaseSync} [dbOpcional]
 */
function actualizarODepurarInvitacion(inviteId, accion, datos = {}, dbOpcional) {
  const db = dbOpcional || obtenerDB();
  const id = Number(inviteId);
  const existente = db.prepare('SELECT * FROM invites WHERE id = ?').get(id);
  if (!existente) {
    return { ok: false, error: 'Invitación no encontrada' };
  }

  if (accion === 'revoke') {
    db.prepare("UPDATE invites SET status = 'REVOKED' WHERE id = ?").run(id);
    const actualizada = db.prepare('SELECT * FROM invites WHERE id = ?').get(id);
    return { ok: true, invite: resumirInvitacion(actualizada) };
  }

  if (accion === 'reset') {
    const horas = Number(datos.expiresInHours) > 0 ? Number(datos.expiresInHours) : DEFAULT_EXPIRES_HOURS;
    const maxUsesRaw = Number(datos.maxUses);
    const nuevoMaxUses = Number.isInteger(maxUsesRaw) && maxUsesRaw > 0 && maxUsesRaw <= 100
      ? maxUsesRaw
      : Number(existente.max_uses);
    const nuevaExp = formatearFechaSqliteUtc(new Date(Date.now() + Math.round(horas * 3600 * 1000)));
    db.prepare("UPDATE invites SET used_count = 0, max_uses = ?, status = 'ACTIVE', expires_at = ? WHERE id = ?")
      .run(nuevoMaxUses, nuevaExp, id);
    const actualizada = db.prepare('SELECT * FROM invites WHERE id = ?').get(id);
    return { ok: true, invite: resumirInvitacion(actualizada) };
  }

  if (accion === 'delete') {
    db.prepare('DELETE FROM invites WHERE id = ?').run(id);
    return { ok: true, deletedId: id };
  }

  return { ok: false, error: 'Acción no soportada' };
}

/**
 * Depuración masiva de invitaciones en SQLite (uso exclusivo SUPER_ADMIN).
 * @param {'inactive'|'all'} [scope]
 * @param {import('node:sqlite').DatabaseSync} [dbOpcional]
 */
function depurarInvitaciones(scope = 'inactive', dbOpcional) {
  const db = dbOpcional || obtenerDB();
  // Sincronizar expiradas antes de depurar inactivas
  const activas = db.prepare("SELECT * FROM invites WHERE status = 'ACTIVE'").all();
  for (let i = 0; i < activas.length; i += 1) {
    sincronizarEstadoInvitacion(activas[i], db);
  }

  if (scope === 'all') {
    const res = db.prepare('DELETE FROM invites').run();
    return { ok: true, scope: 'all', deletedCount: Number(res.changes || 0) };
  }

  const res = db.prepare("DELETE FROM invites WHERE status IN ('EXHAUSTED', 'EXPIRED', 'REVOKED')").run();
  return { ok: true, scope: 'inactive', deletedCount: Number(res.changes || 0) };
}

/**
 * Depuración masiva de registros en `match_attempts` (uso exclusivo SUPER_ADMIN).
 * @param {'finished'|'all'} [scope]
 * @param {import('node:sqlite').DatabaseSync} [dbOpcional]
 */
function depurarIntentos(scope = 'finished', dbOpcional) {
  const db = dbOpcional || obtenerDB();
  if (scope === 'all') {
    const res = db.prepare('DELETE FROM match_attempts').run();
    return { ok: true, scope: 'all', deletedCount: Number(res.changes || 0) };
  }
  const res = db
    .prepare("DELETE FROM match_attempts WHERE status IN ('COMPLETED', 'ABANDONED', 'ABANDONED_TIMEOUT')")
    .run();
  return { ok: true, scope: 'finished', deletedCount: Number(res.changes || 0) };
}

module.exports = {
  MAX_APODO_GUEST,
  DEFAULT_MAX_USES,
  DEFAULT_EXPIRES_HOURS,
  sanitizarApodo,
  crearInvitacion,
  validarInvitacion,
  consumirUsoAtomico,
  actualizarProgresoIntento,
  registrarFinIntento,
  listarInvitacionesConIntentos,
  actualizarODepurarInvitacion,
  depurarInvitaciones,
  depurarIntentos,
  formatearFechaSqliteUtc,
};
