'use strict';

/**
 * Suite CLI automatizada — Etapa 2: Multijugador 100% Bots Avanzados N4
 *
 * Verifica:
 * 1) Partida completa a 100 puntos con Bots Avanzados N4 + cero consumo Gemini.
 * 2) Desconexión/reemplazo en vivo de humano invitado por Bot Avanzado N4 conservando MemoriaPublica.
 * 3) Enmascaramiento estricto anti-trampas en sala_gameState mientras gameOver === false
 *    y revelación al cerrar la ronda (gameOver === true).
 * 4) Liberación estricta de MemoriaPublica al cierre de cada mano y al destruir la sala (stop()).
 */

const assert = require('assert');
const { crearSesionJuego } = require('../network/sesionJuego');
const {
  crearSala,
  desalojarYOcuparSilla,
  destruirSalaCompleta,
  ejecutarDesconexionDefinitiva,
} = require('../network/salas');
const { crearBotDecisionService } = require('../bot-engine/botDecisionService');
const { listarJugadasValidas, WIN_SCORE } = require('../core/reglasDomino');

// ---- Helpers de infraestructura mock (Socket.IO mínimo en memoria) --------

function crearMockSocket({ id, id_usuario, nombre_usuario, sala_id }) {
  const eventos = [];
  return {
    id,
    tipo: 'HUMANO',
    id_usuario,
    nombre_usuario,
    sala_id,
    eventos,
    join(room) { this.sala_id = room; },
    leave() { this.sala_id = null; },
    emit(evento, payload) {
      eventos.push({ evento, payload });
    },
  };
}

function crearMockIo(socketsLista = []) {
  const mapSockets = new Map();
  for (const s of socketsLista) {
    mapSockets.set(s.id, s);
  }
  const emitRoom = (roomId, evento, payload) => {
    for (const sock of mapSockets.values()) {
      if (sock.sala_id === roomId) sock.emit(evento, payload);
    }
  };
  return {
    of() {
      return { sockets: mapSockets };
    },
    sockets: {
      sockets: mapSockets,
      adapter: {
        rooms: {
          get(roomId) {
            const set = new Set();
            for (const [sid, sock] of mapSockets.entries()) {
              if (sock.sala_id === roomId) set.add(sid);
            }
            return set;
          },
        },
      },
    },
    to(roomId) {
      return {
        emit(evento, payload) {
          emitRoom(roomId, evento, payload);
        },
      };
    },
    emit() {},
  };
}

function crearServicioEspiaN4() {
  // Servicio real N4 local (sin Gemini), envuelto para auditar cada invocación.
  const servicioReal = crearBotDecisionService({
    consultarGeminiBot: null,
    consultarGeminiNivel4: null,
  });
  const llamadas = [];

  return {
    llamadas,
    async getMove(memoria, botId, manoBot, perfil) {
      const resultado = await servicioReal.getMove(memoria, botId, manoBot, {
        ...perfil,
        // Presupuesto MC acotado para rapidez en test sin alterar el flujo N4 real
        playoutsPorOpcion: 12,
        timeoutMcMs: 250,
      });
      llamadas.push({
        botId,
        nivel: perfil && perfil.nivel,
        permitirGemini: perfil && perfil.permitirGemini,
        maxLlamadasPorMano: perfil && perfil.maxLlamadasPorMano,
        origen: resultado && resultado.decisionMeta ? resultado.decisionMeta.origen : null,
        usoGemini: resultado && resultado.decisionMeta ? resultado.decisionMeta.usoGemini : false,
        pasar: Boolean(resultado && resultado.pasar),
      });
      return resultado;
    },
  };
}

