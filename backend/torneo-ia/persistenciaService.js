'use strict';

const fs = require('fs');
const path = require('path');

const configTorneoIA = require('./config/torneo_ia_config.json');
const { TOTAL_EQUIPOS, validarEsquemaEquiposIA } = require('./equiposService');

const SCHEMA_VERSION = String(configTorneoIA.version || '1.0.0');
const TIPO_TORNEO = String(configTorneoIA.tipoTorneo || 'BOTS_AVANZADOS');
const TORNEOS_IA_SAVES_DIR = path.resolve(__dirname, '..', 'torneos_ia_saves');
const MAX_ARCHIVOS_LISTADO = 500;
const ESTADOS_TORNEO_VALIDOS = new Set(['ACTIVO', 'FINALIZADO']);
const ESTADOS_PARTIDO_VALIDOS = new Set(['PENDIENTE', 'EN_CURSO', 'FINALIZADO']);

function sanitizarNombre(texto, fallback = 'torneo_ia') {
  const limpio = String(texto || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40);

  return limpio || fallback;
}

function asegurarDirectorioSavesIA() {
  if (!fs.existsSync(TORNEOS_IA_SAVES_DIR)) {
    fs.mkdirSync(TORNEOS_IA_SAVES_DIR, { recursive: true });
  }
  return TORNEOS_IA_SAVES_DIR;
}

function resolverRutaSeguraEnSavesIA(fileName) {
  const nombreRaw = String(fileName || '');
  const nombreBase = path.basename(nombreRaw);
  if (!nombreBase || nombreBase !== nombreRaw || !nombreBase.endsWith('.json')) {
    throw new Error('Nombre de archivo JSON inválido.');
  }

  const baseConSep = TORNEOS_IA_SAVES_DIR.endsWith(path.sep)
    ? TORNEOS_IA_SAVES_DIR
    : `${TORNEOS_IA_SAVES_DIR}${path.sep}`;
  const rutaFinal = path.resolve(TORNEOS_IA_SAVES_DIR, nombreBase);

  if (!rutaFinal.startsWith(baseConSep)) {
    throw new Error('Ruta fuera del directorio autorizado de respaldos de Torneo Bots IA.');
  }

  return rutaFinal;
}

function construirNombreArchivoRondaIA({ nombreTorneo, torneoId, fase, ronda }) {
  const nombre = sanitizarNombre(nombreTorneo, 'mundial_ia');
  const id = sanitizarNombre(torneoId, 'sin_id');
  const numFase = Number.isInteger(fase) && fase > 0 ? fase : 1;
  const numRonda = Number.isInteger(ronda) && ronda > 0 ? ronda : 1;

  return `torneo_ia_${nombre}_${id}_fase${numFase}_ronda${numRonda}_completa.json`;
}

function validarListaPartidos(partidos, idsEquipos, matchIdsVistos, etiqueta, errors) {
  if (!Array.isArray(partidos)) {
    errors.push(`${etiqueta} debe ser un arreglo de partidos.`);
    return;
  }

  const limite = Math.min(partidos.length, 64);
  for (let i = 0; i < limite; i += 1) {
    const match = partidos[i];
    if (!match || typeof match !== 'object') {
      errors.push(`${etiqueta}[${i}] es inválido.`);
      continue;
    }

    const matchId = match.matchId || match.id;
    if (!matchId || typeof matchId !== 'string') {
      errors.push(`${etiqueta}[${i}] no tiene matchId válido.`);
    } else if (matchIdsVistos.has(matchId)) {
      errors.push(`matchId duplicado en snapshot: ${matchId}.`);
    } else {
      matchIdsVistos.add(matchId);
    }

    if (!idsEquipos.has(match.teamAId) || !idsEquipos.has(match.teamBId)) {
      errors.push(`Partido ${matchId || i} referencia equipos inexistentes.`);
    } else if (match.teamAId === match.teamBId) {
      errors.push(`Partido ${matchId || i} enfrenta al mismo equipo contra sí mismo.`);
    }

    if (!ESTADOS_PARTIDO_VALIDOS.has(match.status)) {
      errors.push(`Partido ${matchId || i} tiene estado inválido: ${match.status}.`);
    }

    if (match.status === 'FINALIZADO') {
      const scoreAValido = typeof match.scoreA === 'number' && Number.isFinite(match.scoreA) && match.scoreA >= 0;
      const scoreBValido = typeof match.scoreB === 'number' && Number.isFinite(match.scoreB) && match.scoreB >= 0;
      if (!scoreAValido || !scoreBValido) {
        errors.push(`Partido finalizado ${matchId || i} tiene marcador inválido.`);
      }
      if (match.winnerTeamId !== match.teamAId && match.winnerTeamId !== match.teamBId) {
        errors.push(`Partido finalizado ${matchId || i} tiene winnerTeamId inválido.`);
      }
    }
  }
}

