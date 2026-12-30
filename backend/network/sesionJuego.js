'use strict';

// ============================================================
// SESIÓN DE JUEGO (network/sesionJuego.js)
//
// Fabrica una instancia de juego COMPLETA para una sala de la
// red local: estado, rondas, turnos, Bots Avanzados N4
// (BotDecisionService + MemoriaPublica por sala/mano, sin
// consumir cupo Gemini de invitados), semáforo táctico,
// MRH, conteo y cierre. Cada sala obtiene SU PROPIA sesión con
// identidades parametrizadas (jugadores, equipos y orden de
// turno inyectados desde la sala).
//
// Los broadcasts son PERSONALIZADOS por socket humano: cada uno ve
// su propia mano boca arriba y las ajenas enmascaradas mientras
// gameOver === false.
// ============================================================

const {
  WIN_SCORE,
  esDoble: isDouble,
  mezclarMazo: shuffle,
  alguienTieneCuatroDobles: hasAnyPlayerFourDoubles,
  nextTurn,
  isJugadaValida,
  listarJugadasValidas,
  tieneJugadasValidas,
  elegirExtremoEquilibrado,
  calcularInventarioPintas,
  evaluarCierre,
} = require('../core/reglasDomino');
const {
  crearMemoriaPublica,
  registrarInicioMano,
  registrarJugada,
  registrarPaso,
} = require('../bot-engine/memoriaPublica');
const {
  crearBotDecisionService,
  crearContextoServidorNivel7,
  cargarConfigDefecto,
} = require('../bot-engine/botDecisionService');
const {
  CANALES_BOTS,
  VELOCIDAD_BOTS_DEFECTO,
  normalizarNivelUniforme,
  normalizarVelocidadBots,
  formatearEtiquetaNivel,
  formatearNombreOficialNivel,
} = require('../bot-engine/catalogoNivelesBot');
const {
  resolverUsoSenalRapida,
  esBotElegibleSenalRapida,
  evaluarSenalRapida,
  calcularRitmoBotMs,
  construirEventoSenalRapidaPublico,
} = require('../bot-engine/protocoloSenalRapida');

const PAUSA_DIDACTICA_MS = 2000;
const PAUSA_BOT_TRANSICION_MS = 2500;
const NIVEL_BOT_MULTIJUGADOR_DEFECTO = 5;

function findSixSixOwner(hands) {
  for (const id of Object.keys(hands)) {
    if (hands[id].some((t) => t.left === 6 && t.right === 6)) return id;
  }
  return null;
}

function pushU(arr, v) {
  if (v !== null && v !== undefined && !arr.includes(v)) arr.push(v);
}

