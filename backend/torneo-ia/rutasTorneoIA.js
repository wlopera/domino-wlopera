'use strict';

/**
 * rutasTorneoIA.js — Router Express (/api/torneo-ia/*) y handlers Socket.IO (torneo_ia_*).
 *
 * Aislamiento quíntuple estricto:
 * - Independiente de Modo Estudio, Red Local, Torneo Clásico y Bots Avanzados.
 * - Protegido con CLAVE_MODO_BOTS (validarClaveBots).
 * - Candado anti-simulaciones concurrentes por torneoId.
 * - Al detener o finalizar cualquier sesión en vivo, invoca sesion.stop() para liberar MemoriaPublica.
 */

const express = require('express');
const { extraerTokenHttp, verificarTokenRol, ROLES_VALIDOS } = require('../services/authService');
const { generarEquiposTorneoIA } = require('./equiposService');
const {
  sanitizarNombre,
  validarSnapshotTorneoIA,
  listarSavesIA,
  limpiarSavesIA,
} = require('./persistenciaService');
const {
  META_PUNTOS_PARTIDO,
  crearTorneoIA,
  puedeEjecutarPartidoIA,
  registrarResultadoPartidoIA,
  obtenerPartidosRondaActualIA,
  obtenerResumenGrupoIA,
  obtenerHistorialEquipoIA,
} = require('./torneoEngine');
const { simularLoteSecuencialIA } = require('./runnerHeadlessIA');
const { crearSesionTorneoIA } = require('./sesionTorneoIA');
const {
  CANALES_BOTS,
  validarNivelParaCanal,
} = require('../bot-engine/catalogoNivelesBot');

const torneosIAActivos = new Map();
const sesionesIAActivas = new Map();
const simulacionesIAEnCurso = new Set();
const timersDesconexionIA = new Map();

const GRACIA_DESCONEXION_MS = 5000;
const MAX_FASES_NORMALIZAR = 6;
const MAX_GRUPOS_NORMALIZAR = 8;
const MAX_PARTIDOS_NORMALIZAR = 64;

function roomDeTorneoIA(torneoId) {
  return `torneo_ia_${torneoId}`;
}

function verificarClaveBots(claveEnviada) {
  const claveEsperada = process.env.CLAVE_MODO_BOTS;
  if (!claveEsperada) return true;
  if (!claveEnviada) return false;
  return String(claveEnviada).trim() === String(claveEsperada).trim();
}

function validarClaveBots(req, res, next) {
  // Bloqueo estricto: un JWT con rol GUEST jamás puede acceder a Torneo Bots IA
  const tokenV2 = extraerTokenHttp(req);
  if (tokenV2) {
    const payloadV2 = verificarTokenRol(tokenV2);
    if (payloadV2 && payloadV2.role === ROLES_VALIDOS.GUEST) {
      return res.status(403).json({
        ok: false,
        error: 'Acceso denegado: los invitados no pueden acceder a Torneo Bots IA.',
      });
    }
  }

  const claveEnviada =
    req.headers['x-clave-bots'] ||
    (req.body && req.body.clave) ||
    (req.query && req.query.clave);

  if (!verificarClaveBots(claveEnviada)) {
    return res.status(401).json({
      ok: false,
      error: 'Clave de acceso de Torneo Bots IA incorrecta o no suministrada.',
    });
  }
  return next();
}

function cancelarTimerDesconexionIA(torneoId) {
  const timer = timersDesconexionIA.get(torneoId);
  if (timer) {
    clearTimeout(timer);
    timersDesconexionIA.delete(torneoId);
  }
}

