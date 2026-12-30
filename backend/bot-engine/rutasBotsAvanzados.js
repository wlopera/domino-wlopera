'use strict';

/**
 * RutasBotsAvanzados — Router Express (/api/bots-ia/*) y handlers Socket.IO (bots_ia_*).
 *
 * Aislado completamente de Estudio, Red Local y Torneo.
 * Protegido con CLAVE_MODO_BOTS.
 */

const express = require('express');
const { extraerTokenHttp, verificarTokenRol, ROLES_VALIDOS } = require('../services/authService');
const { crearSesionBotsAvanzados } = require('./sesionBotsAvanzados');
const { cargarConfigDefecto, formatearRankingParaTelemetria } = require('./botDecisionService');
const {
  CANALES_BOTS,
  obtenerCatalogoParaCanal,
  obtenerNivelesPermitidosCanal,
  validarNivelParaCanal
} = require('./catalogoNivelesBot');
const {
  estaGeminiDisponible,
  consultarPreguntaJugadaGemini,
  consultarExplicacionTutorGemini
} = require('./geminiStrategist');
const {
  listarPartidasGuardadas,
  cargarPartidaGuardada,
  actualizarAuditoriaRonda,
  eliminarPartidaGuardada,
  limpiarPartidasGuardadas,
  construirReplayCanonicoDeRonda
} = require('./persistenciaBots');
const {
  reconstruirEstadoHastaPaso,
  auditarRondaMonteCarlo,
  auditarPartidaCompleta
} = require('./auditorPartida');
const { construirContextoBot } = require('./contextoBot');
const { evaluarOpcionesMonteCarlo } = require('./monteCarlo');

const sesionesBotsAvanzados = new Map();
const timersLimpieza = new Map();
const GRACIA_DESCONEXION_MS = 15000;

function validarClaveBots(req, res, next) {
  // Bloqueo estricto: un JWT con rol GUEST jamás puede operar rutas de Bots Avanzados Admin
  const tokenV2 = extraerTokenHttp(req);
  if (tokenV2) {
    const payloadV2 = verificarTokenRol(tokenV2);
    if (payloadV2 && payloadV2.role === ROLES_VALIDOS.GUEST) {
      return res.status(403).json({
        ok: false,
        error: 'Acceso denegado: los invitados solo pueden jugar en la mesa VIP.',
      });
    }
  }

  const claveEsperada = process.env.CLAVE_MODO_BOTS;
  if (!claveEsperada) return next();

  const claveHeader = req.headers['x-clave-bots'];
  const claveBody = req.body && req.body.clave;
  const claveQuery = req.query && req.query.clave;
  const recibida = claveHeader || claveBody || claveQuery || '';

  if (String(recibida).trim() === String(claveEsperada).trim()) {
    return next();
  }
  return res.status(401).json({ ok: false, error: 'Clave de modo bots incorrecta o no suministrada' });
}

function responderCb(cb, data) {
  if (typeof cb === 'function') cb(data);
}

/**
 * Router REST montado en /api/bots-ia
 */