function validarSnapshotTorneoIA(snapshot) {
  const errors = [];

  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) {
    return { valid: false, errors: ['El JSON del torneo debe ser un objeto válido.'] };
  }

  // Guardia estricta de aislamiento: evita importar por error snapshots del Torneo Clásico
  if (snapshot.tipoTorneo !== TIPO_TORNEO) {
    errors.push(
      `Tipo de torneo incompatible: se requiere tipoTorneo="${TIPO_TORNEO}" (recibido: "${snapshot.tipoTorneo || 'ausente'}").`
    );
  }

  if (typeof snapshot.schemaVersion !== 'string' || !snapshot.schemaVersion.trim()) {
    errors.push('Falta schemaVersion en el snapshot.');
  }

  if (typeof snapshot.id !== 'string' || !snapshot.id.trim()) {
    errors.push('Falta el identificador id del torneo.');
  }

  if (typeof snapshot.name !== 'string' || !snapshot.name.trim()) {
    errors.push('Falta el nombre del torneo.');
  }

  if (!ESTADOS_TORNEO_VALIDOS.has(snapshot.status)) {
    errors.push(`Estado de torneo inválido: ${snapshot.status}.`);
  }

  if (![1, 2, 3].includes(snapshot.currentPhase)) {
    errors.push(`Fase actual inválida: ${snapshot.currentPhase}.`);
  }

  if (!Number.isInteger(snapshot.currentRound) || snapshot.currentRound < 1 || snapshot.currentRound > 10) {
    errors.push(`Ronda actual inválida: ${snapshot.currentRound}.`);
  }

  const validacionEquipos = validarEsquemaEquiposIA(snapshot.teams, TOTAL_EQUIPOS);
  if (!validacionEquipos.valid) {
    errors.push(...validacionEquipos.errors);
  }

  const idsEquipos = new Set(
    Array.isArray(snapshot.teams) ? snapshot.teams.map((t) => t && t.id).filter(Boolean) : []
  );

  if (!snapshot.phases || typeof snapshot.phases !== 'object' || Array.isArray(snapshot.phases)) {
    errors.push('Falta la estructura phases del torneo.');
    return { valid: false, errors };
  }

  const matchIdsVistos = new Set();
  const fasesClave = Object.keys(snapshot.phases).slice(0, 6);
  if (!fasesClave.includes('1')) {
    errors.push('El snapshot debe incluir al menos la Fase 1.');
  }

  if (!fasesClave.includes(String(snapshot.currentPhase))) {
    errors.push(`La fase actual (${snapshot.currentPhase}) no existe en phases.`);
  }

  for (let f = 0; f < fasesClave.length; f += 1) {
    const clave = fasesClave[f];
    const fase = snapshot.phases[clave];
    if (!fase || typeof fase !== 'object') {
      errors.push(`Fase ${clave} inválida.`);
      continue;
    }

    const grupos = Array.isArray(fase.groups) ? fase.groups : [];
    const limGrupos = Math.min(grupos.length, 8);
    for (let g = 0; g < limGrupos; g += 1) {
      const grupo = grupos[g];
      if (!grupo || typeof grupo !== 'object' || !grupo.id) {
        errors.push(`Grupo inválido en Fase ${clave} índice ${g}.`);
        continue;
      }

      if (!Array.isArray(grupo.teamIds) || grupo.teamIds.length !== 4) {
        errors.push(`Grupo ${grupo.id} (Fase ${clave}) debe tener 4 equipos.`);
      } else {
        for (let t = 0; t < grupo.teamIds.length; t += 1) {
          if (!idsEquipos.has(grupo.teamIds[t])) {
            errors.push(`Grupo ${grupo.id} contiene equipo desconocido: ${grupo.teamIds[t]}.`);
          }
        }
      }

      validarListaPartidos(
        grupo.matches,
        idsEquipos,
        matchIdsVistos,
        `Fase ${clave} Grupo ${grupo.id} matches`,
        errors
      );

      if (grupo.tiebreakMatches !== undefined) {
        validarListaPartidos(
          grupo.tiebreakMatches,
          idsEquipos,
          matchIdsVistos,
          `Fase ${clave} Grupo ${grupo.id} tiebreakMatches`,
          errors
        );
      }
    }
  }

  return {
    valid: errors.length === 0,
    errors,
  };
}