function normalizarPartidosEnCurso(torneo, matchIdSolo = null) {
  if (!torneo || !torneo.phases || typeof torneo.phases !== 'object') return;

  const clavesFases = Object.keys(torneo.phases).slice(0, MAX_FASES_NORMALIZAR);
  for (let f = 0; f < clavesFases.length; f += 1) {
    const fase = torneo.phases[clavesFases[f]];
    if (!fase || !Array.isArray(fase.groups)) continue;

    const limGrupos = Math.min(fase.groups.length, MAX_GRUPOS_NORMALIZAR);
    for (let g = 0; g < limGrupos; g += 1) {
      const grupo = fase.groups[g];
      if (!grupo || typeof grupo !== 'object') continue;

      const regulares = Array.isArray(grupo.matches) ? grupo.matches : [];
      const limRegulares = Math.min(regulares.length, MAX_PARTIDOS_NORMALIZAR);
      for (let m = 0; m < limRegulares; m += 1) {
        const partido = regulares[m];
        if (!partido || partido.status !== 'EN_CURSO') continue;
        if (!matchIdSolo || partido.matchId === matchIdSolo) {
          partido.status = 'PENDIENTE';
        }
      }

      const extras = Array.isArray(grupo.tiebreakMatches) ? grupo.tiebreakMatches : [];
      const limExtras = Math.min(extras.length, MAX_PARTIDOS_NORMALIZAR);
      for (let m = 0; m < limExtras; m += 1) {
        const partido = extras[m];
        if (!partido || partido.status !== 'EN_CURSO') continue;
        if (!matchIdSolo || partido.matchId === matchIdSolo) {
          partido.status = 'PENDIENTE';
        }
      }
    }
  }
}

function detenerSesionTorneoIA(torneoId, restaurarSiIncompleto = true) {
  cancelarTimerDesconexionIA(torneoId);

  const sesion = sesionesIAActivas.get(torneoId);
  if (!sesion) return;

  // stop() limpia timers, watchdog y libera MemoriaPublica explícitamente
  sesion.stop();
  sesionesIAActivas.delete(torneoId);

  if (restaurarSiIncompleto) {
    const torneo = torneosIAActivos.get(torneoId);
    if (torneo) {
      normalizarPartidosEnCurso(torneo, sesion.matchId);
    }
  }
}

function emitirATorneoIA(io, torneoId, evento, payload) {
  if (!io || !torneoId) return;
  io.to(roomDeTorneoIA(torneoId)).emit(evento, payload);
}

