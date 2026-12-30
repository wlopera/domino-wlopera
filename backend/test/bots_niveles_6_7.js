'use strict';

/**
 * Suite CLI dedicada — Niveles `N6` (Leyenda) y `N7` (Dios — Rayos X) (Fase 6).
 * Ejecutar con: node backend/test/bots_niveles_6_7.js
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const {
  NIVEL_DEFECTO,
  CANALES_BOTS,
  CATALOGO_NIVELES_BOT,
  validarNivelParaCanal,
  obtenerCatalogoParaCanal
} = require('../bot-engine/catalogoNivelesBot');

const {
  MAZO_COMPLETO,
  claveFicha,
  crearMemoriaPublica,
  registrarInicioMano,
  registrarJugada,
  registrarPaso
} = require('../bot-engine/memoriaPublica');

const {
  construirModeloCreencias,
  esEmisorElegibleSenalRapidaEnMemoria
} = require('../bot-engine/modeloCreencias');

const { generarDeterminizacion } = require('../bot-engine/determinizador');
const { construirContextoBot } = require('../bot-engine/contextoBot');
const { evaluarTacticaNivel6 } = require('../bot-engine/evaluadorNivel6');
const {
  seleccionarDesempateParejaHumana
} = require('../bot-engine/evaluadorNivel7');

const {
  cargarConfigDefecto,
  crearContextoServidorNivel7,
  esContextoServidorNivel7Valido,
  crearBotDecisionService
} = require('../bot-engine/botDecisionService');

const {
  construirPayloadEjecutivo,
  consultarGeminiNivel6
} = require('../bot-engine/geminiStrategist');

const {
  crearSesionBotsAvanzados,
  calcularRitmoTurnoBotMs
} = require('../bot-engine/sesionBotsAvanzados');

const {
  guardarRondaEnPartida,
  cargarPartidaGuardada,
  eliminarPartidaGuardada,
  construirReplayCanonicoDeRonda
} = require('../bot-engine/persistenciaBots');

const {
  reconstruirEstadoHastaPaso,
  auditarRondaMonteCarlo
} = require('../bot-engine/auditorPartida');

const {
  obtenerDB,
  inicializarEsquema,
  cerrarDB
} = require('../db/sqlite');
const { crearInvitacion } = require('../services/inviteService');
const {
  obtenerEstadoGeminiGuard,
  resetearEstadoGeminiGuard,
  setGeminiManual
} = require('../services/geminiGuard');
const { crearSesionGuest } = require('../bot-engine/sesionGuest');

const {
  crearSala,
  resumenSala,
  generarTicketInvitacion,
  obtenerInfoPublicaInvitacion,
  destruirSalaCompleta
} = require('../network/salas');
const { crearSesionJuego } = require('../network/sesionJuego');

const { generarEquiposTorneoIA } = require('../torneo-ia/equiposService');
const { crearTorneoIA } = require('../torneo-ia/torneoEngine');
const {
  obtenerConfigModoIA,
  crearSesionTorneoIA
} = require('../torneo-ia/sesionTorneoIA');

const { listarJugadasValidas } = require('../core/reglasDomino');

const pruebas = [];

function test(nombre, fn) {
  pruebas.push({ nombre, fn });
}

function crearRngDeterminista(seedInicial = 676767) {
  let seed = seedInicial;
  return () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
}

function crearTodosBotsNivel(nivel) {
  return [
    { id: 'J0', nombre: 'Bot_Sur', equipo: 'A', asiento: 0, esBot: true, nivelBot: nivel },
    { id: 'J1', nombre: 'Bot_Este', equipo: 'B', asiento: 1, esBot: true, nivelBot: nivel },
    { id: 'J2', nombre: 'Bot_Norte', equipo: 'A', asiento: 2, esBot: true, nivelBot: nivel },
    { id: 'J3', nombre: 'Bot_Oeste', equipo: 'B', asiento: 3, esBot: true, nivelBot: nivel }
  ];
}

function crearMesaConHumanoYNivel(nivel) {
  return [
    { id: 'J0', nombre: 'Humano', equipo: 'A', asiento: 0, esBot: false, nivelBot: null },
    { id: 'J1', nombre: 'Bot_Este', equipo: 'B', asiento: 1, esBot: true, nivelBot: nivel },
    { id: 'J2', nombre: 'Bot_Comp', equipo: 'A', asiento: 2, esBot: true, nivelBot: nivel },
    { id: 'J3', nombre: 'Bot_Oeste', equipo: 'B', asiento: 3, esBot: true, nivelBot: nivel }
  ];
}

function poblarTableroDesdeOcultas(mem, manoBot, ocultas, extremos, ultimoEnExtremo) {
  const excluidas = new Set([...manoBot, ...ocultas].map(claveFicha));
  const enMesa = MAZO_COMPLETO.filter((f) => !excluidas.has(claveFicha(f)));

  mem.tablero.fichasJugadas = enMesa.map((f) => ({ left: f.left, right: f.right }));
  mem.tablero.clavesJugadas = enMesa.map(claveFicha);
  mem.tablero.totalFichasEnMesa = enMesa.length;
  mem.tablero.extremos = { leftValue: extremos.leftValue, rightValue: extremos.rightValue };
  mem.tablero.ultimoEnExtremo = {
    LEFT: ultimoEnExtremo.LEFT ? { ...ultimoEnExtremo.LEFT } : null,
    RIGHT: ultimoEnExtremo.RIGHT ? { ...ultimoEnExtremo.RIGHT } : null
  };

  for (let p = 0; p <= 6; p += 1) {
    mem.pintasEnMesa[p] = 0;
  }
  for (let i = 0; i < enMesa.length; i += 1) {
    const f = enMesa[i];
    mem.pintasEnMesa[f.left] += 1;
    if (f.right !== f.left) {
      mem.pintasEnMesa[f.right] += 1;
    }
  }
  const muertas = [];
  for (let p = 0; p <= 6; p += 1) {
    mem.inventarioPintas[p] = 7 - mem.pintasEnMesa[p];
    if (mem.inventarioPintas[p] === 0) {
      muertas.push(p);
    }
  }
  mem.pintasMuertas = muertas;
}

function crearMockIoSala(socketsLista = []) {
  const mapSockets = new Map();
  for (const s of socketsLista) {
    mapSockets.set(s.id, s);
  }
  return {
    of: () => ({ sockets: mapSockets }),
    sockets: {
      sockets: mapSockets,
      adapter: {
        rooms: {
          get: (roomId) => {
            const set = new Set();
            for (const [sid, sock] of mapSockets.entries()) {
              if (sock.sala_id === roomId) {
                set.add(sid);
              }
            }
            return set;
          }
        }
      }
    },
    to: (roomId) => ({
      emit: (evento, payload) => {
        for (const sock of mapSockets.values()) {
          if (sock.sala_id === roomId) {
            sock.emit(evento, payload);
          }
        }
      }
    }),
    emit: () => {}
  };
}

function crearMockDecisionServiceConSenal(nivelForzado = 6, forzarSenal = true) {
  return {
    async getMove(mem, botId, mano, perfil) {
      const ctx = construirContextoBot(mem, botId, mano, {
        requireDoubleSix: mem.meta.requireDoubleSix,
        nivelBot: nivelForzado,
        esHumano: false
      });
      const cand = ctx.candidatas[0];
      if (!cand) {
        return {
          pasar: true,
          tile: null,
          senalRapida: false,
          decisionMeta: { nivel: nivelForzado, origen: 'sin_jugadas', usoGemini: false }
        };
      }
      const emitir = Boolean((nivelForzado === 5 || nivelForzado === 6) && forzarSenal);
      return {
        pasar: false,
        tile: cand.tile,
        extreme: cand.extreme,
        senalRapida: emitir,
        decisionMeta: {
          nivel: nivelForzado,
          origen: nivelForzado === 7 ? 'n7_solver_acotado' : 'n6_consenso',
          motivo: 'Mock de prueba Fase 6',
          tiempoMs: 5,
          rankingMC: [],
          respuestaGemini: null,
          usoGemini: false,
          ...(nivelForzado === 7
            ? {
                repartoRealDisponible: true,
                n7Resumen: {
                  profundidadAlcanzada: 4,
                  esExacto: false,
                  nodosEvaluados: 120
                }
              }
            : {})
        }
      };
    },
    async evaluarTurnoHumanoMC() {
      return { ok: true, sinJugadas: true, rankingMC: [] };
    }
  };
}

console.log('=== Pruebas Niveles N6 (Leyenda) y N7 (Dios — Rayos X) — Fase 6 ===');

// 1. Catálogo único, configuración N6/N7 y compuertas de canal
test('1. Catálogo único, config N6/N7 y compuertas estrictas por canal', () => {
  assert.strictEqual(NIVEL_DEFECTO, 5);
  assert.deepStrictEqual(
    CATALOGO_NIVELES_BOT.map((item) => item.etiqueta),
    [
      'N1: Básico',
      'N2: Táctico',
      'N3: Estratega',
      'N4: Experto',
      'N5: Gran Maestro',
      'N6: Leyenda',
      'N7: Dios (Rayos X)'
    ]
  );

  for (const item of CATALOGO_NIVELES_BOT) {
    assert.strictEqual(item.esRayosX, item.nivel === 7);
    assert.strictEqual(item.usaSenalRapida, item.nivel >= 4 && item.nivel <= 7);
  }

  for (const canal of [CANALES_BOTS.BOTS_IA, CANALES_BOTS.HUMANO, CANALES_BOTS.TORNEO_IA, CANALES_BOTS.GUEST]) {
    for (let nivel = 1; nivel <= 6; nivel += 1) {
      const res = validarNivelParaCanal(nivel, canal);
      assert.strictEqual(res.ok, true, `N${nivel} debe permitirse en ${canal}`);
      assert.strictEqual(res.nivel, nivel);
    }
  }

  const n7BotsIA = validarNivelParaCanal(7, CANALES_BOTS.BOTS_IA);
  assert.strictEqual(n7BotsIA.ok, true);
  assert.strictEqual(n7BotsIA.requiereAvisoRayosX, false);

  const n7Humano = validarNivelParaCanal('N7', CANALES_BOTS.HUMANO);
  assert.strictEqual(n7Humano.ok, true);
  assert.strictEqual(n7Humano.requiereAvisoRayosX, true);

  for (const canalBloqueado of [CANALES_BOTS.TORNEO_IA, CANALES_BOTS.GUEST]) {
    const resBloqueado = validarNivelParaCanal(7, canalBloqueado);
    assert.strictEqual(resBloqueado.ok, false);
    assert.strictEqual(resBloqueado.code, 'BOT_LEVEL_NOT_ALLOWED');
    assert.deepStrictEqual(
      obtenerCatalogoParaCanal(canalBloqueado).map((i) => i.nivel),
      [1, 2, 3, 4, 5, 6]
    );
  }

  const cfg = cargarConfigDefecto();
  assert.strictEqual(cfg.nivel6.timeoutTotalMs, 1500);
  assert.strictEqual(cfg.nivel6.maxFichasOcultasPimcSolver, 14);
  assert.strictEqual(cfg.nivel7.timeoutTotalMs, 700);
  assert.strictEqual(cfg.nivel7.usaMonteCarlo, false);
  assert.strictEqual(cfg.nivel7.usaGemini, false);
  assert.strictEqual(cfg.nivel7.usaSenalRapida, true);
  assert.deepStrictEqual(cfg.nivel7.ritmoConstanteMs, { min: 2500, max: 3500 });
});

// 2. Deducción Sudoku Capa A a punto fijo y compuerta estricta de `+`
test('2. Sudoku Capa A a punto fijo (pinta cerrada + cascada) y compuerta emisor `+`', () => {
  const mem = crearMemoriaPublica({
    nivelBotsMesa: 6,
    usarSenalRapida: true,
    jugadores: crearTodosBotsNivel(6)
  });
  registrarInicioMano(mem, { manoNumero: 2, salidorId: 'J0', requireDoubleSix: false });

  const manoJ0 = [
    { left: 4, right: 2 },
    { left: 3, right: 1 }
  ];
  const ocultas = [
    { left: 6, right: 5 },
    { left: 6, right: 2 },
    { left: 5, right: 4 },
    { left: 3, right: 0 },
    { left: 2, right: 1 }
  ];
  poblarTableroDesdeOcultas(
    mem,
    manoJ0,
    ocultas,
    { leftValue: 4, rightValue: 3 },
    { LEFT: { left: 4, right: 4 }, RIGHT: { left: 3, right: 3 } }
  );

  mem.jugadores.J0.fichasEnMano = 2;
  mem.jugadores.J1.fichasEnMano = 2;
  mem.jugadores.J2.fichasEnMano = 2;
  mem.jugadores.J3.fichasEnMano = 1;
  mem.jugadores.J1.fallasConfirmadas = [6];
  mem.jugadores.J3.fallasSenalRapida = [6];

  const creencias = construirModeloCreencias(mem, 'J0', manoJ0, {
    nivelBot: 6,
    modoSudoku: true
  });

  assert.strictEqual(creencias.consistente, true);
  assert.strictEqual(creencias.pintasExclusivas100[6], 'J2');
  const detectadasJ2 = (creencias.fichasDetectadas100.J2 || []).map(claveFicha).sort();
  assert.deepStrictEqual(detectadasJ2, ['6-2', '6-5']);
  assert.strictEqual(creencias.dominiosPorClave['5-4'].includes('J2'), false);
  assert.strictEqual(creencias.dominiosPorClave['3-0'].includes('J2'), false);
  assert.strictEqual(creencias.dominiosPorClave['2-1'].includes('J2'), false);
  assert.strictEqual(creencias.resumenSudoku.activo, true);
  assert.strictEqual(creencias.resumenSudoku.puntoFijoAlcanzado, true);

  // Compuerta estricta: `+` activo solo con usarSenalRapida=true en N4–N7; N1–N3 jamás emiten.
  const memCompuerta = crearMemoriaPublica({
    nivelBotsMesa: 6,
    usarSenalRapida: true,
    jugadores: [
      { id: 'J0', nombre: 'Humano', equipo: 'A', asiento: 0, esBot: false, nivelBot: null },
      { id: 'J1', nombre: 'BotN3', equipo: 'B', asiento: 1, esBot: true, nivelBot: 3 },
      { id: 'J2', nombre: 'BotN7', equipo: 'A', asiento: 2, esBot: true, nivelBot: 7 },
      { id: 'J3', nombre: 'BotN6', equipo: 'B', asiento: 3, esBot: true, nivelBot: 6 }
    ]
  });
  registrarInicioMano(memCompuerta, { manoNumero: 1, salidorId: 'J1', requireDoubleSix: false });
  registrarJugada(memCompuerta, { jugadorId: 'J1', ficha: { left: 6, right: 4 }, extremo: 'CENTER', senalRapida: true });
  registrarJugada(memCompuerta, { jugadorId: 'J2', ficha: { left: 4, right: 2 }, extremo: 'RIGHT', senalRapida: true });
  registrarJugada(memCompuerta, { jugadorId: 'J0', ficha: { left: 6, right: 5 }, extremo: 'LEFT', senalRapida: true });
  registrarJugada(memCompuerta, { jugadorId: 'J3', ficha: { left: 5, right: 1 }, extremo: 'LEFT', senalRapida: true });

  assert.strictEqual(esEmisorElegibleSenalRapidaEnMemoria(memCompuerta, 'J0'), true);
  assert.strictEqual(esEmisorElegibleSenalRapidaEnMemoria(memCompuerta, 'J1'), false);
  assert.strictEqual(esEmisorElegibleSenalRapidaEnMemoria(memCompuerta, 'J2'), true);
  assert.strictEqual(esEmisorElegibleSenalRapidaEnMemoria(memCompuerta, 'J3'), true);

  const crCompuerta = construirModeloCreencias(memCompuerta, 'J2', [{ left: 1, right: 0 }, { left: 2, right: 0 }], {
    nivelBot: 6,
    usarSenalRapida: true,
    modoSudoku: true
  });
  assert.strictEqual(crCompuerta.fallasExtendidas100.J0.includes(6), true);
  assert.strictEqual(crCompuerta.fallasExtendidas100.J1.includes(6), false);
  assert.strictEqual(crCompuerta.fallasExtendidas100.J3.includes(5), true);
});

// 3. Libro de Aperturas Venezolano estrictamente en Capa B
test('3. Libro de Aperturas N6 actúa solo en Capa B y nunca deja sin mundos a determinizador', () => {
  const mem = crearMemoriaPublica({
    nivelBotsMesa: 6,
    jugadores: crearMesaConHumanoYNivel(6)
  });
  registrarInicioMano(mem, { manoNumero: 2, salidorId: 'J0', requireDoubleSix: false });
  // Humano sale con doble bajo [2|2] (atípico si tiene [6|6], permitido en Capa A)
  registrarJugada(mem, { jugadorId: 'J0', ficha: { left: 2, right: 2 }, extremo: 'CENTER' });
  // J1 abre pinta nueva 5 y J2 abre pinta nueva 6 (todas fichas únicas y legales)
  registrarJugada(mem, { jugadorId: 'J1', ficha: { left: 2, right: 5 }, extremo: 'RIGHT' });
  registrarJugada(mem, { jugadorId: 'J2', ficha: { left: 5, right: 6 }, extremo: 'RIGHT' });

  const manoJ3 = [
    { left: 2, right: 4 }, { left: 4, right: 1 }, { left: 3, right: 0 },
    { left: 1, right: 0 }, { left: 6, right: 3 }, { left: 5, right: 3 }, { left: 4, right: 0 }
  ];
  const cr = construirModeloCreencias(mem, 'J3', manoJ3, {
    nivelBot: 6,
    modoSudoku: true,
    usarLibroAperturas: true,
    turnosLibroAperturas: 4
  });

  assert.strictEqual(cr.consistente, true);
  assert.strictEqual(cr.resumenProbabilistico.libroAperturas.activo, true);
  assert.ok(cr.resumenProbabilistico.libroAperturas.eventosEvaluados >= 2);
  assert.ok(cr.resumenProbabilistico.libroAperturas.patrones.length >= 2);
  assert.ok(cr.pesosPorJugador.J0['6-6'] < 1.0, 'Peso Capa B de [6|6] debe bajar para salidor con [2|2]');
  assert.strictEqual(
    cr.dominiosPorClave['6-6'].includes('J0'),
    true,
    'Capa A jamás debe prohibir [6|6] al salidor por libro de aperturas'
  );

  // Aunque el humano tuviera [6|6] en realidad, el determinizador genera mundos sin atascarse
  const ocultas = Object.keys(cr.dominiosPorClave).map((clave) => {
    const [a, b] = clave.split('-').map(Number);
    return { left: a, right: b };
  });
  const otros = [mem.jugadores.J0, mem.jugadores.J1, mem.jugadores.J2].map((j) => ({
    id: j.id,
    fichasEnMano: j.fichasEnMano,
    fallasConfirmadas: [...(j.fallasConfirmadas || [])]
  }));
  const det = generarDeterminizacion(ocultas, otros, {
    dominiosPorClave: cr.dominiosPorClave,
    pesosPorJugador: cr.pesosPorJugador,
    maxReintentos: 50,
    rng: crearRngDeterminista(1234)
  });
  assert.strictEqual(det.ok, true);
});

// 4. Juego limpio 100% en N6, señal `+`, veto de tranca y Gemini N6 independiente
test('4. N6 es 100% juego limpio, emite `+`, veta tranca insegura y Gemini N6 no ve MC', async () => {
  const mem = crearMemoriaPublica({
    nivelBotsMesa: 6,
    jugadores: crearTodosBotsNivel(6)
  });
  registrarInicioMano(mem, { manoNumero: 3, salidorId: 'J0', requireDoubleSix: false });
  registrarJugada(mem, { jugadorId: 'J0', ficha: { left: 6, right: 4 }, extremo: 'CENTER', senalRapida: false });
  registrarJugada(mem, { jugadorId: 'J1', ficha: { left: 4, right: 2 }, extremo: 'RIGHT', senalRapida: false });
  registrarJugada(mem, { jugadorId: 'J2', ficha: { left: 6, right: 1 }, extremo: 'LEFT', senalRapida: true });

  const manoJ3 = [
    { left: 2, right: 5 }, { left: 1, right: 3 }, { left: 5, right: 0 },
    { left: 4, right: 4 }, { left: 3, right: 0 }, { left: 2, right: 0 }
  ];
  const ctxA = construirContextoBot(mem, 'J3', manoJ3, { nivelBot: 6 });
  const ocultas = ctxA.fichasOcultas;
  assert.ok(ocultas.length >= 18);

  const repartoA = {
    J0: ocultas.slice(0, 6),
    J1: ocultas.slice(6, 12),
    J2: ocultas.slice(12, 18),
    J3: manoJ3
  };
  const ocultasInv = [...ocultas].reverse();
  const repartoB = {
    J0: ocultasInv.slice(0, 6),
    J1: ocultasInv.slice(6, 12),
    J2: ocultasInv.slice(12, 18),
    J3: manoJ3
  };

  const ctxSrvA = crearContextoServidorNivel7({ manosReales: repartoA, canal: CANALES_BOTS.BOTS_IA });
  const ctxSrvB = crearContextoServidorNivel7({ manosReales: repartoB, canal: CANALES_BOTS.BOTS_IA });
  const svc = crearBotDecisionService({
    consultarGeminiBot: null,
    consultarGeminiNivel4: null,
    consultarGeminiNivel5: null,
    consultarGeminiNivel6: null
  });

  const decA = await svc.getMove(mem, 'J3', manoJ3, {
    nivel: 6,
    permitirGemini: false,
    rng: crearRngDeterminista(77)
  }, ctxSrvA);
  const decB = await svc.getMove(mem, 'J3', manoJ3, {
    nivel: 6,
    permitirGemini: false,
    rng: crearRngDeterminista(77)
  }, ctxSrvB);

  assert.deepStrictEqual(decA.tile, decB.tile);
  assert.strictEqual(decA.extreme, decB.extreme);
  assert.strictEqual(decA.decisionMeta.origen, decB.decisionMeta.origen);
  assert.strictEqual(decA.decisionMeta.nivel, 6);

  // Salida obligada [6|6] único en N6 con usarSenalRapida=true -> senalRapida === true
  const mem66 = crearMemoriaPublica({ nivelBotsMesa: 6, usarSenalRapida: true, jugadores: crearTodosBotsNivel(6) });
  registrarInicioMano(mem66, { manoNumero: 1, salidorId: 'J0', requireDoubleSix: true });
  const manoUnico6 = [
    { left: 6, right: 6 }, { left: 5, right: 4 }, { left: 4, right: 3 },
    { left: 3, right: 2 }, { left: 2, right: 1 }, { left: 1, right: 0 }, { left: 0, right: 0 }
  ];
  const dec66 = await svc.getMove(mem66, 'J0', manoUnico6, { nivel: 6, usarSenalRapida: true, permitirGemini: false });
  assert.strictEqual(dec66.senalRapida, true);

  // Con usarSenalRapida=false (defecto), la misma salida NO emite `+`
  const dec66Off = await svc.getMove(mem66, 'J0', manoUnico6, { nivel: 6, usarSenalRapida: false, permitirGemini: false });
  assert.strictEqual(dec66Off.senalRapida, false);

  // Golpe que deja 0 de la pinta golpeada en N6 con usarSenalRapida=true -> senalRapida === true
  const memGolpe = crearMemoriaPublica({ nivelBotsMesa: 6, usarSenalRapida: true, jugadores: crearTodosBotsNivel(6) });
  registrarInicioMano(memGolpe, { manoNumero: 2, salidorId: 'J0', requireDoubleSix: false });
  registrarJugada(memGolpe, { jugadorId: 'J0', ficha: { left: 6, right: 4 }, extremo: 'CENTER' });
  const decGolpe = await svc.getMove(memGolpe, 'J1', [{ left: 6, right: 2 }, { left: 1, right: 0 }], {
    nivel: 6,
    usarSenalRapida: true,
    permitirGemini: false
  });
  assert.strictEqual(claveFicha(decGolpe.tile), '6-2');
  assert.strictEqual(decGolpe.senalRapida, true);

  // Veto de tranca insegura intacto en N6
  const memVeto = crearMemoriaPublica({ nivelBotsMesa: 6, jugadores: crearTodosBotsNivel(6) });
  registrarInicioMano(memVeto, { manoNumero: 4, salidorId: 'J0', requireDoubleSix: false });
  const manoVeto = [{ left: 0, right: 2 }, { left: 1, right: 1 }, { left: 2, right: 1 }];
  const ocultasVeto = [{ left: 6, right: 5 }, { left: 6, right: 4 }, { left: 6, right: 3 }];
  poblarTableroDesdeOcultas(
    memVeto,
    manoVeto,
    ocultasVeto,
    { leftValue: 2, rightValue: 0 },
    { LEFT: { left: 3, right: 2 }, RIGHT: { left: 4, right: 0 } }
  );
  memVeto.jugadores.J0.fichasEnMano = 3;
  memVeto.jugadores.J1.fichasEnMano = 1;
  memVeto.jugadores.J2.fichasEnMano = 2;
  memVeto.jugadores.J3.fichasEnMano = 0;

  const decVeto = await svc.getMove(memVeto, 'J0', manoVeto, { nivel: 6, permitirGemini: false });
  assert.strictEqual(claveFicha(decVeto.tile) === '2-0' && decVeto.extreme === 'LEFT', false);
  assert.ok(decVeto.decisionMeta.vetadasTranca >= 1);

  // Gemini N6: payload limpio (sin winRatePct ni evaluacionMonteCarlo) y validación de respuesta
  const tacticoN6 = evaluarTacticaNivel6(ctxA);
  const opcionesN6 = [
    { id: 'OP_1', tile: { left: 2, right: 5 }, extreme: 'RIGHT', nuevaPunta: 5, winRatePct: 80, difPuntosProm: 10, playouts: 100 },
    { id: 'OP_2', tile: { left: 1, right: 3 }, extreme: 'LEFT', nuevaPunta: 3, winRatePct: 20, difPuntosProm: -5, playouts: 100 }
  ];
  const payloadN6 = construirPayloadEjecutivo(ctxA, opcionesN6, {
    modo: 'BOT_NIVEL_6',
    incluirSenalesRapidas: true,
    resumenTacticoN6: tacticoN6.resumenParaGemini
  });
  assert.ok(payloadN6.mesa.senalesRapidasPublicas);
  assert.ok(payloadN6.mesa.resumenSudoku);
  assert.ok(payloadN6.mesa.presionPuntos);
  assert.ok(payloadN6.analisisTacticoN6);
  assert.strictEqual(payloadN6.opcionesLegales[0].winRatePct, undefined);
  assert.strictEqual(payloadN6.evaluacionMonteCarlo, undefined);

  const gemN6 = await consultarGeminiNivel6(ctxA, opcionesN6, tacticoN6.resumenParaGemini, {
    apiKey: 'test-n6',
    timeoutMs: 1000,
    fetchImpl: async () => ({
      ok: true,
      json: async () => ({
        candidates: [{
          content: {
            parts: [{
              text: JSON.stringify({
                opcionElegidaId: 'OP_1',
                ficha: '2-5',
                lado: 'der',
                confianza: 0.78,
                motivoPrincipal: 'Mantiene control táctico de pinta 5 tras señal rápida.',
                descarteAlternativa: 'Jugar [1|3] cedía control.'
              })
            }]
          }
        }]
      })
    })
  });
  assert.strictEqual(gemN6.ok, true);
  assert.strictEqual(claveFicha(gemN6.jugadaValida.tile), '5-2');
});

// 5. PIMC-Solver (<= 14 ocultas), MC filtrado (> 14), Solver puro (<= 7) y presupuesto CPU <= 1500 ms
test('5. N6 alterna MC filtrado (>14), PIMC-Solver (<=14) y Solver puro (<=7) en <= 1500 ms', async () => {
  const svc = crearBotDecisionService({
    consultarGeminiBot: null,
    consultarGeminiNivel4: null,
    consultarGeminiNivel5: null,
    consultarGeminiNivel6: null
  });

  // Caso A: 18 ocultas (> 14) -> Monte Carlo filtrado
  const memMC = crearMemoriaPublica({ nivelBotsMesa: 6, jugadores: crearTodosBotsNivel(6) });
  registrarInicioMano(memMC, { manoNumero: 1, salidorId: 'J0', requireDoubleSix: false });
  registrarJugada(memMC, { jugadorId: 'J0', ficha: { left: 6, right: 4 }, extremo: 'CENTER' });
  registrarJugada(memMC, { jugadorId: 'J1', ficha: { left: 4, right: 2 }, extremo: 'RIGHT' });
  registrarJugada(memMC, { jugadorId: 'J2', ficha: { left: 6, right: 1 }, extremo: 'LEFT' });
  const manoMC = [
    { left: 2, right: 5 }, { left: 1, right: 3 }, { left: 5, right: 0 },
    { left: 4, right: 4 }, { left: 3, right: 0 }, { left: 2, right: 0 }, { left: 6, right: 6 }
  ];
  const decMC = await svc.getMove(memMC, 'J3', manoMC, {
    nivel: 6,
    permitirGemini: false,
    rng: crearRngDeterminista(101)
  });
  assert.strictEqual(decMC.decisionMeta.nivel, 6);
  assert.ok(decMC.decisionMeta.matrizNivel6);
  assert.strictEqual(decMC.decisionMeta.fuenteSimulacion, 'monte_carlo');
  assert.ok(decMC.decisionMeta.tiempoMs <= 1500, `N6 MC tardó ${decMC.decisionMeta.tiempoMs} ms (> 1500)`);

  // Caso B: 11 ocultas (<= 14 y > 7) -> PIMC-Solver o Solver puro Sudoku
  const memPimc = crearMemoriaPublica({ nivelBotsMesa: 6, jugadores: crearTodosBotsNivel(6) });
  registrarInicioMano(memPimc, { manoNumero: 2, salidorId: 'J0', requireDoubleSix: false });
  const manoPimc = [{ left: 6, right: 4 }, { left: 5, right: 2 }, { left: 4, right: 1 }, { left: 3, right: 0 }];
  const ocultasPimc = [
    { left: 6, right: 5 }, { left: 6, right: 2 }, { left: 6, right: 1 }, { left: 6, right: 0 },
    { left: 5, right: 4 }, { left: 5, right: 3 }, { left: 5, right: 1 }, { left: 4, right: 3 },
    { left: 4, right: 2 }, { left: 3, right: 2 }, { left: 2, right: 1 }
  ];
  poblarTableroDesdeOcultas(
    memPimc,
    manoPimc,
    ocultasPimc,
    { leftValue: 6, rightValue: 0 },
    { LEFT: { left: 6, right: 3 }, RIGHT: { left: 1, right: 0 } }
  );
  memPimc.jugadores.J0.fichasEnMano = 4;
  memPimc.jugadores.J1.fichasEnMano = 4;
  memPimc.jugadores.J2.fichasEnMano = 4;
  memPimc.jugadores.J3.fichasEnMano = 3;

  const decPimc = await svc.getMove(memPimc, 'J0', manoPimc, {
    nivel: 6,
    permitirGemini: false,
    rng: crearRngDeterminista(202)
  });
  assert.strictEqual(decPimc.decisionMeta.nivel, 6);
  assert.ok(decPimc.decisionMeta.matrizNivel6);
  assert.ok(
    ['pimc_solver', 'solver_puro_sudoku', 'solver_exacto'].includes(decPimc.decisionMeta.fuenteSimulacion),
    `Fuente inesperada en 11 ocultas: ${decPimc.decisionMeta.fuenteSimulacion}`
  );
  assert.ok(decPimc.decisionMeta.tiempoMs <= 1500, `N6 PIMC tardó ${decPimc.decisionMeta.tiempoMs} ms (> 1500)`);

  // Caso C: 4 ocultas (<= 7) -> Solver puro
  const memPuro = crearMemoriaPublica({ nivelBotsMesa: 6, jugadores: crearTodosBotsNivel(6) });
  registrarInicioMano(memPuro, { manoNumero: 3, salidorId: 'J0', requireDoubleSix: false });
  const manoPuro = [{ left: 6, right: 2 }, { left: 2, right: 1 }, { left: 1, right: 0 }];
  const ocultasPuro = [
    { left: 6, right: 5 }, { left: 5, right: 2 }, { left: 4, right: 1 }, { left: 3, right: 0 }
  ];
  poblarTableroDesdeOcultas(
    memPuro,
    manoPuro,
    ocultasPuro,
    { leftValue: 6, rightValue: 0 },
    { LEFT: { left: 6, right: 3 }, RIGHT: { left: 4, right: 0 } }
  );
  memPuro.jugadores.J0.fichasEnMano = 3;
  memPuro.jugadores.J1.fichasEnMano = 2;
  memPuro.jugadores.J2.fichasEnMano = 1;
  memPuro.jugadores.J3.fichasEnMano = 1;

  const decPuro = await svc.getMove(memPuro, 'J0', manoPuro, {
    nivel: 6,
    permitirGemini: false
  });
  assert.ok(
    ['solver_exacto', 'solver_puro_sudoku'].includes(decPuro.decisionMeta.fuenteSimulacion),
    `Fuente inesperada en 4 ocultas: ${decPuro.decisionMeta.fuenteSimulacion}`
  );
  assert.ok(decPuro.decisionMeta.tiempoMs <= 1500, `N6 Solver puro tardó ${decPuro.decisionMeta.tiempoMs} ms (> 1500)`);
});

// 6. Motor N7 (Rayos X) con reparto real, 0 MC, 0 Gemini, 0 +, ritmo 2.5-3.5s, pareja humana y <= 700 ms
test('6. N7 usa reparto real, 0 MC, 0 Gemini, 0 `+`, ritmo 2.5-3.5s, pareja humana y <= 700 ms', async () => {
  assert.strictEqual(
    esContextoServidorNivel7Valido(crearContextoServidorNivel7({ manosReales: { J0: [] }, canal: CANALES_BOTS.BOTS_IA })),
    true
  );
  assert.strictEqual(
    esContextoServidorNivel7Valido(crearContextoServidorNivel7({ manosReales: { J0: [] }, canal: CANALES_BOTS.HUMANO })),
    true
  );
  assert.strictEqual(crearContextoServidorNivel7({ manosReales: { J0: [] }, canal: CANALES_BOTS.TORNEO_IA }), null);
  assert.strictEqual(crearContextoServidorNivel7({ manosReales: { J0: [] }, canal: CANALES_BOTS.GUEST }), null);

  let mcCalls = 0;
  let geminiCalls = 0;
  const spyMC = async () => {
    mcCalls += 1;
    throw new Error('N7 jamás debe invocar Monte Carlo');
  };
  const spyGem = async () => {
    geminiCalls += 1;
    throw new Error('N7 jamás debe invocar Gemini');
  };
  const svc = crearBotDecisionService({
    evaluarMCN4: spyMC,
    evaluarMCN5: spyMC,
    evaluarMCN6: spyMC,
    consultarGeminiBot: spyGem,
    consultarGeminiNivel4: spyGem,
    consultarGeminiNivel5: spyGem,
    consultarGeminiNivel6: spyGem
  });

  // Dos mundos reales distintos bajo la misma MemoriaPublica donde la mejor jugada cambia
  const mem = crearMemoriaPublica({ nivelBotsMesa: 7, jugadores: crearTodosBotsNivel(7) });
  registrarInicioMano(mem, { manoNumero: 2, salidorId: 'J0', requireDoubleSix: false });
  const manoJ0 = [{ left: 5, right: 2 }, { left: 4, right: 1 }];
  const ocultas = [{ left: 6, right: 6 }, { left: 2, right: 2 }, { left: 1, right: 1 }];
  poblarTableroDesdeOcultas(
    mem,
    manoJ0,
    ocultas,
    { leftValue: 5, rightValue: 4 },
    { LEFT: { left: 5, right: 0 }, RIGHT: { left: 4, right: 0 } }
  );
  mem.jugadores.J0.fichasEnMano = 2;
  mem.jugadores.J1.fichasEnMano = 1;
  mem.jugadores.J2.fichasEnMano = 1;
  mem.jugadores.J3.fichasEnMano = 1;

  // Mundo 1: J1 tiene [1|1] (si J0 juega [4|1], J1 domina y nos deja [5|2] = 7 pips); si juega [5|2], J2 domina [2|2] y ganamos.
  const reparto1 = {
    J0: manoJ0,
    J1: [{ left: 1, right: 1 }],
    J2: [{ left: 2, right: 2 }],
    J3: [{ left: 6, right: 6 }]
  };
  // Mundo 2: J1 tiene [2|2] y J2 tiene [1|1] -> ahora conviene [4|1] para que domine J2 y no J1.
  const reparto2 = {
    J0: manoJ0,
    J1: [{ left: 2, right: 2 }],
    J2: [{ left: 1, right: 1 }],
    J3: [{ left: 6, right: 6 }]
  };

  const dec1 = await svc.getMove(mem, 'J0', manoJ0, { nivel: 7 }, crearContextoServidorNivel7({
    manosReales: reparto1,
    canal: CANALES_BOTS.BOTS_IA
  }));
  const dec2 = await svc.getMove(mem, 'J0', manoJ0, { nivel: 7 }, crearContextoServidorNivel7({
    manosReales: reparto2,
    canal: CANALES_BOTS.BOTS_IA
  }));

  assert.strictEqual(claveFicha(dec1.tile), '5-2');
  assert.strictEqual(claveFicha(dec2.tile), '4-1');
  assert.strictEqual(dec1.decisionMeta.repartoRealDisponible, true);
  assert.strictEqual(dec1.decisionMeta.fuenteSimulacion, 'solver_n7');
  assert.strictEqual(dec1.decisionMeta.rankingMC.length, 0);
  assert.strictEqual(dec1.decisionMeta.usoGemini, false);
  assert.strictEqual(typeof dec1.senalRapida, 'boolean');
  assert.strictEqual(typeof dec2.senalRapida, 'boolean');
  assert.ok(dec1.decisionMeta.tiempoMs <= 700, `N7 tardó ${dec1.decisionMeta.tiempoMs} ms (> 700)`);
  assert.ok(dec2.decisionMeta.tiempoMs <= 700, `N7 tardó ${dec2.decisionMeta.tiempoMs} ms (> 700)`);

  // Salida obligada [6|6] único en N7 con usarSenalRapida=true SÍ emite `+`; por defecto OFF es false
  const mem66 = crearMemoriaPublica({ nivelBotsMesa: 7, usarSenalRapida: true, jugadores: crearTodosBotsNivel(7) });
  registrarInicioMano(mem66, { manoNumero: 1, salidorId: 'J0', requireDoubleSix: true });
  const dec66 = await svc.getMove(
    mem66,
    'J0',
    [{ left: 6, right: 6 }, { left: 5, right: 4 }, { left: 4, right: 3 }, { left: 3, right: 2 }, { left: 2, right: 1 }, { left: 1, right: 0 }, { left: 0, right: 0 }],
    { nivel: 7, usarSenalRapida: true }
  );
  assert.strictEqual(dec66.senalRapida, true);
  const dec66Off = await svc.getMove(
    mem66,
    'J0',
    [{ left: 6, right: 6 }, { left: 5, right: 4 }, { left: 4, right: 3 }, { left: 3, right: 2 }, { left: 2, right: 1 }, { left: 1, right: 0 }, { left: 0, right: 0 }],
    { nivel: 7, usarSenalRapida: false }
  );
  assert.strictEqual(dec66Off.senalRapida, false);

  // Fallback seguro sin contextoServidorInterno
  const decSinReparto = await svc.getMove(mem, 'J0', manoJ0, { nivel: 7 }, null);
  assert.strictEqual(decSinReparto.decisionMeta.origen, 'n7_fallback_sin_reparto');
  assert.strictEqual(decSinReparto.decisionMeta.repartoRealDisponible, false);

  // Posición temprana compleja (21 ocultas) dentro de presupuesto <= 700 ms
  const memTemprana = crearMemoriaPublica({ nivelBotsMesa: 7, jugadores: crearMesaConHumanoYNivel(7) });
  registrarInicioMano(memTemprana, { manoNumero: 2, salidorId: 'J0', requireDoubleSix: false });
  registrarJugada(memTemprana, { jugadorId: 'J0', ficha: { left: 6, right: 4 }, extremo: 'CENTER' });
  const mazoRest = MAZO_COMPLETO.filter((f) => claveFicha(f) !== '6-4');
  const manoJ1 = mazoRest.slice(0, 7);
  const manoJ2 = mazoRest.slice(7, 14);
  const manoJ3 = mazoRest.slice(14, 21);
  const manoJ0Rest = mazoRest.slice(21, 27);
  memTemprana.jugadores.J0.fichasEnMano = 6;
  memTemprana.jugadores.J1.fichasEnMano = 7;
  memTemprana.jugadores.J2.fichasEnMano = 7;
  memTemprana.jugadores.J3.fichasEnMano = 7;
  const decTemprana = await svc.getMove(memTemprana, 'J1', manoJ1, { nivel: 7 }, crearContextoServidorNivel7({
    manosReales: { J0: manoJ0Rest, J1: manoJ1, J2: manoJ2, J3: manoJ3 },
    canal: CANALES_BOTS.BOTS_IA
  }));
  assert.strictEqual(decTemprana.decisionMeta.fuenteSimulacion, 'solver_n7');
  assert.ok(decTemprana.decisionMeta.n7Resumen.profundidadAlcanzada >= 1);
  assert.ok(decTemprana.decisionMeta.tiempoMs <= 700, `N7 temprana tardó ${decTemprana.decisionMeta.tiempoMs} ms (> 700)`);
  assert.strictEqual(mcCalls, 0);
  assert.strictEqual(geminiCalls, 0);

  // Ritmo N7 con señal `+` activa (2.0-3.5 s rápida, 5.5-7.5 s normal) y OFF (uniforme 4.0-5.5 s)
  const cfg = cargarConfigDefecto();
  const rMin = calcularRitmoTurnoBotMs(cfg, false, () => 0, { nivel: 7, senalRapida: true, usarSenalRapida: true });
  const rMax = calcularRitmoTurnoBotMs(cfg, false, () => 0.9999, { nivel: 7, senalRapida: true, usarSenalRapida: true });
  assert.strictEqual(rMin.objetivoMs, 2000);
  assert.strictEqual(rMax.objetivoMs, 3500);
  assert.strictEqual(rMin.esRapido, true);
  const rNormMin = calcularRitmoTurnoBotMs(cfg, false, () => 0, { nivel: 7, senalRapida: false, usarSenalRapida: true });
  const rNormMax = calcularRitmoTurnoBotMs(cfg, false, () => 0.9999, { nivel: 7, senalRapida: false, usarSenalRapida: true });
  assert.strictEqual(rNormMin.objetivoMs, 5500);
  assert.strictEqual(rNormMax.objetivoMs, 7500);
  assert.strictEqual(rNormMin.esRapido, false);
  const rOffMin = calcularRitmoTurnoBotMs(cfg, false, () => 0, { nivel: 7, senalRapida: true, usarSenalRapida: false });
  assert.strictEqual(rOffMin.objetivoMs, 4000);
  assert.strictEqual(rOffMin.esRapido, false);

  // Desempate legible para pareja humana (<= 2 pips)
  const resultadosEmpate = [
    {
      candidata: { tile: { left: 6, right: 1 }, extreme: 'LEFT', mataPintaActivaCompanero: true, cuadraAPintaCompanero: false, apoyaCompanero: false },
      esExacto: true, ganoNuestroEquipo: true, empate: false, cierra100Nosotros: false, cierra100Rivales: false, difPuntos: 12, valor: 10120
    },
    {
      candidata: { tile: { left: 4, right: 4 }, extreme: 'RIGHT', mataPintaActivaCompanero: false, cuadraAPintaCompanero: true, apoyaCompanero: true },
      esExacto: true, ganoNuestroEquipo: true, empate: false, cierra100Nosotros: false, cierra100Rivales: false, difPuntos: 10, valor: 10100
    }
  ];
  const desempate = seleccionarDesempateParejaHumana(
    resultadosEmpate,
    { esTableroVacio: false, roles: { companero: { esBot: false } }, alertaRivalUnaFicha: null, rolMano: { miEquipoEsMano: true } },
    null,
    2,
    { companeroEsHumano: true }
  );
  assert.strictEqual(desempate.desempateParejaHumanaAplicado, true);
  assert.strictEqual(claveFicha(desempate.elegida.candidata.tile), '4-4');
});

// 7. Bloqueo backend de N7 en TORNEO_IA y GUEST (y soporte N6)
test('7. Backend bloquea N7 en TORNEO_IA y GUEST y permite N6', async () => {
  const eq = await generarEquiposTorneoIA({ nombreHumano: 'William', usarGemini: false });
  assert.throws(
    () => crearTorneoIA({ name: 'Torneo N7', teams: eq.teams, source: eq.source, preserveOrder: true, nivelBotsVivo: 7 }),
    (err) => err && err.code === 'BOT_LEVEL_NOT_ALLOWED'
  );
  assert.throws(
    () => obtenerConfigModoIA('HUMAN_VS_BOTS', 7),
    (err) => err && err.code === 'BOT_LEVEL_NOT_ALLOWED'
  );
  assert.throws(
    () => obtenerConfigModoIA('BOTS_VISIBLE', 'N7'),
    (err) => err && err.code === 'BOT_LEVEL_NOT_ALLOWED'
  );

  const torneoN6 = crearTorneoIA({
    name: 'Torneo N6',
    teams: eq.teams,
    source: eq.source,
    preserveOrder: true,
    nivelBotsVivo: 6
  });
  assert.strictEqual(torneoN6.meta.nivelBotsVivo, 6);
  assert.strictEqual(torneoN6.meta.botLevelVivo, 'N6');
  assert.strictEqual(obtenerConfigModoIA('HUMAN_VS_BOTS', 6).botLevel, 'N6');

  assert.throws(
    () => crearSesionTorneoIA({
      torneoId: torneoN6.id,
      match: { matchId: 'F1_A_R1_M1', phase: 1, round: 1, groupId: 'A' },
      teamA: torneoN6.teams[0],
      teamB: torneoN6.teams[1],
      executionMode: 'HUMAN_VS_BOTS',
      nivelBots: 7,
      sinTiemposAnimacion: true
    }),
    (err) => err && err.code === 'BOT_LEVEL_NOT_ALLOWED'
  );

  const dbPath = path.join(__dirname, '..', 'data', `test_f6_guest_${process.pid}.db`);
  let sesionN6 = null;
  try {
    const db = obtenerDB(dbPath);
    inicializarEsquema(db);
    resetearEstadoGeminiGuard(db);
    setGeminiManual(true, { actor: 'test', dbOpcional: db });

    const inv = crearInvitacion({ label: 'Guest F6', maxUses: 5, expiresInHours: 4 }, db);
    assert.throws(
      () => crearSesionGuest({
        inviteToken: inv.invite.token,
        inviteId: inv.invite.id,
        attemptId: 0,
        nickname: 'InvitadoN7',
        nivelBots: 7,
        dbOpcional: db,
        sinTiemposAnimacion: true
      }),
      (err) => err && err.code === 'BOT_LEVEL_NOT_ALLOWED'
    );

    sesionN6 = crearSesionGuest({
      inviteToken: inv.invite.token,
      inviteId: inv.invite.id,
      attemptId: 0,
      nickname: 'InvitadoN6',
      nivelBots: 6,
      dbOpcional: db,
      sinTiemposAnimacion: true,
      decisionService: crearMockDecisionServiceConSenal(6, true)
    });
    sesionN6.iniciarPartida();
    assert.strictEqual(sesionN6.nivelBots, 6);
    assert.strictEqual(obtenerEstadoGeminiGuard(db).activeSlots, 1);
  } finally {
    if (sesionN6) sesionN6.stop();
    resetearEstadoGeminiGuard();
    cerrarDB();
    for (const sufijo of ['', '-wal', '-shm']) {
      const ruta = `${dbPath}${sufijo}`;
      if (fs.existsSync(ruta)) {
        try { fs.unlinkSync(ruta); } catch { /* noop */ }
      }
    }
  }
});

