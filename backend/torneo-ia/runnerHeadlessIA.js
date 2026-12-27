'use strict';

/**
 * runnerHeadlessIA.js — Simulador BOTS_HEADLESS secuencial para Torneo Bots IA.
 *
 * Invariantes:
 * - Aislamiento quíntuple estricto: cero cambios a motores core, backend/torneo/ o backend/bot-engine/.
 * - Consume backend/game-engine únicamente para validación legal y rotación de turnos.
 * - Bots operan estrictamente en Nivel 1 (N1), sin Monte Carlo ni Gemini (0 llamadas), delay = 0 ms.
 * - Ejecución secuencial async/await (un partido tras otro, nunca en paralelo) cediendo el event loop con setImmediate.
 * - Guardias explícitas de bucle: maxRebarajadosPorMano, maxJugadasPorMano, maxManosPorPartido.
 * - MemoriaPublica 100% en memoria por partido, reiniciada cada mano y destruida explícitamente en finally.
 * - gameLog 100% compatible con useReproductor.js y LaboratorioEstudio.jsx (sin incrustar MemoriaPublica).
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
const { crearBotDecisionService } = require('../bot-engine/botDecisionService');

const WIN_SCORE = Number(configTorneoIA.puntosMeta) || 100;
const MODO_HEADLESS_CFG = configTorneoIA.modos.BOTS_HEADLESS;
const GUARDIAS_CFG = configTorneoIA.guardiasHeadless;

const MAX_REBARAJADOS_POR_MANO = Math.max(1, Number(GUARDIAS_CFG.maxRebarajadosPorMano) || 10);
const MAX_JUGADAS_POR_MANO = Math.max(1, Number(GUARDIAS_CFG.maxJugadasPorMano) || 60);
const MAX_MANOS_POR_PARTIDO = Math.max(1, Number(GUARDIAS_CFG.maxManosPorPartido) || 40);

function cederEventLoop() {
  return new Promise((resolve) => setImmediate(resolve));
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

/**
 * Libera explícitamente las referencias internas de MemoriaPublica en memoria.
 */
function liberarMemoriaPublica(memoria) {
  if (!memoria || typeof memoria !== 'object') return;
  if (memoria.tablero) {
    if (Array.isArray(memoria.tablero.fichasJugadas)) memoria.tablero.fichasJugadas.length = 0;
    if (Array.isArray(memoria.tablero.clavesJugadas)) memoria.tablero.clavesJugadas.length = 0;
    if (Array.isArray(memoria.tablero.historialCompleto)) memoria.tablero.historialCompleto.length = 0;
    memoria.tablero.ultimoEnExtremo = { LEFT: null, RIGHT: null };
    memoria.tablero.extremos = { leftValue: null, rightValue: null };
    memoria.tablero.totalFichasEnMesa = 0;
  }
  if (Array.isArray(memoria.pintasMuertas)) memoria.pintasMuertas.length = 0;
  if (Array.isArray(memoria.ordenTurnos)) memoria.ordenTurnos.length = 0;
  if (memoria.equipos) {
    if (Array.isArray(memoria.equipos.A)) memoria.equipos.A.length = 0;
    if (Array.isArray(memoria.equipos.B)) memoria.equipos.B.length = 0;
  }
  if (memoria.jugadores && typeof memoria.jugadores === 'object') {
    const ids = Object.keys(memoria.jugadores);
    for (let i = 0; i < ids.length; i += 1) {
      delete memoria.jugadores[ids[i]];
    }
  }
  if (memoria.meta) {
    memoria.meta.salidorId = null;
    memoria.meta.turnoDe = null;
  }
  memoria.__liberada = true;
}

