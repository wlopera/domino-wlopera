'use strict';

/**
 * sesionTorneoIA.js — Sesión aislada en vivo para Torneo Bots IA (HUMAN_VS_BOTS y BOTS_VISIBLE).
 *
 * Invariantes:
 * - Aislamiento quíntuple estricto: cero cambios a motores core, backend/torneo/ o backend/bot-engine/.
 * - Consume backend/game-engine únicamente para validación legal y rotación de turnos.
 * - Consume backend/bot-engine únicamente vía BotDecisionService y MemoriaPublica.
 * - Matriz diferenciada:
 *   - HUMAN_VS_BOTS: 3 bots en N4, cupo 21 llamadas Gemini/mano (reiniciado cada mano),
 *     manos ajenas estrictamente enmascaradas { left: null, right: null, masked: true } mientras
 *     gameOver === false (incluyendo dealtHands), ritmo percibido 6000-8000 ms por jugada
 *     (descontando cálculo real) y 4000 ms por pase.
 *   - BOTS_VISIBLE: 4 bots en N2, Gemini deshabilitado (0 llamadas), 4 manos descubiertas,
 *     ritmo percibido 4000-5000 ms por jugada (descontando cálculo real) y 3000 ms por pase.
 * - MemoriaPublica 100% en memoria por partido, reiniciada cada mano y destruida explícitamente
 *   al finalizar el partido o al invocar stop(). Sin estado de Coach/Analizador.
 */

const configTorneoIA = require('./config/torneo_ia_config.json');
const {
  isJugadaValida,
  listarJugadasValidas,
  tieneJugadasValidas,
  nextTurn,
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
} = require('../bot-engine/memoriaPublica');
const {
  crearBotDecisionService,
  cargarConfigDefecto: cargarConfigBotsDefecto,
} = require('../bot-engine/botDecisionService');
const {
  CANALES_BOTS,
  VELOCIDAD_BOTS_DEFECTO,
  USAR_SENAL_RAPIDA_DEFECTO,
  normalizarVelocidadBots,
  validarNivelParaCanal,
  formatearEtiquetaNivel,
} = require('../bot-engine/catalogoNivelesBot');
const {
  resolverUsoSenalRapida,
  esBotElegibleSenalRapida,
  evaluarSenalRapida,
  calcularRitmoBotMs,
  construirEventoSenalRapidaPublico,
} = require('../bot-engine/protocoloSenalRapida');
const { liberarMemoriaPublica } = require('./runnerHeadlessIA');

const WIN_SCORE = Number(configTorneoIA.puntosMeta) || 100;
const AUTO_NEXT_ROUND_BOTS_MS = 3200;

function obtenerConfigModoIA(executionMode, nivelBotsOverride = null) {
  const modoNorm = executionMode === 'BOTS_VISIBLE' ? 'BOTS_VISIBLE' : 'HUMAN_VS_BOTS';
  const cfg = (configTorneoIA.modos && configTorneoIA.modos[modoNorm]) || {};
  const esHumano = modoNorm === 'HUMAN_VS_BOTS';

  const defectoNivel = cfg.botLevel || configTorneoIA.nivelVivoPorDefecto || 'N5';
  const validacionNivel = validarNivelParaCanal(
    nivelBotsOverride,
    CANALES_BOTS.TORNEO_IA,
    defectoNivel
  );
  if (!validacionNivel.ok) {
    const err = new Error(validacionNivel.error);
    err.code = validacionNivel.code;
    throw err;
  }
  const botLevelNum = validacionNivel.nivel;
  const botLevel = formatearEtiquetaNivel(botLevelNum);

  const cupoBaseGemini = typeof cfg.geminiMaxLlamadasPorMano === 'number'
    ? cfg.geminiMaxLlamadasPorMano
    : (esHumano ? 21 : 0);
  const geminiMaxLlamadasPorMano = esHumano && botLevelNum >= 3 ? cupoBaseGemini : 0;
  const delayJugadaMinMs = typeof cfg.delayJugadaMinMs === 'number'
    ? cfg.delayJugadaMinMs
    : (esHumano ? 6000 : 4000);
  const delayJugadaMaxMs = typeof cfg.delayJugadaMaxMs === 'number'
    ? cfg.delayJugadaMaxMs
    : (esHumano ? 8000 : 5000);
  const delayPaseMs = typeof cfg.delayPaseMs === 'number'
    ? cfg.delayPaseMs
    : (esHumano ? 4000 : 3000);

  return {
    executionMode: modoNorm,
    botLevel,
    botLevelNum,
    usarMonteCarlo: botLevelNum >= 2,
    geminiMaxLlamadasPorMano,
    permitirGemini: geminiMaxLlamadasPorMano > 0,
    delayJugadaMinMs,
    delayJugadaMaxMs,
    delayPaseMs,
    manosVisibles: typeof cfg.manosVisibles === 'boolean' ? cfg.manosVisibles : !esHumano,
  };
}

/**
 * Calcula el objetivo de ritmo percibido para una jugada de bot (en ms).
 * - N5+: 2000–4000 ms en jugada rápida (`+`) y 5000–7000 ms en jugada normal.
 * - N1–N4: preserva los rangos configurados del modo (6–8 s humano / 4–5 s visible).
 */
function calcularRitmoJugadaMs(executionMode, sinTiemposAnimacion = false, rng = Math.random, opciones = {}) {
  const nivelOverride = opciones && opciones.nivelBots !== undefined ? opciones.nivelBots : null;
  const cfg = obtenerConfigModoIA(executionMode, nivelOverride);
  if (sinTiemposAnimacion) {
    return { minMs: 0, maxMs: 0, objetivoMs: 0, paseMs: 0 };
  }
  const botsConfig = cargarConfigBotsDefecto();
  const velocidadBots = normalizarVelocidadBots(
    opciones && opciones.velocidadBots,
    botsConfig.velocidadBotsPorDefecto || VELOCIDAD_BOTS_DEFECTO
  );
  const ritmo = calcularRitmoBotMs({
    nivelBot: cfg.botLevelNum,
    senalRapida: Boolean(opciones && opciones.senalRapida),
    usarSenalRapida: Boolean(opciones && opciones.usarSenalRapida === true),
    velocidadBots,
    config: botsConfig,
    sinTiemposAnimacion,
    rng,
  });
  return {
    ...ritmo,
    paseMs: Math.max(0, cfg.delayPaseMs),
  };
}

/**
 * Calcula la espera restante descontando el tiempo real de cálculo del bot.
 */
function calcularDemoraRestanteMs(objetivoMs, transcurridoMs, sinTiemposAnimacion = false) {
  if (sinTiemposAnimacion) return 0;
  return Math.max(0, Math.round(objetivoMs - Math.max(0, transcurridoMs)));
}

function mezclarMazo(rng = Math.random) {
  const mazo = MAZO_COMPLETO.map((f) => ({ left: f.left, right: f.right }));
  for (let i = mazo.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = mazo[i];
    mazo[i] = mazo[j];
    mazo[j] = tmp;
  }
  return mazo;
}