function rutasBotsAvanzados() {
  const router = express.Router();
  router.use(validarClaveBots);

  // GET /api/bots-ia/config -> defaults del archivo JSON + disponibilidad Gemini
  router.get('/config', (req, res) => {
    try {
      const cfg = cargarConfigDefecto();
      return res.json({
        ok: true,
        config: cfg,
        catalogoNiveles: obtenerCatalogoParaCanal(CANALES_BOTS.BOTS_IA),
        nivelesPermitidos: [...obtenerNivelesPermitidosCanal(CANALES_BOTS.BOTS_IA)],
        geminiDisponible: estaGeminiDisponible()
      });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err.message });
    }
  });

  // POST /api/bots-ia/coach-mc -> evaluación Monte Carlo del turno humano
  router.post('/coach-mc', async (req, res) => {
    try {
      const sessionId = req.body && String(req.body.sessionId || '').trim();
      const sesion = sesionesBotsAvanzados.get(sessionId);
      if (!sesion) {
        return res.status(404).json({ ok: false, error: 'Sesión de Bots Avanzados no encontrada.' });
      }
      const resultado = await sesion.consultarCoachHumanoMC();
      return res.json(resultado);
    } catch (err) {
      return res.status(500).json({ ok: false, error: err.message });
    }
  });

  // POST /api/bots-ia/coach-gemini -> explicación táctica Gemini sobre turno humano
  router.post('/coach-gemini', async (req, res) => {
    try {
      const sessionId = req.body && String(req.body.sessionId || '').trim();
      const miIdea = (req.body && req.body.miIdea) || null;
      const sesion = sesionesBotsAvanzados.get(sessionId);
      if (!sesion) {
        return res.status(404).json({ ok: false, error: 'Sesión de Bots Avanzados no encontrada.' });
      }
      const resultado = await sesion.consultarCoachHumanoGemini(miIdea);
      return res.json(resultado);
    } catch (err) {
      return res.status(500).json({ ok: false, error: err.message });
    }
  });

  // POST /api/bots-ia/resumen-mano -> 1 llamada Gemini post-ronda
  router.post('/resumen-mano', async (req, res) => {
    try {
      const sessionId = req.body && String(req.body.sessionId || '').trim();
      const sesion = sesionesBotsAvanzados.get(sessionId);
      if (!sesion) {
        return res.status(404).json({ ok: false, error: 'Sesión de Bots Avanzados no encontrada.' });
      }
      const resultado = await sesion.solicitarResumenPostMano();
      return res.json(resultado);
    } catch (err) {
      return res.status(500).json({ ok: false, error: err.message });
    }
  });

  // GET /api/bots-ia/partidas -> listar partidas JSON guardadas en backend/bots_ia_saves/
  router.get('/partidas', (req, res) => {
    try {
      const partidas = listarPartidasGuardadas();
      return res.json({ ok: true, partidas });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err.message });
    }
  });

  // GET /api/bots-ia/partidas/:id -> cargar JSON completo de una partida guardada
  router.get('/partidas/:id', (req, res) => {
    try {
      const partida = cargarPartidaGuardada(req.params.id);
      if (!partida) {
        return res.status(404).json({ ok: false, error: 'Partida guardada no encontrada.' });
      }
      const rondasConReplay = (partida.rondas || []).map((r) => ({
        ...r,
        replayCanonico: construirReplayCanonicoDeRonda(r)
      }));
      return res.json({
        ok: true,
        partida: {
          ...partida,
          rondas: rondasConReplay
        }
      });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err.message });
    }
  });

  // DELETE /api/bots-ia/partidas -> limpiar todos los JSON guardados en backend/bots_ia_saves/
  router.delete('/partidas', (req, res) => {
    try {
      const resultado = limpiarPartidasGuardadas();
      return res.json(resultado);
    } catch (err) {
      return res.status(500).json({ ok: false, error: err.message });
    }
  });

  // DELETE /api/bots-ia/partidas/:id -> eliminar un archivo de partida específico
  router.delete('/partidas/:id', (req, res) => {
    try {
      const resultado = eliminarPartidaGuardada(req.params.id);
      if (!resultado.ok) {
        return res.status(404).json(resultado);
      }
      return res.json(resultado);
    } catch (err) {
      return res.status(500).json({ ok: false, error: err.message });
    }
  });

  // POST /api/bots-ia/replay-actual -> obtener snapshot de repetición de la sesión activa
  router.post('/replay-actual', (req, res) => {
    try {
      const sessionId = req.body && String(req.body.sessionId || '').trim();
      const roundNumber = req.body && req.body.roundNumber !== undefined ? Number(req.body.roundNumber) : null;
      const sesion = sesionesBotsAvanzados.get(sessionId);
      if (!sesion) {
        return res.status(404).json({ ok: false, error: 'Sesión de Bots Avanzados no encontrada.' });
      }
      return res.json(sesion.obtenerReplayRonda(roundNumber));
    } catch (err) {
      return res.status(500).json({ ok: false, error: err.message });
    }
  });

  // POST /api/bots-ia/auditar-partida -> evaluar jugadas con simulaciones Monte Carlo en backend
  router.post('/auditar-partida', async (req, res) => {
    try {
      const body = req.body || {};
      const playoutsPorOpcion = body.playoutsPorOpcion ? Number(body.playoutsPorOpcion) : 120;

      // Caso 0: Auditoría de partida completa para el Modal "Tutor de Partida IA" (anti-spoiler: solo rondas finalizadas)
      if (body.completa === true || body.modo === 'tutor_completo') {
        const playoutsTutor = body.playoutsPorOpcion ? Number(body.playoutsPorOpcion) : 90;
        let partidaObj = null;

        if (body.partidaId) {
          partidaObj = cargarPartidaGuardada(body.partidaId);
          if (!partidaObj || !Array.isArray(partidaObj.rondas) || partidaObj.rondas.length === 0) {
            return res.status(404).json({ ok: false, error: 'Partida guardada no encontrada o sin manos finalizadas.' });
          }
        } else if (body.partida && Array.isArray(body.partida.rondas) && body.partida.rondas.length > 0) {
          partidaObj = body.partida;
        } else if (body.sessionId) {
          const sesionTutor = sesionesBotsAvanzados.get(String(body.sessionId || '').trim());
          if (!sesionTutor) {
            return res.status(404).json({ ok: false, error: 'Sesión de Bots Avanzados no encontrada.' });
          }
          const infoPartida = sesionTutor.obtenerPartidaCompletaParaTutor();
          if (!infoPartida.ok || !infoPartida.partida) {
            return res.status(400).json({ ok: false, error: infoPartida.error || 'No hay manos finalizadas para analizar.' });
          }
          partidaObj = infoPartida.partida;
        } else {
          return res.status(400).json({ ok: false, error: 'Debes indicar partidaId, sessionId o partida para auditar.' });
        }

        const tutor = await auditarPartidaCompleta(partidaObj, {
          playoutsPorOpcion: playoutsTutor,
          reutilizarCache: body.forzarRecalculo !== true
        });

        if (tutor.ok && partidaObj.partidaId && Array.isArray(tutor.manos)) {
          for (let i = 0; i < tutor.manos.length; i++) {
            const m = tutor.manos[i];
            if (m && m.auditoriaRonda && m.auditoriaRonda.ok) {
              try {
                actualizarAuditoriaRonda(partidaObj.partidaId, m.roundNumber, m.auditoriaRonda);
              } catch {
                // No fallar la respuesta si el archivo no existe en disco
              }
            }
          }
        }

        return res.json({
          ok: tutor.ok,
          partidaId: tutor.partidaId || partidaObj.partidaId || null,
          tutor: tutor.ok ? tutor : null,
          error: tutor.error || null
        });
      }

      // Caso 1: auditar una ronda de una partida guardada por partidaId
      if (body.partidaId) {
        const partida = cargarPartidaGuardada(body.partidaId);
        if (!partida || !Array.isArray(partida.rondas) || partida.rondas.length === 0) {
          return res.status(404).json({ ok: false, error: 'Partida guardada no encontrada o sin rondas.' });
        }
        const ronda = body.roundNumber !== undefined && body.roundNumber !== null
          ? partida.rondas.find((r) => Number(r.roundNumber) === Number(body.roundNumber))
          : partida.rondas[partida.rondas.length - 1];
        if (!ronda) {
          return res.status(404).json({ ok: false, error: 'Ronda no encontrada en la partida guardada.' });
        }
        const auditoria = await auditarRondaMonteCarlo(ronda, { playoutsPorOpcion });
        if (auditoria.ok) {
          actualizarAuditoriaRonda(partida.partidaId, ronda.roundNumber, auditoria);
        }
        return res.json({
          ok: auditoria.ok,
          partidaId: partida.partidaId,
          roundNumber: ronda.roundNumber,
          auditoria,
          error: auditoria.error || null
        });
      }

      // Caso 2: auditar una ronda enviada directamente como JSON (ej. archivo importado)
      if (body.ronda && Array.isArray(body.ronda.jugadores) && Array.isArray(body.ronda.acciones)) {
        const auditoria = await auditarRondaMonteCarlo(body.ronda, { playoutsPorOpcion });
        return res.json({
          ok: auditoria.ok,
          roundNumber: body.ronda.roundNumber || 1,
          auditoria,
          error: auditoria.error || null
        });
      }

      // Caso 3: auditar la sesión activa (en vivo o ronda finalizada)
      const sessionId = String(body.sessionId || '').trim();
      const sesion = sesionesBotsAvanzados.get(sessionId);
      if (!sesion) {
        return res.status(404).json({ ok: false, error: 'Sesión o partida no encontrada para auditar.' });
      }
      const roundNumber = body.roundNumber !== undefined && body.roundNumber !== null
        ? Number(body.roundNumber)
        : null;
      const resultado = await sesion.auditarRondaSesion(roundNumber, {
        playoutsPorOpcion,
        enVivo: Boolean(body.enVivo)
      });
      return res.json(resultado);
    } catch (err) {
      return res.status(500).json({ ok: false, error: err.message });
    }
  });

  // POST /api/bots-ia/preguntar-jugada -> consulta en caliente a Gemini (en vivo o en replay)
  router.post('/preguntar-jugada', async (req, res) => {
    try {
      const body = req.body || {};
      const pregunta = String(body.pregunta || '').trim();
      if (!pregunta) {
        return res.status(400).json({ ok: false, error: 'Debes escribir una pregunta sobre la jugada.' });
      }

      // Modo A: partida en vivo (respeta anti-spoiler según verFichasBots)
      if (body.modo === 'vivo' || (body.sessionId && !body.ronda && !body.partidaId)) {
        const sesion = sesionesBotsAvanzados.get(String(body.sessionId || '').trim());
        if (!sesion) {
          return res.status(404).json({ ok: false, error: 'Sesión de Bots Avanzados no encontrada.' });
        }
        const resultado = await sesion.preguntarJugadaEnVivo({
          pasoTurno: body.pasoTurno,
          pregunta
        });
        return res.json(resultado);
      }

      // Modo B: repetición post-partida (partidaId o ronda JSON)
      if (!estaGeminiDisponible()) {
        return res.status(400).json({ ok: false, error: 'GEMINI_API_KEY no está configurada en el servidor.' });
      }

      let ronda = body.ronda || null;
      if (!ronda && body.partidaId) {
        const partida = cargarPartidaGuardada(body.partidaId);
        if (partida && Array.isArray(partida.rondas)) {
          ronda = body.roundNumber !== undefined && body.roundNumber !== null
            ? partida.rondas.find((r) => Number(r.roundNumber) === Number(body.roundNumber))
            : partida.rondas[partida.rondas.length - 1];
        }
      }

      if (!ronda || !Array.isArray(ronda.jugadores) || !Array.isArray(ronda.acciones)) {
        return res.status(404).json({ ok: false, error: 'No se encontró la ronda para analizar.' });
      }

      const pasoObjetivo = Math.max(1, Math.min(ronda.acciones.length, Number(body.pasoTurno) || 1));
      const recon = reconstruirEstadoHastaPaso(ronda, pasoObjetivo);
      const accion = recon.accionEnPaso;
      if (!accion) {
        return res.status(404).json({ ok: false, error: 'No se encontró el paso indicado en la ronda.' });
      }

      const jugadorInfo = ronda.jugadores.find((j) => j.id === accion.jugadorId) || {
        id: accion.jugadorId,
        nombre: accion.jugadorId,
        esBot: true
      };
      const manoActor = recon.manosAntes[accion.jugadorId] || [];
      let oxigenoOculto = null;
      let rankingMC = [];

      if (accion.tipo === 'jugar' && accion.ficha) {
        const esActorBot = Boolean(jugadorInfo.esBot);
        const nivelActor = esActorBot
          ? (typeof jugadorInfo.nivel === 'number'
            ? jugadorInfo.nivel
            : (typeof ronda.nivelBots === 'number' ? ronda.nivelBots : null))
          : null;
        const ctx = construirContextoBot(recon.memoria, accion.jugadorId, manoActor, {
          requireDoubleSix: Boolean(ronda.requireDoubleSix),
          esHumano: !esActorBot,
          nivelBot: nivelActor
        });
        oxigenoOculto = ctx.oxigenoOculto;
        if (ctx.candidatas.length >= 1) {
          const resMC = await evaluarOpcionesMonteCarlo(ctx, ctx.candidatas, {
            playoutsPorOpcion: 120,
            timeoutMs: 700,
            maxReintentosDeterminizacion: 50,
            maxTurnosPlayout: 60,
            loteSetImmediate: 10
          });
          if (resMC.ok) {
            rankingMC = formatearRankingParaTelemetria(resMC.ranking);
          }
        }
      }

      const manosRealesPostMortem = {};
      for (let i = 0; i < ronda.jugadores.length; i++) {
        const j = ronda.jugadores[i];
        manosRealesPostMortem[j.nombre || j.id] = (recon.manosAntes[j.id] || []).map((f) => `${f.left}-${f.right}`);
      }

      const resultado = await consultarPreguntaJugadaGemini(
        {
          memoria: recon.memoria,
          esReplay: true,
          ocultoPorJuegoLimpio: false,
          pasoNumero: recon.pasoNumero,
          actorId: accion.jugadorId,
          actorNombre: jugadorInfo.nombre || accion.jugadorId,
          esActorHumano: !jugadorInfo.esBot,
          accionReal: accion,
          manoActor,
          oxigenoOculto,
          rankingMC,
          manosRealesPostMortem
        },
        pregunta
      );

      return res.json({
        ...resultado,
        pasoNumero: recon.pasoNumero,
        jugadorNombre: jugadorInfo.nombre || accion.jugadorId,
        fichaJugada: accion.ficha || null,
        extremoJugado: accion.extremo || null
      });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err.message });
    }
  });

  // POST /api/bots-ia/tutor-explicacion -> capa Instructor Gemini IA bajo demanda (3 viñetas + fallback local limpio)
  router.post('/tutor-explicacion', async (req, res) => {
    try {
      const body = req.body || {};
      const momento = body.momento && typeof body.momento === 'object' ? body.momento : null;
      if (!momento || momento.mano === undefined || momento.paso === undefined) {
        return res.status(400).json({
          ok: false,
          error: 'Debes indicar el momento auditado (mano y paso) para consultar al Tutor IA.'
        });
      }

      const contextoPartida = body.contextoPartida && typeof body.contextoPartida === 'object'
        ? body.contextoPartida
        : {};

      const momentoSanitizado = {
        mano: Number(momento.mano) || 1,
        paso: Number(momento.paso) || 1,
        jugadorNombre: String(momento.jugadorNombre || 'Jugador').slice(0, 40),
        esHumano: Boolean(momento.esHumano),
        simbolo: String(momento.simbolo || '!').slice(0, 8),
        categoria: String(momento.categoria || 'optima').slice(0, 24),
        etiqueta: String(momento.etiqueta || '').slice(0, 40),
        deltaWinRatePct: Number(momento.deltaWinRatePct) || 0,
        extremosAntes: momento.extremosAntes && typeof momento.extremosAntes === 'object'
          ? {
              leftValue: momento.extremosAntes.leftValue ?? null,
              rightValue: momento.extremosAntes.rightValue ?? null
            }
          : null,
        jugadaHumana: momento.jugadaHumana && typeof momento.jugadaHumana === 'object'
          ? {
              tile: momento.jugadaHumana.tile || null,
              extreme: momento.jugadaHumana.extreme || null,
              winRatePct: momento.jugadaHumana.winRatePct ?? null,
              difPuntosProm: momento.jugadaHumana.difPuntosProm ?? null
            }
          : null,
        mejorOpcion: momento.mejorOpcion && typeof momento.mejorOpcion === 'object'
          ? {
              tile: momento.mejorOpcion.tile || null,
              extreme: momento.mejorOpcion.extreme || null,
              winRatePct: momento.mejorOpcion.winRatePct ?? null,
              difPuntosProm: momento.mejorOpcion.difPuntosProm ?? null
            }
          : null,
        senalRapida: Boolean(momento.senalRapida),
        motivoHito: momento.motivoHito ? String(momento.motivoHito).slice(0, 140) : null,
        nota: momento.nota ? String(momento.nota).slice(0, 240) : null,
        nivelBots: contextoPartida.nivelBots ?? momento.nivelBots ?? null,
        usarSenalRapida: Boolean(
          contextoPartida.usarSenalRapida !== undefined
            ? contextoPartida.usarSenalRapida
            : momento.usarSenalRapida
        ),
        marcador: contextoPartida.marcador || null,
        equipos: contextoPartida.equipos || null
      };

      const resultado = await consultarExplicacionTutorGemini(momentoSanitizado);
      return res.json({
        ...resultado,
        partidaId: body.partidaId || null,
        mano: momentoSanitizado.mano,
        paso: momentoSanitizado.paso
      });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err.message });
    }
  });

  return router;
}

