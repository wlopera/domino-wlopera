'use strict';

/**
 * PersistenciaBots — Almacenamiento aislado de partidas del modo Bots Avanzados.
 *
 * Invariantes:
 * - Directorio dedicado `backend/bots_ia_saves/` (nunca toca `repartos/` ni `torneos_saves/`).
 * - Un archivo JSON por partida completa, actualizado al finalizar cada ronda.
 * - Sanitización estricta de IDs para impedir path traversal.
 * - Incluye helper para proyectar cualquier ronda al formato canónico de `useReproductor`.
 */

const fs = require('fs');
const path = require('path');

const BOTS_IA_SAVES_DIR = path.join(__dirname, '..', 'bots_ia_saves');

function asegurarDirectorio() {
  if (!fs.existsSync(BOTS_IA_SAVES_DIR)) {
    fs.mkdirSync(BOTS_IA_SAVES_DIR, { recursive: true });
  }
}

function sanitizarId(raw) {
  const limpio = String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 96);
  return limpio || `partida_${Date.now()}`;
}

function rutaArchivoPartida(partidaId) {
  const idSeguro = sanitizarId(partidaId);
  const nombre = idSeguro.endsWith('.json') ? idSeguro : `${idSeguro}.json`;
  const ruta = path.resolve(BOTS_IA_SAVES_DIR, nombre);
  const raiz = path.resolve(BOTS_IA_SAVES_DIR);
  if (!ruta.startsWith(raiz)) {
    throw new Error('Identificador de partida inválido.');
  }
  return ruta;
}

/**
 * Normaliza la estructura de una ronda guardada para asegurar campos consistentes.
 */
function normalizarRondaGuardada(ronda) {
  if (!ronda || typeof ronda !== 'object') {
    throw new Error('Datos de ronda inválidos.');
  }
  return {
    roundNumber: Number(ronda.roundNumber) || 1,
    fecha: ronda.fecha || new Date().toISOString(),
    salidorId: ronda.salidorId || null,
    requireDoubleSix: Boolean(ronda.requireDoubleSix),
    marcadorInicial: ronda.marcadorInicial
      ? { team1: Number(ronda.marcadorInicial.team1) || 0, team2: Number(ronda.marcadorInicial.team2) || 0 }
      : { team1: 0, team2: 0 },
    marcadorFinal: ronda.marcadorFinal
      ? { team1: Number(ronda.marcadorFinal.team1) || 0, team2: Number(ronda.marcadorFinal.team2) || 0 }
      : { team1: 0, team2: 0 },
    resultado: ronda.resultado || null,
    jugadores: Array.isArray(ronda.jugadores) ? ronda.jugadores : [],
    acciones: Array.isArray(ronda.acciones) ? ronda.acciones : [],
    historialDecisiones: Array.isArray(ronda.historialDecisiones) ? ronda.historialDecisiones : [],
    auditoriaMC: ronda.auditoriaMC || null
  };
}

/**
 * Crea o actualiza el JSON de una partida con los datos completos de una ronda finalizada.
 */
