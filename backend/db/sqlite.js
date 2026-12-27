'use strict';

/**
 * Persistencia SQLite en modo WAL para Dominó WLOPERA v2.
 * Utiliza el módulo nativo `node:sqlite` (Node.js 22+).
 */
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const DATA_DIR = path.join(__dirname, '..', 'data');
const DB_PATH = path.join(DATA_DIR, 'domino_v2.db');

let instanciaDb = null;
let rutaActiva = null;

/**
 * Formatea una fecha JS a UTC compatible con SQLite CURRENT_TIMESTAMP (YYYY-MM-DD HH:MM:SS).
 * @param {Date} fecha
 * @returns {string}
 */
function formatearFechaSqliteUtc(fecha = new Date()) {
  return fecha.toISOString().slice(0, 19).replace('T', ' ');
}

/**
 * Abre (o reutiliza) la conexión SQLite configurada en modo WAL.
 * @param {string} [customPath] Ruta alternativa (útil en pruebas automatizadas).
 * @returns {DatabaseSync}
 */
function obtenerDB(customPath) {
  if (!customPath && instanciaDb) {
    return instanciaDb;
  }

  const objetivo = customPath || DB_PATH;

  if (instanciaDb && rutaActiva === objetivo) {
    return instanciaDb;
  }

  if (instanciaDb && rutaActiva !== objetivo) {
    cerrarDB();
  }

  if (objetivo !== ':memory:') {
    const dir = path.dirname(objetivo);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }

  const db = new DatabaseSync(objetivo);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');

  instanciaDb = db;
  rutaActiva = objetivo;
  return db;
}

/**
 * Crea todas las tablas v2 si no existen y siembra valores iniciales en app_settings.
 * @param {DatabaseSync} [dbOpcional]
 * @returns {DatabaseSync}
 */
function inicializarEsquema(dbOpcional) {
  const db = dbOpcional || obtenerDB();

  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('SUPER_ADMIN', 'ADMIN')),
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS invites (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      token TEXT NOT NULL UNIQUE,
      label TEXT NOT NULL DEFAULT '',
      max_uses INTEGER NOT NULL DEFAULT 5 CHECK(max_uses > 0),
      used_count INTEGER NOT NULL DEFAULT 0 CHECK(used_count >= 0),
      status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK(status IN ('ACTIVE', 'EXHAUSTED', 'EXPIRED', 'REVOKED')),
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      last_used_at TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_invites_token ON invites(token);
    CREATE INDEX IF NOT EXISTS idx_invites_status ON invites(status);

    CREATE TABLE IF NOT EXISTS match_attempts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      invite_id INTEGER NOT NULL,
      attempt_number INTEGER NOT NULL,
      guest_nickname TEXT NOT NULL,
      client_ip TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'IN_PROGRESS' CHECK(status IN ('IN_PROGRESS', 'COMPLETED', 'ABANDONED_TIMEOUT', 'ABANDONED')),
      score_human INTEGER NOT NULL DEFAULT 0,
      score_bots INTEGER NOT NULL DEFAULT 0,
      winner TEXT,
      used_gemini INTEGER NOT NULL DEFAULT 0,
      started_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      ended_at TEXT,
      FOREIGN KEY (invite_id) REFERENCES invites(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_match_attempts_invite ON match_attempts(invite_id);

    CREATE TABLE IF NOT EXISTS blocked_ips (
      ip TEXT PRIMARY KEY,
      reason TEXT NOT NULL DEFAULT '',
      attempts_count INTEGER NOT NULL DEFAULT 1,
      blocked_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS security_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      event_type TEXT NOT NULL,
      severity TEXT NOT NULL DEFAULT 'INFO' CHECK(severity IN ('INFO', 'WARN', 'HIGH', 'CRITICAL')),
      client_ip TEXT NOT NULL DEFAULT '',
      details_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE INDEX IF NOT EXISTS idx_security_events_created ON security_events(created_at);

    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
  `);

  const insertarSetting = db.prepare(`
    INSERT OR IGNORE INTO app_settings (key, value, updated_at)
    VALUES (?, ?, CURRENT_TIMESTAMP)
  `);
  insertarSetting.run('gemini_enabled', 'true');
  insertarSetting.run('public_access_enabled', 'true');

  return db;
}

/**
 * Cierra limpiamente la instancia activa de SQLite.
 */
function cerrarDB() {
  if (instanciaDb) {
    try {
      instanciaDb.close();
    } catch {
      // noop si ya estaba cerrada
    }
    instanciaDb = null;
    rutaActiva = null;
  }
}

module.exports = {
  obtenerDB,
  inicializarEsquema,
  cerrarDB,
  formatearFechaSqliteUtc,
  DB_PATH,
};