function construirMesaDesdeEquipos(teamA, teamB) {
  const pA1 = teamA.players[0];
  const pA2 = teamA.players[1];
  const pB1 = teamB.players[0];
  const pB2 = teamB.players[1];

  // Sillas fijas: {0, 2} = team1 (teamA / equipo A), {1, 3} = team2 (teamB / equipo B)
  const players = [
    { id: pA1.id, name: pA1.name, type: 'bot', silla: 0, teamKey: 'team1', equipoMemoria: 'A', countryId: teamA.id },
    { id: pB1.id, name: pB1.name, type: 'bot', silla: 1, teamKey: 'team2', equipoMemoria: 'B', countryId: teamB.id },
    { id: pA2.id, name: pA2.name, type: 'bot', silla: 2, teamKey: 'team1', equipoMemoria: 'A', countryId: teamA.id },
    { id: pB2.id, name: pB2.name, type: 'bot', silla: 3, teamKey: 'team2', equipoMemoria: 'B', countryId: teamB.id },
  ];

  const turnOrder = players.map((p) => p.id);
  const teams = {
    team1: { id: 'team1', name: teamA.country, countryId: teamA.id, players: [pA1.id, pA2.id] },
    team2: { id: 'team2', name: teamB.country, countryId: teamB.id, players: [pB1.id, pB2.id] },
  };

  return { players, turnOrder, teams };
}

function repartirManosConGuardia(turnOrder, rng = Math.random) {
  const repartir = () => {
    const mazo = mezclarMazo(rng);
    const hands = {};
    for (let i = 0; i < turnOrder.length; i += 1) {
      hands[turnOrder[i]] = mazo.slice(i * 7, i * 7 + 7);
    }
    return hands;
  };

  let hands = repartir();
  // Re-barajar con tope explícito (<= MAX_REBARAJADOS_POR_MANO) si alguien recibe >= 4 dobles
  for (let intento = 0; intento < MAX_REBARAJADOS_POR_MANO && alguienConCuatroDobles(hands); intento += 1) {
    hands = repartir();
  }
  return hands;
}

function crearEstadoMano({
  players,
  turnOrder,
  teams,
  requireDoubleSix,
  starterOverride,
  teamScores,
  roundNumber,
  rng,
}) {
  const hands = repartirManosConGuardia(turnOrder, rng);
  const dealtHands = {};
  for (let i = 0; i < turnOrder.length; i += 1) {
    const pid = turnOrder[i];
    dealtHands[pid] = hands[pid].map((t) => ({ left: t.left, right: t.right }));
  }

  const starter = starterOverride && turnOrder.includes(starterOverride)
    ? starterOverride
    : buscarDuenoSeisSeis(hands, turnOrder);

  return {
    players: players.map((p) => ({ ...p })),
    turnOrder: [...turnOrder],
    teams,
    hands,
    dealtHands,
    starter,
    currentTurn: starter,
    requireDoubleSix,
    teamScores: { ...teamScores },
    roundNumber,
    board: [],
    extremes: { leftValue: null, rightValue: null },
    hasValidMoves: true,
    consecutivePasses: 0,
    gameOver: false,
  };
}