function contarDobles(mano) {
  if (!Array.isArray(mano)) return 0;
  let total = 0;
  for (let i = 0; i < mano.length; i += 1) {
    if (esDoble(mano[i])) total += 1;
  }
  return total;
}

function alguienConCuatroDobles(hands) {
  const listas = Object.values(hands);
  for (let i = 0; i < listas.length; i += 1) {
    if (contarDobles(listas[i]) >= 4) return true;
  }
  return false;
}

function buscarDuenoSeisSeis(hands, turnOrder) {
  for (let i = 0; i < turnOrder.length; i += 1) {
    const pid = turnOrder[i];
    if ((hands[pid] || []).some((t) => t.left === 6 && t.right === 6)) {
      return pid;
    }
  }
  return turnOrder[0];
}

function sumarMano(mano) {
  if (!Array.isArray(mano)) return 0;
  let total = 0;
  for (let i = 0; i < mano.length; i += 1) {
    total += sumarPips(mano[i]);
  }
  return total;
}

function pushUnique(arr, val) {
  if (val !== null && val !== undefined && !arr.includes(val)) {
    arr.push(val);
  }
}

function extraerContadoresPublicos(memoria) {
  const pintasGlobal = [0, 0, 0, 0, 0, 0, 0];
  const faltantes = [7, 7, 7, 7, 7, 7, 7];
  if (!memoria || memoria.__liberada) {
    return { pintasGlobal, faltantes, pintasMuertas: [] };
  }
  for (let p = 0; p <= 6; p += 1) {
    pintasGlobal[p] = Number(memoria.pintasEnMesa && memoria.pintasEnMesa[p]) || 0;
    faltantes[p] = typeof (memoria.inventarioPintas && memoria.inventarioPintas[p]) === 'number'
      ? memoria.inventarioPintas[p]
      : Math.max(0, 7 - pintasGlobal[p]);
  }
  const pintasMuertas = Array.isArray(memoria.pintasMuertas) ? [...memoria.pintasMuertas] : [];
  return { pintasGlobal, faltantes, pintasMuertas };
}