function guardarRondaEnPartida(partidaId, metaPartida, datosRonda) {
  asegurarDirectorio();
  const idSeguro = sanitizarId(partidaId);
  const ruta = rutaArchivoPartida(idSeguro);
  const rondaNorm = normalizarRondaGuardada(datosRonda);

  let registro = null;
  if (fs.existsSync(ruta)) {
    try {
      registro = JSON.parse(fs.readFileSync(ruta, 'utf8'));
    } catch {
      registro = null;
    }
  }

  const ahora = new Date().toISOString();
  if (!registro || typeof registro !== 'object') {
    registro = {
      version: 1,
      tipo: 'bots_avanzados_partida',
      partidaId: idSeguro,
      creadaEn: ahora,
      actualizadaEn: ahora,
      nombreHumano: (metaPartida && metaPartida.nombreHumano) || 'Jugador',
      nivelesPorBot: (metaPartida && metaPartida.nivelesPorBot) || {},
      equipos: (metaPartida && metaPartida.equipos) || null,
      marcador: (metaPartida && metaPartida.marcador) || { team1: 0, team2: 0 },
      finalizada: Boolean(metaPartida && metaPartida.finalizada),
      ganadorPartidoTeamId: (metaPartida && metaPartida.ganadorPartidoTeamId) || null,
      rondas: []
    };
  } else {
    registro.actualizadaEn = ahora;
    if (metaPartida && metaPartida.nombreHumano) registro.nombreHumano = metaPartida.nombreHumano;
    if (metaPartida && metaPartida.nivelesPorBot) registro.nivelesPorBot = metaPartida.nivelesPorBot;
    if (metaPartida && metaPartida.equipos) registro.equipos = metaPartida.equipos;
    if (metaPartida && metaPartida.marcador) registro.marcador = metaPartida.marcador;
    registro.finalizada = Boolean(metaPartida && metaPartida.finalizada);
    registro.ganadorPartidoTeamId = (metaPartida && metaPartida.ganadorPartidoTeamId) || registro.ganadorPartidoTeamId || null;
    if (!Array.isArray(registro.rondas)) registro.rondas = [];
  }

  const idxExistente = registro.rondas.findIndex((r) => r.roundNumber === rondaNorm.roundNumber);
  if (idxExistente >= 0) {
    registro.rondas[idxExistente] = rondaNorm;
  } else {
    registro.rondas.push(rondaNorm);
  }
  registro.rondas.sort((a, b) => a.roundNumber - b.roundNumber);

  fs.writeFileSync(ruta, JSON.stringify(registro, null, 2), 'utf8');
  return {
    partidaId: idSeguro,
    archivo: path.basename(ruta),
    totalRondas: registro.rondas.length
  };
}

/**
 * Guarda el resultado de auditoría Monte Carlo dentro de una ronda existente.
 */
function actualizarAuditoriaRonda(partidaId, numeroRonda, auditoriaMC) {
  const idSeguro = sanitizarId(partidaId);
  const ruta = rutaArchivoPartida(idSeguro);
  if (!fs.existsSync(ruta)) {
    return { ok: false, error: 'Archivo de partida no encontrado.' };
  }
  const registro = JSON.parse(fs.readFileSync(ruta, 'utf8'));
  const ronda = (registro.rondas || []).find((r) => Number(r.roundNumber) === Number(numeroRonda));
  if (!ronda) {
    return { ok: false, error: `Ronda ${numeroRonda} no encontrada en la partida.` };
  }
  ronda.auditoriaMC = auditoriaMC;
  registro.actualizadaEn = new Date().toISOString();
  fs.writeFileSync(ruta, JSON.stringify(registro, null, 2), 'utf8');
  return { ok: true, partidaId: idSeguro, roundNumber: ronda.roundNumber };
}

/**
 * Carga el JSON completo de una partida guardada.
 */
function cargarPartidaGuardada(partidaId) {
  const idSeguro = sanitizarId(partidaId);
  const ruta = rutaArchivoPartida(idSeguro);
  if (!fs.existsSync(ruta)) {
    return null;
  }
  return JSON.parse(fs.readFileSync(ruta, 'utf8'));
}

/**
 * Lista todas las partidas guardadas en `backend/bots_ia_saves/` (más recientes primero).
 */
