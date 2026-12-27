'use strict';

// ============================================================
// CORE PURO — REGLAS DEL DOMINÓ VENEZOLANO DOBLE-6
// (backend/core/reglasDomino.js)
//
// Invariantes matemáticas y reglamentarias sin dependencias
// hacia motores clásicos (analysis-engine, knowledge-engine,
// statistics-engine) ni hacia Express/Socket.IO.
// ============================================================

const WIN_SCORE = 100;
const TOTAL_FICHAS_POR_PINTA = 7;
const TOTAL_PIPS_MAZO = 168;
const MAX_REBARAJADOS_DOBLES = 1;

const TURN_ORDER = ['HUMANO_WLOPERA', 'BOT_MARIA', 'BOT_CARLOS', 'BOT_VIOLETA'];

const TEAMS = {
  team1: { players: ['HUMANO_WLOPERA', 'BOT_CARLOS'] },
  team2: { players: ['BOT_MARIA', 'BOT_VIOLETA'] },
};

// ---- Helpers puros de fichas ----------------------------------------------

function esDoble(tile) {
  return Boolean(tile) && tile.left === tile.right;
}

function tieneCara(tile, valor) {
  return Boolean(tile) && (tile.left === valor || tile.right === valor);
}

function tileKey(tile) {
  if (!tile) return null;
  const a = Math.min(tile.left, tile.right);
  const b = Math.max(tile.left, tile.right);
  return `${a}-${b}`;
}

function sumarPips(hand) {
  if (!Array.isArray(hand)) return 0;
  let total = 0;
  for (let i = 0; i < hand.length; i += 1) {
    const t = hand[i];
    if (t && typeof t.left === 'number' && typeof t.right === 'number') {
      total += t.left + t.right;
    }
  }
  return total;
}

function generarMazo() {
  const mazo = [];
  for (let left = 0; left <= 6; left += 1) {
    for (let right = left; right <= 6; right += 1) {
      mazo.push({ left, right });
    }
  }
  return mazo;
}

function mezclarMazo(rng = Math.random) {
  const mazo = generarMazo();
  for (let i = mazo.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = mazo[i];
    mazo[i] = mazo[j];
    mazo[j] = tmp;
  }
  return mazo;
}

// ---- Identidades y rotación de turnos -------------------------------------

function turnOrderDe(state) {
  const to = state && state.turnOrder;
  return Array.isArray(to) && to.length === 4 ? to : TURN_ORDER;
}

function teamsDe(state) {
  const t = state && state.teams;
  return t && t.team1 && t.team2 && t.team1.players && t.team2.players ? t : TEAMS;
}

function nextTurn(currentId, state) {
  const order = turnOrderDe(state);
  const idx = order.indexOf(currentId);
  if (idx === -1) return currentId;
  return order[(idx + 1) % order.length];
}

// ---- Reparto y regla de 4 dobles ------------------------------------------

function contarDobles(hand) {
  if (!Array.isArray(hand)) return 0;
  let count = 0;
  for (let i = 0; i < hand.length; i += 1) {
    if (esDoble(hand[i])) count += 1;
  }
  return count;
}

function alguienTieneCuatroDobles(hands) {
  if (!hands || typeof hands !== 'object') return false;
  const ids = Object.keys(hands);
  for (let i = 0; i < ids.length; i += 1) {
    if (contarDobles(hands[ids[i]]) >= 4) return true;
  }
  return false;
}

/**
 * Reparte 7 fichas a cada uno de los 4 jugadores.
 * Si alguien recibe >= 4 dobles, re-baraja como máximo 1 vez.
 */
function repartirManos(turnOrder = TURN_ORDER, rng = Math.random) {
  const order = Array.isArray(turnOrder) && turnOrder.length === 4 ? turnOrder : TURN_ORDER;

  const repartirUnaVez = () => {
    const deck = mezclarMazo(rng);
    const hands = {};
    for (let idx = 0; idx < order.length; idx += 1) {
      hands[order[idx]] = deck.slice(idx * 7, idx * 7 + 7);
    }
    return hands;
  };

  let intentos = 0;
  let hands = repartirUnaVez();
  while (alguienTieneCuatroDobles(hands) && intentos < MAX_REBARAJADOS_DOBLES) {
    intentos += 1;
    hands = repartirUnaVez();
  }
  return hands;
}

// ---- Validez legal y equilibrio de extremos -------------------------------

function ultimaFichaEnExtremo(board, extreme) {
  for (let i = board.length - 1; i >= 0; i -= 1) {
    if (board[i] && board[i].extreme === extreme) return board[i];
  }
  return null;
}

function isJugadaValida(tile, extreme, state, playerId) {
  if (!tile || !state) return false;
  const board = state.board || [];

  if (board.length === 0) {
    if (extreme !== 'CENTER') return false;
    if (playerId !== undefined && playerId !== state.starter) return false;
    if (state.requireDoubleSix) return tile.left === 6 && tile.right === 6;
    return true;
  }

  if (extreme !== 'LEFT' && extreme !== 'RIGHT') return false;
  const extremes = state.extremes || {};
  const required = extreme === 'LEFT' ? extremes.leftValue : extremes.rightValue;
  if (required === null || required === undefined) return false;
  if (!tieneCara(tile, required)) return false;

  // Regla inviolable: prohibido colocar un doble pegado a otro doble.
  const last = ultimaFichaEnExtremo(board, extreme);
  if (esDoble(tile) && last && esDoble(last.tile)) return false;

  return true;
}