// 8. Anti-spoiler N7 con gameOver === false y persistencia/auditoría N6/N7
test('8. Anti-spoiler N7 en vivo y persistencia/auditoría N6 (con `+`) y N7 (sin `+` ni fuga)', async () => {
  const estados = [];
  const sesion = crearSesionBotsAvanzados({
    sessionId: 'test_f6_n7_antispoiler',
    nombreHumano: 'Wilmer',
    nivelBots: 7,
    decisionService: crearMockDecisionServiceConSenal(7, true),
    sinTiemposAnimacion: true,
    sinPersistencia: true,
    emitir: (ev, data) => {
      if (ev === 'bots_ia_gameState') estados.push(data);
    }
  });

  try {
    sesion.iniciarPartida();
    sesion.setVerFichasBots(true);
    sesion.setModoEntrenamiento(true);

    for (let i = 0; i < 4; i += 1) {
      await new Promise((r) => setTimeout(r, 15));
      const estPaso = sesion.obtenerEstadoParaCliente();
      if (!estPaso || estPaso.gameOver) break;
      if (estPaso.currentTurn === 'HUMANO_IA') {
        const legales = listarJugadasValidas(estPaso, 'HUMANO_IA');
        if (legales.length > 0) {
          sesion.jugarHumano(legales[0].tile, legales[0].extreme);
        } else {
          sesion.pasarHumano();
        }
        break;
      }
    }

    const est = sesion.obtenerEstadoParaCliente();
    assert.ok(est);
    assert.strictEqual(est.botsIaMeta.nivelBots, 7);
    assert.strictEqual(est.botsIaMeta.verFichasBots, false);
    assert.strictEqual(est.botsIaMeta.modoEntrenamiento, false);

    if (!est.gameOver) {
      for (const botId of ['BOT_IA_ESTE', 'BOT_IA_COMPANERO', 'BOT_IA_OESTE']) {
        for (const f of est.hands[botId]) {
          assert.strictEqual(f.masked, true);
          assert.strictEqual(f.left, null);
          assert.strictEqual(f.right, null);
        }
      }

      const hist = sesion.obtenerHistorialFiltrado();
      for (const entry of hist) {
        if (!entry.esHumano && entry.origen !== 'obligada' && entry.origen !== 'paso') {
          assert.strictEqual(entry.ocultoPorAntiSpoiler, true);
          assert.strictEqual(entry.n7Resumen, null);
          assert.strictEqual(entry.rankingMC.length, 0);
          assert.strictEqual(entry.creenciasResumen, null);
        }
      }

      const audVivo = await sesion.auditarRondaSesion(null, { enVivo: true });
      assert.strictEqual(audVivo.ok, false);
      assert.strictEqual(audVivo.bloqueadoPorNivel7, true);

      if (est.currentTurn === 'HUMANO_IA') {
        const coach = await sesion.consultarCoachHumanoMC();
        assert.strictEqual(coach.ok, true);
      }
    }
  } finally {
    sesion.stop();
  }

  // Persistencia y auditoría N6 (preserva `+`) y N7 (omite `+` y `manosReales`)
  const idN6 = `test_f6_persist_n6_${process.pid}`;
  const idN7 = `test_f6_persist_n7_${process.pid}`;
  try {
    const jugadoresBase = [
      { id: 'J0', nombre: 'Humano', silla: 0, equipo: 'A', esBot: false, nivel: null, fichasIniciales: [{ left: 6, right: 4 }, { left: 5, right: 3 }, { left: 4, right: 2 }, { left: 3, right: 1 }, { left: 2, right: 0 }, { left: 1, right: 0 }, { left: 0, right: 0 }] },
      { id: 'J1', nombre: 'Bot1', silla: 1, equipo: 'B', esBot: true, nivel: 6, fichasIniciales: [{ left: 6, right: 6 }, { left: 5, right: 5 }, { left: 4, right: 4 }, { left: 3, right: 3 }, { left: 2, right: 2 }, { left: 1, right: 1 }, { left: 5, right: 4 }] },
      { id: 'J2', nombre: 'Bot2', silla: 2, equipo: 'A', esBot: true, nivel: 6, fichasIniciales: [{ left: 6, right: 5 }, { left: 6, right: 3 }, { left: 6, right: 2 }, { left: 6, right: 1 }, { left: 6, right: 0 }, { left: 5, right: 2 }, { left: 4, right: 3 }] },
      { id: 'J3', nombre: 'Bot3', silla: 3, equipo: 'B', esBot: true, nivel: 6, fichasIniciales: [{ left: 5, right: 1 }, { left: 5, right: 0 }, { left: 4, right: 1 }, { left: 4, right: 0 }, { left: 3, right: 2 }, { left: 3, right: 0 }, { left: 2, right: 1 }] }
    ];

    const rondaN6 = {
      roundNumber: 1,
      nivelBots: 6,
      usarSenalRapida: true,
      salidorId: 'J1',
      requireDoubleSix: true,
      jugadores: jugadoresBase,
      acciones: [
        { paso: 1, jugadorId: 'J1', tipo: 'jugar', ficha: { left: 6, right: 6 }, extremo: 'CENTER', senalRapida: true },
        { paso: 2, jugadorId: 'J2', tipo: 'jugar', ficha: { left: 6, right: 5 }, extremo: 'LEFT', senalRapida: false }
      ]
    };
    guardarRondaEnPartida(idN6, { nombreHumano: 'Wilmer', nivelBots: 6, usarSenalRapida: true }, rondaN6);
    const cargadaN6 = cargarPartidaGuardada(idN6);
    assert.strictEqual(cargadaN6.usarSenalRapida, true);
    assert.strictEqual(cargadaN6.rondas[0].usarSenalRapida, true);
    assert.strictEqual(cargadaN6.rondas[0].acciones[0].senalRapida, true);
    assert.strictEqual(construirReplayCanonicoDeRonda(cargadaN6.rondas[0]).acciones[0].senalRapida, true);
    const reconN6 = reconstruirEstadoHastaPaso(cargadaN6.rondas[0], 2);
    assert.deepStrictEqual(reconN6.memoria.jugadores.J1.fallasSenalRapida, [6]);

    const rondaN7 = {
      roundNumber: 1,
      nivelBots: 7,
      usarSenalRapida: true,
      salidorId: 'J1',
      requireDoubleSix: true,
      jugadores: jugadoresBase.map((j) => ({ ...j, nivel: j.esBot ? 7 : null })),
      acciones: [
        { paso: 1, jugadorId: 'J1', tipo: 'jugar', ficha: { left: 6, right: 6 }, extremo: 'CENTER', senalRapida: true },
        { paso: 2, jugadorId: 'J2', tipo: 'jugar', ficha: { left: 6, right: 5 }, extremo: 'LEFT', senalRapida: false }
      ],
      historialDecisiones: [
        { turno: 1, jugadorId: 'J1', origen: 'n7_solver_acotado', manosReales: { J0: [{ left: 6, right: 4 }] } }
      ]
    };
    guardarRondaEnPartida(idN7, { nombreHumano: 'Wilmer', nivelBots: 7, usarSenalRapida: true }, rondaN7);
    const cargadaN7 = cargarPartidaGuardada(idN7);
    assert.strictEqual(cargadaN7.esRayosX, true);
    assert.strictEqual(cargadaN7.rondas[0].esRayosX, true);
    assert.strictEqual(cargadaN7.rondas[0].acciones[0].senalRapida, true);
    assert.strictEqual(Object.prototype.hasOwnProperty.call(cargadaN7.rondas[0].historialDecisiones[0], 'manosReales'), false);

    const audN7 = await auditarRondaMonteCarlo(cargadaN7.rondas[0], { playoutsPorOpcion: 20, timeoutPorTurnoMs: 250 });
    assert.strictEqual(audN7.ok, true);
  } finally {
    eliminarPartidaGuardada(idN6);
    eliminarPartidaGuardada(idN7);
  }
});