/**
 * Handlers Socket.IO aislados para sockets con handshake auth.modo === 'BOTS_IA'.
 */
function registrarSocketBotsAvanzados(socket, io) {
  const sol = socket.handshake.auth && socket.handshake.auth.sessionId;
  const sessionId = sol
    ? String(sol).trim()
    : `bots_ia_${Date.now()}_${socket.id.slice(-6)}`;
  const sala = `bots_ia:${sessionId}`;

  socket.botsIaSessionId = sessionId;
  socket.join(sala);

  // Cancelar limpieza pendiente si reconectó dentro de la ventana de gracia
  if (timersLimpieza.has(sessionId)) {
    clearTimeout(timersLimpieza.get(sessionId));
    timersLimpieza.delete(sessionId);
  }

  const emitirASala = (evento, payload) => {
    io.to(sala).emit(evento, payload);
  };

  // Si ya existía una sesión viva para este sessionId, enviar estado actual
  const existente = sesionesBotsAvanzados.get(sessionId);
  if (existente) {
    const estado = existente.obtenerEstadoParaCliente();
    if (estado) {
      socket.emit('bots_ia_gameState', estado);
    }
  }

  socket.on('bots_ia_iniciar', (payload, cb) => {
    try {
      const nivelSolicitado = payload && payload.nivelBots;
      const validacionNivel = validarNivelParaCanal(nivelSolicitado, CANALES_BOTS.BOTS_IA, 5);
      if (!validacionNivel.ok) {
        socket.emit('bots_ia_error', { error: validacionNivel.error });
        return responderCb(cb, { ok: false, code: validacionNivel.code, error: validacionNivel.error });
      }

      const prev = sesionesBotsAvanzados.get(sessionId);
      if (prev) prev.stop();

      const sesion = crearSesionBotsAvanzados({
        sessionId,
        nombreHumano: payload && payload.nombreJugador,
        nivelBots: nivelSolicitado !== undefined && nivelSolicitado !== null && nivelSolicitado !== ''
          ? validacionNivel.nivel
          : null,
        nivelesPorBot: payload && payload.nivelesPorBot,
        velocidadBots: payload && payload.velocidadBots,
        usarSenalRapida: Boolean(payload && payload.usarSenalRapida === true),
        emitir: emitirASala
      });

      sesionesBotsAvanzados.set(sessionId, sesion);
      sesion.iniciarPartida();
      responderCb(cb, { ok: true, sessionId });
    } catch (err) {
      socket.emit('bots_ia_error', { error: err.message });
      responderCb(cb, { ok: false, error: err.message });
    }
  });

  socket.on('bots_ia_configurar', (payload, cb) => {
    const sesion = sesionesBotsAvanzados.get(sessionId);
    if (!sesion) return responderCb(cb, { ok: false, error: 'Sesión no iniciada' });
    if (payload && payload.nivelBots !== undefined && payload.nivelBots !== null && payload.nivelBots !== '') {
      const validacionNivel = validarNivelParaCanal(payload.nivelBots, CANALES_BOTS.BOTS_IA, 5);
      if (!validacionNivel.ok) {
        return responderCb(cb, { ok: false, code: validacionNivel.code, error: validacionNivel.error });
      }
      sesion.configurar({ ...payload, nivelBots: validacionNivel.nivel });
      return responderCb(cb, { ok: true });
    }
    sesion.configurar(payload || {});
    return responderCb(cb, { ok: true });
  });

  socket.on('bots_ia_jugar', (payload, cb) => {
    const sesion = sesionesBotsAvanzados.get(sessionId);
    if (!sesion) return responderCb(cb, { ok: false, error: 'Sesión no iniciada' });
    const res = sesion.jugarHumano(payload && payload.tile, payload && payload.extreme);
    if (!res.ok) socket.emit('bots_ia_error', { error: res.error });
    return responderCb(cb, res);
  });

  socket.on('bots_ia_pasar', (_payload, cb) => {
    const sesion = sesionesBotsAvanzados.get(sessionId);
    if (!sesion) return responderCb(cb, { ok: false, error: 'Sesión no iniciada' });
    const res = sesion.pasarHumano();
    if (!res.ok) socket.emit('bots_ia_error', { error: res.error });
    return responderCb(cb, res);
  });

  socket.on('bots_ia_nueva_ronda', (_payload, cb) => {
    const sesion = sesionesBotsAvanzados.get(sessionId);
    if (!sesion) return responderCb(cb, { ok: false, error: 'Sesión no iniciada' });
    sesion.siguienteRonda();
    return responderCb(cb, { ok: true });
  });

  socket.on('bots_ia_pausar', (payload, cb) => {
    const sesion = sesionesBotsAvanzados.get(sessionId);
    if (!sesion) return responderCb(cb, { ok: false, error: 'Sesión no iniciada' });
    const pausar = typeof payload === 'boolean' ? payload : Boolean(payload && payload.pausado);
    sesion.setPausado(pausar);
    return responderCb(cb, { ok: true, pausado: pausar });
  });

  socket.on('bots_ia_set_entrenamiento', (payload, cb) => {
    const sesion = sesionesBotsAvanzados.get(sessionId);
    if (!sesion) return responderCb(cb, { ok: false, error: 'Sesión no iniciada' });
    const activo = typeof payload === 'boolean' ? payload : Boolean(payload && payload.activo);
    sesion.setModoEntrenamiento(activo);
    return responderCb(cb, { ok: true, activo });
  });

  socket.on('bots_ia_set_ver_fichas', (payload, cb) => {
    const sesion = sesionesBotsAvanzados.get(sessionId);
    if (!sesion) return responderCb(cb, { ok: false, error: 'Sesión no iniciada' });
    const activo = typeof payload === 'boolean' ? payload : Boolean(payload && payload.activo);
    sesion.setVerFichasBots(activo);
    return responderCb(cb, { ok: true, activo });
  });

  socket.on('bots_ia_salir', (_payload, cb) => {
    const sesion = sesionesBotsAvanzados.get(sessionId);
    if (sesion) {
      sesion.stop();
      sesionesBotsAvanzados.delete(sessionId);
    }
    return responderCb(cb, { ok: true });
  });

  socket.on('disconnect', () => {
    const room = io.sockets.adapter.rooms.get(sala);
    if (!room || room.size === 0) {
      const timer = setTimeout(() => {
        timersLimpieza.delete(sessionId);
        const roomActual = io.sockets.adapter.rooms.get(sala);
        if (!roomActual || roomActual.size === 0) {
          const sesion = sesionesBotsAvanzados.get(sessionId);
          if (sesion) {
            sesion.stop();
            sesionesBotsAvanzados.delete(sessionId);
          }
        }
      }, GRACIA_DESCONEXION_MS);
      timersLimpieza.set(sessionId, timer);
    }
  });
}

module.exports = {
  rutasBotsAvanzados,
  registrarSocketBotsAvanzados,
  sesionesBotsAvanzados
};