// ============================================================
function crearSesionJuego({
  sala,
  io,
  onFinalizar,
  decisionService = null,
  sinTiemposAnimacion = false,
}) {
  const idSala = sala.id_sala;
  const botsConfig = cargarConfigDefecto();
  const nivelBotsNum = normalizarNivelUniforme(
    sala && (sala.nivelBots !== undefined ? sala.nivelBots : sala.botLevel),
    NIVEL_BOT_MULTIJUGADOR_DEFECTO,
    { canal: CANALES_BOTS.HUMANO }
  );
  const nivelBotsTag = formatearEtiquetaNivel(nivelBotsNum);
  const nivelBotsEtiqueta = formatearNombreOficialNivel(nivelBotsNum);
  const velocidadBotsNorm = normalizarVelocidadBots(
    sala && sala.velocidadBots,
    botsConfig.velocidadBotsPorDefecto || VELOCIDAD_BOTS_DEFECTO
  );
  const usarSenalRapidaMesa = resolverUsoSenalRapida(
    nivelBotsNum,
    Boolean(sala && sala.usarSenalRapida === true)
  );

  const turnOrder = sala.turnOrder.slice();
  const teams = sala.teams;
  const players = sala.jugadores.map((j) => ({
    id: j.id,
    name: j.nombre,
    type: j.tipo === 'HUMANO' ? 'human' : 'bot',
    silla: j.silla,
    botLevel: j.tipo === 'HUMANO' ? null : nivelBotsTag,
    nivel: j.tipo === 'HUMANO' ? null : nivelBotsNum,
  }));
  const PC_PLAYED_BOTS = players.filter((p) => p.type === 'bot').map((p) => p.id);

  // Bots Avanzados locales (nivel uniforme N1–N7, default N5) para Multijugador.
  // Nunca consumen cupo Gemini de invitados.
  const botDecisionService = decisionService || crearBotDecisionService({
    config: botsConfig,
    consultarGeminiBot: null,
    consultarGeminiNivel4: null,
    consultarGeminiNivel5: null,
    consultarGeminiNivel6: null,
  });

  const pausaDidacticaMs = sinTiemposAnimacion ? 0 : PAUSA_DIDACTICA_MS;
  const pausaBotMs = sinTiemposAnimacion ? 0 : PAUSA_BOT_TRANSICION_MS;

  let state = null;
  let memoriaPublica = null;
  let ttManoN7 = { A: new Map(), B: new Map() };
  let botTimer = null;

  function limpiarTtManoN7() {
    if (ttManoN7.A) ttManoN7.A.clear();
    if (ttManoN7.B) ttManoN7.B.clear();
    ttManoN7 = { A: new Map(), B: new Map() };
  }
  let advanceTimer = null;
  let watchdog = null;
  let inicioRondaTimer = null;
  let historial = [];
  let botEnCalculo = false;
  let turnoToken = 0;
  let senalRapidaSeq = 0;
  let detenida = false;

  const getName = (pid) => {
    const p = state && state.players && state.players.find((x) => x.id === pid);
    return p ? p.name : pid;
  };

  const getTeamOfPlayer = (pid) => {
    if (teams.team1.players.includes(pid)) return 'team1';
    if (teams.team2.players.includes(pid)) return 'team2';
    return null;
  };

  const sumPips = (hand) => hand.reduce((s, t) => s + t.left + t.right, 0);

  const teamPips = (teamId) =>
    teams[teamId].players.reduce((sum, pid) => sum + sumPips(state.hands[pid] || []), 0);

  // ---- Ciclo de vida estricto de MemoriaPublica por sala/mano -----------

  function liberarMemoriaPublica() {
    if (!memoriaPublica) return;
    if (memoriaPublica.tablero) {
      memoriaPublica.tablero.fichasJugadas = [];
      memoriaPublica.tablero.clavesJugadas = [];
      memoriaPublica.tablero.historialCompleto = [];
    }
    memoriaPublica.jugadores = {};
    memoriaPublica.ordenTurnos = [];
    memoriaPublica.equipos = { A: [], B: [] };
    memoriaPublica.pintasMuertas = [];
    memoriaPublica.__liberada = true;
    memoriaPublica = null;
  }

  function construirJugadoresMemoria() {
    return turnOrder.map((pid, idx) => {
      const esBot = PC_PLAYED_BOTS.includes(pid);
      return {
        id: pid,
        nombre: getName(pid),
        equipo: getTeamOfPlayer(pid) === 'team1' ? 'A' : 'B',
        asiento: idx,
        esBot,
        nivelBot: esBot ? nivelBotsNum : null,
        fichasEnMano: (state && state.hands && state.hands[pid]) ? state.hands[pid].length : 7,
      };
    });
  }

  function inicializarMemoriaMano() {
    liberarMemoriaPublica();
    limpiarTtManoN7();
    const jugadoresMem = construirJugadoresMemoria();
    memoriaPublica = crearMemoriaPublica({
      partidaId: idSala,
      jugadores: jugadoresMem,
      metaPuntos: WIN_SCORE,
      nivelBotsMesa: nivelBotsNum,
      usarSenalRapida: usarSenalRapidaMesa,
    });
    registrarInicioMano(memoriaPublica, {
      manoNumero: state.roundNumber,
      salidorId: state.starter,
      requireDoubleSix: state.requireDoubleSix,
      nivelBotsMesa: nivelBotsNum,
      usarSenalRapida: usarSenalRapidaMesa,
      marcador: {
        A: Number(state.teamScores && state.teamScores.team1) || 0,
        B: Number(state.teamScores && state.teamScores.team2) || 0,
      },
      jugadores: jugadoresMem,
    });
  }

  // ---- Estado -----------------------------------------------------------

  function dealHands() {
    const rawDeal = () => {
      const deck = shuffle();
      const hands = {};
      turnOrder.forEach((id, idx) => {
        hands[id] = deck.slice(idx * 7, idx * 7 + 7);
      });
      return hands;
    };

    let hands = rawDeal();
    if (hasAnyPlayerFourDoubles(hands)) {
      console.log('[🎲 barajado] Al menos un jugador obtuvo 4 o más dobles. Rebarajando una vez...');
      hands = rawDeal(); // Si en el segundo intento vuelve a salir >= 4 dobles, se reparte
    }
    return hands;
  }

  function buildGameState(requireDoubleSix = true, starterOverride = null) {
    const hands = dealHands();
    const dealtHands = {};
    for (const id of turnOrder) dealtHands[id] = hands[id].map((t) => ({ ...t }));
    const starter = (starterOverride && turnOrder.includes(starterOverride))
      ? starterOverride
      : (findSixSixOwner(hands) || turnOrder[0]);
    const s = {
      roomConfig: { debugMode: false },
      mostrarGuiaJugada: sala.mostrarGuiaJugada !== false,
      nivelBots: nivelBotsNum,
      botLevel: nivelBotsTag,
      nivelBotsEtiqueta,
      usarSenalRapida: usarSenalRapidaMesa,
      requiereAvisoRayosX: nivelBotsNum === 7,
      senalRapidaEvento: null,
      players: players.map((p) => ({ ...p })),
      turnOrder: turnOrder.slice(),
      teams,
      hands,
      dealtHands,
      starter,
      currentTurn: starter,
      requireDoubleSix,
      scores: turnOrder.reduce((acc, id) => { acc[id] = 0; return acc; }, {}),
      teamScores: { team1: (sala.marcadorGlobal && sala.marcadorGlobal.team1) || 0, team2: (sala.marcadorGlobal && sala.marcadorGlobal.team2) || 0 },
      roundNumber: 1,
      board: [],
      extremes: { leftValue: null, rightValue: null },
      hasValidMoves: true,
      consecutivePasses: 0,
      fallasDetectadas: {},
      mrh: turnOrder.reduce((acc, id) => {
        acc[id] = { pintas_castigadas: [], pintas_propuestas: [], cuadres_realizados: [], fallas_confirmadas: [] };
        return acc;
      }, {}),
      gameOver: false,
      lastRoundScores: { team1: 0, team2: 0 },
      lastRoundWinnerTeamId: null,
      matchWinnerTeamId: null,
      matchHistory: sala.historial || [],
      paused: false,
      barajando: !sinTiemposAnimacion,
      barajandoMs: sinTiemposAnimacion ? 0 : (Math.floor(Math.random() * (10000 - 7000 + 1)) + 7000),
      repartoMs: sinTiemposAnimacion ? 0 : 2400,
      esperaMs: sinTiemposAnimacion ? 0 : 1000,
      tiempoInicioRondaMs: 0,
      ia: { aperturas: {}, pasos: {} },
      lastPassedId: null,
      semaforo: null,
      turnLocked: false,
      ultimaJugada: null,
      feed: [],
      morf: {},
    };
    s.tiempoInicioRondaMs = s.barajandoMs + s.repartoMs + s.esperaMs;
    s.hasValidMoves = s.board.length === 0 ? true : tieneJugadasValidas(s, starter);
    return s;
  }

  // ---- Lógica de jugadas (idéntica al modo de estudio) ------------------

  function placeTile(tile, extreme, playerId) {
    state.hands[playerId] = state.hands[playerId].filter(
      (t) => !(t.left === tile.left && t.right === tile.right)
    );
    state.board.push({ tile, playedBy: playerId, extreme });

    if (state.board.length === 1) {
      state.extremes.leftValue = tile.left;
      state.extremes.rightValue = tile.right;
      return;
    }

    const prevValue = state.extremes[extreme === 'LEFT' ? 'leftValue' : 'rightValue'];
    if (extreme === 'LEFT') {
      if (isDouble(tile)) {
        state.extremes.leftValue = prevValue;
      } else {
        state.extremes.leftValue = tile.left === prevValue ? tile.right : tile.left;
      }
    } else if (extreme === 'RIGHT') {
      if (isDouble(tile)) {
        state.extremes.rightValue = prevValue;
      } else {
        state.extremes.rightValue = tile.left === prevValue ? tile.right : tile.left;
      }
    }
  }

  function calcularSemaforo(playerId, tile, extreme, isPass, extremesAntes, delayType) {
    const name = getName(playerId);
    if (isPass) return { color: 'RED', jugador: playerId, jugadorName: name, ficha: null, pinta: null, razon: 'No tiene jugadas válidas' };

    const extremes = extremesAntes || state.extremes;
    const pintaConectada = extreme === 'LEFT' ? extremes.leftValue : extremes.rightValue;

    if (pintaConectada === null || pintaConectada === undefined) {
      return { color: 'GREEN', jugador: playerId, jugadorName: name, ficha: tile ? `${tile.left}:${tile.right}` : null, pinta: null, razon: 'Aún está en la jugada' };
    }

    // Jugada en APREMIO (semáforo ámbar): jugó rápido -> ANUNCIO de que no le
    // quedan más de la pinta cubierta. Falla CONFIRMADA 100%.
    if (delayType === 'TIEMPO_APREMIO') {
      return { color: 'YELLOW', jugador: playerId, jugadorName: name, ficha: tile ? `${tile.left}:${tile.right}` : null, pinta: pintaConectada, razon: `Jugada rápida (apremio): anunció 100% que no le quedan más de la pinta ${pintaConectada}` };
    }

    const hand = state.hands[playerId] || [];
    const count = hand.filter((t) => t.left === pintaConectada || t.right === pintaConectada).length;

    if (count === 0) {
      return { color: 'YELLOW', jugador: playerId, jugadorName: name, ficha: tile ? `${tile.left}:${tile.right}` : null, pinta: pintaConectada, razon: `Posible falla de pinta ${pintaConectada} jugada` };
    }
    return { color: 'GREEN', jugador: playerId, jugadorName: name, ficha: tile ? `${tile.left}:${tile.right}` : null, pinta: null, razon: 'Aún está en la jugada' };
  }

  function checkRoundOver() {
    return evaluarCierre(state);
  }

  // Si la ronda terminó porque un jugador se quedó sin fichas, gana SU equipo
  // (aunque al compañero le queden pips); en tranca gana el de menos pips.
  function computeRoundResult(roundCheck) {
    const t1 = teamPips('team1');
    const t2 = teamPips('team2');
    let winnerTeamId = null;
    if (roundCheck && roundCheck.reason === 'empty_hand' && roundCheck.winnerPlayerId) {
      winnerTeamId = getTeamOfPlayer(roundCheck.winnerPlayerId);
    } else if (t1 < t2) winnerTeamId = 'team1';
    else if (t2 < t1) winnerTeamId = 'team2';
    const roundScores = { team1: 0, team2: 0 };
    let roundPipsToAdd = 0;
    if (winnerTeamId) {
      roundPipsToAdd = winnerTeamId === 'team1' ? t2 : t1;
      roundScores[winnerTeamId] = roundPipsToAdd;
    }
    return { winnerTeamId, team1Pips: t1, team2Pips: t2, roundScores, roundPipsToAdd, draw: !winnerTeamId };
  }

  function pushHistorial(entrada) {
    historial.push({ ...entrada, ronda: state.roundNumber || 1 });
    if (historial.length > 60) historial.splice(0, historial.length - 60);
  }

  function actualizarMRH(tile, extreme, playerId, startBoardLen, extremesAntes) {
    const m = state.mrh && state.mrh[playerId];
    if (!m) return;
    const esDobleT = isDouble(tile);
    if (startBoardLen === 0) {
      if (esDobleT) pushU(m.cuadres_realizados, tile.left);
      else { pushU(m.pintas_propuestas, tile.left); pushU(m.pintas_propuestas, tile.right); }
      return;
    }
    const cubierta = extreme === 'LEFT' ? extremesAntes.leftValue : extremesAntes.rightValue;
    const nueva = extreme === 'LEFT' ? state.extremes.leftValue : state.extremes.rightValue;
    pushU(m.pintas_castigadas, cubierta);
    if (nueva === cubierta) pushU(m.cuadres_realizados, cubierta);
    else pushU(m.pintas_propuestas, nueva);
  }

  function applyPlay(tile, extreme, playerId, delayType, senalRapidaFlag = false) {
    const startBoardLen = state.board.length;
    const extremesAntes = { ...state.extremes };
    const esBotActor = PC_PLAYED_BOTS.includes(playerId);
    const esSalidaAntes = startBoardLen === 0;
    const pintaGolpeadaAntes = !esSalidaAntes
      ? (extreme === 'LEFT' ? extremesAntes.leftValue : extreme === 'RIGHT' ? extremesAntes.rightValue : null)
      : null;
    const manoAntesCopia = !esBotActor && usarSenalRapidaMesa
      ? (state.hands[playerId] || []).map((t) => ({ left: t.left, right: t.right }))
      : null;

    placeTile(tile, extreme, playerId);
    actualizarMRH(tile, extreme, playerId, startBoardLen, extremesAntes);

    let emitioSenalRapida = false;
    if (!esBotActor) {
      if (manoAntesCopia) {
        const umbralSalidaLibre =
          botsConfig && botsConfig.nivel5 && typeof botsConfig.nivel5.umbralSalidaLibreFuerte === 'number'
            ? botsConfig.nivel5.umbralSalidaLibreFuerte
            : 3;
        emitioSenalRapida = Boolean(evaluarSenalRapida({
          nivelMesa: nivelBotsNum,
          usarSenalRapida: usarSenalRapidaMesa,
          esHumano: true,
          manoAntes: manoAntesCopia,
          ficha: tile,
          extremo: extreme,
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

    if (memoriaPublica) {
      registrarJugada(memoriaPublica, {
        jugadorId: playerId,
        ficha: tile,
        extremo: extreme,
        extremosResultantes: { ...state.extremes },
        proximoTurno: nextTurn(playerId, state),
        esHumano: !esBotActor,
        nivelBot: esBotActor ? nivelBotsNum : null,
        usarSenalRapida: usarSenalRapidaMesa,
        senalRapida: emitioSenalRapida,
      });
      if (emitioSenalRapida) {
        senalRapidaSeq += 1;
        state.senalRapidaEvento = construirEventoSenalRapidaPublico({
          seq: senalRapidaSeq,
          playerId,
          turno: memoriaPublica.meta.turnoActual,
          ronda: state.roundNumber,
          config: botsConfig,
        });
      } else {
        state.senalRapidaEvento = null;
      }
    } else {
      state.senalRapidaEvento = null;
    }

    if (startBoardLen === 0 && state.ia) state.ia.aperturas[playerId] = { tile };
    if (state.ia && state.ia.pasos) delete state.ia.pasos[playerId];

    state.consecutivePasses = 0;
    state.lastPassedId = null;

    console.log(`[🎮 sala ${idSala}] JUGADA  ${getName(playerId)} -> ${Math.min(tile.left, tile.right)}-${Math.max(tile.left, tile.right)} @${extreme} (ronda ${state.roundNumber}, pasaAcum=${state.consecutivePasses})`);

    // Avisador dinámico: qué ficha jugó cada jugador (lo muestra la mesa en vivo).
    state.ultimaJugada = {
      jugador: playerId,
      nombre: getName(playerId),
      accion: 'JUGADA',
      ficha: `${Math.min(tile.left, tile.right)}-${Math.max(tile.left, tile.right)}`,
      extreme,
    };
    state.feed.push({ nombre: getName(playerId), accion: 'JUGADA', ficha: `${Math.min(tile.left, tile.right)}-${Math.max(tile.left, tile.right)}` });
    if (state.feed.length > 14) state.feed.shift();

    state.semaforo = calcularSemaforo(playerId, tile, extreme, false, extremesAntes, delayType);
    if (state.semaforo && state.semaforo.color === 'YELLOW' && state.semaforo.pinta != null) {
      const fd = state.fallasDetectadas[playerId] || (state.fallasDetectadas[playerId] = []);
      pushU(fd, state.semaforo.pinta);
      if (state.mrh && state.mrh[playerId]) pushU(state.mrh[playerId].fallas_confirmadas, state.semaforo.pinta);
    }

    const roundCheck = checkRoundOver();
    if (roundCheck.over) { endRound(roundCheck); return false; }
    return true;
  }

  function applyPass(playerId) {
    const extremosAntes = state.board.length > 0 ? { ...state.extremes } : null;
    if (state.ia) {
      const puntas = state.board.length > 0 ? [state.extremes.leftValue, state.extremes.rightValue] : [];
      state.ia.pasos[playerId] = { puntas };
    }
    if (state.fallasDetectadas && state.board.length > 0) {
      const arr = state.fallasDetectadas[playerId] || (state.fallasDetectadas[playerId] = []);
      for (const v of [state.extremes.leftValue, state.extremes.rightValue]) {
        if (v !== null && v !== undefined && !arr.includes(v)) arr.push(v);
      }
    }
    if (state.mrh && state.mrh[playerId] && state.board.length > 0) {
      const fallas = state.mrh[playerId].fallas_confirmadas;
      for (const v of [state.extremes.leftValue, state.extremes.rightValue]) pushU(fallas, v);
    }

    if (memoriaPublica && extremosAntes) {
      registrarPaso(memoriaPublica, {
        jugadorId: playerId,
        extremosEnMesa: extremosAntes,
        proximoTurno: nextTurn(playerId, state),
      });
    }

    state.consecutivePasses++;
    state.lastPassedId = playerId;
    state.senalRapidaEvento = null;
    state.semaforo = calcularSemaforo(playerId, null, null, true);

    console.log(`[🎮 sala ${idSala}] PASO    ${getName(playerId)} (ronda ${state.roundNumber}, pasaAcum=${state.consecutivePasses}/4)`);

    // Avisador dinámico: el jugador pasó.
    state.ultimaJugada = {
      jugador: playerId,
      nombre: getName(playerId),
      accion: 'PASO',
      ficha: null,
      extreme: null,
    };
    state.feed.push({ nombre: getName(playerId), accion: 'PASO', ficha: null });
    if (state.feed.length > 14) state.feed.shift();

    const roundCheck = checkRoundOver();
    if (roundCheck.over) { endRound(roundCheck); return false; }
    return true;
  }

  function adjuntarMetaJugada(ruleId, priority, description, delayType, jugador, label = '', dictamen = null) {
    const last = state.board[state.board.length - 1];
    if (!last) return;
    last.ruleId = ruleId || null;
    last.priority = priority === undefined || priority === null ? null : priority;
    last.description = description || '';
    last.label = label || '';
    last.delayType = delayType || null;
    if (jugador) last.playedBy = jugador;
    if (state.ia) {
      const ficha = `${Math.min(last.tile.left, last.tile.right)}-${Math.max(last.tile.left, last.tile.right)}`;
      const player = state.players.find((p) => p.id === last.playedBy);
      state.ia.ultima_jugada_info = {
        jugador: last.playedBy,
        jugadorName: player ? player.name : last.playedBy,
        ficha,
        fichaText: `${ficha} @${last.extreme || ''}`,
        rule_id: last.ruleId || 'SIN_CRITERIO',
        priority: last.priority,
        delayType: last.delayType,
        description: last.description || '',
        label: last.label || '',
      };
    }
    if (dictamen) {
      last.estrategia = dictamen.estrategia || 'arbol';
      last.caminos_activos = Array.isArray(dictamen.caminos_activos) ? dictamen.caminos_activos : [];
      last.score_top3 = Array.isArray(dictamen.score_top3) ? dictamen.score_top3 : [];
      last.vetos_aplicados = Array.isArray(dictamen.vetos_aplicados) ? dictamen.vetos_aplicados : [];
      last.pesos_aplicados = Array.isArray(dictamen.pesos_aplicados) ? dictamen.pesos_aplicados : [];
      if (dictamen.puerta) last.puerta = dictamen.puerta;
      if (state.ia && state.ia.ultima_jugada_info) {
        const info = state.ia.ultima_jugada_info;
        info.estrategia = last.estrategia;
        info.caminos_activos = last.caminos_activos;
        info.score_top3 = last.score_top3;
        info.vetos_aplicados = last.vetos_aplicados;
        info.pesos_aplicados = last.pesos_aplicados;
        if (dictamen.puerta) info.puerta = dictamen.puerta;
      }
    }
  }

  // ---- Broadcast personalizado por socket (manos privadas) ---------------

  function estadoPara(socket) {
    if (!socket || socket.tipo !== 'HUMANO' || !socket.id_usuario) return state;
    const egoId = socket.id_usuario;
    const mask = (arr) => {
      const n = (arr || []).length;
      return Array.from({ length: n }, () => ({ left: null, right: null, masked: true }));
    };
    const clone = { ...state };
    const hands = { ...state.hands };
    const dealt = { ...state.dealtHands };

    // Cuando la partida terminó (gameOver), mostrar TODAS las manos boca arriba
    // para que los jugadores puedan analizar las fichas que quedaron.
    if (state.gameOver) {
      for (const pid of turnOrder) {
        dealt[pid] = (state.dealtHands[pid] || []).map((orig) => {
          const stillInHand = (state.hands[pid] || []).some(
            (live) => live.left === orig.left && live.right === orig.right
          );
          return stillInHand
            ? { left: orig.left, right: orig.right, masked: false }
            : { masked: false, used: true };
        });
      }
      clone.hands = hands;
      clone.dealtHands = dealt;
      return clone;
    }

    for (const pid of turnOrder) {
      if (pid !== egoId) {
        hands[pid] = mask(state.hands[pid]);
        dealt[pid] = (state.dealtHands[pid] || []).map((orig) => {
          const stillInHand = (state.hands[pid] || []).some(
            (live) => live.left === orig.left && live.right === orig.right
          );
          return stillInHand
            ? { left: null, right: null, masked: true }
            : { masked: false, used: true };
        });
      }
    }
    clone.hands = hands;
    clone.dealtHands = dealt;
    return clone;
  }

  function transmitir(evento, data) {
    const base = (data !== undefined) ? data : state;
    for (const [, sock] of io.of('/').sockets) {
      if (sock.sala_id !== idSala) continue;
      sock.emit(evento, evento === 'sala_gameState' && base === state ? estadoPara(sock) : base);
    }
  }

  function enriquecerEstado() {
    const inv = calcularInventarioPintas(state.board);
    state.pintasGlobal = inv.pintasGlobal;
    state.faltantes = inv.faltantes;
    state.pintasMuertas = inv.pintasMuertas;
    state.mapaCalor = null;
    state.miv = null;
  }

  // ---- Turnos -----------------------------------------------------------

  function continueTurn() {
    state.turnLocked = false;
    state.currentTurn = nextTurn(state.currentTurn, state);
    state.hasValidMoves = (state.board.length === 0 && state.currentTurn === state.starter)
      ? true
      : tieneJugadasValidas(state, state.currentTurn);
    enriquecerEstado();
    transmitir('sala_gameState');
    scheduleBotTurn();
  }

  // Vigilante anti-colgues: si el turno es de un BOT y hace demasiado tiempo que
  // no avanza (sin timers activos), el flujo quedó colgado -> fuerza el avance.
  // También reporta por consola para depurar trancas.
  function programarVigilante() {
    if (watchdog) clearInterval(watchdog);
    watchdog = setInterval(() => {
      if (detenida || !state) return;
      if (state.gameOver) return;
      if (state.paused) return;
      if (state.barajando) return;
      const esTurnoBot = PC_PLAYED_BOTS.includes(state.currentTurn);
      if (esTurnoBot && !botEnCalculo && !botTimer && !advanceTimer && !state.turnLocked) {
        console.warn('[🎮 sala', idSala, '] VIGILANTE: turno colgado en', state.currentTurn, '-> forzando avance');
        continueTurn();
      }
    }, 8000);
  }

  function ejecutarDecisionBot(playerId, decision, tokenEsperado) {
    if (detenida || !state) return;
    if (tokenEsperado !== turnoToken) return;
    if (state.gameOver) return;
    if (state.currentTurn !== playerId) return;
    if (state.turnLocked) return;

    let ok = false;
    if (decision && decision.shouldPass) {
      ok = applyPass(playerId);
    } else if (decision && decision.tile && isJugadaValida(decision.tile, decision.extreme, state, playerId)) {
      ok = applyPlay(decision.tile, decision.extreme, playerId, decision.delayType, Boolean(decision.senalRapida));
    } else {
      const respaldo = listarJugadasValidas(state, playerId);
      if (respaldo.length > 0) {
        const elegida = respaldo[0];
        const extEq = elegirExtremoEquilibrado(elegida.tile, elegida.extreme, state, playerId);
        decision = {
          ...decision,
          shouldPass: false,
          tile: elegida.tile,
          extreme: extEq,
          senalRapida: false,
          ruleId: `BOT_${nivelBotsTag}_FALLBACK_LEGAL`,
        };
        ok = applyPlay(elegida.tile, extEq, playerId, decision.delayType, false);
      } else {
        decision = { shouldPass: true, premisa: 'PASO' };
        ok = applyPass(playerId);
      }
    }

    if (ok) {
      state.turnLocked = true;
      if (decision && !decision.shouldPass && decision.tile) {
        adjuntarMetaJugada(
          decision.ruleId,
          decision.priority,
          decision.description,
          decision.delayType,
          playerId,
          decision.label,
          decision.dictamen
        );
        pushHistorial({
          jugador: playerId,
          ficha: `${decision.tile.left}-${decision.tile.right}`,
          premisa: decision.ruleId,
          regla: decision.ruleId,
          prioridad: decision.priority,
          descripcion: decision.description,
          delay: decision.delayType,
        });
      } else {
        pushHistorial({ jugador: playerId, ficha: 'PASO', premisa: 'PASO' });
      }
      if (state.ia && decision && decision.analisis_turno) {
        state.ia.analisis_turno = decision.analisis_turno;
      }
      enriquecerEstado();
      transmitir('sala_gameState');
      if (advanceTimer) clearTimeout(advanceTimer);
      advanceTimer = setTimeout(() => {
        advanceTimer = null;
        if (!detenida) continueTurn();
      }, pausaDidacticaMs);
    }
  }

  function scheduleBotTurn() {
    if (botTimer) { clearTimeout(botTimer); botTimer = null; }
    if (detenida || !state) return;
    if (state.gameOver) return;
    if (state.barajando) return;
    if (state.paused) return;
    if (state.turnLocked) return;
    if (!PC_PLAYED_BOTS.includes(state.currentTurn)) return;

    const playerId = state.currentTurn;
    turnoToken += 1;
    const tokenLocal = turnoToken;
    const validas = listarJugadasValidas(state, playerId);

    if (validas.length === 0) {
      const decisionPaso = { shouldPass: true, premisa: 'PASO' };
      botTimer = setTimeout(() => {
        botTimer = null;
        ejecutarDecisionBot(playerId, decisionPaso, tokenLocal);
      }, pausaBotMs);
      return;
    }

    botEnCalculo = true;
    const inicioCalculo = Date.now();
    const manoBot = (state.hands[playerId] || []).map((t) => ({ left: t.left, right: t.right }));
    const memoriaSnapshot = memoriaPublica;
    const equipoBot = getTeamOfPlayer(playerId);
    const companeroId = equipoBot && teams[equipoBot]
      ? teams[equipoBot].players.find((pid) => pid !== playerId)
      : null;
    const companeroEsHumano = Boolean(companeroId && !PC_PLAYED_BOTS.includes(companeroId));
    const contextoServidorN7 = nivelBotsNum === 7
      ? crearContextoServidorNivel7({
          manosReales: state.hands,
          canal: CANALES_BOTS.HUMANO,
          ttPorEquipo: ttManoN7,
        })
      : null;

    Promise.resolve()
      .then(() => {
        if (!memoriaSnapshot) {
          throw new Error('MemoriaPublica no inicializada para el turno de bot.');
        }
        return botDecisionService.getMove(memoriaSnapshot, playerId, manoBot, {
          nivel: nivelBotsTag,
          usarSenalRapida: usarSenalRapidaMesa,
          requireDoubleSix: state.requireDoubleSix,
          permitirGemini: false,
          maxLlamadasPorMano: 0,
          llamadasGeminiUsadas: 0,
          companeroEsHumano,
        }, contextoServidorN7);
      })
      .then((resBot) => {
        botEnCalculo = false;
        if (detenida || !state || state.gameOver || tokenLocal !== turnoToken || state.currentTurn !== playerId) {
          return;
        }

        let decision = null;
        let esSenalRapidaBot = false;
        if (resBot && resBot.pasar) {
          decision = { shouldPass: true, premisa: 'PASO' };
        } else if (resBot && resBot.tile) {
          const extremoBase = resBot.extreme || (state.board.length === 0 ? 'CENTER' : 'LEFT');
          const extremeEq = elegirExtremoEquilibrado(resBot.tile, extremoBase, state, playerId);
          const meta = resBot.decisionMeta || {};
          const origenTag = meta.origen ? String(meta.origen).toUpperCase() : 'DECISION';
          esSenalRapidaBot = Boolean(esBotElegibleSenalRapida(nivelBotsNum, false, usarSenalRapidaMesa) && resBot.senalRapida === true);
          decision = {
            shouldPass: false,
            tile: resBot.tile,
            extreme: extremeEq,
            senalRapida: esSenalRapidaBot,
            ruleId: `BOT_${nivelBotsTag}_${origenTag}`,
            priority: null,
            description: nivelBotsNum === 7
              ? 'Bot Avanzado N7 (cálculo en servidor)'
              : (meta.motivo || `Bot Avanzado ${nivelBotsTag}`),
            label: nivelBotsTag,
            delayType: null,
            dictamen: null,
          };
        } else {
          const elegida = validas[0];
          const extremeEq = elegirExtremoEquilibrado(elegida.tile, elegida.extreme, state, playerId);
          decision = {
            shouldPass: false,
            tile: elegida.tile,
            extreme: extremeEq,
            senalRapida: false,
            ruleId: `BOT_${nivelBotsTag}_FALLBACK`,
            description: `Fallback legal tras respuesta vacía de ${nivelBotsTag}`,
            label: nivelBotsTag,
          };
        }

        const transcurridoMs = Date.now() - inicioCalculo;
        const objetivoMs = !decision.shouldPass
          ? calcularRitmoBotMs({
              nivelBot: nivelBotsNum,
              senalRapida: esSenalRapidaBot,
              usarSenalRapida: usarSenalRapidaMesa,
              velocidadBots: velocidadBotsNorm,
              config: botsConfig,
              sinTiemposAnimacion,
            }).objetivoMs
          : pausaBotMs;
        const esperaRestanteMs = sinTiemposAnimacion
          ? 0
          : Math.max(0, Math.round(objetivoMs - transcurridoMs));

        botTimer = setTimeout(() => {
          botTimer = null;
          ejecutarDecisionBot(playerId, decision, tokenLocal);
        }, esperaRestanteMs);
      })
      .catch((err) => {
        botEnCalculo = false;
        console.error(`[🎮 sala ${idSala}] Error en Bot Avanzado ${nivelBotsTag} (${playerId}):`, err && err.message ? err.message : err);
        if (detenida || !state || state.gameOver || tokenLocal !== turnoToken || state.currentTurn !== playerId) {
          return;
        }
        const respaldo = listarJugadasValidas(state, playerId);
        const decisionFallback = respaldo.length > 0
          ? {
              shouldPass: false,
              tile: respaldo[0].tile,
              extreme: elegirExtremoEquilibrado(respaldo[0].tile, respaldo[0].extreme, state, playerId),
              senalRapida: false,
              ruleId: `BOT_${nivelBotsTag}_ERROR_FALLBACK`,
              description: `Respaldo legal ante excepción en ${nivelBotsTag}`,
              label: nivelBotsTag,
            }
          : { shouldPass: true, premisa: 'PASO' };
        botTimer = setTimeout(() => {
          botTimer = null;
          ejecutarDecisionBot(playerId, decisionFallback, tokenLocal);
        }, pausaBotMs);
      });
  }

  // ---- Fin de ronda / partida -------------------------------------------

  function endRound(roundCheck) {
    turnoToken += 1;
    botEnCalculo = false;
    if (botTimer) { clearTimeout(botTimer); botTimer = null; }
    if (advanceTimer) { clearTimeout(advanceTimer); advanceTimer = null; }
    state.gameOver = true;
    liberarMemoriaPublica();
    limpiarTtManoN7();

    const result = computeRoundResult(roundCheck);
    console.log(`[🎮 sala ${idSala}] FIN RONDA ${state.roundNumber} motivo=${roundCheck.reason} t1=${result.team1Pips} t2=${result.team2Pips} ganador=${result.winnerTeamId || 'empate'}`);
    const winnerTeamId = result.winnerTeamId;
    if (winnerTeamId) {
      state.teamScores[winnerTeamId] += result.roundPipsToAdd;
      state.lastRoundScores = { ...result.roundScores };
      state.lastRoundWinnerTeamId = winnerTeamId;
    } else {
      state.lastRoundScores = { team1: 0, team2: 0 };
      state.lastRoundWinnerTeamId = null;
    }

    sala.historial.push({
      roundNumber: state.roundNumber,
      team1Pips: result.team1Pips,
      team2Pips: result.team2Pips,
      team1Scores: result.roundScores.team1,
      team2Scores: result.roundScores.team2,
      winnerTeamId,
      draw: !winnerTeamId,
      reason: roundCheck.reason,
      winnerPlayerId: roundCheck.winnerPlayerId,
      pinta: roundCheck.pinta,
    });
    state.matchHistory = sala.historial;
    sala.marcadorGlobal = { ...state.teamScores };

    let matchWinnerTeamId = null;
    if (state.teamScores.team1 >= WIN_SCORE) matchWinnerTeamId = 'team1';
    else if (state.teamScores.team2 >= WIN_SCORE) matchWinnerTeamId = 'team2';
    state.matchWinnerTeamId = matchWinnerTeamId;

    // El campeón coronado cierra el torneo: la sala pasa a FINALIZADA y queda
    // en "Terminadas" (resultados), lista para continuarse o cerrarse.
    if (matchWinnerTeamId) {
      const nombreCampeon = teams[matchWinnerTeamId] ? teams[matchWinnerTeamId].name : matchWinnerTeamId;
      if (typeof onFinalizar === 'function') onFinalizar('campeón: ' + nombreCampeon);
    }

    if (!matchWinnerTeamId) state.starter = nextTurn(state.starter, state);

    enriquecerEstado();
    transmitir('sala_gameState');
    transmitir('sala_gameOver', {
      reason: roundCheck.reason,
      winnerTeamId,
      winnerTeamName: winnerTeamId ? teams[winnerTeamId].name : null,
      winnerPlayerId: roundCheck.winnerPlayerId,
      roundScores: result.roundScores,
      team1Pips: result.team1Pips,
      team2Pips: result.team2Pips,
      teamScores: { ...state.teamScores },
      teamNames: { team1: teams.team1.name, team2: teams.team2.name },
      roundNumber: state.roundNumber,
      draw: !winnerTeamId,
      matchWinnerTeamId,
      matchWinnerTeamName: matchWinnerTeamId ? teams[matchWinnerTeamId].name : null,
      winScore: WIN_SCORE,
    });
  }

  // ---- Nueva ronda ------------------------------------------------------

  function nuevaRonda() {
    turnoToken += 1;
    botEnCalculo = false;
    if (botTimer) { clearTimeout(botTimer); botTimer = null; }
    if (advanceTimer) { clearTimeout(advanceTimer); advanceTimer = null; }

    const wasMatchOver = !!state.matchWinnerTeamId;
    const prevTeamScores = { ...state.teamScores };
    const prevRoundNumber = state.roundNumber;
    const currentStarter = state.starter;

    state = wasMatchOver
      ? buildGameState(true)
      : buildGameState(false, currentStarter);
    state.roundNumber = prevRoundNumber + 1;
    historial = [];
    if (wasMatchOver) {
      state.teamScores = { team1: 0, team2: 0 };
      sala.marcadorGlobal = { team1: 0, team2: 0 };
    } else {
      state.teamScores = prevTeamScores;
      sala.marcadorGlobal = { ...prevTeamScores };
    }
    state.hasValidMoves = (state.board.length === 0 && state.currentTurn === state.starter)
      ? true
      : tieneJugadasValidas(state, state.currentTurn);
    inicializarMemoriaMano();
    if (sala && sala.laboratorio) {
      sala.laboratorio = null;
      transmitir('sala_laboratorio_sync', { abierto: false });
    }
    enriquecerEstado();
    transmitir('sala_gameState');
    programarInicioTrasBarajado();
  }

  // ---- Acciones de los humanos de la sala --------------------------------

  function jugar(socket, data) {
    if (!socket || socket.tipo !== 'HUMANO' || socket.id_usuario !== state.currentTurn) return;
    if (state.gameOver) return;
    if (state.barajando) return;
    if (state.paused) return;
    if (state.turnLocked) { transmitir('sala_gameState'); return; }

    const tile = data && data.tile;
    const extreme = data && data.extreme;
    const playerId = state.currentTurn;

    if (tile && extreme) {
      if (!isJugadaValida(tile, extreme, state, playerId)) {
        transmitir('sala_gameState');
        return;
      }
      const ok = applyPlay(tile, extreme, playerId);
      if (ok) {
        state.turnLocked = true;
        adjuntarMetaJugada('HUMANO', null, '', null, playerId, '');
        pushHistorial({ jugador: playerId, ficha: `${tile.left}-${tile.right}`, premisa: 'HUMANO', regla: null, prioridad: null, descripcion: '', delay: null });
        enriquecerEstado();
        transmitir('sala_gameState');
        if (advanceTimer) clearTimeout(advanceTimer);
        advanceTimer = setTimeout(() => { advanceTimer = null; if (!detenida) continueTurn(); }, pausaDidacticaMs);
      }
    }
  }

  function pasar(socket) {
    if (!socket || socket.tipo !== 'HUMANO' || socket.id_usuario !== state.currentTurn) return;
    if (state.gameOver) return;
    if (state.barajando) return;
    if (state.paused) return;
    if (state.turnLocked) { transmitir('sala_gameState'); return; }
    if (state.board.length === 0) { transmitir('sala_gameState'); return; }
    if (state.hasValidMoves) { transmitir('sala_gameState'); return; }

    const passer = state.currentTurn;
    const ok = applyPass(passer);
    if (ok) {
      state.turnLocked = true;
      pushHistorial({ jugador: passer, ficha: 'PASO', premisa: 'PASO' });
      enriquecerEstado();
      transmitir('sala_gameState');
      if (advanceTimer) clearTimeout(advanceTimer);
      advanceTimer = setTimeout(() => { advanceTimer = null; if (!detenida) continueTurn(); }, pausaDidacticaMs);
    }
  }

  function reemplazarPorBot(playerId, botName) {
    if (!PC_PLAYED_BOTS.includes(playerId)) {
      PC_PLAYED_BOTS.push(playerId);
    }
    let nuevoNombre = botName;
    if (state && Array.isArray(state.players)) {
      const p = state.players.find((x) => x.id === playerId);
      if (p) {
        p.type = 'bot';
        p.botLevel = nivelBotsTag;
        p.nivel = nivelBotsNum;
        if (botName) {
          p.name = botName;
        } else if (p.silla !== undefined && p.silla !== 0) {
          const defaultBotNames = ['Huracán del Caribe', 'Tigre de Carayaca', 'Halcón Milenario'];
          p.name = defaultBotNames[p.silla - 1] || `Bot ${p.silla}`;
        }
        nuevoNombre = p.name;
      }
    }
    if (memoriaPublica && memoriaPublica.jugadores && memoriaPublica.jugadores[playerId]) {
      if (nuevoNombre) memoriaPublica.jugadores[playerId].nombre = nuevoNombre;
      memoriaPublica.jugadores[playerId].esBot = true;
      memoriaPublica.jugadores[playerId].nivelBot = nivelBotsNum;
    }
    enriquecerEstado();
    transmitir('sala_gameState');
    if (state && state.currentTurn === playerId && !state.gameOver && !state.paused && !state.barajando && !state.turnLocked) {
      scheduleBotTurn();
    }
  }

  function programarInicioTrasBarajado() {
    if (inicioRondaTimer) { clearTimeout(inicioRondaTimer); inicioRondaTimer = null; }
    if (botTimer) { clearTimeout(botTimer); botTimer = null; }
    if (sinTiemposAnimacion) {
      state.barajando = false;
      enriquecerEstado();
      transmitir('sala_gameState');
      inicioRondaTimer = setTimeout(() => {
        inicioRondaTimer = null;
        if (detenida || !state || state.gameOver) return;
        scheduleBotTurn();
      }, 0);
      return;
    }
    state.barajando = true;
    inicioRondaTimer = setTimeout(() => {
      inicioRondaTimer = null;
      if (detenida || !state || state.gameOver) return;
      state.barajando = false;
      enriquecerEstado();
      transmitir('sala_gameState');
      scheduleBotTurn();
    }, state.tiempoInicioRondaMs || 9200);
  }

  // Arranque: primera ronda de la sala.
  state = buildGameState();
  inicializarMemoriaMano();
  enriquecerEstado();
  transmitir('sala_gameState');
  programarInicioTrasBarajado();
  programarVigilante();

  return {
    salaId: idSala,
    getState: () => state,
    getMemoriaPublica: () => memoriaPublica,
    estadoPara,
    transmitir,
    jugar,
    pasar,
    nuevaRonda,
    reemplazarPorBot,
    stop: () => {
      detenida = true;
      turnoToken += 1;
      botEnCalculo = false;
      if (inicioRondaTimer) { clearTimeout(inicioRondaTimer); inicioRondaTimer = null; }
      if (botTimer) { clearTimeout(botTimer); botTimer = null; }
      if (advanceTimer) { clearTimeout(advanceTimer); advanceTimer = null; }
      if (watchdog) { clearInterval(watchdog); watchdog = null; }
      liberarMemoriaPublica();
      limpiarTtManoN7();
    },
  };
}

module.exports = { crearSesionJuego };