// 9. Aviso obligatorio de N7 y enmascaramiento en salas privadas HUMANO
test('9. HUMANO N7 expone aviso obligatorio, pasa contexto interno y mantiene enmascaramiento', async () => {
  const salaN7 = crearSala({
    id_usuario: 'HUM_F6',
    nombre_usuario: 'Wilmer',
    nombre_sala: 'Sala Rayos X',
    nivelBots: 7
  });
  const salaN6 = crearSala({
    id_usuario: 'HUM_F6_B',
    nombre_usuario: 'Ana',
    nombre_sala: 'Sala Leyenda',
    nivelBots: 6
  });

  const resN6 = resumenSala(salaN6);
  assert.strictEqual(resN6.requiereAvisoRayosX, false);
  assert.strictEqual(resN6.botLevel, 'N6');
  assert.strictEqual(resN6.nivelBotsEtiqueta, 'N6: Leyenda');

  const resN7 = resumenSala(salaN7);
  assert.strictEqual(resN7.nivelBots, 7);
  assert.strictEqual(resN7.botLevel, 'N7');
  assert.strictEqual(resN7.nivelBotsEtiqueta, 'N7: Dios (Rayos X)');
  assert.strictEqual(resN7.requiereAvisoRayosX, true);

  const ticketRes = generarTicketInvitacion(salaN7);
  assert.strictEqual(ticketRes.ok, true);
  const infoPublica = obtenerInfoPublicaInvitacion(salaN7.id_sala, ticketRes.ticket);
  assert.strictEqual(infoPublica.ok, true);
  assert.strictEqual(infoPublica.sala.botLevel, 'N7');
  assert.strictEqual(infoPublica.sala.requiereAvisoRayosX, true);

  salaN7.sillas[1] = { silla: 1, tipo: 'bot', nombre: 'Huracán', id: 'BOT_HURACAN', avatar: 'bot_icon', jugador: { id: 'BOT_HURACAN', nombre: 'Huracán', tipo: 'BOT', avatar: 'bot_icon' } };
  salaN7.sillas[2] = { silla: 2, tipo: 'bot', nombre: 'Tigre', id: 'BOT_TIGRE', avatar: 'bot_icon', jugador: { id: 'BOT_TIGRE', nombre: 'Tigre', tipo: 'BOT', avatar: 'bot_icon' } };
  salaN7.sillas[3] = { silla: 3, tipo: 'bot', nombre: 'Halcón', id: 'BOT_HALCON', avatar: 'bot_icon', jugador: { id: 'BOT_HALCON', nombre: 'Halcón', tipo: 'BOT', avatar: 'bot_icon' } };
  salaN7.jugadores = [
    { id: 'HUM_F6', nombre: 'Wilmer', tipo: 'HUMANO', silla: 0, avatar: 'human_icon' },
    { id: 'BOT_HURACAN', nombre: 'Huracán', tipo: 'BOT', silla: 1, avatar: 'bot_icon' },
    { id: 'BOT_TIGRE', nombre: 'Tigre', tipo: 'BOT', silla: 2, avatar: 'bot_icon' },
    { id: 'BOT_HALCON', nombre: 'Halcón', tipo: 'BOT', silla: 3, avatar: 'bot_icon' }
  ];
  salaN7.turnOrder = salaN7.jugadores.map((j) => j.id);
  salaN7.teams = {
    team1: { id: 'team1', name: 'Wilmer-Tigre', players: ['HUM_F6', 'BOT_TIGRE'], sillas: [0, 2] },
    team2: { id: 'team2', name: 'Huracán-Halcón', players: ['BOT_HURACAN', 'BOT_HALCON'], sillas: [1, 3] }
  };
  salaN7.estado = 'INICIADA';

  const emitidos = [];
  const sockH = {
    id: 'sock_f6_n7',
    tipo: 'HUMANO',
    id_usuario: 'HUM_F6',
    nombre_usuario: 'Wilmer',
    sala_id: salaN7.id_sala,
    emit: (ev, payload) => {
      if (ev === 'sala_gameState') emitidos.push(payload);
    }
  };
  const io = crearMockIoSala([sockH]);
  const llamadasSpy = [];
  const baseSpy = crearMockDecisionServiceConSenal(7, true);
  const sesion = crearSesionJuego({
    sala: salaN7,
    io,
    onFinalizar: () => {},
    sinTiemposAnimacion: true,
    decisionService: {
      async getMove(mem, botId, mano, perfil, ctxServidorInterno) {
        llamadasSpy.push({ perfil, ctxServidorInterno });
        return baseSpy.getMove(mem, botId, mano, perfil, ctxServidorInterno);
      }
    }
  });
  salaN7.sesion = sesion;

  try {
    for (let i = 0; i < 6; i += 1) {
      await new Promise((r) => setTimeout(r, 20));
      const st = sesion.getState();
      if (!st || st.gameOver) break;
      if (st.currentTurn === 'HUM_F6' && !st.turnLocked) {
        const validas = listarJugadasValidas(st, 'HUM_F6');
        if (validas.length > 0) {
          sesion.jugar(sockH, { tile: validas[0].tile, extreme: validas[0].extreme });
        } else {
          sesion.pasar(sockH);
        }
      }
    }

    assert.ok(llamadasSpy.length > 0);
    for (const call of llamadasSpy) {
      assert.strictEqual(call.perfil.nivel, 'N7');
      assert.strictEqual(call.perfil.permitirGemini, false);
      assert.strictEqual(call.perfil.maxLlamadasPorMano, 0);
      assert.strictEqual(esContextoServidorNivel7Valido(call.ctxServidorInterno), true);
    }

    assert.ok(emitidos.length > 0);
    for (const payload of emitidos) {
      assert.strictEqual(payload.requiereAvisoRayosX, true);
      assert.strictEqual(payload.botLevel, 'N7');
      if (!payload.gameOver) {
        for (const botId of ['BOT_HURACAN', 'BOT_TIGRE', 'BOT_HALCON']) {
          for (const f of payload.hands[botId]) {
            assert.strictEqual(f.masked, true);
            assert.strictEqual(f.left, null);
            assert.strictEqual(f.right, null);
          }
        }
      }
    }

    sesion.reemplazarPorBot('HUM_F6', 'BotReemplazo');
    const reemplazo = sesion.getState().players.find((p) => p.id === 'HUM_F6');
    assert.strictEqual(reemplazo.botLevel, 'N7');
    assert.strictEqual(reemplazo.nivel, 7);
  } finally {
    sesion.stop();
    destruirSalaCompleta(salaN7.id_sala, io, 'fin_test_f6');
    destruirSalaCompleta(salaN6.id_sala, io, 'fin_test_f6');
  }
});

async function ejecutar() {
  let ok = 0;
  for (let i = 0; i < pruebas.length; i += 1) {
    const t = pruebas[i];
    await t.fn();
    ok += 1;
    console.log(`  [OK] ${t.nombre}`);
  }
  console.log(`\nTotal Niveles N6/N7 (Fase 6): ${ok}/${pruebas.length} pruebas aprobadas.`);
}

ejecutar().catch((err) => {
  console.error('\n[FALLO]', err);
  process.exit(1);
});