function guardarSnapshotRondaIA(snapshot, meta = {}) {
  const validacion = validarSnapshotTorneoIA(snapshot);
  if (!validacion.valid) {
    throw new Error(`Snapshot de Torneo Bots IA inválido: ${validacion.errors.join(' ')}`);
  }

  asegurarDirectorioSavesIA();

  const fileName = construirNombreArchivoRondaIA({
    nombreTorneo: meta.nombreTorneo || snapshot.name,
    torneoId: meta.torneoId || snapshot.id,
    fase: meta.fase || snapshot.currentPhase,
    ronda: meta.ronda || snapshot.currentRound,
  });

  const filePath = resolverRutaSeguraEnSavesIA(fileName);
  const payload = JSON.stringify(snapshot, null, 2);
  fs.writeFileSync(filePath, payload, 'utf8');

  const stats = fs.statSync(filePath);
  return {
    ok: true,
    fileName,
    filePath,
    sizeBytes: stats.size,
    savedAt: new Date().toISOString(),
  };
}

function listarSavesIA() {
  if (!fs.existsSync(TORNEOS_IA_SAVES_DIR)) {
    return [];
  }

  const entradas = fs.readdirSync(TORNEOS_IA_SAVES_DIR).slice(0, MAX_ARCHIVOS_LISTADO);
  const archivos = [];

  for (let i = 0; i < entradas.length; i += 1) {
    const entry = entradas[i];
    if (!entry.endsWith('.json')) {
      continue;
    }

    let rutaFinal;
    try {
      rutaFinal = resolverRutaSeguraEnSavesIA(entry);
    } catch {
      continue;
    }

    const stat = fs.lstatSync(rutaFinal);
    if (!stat.isFile()) {
      continue;
    }

    archivos.push({
      fileName: entry,
      sizeBytes: stat.size,
      updatedAt: stat.mtime.toISOString(),
    });
  }

  archivos.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
  return archivos;
}

function limpiarSavesIA() {
  if (!fs.existsSync(TORNEOS_IA_SAVES_DIR)) {
    return { ok: true, deletedCount: 0, deletedFiles: [] };
  }

  const entradas = fs.readdirSync(TORNEOS_IA_SAVES_DIR).slice(0, MAX_ARCHIVOS_LISTADO);
  const deletedFiles = [];

  for (let i = 0; i < entradas.length; i += 1) {
    const entry = entradas[i];
    if (!entry.endsWith('.json')) {
      continue;
    }

    let rutaFinal;
    try {
      rutaFinal = resolverRutaSeguraEnSavesIA(entry);
    } catch {
      continue;
    }

    const stat = fs.lstatSync(rutaFinal);
    if (!stat.isFile()) {
      continue;
    }

    fs.unlinkSync(rutaFinal);
    deletedFiles.push(entry);
  }

  return {
    ok: true,
    deletedCount: deletedFiles.length,
    deletedFiles,
  };
}

module.exports = {
  SCHEMA_VERSION,
  TIPO_TORNEO,
  TORNEOS_IA_SAVES_DIR,
  sanitizarNombre,
  asegurarDirectorioSavesIA,
  construirNombreArchivoRondaIA,
  validarSnapshotTorneoIA,
  guardarSnapshotRondaIA,
  listarSavesIA,
  limpiarSavesIA,
};
