'use strict';

/**
 * SesionGuest — Orquestador de partida aislado para Invitados VIP (GUEST)
 * en Dominó WLOPERA v2: 1 humano vs. 3 Bots Avanzados (N4).
 *
 * Invariantes:
 * - Usa exclusivamente backend/core/reglasDomino.js y backend/bot-engine/*.
 * - Enmascaramiento estricto de manos y dealtHands ajenas mientras gameOver === false.
 * - Sin Modal Analizador IA, sin verFichasBots, sin persistencia JSON en disco.
 * - Temporizador de gracia de 5 minutos ante desconexión:
 *   - Reconexión <= 5 min: reanuda la partida viva en RAM sin consumir otro uso.
 *   - Desconexión > 5 min: destruye sesión, libera MemoriaPublica y marca ABANDONED_TIMEOUT en SQLite.
 *   - Abandono explícito: destruye sesión, libera MemoriaPublica y marca ABANDONED en SQLite.
 */

const {
  isJugadaValida,
  listarJugadasValidas,
  tieneJugadasValidas,
  nextTurn,
  contarDobles,
} = require('../core/reglasDomino');

const {
  MAZO_COMPLETO,
  sumarPips,
  claveFicha,
  crearMemoriaPublica,
  registrarInicioMano,
  registrarJugada,
  registrarPaso,
} = require('./memoriaPublica');

const {
  crearBotDecisionService,
  cargarConfigDefecto,
} = require('./botDecisionService');
const {
  CANALES_BOTS,
  VELOCIDAD_BOTS_DEFECTO,
  USAR_SENAL_RAPIDA_DEFECTO,
  normalizarVelocidadBots,
  obtenerPerfilVelocidadBots,
  validarNivelParaCanal,
  formatearNombreOficialNivel,
} = require('./catalogoNivelesBot');
const {
  resolverUsoSenalRapida,
  esBotElegibleSenalRapida,
  evaluarSenalRapida,
  calcularRitmoBotMs,
  construirEventoSenalRapidaPublico,
} = require('./protocoloSenalRapida');

const { obtenerDB } = require('../db/sqlite');
const {
  sanitizarApodo,
  validarInvitacion,
  consumirUsoAtomico,
  actualizarProgresoIntento,
  registrarFinIntento,
} = require('../services/inviteService');
const {
  solicitarPlazaGemini,
  liberarPlazaGemini,
  tienePlazaGemini,
  reportarErrorCuota429,
  esErrorCuota429,
} = require('../services/geminiGuard');

const WIN_SCORE = 100;
const NIVEL_BOTS_GUEST = 5;
const DEFAULT_GRACE_MS = 5 * 60 * 1000; // 5 minutos

const HUMAN_GUEST_ID = 'HUMANO_GUEST';
const BOT_ESTE_ID = 'BOT_GUEST_ESTE';
const BOT_COMP_ID = 'BOT_GUEST_COMPANERO';
const BOT_OESTE_ID = 'BOT_GUEST_OESTE';

const TURN_ORDER_GUEST = Object.freeze([
  HUMAN_GUEST_ID,
  BOT_ESTE_ID,
  BOT_COMP_ID,
  BOT_OESTE_ID,
]);

// Sesiones activas en RAM indexadas por inviteToken (1 sesión activa por enlace)
const sesionesGuest = new Map();
const timersGraciaGuest = new Map();

function mezclarMazo() {
  const mazo = MAZO_COMPLETO.map((f) => ({ left: f.left, right: f.right }));
  for (let i = mazo.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = mazo[i];
    mazo[i] = mazo[j];
    mazo[j] = tmp;
  }
  return mazo;
}

function alguienConCuatroDobles(hands) {
  return Object.values(hands).some((h) => contarDobles(h) >= 4);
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
  let total = 0;
  for (let i = 0; i < mano.length; i += 1) {
    total += sumarPips(mano[i]);
  }
  return total;
}

function calcularRitmoTurnoMs(config, sinTiemposAnimacion = false, opciones = null) {
  const nivelOpcion = opciones ? Number(opciones.nivel) : 1;
  return calcularRitmoBotMs({
    nivelBot: Number.isFinite(nivelOpcion) ? nivelOpcion : 1,
    senalRapida: Boolean(opciones && opciones.senalRapida),
    usarSenalRapida: Boolean(opciones && opciones.usarSenalRapida === true),
    velocidadBots: (opciones && opciones.velocidadBots) || VELOCIDAD_BOTS_DEFECTO,
    config,
    sinTiemposAnimacion,
  }).objetivoMs;
}

function construirResumenPublicoInvitacion(invite) {
  if (!invite) return null;
  return {
    label: invite.label,
    maxUses: invite.maxUses,
    usedCount: invite.usedCount,
    remainingUses: invite.remainingUses,
    status: invite.status,
    expiresAt: invite.expiresAt,
    remainingMs: invite.remainingMs,
  };
}

function cancelarTimerGracia(inviteToken) {
  const timer = timersGraciaGuest.get(inviteToken);
  if (timer) {
    clearTimeout(timer);
    timersGraciaGuest.delete(inviteToken);
  }
}

function obtenerSesionGuestActiva(inviteTokenRaw) {
  const token = String(inviteTokenRaw || '').trim().toLowerCase();
  if (!token) return null;
  const sesion = sesionesGuest.get(token);
  if (!sesion || sesion.estaDetenida() || sesion.esPartidaFinalizada()) {
    return null;
  }
  return sesion;
}

/**
 * Crea una sesión aislada 1 humano vs 3 Bots Avanzados (nivel uniforme N1–N6, default N5)
 * para un Invitado VIP. Rechaza explícitamente N7.
 */