function rutasTorneoIA({ getIo } = {}) {
  const router = express.Router();

  router.use(validarClaveBots);

  // Listado de respaldos JSON en backend/torneos_ia_saves/
  router.get('/saves', (req, res) => {
    try {
      const files = listarSavesIA();
      return res.json({ ok: true, count: files.length, files });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err.message });
    }
  });

  // Limpieza segura de respaldos JSON en backend/torneos_ia_saves/
  router.delete('/saves', (req, res) => {
    try {
      const result = limpiarSavesIA();
      return res.json(result);
    } catch (err) {
      return res.status(500).json({ ok: false, error: err.message });
    }
  });

  // Crear nuevo Torneo Bots IA (16 x 2 equipos vía Gemini + fallback)
  router.post('/crear', async (req, res) => {
    try {
      const body = req.body || {};
      const nivelSolicitado = body.nivelBots !== undefined ? body.nivelBots : body.botLevel;
      const validacionNivel = validarNivelParaCanal(nivelSolicitado, CANALES_BOTS.TORNEO_IA, 'N5');
      if (!validacionNivel.ok) {
        return res.status(400).json({
          ok: false,
          code: validacionNivel.code,
          error: validacionNivel.error,
        });
      }

      const nombreTorneo =
        String(body.nombreTorneo || 'Torneo Mundial Bots IA').trim().slice(0, 60) || 'Torneo Mundial Bots IA';
      const nombreHumano = String(body.nombreHumano || '').trim().slice(0, 25);
      const usarGemini = body.usarGemini !== false;

      const gen = await generarEquiposTorneoIA({ nombreHumano, usarGemini });
      const torneo = crearTorneoIA({
        name: nombreTorneo,
        teams: gen.teams,
        source: gen.source,
        model: gen.model,
        warning: gen.warning,
        nivelBotsVivo: validacionNivel.nivel,
        velocidadBotsVivo: body.velocidadBots,
        usarSenalRapidaVivo: Boolean(body.usarSenalRapida === true),
      });

      torneosIAActivos.set(torneo.id, torneo);
      return res.json({
        ok: true,
        torneo,
        equiposMeta: {
          source: gen.source,
          model: gen.model,
          warning: gen.warning,
        },
      });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err.message });
    }
  });

  // Importar y reanudar Torneo Bots IA desde JSON Maestro (exige tipoTorneo === "BOTS_AVANZADOS")
  router.post('/importar', (req, res) => {
    try {
      const raw = req.body && req.body.snapshot ? req.body.snapshot : req.body;
      const validacion = validarSnapshotTorneoIA(raw);
      if (!validacion.valid) {
        return res.status(400).json({
          ok: false,
          error: 'El archivo JSON del Torneo Bots IA no es válido.',
          details: validacion.errors,
        });
      }

      const copia = JSON.parse(JSON.stringify(raw));
      if (simulacionesIAEnCurso.has(copia.id)) {
        return res.status(409).json({
          ok: false,
          error: 'Hay una simulación en curso para este torneo; espera a que finalice antes de importar.',
        });
      }

      // Normalizar cualquier partido que hubiera quedado EN_CURSO al exportar
      normalizarPartidosEnCurso(copia, null);

      detenerSesionTorneoIA(copia.id, false);
      torneosIAActivos.set(copia.id, copia);
      return res.json({ ok: true, torneo: copia });
    } catch (err) {
      return res.status(400).json({ ok: false, error: err.message });
    }
  });

  // Obtener estado completo de un Torneo Bots IA activo
  router.get('/:torneoId', (req, res) => {
    const torneo = torneosIAActivos.get(req.params.torneoId);
    if (!torneo) {
      return res.status(404).json({ ok: false, error: 'Torneo Bots IA no encontrado en memoria.' });
    }
    return res.json({ ok: true, torneo });
  });

  // Exportar JSON Maestro descargable en cualquier momento
  router.get('/:torneoId/exportar', (req, res) => {
    const torneo = torneosIAActivos.get(req.params.torneoId);
    if (!torneo) {
      return res.status(404).json({ ok: false, error: 'Torneo Bots IA no encontrado.' });
    }

    const nombre = sanitizarNombre(torneo.name, 'mundial_ia');
    const idLimpio = sanitizarNombre(torneo.id, 'torneo_ia');
    const fileName = `torneo_ia_${nombre}_${idLimpio}_fase${torneo.currentPhase}_ronda${torneo.currentRound}.json`;

    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    return res.send(JSON.stringify(torneo, null, 2));
  });

  // Consultas de modales (Equipo y Grupo)
  router.get('/:torneoId/equipo/:teamId', (req, res) => {
    const torneo = torneosIAActivos.get(req.params.torneoId);
    if (!torneo) {
      return res.status(404).json({ ok: false, error: 'Torneo Bots IA no encontrado.' });
    }
    const detalle = obtenerHistorialEquipoIA(torneo, req.params.teamId);
    if (!detalle) {
      return res.status(404).json({ ok: false, error: 'Equipo no encontrado.' });
    }
    return res.json({ ok: true, detalle });
  });

  router.get('/:torneoId/grupo/:phase/:groupId', (req, res) => {
    const torneo = torneosIAActivos.get(req.params.torneoId);
    if (!torneo) {
      return res.status(404).json({ ok: false, error: 'Torneo Bots IA no encontrado.' });
    }
    const phaseNum = Number(req.params.phase);
    const resumen = obtenerResumenGrupoIA(torneo, phaseNum, req.params.groupId);
    if (!resumen) {
      return res.status(404).json({ ok: false, error: 'Grupo no encontrado.' });
    }
    return res.json({ ok: true, resumen });
  });

  // Simulación secuencial BOTS_HEADLESS (N1, 0 ms, sin Gemini) por partido, grupo o ronda
  router.post('/:torneoId/simular', async (req, res) => {
    const torneoId = req.params.torneoId;
    const torneo = torneosIAActivos.get(torneoId);
    if (!torneo) {
      return res.status(404).json({ ok: false, error: 'Torneo Bots IA no encontrado.' });
    }
    if (torneo.status !== 'ACTIVO') {
      return res.status(400).json({ ok: false, error: 'El torneo ya finalizó.' });
    }
    if (simulacionesIAEnCurso.has(torneoId)) {
      return res.status(409).json({
        ok: false,
        error: 'Ya hay una simulación en curso para este Torneo Bots IA.',
      });
    }
    if (sesionesIAActivas.has(torneoId)) {
      return res.status(409).json({
        ok: false,
        error: 'Hay un partido en vivo en curso; termínalo o sal de la mesa antes de simular.',
      });
    }

    const body = req.body || {};
    const scope = body.scope || 'partido';
    let partidos = [];

    if (scope === 'partido') {
      if (!body.matchId) {
        return res.status(400).json({ ok: false, error: 'matchId es obligatorio para simular un partido.' });
      }
      const permiso = puedeEjecutarPartidoIA(torneo, body.matchId);
      if (!permiso.ok) {
        return res.status(400).json({ ok: false, error: permiso.reason });
      }
      partidos = [permiso.match];
    } else if (scope === 'grupo') {
      if (!body.groupId) {
        return res.status(400).json({ ok: false, error: 'groupId es obligatorio para simular un grupo.' });
      }
      partidos = obtenerPartidosRondaActualIA(torneo, {
        groupId: body.groupId,
        soloPendientes: true,
      });
    } else if (scope === 'ronda') {
      partidos = obtenerPartidosRondaActualIA(torneo, { soloPendientes: true });
    } else {
      return res.status(400).json({ ok: false, error: `Alcance de simulación inválido: ${scope}` });
    }

    if (partidos.length === 0) {
      return res.status(400).json({
        ok: false,
        error: 'No hay partidos pendientes en la ronda actual para simular.',
      });
    }

    const io = typeof getIo === 'function' ? getIo() : null;
    simulacionesIAEnCurso.add(torneoId);

    try {
      const resumenResultados = [];
      await simularLoteSecuencialIA(torneo, partidos, {
        onProgress: (progreso) => {
          emitirATorneoIA(io, torneoId, 'torneo_ia_simulacion_progreso', {
            torneoId,
            scope,
            ...progreso,
          });
        },
        onMatchComplete: (resultado) => {
          const avance = registrarResultadoPartidoIA(torneo, resultado, { autoSave: true });
          resumenResultados.push({
            matchId: resultado.matchId,
            winnerTeamId: resultado.winnerTeamId,
            scoreA: resultado.scoreA,
            scoreB: resultado.scoreB,
            botLevel: resultado.botLevel || 'N1',
            roundCompleted: avance.roundCompleted,
            phaseAdvanced: avance.phaseAdvanced,
          });
          emitirATorneoIA(io, torneoId, 'torneo_ia_estado', { torneo });
        },
      });

      return res.json({
        ok: true,
        scope,
        simulatedCount: resumenResultados.length,
        results: resumenResultados,
        torneo,
      });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err.message });
    } finally {
      simulacionesIAEnCurso.delete(torneoId);
    }
  });

  return router;
}