function crearSesionTorneoIA({
  torneoId,
  match,
  teamA,
  teamB,
  executionMode = 'HUMAN_VS_BOTS',
  nivelBots = null,
  botLevel = null,
  velocidadBots = VELOCIDAD_BOTS_DEFECTO,
  usarSenalRapida = USAR_SENAL_RAPIDA_DEFECTO,
  targetPoints = WIN_SCORE,
  emitir,
  onMatchComplete,
  decisionService = null,
  sinTiemposAnimacion = false,
  limiteGuardiaBotMs = null,
  rng = Math.random,
  onMemoriaLifecycle = null,
}) {
  const modoCfg = obtenerConfigModoIA(
    executionMode,
    nivelBots !== null && nivelBots !== undefined ? nivelBots : botLevel
  );
  const esModoHumano = modoCfg.executionMode === 'HUMAN_VS_BOTS';
  const esModoEspectador = modoCfg.executionMode === 'BOTS_VISIBLE';

  const botsConfig = cargarConfigBotsDefecto();
  const velocidadBotsNorm = normalizarVelocidadBots(
    velocidadBots,
    botsConfig.velocidadBotsPorDefecto || VELOCIDAD_BOTS_DEFECTO
  );
  const usarSenalRapidaMesa = resolverUsoSenalRapida(modoCfg.botLevelNum, usarSenalRapida === true);
  const service = decisionService || crearBotDecisionService({
    config: botsConfig,
    ...(modoCfg.permitirGemini
      ? {}
      : { consultarGeminiBot: null, consultarGeminiNivel4: null, consultarGeminiNivel5: null }),
  });

  const pA1 = teamA.players[0];
  const pA2 = teamA.players[1];
  const pB1 = teamB.players[0];
  const pB2 = teamB.players[1];

  // Sillas fijas: {0, 2} = team1 (teamA / equipo A), {1, 3} = team2 (teamB / equipo B)
  const players = [
    {
      id: pA1.id,
      name: pA1.name,
      type: esModoHumano && teamA.isHumanTeam && pA1.isHuman ? 'human' : 'bot',
      silla: 0,
      equipoMemoria: 'A',
      countryId: teamA.id,
      country: teamA.country,
      flag: teamA.flag,
      botLevel: esModoHumano && teamA.isHumanTeam && pA1.isHuman ? null : modoCfg.botLevel,
    },
    {
      id: pB1.id,
      name: pB1.name,
      type: esModoHumano && teamB.isHumanTeam && pB1.isHuman ? 'human' : 'bot',
      silla: 1,
      equipoMemoria: 'B',
      countryId: teamB.id,
      country: teamB.country,
      flag: teamB.flag,
      botLevel: esModoHumano && teamB.isHumanTeam && pB1.isHuman ? null : modoCfg.botLevel,
    },
    {
      id: pA2.id,
      name: pA2.name,
      type: 'bot',
      silla: 2,
      equipoMemoria: 'A',
      countryId: teamA.id,
      country: teamA.country,
      flag: teamA.flag,
      botLevel: modoCfg.botLevel,
    },
    {
      id: pB2.id,
      name: pB2.name,
      type: 'bot',
      silla: 3,
      equipoMemoria: 'B',
      countryId: teamB.id,
      country: teamB.country,
      flag: teamB.flag,
      botLevel: modoCfg.botLevel,
    },
  ];

  const turnOrder = players.map((p) => p.id);
  const humanPlayer = players.find((p) => p.type === 'human') || null;
  const humanPlayerId = humanPlayer ? humanPlayer.id : null;
  const botIds = players.filter((p) => p.type === 'bot').map((p) => p.id);

  const teams = {
    team1: {
      id: 'team1',
      name: `${teamA.flag || ''} ${teamA.country}`.trim(),
      countryId: teamA.id,
      players: [pA1.id, pA2.id],
    },
    team2: {
      id: 'team2',
      name: `${teamB.flag || ''} ${teamB.country}`.trim(),
      countryId: teamB.id,
      players: [pB1.id, pB2.id],
    },
  };

  let memoria = crearMemoriaPublica({
    partidaId: `${torneoId}_${match.matchId}`,
    metaPuntos: targetPoints,
    nivelBotsMesa: modoCfg.botLevelNum,
    usarSenalRapida: usarSenalRapidaMesa,
  });

  if (typeof onMemoriaLifecycle === 'function') {
    onMemoriaLifecycle('created', memoria);
  }

  let state = null;
  let inicioRondaTimer = null;
  let botTimer = null;
  let advanceTimer = null;
  let guardiaTimer = null;
  let autoNextRoundTimer = null;
  let watchdog = null;
  let matchCompletedNotified = false;
  let stopped = false;
  let botPensando = false;
  let llamadasGeminiUsadas = 0;
  let turnoToken = 0;
  let senalRapidaSeq = 0;
  let memoriaLiberada = false;

  const roundsLog = [];
  let accionesManoActual = [];
  const matchHistory = [];

  function crearMetricasBotsVacias() {
    const porBot = {};
    for (let i = 0; i < botIds.length; i += 1) {
      porBot[botIds[i]] = {
        jugadas: 0,
        pases: 0,
        consultasGemini: 0,
        consultasMC: 0,
        consultasHeur: 0,
      };
    }
    return {
      porBot,
      resumenN4: { total: 0, consensos: 0, desempates: 0 },
    };
  }

  function clonarMetricasBots(metricas) {
    const porBot = {};
    const origenPorBot = (metricas && metricas.porBot) || {};
    for (let i = 0; i < botIds.length; i += 1) {
      const bid = botIds[i];
      const item = origenPorBot[bid] || {};
      porBot[bid] = {
        jugadas: Number(item.jugadas) || 0,
        pases: Number(item.pases) || 0,
        consultasGemini: Number(item.consultasGemini) || 0,
        consultasMC: Number(item.consultasMC) || 0,
        consultasHeur: Number(item.consultasHeur) || 0,
      };
    }
    const rN4 = (metricas && metricas.resumenN4) || {};
    return {
      porBot,
      resumenN4: {
        total: Number(rN4.total) || 0,
        consensos: Number(rN4.consensos) || 0,
        desempates: Number(rN4.desempates) || 0,
      },
    };
  }

  let metricasBotsRonda = crearMetricasBotsVacias();

  const getName = (pid) => {
    const p = players.find((x) => x.id === pid);
    return p ? p.name : pid;
  };

  const getTeamOfPlayer = (pid) => {
    if (teams.team1.players.includes(pid)) return 'team1';
    if (teams.team2.players.includes(pid)) return 'team2';
    return null;
  };

  const teamPips = (teamKey) =>
    teams[teamKey].players.reduce((sum, pid) => sum + sumarMano(state.hands[pid]), 0);

  function limpiarTimersBot() {
    if (botTimer) { clearTimeout(botTimer); botTimer = null; }
    if (advanceTimer) { clearTimeout(advanceTimer); advanceTimer = null; }
    if (guardiaTimer) { clearTimeout(guardiaTimer); guardiaTimer = null; }
  }

  function limpiarTimers() {
    if (inicioRondaTimer) { clearTimeout(inicioRondaTimer); inicioRondaTimer = null; }
    if (autoNextRoundTimer) { clearTimeout(autoNextRoundTimer); autoNextRoundTimer = null; }
    limpiarTimersBot();
  }

  function destruirMemoria() {
    if (memoriaLiberada) return;
    memoriaLiberada = true;
    const ref = memoria;
    liberarMemoriaPublica(ref);
    memoria = null;
    if (typeof onMemoriaLifecycle === 'function') {
      onMemoriaLifecycle('destroyed', ref);
    }
  }

  function dealHands() {
    const rawDeal = () => {
      const mazo = mezclarMazo(rng);
      const hands = {};
      for (let i = 0; i < turnOrder.length; i += 1) {
        hands[turnOrder[i]] = mazo.slice(i * 7, i * 7 + 7);
      }
      return hands;
    };

    let hands = rawDeal();
    // Regla oficial de re-barajado: máximo 1 reintento si algún jugador recibe >= 4 dobles
    if (alguienConCuatroDobles(hands)) {
      hands = rawDeal();
    }
    return hands;
  }

  function construirMetaEstado() {
    return {
      torneoId,
      matchId: match.matchId,
      fase: match.phase,
      ronda: match.round,
      groupId: match.groupId,
      isTiebreak: Boolean(match.isTiebreak),
      tiebreakLabel: match.tiebreakLabel || null,
      executionMode: modoCfg.executionMode,
      botLevel: modoCfg.botLevel,
      nivelBots: modoCfg.botLevelNum,
      usarSenalRapida: usarSenalRapidaMesa,
      humanPlayerId,
      puntosMeta: targetPoints,
      geminiMaxLlamadasPorMano: modoCfg.geminiMaxLlamadasPorMano,
      llamadasGeminiUsadas,
      ritmoJugadaMs: { min: modoCfg.delayJugadaMinMs, max: modoCfg.delayJugadaMaxMs },
      ritmoNivel5Ms: usarSenalRapidaMesa
        ? {
            rapido: (botsConfig.nivel5 && botsConfig.nivel5.ritmoRapidoMs) || { min: 2000, max: 4000 },
            normal: (botsConfig.nivel5 && botsConfig.nivel5.ritmoNormalMs) || { min: 5000, max: 7000 },
          }
        : null,
      ritmoPaseMs: modoCfg.delayPaseMs,
      botPensando,
      metricasBots: clonarMetricasBots(metricasBotsRonda),
      teamA: { id: teamA.id, country: teamA.country, flag: teamA.flag, players: teamA.players },
      teamB: { id: teamB.id, country: teamB.country, flag: teamB.flag, players: teamB.players },
    };
  }

  function buildGameState(requireDoubleSix = true, starterOverride = null, prevTeamScores = null, roundNumber = 1) {
    const hands = dealHands();
    const dealtHands = {};
    for (let i = 0; i < turnOrder.length; i += 1) {
      const pid = turnOrder[i];
      dealtHands[pid] = hands[pid].map((t) => ({ left: t.left, right: t.right }));
    }

    const starter = starterOverride && turnOrder.includes(starterOverride)
      ? starterOverride
      : buscarDuenoSeisSeis(hands, turnOrder);

    const barajandoMs = sinTiemposAnimacion ? 0 : (esModoEspectador ? 4500 : 6500);
    const repartoMs = sinTiemposAnimacion ? 0 : (esModoEspectador ? 800 : 1400);
    const esperaMs = sinTiemposAnimacion ? 0 : 500;
    const teamScores = prevTeamScores ? { ...prevTeamScores } : { team1: 0, team2: 0 };

    // Reinicio limpio de MemoriaPublica, métricas por bot y cupo de Gemini por mano
    llamadasGeminiUsadas = 0;
    metricasBotsRonda = crearMetricasBotsVacias();
    if (memoria && !memoriaLiberada) {
      registrarInicioMano(memoria, {
        manoNumero: roundNumber,
        salidorId: starter,
        requireDoubleSix,
        nivelBotsMesa: modoCfg.botLevelNum,
        usarSenalRapida: usarSenalRapidaMesa,
        marcador: { A: teamScores.team1, B: teamScores.team2 },
        jugadores: players.map((p) => ({
          id: p.id,
          nombre: p.name,
          equipo: p.equipoMemoria,
          asiento: p.silla,
          esBot: p.type === 'bot',
          nivelBot: p.type === 'bot' ? modoCfg.botLevelNum : null,
          fichasEnMano: (hands[p.id] || []).length,
        })),
      });
      if (typeof onMemoriaLifecycle === 'function') {
        onMemoriaLifecycle('hand_reset', memoria, { roundNumber });
      }
    }

    const contadores = extraerContadoresPublicos(memoria);
    const s = {
      roomConfig: { debugMode: false },
      players: players.map((p) => ({ ...p })),
      turnOrder: [...turnOrder],
      teams,
      hands,
      dealtHands,
      starter,
      currentTurn: starter,
      requireDoubleSix,
      scores: turnOrder.reduce((acc, id) => {
        acc[id] = 0;
        return acc;
      }, {}),
      teamScores,
      roundNumber,
      board: [],
      extremes: { leftValue: null, rightValue: null },
      hasValidMoves: true,
      consecutivePasses: 0,
      fallasDetectadas: {},
      semaforo: null,
      gameOver: false,
      lastRoundScores: { team1: 0, team2: 0 },
      lastRoundWinnerTeamId: null,
      matchWinnerTeamId: null,
      matchHistory: [...matchHistory],
      paused: false,
      barajando: !sinTiemposAnimacion,
      barajandoMs,
      repartoMs,
      esperaMs,
      tiempoInicioRondaMs: barajandoMs + repartoMs + esperaMs,
      lastPassedId: null,
      turnLocked: false,
      ultimaJugada: null,
      senalRapidaEvento: null,
      feed: [],
      pintasGlobal: contadores.pintasGlobal,
      faltantes: contadores.faltantes,
      pintasMuertas: contadores.pintasMuertas,
    };

    s.hasValidMoves = s.board.length === 0 ? true : tieneJugadasValidas(s, starter);
    return s;
  }

  function estadoVisible() {
    if (!state) return null;

    const torneoIaMeta = construirMetaEstado();
    const contadores = memoria && !memoriaLiberada
      ? extraerContadoresPublicos(memoria)
      : {
          pintasGlobal: [...(state.pintasGlobal || [0, 0, 0, 0, 0, 0, 0])],
          faltantes: [...(state.faltantes || [7, 7, 7, 7, 7, 7, 7])],
          pintasMuertas: [...(state.pintasMuertas || [])],
        };

    // En BOTS_VISIBLE o cuando gameOver === true, las 4 manos van completamente descubiertas
    if (esModoEspectador || state.gameOver || !humanPlayerId) {
      const handsAbiertas = {};
      const dealtAbierto = {};
      for (let i = 0; i < turnOrder.length; i += 1) {
        const pid = turnOrder[i];
        handsAbiertas[pid] = (state.hands[pid] || []).map((t) => ({ left: t.left, right: t.right }));
        dealtAbierto[pid] = (state.dealtHands[pid] || []).map((orig) => {
          const stillInHand = (state.hands[pid] || []).some(
            (live) => live.left === orig.left && live.right === orig.right
          );
          return stillInHand
            ? { left: orig.left, right: orig.right, masked: false }
            : { masked: false, used: true };
        });
      }
      return {
        ...state,
        hands: handsAbiertas,
        dealtHands: dealtAbierto,
        pintasGlobal: contadores.pintasGlobal,
        faltantes: contadores.faltantes,
        pintasMuertas: contadores.pintasMuertas,
        torneoIaMeta,
      };
    }

    // En HUMAN_VS_BOTS mientras gameOver === false: manos ajenas estrictamente enmascaradas
    const handsVisibles = {};
    const dealtVisibles = {};

    for (let i = 0; i < turnOrder.length; i += 1) {
      const pid = turnOrder[i];
      if (pid === humanPlayerId) {
        handsVisibles[pid] = (state.hands[pid] || []).map((t) => ({ left: t.left, right: t.right }));
        dealtVisibles[pid] = (state.dealtHands[pid] || []).map((orig) => {
          const stillInHand = (state.hands[pid] || []).some(
            (live) => live.left === orig.left && live.right === orig.right
          );
          return stillInHand
            ? { left: orig.left, right: orig.right, masked: false }
            : { left: orig.left, right: orig.right, masked: false, used: true };
        });
        continue;
      }

      handsVisibles[pid] = (state.hands[pid] || []).map(() => ({ left: null, right: null, masked: true }));
      dealtVisibles[pid] = (state.dealtHands[pid] || []).map((orig) => {
        const stillInHand = (state.hands[pid] || []).some(
          (live) => live.left === orig.left && live.right === orig.right
        );
        return stillInHand
          ? { left: null, right: null, masked: true }
          : { left: null, right: null, masked: false, used: true };
      });
    }

    return {
      ...state,
      hands: handsVisibles,
      dealtHands: dealtVisibles,
      pintasGlobal: contadores.pintasGlobal,
      faltantes: contadores.faltantes,
      pintasMuertas: contadores.pintasMuertas,
      torneoIaMeta,
    };
  }

  function emitirEvento(evento, payload) {
    if (stopped || typeof emitir !== 'function') return;
    emitir(evento, payload);
  }

  function emitirEstado() {
    if (!state) return;
    emitirEvento('torneo_ia_gameState', estadoVisible());
  }

  function actualizarContadoresEnState() {
    if (!state || !memoria || memoriaLiberada) return;
    const contadores = extraerContadoresPublicos(memoria);
    state.pintasGlobal = contadores.pintasGlobal;
    state.faltantes = contadores.faltantes;
    state.pintasMuertas = contadores.pintasMuertas;
  }

  function placeTile(tile, extreme, playerId) {
    const mano = state.hands[playerId] || [];
    const claveObj = claveFicha(tile);
    const idx = mano.findIndex((t) => claveFicha(t) === claveObj);
    if (idx === -1) return null;

    const fichaReal = mano.splice(idx, 1)[0];
    const extremeNorm = state.board.length === 0 ? 'CENTER' : extreme;
    state.board.push({
      tile: { left: fichaReal.left, right: fichaReal.right },
      playedBy: playerId,
      extreme: extremeNorm,
    });

    if (state.board.length === 1 || extremeNorm === 'CENTER') {
      state.extremes = { leftValue: fichaReal.left, rightValue: fichaReal.right };
      return { fichaReal, extremeNorm };
    }

    const prevValue = extremeNorm === 'LEFT' ? state.extremes.leftValue : state.extremes.rightValue;
    const nuevoValor = esDoble(fichaReal)
      ? prevValue
      : (fichaReal.left === prevValue ? fichaReal.right : fichaReal.left);

    if (extremeNorm === 'LEFT') {
      state.extremes = { leftValue: nuevoValor, rightValue: state.extremes.rightValue };
    } else {
      state.extremes = { leftValue: state.extremes.leftValue, rightValue: nuevoValor };
    }
    return { fichaReal, extremeNorm };
  }

  function checkRoundOver() {
    for (let i = 0; i < turnOrder.length; i += 1) {
      const pid = turnOrder[i];
      if ((state.hands[pid] || []).length === 0) {
        return { over: true, reason: 'empty_hand', winnerPlayerId: pid };
      }
    }

    const leftVal = state.extremes.leftValue;
    const rightVal = state.extremes.rightValue;
    if (
      leftVal !== null &&
      leftVal === rightVal &&
      memoria &&
      !memoriaLiberada &&
      memoria.pintasEnMesa[leftVal] >= 7
    ) {
      return { over: true, reason: 'auto_deadlock', winnerPlayerId: null, pinta: leftVal };
    }

    if (state.consecutivePasses >= 4) {
      return { over: true, reason: 'deadlock', winnerPlayerId: null };
    }

    return { over: false };
  }

  function computeRoundResult(roundCheck) {
    const t1 = teamPips('team1');
    const t2 = teamPips('team2');
    let winnerTeamId = null;
    if (roundCheck.reason === 'empty_hand' && roundCheck.winnerPlayerId) {
      winnerTeamId = getTeamOfPlayer(roundCheck.winnerPlayerId);
    } else if (t1 < t2) {
      winnerTeamId = 'team1';
    } else if (t2 < t1) {
      winnerTeamId = 'team2';
    }

    const roundScores = { team1: 0, team2: 0 };
    let roundPipsToAdd = 0;
    if (winnerTeamId) {
      roundPipsToAdd = winnerTeamId === 'team1' ? t2 : t1;
      roundScores[winnerTeamId] = roundPipsToAdd;
    }

    return {
      winnerTeamId,
      team1Pips: t1,
      team2Pips: t2,
      roundScores,
      roundPipsToAdd,
      draw: !winnerTeamId,
    };
  }

  function endRound(roundCheck) {
    limpiarTimers();
    turnoToken += 1;
    botPensando = false;
    state.gameOver = true;
    state.turnLocked = true;

    const result = computeRoundResult(roundCheck);
    const winnerTeamKey = result.winnerTeamId;
    if (winnerTeamKey) {
      state.teamScores[winnerTeamKey] += result.roundPipsToAdd;
      state.lastRoundScores = { ...result.roundScores };
      state.lastRoundWinnerTeamId = winnerTeamKey;
    } else {
      state.lastRoundScores = { team1: 0, team2: 0 };
      state.lastRoundWinnerTeamId = null;
    }

    matchHistory.push({
      roundNumber: state.roundNumber,
      team1Pips: result.team1Pips,
      team2Pips: result.team2Pips,
      team1Scores: result.roundScores.team1,
      team2Scores: result.roundScores.team2,
      winnerTeamId: winnerTeamKey,
      draw: !winnerTeamKey,
      reason: roundCheck.reason,
      winnerPlayerId: roundCheck.winnerPlayerId,
      pinta: roundCheck.pinta,
    });
    state.matchHistory = [...matchHistory];

    roundsLog.push({
      version: '1.0',
      ronda: state.roundNumber,
      modalidad: 'torneo_ia',
      reason: roundCheck.reason,
      winnerTeamId: winnerTeamKey === 'team1' ? teamA.id : (winnerTeamKey === 'team2' ? teamB.id : null),
      roundScores: {
        teamA: result.roundScores.team1,
        teamB: result.roundScores.team2,
      },
      teamScores: {
        teamA: state.teamScores.team1,
        teamB: state.teamScores.team2,
      },
      jugadores: players.map((p) => ({
        id: p.id,
        nombre: p.name,
        silla: p.silla,
        esBot: p.type === 'bot',
        fichasIniciales: (state.dealtHands[p.id] || []).map((t) => ({ left: t.left, right: t.right })),
      })),
      acciones: [...accionesManoActual],
    });

    let matchWinnerTeamKey = null;
    if (state.teamScores.team1 >= targetPoints) matchWinnerTeamKey = 'team1';
    else if (state.teamScores.team2 >= targetPoints) matchWinnerTeamKey = 'team2';
    state.matchWinnerTeamId = matchWinnerTeamKey;

    if (!matchWinnerTeamKey) {
      state.starter = nextTurn(state.starter, state);
    }

    actualizarContadoresEnState();
    emitirEstado();
    emitirEvento('torneo_ia_gameOver', {
      matchId: match.matchId,
      reason: roundCheck.reason,
      winnerTeamId: winnerTeamKey,
      winnerTeamName: winnerTeamKey ? teams[winnerTeamKey].name : null,
      winnerPlayerId: roundCheck.winnerPlayerId,
      roundScores: result.roundScores,
      team1Pips: result.team1Pips,
      team2Pips: result.team2Pips,
      teamScores: { ...state.teamScores },
      teamNames: { team1: teams.team1.name, team2: teams.team2.name },
      roundNumber: state.roundNumber,
      draw: !winnerTeamKey,
      matchWinnerTeamId: matchWinnerTeamKey,
      matchWinnerTeamName: matchWinnerTeamKey ? teams[matchWinnerTeamKey].name : null,
      winScore: targetPoints,
    });

    if (matchWinnerTeamKey && !matchCompletedNotified) {
      matchCompletedNotified = true;
      // Destruir MemoriaPublica explícitamente al finalizar el partido
      destruirMemoria();

      const realWinnerTeamId = matchWinnerTeamKey === 'team1' ? teamA.id : teamB.id;
      if (typeof onMatchComplete === 'function') {
        onMatchComplete({
          matchId: match.matchId,
          winnerTeamId: realWinnerTeamId,
          scoreA: state.teamScores.team1,
          scoreB: state.teamScores.team2,
          executionMode: modoCfg.executionMode,
          botLevel: modoCfg.botLevel,
          gameLog: {
            matchId: match.matchId,
            teamAId: teamA.id,
            teamBId: teamB.id,
            teamAName: teamA.country,
            teamBName: teamB.country,
            rounds: roundsLog,
          },
        });
      }
      return;
    }

    // En BOTS_VISIBLE, avanzar automáticamente a la siguiente mano
    if (esModoEspectador && !matchWinnerTeamKey) {
      const esperaAutoMs = sinTiemposAnimacion ? 0 : AUTO_NEXT_ROUND_BOTS_MS;
      autoNextRoundTimer = setTimeout(() => {
        autoNextRoundTimer = null;
        if (!stopped && state && state.gameOver && !state.matchWinnerTeamId) {
          nuevaRonda();
        }
      }, esperaAutoMs);
    }
  }

  function applyPlay(tile, extreme, playerId, decisionMeta = null, senalRapidaFlag = false) {
    const esBotActor = botIds.includes(playerId);
    const esSalidaAntes = state.board.length === 0;
    const extremesAntes = { ...state.extremes };
    const manoAntesCopia = !esBotActor && usarSenalRapidaMesa
      ? (state.hands[playerId] || []).map((t) => ({ left: t.left, right: t.right }))
      : null;

    const colocada = placeTile(tile, extreme, playerId);
    if (!colocada) return false;

    const { fichaReal, extremeNorm } = colocada;
    const proximo = nextTurn(playerId, state);
    const pintaGolpeadaAntes = !esSalidaAntes
      ? (extremeNorm === 'LEFT' ? extremesAntes.leftValue : extremeNorm === 'RIGHT' ? extremesAntes.rightValue : null)
      : null;

    let emitioSenalRapida = false;
    if (!esBotActor) {
      if (manoAntesCopia) {
        const umbralSalidaLibre =
          botsConfig && botsConfig.nivel5 && typeof botsConfig.nivel5.umbralSalidaLibreFuerte === 'number'
            ? botsConfig.nivel5.umbralSalidaLibreFuerte
            : 3;
        emitioSenalRapida = Boolean(evaluarSenalRapida({
          nivelMesa: modoCfg.botLevelNum,
          usarSenalRapida: usarSenalRapidaMesa,
          esHumano: true,
          manoAntes: manoAntesCopia,
          ficha: fichaReal,
          extremo: extremeNorm,
          esSalida: esSalidaAntes,
          esSalidaObligada: Boolean(esSalidaAntes && state.requireDoubleSix),
          pintaGolpeada: pintaGolpeadaAntes,
          umbralSalidaLibre,
        }).senalRapida);
      }
    } else {
      emitioSenalRapida = Boolean(
        usarSenalRapidaMesa &&
        senalRapidaFlag === true
      );
    }

    if (memoria && !memoriaLiberada) {
      registrarJugada(memoria, {
        jugadorId: playerId,
        ficha: fichaReal,
        extremo: extremeNorm,
        extremosResultantes: { ...state.extremes },
        proximoTurno: proximo,
        esHumano: !esBotActor,
        nivelBot: esBotActor ? modoCfg.botLevelNum : null,
        usarSenalRapida: usarSenalRapidaMesa,
        senalRapida: emitioSenalRapida,
        tiempoMs: decisionMeta && typeof decisionMeta.tiempoMs === 'number' ? decisionMeta.tiempoMs : null,
      });
      if (emitioSenalRapida) {
        senalRapidaSeq += 1;
        state.senalRapidaEvento = construirEventoSenalRapidaPublico({
          seq: senalRapidaSeq,
          playerId,
          turno: memoria.meta.turnoActual,
          ronda: state.roundNumber,
          config: botsConfig,
        });
      } else {
        state.senalRapidaEvento = null;
      }
    } else {
      state.senalRapidaEvento = null;
    }

    if (decisionMeta && decisionMeta.usoGemini) {
      llamadasGeminiUsadas += 1;
    }

    if (metricasBotsRonda && metricasBotsRonda.porBot && metricasBotsRonda.porBot[playerId]) {
      const mBot = metricasBotsRonda.porBot[playerId];
      mBot.jugadas += 1;
      if (decisionMeta) {
        if (decisionMeta.usoGemini) {
          mBot.consultasGemini += 1;
        }
        const origen = decisionMeta.origen || '';
        const usoMc =
          origen === 'monte_carlo' ||
          origen === 'gemini' ||
          origen === 'fallback_mc' ||
          origen === 'n4_consenso' ||
          origen === 'n4_desempate_mc_bloqueo' ||
          origen === 'n4_fallback_local' ||
          origen === 'n5_consenso' ||
          origen === 'n5_utilidad_tactica' ||
          origen === 'n5_fallback_local' ||
          (Array.isArray(decisionMeta.rankingMC) && decisionMeta.rankingMC.length > 0);
        if (usoMc) {
          mBot.consultasMC += 1;
        }
        const usoHeur =
          origen === 'heuristica_n1' ||
          origen === 'fallback_n1' ||
          origen === 'doctrina_salida' ||
          origen === 'n4_consenso' ||
          origen === 'n4_desempate_mc_bloqueo' ||
          origen === 'n4_fallback_local' ||
          origen === 'n5_consenso' ||
          origen === 'n5_utilidad_tactica' ||
          origen === 'n5_fallback_local';
        if (usoHeur) {
          mBot.consultasHeur += 1;
        }
        if (decisionMeta.nivel === 4 || decisionMeta.nivel === 5 || decisionMeta.nivel === 6) {
          metricasBotsRonda.resumenN4.total += 1;
          if (origen === 'n4_consenso' || origen === 'n5_consenso') {
            metricasBotsRonda.resumenN4.consensos += 1;
          } else if (
            origen === 'n4_desempate_mc_bloqueo' ||
            origen === 'n4_fallback_local' ||
            origen === 'n5_utilidad_tactica' ||
            origen === 'n5_fallback_local'
          ) {
            metricasBotsRonda.resumenN4.desempates += 1;
          }
        }
      }
    }

    state.consecutivePasses = 0;
    state.lastPassedId = null;

    const fichaTxt = `${Math.min(fichaReal.left, fichaReal.right)}-${Math.max(fichaReal.left, fichaReal.right)}`;
    state.ultimaJugada = {
      jugador: playerId,
      nombre: getName(playerId),
      accion: 'JUGADA',
      ficha: fichaTxt,
      extreme: extremeNorm,
    };
    state.feed.push({ nombre: getName(playerId), accion: 'JUGADA', ficha: fichaTxt });
    if (state.feed.length > 14) state.feed.shift();

    accionesManoActual.push({
      paso: accionesManoActual.length + 1,
      jugadorId: playerId,
      tipo: 'jugar',
      ficha: {
        left: Math.min(fichaReal.left, fichaReal.right),
        right: Math.max(fichaReal.left, fichaReal.right),
      },
      extremo: extremeNorm,
      regla: decisionMeta ? (decisionMeta.reglaId || decisionMeta.origen || null) : null,
      prioridad: null,
      descripcion: decisionMeta ? (decisionMeta.motivo || '') : '',
    });

    actualizarContadoresEnState();

    const roundCheck = checkRoundOver();
    if (roundCheck.over) {
      endRound(roundCheck);
      return false;
    }

    state.currentTurn = proximo;
    state.turnLocked = false;
    state.hasValidMoves = state.board.length === 0 && proximo === state.starter
      ? true
      : tieneJugadasValidas(state, proximo);
    emitirEstado();
    scheduleBotTurn();
    return true;
  }

  function applyPass(playerId) {
    const puntasAbiertas = state.board.length > 0
      ? [state.extremes.leftValue, state.extremes.rightValue]
      : [];

    if (puntasAbiertas.length > 0) {
      const fd = state.fallasDetectadas[playerId] || (state.fallasDetectadas[playerId] = []);
      for (let i = 0; i < puntasAbiertas.length; i += 1) {
        pushUnique(fd, puntasAbiertas[i]);
      }
    }

    const proximo = nextTurn(playerId, state);
    if (memoria && !memoriaLiberada) {
      registrarPaso(memoria, {
        jugadorId: playerId,
        extremosEnMesa: { ...state.extremes },
        proximoTurno: proximo,
        tiempoMs: 0,
      });
    }

    state.consecutivePasses += 1;
    state.lastPassedId = playerId;
    state.senalRapidaEvento = null;
    if (metricasBotsRonda && metricasBotsRonda.porBot && metricasBotsRonda.porBot[playerId]) {
      metricasBotsRonda.porBot[playerId].pases += 1;
    }
    state.ultimaJugada = {
      jugador: playerId,
      nombre: getName(playerId),
      accion: 'PASO',
      ficha: null,
      extreme: null,
    };
    state.feed.push({ nombre: getName(playerId), accion: 'PASO', ficha: null });
    if (state.feed.length > 14) state.feed.shift();

    accionesManoActual.push({
      paso: accionesManoActual.length + 1,
      jugadorId: playerId,
      tipo: 'pasar',
      ficha: null,
      extremo: null,
      regla: 'PASO',
      prioridad: null,
      descripcion: 'Pase de turno',
    });

    actualizarContadoresEnState();

    const roundCheck = checkRoundOver();
    if (roundCheck.over) {
      endRound(roundCheck);
      return false;
    }

    state.currentTurn = proximo;
    state.turnLocked = false;
    state.hasValidMoves = tieneJugadasValidas(state, proximo);
    emitirEstado();
    scheduleBotTurn();
    return true;
  }

  function aplicarRespaldoLegalBot(playerId, motivoError) {
    const legales = listarJugadasValidas(state, playerId);
    for (let i = 0; i < legales.length; i += 1) {
      const cand = legales[i];
      if (isJugadaValida(cand.tile, cand.extreme, state, playerId)) {
        const ok = applyPlay(cand.tile, cand.extreme, playerId, {
          nivel: modoCfg.botLevelNum,
          origen: 'fallback_legal',
          motivo: `Respaldo legal automático (${motivoError}).`,
          tiempoMs: 0,
          usoGemini: false,
        });
        if (ok || (state && state.gameOver)) return;
      }
    }
    applyPass(playerId);
  }

  function scheduleBotTurn() {
    limpiarTimersBot();
    if (stopped || !state || state.gameOver || state.barajando || state.paused) return;
    if (!botIds.includes(state.currentTurn)) return;

    const playerId = state.currentTurn;
    const tokenEsperado = turnoToken;
    const ritmoBase = calcularRitmoJugadaMs(modoCfg.executionMode, sinTiemposAnimacion, rng, {
      nivelBots: modoCfg.botLevelNum,
    });
    const tInicio = Date.now();

    // Si el bot no tiene jugadas legales -> respetar ritmo oficial de pase (4000 ms humano / 3000 ms visible)
    const tieneLegales = state.board.length === 0 && playerId === state.starter
      ? true
      : tieneJugadasValidas(state, playerId);

    if (!tieneLegales) {
      botTimer = setTimeout(() => {
        botTimer = null;
        if (stopped || !state || state.gameOver || state.paused || tokenEsperado !== turnoToken) return;
        if (state.currentTurn !== playerId || state.turnLocked) return;
        applyPass(playerId);
      }, ritmoBase.paseMs);
      return;
    }

    const aplicarDecisionBot = (accion, esSenalRapidaBot = false) => {
      advanceTimer = null;
      botPensando = false;
      if (stopped || !state || state.gameOver || state.paused || tokenEsperado !== turnoToken) return;
      if (state.currentTurn !== playerId || state.turnLocked) return;

      try {
        if (!accion || accion.pasar || !accion.tile) {
          if (!tieneJugadasValidas(state, playerId)) {
            applyPass(playerId);
          } else {
            aplicarRespaldoLegalBot(playerId, 'pase rechazado con jugadas legales');
          }
          return;
        }

        const extremeNorm = state.board.length === 0 ? 'CENTER' : accion.extreme;
        if (!isJugadaValida(accion.tile, extremeNorm, state, playerId)) {
          aplicarRespaldoLegalBot(playerId, 'jugada ilegal devuelta por bot');
          return;
        }

        applyPlay(accion.tile, extremeNorm, playerId, accion.decisionMeta || null, esSenalRapidaBot);
      } catch (err) {
        aplicarRespaldoLegalBot(playerId, err && err.message ? err.message : 'error aplicando jugada');
      }
    };

    botTimer = setTimeout(async () => {
      botTimer = null;
      if (stopped || !state || state.gameOver || state.paused || tokenEsperado !== turnoToken) return;
      if (state.currentTurn !== playerId) return;

      botPensando = true;
      emitirEstado();

      const nivelNum = modoCfg.botLevelNum;
      const timeoutMcEsperado = (nivelNum === 5 || nivelNum === 6)
        ? (Number(botsConfig.nivel5 && botsConfig.nivel5.timeoutMcMs) || Number(botsConfig.nivel4 && botsConfig.nivel4.timeoutMcMs) || 1500)
        : nivelNum === 4
          ? (Number(botsConfig.nivel4 && botsConfig.nivel4.timeoutMcMs) || 1500)
          : (Number(botsConfig.niveles && botsConfig.niveles['2'] && botsConfig.niveles['2'].timeoutMs) || 800);
      const timeoutGemEsperado = (nivelNum === 5 || nivelNum === 6)
        ? (Number(botsConfig.nivel5 && botsConfig.nivel5.timeoutGeminiMs) || Number(botsConfig.nivel4 && botsConfig.nivel4.timeoutGeminiMs) || 10000)
        : nivelNum === 4
          ? (Number(botsConfig.nivel4 && botsConfig.nivel4.timeoutGeminiMs) || 10000)
          : 0;
      const limiteGuardiaMs = typeof limiteGuardiaBotMs === 'number' && limiteGuardiaBotMs > 0
        ? limiteGuardiaBotMs
        : Math.max(5000, timeoutMcEsperado + timeoutGemEsperado + 1500);

      let accionCalculada = null;
      let timerGuardiaLocal = null;

      try {
        const manoBot = (state.hands[playerId] || []).map((t) => ({ left: t.left, right: t.right }));
        const promesaDecision = Promise.resolve().then(() =>
          service.getMove(memoria, playerId, manoBot, {
            nivel: modoCfg.botLevel,
            usarSenalRapida: usarSenalRapidaMesa,
            requireDoubleSix: state.requireDoubleSix,
            permitirGemini: modoCfg.permitirGemini,
            llamadasGeminiUsadas,
            maxLlamadasPorMano: modoCfg.geminiMaxLlamadasPorMano,
          })
        );
        promesaDecision.catch(() => {});

        const promesaGuardia = new Promise((_, reject) => {
          timerGuardiaLocal = setTimeout(() => {
            reject(new Error(`Tiempo máximo de decisión excedido (${limiteGuardiaMs} ms)`));
          }, limiteGuardiaMs);
          guardiaTimer = timerGuardiaLocal;
        });

        accionCalculada = await Promise.race([promesaDecision, promesaGuardia]);
      } catch (err) {
        const legales = listarJugadasValidas(state, playerId);
        if (legales.length > 0) {
          accionCalculada = {
            pasar: false,
            tile: legales[0].tile,
            extreme: legales[0].extreme,
            decisionMeta: {
              nivel: nivelNum,
              origen: 'fallback_error',
              motivo: `Respaldo ante error interno: ${err.message}`,
              tiempoMs: 0,
              usoGemini: false,
            },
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

      if (tokenEsperado !== turnoToken || stopped || !state || state.gameOver) {
        botPensando = false;
        return;
      }
      if (state.paused) {
        botPensando = false;
        emitirEstado();
        return;
      }

      // Descontar tiempo real de cálculo respecto al objetivo percibido
      const esSenalRapidaBot = Boolean(
        esBotElegibleSenalRapida(modoCfg.botLevelNum, false, usarSenalRapidaMesa) &&
        accionCalculada &&
        !accionCalculada.pasar &&
        accionCalculada.tile &&
        accionCalculada.senalRapida === true
      );
      const ritmoAplicado = calcularRitmoJugadaMs(modoCfg.executionMode, sinTiemposAnimacion, rng, {
        nivelBots: modoCfg.botLevelNum,
        senalRapida: esSenalRapidaBot,
        usarSenalRapida: usarSenalRapidaMesa,
        velocidadBots: velocidadBotsNorm,
      });
      const transcurridoMs = Date.now() - tInicio;
      const restanteMs = calcularDemoraRestanteMs(ritmoAplicado.objetivoMs, transcurridoMs, sinTiemposAnimacion);

      if (restanteMs > 0) {
        advanceTimer = setTimeout(() => aplicarDecisionBot(accionCalculada, esSenalRapidaBot), restanteMs);
      } else {
        aplicarDecisionBot(accionCalculada, esSenalRapidaBot);
      }
    }, 0);
  }

  function programarInicioTrasBarajado() {
    if (inicioRondaTimer) { clearTimeout(inicioRondaTimer); inicioRondaTimer = null; }
    if (sinTiemposAnimacion) {
      state.barajando = false;
      state.hasValidMoves = state.board.length === 0 ? true : tieneJugadasValidas(state, state.currentTurn);
      emitirEstado();
      scheduleBotTurn();
      return;
    }

    state.barajando = true;
    inicioRondaTimer = setTimeout(() => {
      inicioRondaTimer = null;
      if (stopped || !state || state.gameOver) return;
      state.barajando = false;
      state.hasValidMoves = state.board.length === 0 ? true : tieneJugadasValidas(state, state.currentTurn);
      emitirEstado();
      scheduleBotTurn();
    }, state.tiempoInicioRondaMs || 3500);
  }

  function nuevaRonda() {
    if (stopped || !state || !state.gameOver || state.matchWinnerTeamId || memoriaLiberada) return;
    limpiarTimers();
    turnoToken += 1;
    botPensando = false;
    accionesManoActual = [];

    const prevScores = { ...state.teamScores };
    const nextRoundNum = state.roundNumber + 1;
    const starter = state.starter;

    state = buildGameState(false, starter, prevScores, nextRoundNum);
    emitirEstado();
    programarInicioTrasBarajado();
  }

  function jugarHumano(data) {
    if (stopped || !esModoHumano || !humanPlayerId || !state) {
      return { ok: false, error: 'Sesión no disponible para jugada humana' };
    }
    if (state.currentTurn !== humanPlayerId) {
      return { ok: false, error: 'No es tu turno' };
    }
    if (state.gameOver || state.barajando || state.paused || state.turnLocked) {
      return { ok: false, error: 'La mesa no admite jugadas en este momento' };
    }

    const tile = data && data.tile;
    const extreme = data && data.extreme;
    if (!tile || typeof tile.left !== 'number' || typeof tile.right !== 'number') {
      return { ok: false, error: 'Ficha inválida' };
    }

    const extremeNorm = state.board.length === 0 ? 'CENTER' : extreme;
    const mano = state.hands[humanPlayerId] || [];
    const fichaEnMano = mano.find((t) => claveFicha(t) === claveFicha(tile));
    if (!fichaEnMano) {
      emitirEstado();
      return { ok: false, error: 'No tienes esa ficha en tu mano' };
    }

    if (!isJugadaValida(fichaEnMano, extremeNorm, state, humanPlayerId)) {
      emitirEstado();
      return { ok: false, error: 'Jugada ilegal según reglas de mesa' };
    }

    applyPlay(fichaEnMano, extremeNorm, humanPlayerId, {
      nivel: null,
      origen: 'humano',
      motivo: 'Jugada elegida por el jugador humano.',
      tiempoMs: 0,
      usoGemini: false,
    });
    return { ok: true };
  }

  function pasarHumano() {
    if (stopped || !esModoHumano || !humanPlayerId || !state) {
      return { ok: false, error: 'Sesión no disponible para pase humano' };
    }
    if (state.currentTurn !== humanPlayerId) {
      return { ok: false, error: 'No es tu turno' };
    }
    if (state.gameOver || state.barajando || state.paused || state.turnLocked) {
      return { ok: false, error: 'La mesa no admite pase en este momento' };
    }
    if (state.board.length === 0 || tieneJugadasValidas(state, humanPlayerId)) {
      return { ok: false, error: 'Tienes jugadas legales disponibles, no puedes pasar' };
    }

    applyPass(humanPlayerId);
    return { ok: true };
  }

  function stop() {
    if (stopped) return;
    stopped = true;
    turnoToken += 1;
    botPensando = false;
    limpiarTimers();
    if (watchdog) {
      clearInterval(watchdog);
      watchdog = null;
    }
    destruirMemoria();
  }

  // Vigilante anti-colgues en sesión en vivo (sin interferir mientras botPensando o timers activos)
  watchdog = setInterval(() => {
    if (stopped || !state || state.gameOver || state.paused || state.barajando) return;
    if (botIds.includes(state.currentTurn) && !botPensando && !botTimer && !advanceTimer && !state.turnLocked) {
      scheduleBotTurn();
    }
  }, 8000);

  // Arranque inmediato de la mano 1
  state = buildGameState(true, null, { team1: 0, team2: 0 }, 1);
  emitirEstado();
  programarInicioTrasBarajado();

  return {
    torneoId,
    matchId: match.matchId,
    executionMode: modoCfg.executionMode,
    botLevel: modoCfg.botLevel,
    nivelBots: modoCfg.botLevelNum,
    getConfigModo: () => ({ ...modoCfg }),
    isMemoriaActiva: () => Boolean(memoria && !memoriaLiberada),
    getState: () => estadoVisible(),
    jugarHumano,
    pasarHumano,
    nuevaRonda,
    stop,
  };
}

module.exports = {
  WIN_SCORE,
  AUTO_NEXT_ROUND_BOTS_MS,
  obtenerConfigModoIA,
  calcularRitmoJugadaMs,
  calcularDemoraRestanteMs,
  crearSesionTorneoIA,
};
