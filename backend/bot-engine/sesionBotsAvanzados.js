'use strict';

/**
 * SesionBotsAvanzados — Orquestador de partida aislado por sessionId para el 4to modo (Bots IA).
 *
 * Invariantes:
 * - Aislamiento estricto: jamás toca Estudio, Red Local, Torneo ni los 4 motores core.
 * - Consume backend/game-engine únicamente para validación legal y rotación de turnos.
 * - Mantiene MemoriaPublica autocontenida por sesión y BotDecisionService agnóstico.
 * - Enmascara manos ajenas mientras gameOver === false (hands y dealtHands).
 * - Pausa/reanudación limpia para Modal Analizador IA.
 * - Historial de decisiones con protección anti-spoiler por defecto.
 */

const {
  isJugadaValida,
  listarJugadasValidas,
  tieneJugadasValidas,
  nextTurn
} = require('../core/reglasDomino');

const {
  MAZO_COMPLETO,
  esDoble,
  sumarPips,
  claveFicha,
  crearMemoriaPublica,
  registrarInicioMano,
  registrarJugada,
  registrarPaso,
  obtenerResumenPublico
} = require('./memoriaPublica');

const {
  crearBotDecisionService,
  cargarConfigDefecto,
  formatearRankingParaTelemetria
} = require('./botDecisionService');
const {
  estaGeminiDisponible,
  consultarCoachGemini,
  generarResumenPostMano,
  consultarPreguntaJugadaGemini
} = require('./geminiStrategist');
const {
  sanitizarId,
  guardarRondaEnPartida,
  actualizarAuditoriaRonda,
  construirReplayCanonicoDeRonda
} = require('./persistenciaBots');
const {
  reconstruirEstadoHastaPaso,
  auditarRondaMonteCarlo
} = require('./auditorPartida');
const { construirContextoBot } = require('./contextoBot');
const { evaluarOpcionesMonteCarlo } = require('./monteCarlo');

const WIN_SCORE = 100;

function mezclarMazo() {
  const mazo = MAZO_COMPLETO.map((f) => ({ left: f.left, right: f.right }));
  for (let i = mazo.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = mazo[i];
    mazo[i] = mazo[j];
    mazo[j] = tmp;
  }
  return mazo;
}

function contarDobles(mano) {
  let c = 0;
  for (let i = 0; i < mano.length; i++) {
    if (esDoble(mano[i])) c += 1;
  }
  return c;
}

function alguienConCuatroDobles(hands) {
  return Object.values(hands).some((h) => contarDobles(h) >= 4);
}

function buscarDuenoSeisSeis(hands, turnOrder) {
  for (let i = 0; i < turnOrder.length; i++) {
    const pid = turnOrder[i];
    if ((hands[pid] || []).some((t) => t.left === 6 && t.right === 6)) {
      return pid;
    }
  }
  return turnOrder[0];
}

function sumarMano(mano) {
  let total = 0;
  for (let i = 0; i < mano.length; i++) {
    total += sumarPips(mano[i]);
  }
  return total;
}

function normalizarNivelBot(nivel, defecto) {
  if (typeof nivel === 'string') {
    const limpio = nivel.trim().toUpperCase();
    if (limpio === 'N4' || limpio === '4') return 4;
    if (limpio === 'N3' || limpio === '3') return 3;
    if (limpio === 'N2' || limpio === '2') return 2;
    if (limpio === 'N1' || limpio === '1') return 1;
  }
  const n = Number(nivel);
  if (n === 1 || n === 2 || n === 3 || n === 4) return n;
  return defecto;
}

/**
 * Calcula la demora restante (ms) para respetar un ritmo percibido de turno
 * (por defecto 4000-5000 ms en Bots Avanzados) descontando el cómputo real.
 */
function calcularRitmoTurnoBotMs(config, sinTiemposAnimacion = false, rng = Math.random) {
  if (sinTiemposAnimacion) {
    return { minMs: 0, maxMs: 0, objetivoMs: 0 };
  }
  const ritmo = (config && config.ritmoTurnoMs) || {};
  const ui = (config && config.tiemposUi) || {};
  const minMs = typeof ritmo.min === 'number' ? ritmo.min : (ui.demoraMinBotMs || 4000);
  const maxMs = typeof ritmo.max === 'number' ? ritmo.max : (ui.demoraMaxBotMs || 5000);
  const piso = Math.max(0, Math.min(minMs, maxMs));
  const techo = Math.max(piso, maxMs);
  const objetivoMs = piso + Math.floor(rng() * (techo - piso + 1));
  return { minMs: piso, maxMs: techo, objetivoMs };
}

function calcularDemoraRestanteMs(objetivoMs, transcurridoMs, sinTiemposAnimacion = false) {
  if (sinTiemposAnimacion) return 0;
  return Math.max(0, Math.round(objetivoMs - Math.max(0, transcurridoMs)));
}