function colocarFicha(state, tile, extreme, playerId) {
  const mano = state.hands[playerId] || [];
  const claveObjetivo = claveFicha(tile);
  const idx = mano.findIndex((t) => claveFicha(t) === claveObjetivo);
  if (idx === -1) {
    return null;
  }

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

function verificarFinMano(state, memoria) {
  for (let i = 0; i < state.turnOrder.length; i += 1) {
    const pid = state.turnOrder[i];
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
    memoria.pintasEnMesa &&
    memoria.pintasEnMesa[leftVal] >= 7
  ) {
    return { over: true, reason: 'auto_deadlock', winnerPlayerId: null, pinta: leftVal };
  }

  if (state.consecutivePasses >= 4) {
    return { over: true, reason: 'deadlock', winnerPlayerId: null };
  }

  return { over: false };
}

function calcularResultadoMano(state, roundCheck) {
  const t1Pips = state.teams.team1.players.reduce((s, pid) => s + sumarMano(state.hands[pid]), 0);
  const t2Pips = state.teams.team2.players.reduce((s, pid) => s + sumarMano(state.hands[pid]), 0);

  let winnerTeamKey = null;
  if (roundCheck.reason === 'empty_hand' && roundCheck.winnerPlayerId) {
    winnerTeamKey = state.teams.team1.players.includes(roundCheck.winnerPlayerId) ? 'team1' : 'team2';
  } else if (t1Pips < t2Pips) {
    winnerTeamKey = 'team1';
  } else if (t2Pips < t1Pips) {
    winnerTeamKey = 'team2';
  }

  const roundScores = { team1: 0, team2: 0 };
  if (winnerTeamKey === 'team1') {
    roundScores.team1 = t2Pips;
  } else if (winnerTeamKey === 'team2') {
    roundScores.team2 = t1Pips;
  }

  return {
    winnerTeamKey,
    team1Pips: t1Pips,
    team2Pips: t2Pips,
    roundScores,
    draw: !winnerTeamKey,
  };
}

/**
 * Simula un partido completo BOTS_HEADLESS a 100 puntos usando BotDecisionService en Nivel 1 (N1),
 * sin Monte Carlo, sin Gemini y con delay = 0 ms.
 */
async function simularPartidoHeadlessIA({
  matchId,
  teamA,
  teamB,
  targetPoints = WIN_SCORE,
  decisionService = null,
  rng = Math.random,
  onMemoriaLifecycle = null,
}) {
  const service = decisionService || crearBotDecisionService({
    consultarGeminiBot: null,
    consultarGeminiNivel4: null,
  });

  const { players, turnOrder, teams } = construirMesaDesdeEquipos(teamA, teamB);
  const teamScores = { team1: 0, team2: 0 };
  const roundsLog = [];

  let memoria = crearMemoriaPublica({
    partidaId: matchId || `headless_ia_${Date.now()}`,
    metaPuntos: targetPoints,
  });

  if (typeof onMemoriaLifecycle === 'function') {
    onMemoriaLifecycle('created', memoria);
  }

  let nextStarter = null;
  let roundNumber = 1;
  let matchWinnerKey = null;

  try {
    for (let mano = 0; mano < MAX_MANOS_POR_PARTIDO; mano += 1) {
      const state = crearEstadoMano({
        players,
        turnOrder,
        teams,
        requireDoubleSix: roundNumber === 1,
        starterOverride: roundNumber === 1 ? null : nextStarter,
        teamScores,
        roundNumber,
        rng,
      });

      registrarInicioMano(memoria, {
        manoNumero: roundNumber,
        salidorId: state.starter,
        requireDoubleSix: state.requireDoubleSix,
        marcador: { A: teamScores.team1, B: teamScores.team2 },
        jugadores: players.map((p) => ({
          id: p.id,
          nombre: p.name,
          equipo: p.equipoMemoria,
          asiento: p.silla,
          fichasEnMano: (state.hands[p.id] || []).length,
        })),
      });

      if (typeof onMemoriaLifecycle === 'function') {
        onMemoriaLifecycle('hand_reset', memoria, { roundNumber });
      }

      const acciones = [];
      let roundCheck = { over: false };

      for (let paso = 0; paso < MAX_JUGADAS_POR_MANO; paso += 1) {
        const playerId = state.currentTurn;
        const tieneLegales = state.board.length === 0 && playerId === state.starter
          ? true
          : tieneJugadasValidas(state, playerId);
        state.hasValidMoves = tieneLegales;

        let decision = null;
        if (tieneLegales) {
          try {
            const manoCopia = (state.hands[playerId] || []).map((t) => ({ left: t.left, right: t.right }));
            decision = await service.getMove(memoria, playerId, manoCopia, {
              nivel: MODO_HEADLESS_CFG.botLevel || 'N1',
              requireDoubleSix: state.requireDoubleSix,
              permitirGemini: false,
              llamadasGeminiUsadas: 0,
              maxLlamadasPorMano: 0,
            });
          } catch {
            decision = null;
          }
        }

        let tileElegida = null;
        let extremeElegido = null;
        let decisionMeta = (decision && decision.decisionMeta) || {};

        if (
          tieneLegales &&
          decision &&
          !decision.pasar &&
          decision.tile &&
          isJugadaValida(decision.tile, state.board.length === 0 ? 'CENTER' : decision.extreme, state, playerId)
        ) {
          tileElegida = decision.tile;
          extremeElegido = state.board.length === 0 ? 'CENTER' : decision.extreme;
        } else if (tieneLegales) {
          // Respaldo absoluto contra cualquier desfase: primera jugada legal de game-engine
          const legales = listarJugadasValidas(state, playerId);
          if (legales.length > 0) {
            tileElegida = legales[0].tile;
            extremeElegido = legales[0].extreme;
            decisionMeta = {
              nivel: 1,
              origen: 'fallback_legal',
              motivo: 'Respaldo legal automático en simulación headless N1.',
            };
          }
        }

        const proximo = nextTurn(playerId, state);

        if (tileElegida && extremeElegido) {
          const colocada = colocarFicha(state, tileElegida, extremeElegido, playerId);
          if (colocada) {
            const { fichaReal, extremeNorm } = colocada;
            state.consecutivePasses = 0;

            registrarJugada(memoria, {
              jugadorId: playerId,
              ficha: fichaReal,
              extremo: extremeNorm,
              extremosResultantes: { ...state.extremes },
              proximoTurno: proximo,
              tiempoMs: 0,
            });

            acciones.push({
              paso: acciones.length + 1,
              jugadorId: playerId,
              tipo: 'jugar',
              ficha: {
                left: Math.min(fichaReal.left, fichaReal.right),
                right: Math.max(fichaReal.left, fichaReal.right),
              },
              extremo: extremeNorm,
              regla: decisionMeta.reglaId || decisionMeta.origen || 'N1',
              prioridad: null,
              descripcion: decisionMeta.motivo || '',
            });
          } else {
            state.consecutivePasses += 1;
            registrarPaso(memoria, {
              jugadorId: playerId,
              extremosEnMesa: { ...state.extremes },
              proximoTurno: proximo,
              tiempoMs: 0,
            });
            acciones.push({
              paso: acciones.length + 1,
              jugadorId: playerId,
              tipo: 'pasar',
              ficha: null,
              extremo: null,
              regla: 'PASO',
              prioridad: null,
              descripcion: 'Pase de turno',
            });
          }
        } else {
          state.consecutivePasses += 1;
          registrarPaso(memoria, {
            jugadorId: playerId,
            extremosEnMesa: { ...state.extremes },
            proximoTurno: proximo,
            tiempoMs: 0,
          });
          acciones.push({
            paso: acciones.length + 1,
            jugadorId: playerId,
            tipo: 'pasar',
            ficha: null,
            extremo: null,
            regla: 'PASO',
            prioridad: null,
            descripcion: 'Pase de turno',
          });
        }

        roundCheck = verificarFinMano(state, memoria);
        if (roundCheck.over) {
          break;
        }

        state.currentTurn = proximo;
        await cederEventLoop();
      }

      if (!roundCheck.over) {
        roundCheck = { over: true, reason: 'deadlock', winnerPlayerId: null };
      }

      const resMano = calcularResultadoMano(state, roundCheck);
      if (resMano.winnerTeamKey) {
        teamScores[resMano.winnerTeamKey] += resMano.roundScores[resMano.winnerTeamKey];
      }

      // Registro canónico compatible con useReproductor.js y LaboratorioEstudio.jsx
      roundsLog.push({
        version: '1.0',
        ronda: roundNumber,
        modalidad: 'torneo_ia',
        reason: roundCheck.reason,
        winnerTeamId: resMano.winnerTeamKey === 'team1'
          ? teamA.id
          : (resMano.winnerTeamKey === 'team2' ? teamB.id : null),
        roundScores: {
          teamA: resMano.roundScores.team1,
          teamB: resMano.roundScores.team2,
        },
        teamScores: {
          teamA: teamScores.team1,
          teamB: teamScores.team2,
        },
        jugadores: players.map((p) => ({
          id: p.id,
          nombre: p.name,
          silla: p.silla,
          esBot: true,
          fichasIniciales: (state.dealtHands[p.id] || []).map((t) => ({ left: t.left, right: t.right })),
        })),
        acciones,
      });

      if (teamScores.team1 >= targetPoints) {
        matchWinnerKey = 'team1';
        break;
      }
      if (teamScores.team2 >= targetPoints) {
        matchWinnerKey = 'team2';
        break;
      }

      nextStarter = nextTurn(state.starter, state);
      roundNumber += 1;

      await cederEventLoop();
    }
  } finally {
    liberarMemoriaPublica(memoria);
    if (typeof onMemoriaLifecycle === 'function') {
      onMemoriaLifecycle('destroyed', memoria);
    }
    memoria = null;
  }

  // Guardia final si tras MAX_MANOS_POR_PARTIDO ninguno alcanzó targetPoints
  if (!matchWinnerKey) {
    matchWinnerKey = teamScores.team1 >= teamScores.team2 ? 'team1' : 'team2';
    if (teamScores.team1 === teamScores.team2) {
      teamScores.team1 += 1;
    }
  }

  const winnerTeamId = matchWinnerKey === 'team1' ? teamA.id : teamB.id;

  return {
    matchId,
    winnerTeamId,
    scoreA: teamScores.team1,
    scoreB: teamScores.team2,
    executionMode: 'BOTS_HEADLESS',
    botLevel: MODO_HEADLESS_CFG.botLevel || 'N1',
    gameLog: {
      matchId,
      teamAId: teamA.id,
      teamBId: teamB.id,
      teamAName: teamA.country,
      teamBName: teamB.country,
      rounds: roundsLog,
    },
  };
}

/**
 * Ejecuta secuencialmente (un partido detrás de otro, nunca en paralelo) un lote de partidos headless N1.
 */
async function simularLoteSecuencialIA(torneo, partidos, callbacks = {}) {
  const { onProgress = null, onMatchComplete = null, decisionService = null } = callbacks;
  const equiposMap = new Map((torneo.teams || []).map((t) => [t.id, t]));
  const resultados = [];
  const total = Array.isArray(partidos) ? partidos.length : 0;

  for (let i = 0; i < total; i += 1) {
    const partido = partidos[i];
    const teamA = equiposMap.get(partido.teamAId);
    const teamB = equiposMap.get(partido.teamBId);
    if (!teamA || !teamB) {
      continue;
    }

    if (typeof onProgress === 'function') {
      onProgress({
        completed: i,
        total,
        currentMatchId: partido.matchId,
        label: `${teamA.country} vs ${teamB.country}`,
      });
    }

    const res = await simularPartidoHeadlessIA({
      matchId: partido.matchId,
      teamA,
      teamB,
      targetPoints: (torneo.meta && torneo.meta.targetPoints) || WIN_SCORE,
      decisionService,
    });

    resultados.push(res);

    if (typeof onMatchComplete === 'function') {
      await onMatchComplete(res, i, total);
    }

    await cederEventLoop();
  }

  if (typeof onProgress === 'function') {
    onProgress({
      completed: total,
      total,
      currentMatchId: null,
      label: 'Simulación completada',
    });
  }

  return resultados;
}

module.exports = {
  WIN_SCORE,
  MAX_REBARAJADOS_POR_MANO,
  MAX_JUGADAS_POR_MANO,
  MAX_MANOS_POR_PARTIDO,
  liberarMemoriaPublica,
  simularPartidoHeadlessIA,
  simularLoteSecuencialIA,
};