function crearSesionGuest({
  inviteToken,
  inviteId,
  attemptId,
  attemptNumber = 1,
  nickname = 'Invitado',
  nivelBots = NIVEL_BOTS_GUEST,
  velocidadBots = VELOCIDAD_BOTS_DEFECTO,
  usarSenalRapida = USAR_SENAL_RAPIDA_DEFECTO,
  emitir = null,
  decisionService = null,
  sinTiemposAnimacion = false,
  usarGemini = true,
  dbOpcional = null,
  ioOpcional = null,
  onIntentoCerrado = null,
}) {
  const validacionNivel = validarNivelParaCanal(nivelBots, CANALES_BOTS.GUEST, NIVEL_BOTS_GUEST);
  if (!validacionNivel.ok) {
    const err = new Error(validacionNivel.error);
    err.code = validacionNivel.code;
    throw err;
  }
  const config = cargarConfigDefecto();
  const service = decisionService || crearBotDecisionService({ config });
  const nombreJugador = sanitizarApodo(nickname) || 'Invitado';
  const nivelMesa = validacionNivel.nivel;
  const velocidadMesa = normalizarVelocidadBots(
    velocidadBots,
    config.velocidadBotsPorDefecto || VELOCIDAD_BOTS_DEFECTO
  );
  const usarSenalRapidaMesa = resolverUsoSenalRapida(nivelMesa, usarSenalRapida === true);
  const usaGeminiEfectivo = Boolean(usarGemini && nivelMesa >= 3);
  const tableId = `guest:${inviteToken}:${attemptId}`;

  let emitirFn = typeof emitir === 'function' ? emitir : null;
  let memoria = crearMemoriaPublica({
    partidaId: `guest_${inviteId}_${attemptId}`,
    metaPuntos: WIN_SCORE,
    nivelBotsMesa: nivelMesa,
    usarSenalRapida: usarSenalRapidaMesa,
  });

  let state = null;
  let stopped = false;
  let intentoCerrado = false;
  let botPensando = false;
  let llamadasGeminiUsadas = 0;
  let turnoToken = 0;
  let senalRapidaSeq = 0;
  let matchHistory = [];
  let geminiStatus = null;
  let plazaGeminiSolicitada = false;

  let inicioRondaTimer = null;
  let botTimer = null;
  let advanceTimer = null;
  let guardiaTimer = null;

  function liberarPlazaSiActiva() {
    if (!plazaGeminiSolicitada) return;
    plazaGeminiSolicitada = false;
    liberarPlazaGemini(tableId, { dbOpcional });
  }

  function actualizarYEmitirEstadoGemini(nuevoEstado) {
    geminiStatus = nuevoEstado;
    emitirEvento('gemini_guard_status', geminiStatus);
  }

  function limpiarTimersBot() {
    if (botTimer) { clearTimeout(botTimer); botTimer = null; }
    if (advanceTimer) { clearTimeout(advanceTimer); advanceTimer = null; }
    if (guardiaTimer) { clearTimeout(guardiaTimer); guardiaTimer = null; }
  }

  function limpiarTimers() {
    if (inicioRondaTimer) { clearTimeout(inicioRondaTimer); inicioRondaTimer = null; }
    limpiarTimersBot();
  }

  function emitirEvento(evento, payload) {
    if (stopped || typeof emitirFn !== 'function') return;
    emitirFn(evento, payload);
  }

  function construirJugadores() {
    return [
      { id: HUMAN_GUEST_ID, name: nombreJugador, type: 'human', silla: 0, nivel: null },
      { id: BOT_ESTE_ID, name: 'Huracán del Caribe', type: 'bot', silla: 1, nivel: nivelMesa },
      { id: BOT_COMP_ID, name: 'Tigre de Carayaca', type: 'bot', silla: 2, nivel: nivelMesa },
      { id: BOT_OESTE_ID, name: 'Halcón Milenario', type: 'bot', silla: 3, nivel: nivelMesa },
    ];
  }

  function construirEquipos() {
    return {
      team1: { id: 'team1', name: 'Nosotros', players: [HUMAN_GUEST_ID, BOT_COMP_ID] },
      team2: { id: 'team2', name: 'Ellos', players: [BOT_ESTE_ID, BOT_OESTE_ID] },
    };
  }

  function obtenerNombre(pid) {
    if (!state) return pid;
    const p = state.players.find((x) => x.id === pid);
    return p ? p.name : pid;
  }

  function obtenerEquipo(pid) {
    return (pid === HUMAN_GUEST_ID || pid === BOT_COMP_ID) ? 'team1' : 'team2';
  }

  function repartirManos() {
    const repartir = () => {
      const mazo = mezclarMazo();
      const hands = {};
      for (let i = 0; i < TURN_ORDER_GUEST.length; i += 1) {
        hands[TURN_ORDER_GUEST[i]] = mazo.slice(i * 7, i * 7 + 7);
      }
      return hands;
    };

    let hands = repartir();
    if (alguienConCuatroDobles(hands)) {
      hands = repartir();
    }
    return hands;
  }

  function actualizarProgresoIntentoEnDB() {
    if (intentoCerrado || !attemptId) return;

    const scoreHuman = state && state.teamScores ? Number(state.teamScores.team1 || 0) : 0;
    const scoreBots = state && state.teamScores ? Number(state.teamScores.team2 || 0) : 0;

    try {
      actualizarProgresoIntento({
        attemptId,
        scoreHuman,
        scoreBots,
        usedGemini: llamadasGeminiUsadas > 0,
      }, dbOpcional || undefined);
    } catch (err) {
      console.error('[Guest] Error actualizando progreso parcial del intento en SQLite:', err.message);
    }
  }

  function cerrarIntentoEnDB(statusFinal, winner = null) {
    if (intentoCerrado || !attemptId) return;
    intentoCerrado = true;

    const scoreHuman = state && state.teamScores ? Number(state.teamScores.team1 || 0) : 0;
    const scoreBots = state && state.teamScores ? Number(state.teamScores.team2 || 0) : 0;

    try {
      registrarFinIntento({
        attemptId,
        status: statusFinal,
        scoreHuman,
        scoreBots,
        winner,
        usedGemini: llamadasGeminiUsadas > 0,
      }, dbOpcional || undefined);
    } catch (err) {
      console.error('[Guest] Error registrando cierre de intento en SQLite:', err.message);
    }

    if (typeof onIntentoCerrado === 'function') {
      try {
        onIntentoCerrado({ attemptId, status: statusFinal, scoreHuman, scoreBots, winner });
      } catch {
        // noop
      }
    }
  }

  function obtenerEstadoParaCliente() {
    if (!state) return null;

    const revelarTodo = Boolean(state.gameOver);
    const handsVisibles = {};
    const dealtVisibles = {};

    for (let i = 0; i < TURN_ORDER_GUEST.length; i += 1) {
      const pid = TURN_ORDER_GUEST[i];
      const esPropio = pid === HUMAN_GUEST_ID;
      const manoViva = state.hands[pid] || [];
      const manoInicial = state.dealtHands[pid] || [];

      if (revelarTodo || esPropio) {
        handsVisibles[pid] = manoViva.map((t) => ({ left: t.left, right: t.right }));
        dealtVisibles[pid] = manoInicial.map((t) => ({ left: t.left, right: t.right }));
      } else {
        handsVisibles[pid] = manoViva.map(() => ({ left: null, right: null, masked: true }));
        dealtVisibles[pid] = manoInicial.map((orig) => {
          const sigueEnMano = manoViva.some(
            (viva) => viva.left === orig.left && viva.right === orig.right,
          );
          return sigueEnMano
            ? { left: null, right: null, masked: true }
            : { left: null, right: null, masked: false, used: true };
        });
      }
    }

    const estadoInv = validarInvitacion(inviteToken, dbOpcional || undefined);

    return {
      ...state,
      hands: handsVisibles,
      dealtHands: dealtVisibles,
      guestMeta: {
        attemptId,
        attemptNumber,
        nickname: nombreJugador,
        humanPlayerId: HUMAN_GUEST_ID,
        nivelBots: nivelMesa,
        nivelBotsEtiqueta: formatearNombreOficialNivel(nivelMesa),
        velocidadBots: velocidadMesa,
        velocidadBotsEtiqueta: obtenerPerfilVelocidadBots(velocidadMesa).etiqueta,
        usarSenalRapida: usarSenalRapidaMesa,
        botPensando,
        matchFinished: Boolean(state.matchWinnerTeamId),
        invite: construirResumenPublicoInvitacion(estadoInv.invite),
        geminiGuard: geminiStatus,
      },
    };
  }

  function emitirEstado() {
    if (stopped || !state) return;
    emitirEvento('guest_gameState', obtenerEstadoParaCliente());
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

  function iniciarNuevaRonda({
    requireDoubleSix = true,
    starterOverride = null,
    prevTeamScores = null,
    roundNumber = 1,
  } = {}) {
    limpiarTimers();
    turnoToken += 1;
    botPensando = false;
    llamadasGeminiUsadas = 0;

    const hands = repartirManos();
    const dealtHands = {};
    for (let i = 0; i < TURN_ORDER_GUEST.length; i += 1) {
      const pid = TURN_ORDER_GUEST[i];
      dealtHands[pid] = hands[pid].map((t) => ({ left: t.left, right: t.right }));
    }

    const starter = starterOverride && TURN_ORDER_GUEST.includes(starterOverride)
      ? starterOverride
      : buscarDuenoSeisSeis(hands, TURN_ORDER_GUEST);

    const players = construirJugadores();
    const teams = construirEquipos();
    const teamScores = prevTeamScores ? { ...prevTeamScores } : { team1: 0, team2: 0 };

    const barajandoMs = sinTiemposAnimacion ? 0 : 4500;
    const repartoMs = sinTiemposAnimacion ? 0 : 900;
    const esperaMs = sinTiemposAnimacion ? 0 : 300;

    state = {
      roomConfig: { debugMode: false },
      players,
      turnOrder: [...TURN_ORDER_GUEST],
      teams,
      hands,
      dealtHands,
      starter,
      currentTurn: starter,
      requireDoubleSix,
      scores: {
        [HUMAN_GUEST_ID]: 0,
        [BOT_ESTE_ID]: 0,
        [BOT_COMP_ID]: 0,
        [BOT_OESTE_ID]: 0,
      },
      teamScores,
      roundNumber,
      board: [],
      extremes: { leftValue: null, rightValue: null },
      hasValidMoves: true,
      consecutivePasses: 0,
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
      lastPassedId: null,
      turnLocked: !sinTiemposAnimacion,
      ultimaJugada: null,
      senalRapidaEvento: null,
    };

    registrarInicioMano(memoria, {
      manoNumero: roundNumber,
      salidorId: starter,
      requireDoubleSix,
      nivelBotsMesa: nivelMesa,
      usarSenalRapida: usarSenalRapidaMesa,
      marcador: { A: teamScores.team1, B: teamScores.team2 },
      jugadores: players.map((p) => ({
        id: p.id,
        nombre: p.name,
        equipo: obtenerEquipo(p.id) === 'team1' ? 'A' : 'B',
        asiento: p.silla,
        esBot: p.type === 'bot',
        nivelBot: p.type === 'bot' ? nivelMesa : null,
        fichasEnMano: hands[p.id].length,
      })),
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

  function finalizarRonda(reason, ganadorDominoId = null) {
    limpiarTimers();
    turnoToken += 1;
    botPensando = false;
    llamadasGeminiUsadas = 0;

    const pipsTeam1 = sumarMano(state.hands[HUMAN_GUEST_ID]) + sumarMano(state.hands[BOT_COMP_ID]);
    const pipsTeam2 = sumarMano(state.hands[BOT_ESTE_ID]) + sumarMano(state.hands[BOT_OESTE_ID]);

    let winnerTeamId = null;
    let pointsAwarded = 0;

    if (reason === 'empty_hand' && ganadorDominoId) {
      winnerTeamId = obtenerEquipo(ganadorDominoId);
      pointsAwarded = winnerTeamId === 'team1' ? pipsTeam2 : pipsTeam1;
    } else if (pipsTeam1 < pipsTeam2) {
      winnerTeamId = 'team1';
      pointsAwarded = pipsTeam2;
    } else if (pipsTeam2 < pipsTeam1) {
      winnerTeamId = 'team2';
      pointsAwarded = pipsTeam1;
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

    matchHistory.push({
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
      totalPlays: state.board.length,
    });
    state.matchHistory = [...matchHistory];

    if (matchWinnerTeamId) {
      cerrarIntentoEnDB('COMPLETED', matchWinnerTeamId === 'team1' ? 'HUMAN' : 'BOTS');
      liberarPlazaSiActiva();
    } else {
      actualizarProgresoIntentoEnDB();
    }

    emitirEstado();

    const estadoInv = validarInvitacion(inviteToken, dbOpcional || undefined);
    emitirEvento('guest_gameOver', {
      reason,
      winnerTeamId,
      pointsAwarded,
      pipsTeam1,
      pipsTeam2,
      teamScores: { ...state.teamScores },
      matchWinnerTeamId,
      roundNumber: state.roundNumber,
      invite: construirResumenPublicoInvitacion(estadoInv.invite),
    });
  }

  function ejecutarJugada(playerId, tile, extreme, decisionMeta = null, senalRapidaFlag = false) {
    if (!state || state.gameOver) return { ok: false, error: 'La ronda ya finalizó' };
    if (state.barajando) return { ok: false, error: 'Espera a que termine el reparto' };
    if (state.currentTurn !== playerId) return { ok: false, error: 'No es tu turno' };

    const mano = state.hands[playerId] || [];
    const claveBuscada = claveFicha(tile);
    const idxMano = mano.findIndex((t) => claveFicha(t) === claveBuscada);
    if (idxMano === -1) return { ok: false, error: 'No tienes esa ficha en tu mano' };

    const fichaReal = mano[idxMano];
    const extremeNorm = state.board.length === 0 ? 'CENTER' : extreme;

    if (!isJugadaValida(fichaReal, extremeNorm, state, playerId)) {
      return { ok: false, error: 'Jugada ilegal según reglas de mesa' };
    }

    const esHumanoActor = playerId === HUMAN_GUEST_ID;
    const esSalidaAntes = state.board.length === 0;
    const pintaGolpeadaAntes = !esSalidaAntes
      ? (extremeNorm === 'LEFT' ? state.extremes.leftValue : extremeNorm === 'RIGHT' ? state.extremes.rightValue : null)
      : null;
    const manoAntesCopia = esHumanoActor && usarSenalRapidaMesa
      ? mano.map((t) => ({ left: t.left, right: t.right }))
      : null;

    const nuevosExtremos = calcularExtremosTrasColocar(fichaReal, extremeNorm);
    mano.splice(idxMano, 1);

    state.board.push({
      tile: { left: fichaReal.left, right: fichaReal.right },
      extreme: extremeNorm,
      playedBy: playerId,
    });
    state.extremes = nuevosExtremos;
    state.consecutivePasses = 0;
    state.lastPassedId = null;
    state.ultimaJugada = {
      playerId,
      playerName: obtenerNombre(playerId),
      tile: { left: fichaReal.left, right: fichaReal.right },
      extreme: extremeNorm,
    };

    const proximo = nextTurn(playerId, state);
    const nivelActor = esHumanoActor ? null : nivelMesa;
    let emitioSenalRapida = false;
    if (esHumanoActor) {
      if (manoAntesCopia) {
        const umbralSalidaLibre =
          config && config.nivel5 && typeof config.nivel5.umbralSalidaLibreFuerte === 'number'
            ? config.nivel5.umbralSalidaLibreFuerte
            : 3;
        emitioSenalRapida = Boolean(evaluarSenalRapida({
          nivelMesa,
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

    registrarJugada(memoria, {
      jugadorId: playerId,
      ficha: fichaReal,
      extremo: extremeNorm,
      extremosResultantes: nuevosExtremos,
      proximoTurno: proximo,
      esHumano: esHumanoActor,
      nivelBot: nivelActor,
      usarSenalRapida: usarSenalRapidaMesa,
      senalRapida: emitioSenalRapida,
      tiempoMs: decisionMeta ? decisionMeta.tiempoMs : null,
    });

    if (emitioSenalRapida) {
      senalRapidaSeq += 1;
      state.senalRapidaEvento = construirEventoSenalRapidaPublico({
        seq: senalRapidaSeq,
        playerId,
        turno: memoria.meta.turnoActual,
        ronda: state.roundNumber,
        config,
      });
    } else {
      state.senalRapidaEvento = null;
    }

    if (decisionMeta && decisionMeta.usoGemini) {
      llamadasGeminiUsadas += 1;
      if (llamadasGeminiUsadas === 1) {
        actualizarProgresoIntentoEnDB();
      }
    }

    if (mano.length === 0) {
      finalizarRonda('empty_hand', playerId);
      return { ok: true };
    }

    if (
      nuevosExtremos.leftValue === nuevosExtremos.rightValue &&
      memoria.pintasEnMesa[nuevosExtremos.leftValue] >= 7
    ) {
      finalizarRonda('auto_deadlock', null);
      return { ok: true };
    }

    state.currentTurn = proximo;
    state.hasValidMoves = tieneJugadasValidas(state, state.currentTurn);
    emitirEstado();
    programarSiguienteAccionSiEsBot();
    return { ok: true };
  }

  function ejecutarPaso(playerId) {
    if (!state || state.gameOver) return { ok: false, error: 'La ronda ya finalizó' };
    if (state.barajando) return { ok: false, error: 'Espera a que termine el reparto' };
    if (state.currentTurn !== playerId) return { ok: false, error: 'No es tu turno' };
    if (state.board.length === 0) return { ok: false, error: 'No se puede pasar en la salida' };
    if (tieneJugadasValidas(state, playerId)) {
      return { ok: false, error: 'Tienes fichas válidas para jugar' };
    }

    state.consecutivePasses += 1;
    state.lastPassedId = playerId;
    state.senalRapidaEvento = null;
    const proximo = nextTurn(playerId, state);

    registrarPaso(memoria, {
      jugadorId: playerId,
      proximoTurno: proximo,
    });

    if (state.consecutivePasses >= 4) {
      finalizarRonda('deadlock', null);
      return { ok: true };
    }

    state.currentTurn = proximo;
    state.hasValidMoves = tieneJugadasValidas(state, state.currentTurn);
    emitirEstado();
    programarSiguienteAccionSiEsBot();
    return { ok: true };
  }

  function programarSiguienteAccionSiEsBot() {
    limpiarTimersBot();
    if (stopped || !state || state.gameOver || state.barajando) return;
    const actorId = state.currentTurn;
    if (actorId === HUMAN_GUEST_ID) return;

    const tokenLocal = ++turnoToken;
    const jugadasLegales = listarJugadasValidas(state, actorId);

    if (jugadasLegales.length === 0) {
      const demoraPasoCfg = config && config.tiemposUi && typeof config.tiemposUi.demoraPasoMs === 'number'
        ? config.tiemposUi.demoraPasoMs
        : 3500;
      const esperaPaso = sinTiemposAnimacion ? 0 : demoraPasoCfg;
      botTimer = setTimeout(() => {
        botTimer = null;
        if (stopped || tokenLocal !== turnoToken || !state || state.gameOver) return;
        ejecutarPaso(actorId);
      }, esperaPaso);
      return;
    }

    const inicioTurnoMs = Date.now();
    botPensando = true;
    emitirEstado();

    const limiteGuardiaMs = 15000;
    guardiaTimer = setTimeout(() => {
      guardiaTimer = null;
      if (stopped || tokenLocal !== turnoToken || !state || state.gameOver) return;
      botPensando = false;
      const legales = listarJugadasValidas(state, actorId);
      if (legales.length > 0) {
        ejecutarJugada(actorId, legales[0].tile, legales[0].extreme, { origen: 'fallback_guardia' }, false);
      } else {
        ejecutarPaso(actorId);
      }
    }, limiteGuardiaMs);

    const permitirGeminiTurno = Boolean(
      usaGeminiEfectivo && geminiStatus && geminiStatus.granted && tienePlazaGemini(tableId),
    );
    const maxLlamadasMano = (nivelMesa === 5 || nivelMesa === 6)
      ? (Number(config.nivel5 && config.nivel5.maxLlamadasGeminiMano) || Number(config.nivel4 && config.nivel4.maxLlamadasGeminiMano) || 21)
      : nivelMesa === 4
        ? (Number(config.nivel4 && config.nivel4.maxLlamadasGeminiMano) || 21)
        : nivelMesa === 3
          ? (Number(config.gemini && config.gemini.maxLlamadasPorMano) || 4)
          : 0;

    Promise.resolve()
      .then(() => service.getMove(
        memoria,
        actorId,
        state.hands[actorId] || [],
        {
          nivel: nivelMesa,
          usarSenalRapida: usarSenalRapidaMesa,
          requireDoubleSix: state.requireDoubleSix,
          llamadasGeminiUsadas,
          maxLlamadasPorMano: maxLlamadasMano,
          permitirGemini: permitirGeminiTurno,
        },
      ))
      .then((decision) => {
        if (guardiaTimer) { clearTimeout(guardiaTimer); guardiaTimer = null; }
        if (stopped || tokenLocal !== turnoToken || !state || state.gameOver) return;

        const decisionMeta = (decision && decision.decisionMeta) || decision || null;
        if (
          permitirGeminiTurno &&
          decisionMeta &&
          (
            decisionMeta.geminiCuotaAgotada ||
            esErrorCuota429(decisionMeta) ||
            esErrorCuota429(decisionMeta.geminiError)
          )
        ) {
          reportarErrorCuota429({
            tableId,
            detalle: decisionMeta.geminiError || decisionMeta.error || 'HTTP 429 RESOURCE_EXHAUSTED',
            dbOpcional,
            io: ioOpcional,
          });
        }

        const fichaElegidaCheck = decision ? (decision.tile || decision.ficha || null) : null;
        const esPasoCheck = !decision || Boolean(decision.pasar) || decision.accion === 'PASO' || !fichaElegidaCheck;
        const esSenalRapidaBot = Boolean(
          esBotElegibleSenalRapida(nivelMesa, false, usarSenalRapidaMesa) &&
          !esPasoCheck &&
          decision &&
          decision.senalRapida === true
        );
        const objetivoMs = calcularRitmoTurnoMs(config, sinTiemposAnimacion, {
          nivel: nivelMesa,
          senalRapida: esSenalRapidaBot,
          usarSenalRapida: usarSenalRapidaMesa,
          velocidadBots: velocidadMesa,
        });
        const transcurridoMs = Date.now() - inicioTurnoMs;
        const esperaRestante = sinTiemposAnimacion
          ? 0
          : Math.max(0, Math.round(objetivoMs - transcurridoMs));

        advanceTimer = setTimeout(() => {
          advanceTimer = null;
          if (stopped || tokenLocal !== turnoToken || !state || state.gameOver) return;
          botPensando = false;

          const fichaElegida = decision ? (decision.tile || decision.ficha || null) : null;
          const extremoElegido = decision ? (decision.extreme || decision.extremo || null) : null;
          const esPaso = !decision || Boolean(decision.pasar) || decision.accion === 'PASO' || !fichaElegida;

          if (esPaso) {
            const legales = listarJugadasValidas(state, actorId);
            if (legales.length > 0) {
              ejecutarJugada(actorId, legales[0].tile, legales[0].extreme, { origen: 'fallback_legal' }, false);
            } else {
              ejecutarPaso(actorId);
            }
            return;
          }

          const res = ejecutarJugada(actorId, fichaElegida, extremoElegido, decisionMeta, esSenalRapidaBot);
          if (!res.ok) {
            const legales = listarJugadasValidas(state, actorId);
            if (legales.length > 0) {
              ejecutarJugada(actorId, legales[0].tile, legales[0].extreme, { origen: 'fallback_legal' }, false);
            } else {
              ejecutarPaso(actorId);
            }
          }
        }, esperaRestante);
      })
      .catch((err) => {
        if (guardiaTimer) { clearTimeout(guardiaTimer); guardiaTimer = null; }
        if (permitirGeminiTurno && esErrorCuota429(err)) {
          reportarErrorCuota429({
            tableId,
            detalle: (err && err.message) || 'HTTP 429 RESOURCE_EXHAUSTED',
            dbOpcional,
            io: ioOpcional,
          });
        }
        if (stopped || tokenLocal !== turnoToken || !state || state.gameOver) return;
        botPensando = false;
        const legales = listarJugadasValidas(state, actorId);
        if (legales.length > 0) {
          ejecutarJugada(actorId, legales[0].tile, legales[0].extreme, { origen: 'fallback_error' }, false);
        } else {
          ejecutarPaso(actorId);
        }
      });
  }

  function iniciarPartida() {
    matchHistory = [];
    if (usaGeminiEfectivo) {
      geminiStatus = solicitarPlazaGemini(tableId, {
        notify: (nuevoEstado) => {
          if (stopped || (state && state.matchWinnerTeamId)) return;
          actualizarYEmitirEstadoGemini(nuevoEstado);
        },
        dbOpcional,
      });
      plazaGeminiSolicitada = true;
    } else {
      geminiStatus = null;
    }

    iniciarNuevaRonda({
      requireDoubleSix: true,
      starterOverride: null,
      prevTeamScores: { team1: 0, team2: 0 },
      roundNumber: 1,
    });

    if (geminiStatus) {
      emitirEvento('gemini_guard_status', geminiStatus);
    }
  }

  function siguienteRonda() {
    if (!state || !state.gameOver || state.matchWinnerTeamId) {
      return { ok: false, error: 'No se puede iniciar una nueva ronda en este estado' };
    }
    const proximoSalidor = nextTurn(state.starter, state);
    iniciarNuevaRonda({
      requireDoubleSix: false,
      starterOverride: proximoSalidor,
      prevTeamScores: { ...state.teamScores },
      roundNumber: state.roundNumber + 1,
    });
    return { ok: true };
  }

  function abandonar(motivo = 'ABANDONED') {
    const estadoCierre = motivo === 'ABANDONED_TIMEOUT' ? 'ABANDONED_TIMEOUT' : 'ABANDONED';
    cerrarIntentoEnDB(estadoCierre, null);
    liberarPlazaSiActiva();
    stop();
  }

  function stop() {
    stopped = true;
    limpiarTimers();
    liberarPlazaSiActiva();
    turnoToken += 1;
    botPensando = false;
    memoria = null;
  }

  return {
    tableId,
    inviteToken,
    inviteId,
    attemptId,
    attemptNumber,
    nickname: nombreJugador,
    nivelBots: nivelMesa,
    iniciarPartida,
    siguienteRonda,
    jugarHumano: (tile, extreme) => ejecutarJugada(HUMAN_GUEST_ID, tile, extreme, null),
    pasarHumano: () => ejecutarPaso(HUMAN_GUEST_ID),
    obtenerEstadoParaCliente,
    obtenerEstadoGemini: () => geminiStatus,
    getRawState: () => state,
    setEmitir: (fn) => { emitirFn = typeof fn === 'function' ? fn : null; },
    estaDetenida: () => stopped,
    esPartidaFinalizada: () => Boolean(state && state.matchWinnerTeamId),
    abandonar,
    stop,
  };
}

function responderCb(cb, data) {
  if (typeof cb === 'function') cb(data);
}

function obtenerIpSocket(socket) {
  const headers = (socket.handshake && socket.handshake.headers) || {};
  const cfIp = headers['cf-connecting-ip'];
  if (typeof cfIp === 'string' && cfIp.trim()) return cfIp.trim();
  const xff = headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff.trim()) return xff.split(',')[0].trim();
  return (socket.handshake && socket.handshake.address) || '';
}

/**
 * Registra handlers Socket.IO aislados (`guest_*`) para un socket autenticado como GUEST.
 */
function registrarSocketGuest(socket, io, opciones = {}) {
  const auth = socket.authV2;
  if (!auth || auth.role !== 'GUEST' || !auth.inviteToken) {
    socket.emit('guest_error', { error: 'Autenticación de invitado requerida' });
    socket.disconnect(true);
    return;
  }

  const inviteToken = String(auth.inviteToken).trim().toLowerCase();
  const inviteId = Number(auth.inviteId);
  const graceMs = typeof opciones.graceMs === 'number' && opciones.graceMs >= 0
    ? opciones.graceMs
    : DEFAULT_GRACE_MS;
  const sinTiemposAnimacion = Boolean(opciones.sinTiemposAnimacion);
  const dbOpcional = opciones.dbOpcional || null;
  const decisionService = opciones.decisionService || null;

  const sala = `guest:${inviteToken}`;
  socket.guestInviteToken = inviteToken;
  socket.join(sala);

  // Cancelar temporizador de gracia de 5 minutos si reconectó a tiempo
  cancelarTimerGracia(inviteToken);

  const emitirASala = (evento, payload) => {
    io.to(sala).emit(evento, payload);
  };

  // Si ya hay una sesión activa en RAM para este enlace, reanudar sin cobrar otro uso
  const existente = sesionesGuest.get(inviteToken);
  if (existente && !existente.estaDetenida()) {
    existente.setEmitir(emitirASala);
    const estadoActual = existente.obtenerEstadoParaCliente();
    if (estadoActual) {
      socket.emit('guest_gameState', estadoActual);
    }
    const estadoGemini = existente.obtenerEstadoGemini();
    if (estadoGemini) {
      socket.emit('gemini_guard_status', estadoGemini);
    }
  }

  socket.on('guest_obtener_estado', (_payload, cb) => {
    const sesion = sesionesGuest.get(inviteToken);
    const estadoInv = validarInvitacion(inviteToken, dbOpcional || undefined);

    if (sesion && !sesion.estaDetenida()) {
      sesion.setEmitir(emitirASala);
      return responderCb(cb, {
        ok: true,
        hasActiveSession: !sesion.esPartidaFinalizada(),
        matchFinished: sesion.esPartidaFinalizada(),
        attemptId: sesion.attemptId,
        attemptNumber: sesion.attemptNumber,
        nickname: sesion.nickname,
        nivelBots: sesion.nivelBots,
        state: sesion.obtenerEstadoParaCliente(),
        geminiGuard: sesion.obtenerEstadoGemini(),
        invite: construirResumenPublicoInvitacion(estadoInv.invite),
      });
    }

    return responderCb(cb, {
      ok: true,
      hasActiveSession: false,
      matchFinished: false,
      state: null,
      invite: construirResumenPublicoInvitacion(estadoInv.invite),
    });
  });

  socket.on('guest_iniciar_partida', (payload, cb) => {
    try {
      const data = payload || {};
      cancelarTimerGracia(inviteToken);

      // 1. Si ya existe una partida activa sin terminar, reanudar SIN doble cobro
      const viva = sesionesGuest.get(inviteToken);
      if (viva && !viva.estaDetenida() && !viva.esPartidaFinalizada()) {
        viva.setEmitir(emitirASala);
        const estadoActual = viva.obtenerEstadoParaCliente();
        socket.emit('guest_gameState', estadoActual);
        const estadoGemini = viva.obtenerEstadoGemini();
        if (estadoGemini) socket.emit('gemini_guard_status', estadoGemini);
        return responderCb(cb, {
          ok: true,
          resumed: true,
          attemptId: viva.attemptId,
          attemptNumber: viva.attemptNumber,
          nickname: viva.nickname,
          nivelBots: viva.nivelBots,
          state: estadoActual,
          geminiGuard: estadoGemini,
        });
      }

      const nivelBotsSolicitado = data.nivelBots !== undefined
        ? data.nivelBots
        : data.botLevel;
      const validacionNivel = validarNivelParaCanal(
        nivelBotsSolicitado,
        CANALES_BOTS.GUEST,
        NIVEL_BOTS_GUEST
      );
      if (!validacionNivel.ok) {
        return responderCb(cb, {
          ok: false,
          code: validacionNivel.code,
          error: validacionNivel.error,
        });
      }

      // Limpiar sesión previa ya finalizada si aún estaba en el Map
      if (viva) {
        viva.stop();
        sesionesGuest.delete(inviteToken);
      }

      // 2. Determinar si viene con un attemptId ya descontado por /api/invite/iniciar-partida
      let attemptId = null;
      let attemptNumber = 1;
      let nicknameFinal = sanitizarApodo(data.nickname || auth.nickname) || 'Invitado';

      if (data.attemptId) {
        const db = dbOpcional || obtenerDB();
        const filaIntento = db.prepare(`
          SELECT id, attempt_number, guest_nickname, status
          FROM match_attempts
          WHERE id = ? AND invite_id = ? AND status = 'IN_PROGRESS'
          LIMIT 1
        `).get(Number(data.attemptId), inviteId);

        if (filaIntento) {
          attemptId = Number(filaIntento.id);
          attemptNumber = Number(filaIntento.attempt_number);
          nicknameFinal = sanitizarApodo(filaIntento.guest_nickname) || nicknameFinal;
        }
      }

      // 3. Si no tenía attemptId previo, descontar atómicamente aquí (+1 en SQLite)
      if (!attemptId) {
        const consumo = consumirUsoAtomico({
          token: inviteToken,
          nickname: nicknameFinal,
          clientIp: obtenerIpSocket(socket),
        }, dbOpcional || undefined);

        if (!consumo.ok) {
          return responderCb(cb, {
            ok: false,
            code: consumo.code,
            error: consumo.error,
            invite: construirResumenPublicoInvitacion(consumo.invite),
          });
        }

        attemptId = consumo.attemptId;
        attemptNumber = consumo.attemptNumber;
        nicknameFinal = consumo.nickname;
      }

      const sesion = crearSesionGuest({
        inviteToken,
        inviteId,
        attemptId,
        attemptNumber,
        nickname: nicknameFinal,
        nivelBots: validacionNivel.nivel,
        velocidadBots: data.velocidadBots,
        usarSenalRapida: Boolean(data.usarSenalRapida === true),
        emitir: emitirASala,
        decisionService,
        sinTiemposAnimacion,
        dbOpcional,
        ioOpcional: io,
      });

      sesionesGuest.set(inviteToken, sesion);
      sesion.iniciarPartida();

      return responderCb(cb, {
        ok: true,
        resumed: false,
        attemptId,
        attemptNumber,
        nickname: nicknameFinal,
        nivelBots: sesion.nivelBots,
        state: sesion.obtenerEstadoParaCliente(),
        geminiGuard: sesion.obtenerEstadoGemini(),
      });
    } catch (err) {
      socket.emit('guest_error', { error: err.message });
      return responderCb(cb, { ok: false, error: err.message });
    }
  });

  socket.on('guest_jugar', (payload, cb) => {
    const sesion = sesionesGuest.get(inviteToken);
    if (!sesion || sesion.estaDetenida()) {
      return responderCb(cb, { ok: false, error: 'Sin partida activa' });
    }
    const res = sesion.jugarHumano(payload && payload.tile, payload && payload.extreme);
    if (!res.ok) socket.emit('guest_error', { error: res.error });
    return responderCb(cb, res);
  });

  socket.on('guest_pasar', (_payload, cb) => {
    const sesion = sesionesGuest.get(inviteToken);
    if (!sesion || sesion.estaDetenida()) {
      return responderCb(cb, { ok: false, error: 'Sin partida activa' });
    }
    const res = sesion.pasarHumano();
    if (!res.ok) socket.emit('guest_error', { error: res.error });
    return responderCb(cb, res);
  });

  socket.on('guest_nueva_ronda', (_payload, cb) => {
    const sesion = sesionesGuest.get(inviteToken);
    if (!sesion || sesion.estaDetenida()) {
      return responderCb(cb, { ok: false, error: 'Sin partida activa' });
    }
    const res = sesion.siguienteRonda();
    return responderCb(cb, res);
  });

  socket.on('guest_abandonar', (_payload, cb) => {
    cancelarTimerGracia(inviteToken);
    const sesion = sesionesGuest.get(inviteToken);
    if (sesion) {
      if (!sesion.esPartidaFinalizada()) {
        sesion.abandonar('ABANDONED');
      } else {
        sesion.stop();
      }
      sesionesGuest.delete(inviteToken);
    }
    const estadoInv = validarInvitacion(inviteToken, dbOpcional || undefined);
    return responderCb(cb, {
      ok: true,
      invite: construirResumenPublicoInvitacion(estadoInv.invite),
    });
  });

  socket.on('disconnect', () => {
    const room = io.sockets.adapter.rooms.get(sala);
    if (room && room.size > 0) return;

    const sesion = sesionesGuest.get(inviteToken);
    if (!sesion || sesion.estaDetenida()) {
      sesionesGuest.delete(inviteToken);
      return;
    }

    // Si la partida ya llegó a 100 puntos, liberar memoria de inmediato
    if (sesion.esPartidaFinalizada()) {
      sesion.stop();
      sesionesGuest.delete(inviteToken);
      return;
    }

    // Temporizador de gracia de 5 minutos antes de destruir sesión y marcar ABANDONED_TIMEOUT
    cancelarTimerGracia(inviteToken);
    const timer = setTimeout(() => {
      timersGraciaGuest.delete(inviteToken);
      const roomActual = io.sockets.adapter.rooms.get(sala);
      if (roomActual && roomActual.size > 0) return;

      const sesionActual = sesionesGuest.get(inviteToken);
      if (sesionActual && !sesionActual.estaDetenida()) {
        if (!sesionActual.esPartidaFinalizada()) {
          sesionActual.abandonar('ABANDONED_TIMEOUT');
        } else {
          sesionActual.stop();
        }
      }
      sesionesGuest.delete(inviteToken);
    }, graceMs);

    timersGraciaGuest.set(inviteToken, timer);
  });
}

module.exports = {
  WIN_SCORE,
  NIVEL_BOTS_GUEST,
  DEFAULT_GRACE_MS,
  HUMAN_GUEST_ID,
  sesionesGuest,
  timersGraciaGuest,
  obtenerSesionGuestActiva,
  crearSesionGuest,
  registrarSocketGuest,
};