function crearSesionBotsAvanzados({
  sessionId,
  nombreHumano = 'Jugador',
  nivelesPorBot = null,
  emitir,
  decisionService = null,
  sinTiemposAnimacion = false,
  sinPersistencia = false,
  limiteGuardiaBotMs = null
}) {
  const config = cargarConfigDefecto();
  const service = decisionService || crearBotDecisionService({ config });

  const humanId = 'HUMANO_IA';
  const botEsteId = 'BOT_IA_ESTE';
  const botCompId = 'BOT_IA_COMPANERO';
  const botOesteId = 'BOT_IA_OESTE';

  const niveles = {
    [botEsteId]: normalizarNivelBot(
      nivelesPorBot && (nivelesPorBot[botEsteId] || nivelesPorBot.asiento1),
      config.nivelesPorDefecto.asiento1
    ),
    [botCompId]: normalizarNivelBot(
      nivelesPorBot && (nivelesPorBot[botCompId] || nivelesPorBot.asiento2),
      config.nivelesPorDefecto.asiento2
    ),
    [botOesteId]: normalizarNivelBot(
      nivelesPorBot && (nivelesPorBot[botOesteId] || nivelesPorBot.asiento3),
      config.nivelesPorDefecto.asiento3
    )
  };

  let nombreJugador = String(nombreHumano || 'Jugador').trim().slice(0, 25) || 'Jugador';

  function construirJugadores() {
    return [
      { id: humanId, name: nombreJugador, type: 'human', silla: 0, nivel: null },
      { id: botEsteId, name: `Huracán del Caribe N${niveles[botEsteId]}`, type: 'bot', silla: 1, nivel: niveles[botEsteId] },
      { id: botCompId, name: `Tigre de Carayaca N${niveles[botCompId]}`, type: 'bot', silla: 2, nivel: niveles[botCompId] },
      { id: botOesteId, name: `Halcón Milenario N${niveles[botOesteId]}`, type: 'bot', silla: 3, nivel: niveles[botOesteId] }
    ];
  }

  function construirEquipos() {
    return {
      team1: { id: 'team1', name: `${nombreJugador} & Tigre de Carayaca`, players: [humanId, botCompId] },
      team2: { id: 'team2', name: 'Huracán del Caribe & Halcón Milenario', players: [botEsteId, botOesteId] }
    };
  }

  const turnOrder = [humanId, botEsteId, botCompId, botOesteId];
  const memoria = crearMemoriaPublica({ partidaId: sessionId, metaPuntos: WIN_SCORE });

  let state = null;
  let pausado = false;
  let modoEntrenamiento = false;
  let verFichasBots = false;
  let stopped = false;
  let llamadasGeminiUsadas = 0;
  let turnoToken = 0;
  let botPensando = false;

  let inicioRondaTimer = null;
  let botTimer = null;
  let advanceTimer = null;
  let guardiaTimer = null;

  let matchHistory = [];
  let historialDecisiones = [];
  let ultimoCoachCache = null;
  let partidaGuardadaId = null;
  let rondasGuardadas = [];
  let marcadorInicioRonda = { team1: 0, team2: 0 };

  function limpiarTimersBot() {
    if (botTimer) { clearTimeout(botTimer); botTimer = null; }
    if (advanceTimer) { clearTimeout(advanceTimer); advanceTimer = null; }
    if (guardiaTimer) { clearTimeout(guardiaTimer); guardiaTimer = null; }
  }

  function limpiarTimers() {
    if (inicioRondaTimer) { clearTimeout(inicioRondaTimer); inicioRondaTimer = null; }
    limpiarTimersBot();
  }

  function obtenerNombre(pid) {
    if (!state) return pid;
    const p = state.players.find((x) => x.id === pid);
    return p ? p.name : pid;
  }

  function obtenerEquipo(pid) {
    if (pid === humanId || pid === botCompId) return 'team1';
    return 'team2';
  }

  function repartirManos() {
    const repartir = () => {
      const mazo = mezclarMazo();
      const hands = {};
      for (let i = 0; i < turnOrder.length; i++) {
        hands[turnOrder[i]] = mazo.slice(i * 7, i * 7 + 7);
      }
      return hands;
    };

    let hands = repartir();
    // Re-barajado máximo una vez si algún jugador recibe >= 4 dobles
    if (alguienConCuatroDobles(hands)) {
      hands = repartir();
    }
    return hands;
  }

  function sanitizarHistorialParaCliente() {
    const mostrarTodo = Boolean(modoEntrenamiento || verFichasBots || (state && state.gameOver));
    return historialDecisiones.map((entry) => {
      if (mostrarTodo || entry.esHumano) {
        return { ...entry, ocultoPorAntiSpoiler: false };
      }

      // Modo Juego Limpio: no revelar otras fichas en mano del bot mientras la ronda sigue viva,
      // pero sí conservar los hechos 100% públicos de la mesa (detallePublico).
      const ocultarMotivo =
        entry.origen === 'gemini' ||
        entry.origen === 'monte_carlo' ||
        entry.origen === 'solver_exacto' ||
        entry.origen === 'auto_domino_2_fichas' ||
        entry.origen === 'heuristica_n1' ||
        entry.origen === 'fallback_mc' ||
        entry.origen === 'n4_consenso' ||
        entry.origen === 'n4_desempate_mc_bloqueo' ||
        entry.origen === 'n4_fallback_local';

      return {
        turno: entry.turno,
        manoNumero: entry.manoNumero,
        jugadorId: entry.jugadorId,
        jugadorNombre: entry.jugadorNombre,
        esHumano: false,
        nivel: entry.nivel,
        origen: entry.origen,
        reglaId: entry.reglaId,
        ficha: entry.ficha,
        extremo: entry.extremo,
        motivo: ocultarMotivo
          ? 'Decisión completada (activa Modo Entrenamiento o termina la ronda para ver alternativas evaluadas).'
          : entry.motivo,
        tiempoMs: entry.tiempoMs,
        usoGemini: entry.usoGemini,
        vetadasTranca: entry.vetadasTranca,
        detallePublico: entry.detallePublico || null,
        rankingMC: [],
        rankingN1: [],
        respuestaGemini: null,
        matrizNivel4: null,
        fuenteSimulacion: null,
        solverFinales: null,
        autoDomino2Fichas: null,
        rolMano: null,
        alertaRivalUnaFicha: null,
        creenciasResumen: null,
        ocultoPorAntiSpoiler: true
      };
    });
  }

  function construirEstadoParaCliente() {
    if (!state) return null;

    const revelarTodo = Boolean(state.gameOver || verFichasBots);
    const handsVisibles = {};
    const dealtVisibles = {};

    for (let i = 0; i < turnOrder.length; i++) {
      const pid = turnOrder[i];
      const esPropio = pid === humanId;
      const manoViva = state.hands[pid] || [];
      const manoInicial = state.dealtHands[pid] || [];
      if (revelarTodo || esPropio) {
        handsVisibles[pid] = manoViva.map((t) => ({ left: t.left, right: t.right }));
        dealtVisibles[pid] = manoInicial.map((t) => ({ left: t.left, right: t.right }));
      } else {
        handsVisibles[pid] = manoViva.map(() => ({ left: null, right: null, masked: true }));
        dealtVisibles[pid] = manoInicial.map((orig) => {
          const sigueEnMano = manoViva.some(
            (viva) => viva.left === orig.left && viva.right === orig.right
          );
          return sigueEnMano
            ? { left: null, right: null, masked: true }
            : { left: null, right: null, masked: false, used: true };
        });
      }
    }

    const resumenPub = obtenerResumenPublico(memoria);

    return {
      ...state,
      hands: handsVisibles,
      dealtHands: dealtVisibles,
      paused: pausado,
      pausado,
      pintasGlobal: { ...memoria.pintasEnMesa },
      faltantes: { ...memoria.inventarioPintas },
      pintasMuertas: [...memoria.pintasMuertas],
      botsIaMeta: {
        sessionId,
        humanPlayerId: humanId,
        nivelesPorBot: { ...niveles },
        llamadasGeminiUsadas,
        limiteGeminiMano: Object.values(niveles).includes(4)
          ? Math.max(
              Number(config.gemini.maxLlamadasPorMano) || 4,
              Number(config.nivel4 && config.nivel4.maxLlamadasGeminiMano) || 21
            )
          : config.gemini.maxLlamadasPorMano,
        ritmoTurnoMs: config.ritmoTurnoMs || { min: 4000, max: 5000 },
        geminiDisponible: estaGeminiDisponible(),
        modoEntrenamiento,
        verFichasBots,
        partidaGuardadaId,
        rondasGuardadasCount: rondasGuardadas.length,
        botPensando,
        resumenPublico: {
          inventarioPintas: resumenPub.inventarioPintas,
          pintasMuertas: resumenPub.pintasMuertas,
          jugadores: resumenPub.jugadores
        }
      },
      historialDecisiones: sanitizarHistorialParaCliente()
    };
  }

  function emitirEstado() {
    if (stopped || !state) return;
    if (typeof emitir === 'function') {
      emitir('bots_ia_gameState', construirEstadoParaCliente());
    }
  }

  function iniciarNuevaRonda({
    requireDoubleSix = true,
    starterOverride = null,
    prevTeamScores = null,
    roundNumber = 1
  } = {}) {
    limpiarTimers();
    turnoToken += 1;
    botPensando = false;
    llamadasGeminiUsadas = 0;
    historialDecisiones = [];
    ultimoCoachCache = null;

    const hands = repartirManos();
    const dealtHands = {};
    for (let i = 0; i < turnOrder.length; i++) {
      const pid = turnOrder[i];
      dealtHands[pid] = hands[pid].map((t) => ({ left: t.left, right: t.right }));
    }

    const starter = starterOverride && turnOrder.includes(starterOverride)
      ? starterOverride
      : buscarDuenoSeisSeis(hands, turnOrder);

    const players = construirJugadores();
    const teams = construirEquipos();
    const teamScores = prevTeamScores ? { ...prevTeamScores } : { team1: 0, team2: 0 };
    marcadorInicioRonda = { team1: teamScores.team1, team2: teamScores.team2 };

    const barajandoMs = sinTiemposAnimacion ? 0 : 6000;
    const repartoMs = sinTiemposAnimacion ? 0 : 1000;
    const esperaMs = sinTiemposAnimacion ? 0 : 350;

    state = {
      roomConfig: { debugMode: false },
      players,
      turnOrder: [...turnOrder],
      teams,
      hands,
      dealtHands,
      starter,
      currentTurn: starter,
      requireDoubleSix,
      scores: { [humanId]: 0, [botEsteId]: 0, [botCompId]: 0, [botOesteId]: 0 },
      teamScores,
      roundNumber,
      board: [],
      extremes: { leftValue: null, rightValue: null },
      hasValidMoves: true,
      consecutivePasses: 0,
      fallasDetectadas: {},
      mrh: {},
      morf: {},
      ia: { aperturas: {}, pasos: {} },
      semaforo: null,
      gameOver: false,
      lastRoundScores: { team1: 0, team2: 0 },
      lastRoundWinnerTeamId: null,
      matchWinnerTeamId: null,
      matchHistory: [...matchHistory],
      paused: pausado,
      barajando: !sinTiemposAnimacion,
      barajandoMs,
      repartoMs,
      esperaMs,
      lastPassedId: null,
      turnLocked: !sinTiemposAnimacion,
      ultimaJugada: null,
      feed: []
    };

    registrarInicioMano(memoria, {
      manoNumero: roundNumber,
      salidorId: starter,
      requireDoubleSix,
      marcador: { A: teamScores.team1, B: teamScores.team2 },
      jugadores: players.map((p) => ({
        id: p.id,
        nombre: p.name,
        equipo: obtenerEquipo(p.id) === 'team1' ? 'A' : 'B',
        asiento: p.silla,
        fichasEnMano: hands[p.id].length
      }))
    });

    emitirEstado();

    if (sinTiemposAnimacion) {
      state.hasValidMoves = tieneJugadasValidas(state, state.currentTurn);
      emitirEstado();
      programarSiguienteAccionSiEsBot();
    } else {
      const totalAnimMs = barajandoMs + repartoMs + esperaMs;
      inicioRondaTimer = setTimeout(() => {
        inicioRondaTimer = null;
        if (stopped || !state) return;
        state.barajando = false;
        state.turnLocked = false;
        state.hasValidMoves = tieneJugadasValidas(state, state.currentTurn);
        emitirEstado();
        programarSiguienteAccionSiEsBot();
      }, totalAnimMs);
    }
  }

  function calcularExtremosTrasColocar(tile, extreme) {
    if (state.board.length === 0 || extreme === 'CENTER') {
      return { leftValue: tile.left, rightValue: tile.right };
    }
    if (extreme === 'LEFT') {
      const req = state.extremes.leftValue;
      const nueva = tile.left === req ? tile.right : tile.left;
      return { leftValue: nueva, rightValue: state.extremes.rightValue };
    }
    const req = state.extremes.rightValue;
    const nueva = tile.left === req ? tile.right : tile.left;
    return { leftValue: state.extremes.leftValue, rightValue: nueva };
  }

  function construirDatosRondaActual(resultadoEntrada = null) {
    if (!state) return null;

    const jugadores = (state.players || []).map((p) => ({
      id: p.id,
      nombre: p.name,
      silla: p.silla,
      equipo: obtenerEquipo(p.id) === 'team1' ? 'A' : 'B',
      esBot: p.type === 'bot',
      nivel: p.nivel ?? null,
      fichasIniciales: (state.dealtHands[p.id] || []).map((t) => ({ left: t.left, right: t.right }))
    }));

    const acciones = (memoria.tablero.historialCompleto || []).map((h, idx) => {
      const dec = historialDecisiones[idx] || null;
      const esPase = h.accion === 'PASO' || !h.ficha;
      return {
        paso: idx + 1,
        jugadorId: h.jugadorId,
        tipo: esPase ? 'pasar' : 'jugar',
        ficha: esPase ? null : { left: h.ficha.left, right: h.ficha.right },
        extremo: esPase ? null : h.extremo,
        origen: dec ? dec.origen : (esPase ? 'paso' : null),
        motivo: dec ? dec.motivo : '',
        descripcion: dec && dec.detallePublico && dec.detallePublico.resumenPublico
          ? dec.detallePublico.resumenPublico
          : (esPase ? 'Paso oficial' : '')
      };
    });

    return {
      partidaId: partidaGuardadaId || sessionId,
      roundNumber: state.roundNumber,
      fecha: new Date().toISOString(),
      salidorId: state.starter,
      requireDoubleSix: Boolean(state.requireDoubleSix),
      marcadorInicial: { ...marcadorInicioRonda },
      marcadorFinal: { ...state.teamScores },
      resultado: resultadoEntrada || null,
      jugadores,
      acciones,
      historialDecisiones: historialDecisiones.map((d) => ({ ...d })),
      auditoriaMC: null
    };
  }

  function finalizarRonda(reason, ganadorDominoId = null) {
    limpiarTimers();
    turnoToken += 1;
    botPensando = false;

    const pipsTeam1 = sumarMano(state.hands[humanId]) + sumarMano(state.hands[botCompId]);
    const pipsTeam2 = sumarMano(state.hands[botEsteId]) + sumarMano(state.hands[botOesteId]);

    let winnerTeamId = null;
    let pointsAwarded = 0;

    if (reason === 'empty_hand' && ganadorDominoId) {
      winnerTeamId = obtenerEquipo(ganadorDominoId);
      pointsAwarded = winnerTeamId === 'team1' ? pipsTeam2 : pipsTeam1;
    } else {
      // Tranca: gana estrictamente el equipo con menos puntos (empate = 0)
      if (pipsTeam1 < pipsTeam2) {
        winnerTeamId = 'team1';
        pointsAwarded = pipsTeam2;
      } else if (pipsTeam2 < pipsTeam1) {
        winnerTeamId = 'team2';
        pointsAwarded = pipsTeam1;
      }
    }

    if (winnerTeamId) {
      state.teamScores[winnerTeamId] += pointsAwarded;
    }

    const matchWinnerTeamId =
      state.teamScores.team1 >= WIN_SCORE
        ? 'team1'
        : state.teamScores.team2 >= WIN_SCORE
          ? 'team2'
          : null;

    state.gameOver = true;
    state.turnLocked = true;
    state.lastRoundScores = { team1: pipsTeam1, team2: pipsTeam2 };
    state.lastRoundWinnerTeamId = winnerTeamId;
    state.matchWinnerTeamId = matchWinnerTeamId;

    const entradaHistorial = {
      roundNumber: state.roundNumber,
      reason,
      draw: !winnerTeamId,
      winnerTeamId,
      winnerPlayerId: reason === 'empty_hand' ? ganadorDominoId : null,
      winnerName: winnerTeamId ? state.teams[winnerTeamId].name : 'Empate',
      pointsAwarded,
      pipsTeam1,
      pipsTeam2,
      team1Pips: pipsTeam1,
      team2Pips: pipsTeam2,
      team1Scores: state.teamScores.team1,
      team2Scores: state.teamScores.team2,
      teamScores: { ...state.teamScores },
      totalPlays: state.board.length
    };
    matchHistory.push(entradaHistorial);
    state.matchHistory = [...matchHistory];

    // Guardar snapshot completo de la ronda en memoria y en JSON aislado por partida
    const datosRonda = construirDatosRondaActual(entradaHistorial);
    if (datosRonda) {
      const idxRonda = rondasGuardadas.findIndex((r) => r.roundNumber === datosRonda.roundNumber);
      if (idxRonda >= 0) {
        rondasGuardadas[idxRonda] = datosRonda;
      } else {
        rondasGuardadas.push(datosRonda);
      }

      if (!sinPersistencia) {
        try {
          if (!partidaGuardadaId) {
            partidaGuardadaId = sanitizarId(`partida_${Date.now()}_${String(sessionId).slice(-8)}`);
          }
          guardarRondaEnPartida(
            partidaGuardadaId,
            {
              nombreHumano: nombreJugador,
              nivelesPorBot: { ...niveles },
              equipos: state.teams,
              marcador: { ...state.teamScores },
              finalizada: Boolean(matchWinnerTeamId),
              ganadorPartidoTeamId: matchWinnerTeamId
            },
            datosRonda
          );
        } catch (err) {
          console.error('[BotsIA] Error guardando JSON de partida:', err.message);
        }
      }
    }

    emitirEstado();

    if (typeof emitir === 'function') {
      emitir('bots_ia_gameOver', {
        reason,
        winnerTeamId,
        pointsAwarded,
        pipsTeam1,
        pipsTeam2,
        teamScores: { ...state.teamScores },
        matchWinnerTeamId,
        roundNumber: state.roundNumber
      });
    }
  }

  function ejecutarJugada(playerId, tile, extreme, decisionMeta = null) {
    if (!state || state.gameOver) return { ok: false, error: 'La ronda ya finalizó' };
    if (state.barajando) return { ok: false, error: 'Espera a que termine el reparto' };
    if (state.currentTurn !== playerId) return { ok: false, error: 'No es tu turno' };

    const mano = state.hands[playerId] || [];
    const claveBuscada = claveFicha(tile);
    const idxMano = mano.findIndex((t) => claveFicha(t) === claveBuscada);
    if (idxMano === -1) return { ok: false, error: 'No tienes esa ficha en tu mano' };

    const fichaReal = mano[idxMano];
    const extremeNorm = state.board.length === 0 ? 'CENTER' : extreme;

    // Validación oficial delegada al game-engine (Caja Negra intacta)
    if (!isJugadaValida(fichaReal, extremeNorm, state, playerId)) {
      return { ok: false, error: 'Jugada ilegal según reglas de mesa' };
    }

    const extremosAntes = {
      leftValue: state.extremes.leftValue,
      rightValue: state.extremes.rightValue
    };
    const nuevosExtremos = calcularExtremosTrasColocar(fichaReal, extremeNorm);
    mano.splice(idxMano, 1);

    state.board.push({
      tile: { left: fichaReal.left, right: fichaReal.right },
      extreme: extremeNorm,
      playedBy: playerId,
      label: decisionMeta ? decisionMeta.origen : undefined
    });
    state.extremes = nuevosExtremos;
    state.consecutivePasses = 0;
    state.lastPassedId = null;
    state.ultimaJugada = {
      playerId,
      playerName: obtenerNombre(playerId),
      tile: { left: fichaReal.left, right: fichaReal.right },
      extreme: extremeNorm
    };

    const proximo = nextTurn(playerId, state);

    // Actualizar MemoriaPublica autocontenida
    registrarJugada(memoria, {
      jugadorId: playerId,
      ficha: fichaReal,
      extremo: extremeNorm,
      extremosResultantes: nuevosExtremos,
      proximoTurno: proximo,
      tiempoMs: decisionMeta ? decisionMeta.tiempoMs : null
    });

    if (decisionMeta && decisionMeta.usoGemini) {
      llamadasGeminiUsadas += 1;
    }

    // Hechos 100% públicos de la jugada para el panel de detalles (cero spoiler)
    const nombreActor = obtenerNombre(playerId);
    const esSalida = state.board.length === 1;
    const esDomino = mano.length === 0;
    const esCuadre = !esSalida && nuevosExtremos.leftValue === nuevosExtremos.rightValue;
    const nuevaPunta = extremeNorm === 'LEFT'
      ? nuevosExtremos.leftValue
      : extremeNorm === 'RIGHT'
        ? nuevosExtremos.rightValue
        : null;
    const pintasEnMesaPunta = nuevaPunta !== null ? memoria.pintasEnMesa[nuevaPunta] : null;
    const matoPinta = nuevaPunta !== null && pintasEnMesaPunta >= 7;
    const esAutoTranca = !esDomino
      && nuevosExtremos.leftValue === nuevosExtremos.rightValue
      && memoria.pintasEnMesa[nuevosExtremos.leftValue] >= 7;

    const eventosPublicos = [];
    if (esSalida) eventosPublicos.push('Salida');
    if (esDomino) eventosPublicos.push('Dominó (mano vacía)');
    if (esAutoTranca) eventosPublicos.push(`Auto-tranca a ${nuevosExtremos.leftValue}`);
    else if (esCuadre) eventosPublicos.push(`Cuadre a ${nuevosExtremos.leftValue}`);
    if (matoPinta) eventosPublicos.push(`Pinta ${nuevaPunta} muerta (7/7)`);

    const ladoTxt = extremeNorm === 'LEFT' ? 'por la izquierda' : extremeNorm === 'RIGHT' ? 'por la derecha' : 'al centro';
    const partesResumen = [
      `${nombreActor} jugó [${fichaReal.left}|${fichaReal.right}] ${ladoTxt}`
    ];
    if (esSalida) {
      partesResumen.push(`abriendo la mesa en ${nuevosExtremos.leftValue}|${nuevosExtremos.rightValue}`);
    } else {
      partesResumen.push(`cambiando extremos de ${extremosAntes.leftValue}|${extremosAntes.rightValue} a ${nuevosExtremos.leftValue}|${nuevosExtremos.rightValue}`);
    }
    if (esAutoTranca) {
      partesResumen.push(`y trancó automáticamente la mesa al agotarse los 7 ${nuevosExtremos.leftValue}s`);
    } else if (esCuadre) {
      partesResumen.push(`cuadrando a ${nuevosExtremos.leftValue} (${memoria.pintasEnMesa[nuevosExtremos.leftValue]}/7 en mesa)`);
    } else if (matoPinta) {
      partesResumen.push(`cerrando la pinta ${nuevaPunta} (7/7 en mesa)`);
    }
    if (esDomino) {
      partesResumen.push('— ganó la ronda por dominó.');
    } else {
      partesResumen.push(`(le quedan ${mano.length} ${mano.length === 1 ? 'ficha' : 'fichas'}).`);
    }

    const detallePublico = {
      extremosAntes,
      extremosDespues: { ...nuevosExtremos },
      fichasRestantes: mano.length,
      nuevaPunta,
      pintasEnMesaPunta,
      esSalida,
      esCuadre,
      matoPinta,
      esAutoTranca,
      esDomino,
      eventosPublicos,
      resumenPublico: partesResumen.join(', ').replace(', —', ' —').replace(', (le quedan', ' (le quedan')
    };

    // Guardar registro de auditoría jugada por jugada
    historialDecisiones.push({
      turno: memoria.meta.turnoActual,
      manoNumero: state.roundNumber,
      jugadorId: playerId,
      jugadorNombre: nombreActor,
      esHumano: playerId === humanId,
      nivel: playerId === humanId ? null : niveles[playerId],
      origen: playerId === humanId ? 'humano' : (decisionMeta ? decisionMeta.origen : 'bot'),
      reglaId: decisionMeta ? (decisionMeta.reglaId || null) : null,
      ficha: { left: fichaReal.left, right: fichaReal.right },
      extremo: extremeNorm,
      motivo: playerId === humanId
        ? 'Jugada elegida por el jugador humano.'
        : (decisionMeta ? decisionMeta.motivo : ''),
      tiempoMs: decisionMeta ? decisionMeta.tiempoMs : null,
      usoGemini: Boolean(decisionMeta && decisionMeta.usoGemini),
      vetadasTranca: decisionMeta ? (decisionMeta.vetadasTranca || 0) : 0,
      playoutsTotales: decisionMeta ? (decisionMeta.playoutsTotales || 0) : 0,
      brechaMcPct: decisionMeta && typeof decisionMeta.brechaMcPct === 'number' ? decisionMeta.brechaMcPct : null,
      detallePublico,
      rankingMC: decisionMeta && Array.isArray(decisionMeta.rankingMC) ? decisionMeta.rankingMC : [],
      rankingN1: decisionMeta && Array.isArray(decisionMeta.rankingN1) ? decisionMeta.rankingN1 : [],
      respuestaGemini: decisionMeta ? (decisionMeta.respuestaGemini || null) : null,
      matrizNivel4: decisionMeta ? (decisionMeta.matrizNivel4 || null) : null,
      fuenteSimulacion: decisionMeta ? (decisionMeta.fuenteSimulacion || null) : null,
      solverFinales: decisionMeta ? (decisionMeta.solverFinales || null) : null,
      autoDomino2Fichas: decisionMeta ? (decisionMeta.autoDomino2Fichas || null) : null,
      rolMano: decisionMeta ? (decisionMeta.rolMano || null) : null,
      alertaRivalUnaFicha: decisionMeta ? (decisionMeta.alertaRivalUnaFicha || null) : null,
      creenciasResumen: decisionMeta ? (decisionMeta.creenciasResumen || null) : null
    });

    ultimoCoachCache = null;

    // 1. Victoria por dominó (mano vacía)
    if (mano.length === 0) {
      finalizarRonda('empty_hand', playerId);
      return { ok: true };
    }

    // 2. Auto-tranca (7 fichas de la misma pinta en mesa y ambas puntas en esa pinta)
    if (
      nuevosExtremos.leftValue === nuevosExtremos.rightValue &&
      memoria.pintasEnMesa[nuevosExtremos.leftValue] >= 7
    ) {
      finalizarRonda('auto_deadlock', null);
      return { ok: true };
    }

    // 3. Avanzar al siguiente turno
    state.currentTurn = proximo;
    state.hasValidMoves = tieneJugadasValidas(state, proximo);
    emitirEstado();
    programarSiguienteAccionSiEsBot();
    return { ok: true };
  }

  function ejecutarPaso(playerId) {
    if (!state || state.gameOver) return { ok: false, error: 'La ronda ya finalizó' };
    if (state.barajando) return { ok: false, error: 'Espera a que termine el reparto' };
    if (state.currentTurn !== playerId) return { ok: false, error: 'No es tu turno' };
    if (tieneJugadasValidas(state, playerId)) {
      return { ok: false, error: 'Tienes jugadas legales disponibles, no puedes pasar' };
    }

    state.consecutivePasses += 1;
    state.lastPassedId = playerId;

    if (!state.fallasDetectadas[playerId]) {
      state.fallasDetectadas[playerId] = [];
    }
    const { leftValue, rightValue } = state.extremes;
    if (leftValue !== null && !state.fallasDetectadas[playerId].includes(leftValue)) {
      state.fallasDetectadas[playerId].push(leftValue);
    }
    if (rightValue !== null && !state.fallasDetectadas[playerId].includes(rightValue)) {
      state.fallasDetectadas[playerId].push(rightValue);
    }

    const proximo = nextTurn(playerId, state);
    registrarPaso(memoria, {
      jugadorId: playerId,
      extremosEnMesa: { ...state.extremes },
      proximoTurno: proximo
    });

    const nombrePaso = obtenerNombre(playerId);
    const fichasRestantesPaso = (state.hands[playerId] || []).length;
    const cerroTrancaPasos = state.consecutivePasses >= 4;
    const fallasTexto = leftValue === rightValue
      ? `${leftValue}`
      : `${leftValue} y ${rightValue}`;

    historialDecisiones.push({
      turno: memoria.meta.turnoActual,
      manoNumero: state.roundNumber,
      jugadorId: playerId,
      jugadorNombre: nombrePaso,
      esHumano: playerId === humanId,
      nivel: playerId === humanId ? null : niveles[playerId],
      origen: 'paso',
      reglaId: null,
      ficha: null,
      extremo: null,
      motivo: cerroTrancaPasos
        ? `Paso oficial (falla confirmada a ${fallasTexto}) — 4to paso consecutivo: tranca.`
        : `Paso oficial (falla confirmada a ${fallasTexto}).`,
      tiempoMs: 0,
      usoGemini: false,
      vetadasTranca: 0,
      detallePublico: {
        extremosAntes: { leftValue, rightValue },
        extremosDespues: { leftValue, rightValue },
        fichasRestantes: fichasRestantesPaso,
        cerroTrancaPasos,
        eventosPublicos: cerroTrancaPasos ? ['Tranca (4 pasos)'] : [`Falla a ${fallasTexto}`],
        resumenPublico: cerroTrancaPasos
          ? `${nombrePaso} pasó con extremos ${leftValue}|${rightValue} (falla confirmada a ${fallasTexto}) completando 4 pasos consecutivos: mesa trancada (${fichasRestantesPaso} fichas restantes).`
          : `${nombrePaso} pasó con extremos ${leftValue}|${rightValue} (falla confirmada a ${fallasTexto}); le quedan ${fichasRestantesPaso} ${fichasRestantesPaso === 1 ? 'ficha' : 'fichas'}.`
      },
      rankingMC: [],
      rankingN1: [],
      respuestaGemini: null,
      matrizNivel4: null
    });

    ultimoCoachCache = null;

    if (state.consecutivePasses >= 4) {
      finalizarRonda('deadlock', null);
      return { ok: true };
    }

    state.currentTurn = proximo;
    state.hasValidMoves = tieneJugadasValidas(state, proximo);
    emitirEstado();
    programarSiguienteAccionSiEsBot();
    return { ok: true };
  }

  function programarSiguienteAccionSiEsBot() {
    if (stopped || pausado || !state || state.gameOver || state.barajando) return;
    const actualId = state.currentTurn;
    if (actualId === humanId) return;

    if (botTimer) {
      clearTimeout(botTimer);
      botTimer = null;
    }
    if (advanceTimer) {
      clearTimeout(advanceTimer);
      advanceTimer = null;
    }

    const tokenEsperado = turnoToken;
    const nivelBot = niveles[actualId] || 2;
    const ritmoTurno = calcularRitmoTurnoBotMs(config, sinTiemposAnimacion);
    const demoraPasoMs = sinTiemposAnimacion ? 0 : (config.tiemposUi.demoraPasoMs || 3500);
    const demoraObjetivoMs = ritmoTurno.objetivoMs;
    const tInicio = Date.now();

    // Si el bot no tiene jugadas legales -> esperar pausa natural antes de anunciar el paso
    if (!tieneJugadasValidas(state, actualId)) {
      botTimer = setTimeout(() => {
        botTimer = null;
        if (stopped || pausado || !state || state.gameOver || tokenEsperado !== turnoToken) return;
        if (state.currentTurn !== actualId) return;
        ejecutarPaso(actualId);
      }, demoraPasoMs);
      return;
    }

    const aplicarRespaldoLegal = (motivoError) => {
      const legales = listarJugadasValidas(state, actualId);
      for (let i = 0; i < legales.length; i++) {
        const res = ejecutarJugada(actualId, legales[i].tile, legales[i].extreme, {
          nivel: nivelBot,
          origen: 'fallback_legal',
          motivo: `Respaldo legal automático (${motivoError}).`,
          tiempoMs: 0,
          rankingMC: [],
          respuestaGemini: null,
          usoGemini: false
        });
        if (res && res.ok) return;
      }
      const resPaso = ejecutarPaso(actualId);
      if (!resPaso || !resPaso.ok) {
        botPensando = false;
        emitirEstado();
      }
    };

    const aplicarDecisionBot = (accion) => {
      advanceTimer = null;
      botPensando = false;
      if (stopped || !state || state.gameOver || tokenEsperado !== turnoToken) return;
      if (pausado) {
        emitirEstado();
        return;
      }
      if (state.currentTurn !== actualId) return;

      try {
        if (!accion || accion.pasar || !accion.tile) {
          const resPaso = ejecutarPaso(actualId);
          if (!resPaso.ok) {
            aplicarRespaldoLegal(resPaso.error || 'paso rechazado');
          }
          return;
        }

        const aplicada = ejecutarJugada(actualId, accion.tile, accion.extreme, accion.decisionMeta);
        if (!aplicada.ok) {
          // Respaldo absoluto contra cualquier desfase: primera jugada legal de game-engine
          aplicarRespaldoLegal(aplicada.error);
        }
      } catch (err) {
        aplicarRespaldoLegal(err && err.message ? err.message : 'error inesperado al aplicar jugada');
      }
    };

    botTimer = setTimeout(async () => {
      botTimer = null;
      if (stopped || pausado || !state || state.gameOver || tokenEsperado !== turnoToken) return;
      if (state.currentTurn !== actualId) return;

      botPensando = true;
      emitirEstado();

      const cfgNivel = (config.niveles && config.niveles[String(nivelBot)]) || {};
      const timeoutMcEsperado = nivelBot === 4
        ? (Number(config.nivel4 && config.nivel4.timeoutMcMs) || 1500)
        : (Number(cfgNivel.timeoutMs) || 1000);
      const timeoutGemEsperado = nivelBot === 4
        ? (Number(config.nivel4 && config.nivel4.timeoutGeminiMs) || 2000)
        : (Number(config.gemini && config.gemini.timeoutMs) || 2600);
      const limiteGuardiaMs = typeof limiteGuardiaBotMs === 'number' && limiteGuardiaBotMs > 0
        ? limiteGuardiaBotMs
        : Math.max(4500, timeoutMcEsperado + timeoutGemEsperado + 1500);
      const maxLlamadasBot = nivelBot === 4
        ? (Number(config.nivel4 && config.nivel4.maxLlamadasGeminiMano) || 21)
        : config.gemini.maxLlamadasPorMano;

      let accionCalculada = null;
      let timerGuardiaLocal = null;
      try {
        const manoBot = (state.hands[actualId] || []).map((t) => ({ left: t.left, right: t.right }));
        const promesaDecision = Promise.resolve().then(() =>
          service.getMove(memoria, actualId, manoBot, {
            nivel: nivelBot,
            requireDoubleSix: state.requireDoubleSix,
            llamadasGeminiUsadas,
            maxLlamadasPorMano: maxLlamadasBot
          })
        );
        // Evitar rechazo no controlado si el watchdog vence antes de que resuelva la promesa
        promesaDecision.catch(() => {});

        const promesaGuardia = new Promise((_, reject) => {
          timerGuardiaLocal = setTimeout(() => {
            reject(new Error(`Tiempo máximo de decisión excedido (${limiteGuardiaMs} ms)`));
          }, limiteGuardiaMs);
          guardiaTimer = timerGuardiaLocal;
        });
        accionCalculada = await Promise.race([promesaDecision, promesaGuardia]);
      } catch (err) {
        const legales = listarJugadasValidas(state, actualId);
        if (legales.length > 0) {
          accionCalculada = {
            pasar: false,
            tile: legales[0].tile,
            extreme: legales[0].extreme,
            decisionMeta: {
              nivel: nivelBot,
              origen: 'fallback_error',
              motivo: `Respaldo ante error interno: ${err.message}`,
              tiempoMs: 0,
              rankingMC: [],
              respuestaGemini: null,
              usoGemini: false
            }
          };
        } else {
          accionCalculada = { pasar: true, tile: null };
        }
      } finally {
        if (timerGuardiaLocal) {
          clearTimeout(timerGuardiaLocal);
          if (guardiaTimer === timerGuardiaLocal) {
            guardiaTimer = null;
          }
          timerGuardiaLocal = null;
        }
      }

      // Si el usuario pausó o reinició mientras el bot calculaba, no aplicar todavía
      if (tokenEsperado !== turnoToken) {
        return;
      }
      if (stopped || !state || state.gameOver) {
        botPensando = false;
        return;
      }
      if (pausado) {
        botPensando = false;
        emitirEstado();
        return;
      }

      const transcurridoMs = Date.now() - tInicio;
      const restanteMs = calcularDemoraRestanteMs(demoraObjetivoMs, transcurridoMs, sinTiemposAnimacion);

      if (restanteMs > 0) {
        advanceTimer = setTimeout(() => aplicarDecisionBot(accionCalculada), restanteMs);
      } else {
        aplicarDecisionBot(accionCalculada);
      }
    }, 0);
  }

  function configurar({ nombreJugador: nuevoNombre, nivelesPorBot: nuevosNiveles } = {}) {
    if (nuevoNombre && typeof nuevoNombre === 'string') {
      const limpio = nuevoNombre.trim().slice(0, 25);
      if (limpio) nombreJugador = limpio;
    }
    if (nuevosNiveles && typeof nuevosNiveles === 'object') {
      if (nuevosNiveles.asiento1 !== undefined || nuevosNiveles[botEsteId] !== undefined) {
        niveles[botEsteId] = normalizarNivelBot(nuevosNiveles[botEsteId] ?? nuevosNiveles.asiento1, niveles[botEsteId]);
      }
      if (nuevosNiveles.asiento2 !== undefined || nuevosNiveles[botCompId] !== undefined) {
        niveles[botCompId] = normalizarNivelBot(nuevosNiveles[botCompId] ?? nuevosNiveles.asiento2, niveles[botCompId]);
      }
      if (nuevosNiveles.asiento3 !== undefined || nuevosNiveles[botOesteId] !== undefined) {
        niveles[botOesteId] = normalizarNivelBot(nuevosNiveles[botOesteId] ?? nuevosNiveles.asiento3, niveles[botOesteId]);
      }
    }
    if (state) {
      state.players = construirJugadores();
      state.teams = construirEquipos();
      emitirEstado();
    }
  }

  function setPausado(valor) {
    const nuevo = Boolean(valor);
    if (pausado === nuevo) return;
    pausado = nuevo;
    if (pausado) {
      turnoToken += 1;
      limpiarTimersBot();
      botPensando = false;
    }
    emitirEstado();
    if (!pausado) {
      programarSiguienteAccionSiEsBot();
    }
  }

  function setModoEntrenamiento(valor) {
    modoEntrenamiento = Boolean(valor);
    emitirEstado();
  }

  function setVerFichasBots(valor) {
    verFichasBots = Boolean(valor);
    emitirEstado();
  }

  function siguienteRonda() {
    if (!state) {
      iniciarPartida();
      return;
    }
    if (state.matchWinnerTeamId) {
      // Nuevo partido desde 0
      iniciarPartida();
      return;
    }
    // En dominó por parejas, en rondas 2+ sale el siguiente en turno respecto al salidor anterior (salida libre)
    const siguienteSalidor = nextTurn(state.starter, state);
    iniciarNuevaRonda({
      requireDoubleSix: false,
      starterOverride: siguienteSalidor,
      prevTeamScores: { ...state.teamScores },
      roundNumber: state.roundNumber + 1
    });
  }

  function iniciarPartida() {
    matchHistory = [];
    rondasGuardadas = [];
    partidaGuardadaId = sanitizarId(`partida_${Date.now()}_${String(sessionId).slice(-8)}`);
    iniciarNuevaRonda({
      requireDoubleSix: true,
      starterOverride: null,
      prevTeamScores: { team1: 0, team2: 0 },
      roundNumber: 1
    });
  }

  async function obtenerOCalcularCoachCache() {
    if (
      ultimoCoachCache &&
      ultimoCoachCache.manoNumero === state.roundNumber &&
      ultimoCoachCache.turnoActual === memoria.meta.turnoActual
    ) {
      return { cache: ultimoCoachCache, desdeCache: true };
    }

    const manoHumana = (state.hands[humanId] || []).map((t) => ({ left: t.left, right: t.right }));
    const evalMC = await service.evaluarTurnoHumanoMC(memoria, humanId, manoHumana, {
      requireDoubleSix: state.requireDoubleSix
    });

    ultimoCoachCache = {
      manoNumero: state.roundNumber,
      turnoActual: memoria.meta.turnoActual,
      evalMC,
      geminiPorIdea: {}
    };

    return { cache: ultimoCoachCache, desdeCache: false };
  }

  function formatearRespuestaMC(evalMC, desdeCache = false) {
    return {
      ok: evalMC.ok,
      sinJugadas: evalMC.sinJugadas,
      rankingMC: evalMC.rankingMC,
      resumenMesa: evalMC.resumenMesa || null,
      vetadasTranca: evalMC.vetadasTranca || [],
      doctrinaSalida: evalMC.doctrinaSalida || null,
      playoutsTotales: evalMC.playoutsTotales || 0,
      tiempoMs: evalMC.tiempoMs || 0,
      motivoFallo: evalMC.motivoFallo || null,
      desdeCache
    };
  }

  /**
   * Coach Humano — Paso 1: Monte Carlo local (100% honesto: MemoriaPublica + mano humana).
   * Cacheado por (ronda, turno) para garantizar estabilidad con un solo clic.
   */
  async function consultarCoachHumanoMC() {
    if (!state || state.gameOver) {
      return { ok: false, error: 'La ronda no está activa.' };
    }
    if (state.barajando) {
      return { ok: false, error: 'Espera a que termine el reparto.' };
    }
    if (state.currentTurn !== humanId) {
      return { ok: false, error: 'El Coach está disponible únicamente durante tu turno.' };
    }

    const { cache, desdeCache } = await obtenerOCalcularCoachCache();
    return formatearRespuestaMC(cache.evalMC, desdeCache);
  }

  /**
   * Coach Humano — Paso 2: Gemini bajo demanda (criterio táctico independiente + caché por turno e idea).
   */
  async function consultarCoachHumanoGemini(miIdea = null) {
    if (!state || state.gameOver) {
      return { ok: false, error: 'La ronda no está activa.' };
    }
    if (state.currentTurn !== humanId) {
      return { ok: false, error: 'El Coach está disponible únicamente durante tu turno.' };
    }
    if (!estaGeminiDisponible()) {
      return { ok: false, error: 'GEMINI_API_KEY no está configurada en el servidor.' };
    }

    const { cache } = await obtenerOCalcularCoachCache();
    const evalMC = cache.evalMC;

    if (evalMC.sinJugadas || !evalMC.rankingMC || evalMC.rankingMC.length === 0) {
      return { ok: false, error: 'No tienes jugadas legales en este turno.' };
    }

    const claveIdea = miIdea && miIdea.tile
      ? `${claveFicha(miIdea.tile)}:${miIdea.extreme || ''}`
      : 'SIN_IDEA';

    const mcCompleto = {
      rankingMC: evalMC.rankingMC,
      resumenMesa: evalMC.resumenMesa || null,
      vetadasTranca: evalMC.vetadasTranca || [],
      doctrinaSalida: evalMC.doctrinaSalida || null,
      playoutsTotales: evalMC.playoutsTotales || 0,
      tiempoMcMs: evalMC.tiempoMs || 0
    };

    if (cache.geminiPorIdea[claveIdea]) {
      return {
        ...cache.geminiPorIdea[claveIdea],
        ...mcCompleto,
        desdeCache: true
      };
    }

    const resGemini = await consultarCoachGemini(evalMC.contexto, evalMC.rankingMC, miIdea, {
      temperatura: config.gemini.temperaturaCoach,
      maxTokens: config.gemini.maxTokensCoach
    });

    if (!resGemini.ok) {
      return { ok: false, error: resGemini.error || 'No se pudo consultar a Gemini.' };
    }

    const respuestaGuardada = {
      ok: true,
      respuesta: resGemini.respuesta,
      model: resGemini.model,
      tiempoMs: resGemini.tiempoMs
    };
    cache.geminiPorIdea[claveIdea] = respuestaGuardada;

    return {
      ...respuestaGuardada,
      ...mcCompleto,
      desdeCache: false
    };
  }

  /**
   * Resumen Post-Mano con Gemini (1 sola llamada al cerrar la ronda).
   */
  async function solicitarResumenPostMano() {
    if (!state || !state.gameOver) {
      return { ok: false, error: 'El Resumen Post-Mano se habilita al finalizar la ronda.' };
    }
    if (!estaGeminiDisponible()) {
      return { ok: false, error: 'GEMINI_API_KEY no está configurada en el servidor.' };
    }

    const resumenPublico = obtenerResumenPublico(memoria);
    const ultimoResultado = matchHistory[matchHistory.length - 1] || {};

    return generarResumenPostMano(
      resumenPublico,
      historialDecisiones,
      ultimoResultado,
      { maxTokens: config.gemini.maxTokensResumen }
    );
  }

  /**
   * Devuelve el snapshot de replay de una ronda de la sesión actual (por defecto la última).
   */
  function obtenerReplayRonda(numeroRonda = null) {
    if (!state) {
      return { ok: false, error: 'No hay una partida activa.' };
    }

    let ronda = null;
    if (numeroRonda !== null && numeroRonda !== undefined) {
      ronda = rondasGuardadas.find((r) => Number(r.roundNumber) === Number(numeroRonda)) || null;
    } else if (rondasGuardadas.length > 0 && state.gameOver) {
      ronda = rondasGuardadas[rondasGuardadas.length - 1];
    }

    if (!ronda && state.gameOver) {
      ronda = construirDatosRondaActual(matchHistory[matchHistory.length - 1] || null);
    }

    if (!ronda) {
      return { ok: false, error: 'Aún no hay una ronda finalizada lista para repetir en esta sesión.' };
    }

    return {
      ok: true,
      partidaId: partidaGuardadaId,
      roundNumber: ronda.roundNumber,
      rondasDisponibles: rondasGuardadas.map((r) => r.roundNumber),
      ronda,
      replayCanonico: construirReplayCanonicoDeRonda(ronda),
      auditoriaMC: ronda.auditoriaMC || null
    };
  }

  /**
   * Ejecuta simulaciones Monte Carlo en backend para auditar una ronda de la sesión actual
   * (también soporta auditoría en vivo de las jugadas acumuladas si Ver fichas está activo).
   */
  async function auditarRondaSesion(numeroRonda = null, opciones = {}) {
    if (opciones && opciones.enVivo && state && !state.gameOver) {
      if (!verFichasBots) {
        return {
          ok: false,
          requiereVerFichas: true,
          error: 'Activa el icono de ojo (Ver fichas) para auditar con Monte Carlo las manos de los bots durante una ronda en curso.'
        };
      }
      const datosVivos = construirDatosRondaActual(null);
      if (!datosVivos || !datosVivos.acciones || datosVivos.acciones.length === 0) {
        return { ok: false, error: 'Aún no hay jugadas registradas en esta mano para auditar.' };
      }
      const auditoria = await auditarRondaMonteCarlo(datosVivos, opciones);
      if (!auditoria.ok) return auditoria;
      return {
        ok: true,
        enVivo: true,
        roundNumber: state.roundNumber,
        auditoria
      };
    }

    const info = obtenerReplayRonda(numeroRonda);
    if (!info.ok || !info.ronda) {
      return { ok: false, error: info.error || 'No se encontró la ronda a auditar.' };
    }

    const auditoria = await auditarRondaMonteCarlo(info.ronda, opciones);
    if (!auditoria.ok) return auditoria;

    info.ronda.auditoriaMC = auditoria;
    if (!sinPersistencia && partidaGuardadaId) {
      try {
        actualizarAuditoriaRonda(partidaGuardadaId, info.ronda.roundNumber, auditoria);
      } catch {
        // Mantener auditoría en memoria aunque falle escritura
      }
    }

    return {
      ok: true,
      partidaId: partidaGuardadaId,
      roundNumber: info.ronda.roundNumber,
      auditoria
    };
  }

  /**
   * Consulta en caliente a Gemini sobre una jugada específica de la ronda activa (con anti-spoiler).
   */
  async function preguntarJugadaEnVivo({ pasoTurno = null, pregunta = '' } = {}) {
    if (!state) {
      return { ok: false, error: 'No hay una partida activa.' };
    }
    if (!estaGeminiDisponible()) {
      return { ok: false, error: 'GEMINI_API_KEY no está configurada en el servidor.' };
    }

    const datosRonda = construirDatosRondaActual(matchHistory[matchHistory.length - 1] || null);
    if (!datosRonda || !datosRonda.acciones || datosRonda.acciones.length === 0) {
      return { ok: false, error: 'Todavía no se ha jugado ninguna ficha en esta mano.' };
    }

    const pasoObjetivo = pasoTurno !== null && pasoTurno !== undefined
      ? Math.max(1, Math.min(datosRonda.acciones.length, Number(pasoTurno) || datosRonda.acciones.length))
      : datosRonda.acciones.length;

    const recon = reconstruirEstadoHastaPaso(datosRonda, pasoObjetivo);
    const accion = recon.accionEnPaso;
    if (!accion) {
      return { ok: false, error: 'No se encontró la jugada solicitada.' };
    }

    const puedeVerManosBots = Boolean(verFichasBots || state.gameOver);
    const esActorHumano = accion.jugadorId === humanId;
    const ocultoPorJuegoLimpio = !puedeVerManosBots && !esActorHumano;

    const manoActor = recon.manosAntes[accion.jugadorId] || [];
    let oxigenoOculto = null;
    let rankingMC = [];

    if (!ocultoPorJuegoLimpio && accion.tipo === 'jugar') {
      const ctx = construirContextoBot(recon.memoria, accion.jugadorId, manoActor, {
        requireDoubleSix: Boolean(datosRonda.requireDoubleSix)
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

    // Manos reales visibles SOLO si el usuario activó "Ver fichas" o si la ronda ya finalizó
    let manosRealesPostMortem = null;
    if (puedeVerManosBots) {
      manosRealesPostMortem = {};
      for (let i = 0; i < datosRonda.jugadores.length; i++) {
        const j = datosRonda.jugadores[i];
        manosRealesPostMortem[j.nombre] = (recon.manosAntes[j.id] || []).map((f) => `${f.left}-${f.right}`);
      }
    }

    const resGemini = await consultarPreguntaJugadaGemini(
      {
        memoria: recon.memoria,
        esReplay: Boolean(state.gameOver),
        ocultoPorJuegoLimpio,
        pasoNumero: recon.pasoNumero,
        actorId: accion.jugadorId,
        actorNombre: obtenerNombre(accion.jugadorId),
        esActorHumano,
        accionReal: accion,
        manoActor: ocultoPorJuegoLimpio ? null : manoActor,
        oxigenoOculto,
        rankingMC,
        manosRealesPostMortem
      },
      pregunta
    );

    return {
      ...resGemini,
      pasoNumero: recon.pasoNumero,
      jugadorNombre: obtenerNombre(accion.jugadorId),
      fichaJugada: accion.ficha,
      extremoJugado: accion.extremo,
      ocultoPorJuegoLimpio
    };
  }

  function stop() {
    stopped = true;
    limpiarTimers();
  }

  return {
    sessionId,
    humanId,
    iniciarPartida,
    siguienteRonda,
    configurar,
    jugarHumano: (tile, extreme) => ejecutarJugada(humanId, tile, extreme, null),
    pasarHumano: () => ejecutarPaso(humanId),
    setPausado,
    setModoEntrenamiento,
    setVerFichasBots,
    obtenerEstadoParaCliente: construirEstadoParaCliente,
    obtenerHistorialFiltrado: sanitizarHistorialParaCliente,
    obtenerReplayRonda,
    auditarRondaSesion,
    preguntarJugadaEnVivo,
    consultarCoachHumanoMC,
    consultarCoachHumanoGemini,
    solicitarResumenPostMano,
    stop
  };
}

module.exports = {
  crearSesionBotsAvanzados,
  normalizarNivelBot,
  calcularRitmoTurnoBotMs,
  calcularDemoraRestanteMs
};