function listarJugadasValidas(state, playerId, handOverride) {
  const hand = handOverride || (state && state.hands && state.hands[playerId]) || [];
  const board = (state && state.board) || [];
  const result = [];

  if (board.length === 0) {
    if (playerId !== state.starter) return result;
    for (let i = 0; i < hand.length; i += 1) {
      const tile = hand[i];
      if (isJugadaValida(tile, 'CENTER', state, playerId)) {
        result.push({ tile, extreme: 'CENTER' });
      }
    }
    return result;
  }

  for (let i = 0; i < hand.length; i += 1) {
    const tile = hand[i];
    if (isJugadaValida(tile, 'LEFT', state, playerId)) {
      result.push({ tile, extreme: 'LEFT' });
    }
    if (isJugadaValida(tile, 'RIGHT', state, playerId)) {
      result.push({ tile, extreme: 'RIGHT' });
    }
  }
  return result;
}

function tieneJugadasValidas(state, playerId) {
  return listarJugadasValidas(state, playerId).length > 0;
}

/**
 * Regla de equilibrio en puntas iguales:
 * si ambas puntas tienen el mismo valor y la ficha es legal en ambos extremos,
 * se elige el extremo con menos fichas colocadas desde el centro.
 */
function elegirExtremoEquilibrado(tile, extreme, state, playerId) {
  const board = (state && state.board) || [];
  const extremes = (state && state.extremes) || {};
  if (board.length === 0 || extremes.leftValue !== extremes.rightValue) {
    return extreme;
  }

  const canLeft = isJugadaValida(tile, 'LEFT', state, playerId);
  const canRight = isJugadaValida(tile, 'RIGHT', state, playerId);
  if (!canLeft || !canRight) return extreme;

  let countLeft = 0;
  let countRight = 0;
  for (let i = 0; i < board.length; i += 1) {
    if (board[i].extreme === 'LEFT') countLeft += 1;
    else if (board[i].extreme === 'RIGHT') countRight += 1;
  }

  if (countLeft < countRight) return 'LEFT';
  if (countRight < countLeft) return 'RIGHT';
  return extreme;
}

// ---- Inventario lineal de pintas (dobles suman 1 sola vez) ----------------

function calcularInventarioPintas(board) {
  const pintasGlobal = [0, 0, 0, 0, 0, 0, 0];
  const lista = Array.isArray(board) ? board : [];

  for (let i = 0; i < lista.length; i += 1) {
    const tile = lista[i] && lista[i].tile ? lista[i].tile : lista[i];
    if (!tile) continue;
    if (tile.left === tile.right) {
      if (tile.left >= 0 && tile.left <= 6) pintasGlobal[tile.left] += 1;
    } else {
      if (tile.left >= 0 && tile.left <= 6) pintasGlobal[tile.left] += 1;
      if (tile.right >= 0 && tile.right <= 6) pintasGlobal[tile.right] += 1;
    }
  }

  const faltantes = [0, 0, 0, 0, 0, 0, 0];
  const pintasMuertas = [];
  for (let p = 0; p <= 6; p += 1) {
    const rest = Math.max(0, TOTAL_FICHAS_POR_PINTA - pintasGlobal[p]);
    faltantes[p] = rest;
    if (rest === 0) pintasMuertas.push(p);
  }

  return { pintasGlobal, faltantes, pintasMuertas };
}

// ---- Cierres de ronda -----------------------------------------------------

function encontrarPintaAutoTranca(state) {
  const board = (state && state.board) || [];
  const extremes = (state && state.extremes) || {};
  if (board.length === 0) return null;
  if (extremes.leftValue === null || extremes.leftValue === undefined) return null;
  if (extremes.leftValue !== extremes.rightValue) return null;

  const pinta = extremes.leftValue;
  let countInBoard = 0;
  for (let i = 0; i < board.length; i += 1) {
    const t = board[i] && board[i].tile;
    if (t && (t.left === pinta || t.right === pinta)) {
      countInBoard += 1;
    }
  }
  return countInBoard >= TOTAL_FICHAS_POR_PINTA ? pinta : null;
}

function evaluarCierre(state) {
  if (!state) return { over: false };
  const hands = state.hands || {};
  const ids = Object.keys(hands);
  for (let i = 0; i < ids.length; i += 1) {
    const pid = ids[i];
    if (Array.isArray(hands[pid]) && hands[pid].length === 0) {
      return { over: true, reason: 'empty_hand', winnerPlayerId: pid, endedBy: 'empty_hand' };
    }
  }

  const autoPinta = encontrarPintaAutoTranca(state);
  if (autoPinta !== null) {
    return {
      over: true,
      reason: 'auto_deadlock',
      winnerPlayerId: null,
      endedBy: 'auto_deadlock',
      pinta: autoPinta,
    };
  }

  if ((state.consecutivePasses || 0) >= 4) {
    return { over: true, reason: 'deadlock', winnerPlayerId: null, endedBy: 'deadlock' };
  }

  return { over: false };
}

module.exports = {
  WIN_SCORE,
  TOTAL_FICHAS_POR_PINTA,
  TOTAL_PIPS_MAZO,
  MAX_REBARAJADOS_DOBLES,
  TURN_ORDER,
  TEAMS,
  esDoble,
  tieneCara,
  tileKey,
  sumarPips,
  generarMazo,
  mezclarMazo,
  turnOrderDe,
  teamsDe,
  nextTurn,
  contarDobles,
  alguienTieneCuatroDobles,
  repartirManos,
  isJugadaValida,
  listarJugadasValidas,
  tieneJugadasValidas,
  elegirExtremoEquilibrado,
  calcularInventarioPintas,
  encontrarPintaAutoTranca,
  evaluarCierre,
};