function esperarMs(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function jugarRondaHastaFin(sesion, socketsHumanosPorId, opciones = {}) {
  const maxIteraciones = opciones.maxIteraciones || 400;
  const onAntesDeTurno = typeof opciones.onAntesDeTurno === 'function' ? opciones.onAntesDeTurno : null;

  for (let paso = 0; paso < maxIteraciones; paso += 1) {
    const st = sesion.getState();
    if (!st || st.gameOver) return st;

    if (onAntesDeTurno) {
      onAntesDeTurno(st, paso);
    }

    const turno = st.currentTurn;
    const sockHumano = socketsHumanosPorId[turno];
    if (sockHumano && !st.barajando && !st.turnLocked && !st.paused) {
      const validas = listarJugadasValidas(st, turno);
      if (validas.length > 0) {
        sesion.jugar(sockHumano, { tile: validas[0].tile, extreme: validas[0].extreme });
      } else {
        sesion.pasar(sockHumano);
      }
    }

    await esperarMs(10);
  }

  throw new Error('Timeout en jugarRondaHastaFin: la ronda no finalizó dentro del límite de iteraciones.');
}

function verificarEnmascaramientoEstricto(payloadEstado, egoId, turnOrder) {
  assert(payloadEstado && payloadEstado.hands, 'Estado debe incluir hands');
  assert(payloadEstado.gameOver === false, 'Verificación de enmascaramiento aplica con gameOver === false');

  // Propia mano visible
  const miMano = payloadEstado.hands[egoId] || [];
  for (const ficha of miMano) {
    assert.strictEqual(typeof ficha.left, 'number', `Mano propia (${egoId}) debe tener ficha.left numérico`);
    assert.strictEqual(typeof ficha.right, 'number', `Mano propia (${egoId}) debe tener ficha.right numérico`);
    assert.notStrictEqual(ficha.masked, true, `Mano propia (${egoId}) no debe estar enmascarada`);
  }

  // Manos ajenas estrictamente enmascaradas
  for (const pid of turnOrder) {
    if (pid === egoId) continue;
    const manoAjena = payloadEstado.hands[pid] || [];
    for (const ficha of manoAjena) {
      assert.strictEqual(ficha.left, null, `Mano ajena (${pid}) filtró left=${ficha.left}`);
      assert.strictEqual(ficha.right, null, `Mano ajena (${pid}) filtró right=${ficha.right}`);
      assert.strictEqual(ficha.masked, true, `Mano ajena (${pid}) debe marcar masked=true`);
    }

    const dealtAjena = (payloadEstado.dealtHands && payloadEstado.dealtHands[pid]) || [];
    for (const ficha of dealtAjena) {
      if (!ficha.used) {
        assert.strictEqual(ficha.left, null, `dealtHands ajena (${pid}) filtró left=${ficha.left}`);
        assert.strictEqual(ficha.right, null, `dealtHands ajena (${pid}) filtró right=${ficha.right}`);
        assert.strictEqual(ficha.masked, true, `dealtHands ajena (${pid}) debe marcar masked=true`);
      }
    }
  }
}

// ---- Test 1: Partida completa a 100 pts con N4 + cero Gemini + limpieza ---

async function testPartidaCompletaN4() {
  const sala = crearSala({
    id_usuario: 'HUM_CREADOR',
    nombre_usuario: 'Wilmer',
    nombre_sala: 'Sala N4 Completa',
    nivelBots: 'N4',
  });
  // Simular sillas robot convertidas en bots al iniciar sala
  sala.sillas[1] = { silla: 1, tipo: 'bot', nombre: 'Huracán', id: 'BOT_HURACAN', avatar: 'bot_icon', jugador: { id: 'BOT_HURACAN', nombre: 'Huracán', tipo: 'BOT', avatar: 'bot_icon' } };
  sala.sillas[2] = { silla: 2, tipo: 'bot', nombre: 'Tigre', id: 'BOT_TIGRE', avatar: 'bot_icon', jugador: { id: 'BOT_TIGRE', nombre: 'Tigre', tipo: 'BOT', avatar: 'bot_icon' } };
  sala.sillas[3] = { silla: 3, tipo: 'bot', nombre: 'Halcón', id: 'BOT_HALCON', avatar: 'bot_icon', jugador: { id: 'BOT_HALCON', nombre: 'Halcón', tipo: 'BOT', avatar: 'bot_icon' } };
  sala.jugadores = [
    { id: 'HUM_CREADOR', nombre: 'Wilmer', tipo: 'HUMANO', silla: 0, avatar: 'human_icon' },
    { id: 'BOT_HURACAN', nombre: 'Huracán', tipo: 'BOT', silla: 1, avatar: 'bot_icon' },
    { id: 'BOT_TIGRE', nombre: 'Tigre', tipo: 'BOT', silla: 2, avatar: 'bot_icon' },
    { id: 'BOT_HALCON', nombre: 'Halcón', tipo: 'BOT', silla: 3, avatar: 'bot_icon' },
  ];
  sala.turnOrder = sala.jugadores.map((j) => j.id);
  sala.teams = {
    team1: { id: 'team1', name: 'Wilmer-Tigre', players: ['HUM_CREADOR', 'BOT_TIGRE'], sillas: [0, 2] },
    team2: { id: 'team2', name: 'Huracán-Halcón', players: ['BOT_HURACAN', 'BOT_HALCON'], sillas: [1, 3] },
  };
  sala.estado = 'INICIADA';

  const sockCreador = crearMockSocket({
    id: 'sock_1',
    id_usuario: 'HUM_CREADOR',
    nombre_usuario: 'Wilmer',
    sala_id: sala.id_sala,
  });
  const io = crearMockIo([sockCreador]);
  const espia = crearServicioEspiaN4();

  let motivoFinalizacion = null;
  const sesion = crearSesionJuego({
    sala,
    io,
    onFinalizar: (motivo) => { motivoFinalizacion = motivo; },
    decisionService: espia,
    sinTiemposAnimacion: true,
  });

  try {
    // Verificar botLevel === 'N4' en los 3 bots
    const stInicial = sesion.getState();
    const bots = stInicial.players.filter((p) => p.type === 'bot');
    assert.strictEqual(bots.length, 3, 'Debe haber 3 bots en la sala');
    for (const b of bots) {
      assert.strictEqual(b.botLevel, 'N4', `Bot ${b.id} debe estar en nivel N4`);
    }

    // Verificar enmascaramiento estricto durante la mano activa
    verificarEnmascaramientoEstricto(sesion.estadoPara(sockCreador), 'HUM_CREADOR', sala.turnOrder);

    let rondasJugadas = 0;
    const MAX_RONDAS = 30;
    while (rondasJugadas < MAX_RONDAS) {
      rondasJugadas += 1;
      const memActiva = sesion.getMemoriaPublica();
      assert(memActiva !== null, `MemoriaPublica debe estar activa en ronda ${rondasJugadas}`);
      assert.strictEqual(memActiva.meta.manoNumero, rondasJugadas, 'manoNumero debe coincidir con roundNumber');

      const stFinRonda = await jugarRondaHastaFin(sesion, { HUM_CREADOR: sockCreador });
      assert.strictEqual(stFinRonda.gameOver, true, 'La ronda debe terminar con gameOver === true');

      // Verificar liberación estricta de MemoriaPublica al cierre de cada mano
      assert.strictEqual(sesion.getMemoriaPublica(), null, 'MemoriaPublica debe liberarse al cerrar cada mano');
      assert.strictEqual(memActiva.__liberada, true, 'La instancia previa de MemoriaPublica debe marcarse __liberada');

      // Verificar revelación de manos en gameOver === true
      const estadoFinalCreador = sesion.estadoPara(sockCreador);
      for (const pid of sala.turnOrder) {
        const dealt = estadoFinalCreador.dealtHands[pid] || [];
        for (const f of dealt) {
          assert.strictEqual(f.masked, false, `Al finalizar ronda, dealtHands[${pid}] no debe seguir enmascarada`);
        }
      }

      if (stFinRonda.matchWinnerTeamId) {
        break;
      }
      sesion.nuevaRonda();
    }

    const stFinal = sesion.getState();
    assert(stFinal.matchWinnerTeamId, 'Debe coronarse un equipo ganador al alcanzar 100 pts');
    const puntosGanador = stFinal.teamScores[stFinal.matchWinnerTeamId];
    assert(puntosGanador >= WIN_SCORE, `Puntaje ganador (${puntosGanador}) debe ser >= ${WIN_SCORE}`);
    assert(motivoFinalizacion && motivoFinalizacion.includes('campeón'), 'Debe invocarse onFinalizar al coronar campeón');

    // Auditar que TODOS los bots usaron N4 y CERO Gemini
    assert(espia.llamadas.length > 0, 'Los bots N4 deben haber ejecutado decisiones');
    for (const call of espia.llamadas) {
      assert.strictEqual(call.nivel, 'N4', `Bot ${call.botId} debía invocar nivel N4`);
      assert.strictEqual(call.permitirGemini, false, 'Multijugador N4 nunca debe habilitar Gemini');
      assert.strictEqual(call.maxLlamadasPorMano, 0, 'Multijugador N4 debe tener cupo Gemini = 0');
      assert.strictEqual(call.usoGemini, false, 'Multijugador N4 no debe reportar usoGemini=true');
    }

    // Verificar enmascaramiento en todos los eventos sala_gameState emitidos mientras gameOver === false
    const eventosEstado = sockCreador.eventos.filter((e) => e.evento === 'sala_gameState');
    assert(eventosEstado.length > 0, 'Deben emitirse eventos sala_gameState al humano');
    for (const ev of eventosEstado) {
      if (ev.payload && ev.payload.gameOver === false) {
        verificarEnmascaramientoEstricto(ev.payload, 'HUM_CREADOR', sala.turnOrder);
      }
    }

    console.log(`  [OK] Test 1: Partida completa a ${WIN_SCORE} pts (${rondasJugadas} rondas, ${espia.llamadas.length} decisiones N4, 0 Gemini, enmascaramiento y limpieza por mano verificados).`);
  } finally {
    sesion.stop();
    destruirSalaCompleta(sala.id_sala, io, 'fin_test_1');
  }
}

// ---- Test 2: Desconexión de invitado -> reemplazo automático por Bot N4 ---

async function testDesconexionYReemplazoN4() {
  const sala = crearSala({
    id_usuario: 'HUM_A',
    nombre_usuario: 'Ana',
    nombre_sala: 'Sala Reemplazo N4',
    nivelBots: 'N4',
  });
  const resOcupar = desalojarYOcuparSilla(sala, { id_usuario: 'HUM_B', nombre_usuario: 'Beto' }, 1);
  assert.strictEqual(resOcupar.ok, true, 'HUM_B debe poder ocupar silla 1');

  // Asignar bots reales a sillas 2 y 3
  sala.sillas[2] = { silla: 2, tipo: 'bot', nombre: 'Tigre', id: 'BOT_TIGRE', avatar: 'bot_icon', jugador: { id: 'BOT_TIGRE', nombre: 'Tigre', tipo: 'BOT', avatar: 'bot_icon' } };
  sala.sillas[3] = { silla: 3, tipo: 'bot', nombre: 'Halcón', id: 'BOT_HALCON', avatar: 'bot_icon', jugador: { id: 'BOT_HALCON', nombre: 'Halcón', tipo: 'BOT', avatar: 'bot_icon' } };
  sala.jugadores = [
    { id: 'HUM_A', nombre: 'Ana', tipo: 'HUMANO', silla: 0, avatar: 'human_icon' },
    { id: 'HUM_B', nombre: 'Beto', tipo: 'HUMANO', silla: 1, avatar: 'human_icon' },
    { id: 'BOT_TIGRE', nombre: 'Tigre', tipo: 'BOT', silla: 2, avatar: 'bot_icon' },
    { id: 'BOT_HALCON', nombre: 'Halcón', tipo: 'BOT', silla: 3, avatar: 'bot_icon' },
  ];
  sala.turnOrder = sala.jugadores.map((j) => j.id);
  sala.teams = {
    team1: { id: 'team1', name: 'Ana-Tigre', players: ['HUM_A', 'BOT_TIGRE'], sillas: [0, 2] },
    team2: { id: 'team2', name: 'Beto-Halcón', players: ['HUM_B', 'BOT_HALCON'], sillas: [1, 3] },
  };
  sala.estado = 'INICIADA';

  const sockA = crearMockSocket({ id: 'sock_a', id_usuario: 'HUM_A', nombre_usuario: 'Ana', sala_id: sala.id_sala });
  const sockB = crearMockSocket({ id: 'sock_b', id_usuario: 'HUM_B', nombre_usuario: 'Beto', sala_id: sala.id_sala });
  const io = crearMockIo([sockA, sockB]);
  const espia = crearServicioEspiaN4();

  const sesion = crearSesionJuego({
    sala,
    io,
    onFinalizar: () => {},
    decisionService: espia,
    sinTiemposAnimacion: true,
  });
  sala.sesion = sesion;

  try {
    // Verificar enmascaramiento mutuo entre 2 humanos
    verificarEnmascaramientoEstricto(sesion.estadoPara(sockA), 'HUM_A', sala.turnOrder);
    verificarEnmascaramientoEstricto(sesion.estadoPara(sockB), 'HUM_B', sala.turnOrder);

    let desconectado = false;
    const socketsActivos = { HUM_A: sockA, HUM_B: sockB };

    const stFin = await jugarRondaHastaFin(sesion, socketsActivos, {
      onAntesDeTurno: (st) => {
        if (!desconectado && st.board.length >= 2) {
          desconectado = true;
          delete socketsActivos.HUM_B;
          ejecutarDesconexionDefinitiva(sala.id_sala, sockB.id_usuario, sockB.id, io);

          const jugadorReemplazado = st.players.find((p) => p.id === 'HUM_B');
          assert.strictEqual(jugadorReemplazado.type, 'bot', 'HUM_B desconectado debe pasar a bot');
          assert.strictEqual(jugadorReemplazado.botLevel, 'N4', 'Bot de reemplazo debe ser nivel N4');

          const mem = sesion.getMemoriaPublica();
          assert(mem !== null, 'MemoriaPublica debe seguir activa tras reemplazo en mitad de mano');
          assert.strictEqual(
            mem.tablero.totalFichasEnMesa,
            st.board.length,
            'MemoriaPublica debe conservar intactas las fichas previas al reemplazo'
          );
        }
      },
    });

    assert.strictEqual(desconectado, true, 'Debe haberse disparado la desconexión de HUM_B durante la mano');
    assert.strictEqual(stFin.gameOver, true, 'La ronda debe concluir normalmente con el bot N4 de reemplazo');

    const llamadasReemplazo = espia.llamadas.filter((c) => c.botId === 'HUM_B');
    assert(llamadasReemplazo.length > 0, 'El bot de reemplazo HUM_B debe haber jugado usando BotDecisionService N4');
    for (const c of llamadasReemplazo) {
      assert.strictEqual(c.nivel, 'N4', 'Reemplazo por desconexión debe usar nivel N4');
      assert.strictEqual(c.permitirGemini, false, 'Reemplazo por desconexión no debe usar Gemini');
    }

    console.log(`  [OK] Test 2: Desconexión de invitado reemplazada por Bot Avanzado N4 (${llamadasReemplazo.length} turnos asumidos conservando MemoriaPublica).`);
  } finally {
    sesion.stop();
    destruirSalaCompleta(sala.id_sala, io, 'fin_test_2');
  }
}

// ---- Test 3: Limpieza estricta de memoria al destruir sala en curso -------

async function testLimpiezaMemoriaAlDetenerSala() {
  const sala = crearSala({
    id_usuario: 'HUM_Z',
    nombre_usuario: 'Zoe',
    nombre_sala: 'Sala Stop Limpieza',
  });
  sala.estado = 'INICIADA';
  const sockZ = crearMockSocket({ id: 'sock_z', id_usuario: 'HUM_Z', nombre_usuario: 'Zoe', sala_id: sala.id_sala });
  const io = crearMockIo([sockZ]);
  const espia = crearServicioEspiaN4();

  const sesion = crearSesionJuego({
    sala,
    io,
    onFinalizar: () => {},
    decisionService: espia,
    sinTiemposAnimacion: true,
  });
  sala.sesion = sesion;

  const memAntes = sesion.getMemoriaPublica();
  assert(memAntes !== null, 'MemoriaPublica debe existir mientras la sala está activa');
  assert.strictEqual(Object.keys(memAntes.jugadores).length, 4, 'MemoriaPublica debe registrar 4 jugadores');

  destruirSalaCompleta(sala.id_sala, io, 'cierre_manual');

  assert.strictEqual(sesion.getMemoriaPublica(), null, 'MemoriaPublica debe ser null tras destruirSalaCompleta/stop()');
  assert.strictEqual(memAntes.__liberada, true, 'Instancia de MemoriaPublica debe marcarse __liberada');
  assert.strictEqual(memAntes.tablero.fichasJugadas.length, 0, 'fichasJugadas debe vaciarse');
  assert.strictEqual(memAntes.tablero.historialCompleto.length, 0, 'historialCompleto debe vaciarse');
  assert.strictEqual(Object.keys(memAntes.jugadores).length, 0, 'jugadores debe vaciarse');

  console.log('  [OK] Test 3: Limpieza estricta de MemoriaPublica y timers al destruir sala verificada.');
}

// ---- Runner principal -----------------------------------------------------

async function main() {
  console.log('=== Suite Multijugador Bots Avanzados N4 (Etapa 2) ===');
  await testPartidaCompletaN4();
  await testDesconexionYReemplazoN4();
  await testLimpiezaMemoriaAlDetenerSala();
  console.log('=== TODAS LAS PRUEBAS DE MULTIJUGADOR N4 PASARON OK ===');
}

main().catch((err) => {
  console.error('[FAIL] multijugador_n4.js:', err);
  process.exit(1);
});