function registrarSocketTorneoIA(socket, io) {
  const respond = (cb, data) => {
    if (typeof cb === 'function') cb(data);
  };

  socket.on('torneo_ia_unirse', (payload, cb) => {
    const torneoId = payload && payload.torneoId;
    const torneo = torneoId && torneosIAActivos.get(torneoId);
    if (!torneo) {
      return respond(cb, { ok: false, error: 'Torneo Bots IA no encontrado en memoria.' });
    }

    if (socket.torneoIaId && socket.torneoIaId !== torneoId) {
      try {
        socket.leave(roomDeTorneoIA(socket.torneoIaId));
      } catch {
        // noop
      }
    }

    cancelarTimerDesconexionIA(torneoId);
    socket.torneoIaId = torneoId;
    socket.join(roomDeTorneoIA(torneoId));
    socket.emit('torneo_ia_estado', { torneo });

    const sesion = sesionesIAActivas.get(torneoId);
    if (sesion) {
      socket.emit('torneo_ia_gameState', sesion.getState());
    }

    return respond(cb, { ok: true, torneo, hasActiveMatch: Boolean(sesion) });
  });

  socket.on('torneo_ia_iniciar_partido', (payload, cb) => {
    const torneoId = (payload && payload.torneoId) || socket.torneoIaId;
    const matchId = payload && payload.matchId;
    const executionMode = (payload && payload.executionMode) || 'HUMAN_VS_BOTS';

    if (!['HUMAN_VS_BOTS', 'BOTS_VISIBLE'].includes(executionMode)) {
      return respond(cb, { ok: false, error: 'Modo de ejecución inválido para mesa en vivo.' });
    }

    const torneo = torneoId && torneosIAActivos.get(torneoId);
    if (!torneo) {
      return respond(cb, { ok: false, error: 'Torneo Bots IA no encontrado.' });
    }
    if (simulacionesIAEnCurso.has(torneoId)) {
      return respond(cb, { ok: false, error: 'Espera a que finalice la simulación en curso.' });
    }

    const permiso = puedeEjecutarPartidoIA(torneo, matchId);
    if (!permiso.ok) {
      return respond(cb, { ok: false, error: permiso.reason });
    }

    const { match } = permiso;
    const teamA = torneo.teams.find((t) => t.id === match.teamAId);
    const teamB = torneo.teams.find((t) => t.id === match.teamBId);
    if (!teamA || !teamB) {
      return respond(cb, { ok: false, error: 'Equipos del partido no encontrados.' });
    }

    if (executionMode === 'HUMAN_VS_BOTS' && !teamA.isHumanTeam && !teamB.isHumanTeam) {
      return respond(cb, {
        ok: false,
        error: 'Este partido no incluye al equipo humano; usa modo Ver (BOTS_VISIBLE) o Simular.',
      });
    }

    if (socket.torneoIaId !== torneoId) {
      if (socket.torneoIaId) {
        try {
          socket.leave(roomDeTorneoIA(socket.torneoIaId));
        } catch {
          // noop
        }
      }
      socket.torneoIaId = torneoId;
      socket.join(roomDeTorneoIA(torneoId));
    }

    const nivelBotsSolicitado =
      (payload && payload.nivelBots !== undefined)
        ? payload.nivelBots
        : (payload && payload.botLevel !== undefined)
          ? payload.botLevel
          : (torneo.meta && (torneo.meta.nivelBotsVivo || torneo.meta.botLevelVivo));

    const validacionNivel = validarNivelParaCanal(nivelBotsSolicitado, CANALES_BOTS.TORNEO_IA, 'N5');
    if (!validacionNivel.ok) {
      return respond(cb, {
        ok: false,
        code: validacionNivel.code,
        error: validacionNivel.error,
      });
    }

    detenerSesionTorneoIA(torneoId, true);
    match.status = 'EN_CURSO';

    const sesion = crearSesionTorneoIA({
      torneoId,
      match,
      teamA,
      teamB,
      executionMode,
      nivelBots: validacionNivel.nivel,
      velocidadBots: (payload && payload.velocidadBots) || (torneo.meta && torneo.meta.velocidadBotsVivo),
      usarSenalRapida: typeof (payload && payload.usarSenalRapida) === 'boolean'
        ? payload.usarSenalRapida
        : Boolean(torneo.meta && torneo.meta.usarSenalRapidaVivo === true),
      targetPoints: (torneo.meta && torneo.meta.targetPoints) || META_PUNTOS_PARTIDO,
      emitir: (evento, data) => emitirATorneoIA(io, torneoId, evento, data),
      onMatchComplete: (resultado) => {
        try {
          const avance = registrarResultadoPartidoIA(torneo, resultado, { autoSave: true });
          emitirATorneoIA(io, torneoId, 'torneo_ia_partido_finalizado', {
            torneoId,
            matchId: resultado.matchId,
            winnerTeamId: resultado.winnerTeamId,
            scoreA: resultado.scoreA,
            scoreB: resultado.scoreB,
            executionMode: resultado.executionMode,
            botLevel: resultado.botLevel,
            avance,
            torneo,
          });
          emitirATorneoIA(io, torneoId, 'torneo_ia_estado', { torneo });
        } catch (err) {
          emitirATorneoIA(io, torneoId, 'torneo_ia_error', { error: err.message });
        } finally {
          const actual = sesionesIAActivas.get(torneoId);
          if (actual && actual.matchId === resultado.matchId) {
            actual.stop();
            sesionesIAActivas.delete(torneoId);
          }
        }
      },
    });

    sesionesIAActivas.set(torneoId, sesion);
    emitirATorneoIA(io, torneoId, 'torneo_ia_estado', { torneo });

    return respond(cb, {
      ok: true,
      matchId,
      executionMode,
      botLevel: sesion.botLevel,
      nivelBots: sesion.nivelBots,
      state: sesion.getState(),
    });
  });

  socket.on('torneo_ia_jugar', (data, cb) => {
    const sesion = socket.torneoIaId && sesionesIAActivas.get(socket.torneoIaId);
    if (!sesion) {
      return respond(cb, { ok: false, error: 'No hay partido en vivo activo.' });
    }
    const res = sesion.jugarHumano(data);
    return respond(cb, res);
  });

  socket.on('torneo_ia_pasar', (payload, cb) => {
    const cbFn = typeof payload === 'function' ? payload : cb;
    const sesion = socket.torneoIaId && sesionesIAActivas.get(socket.torneoIaId);
    if (!sesion) {
      return respond(cbFn, { ok: false, error: 'No hay partido en vivo activo.' });
    }
    const res = sesion.pasarHumano();
    return respond(cbFn, res);
  });

  socket.on('torneo_ia_nueva_ronda', (payload, cb) => {
    const cbFn = typeof payload === 'function' ? payload : cb;
    const sesion = socket.torneoIaId && sesionesIAActivas.get(socket.torneoIaId);
    if (!sesion) {
      return respond(cbFn, { ok: false, error: 'No hay partido en vivo activo.' });
    }
    sesion.nuevaRonda();
    return respond(cbFn, { ok: true });
  });

  socket.on('torneo_ia_salir_mesa', (payload, cb) => {
    const cbFn = typeof payload === 'function' ? payload : cb;
    const data = typeof payload === 'function' ? null : payload;
    const torneoId = (data && data.torneoId) || socket.torneoIaId;
    if (!torneoId) {
      return respond(cbFn, { ok: true });
    }

    detenerSesionTorneoIA(torneoId, true);
    const torneo = torneosIAActivos.get(torneoId);
    if (torneo) {
      emitirATorneoIA(io, torneoId, 'torneo_ia_estado', { torneo });
    }
    return respond(cbFn, { ok: true, torneo: torneo || null });
  });

  socket.on('disconnect', () => {
    const torneoId = socket.torneoIaId;
    if (!torneoId) return;

    cancelarTimerDesconexionIA(torneoId);
    const timer = setTimeout(() => {
      timersDesconexionIA.delete(torneoId);
      const room = io.sockets.adapter.rooms.get(roomDeTorneoIA(torneoId));
      if (!room || room.size === 0) {
        detenerSesionTorneoIA(torneoId, true);
      }
    }, GRACIA_DESCONEXION_MS);

    timersDesconexionIA.set(torneoId, timer);
  });
}

module.exports = {
  rutasTorneoIA,
  registrarSocketTorneoIA,
  torneosIAActivos,
  validarClaveBots,
};