function listarPartidasGuardadas() {
  asegurarDirectorio();
  const archivos = fs.readdirSync(BOTS_IA_SAVES_DIR)
    .filter((f) => f.endsWith('.json'));

  const resumenes = [];
  for (let i = 0; i < archivos.length; i++) {
    const archivo = archivos[i];
    const ruta = path.join(BOTS_IA_SAVES_DIR, archivo);
    try {
      const stat = fs.statSync(ruta);
      const data = JSON.parse(fs.readFileSync(ruta, 'utf8'));
      const rondas = Array.isArray(data.rondas) ? data.rondas : [];
      resumenes.push({
        partidaId: data.partidaId || archivo.replace(/\.json$/i, ''),
        archivo,
        creadaEn: data.creadaEn || stat.birthtime.toISOString(),
        actualizadaEn: data.actualizadaEn || stat.mtime.toISOString(),
        nombreHumano: data.nombreHumano || 'Jugador',
        nivelesPorBot: data.nivelesPorBot || {},
        marcador: data.marcador || { team1: 0, team2: 0 },
        totalRondas: rondas.length,
        rondasAuditadas: rondas.filter((r) => Boolean(r.auditoriaMC)).length,
        finalizada: Boolean(data.finalizada),
        tamanoBytes: stat.size
      });
    } catch {
      // Omitir archivos corruptos sin romper el listado
    }
  }

  resumenes.sort((a, b) => String(b.actualizadaEn).localeCompare(String(a.actualizadaEn)));
  return resumenes;
}

/**
 * Elimina un archivo de partida específico.
 */
function eliminarPartidaGuardada(partidaId) {
  const idSeguro = sanitizarId(partidaId);
  const ruta = rutaArchivoPartida(idSeguro);
  if (!fs.existsSync(ruta)) {
    return { ok: false, error: 'Partida no encontrada.' };
  }
  fs.unlinkSync(ruta);
  return { ok: true, partidaId: idSeguro };
}

/**
 * Limpia todos los JSON guardados dentro de `backend/bots_ia_saves/`.
 */
function limpiarPartidasGuardadas() {
  asegurarDirectorio();
  const archivos = fs.readdirSync(BOTS_IA_SAVES_DIR).filter((f) => f.endsWith('.json'));
  let eliminados = 0;
  for (let i = 0; i < archivos.length; i++) {
    try {
      fs.unlinkSync(path.join(BOTS_IA_SAVES_DIR, archivos[i]));
      eliminados += 1;
    } catch {
      // Continuar con el resto
    }
  }
  return { ok: true, eliminados };
}

/**
 * Convierte una ronda guardada al formato canónico que consume `useReproductor.js`.
 */
function construirReplayCanonicoDeRonda(ronda) {
  if (!ronda || !Array.isArray(ronda.jugadores) || !Array.isArray(ronda.acciones)) {
    return null;
  }

  return {
    version: 1,
    ronda: Number(ronda.roundNumber) || 1,
    modalidad: 'bots_ia',
    salidorId: ronda.salidorId || null,
    requireDoubleSix: Boolean(ronda.requireDoubleSix),
    jugadores: ronda.jugadores.map((j, idx) => ({
      id: j.id,
      nombre: j.nombre || j.name || j.id,
      silla: typeof j.silla === 'number' ? j.silla : idx,
      equipo: j.equipo || (idx % 2 === 0 ? 'A' : 'B'),
      esBot: j.esBot !== undefined ? Boolean(j.esBot) : j.type === 'bot',
      nivel: j.nivel ?? null,
      fichasIniciales: (j.fichasIniciales || []).map((f) => ({ left: f.left, right: f.right }))
    })),
    acciones: ronda.acciones.map((a, idx) => ({
      paso: Number(a.paso) || (idx + 1),
      jugadorId: a.jugadorId,
      tipo: a.tipo === 'pasar' || !a.ficha ? 'pasar' : 'jugar',
      ficha: a.ficha ? { left: a.ficha.left, right: a.ficha.right } : null,
      extremo: a.extremo || null,
      origen: a.origen || null,
      descripcion: a.descripcion || (a.tipo === 'pasar' ? 'Paso oficial' : '')
    }))
  };
}

module.exports = {
  BOTS_IA_SAVES_DIR,
  sanitizarId,
  guardarRondaEnPartida,
  actualizarAuditoriaRonda,
  cargarPartidaGuardada,
  listarPartidasGuardadas,
  eliminarPartidaGuardada,
  limpiarPartidasGuardadas,
  construirReplayCanonicoDeRonda
};
