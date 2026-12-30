'use strict';

/**
 * Suite CLI dedicada — Nivel 5 (`N5`) de Bots (Fase 2: Motor Táctico Acumulativo).
 * Ejecutar con: node backend/test/bots_nivel_5.js
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const {
  MAZO_COMPLETO,
  claveFicha,
  crearMemoriaPublica,
  registrarInicioMano,
  registrarJugada,
  registrarPaso
} = require('../bot-engine/memoriaPublica');

const { construirContextoBot } = require('../bot-engine/contextoBot');

const {
  evaluarLecturaRelativaManoN5,
  evaluarHorizonteDosTurnosN5,
  evaluarPlanificacionTrancaN5,
  evaluarTacticaNivel5
} = require('../bot-engine/evaluadorNivel5');

const {
  requiereGeminiNivel5,
  resolverMatrizDecisionN5,
  decidirNivel5
} = require('../bot-engine/orquestadorNivel5');

const {
  normalizarNivel,
  cargarConfigDefecto,
  crearBotDecisionService
} = require('../bot-engine/botDecisionService');

const {
  normalizarNivelUniforme,
  formatearEtiquetaNivel,
  calcularRitmoNivel5Ms,
  construirEventoSenalRapidaPublico
} = require('../bot-engine/protocoloSenalRapida');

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
const {
  NIVEL_BOTS_GUEST,
  crearSesionGuest
} = require('../bot-engine/sesionGuest');

const {
  crearSala,
  resumenSala,
  destruirSalaCompleta
} = require('../network/salas');
const { crearSesionJuego } = require('../network/sesionJuego');

const { generarEquiposTorneoIA } = require('../torneo-ia/equiposService');
const { crearTorneoIA } = require('../torneo-ia/torneoEngine');
const { simularPartidoHeadlessIA } = require('../torneo-ia/runnerHeadlessIA');
const {
  obtenerConfigModoIA,
  calcularRitmoJugadaMs,
  crearSesionTorneoIA
} = require('../torneo-ia/sesionTorneoIA');
const { listarJugadasValidas } = require('../core/reglasDomino');

const {
  construirPayloadEjecutivo,
  consultarGeminiNivel5
} = require('../bot-engine/geminiStrategist');

const { claveJugadaN4 } = require('../bot-engine/evaluadorNivel4');

const pruebas = [];

function test(nombre, fn) {
  pruebas.push({ nombre, fn });
}

function crearJugadoresN5() {
  return [
    { id: 'J0', nombre: 'Humano', equipo: 'A', asiento: 0, esBot: false, nivelBot: null },
    { id: 'J1', nombre: 'Bot_Este', equipo: 'B', asiento: 1, esBot: true, nivelBot: 5 },
    { id: 'J2', nombre: 'Bot_Comp', equipo: 'A', asiento: 2, esBot: true, nivelBot: 5 },
    { id: 'J3', nombre: 'Bot_Oeste', equipo: 'B', asiento: 3, esBot: true, nivelBot: 5 }
  ];
}

function crearTodosBotsN5() {
  return [
    { id: 'J0', nombre: 'Bot_Sur', equipo: 'A', asiento: 0, esBot: true, nivelBot: 5 },
    { id: 'J1', nombre: 'Bot_Este', equipo: 'B', asiento: 1, esBot: true, nivelBot: 5 },
    { id: 'J2', nombre: 'Bot_Norte', equipo: 'A', asiento: 2, esBot: true, nivelBot: 5 },
    { id: 'J3', nombre: 'Bot_Oeste', equipo: 'B', asiento: 3, esBot: true, nivelBot: 5 }
  ];
}

function crearRngDeterminista(seedInicial = 424242) {
  let seed = seedInicial;
  return () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
}

console.log('=== Pruebas Nivel 5 (Fase 2): Motor Táctico Acumulativo ===');

// 1. Configuración y normalizarNivel
test('Config nivel5 y normalizarNivel soportan N5/5 preservando N1-N4', () => {
  const ruta = path.join(__dirname, '..', 'bot-engine', 'config', 'bots_avanzados_config.json');
  const cfg = JSON.parse(fs.readFileSync(ruta, 'utf8'));
  assert.strictEqual(cfg.niveles['5'].usaMonteCarlo, true);
  assert.strictEqual(cfg.niveles['5'].usaGemini, true);
  assert.strictEqual(cfg.niveles['5'].usaSenalRapida, true);
  assert.strictEqual(cfg.nivel5.playouts, 150);
  assert.strictEqual(cfg.nivel5.timeoutMcMs, 1500);
  assert.strictEqual(cfg.nivel5.umbralAmbiguedadMcPct, 10);
  assert.strictEqual(cfg.nivel5.maxRespuestasRival2Ply, 6);
  assert.strictEqual(cfg.nivel5.maxRespuestasCompanero2Ply, 6);
  assert.ok(cfg.nivel5.pesosFase.inicio.n5 > 0);
  assert.ok(cfg.nivel5.pesosFase.desarrollo.n5 > 0);
  assert.ok(cfg.nivel5.pesosFase.final.n5 > 0);
  assert.ok(cfg.solverFinales.habilitadoEnNiveles.includes(5));

  assert.strictEqual(normalizarNivel(5), 5);
  assert.strictEqual(normalizarNivel('5'), 5);
  assert.strictEqual(normalizarNivel('N5'), 5);
  assert.strictEqual(normalizarNivel(' n5 '), 5);
  assert.strictEqual(normalizarNivel('N4'), 4);
  assert.strictEqual(normalizarNivel('N3'), 3);
  assert.strictEqual(normalizarNivel('N2'), 2);
  assert.strictEqual(normalizarNivel('N1'), 1);
  assert.strictEqual(normalizarNivel('desconocido'), 2);
});

// 2. Horizonte 2-ply con falla Capa A de `+` y acotación
test('Horizonte 2-ply: prioriza pinche usando falla Capa A de `+` y acota respuestas', () => {
  const mem = crearMemoriaPublica({
    nivelBotsMesa: 5,
    usarSenalRapida: true,
    jugadores: crearTodosBotsN5()
  });
  registrarInicioMano(mem, { manoNumero: 1, salidorId: 'J0', requireDoubleSix: false });

  // 3 ocultas: [6|6], [6|2], [5|5]. J1 (rival siguiente) falla 6 vía `+`; J2 falla 5 vía pase oficial.
  // Con N5: J1 forzado a [5|5], por lo que dejar extremos (4, 2) o (2, 3) lo pincha al 100%.
  const ocultas = [
    { left: 6, right: 6 },
    { left: 6, right: 2 },
    { left: 5, right: 5 }
  ];
  const manoBot = [
    { left: 4, right: 2 },
    { left: 3, right: 1 }
  ];
  const excluidas = new Set([...ocultas, ...manoBot].map(claveFicha));
  const enMesa = MAZO_COMPLETO.filter((f) => !excluidas.has(claveFicha(f)));

  mem.tablero.fichasJugadas = enMesa.map((f) => ({ left: f.left, right: f.right }));
  mem.tablero.clavesJugadas = enMesa.map(claveFicha);
  mem.tablero.totalFichasEnMesa = enMesa.length;
  mem.tablero.extremos = { leftValue: 4, rightValue: 3 };
  mem.tablero.ultimoEnExtremo = { LEFT: { left: 4, right: 0 }, RIGHT: { left: 3, right: 0 } };
  mem.pintasEnMesa = { 0: 7, 1: 6, 2: 5, 3: 6, 4: 6, 5: 6, 6: 5 };
  mem.inventarioPintas = { 0: 0, 1: 1, 2: 2, 3: 1, 4: 1, 5: 1, 6: 2 };
  mem.pintasMuertas = [0];

  mem.jugadores.J0.fichasEnMano = 2;
  mem.jugadores.J1.fichasEnMano = 1;
  mem.jugadores.J2.fichasEnMano = 1;
  mem.jugadores.J3.fichasEnMano = 1;
  mem.jugadores.J1.fallasSenalRapida = [6];
  mem.jugadores.J2.fallasConfirmadas = [5];

  const ctx = construirContextoBot(mem, 'J0', manoBot, { nivelBot: 5 });
  const lectura = evaluarLecturaRelativaManoN5(ctx);
  const eval2 = evaluarHorizonteDosTurnosN5(ctx, ctx.candidatas, lectura, {
    maxRespuestasRival2Ply: 2,
    maxRespuestasCompanero2Ply: 2
  });

  const cand42 = ctx.candidatas.find((c) => claveFicha(c.tile) === '4-2');
  const d42 = eval2.porClave[claveJugadaN4(cand42)];
  assert.ok(d42);
  assert.strictEqual(d42.probPincheRival, 1);
  assert.ok(d42.respuestasRivalEvaluadas <= 2);
  assert.ok(d42.puntaje2Ply >= 70);
  assert.strictEqual(/OP_\d/.test(d42.resumen), false, 'No debe filtrar códigos internos OP_*');
});

test('Horizonte 2-ply: detecta amenaza de rival siguiente a 1 ficha y acota respuestas', () => {
  const mem = crearMemoriaPublica({
    nivelBotsMesa: 5,
    jugadores: crearTodosBotsN5()
  });
  registrarInicioMano(mem, { manoNumero: 2, salidorId: 'J0', requireDoubleSix: false });
  registrarJugada(mem, { jugadorId: 'J0', ficha: { left: 6, right: 4 }, extremo: 'CENTER' });
  registrarJugada(mem, { jugadorId: 'J1', ficha: { left: 4, right: 2 }, extremo: 'RIGHT' });
  mem.jugadores.J1.fichasEnMano = 1;
  mem.jugadores.J1.fallasConfirmadas = [5];

  const manoBot = [
    { left: 6, right: 5 },
    { left: 2, right: 1 },
    { left: 5, right: 0 }
  ];
  const ctx = construirContextoBot(mem, 'J0', manoBot, { nivelBot: 5 });
  const lectura = evaluarLecturaRelativaManoN5(ctx);
  const eval2 = evaluarHorizonteDosTurnosN5(ctx, ctx.candidatas, lectura, {
    maxRespuestasRival2Ply: 3,
    maxRespuestasCompanero2Ply: 3
  });

  const d21 = eval2.porClave[claveJugadaN4(ctx.candidatas.find((c) => claveFicha(c.tile) === '2-1'))];
  assert.ok(d21);
  assert.ok(d21.respuestasRivalEvaluadas <= 3);
  assert.ok(d21.riesgoContraataqueRival > 0);
  assert.strictEqual(/OP_\d/.test(d21.mejorRespuestaRivalEstimada || ''), false);
});

// 3. Lectura relativa de mano
test('Lectura relativa: clasifica las 4 posturas tácticas y asimetría de pips', () => {
  // A) CANDIDATA_TRANCA (mano muy liviana, sin dobles peligrosos)
  const memA = crearMemoriaPublica({ nivelBotsMesa: 5, jugadores: crearTodosBotsN5() });
  registrarInicioMano(memA, { manoNumero: 1, salidorId: 'J0' });
  const manoLiviana = [{ left: 0, right: 0 }, { left: 1, right: 0 }, { left: 2, right: 0 }];
  memA.jugadores.J0.fichasEnMano = 3;
  memA.jugadores.J1.fichasEnMano = 4;
  memA.jugadores.J2.fichasEnMano = 3;
  memA.jugadores.J3.fichasEnMano = 4;
  const lecA = evaluarLecturaRelativaManoN5(construirContextoBot(memA, 'J0', manoLiviana, { nivelBot: 5 }));
  assert.strictEqual(lecA.posturaTactica, 'CANDIDATA_TRANCA');
  assert.ok(lecA.asimetriaPips < -1.2);

  // B) DESCARGA_DEFENSIVA (mano muy pesada)
  const manoPesada = [{ left: 6, right: 6 }, { left: 6, right: 5 }, { left: 5, right: 5 }];
  const lecB = evaluarLecturaRelativaManoN5(construirContextoBot(memA, 'J0', manoPesada, { nivelBot: 5 }));
  assert.strictEqual(lecB.posturaTactica, 'DESCARGA_DEFENSIVA');
  assert.ok(lecB.asimetriaPips > 1.2);

  // C) CONTROL_PAREJA (compañero más corto con asimetría neutra)
  const memC = crearMemoriaPublica({ nivelBotsMesa: 5, jugadores: crearTodosBotsN5() });
  registrarInicioMano(memC, { manoNumero: 1, salidorId: 'J2' });
  memC.jugadores.J0.fichasEnMano = 4;
  memC.jugadores.J1.fichasEnMano = 4;
  memC.jugadores.J2.fichasEnMano = 2;
  memC.jugadores.J3.fichasEnMano = 4;
  const manoMedia = [{ left: 6, right: 2 }, { left: 5, right: 1 }, { left: 4, right: 2 }, { left: 3, right: 1 }];
  const lecC = evaluarLecturaRelativaManoN5(construirContextoBot(memC, 'J0', manoMedia, { nivelBot: 5 }));
  assert.strictEqual(lecC.posturaTactica, 'CONTROL_PAREJA');

  // D) OFENSIVA_DOMINO (pinta dominante >= 3, ventaja de tempo, asimetría neutra)
  const memD = crearMemoriaPublica({ nivelBotsMesa: 5, jugadores: crearTodosBotsN5() });
  registrarInicioMano(memD, { manoNumero: 1, salidorId: 'J0' });
  memD.jugadores.J0.fichasEnMano = 4;
  memD.jugadores.J1.fichasEnMano = 5;
  memD.jugadores.J2.fichasEnMano = 4;
  memD.jugadores.J3.fichasEnMano = 5;
  const manoOfensiva = [{ left: 5, right: 2 }, { left: 5, right: 1 }, { left: 5, right: 0 }, { left: 4, right: 2 }];
  const lecD = evaluarLecturaRelativaManoN5(construirContextoBot(memD, 'J0', manoOfensiva, { nivelBot: 5 }));
  assert.strictEqual(lecD.posturaTactica, 'OFENSIVA_DOMINO');
  assert.strictEqual(lecD.maxFrecuenciaMano, 3);
  assert.strictEqual(lecD.ventajaTempoFichas, 2);
});

// 4. Planificación proactiva de tranca y veto 100% intacto
test('Planificación de tranca: detecta llave ganadora, riesgo rival y jamás debilita veto 100%', async () => {
  // Parte A: Tranca inmediata insegura sigue vetada en N5
  const memVeto = crearMemoriaPublica({ nivelBotsMesa: 5, jugadores: crearTodosBotsN5() });
  registrarInicioMano(memVeto, { manoNumero: 3, salidorId: 'J0' });
  const manoJ0 = [{ left: 0, right: 2 }, { left: 1, right: 1 }, { left: 2, right: 1 }];
  const ocultas = [{ left: 6, right: 5 }, { left: 6, right: 4 }, { left: 6, right: 3 }];
  const excl = new Set([...manoJ0, ...ocultas].map(claveFicha));
  const enMesa = MAZO_COMPLETO.filter((f) => !excl.has(claveFicha(f)));
  memVeto.tablero.fichasJugadas = enMesa.map((f) => ({ ...f }));
  memVeto.tablero.clavesJugadas = enMesa.map(claveFicha);
  memVeto.tablero.totalFichasEnMesa = enMesa.length;
  memVeto.tablero.extremos = { leftValue: 2, rightValue: 0 };
  memVeto.tablero.ultimoEnExtremo = { LEFT: { left: 3, right: 2 }, RIGHT: { left: 4, right: 0 } };
  for (let p = 0; p <= 6; p++) memVeto.pintasEnMesa[p] = 0;
  for (const f of enMesa) {
    memVeto.pintasEnMesa[f.left] += 1;
    if (f.right !== f.left) memVeto.pintasEnMesa[f.right] += 1;
  }
  for (let p = 0; p <= 6; p++) memVeto.inventarioPintas[p] = 7 - memVeto.pintasEnMesa[p];
  memVeto.jugadores.J0.fichasEnMano = 3;
  memVeto.jugadores.J1.fichasEnMano = 1;
  memVeto.jugadores.J2.fichasEnMano = 2;
  memVeto.jugadores.J3.fichasEnMano = 0;

  const svc = crearBotDecisionService({ consultarGeminiNivel5: null });
  const decVeto = await svc.getMove(memVeto, 'J0', manoJ0, { nivel: 5 });
  assert.strictEqual(
    claveFicha(decVeto.tile) === '2-0' && decVeto.extreme === 'LEFT',
    false,
    'N5 nunca debe jugar la tranca inmediata insegura [0|2] por LEFT'
  );
  assert.strictEqual(decVeto.decisionMeta.vetadasTranca, 1);

  // Parte B: Preparación de tranca ganadora (5/7 con llave en mano y ventaja de puntos)
  const memPrep = crearMemoriaPublica({ nivelBotsMesa: 5, jugadores: crearTodosBotsN5() });
  registrarInicioMano(memPrep, { manoNumero: 4, salidorId: 'J0' });
  const manoPrep = [{ left: 3, right: 0 }, { left: 0, right: 0 }, { left: 1, right: 0 }];
  const ocultasPrep = [
    { left: 6, right: 6 },
    { left: 6, right: 5 },
    { left: 5, right: 5 },
    { left: 6, right: 4 }
  ];
  const exclPrep = new Set([...manoPrep, ...ocultasPrep].map(claveFicha));
  const enMesaPrep = MAZO_COMPLETO.filter((f) => !exclPrep.has(claveFicha(f)));
  memPrep.tablero.fichasJugadas = enMesaPrep.map((f) => ({ ...f }));
  memPrep.tablero.clavesJugadas = enMesaPrep.map(claveFicha);
  memPrep.tablero.totalFichasEnMesa = enMesaPrep.length;
  memPrep.tablero.extremos = { leftValue: 3, rightValue: 2 };
  memPrep.tablero.ultimoEnExtremo = { LEFT: { left: 3, right: 1 }, RIGHT: { left: 2, right: 1 } };
  for (let p = 0; p <= 6; p++) memPrep.pintasEnMesa[p] = 0;
  for (const f of enMesaPrep) {
    memPrep.pintasEnMesa[f.left] += 1;
    if (f.right !== f.left) memPrep.pintasEnMesa[f.right] += 1;
  }
  for (let p = 0; p <= 6; p++) memPrep.inventarioPintas[p] = 7 - memPrep.pintasEnMesa[p];
  memPrep.jugadores.J0.fichasEnMano = 3;
  memPrep.jugadores.J1.fichasEnMano = 2;
  memPrep.jugadores.J2.fichasEnMano = 1;
  memPrep.jugadores.J3.fichasEnMano = 1;

  const ctxPrep = construirContextoBot(memPrep, 'J0', manoPrep, { nivelBot: 5 });
  const lecPrep = evaluarLecturaRelativaManoN5(ctxPrep);
  const planPrep = evaluarPlanificacionTrancaN5(ctxPrep, ctxPrep.candidatas, lecPrep, {
    umbralVentajaTrancaProactiva: 4
  });
  const cand30 = ctxPrep.candidatas.find((c) => claveFicha(c.tile) === '3-0');
  assert.ok(cand30);
  const info30 = planPrep.porClave[claveJugadaN4(cand30)];
  assert.strictEqual(info30.preparacionTrancaGanadora, true);
  assert.ok(info30.puntajeTranca >= 60);

  // Parte C: Riesgo de tranca rival cuando estamos pesados
  const memRiesgo = crearMemoriaPublica({ nivelBotsMesa: 5, jugadores: crearTodosBotsN5() });
  registrarInicioMano(memRiesgo, { manoNumero: 5, salidorId: 'J0' });
  const manoPes = [{ left: 5, right: 4 }, { left: 6, right: 6 }, { left: 6, right: 5 }];
  const ocultasR = [{ left: 4, right: 4 }, { left: 1, right: 0 }, { left: 0, right: 0 }];
  const exclR = new Set([...manoPes, ...ocultasR].map(claveFicha));
  const enMesaR = MAZO_COMPLETO.filter((f) => !exclR.has(claveFicha(f)));
  memRiesgo.tablero.fichasJugadas = enMesaR.map((f) => ({ ...f }));
  memRiesgo.tablero.clavesJugadas = enMesaR.map(claveFicha);
  memRiesgo.tablero.totalFichasEnMesa = enMesaR.length;
  memRiesgo.tablero.extremos = { leftValue: 5, rightValue: 4 };
  memRiesgo.tablero.ultimoEnExtremo = { LEFT: { left: 5, right: 2 }, RIGHT: { left: 4, right: 2 } };
  for (let p = 0; p <= 6; p++) memRiesgo.pintasEnMesa[p] = 0;
  for (const f of enMesaR) {
    memRiesgo.pintasEnMesa[f.left] += 1;
    if (f.right !== f.left) memRiesgo.pintasEnMesa[f.right] += 1;
  }
  for (let p = 0; p <= 6; p++) memRiesgo.inventarioPintas[p] = 7 - memRiesgo.pintasEnMesa[p];
  memRiesgo.jugadores.J0.fichasEnMano = 3;
  memRiesgo.jugadores.J1.fichasEnMano = 1;
  memRiesgo.jugadores.J2.fichasEnMano = 1;
  memRiesgo.jugadores.J3.fichasEnMano = 1;
  memRiesgo.jugadores.J1.fallasConfirmadas = [0];

  const ctxR = construirContextoBot(memRiesgo, 'J0', manoPes, { nivelBot: 5 });
  const lecR = evaluarLecturaRelativaManoN5(ctxR);
  const planR = evaluarPlanificacionTrancaN5(ctxR, ctxR.candidatas, lecR);
  const cand54L = ctxR.candidatas.find((c) => claveFicha(c.tile) === '5-4' && c.extreme === 'LEFT');
  assert.ok(cand54L);
  assert.strictEqual(planR.porClave[claveJugadaN4(cand54L)].riesgoTrancaRival, true);
  assert.ok(planR.porClave[claveJugadaN4(cand54L)].puntajeTranca < 40);
});

// 5. Orquestador N5 acumulativo + compuerta + matriz
test('Orquestador N5: compuerta Gemini, consenso con salvaguarda, utilidad con uN5 y fallback', async () => {
  // Compuerta
  assert.strictEqual(
    requiereGeminiNivel5({
      votoPaso1: 'A', votoPaso2: 'A', votoPaso4: 'A', votoPaso5: 'A',
      brechaMcPct: 2, permitirGemini: true, geminiDisponible: true
    }).motivo,
    'consenso_local_4_de_4'
  );
  assert.strictEqual(
    requiereGeminiNivel5({
      votoPaso1: 'B', votoPaso2: 'A', votoPaso4: 'A', votoPaso5: 'A',
      brechaMcPct: 14, permitirGemini: true, geminiDisponible: true
    }).motivo,
    'mayoria_local_n5_clara'
  );
  assert.strictEqual(
    requiereGeminiNivel5({
      votoPaso1: 'A', votoPaso2: 'B', votoPaso4: 'A', votoPaso5: 'A',
      brechaMcPct: 14, permitirGemini: true, geminiDisponible: true
    }).consultar,
    true
  );
  assert.strictEqual(
    requiereGeminiNivel5({
      votoPaso1: 'B', votoPaso2: 'A', votoPaso4: 'A', votoPaso5: 'A',
      brechaMcPct: 5, permitirGemini: true, geminiDisponible: true
    }).consultar,
    true
  );
  assert.strictEqual(
    requiereGeminiNivel5({
      votoPaso1: 'A', votoPaso2: 'B', votoPaso4: 'C', votoPaso5: 'D',
      brechaMcPct: 3, permitirGemini: true, geminiDisponible: true,
      llamadasGeminiUsadas: 21, maxLlamadasGeminiMano: 21
    }).motivo,
    'cupo_gemini_agotado'
  );
  assert.strictEqual(
    requiereGeminiNivel5({
      votoPaso1: 'A', votoPaso2: 'B', votoPaso4: 'C', votoPaso5: 'D',
      brechaMcPct: 3, permitirGemini: false, geminiDisponible: true
    }).motivo,
    'gemini_deshabilitado'
  );

  // Matriz: consenso con salvaguarda de puntos
  const mem = crearMemoriaPublica({ nivelBotsMesa: 5, jugadores: crearTodosBotsN5() });
  registrarInicioMano(mem, { manoNumero: 2, salidorId: 'J0' });
  registrarJugada(mem, { jugadorId: 'J0', ficha: { left: 6, right: 4 }, extremo: 'CENTER' });
  const mano = [{ left: 6, right: 1 }, { left: 4, right: 3 }, { left: 2, right: 0 }];
  const ctx = construirContextoBot(mem, 'J1', mano, { nivelBot: 5 });
  const c1 = ctx.candidatas[0];
  const c2 = ctx.candidatas[1];
  const k1 = claveJugadaN4(c1);
  const k2 = claveJugadaN4(c2);

  const resSalv = resolverMatrizDecisionN5({
    candidatas: [c1, c2],
    contexto: ctx,
    paso1: { claveJugada: k1, ranking: [{ claveJugada: k1, puntaje: 60 }, { claveJugada: k2, puntaje: 50 }] },
    paso2: {
      ok: true,
      claveJugada: k1,
      fuenteSimulacion: 'monte_carlo',
      ranking: [
        { tile: c1.tile, extreme: c1.extreme, winRatePct: 51.0, difPuntosProm: 1.0 },
        { tile: c2.tile, extreme: c2.extreme, winRatePct: 50.0, difPuntosProm: 5.5 }
      ]
    },
    paso3: { ok: false, consultado: false },
    paso4: { claveJugada: k1, ranking: [{ claveJugada: k1, puntaje: 55, bonoBloqueo: 2 }, { claveJugada: k2, puntaje: 50, bonoBloqueo: 1 }] },
    paso5: { claveJugada: k2, ranking: [{ claveJugada: k1, puntaje: 52 }, { claveJugada: k2, puntaje: 78 }] }
  });
  assert.strictEqual(resSalv.tipoResolucion, 'salvaguarda_consenso_puntos');
  assert.strictEqual(resSalv.ganadora.claveJugada, k2);

  // Matriz: Utilidad Normalizada con uN5 en discrepancia (2 vs 2)
  const resUtil = resolverMatrizDecisionN5({
    candidatas: [c1, c2],
    contexto: ctx,
    paso1: { claveJugada: k1, ranking: [{ claveJugada: k1, puntaje: 60 }, { claveJugada: k2, puntaje: 58 }] },
    paso2: {
      ok: true,
      claveJugada: k1,
      fuenteSimulacion: 'monte_carlo',
      ranking: [
        { tile: c1.tile, extreme: c1.extreme, winRatePct: 52.0, difPuntosProm: 2.0 },
        { tile: c2.tile, extreme: c2.extreme, winRatePct: 51.5, difPuntosProm: 3.0 }
      ]
    },
    paso3: { ok: false, consultado: true, error: 'Timeout simulado' },
    paso4: { claveJugada: k2, ranking: [{ claveJugada: k1, puntaje: 40, bonoBloqueo: 0 }, { claveJugada: k2, puntaje: 80, bonoBloqueo: 8 }] },
    paso5: { claveJugada: k2, ranking: [{ claveJugada: k1, puntaje: 20 }, { claveJugada: k2, puntaje: 95 }] }
  });
  assert.strictEqual(resUtil.tipoResolucion, 'utilidad_tactica_fallback_gemini');
  assert.strictEqual(resUtil.origen, 'n5_fallback_local');
  assert.strictEqual(resUtil.ganadora.claveJugada, k2);
  assert.ok(typeof resUtil.tablaDecision[0].uN5 === 'number');

  // decideNivel5 con Gemini mockeado y fallback
  const decFallback = await decidirNivel5({
    contexto: ctx,
    candidatas: ctx.candidatas,
    perfil: { rng: crearRngDeterminista(99) },
    evaluarMCFn: async (_c, cands) => ({
      ok: true,
      ranking: cands.map((c, idx) => ({
        tile: c.tile,
        extreme: c.extreme,
        nuevaPunta: c.nuevaPunta,
        winRatePct: idx === 0 ? 50.2 : 50.0,
        difPuntosProm: idx === 0 ? 1.0 : 1.0,
        playouts: 150,
        pinchaRivalSiguiente: false,
        cierraMesa: false,
        tranca100Segura: false
      })),
      playoutsTotales: 300,
      tiempoMs: 5
    }),
    consultarGeminiNivel5Fn: async () => ({
      ok: false,
      error: 'HTTP 429 RESOURCE_EXHAUSTED',
      httpStatus: 429,
      cuotaAgotada: true,
      consumioLlamada: true
    })
  });
  assert.strictEqual(decFallback.decisionMeta.nivel, 5);
  assert.strictEqual(decFallback.decisionMeta.geminiCuotaAgotada, true);
  assert.strictEqual(decFallback.decisionMeta.usoGemini, true);
  assert.ok(decFallback.decisionMeta.matrizNivel5.pasos.paso5);
});

test('BotDecisionService N5: hereda salidas [6|6], doctrina 5-5, salida abierta, auto-dominó, tranca+ y Solver', async () => {
  const svc = crearBotDecisionService({ consultarGeminiNivel5: null });

  // 1) Salida obligada [6|6] único con usarSenalRapida=true -> senalRapida=true (y false por defecto)
  const memOb = crearMemoriaPublica({ nivelBotsMesa: 5, usarSenalRapida: true, jugadores: crearTodosBotsN5() });
  registrarInicioMano(memOb, { manoNumero: 1, salidorId: 'J0', requireDoubleSix: true });
  const manoUnico6 = [
    { left: 6, right: 6 }, { left: 5, right: 4 }, { left: 4, right: 3 },
    { left: 3, right: 2 }, { left: 2, right: 1 }, { left: 1, right: 0 }, { left: 0, right: 0 }
  ];
  const decOb1 = await svc.getMove(memOb, 'J0', manoUnico6, { nivel: 5, usarSenalRapida: true });
  assert.strictEqual(claveFicha(decOb1.tile), '6-6');
  assert.strictEqual(decOb1.decisionMeta.origen, 'obligada');
  assert.strictEqual(decOb1.senalRapida, true);

  const decOb1Off = await svc.getMove(memOb, 'J0', manoUnico6, { nivel: 5, usarSenalRapida: false });
  assert.strictEqual(decOb1Off.senalRapida, false);

  // Salida obligada [6|6] con otro 6 -> senalRapida=false
  const manoDos6 = [
    { left: 6, right: 6 }, { left: 6, right: 5 }, { left: 4, right: 3 },
    { left: 3, right: 2 }, { left: 2, right: 1 }, { left: 1, right: 0 }, { left: 0, right: 0 }
  ];
  const decOb2 = await svc.getMove(memOb, 'J0', manoDos6, { nivel: 5, usarSenalRapida: true });
  assert.strictEqual(decOb2.senalRapida, false);

  // 2) Salida libre doctrina [5|5] con >= 3 cincos y flag -> senalRapida=true; con < 3 -> false
  const memLibre = crearMemoriaPublica({ nivelBotsMesa: 5, usarSenalRapida: true, jugadores: crearTodosBotsN5() });
  registrarInicioMano(memLibre, { manoNumero: 2, salidorId: 'J0', requireDoubleSix: false });
  const mano55Fuerte = [
    { left: 5, right: 5 }, { left: 5, right: 3 }, { left: 5, right: 1 },
    { left: 3, right: 2 }, { left: 2, right: 1 }, { left: 1, right: 0 }, { left: 2, right: 0 }
  ];
  const dec55F = await svc.getMove(memLibre, 'J0', mano55Fuerte, { nivel: 5, usarSenalRapida: true });
  assert.strictEqual(claveFicha(dec55F.tile), '5-5');
  assert.strictEqual(dec55F.decisionMeta.nivel, 5);
  assert.ok(dec55F.decisionMeta.matrizNivel5);
  assert.strictEqual(dec55F.senalRapida, true);

  const mano55Debil = [
    { left: 5, right: 5 }, { left: 3, right: 2 }, { left: 3, right: 1 },
    { left: 3, right: 0 }, { left: 2, right: 1 }, { left: 2, right: 0 }, { left: 1, right: 0 }
  ];
  const dec55D = await svc.getMove(memLibre, 'J0', mano55Debil, { nivel: 5, usarSenalRapida: true });
  assert.strictEqual(claveFicha(dec55D.tile), '5-5');
  assert.strictEqual(dec55D.decisionMeta.origen, 'doctrina_salida');
  assert.strictEqual(dec55D.senalRapida, false);

  // 3) Salida abierta en N5 -> invoca orquestador N5
  const manoAbierta = [
    { left: 6, right: 4 }, { left: 6, right: 2 }, { left: 6, right: 1 },
    { left: 4, right: 3 }, { left: 4, right: 0 }, { left: 5, right: 3 }, { left: 2, right: 0 }
  ];
  const decAbierta = await svc.getMove(memLibre, 'J0', manoAbierta, {
    nivel: 5,
    rng: crearRngDeterminista(123)
  });
  assert.strictEqual(decAbierta.decisionMeta.nivel, 5);
  assert.ok(decAbierta.decisionMeta.matrizNivel5);

  // 4) Tranca 100% segura potenciada con falla `+` en N5 (con usarSenalRapida=true)
  const memTranca = crearMemoriaPublica({ nivelBotsMesa: 5, usarSenalRapida: true, jugadores: crearTodosBotsN5() });
  registrarInicioMano(memTranca, { manoNumero: 4, salidorId: 'J0', requireDoubleSix: false });
  const ocultasT = [
    { left: 6, right: 6 }, { left: 5, right: 5 }, { left: 1, right: 0 }, { left: 0, right: 0 }
  ];
  const manoT = [{ left: 4, right: 4 }, { left: 2, right: 1 }];
  const exclT = new Set([...ocultasT, ...manoT].map(claveFicha));
  const enMesaT = MAZO_COMPLETO.filter((f) => !exclT.has(claveFicha(f)));
  memTranca.tablero.fichasJugadas = enMesaT.map((f) => ({ left: f.left, right: f.right }));
  memTranca.tablero.clavesJugadas = enMesaT.map(claveFicha);
  memTranca.tablero.totalFichasEnMesa = enMesaT.length;
  memTranca.tablero.extremos = { leftValue: 4, rightValue: 4 };
  memTranca.tablero.ultimoEnExtremo = { LEFT: { left: 4, right: 3 }, RIGHT: { left: 4, right: 2 } };
  memTranca.pintasEnMesa = { 0: 5, 1: 5, 2: 6, 3: 7, 4: 6, 5: 6, 6: 6 };
  memTranca.inventarioPintas = { 0: 2, 1: 2, 2: 1, 3: 0, 4: 1, 5: 1, 6: 1 };
  memTranca.pintasMuertas = [3];
  memTranca.jugadores.J0.fichasEnMano = 2;
  memTranca.jugadores.J1.fichasEnMano = 2;
  memTranca.jugadores.J2.fichasEnMano = 1;
  memTranca.jugadores.J3.fichasEnMano = 1;
  memTranca.jugadores.J1.fallasSenalRapida = [0];
  memTranca.jugadores.J3.fallasConfirmadas = [6, 5];

  const ctxTrancaN5 = construirContextoBot(memTranca, 'J0', manoT, { nivelBot: 5 });
  assert.strictEqual(ctxTrancaN5.candidatas[0].evaluacionTranca.tranca100Segura, true);
  const decTranca = await svc.getMove(memTranca, 'J0', manoT, { nivel: 5 });
  assert.strictEqual(decTranca.decisionMeta.origen, 'obligada');
  assert.strictEqual(claveFicha(decTranca.tile), '4-4');
  assert.strictEqual(decTranca.senalRapida, true);

  // 5) Solver Exacto α-β activo en N5 cuando <= 7 ocultas
  const memSolver = crearMemoriaPublica({ nivelBotsMesa: 5, jugadores: crearTodosBotsN5() });
  registrarInicioMano(memSolver, { manoNumero: 5, salidorId: 'J0', requireDoubleSix: false });
  const ocultasS = [
    { left: 6, right: 5 }, { left: 5, right: 2 }, { left: 4, right: 1 }, { left: 3, right: 0 }
  ];
  const manoS = [{ left: 6, right: 2 }, { left: 2, right: 1 }, { left: 1, right: 0 }];
  const exclS = new Set([...ocultasS, ...manoS].map(claveFicha));
  const enMesaS = MAZO_COMPLETO.filter((f) => !exclS.has(claveFicha(f)));
  memSolver.tablero.fichasJugadas = enMesaS.map((f) => ({ left: f.left, right: f.right }));
  memSolver.tablero.clavesJugadas = enMesaS.map(claveFicha);
  memSolver.tablero.totalFichasEnMesa = enMesaS.length;
  memSolver.tablero.extremos = { leftValue: 6, rightValue: 0 };
  memSolver.tablero.ultimoEnExtremo = { LEFT: { left: 6, right: 3 }, RIGHT: { left: 4, right: 0 } };
  for (let p = 0; p <= 6; p++) memSolver.pintasEnMesa[p] = 0;
  for (const f of enMesaS) {
    memSolver.pintasEnMesa[f.left] += 1;
    if (f.right !== f.left) memSolver.pintasEnMesa[f.right] += 1;
  }
  for (let p = 0; p <= 6; p++) memSolver.inventarioPintas[p] = 7 - memSolver.pintasEnMesa[p];
  memSolver.jugadores.J0.fichasEnMano = 3;
  memSolver.jugadores.J1.fichasEnMano = 2;
  memSolver.jugadores.J2.fichasEnMano = 1;
  memSolver.jugadores.J3.fichasEnMano = 1;

  const decSolver = await svc.getMove(memSolver, 'J0', manoS, { nivel: 5 });
  assert.strictEqual(decSolver.decisionMeta.fuenteSimulacion, 'solver_exacto');
  assert.ok(decSolver.decisionMeta.solverFinales);
});

// 6. Gemini N5 payload independiente de MC + señal `+` + analisisTacticoN5
test('Gemini N5: incluye senalesRapidasPublicas y analisisTacticoN5 sin winRatePct ni rankings MC', async () => {
  const mem = crearMemoriaPublica({ nivelBotsMesa: 5, usarSenalRapida: true, jugadores: crearJugadoresN5() });
  registrarInicioMano(mem, { manoNumero: 1, salidorId: 'J1', requireDoubleSix: true });
  registrarJugada(mem, { jugadorId: 'J1', ficha: { left: 6, right: 6 }, extremo: 'CENTER', senalRapida: true });
  registrarJugada(mem, { jugadorId: 'J2', ficha: { left: 6, right: 4 }, extremo: 'LEFT', senalRapida: false });
  registrarJugada(mem, { jugadorId: 'J0', ficha: { left: 6, right: 1 }, extremo: 'RIGHT', senalRapida: true }); // humano bloqueado

  const manoJ3 = [{ left: 4, right: 2 }, { left: 1, right: 0 }, { left: 5, right: 3 }];
  const ctx = construirContextoBot(mem, 'J3', manoJ3, { nivelBot: 5 });
  const tactico = evaluarTacticaNivel5(ctx);
  const opciones = [
    { id: 'OP_1', tile: { left: 4, right: 2 }, extreme: 'LEFT', nuevaPunta: 2, winRatePct: 0, difPuntosProm: 0, playouts: 0 },
    { id: 'OP_2', tile: { left: 1, right: 0 }, extreme: 'RIGHT', nuevaPunta: 0, winRatePct: 0, difPuntosProm: 0, playouts: 0 }
  ];

  const payloadN5 = construirPayloadEjecutivo(ctx, opciones, {
    modo: 'BOT_NIVEL_5',
    incluirSenalesRapidas: true,
    resumenTacticoN5: tactico.resumenParaGemini
  });

  assert.ok(payloadN5.mesa.senalesRapidasPublicas);
  assert.strictEqual(payloadN5.mesa.senalesRapidasPublicas.eventos.length, 2);
  assert.strictEqual(payloadN5.mesa.senalesRapidasPublicas.eventos[0].j, 'Bot_Este');
  assert.strictEqual(payloadN5.mesa.historialCompleto[0].senalRapida, true);
  assert.strictEqual(payloadN5.mesa.historialCompleto[2].senalRapida, true, 'Humano en mesa N5 emite +');
  assert.ok(payloadN5.analisisTacticoN5);
  assert.strictEqual(payloadN5.opcionesLegales[0].winRatePct, undefined);
  assert.strictEqual(payloadN5.evaluacionMonteCarlo, undefined);

  const okRes = await consultarGeminiNivel5(ctx, opciones, tactico.resumenParaGemini, {
    apiKey: 'test-n5',
    timeoutMs: 1000,
    fetchImpl: async () => ({
      ok: true,
      json: async () => ({
        candidates: [{
          content: {
            parts: [{
              text: JSON.stringify({
                opcionElegidaId: 'OP_1',
                ficha: '4-2',
                lado: 'izq',
                confianza: 0.82,
                motivoPrincipal: 'Respeta falla 6 por señal rápida de Bot_Este.',
                descarteAlternativa: 'Jugar [1|0] dejaba menos control.'
              })
            }]
          }
        }]
      })
    })
  });
  assert.strictEqual(okRes.ok, true);
  assert.strictEqual(claveFicha(okRes.jugadaValida.tile), '4-2');

  const badRes = await consultarGeminiNivel5(ctx, opciones, tactico.resumenParaGemini, {
    apiKey: 'test-n5',
    timeoutMs: 1000,
    fetchImpl: async () => ({
      ok: true,
      json: async () => ({
        candidates: [{
          content: {
            parts: [{
              text: JSON.stringify({
                opcionElegidaId: 'OP_9',
                ficha: '6-6',
                lado: 'izq',
                confianza: 0.9,
                motivoPrincipal: 'Ilegal',
                descarteAlternativa: 'Ninguna'
              })
            }]
          }
        }]
      })
    })
  });
  assert.strictEqual(badRes.ok, false);
});

// 7. Regresión cero en N1-N4 y Coach Humano
test('Regresión cero: N1-N4 y Coach humano mantienen senalRapida=false e ignoran `+`', async () => {
  const mem = crearMemoriaPublica({ nivelBotsMesa: 5, jugadores: crearJugadoresN5() });
  registrarInicioMano(mem, { manoNumero: 1, salidorId: 'J1', requireDoubleSix: true });
  registrarJugada(mem, { jugadorId: 'J1', ficha: { left: 6, right: 6 }, extremo: 'CENTER', senalRapida: true });
  registrarJugada(mem, { jugadorId: 'J2', ficha: { left: 6, right: 4 }, extremo: 'LEFT', senalRapida: false });

  const mano = [
    { left: 4, right: 2 }, { left: 6, right: 1 }, { left: 5, right: 3 },
    { left: 3, right: 2 }, { left: 2, right: 1 }, { left: 1, right: 0 }, { left: 0, right: 0 }
  ];
  const svc = crearBotDecisionService({ consultarGeminiNivel4: null, consultarGeminiNivel5: null });

  for (const nivel of [1, 2, 3, 4]) {
    const dec = await svc.getMove(mem, 'J3', mano, { nivel, rng: crearRngDeterminista(55 + nivel) });
    assert.strictEqual(dec.senalRapida, false, `N${nivel} nunca debe emitir +`);
    assert.strictEqual(dec.decisionMeta.nivel, nivel);
    if (dec.decisionMeta.creenciasResumen) {
      assert.strictEqual(dec.decisionMeta.creenciasResumen.interpretarSenalRapida, undefined);
    }
  }

  // Coach humano no activa interpretarSenalRapida
  const coach = await svc.evaluarTurnoHumanoMC(mem, 'J0', mano, {
    playoutsPorOpcion: 20,
    rng: crearRngDeterminista(77)
  });
  assert.strictEqual(coach.ok, true);
  assert.strictEqual(coach.contexto.creencias.interpretarSenalRapida, false);

  // Payloads N3, N4 y COACH_HUMANO no contienen campos N5
  const ctxN4 = construirContextoBot(mem, 'J3', mano, { nivelBot: 4 });
  const opciones = [
    { id: 'OP_1', tile: { left: 4, right: 2 }, extreme: 'LEFT', nuevaPunta: 2, winRatePct: 50, difPuntosProm: 0, playouts: 40 }
  ];
  for (const modo of ['BOT_NIVEL_3', 'BOT_NIVEL_4', 'COACH_HUMANO']) {
    const p = construirPayloadEjecutivo(ctxN4, opciones, { modo });
    assert.strictEqual(p.mesa.senalesRapidasPublicas, undefined);
    assert.strictEqual(p.analisisTacticoN5, undefined);
    assert.strictEqual(p.mesa.historialCompleto[0].senalRapida, undefined);
  }
});

// =========================================================================
// FASE 3 — Integración Backend en los 4 canales con bots
// =========================================================================

function crearMockDecisionServiceConSenal(forzarSenal = true) {
  return {
    async getMove(mem, botId, mano, perfil) {
      const ctx = construirContextoBot(mem, botId, mano, {
        requireDoubleSix: mem.meta.requireDoubleSix,
        nivelBot: normalizarNivel(perfil && perfil.nivel),
        esHumano: false
      });
      const cand = ctx.candidatas[0];
      if (!cand) {
        return { pasar: true, tile: null, senalRapida: false, decisionMeta: { nivel: normalizarNivel(perfil && perfil.nivel), origen: 'sin_jugadas', usoGemini: false } };
      }
      const nivelNum = normalizarNivel(perfil && perfil.nivel);
      const emitir = Boolean(nivelNum >= 5 && forzarSenal);
      return {
        pasar: false,
        tile: cand.tile,
        extreme: cand.extreme,
        senalRapida: emitir,
        decisionMeta: {
          nivel: nivelNum,
          origen: nivelNum >= 5 ? 'n5_consenso' : 'n4_consenso',
          motivo: 'Mock de prueba Fase 3',
          tiempoMs: 5,
          rankingMC: [],
          respuestaGemini: null,
          usoGemini: false,
          ...(nivelNum >= 5
            ? {
                matrizNivel5: {
                  tipoResolucion: 'consenso_4_de_4',
                  pasos: {},
                  tablaDecision: []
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

function crearMockIoSala(socketsLista = []) {
  const mapSockets = new Map();
  for (const s of socketsLista) mapSockets.set(s.id, s);
  return {
    of: () => ({ sockets: mapSockets }),
    sockets: {
      sockets: mapSockets,
      adapter: {
        rooms: {
          get: (roomId) => {
            const set = new Set();
            for (const [sid, sock] of mapSockets.entries()) {
              if (sock.sala_id === roomId) set.add(sid);
            }
            return set;
          }
        }
      }
    },
    to: (roomId) => ({
      emit: (evento, payload) => {
        for (const sock of mapSockets.values()) {
          if (sock.sala_id === roomId) sock.emit(evento, payload);
        }
      }
    }),
    emit: () => {}
  };
}

test('Fase 3 - Helpers de nivel uniforme, ritmo N5+ (2-4s / 5-7s) y payload público mínimo', () => {
  assert.strictEqual(normalizarNivelUniforme('n5'), 5);
  assert.strictEqual(normalizarNivelUniforme(3), 3);
  assert.strictEqual(normalizarNivelUniforme('invalido', 4), 4);
  assert.strictEqual(formatearEtiquetaNivel(5), 'N5');
  assert.strictEqual(formatearEtiquetaNivel('n2'), 'N2');

  const cfg = cargarConfigDefecto();
  assert.strictEqual(cfg.nivelUniformePorDefecto, 5);
  assert.deepStrictEqual(cfg.nivelesPorDefecto, { asiento1: 5, asiento2: 5, asiento3: 5 });

  assert.strictEqual(calcularRitmoNivel5Ms({ senalRapida: true, usarSenalRapida: true, config: cfg, rng: () => 0 }).objetivoMs, 2000);
  assert.strictEqual(calcularRitmoNivel5Ms({ senalRapida: true, usarSenalRapida: true, config: cfg, rng: () => 0.9999 }).objetivoMs, 3500);
  assert.strictEqual(calcularRitmoNivel5Ms({ senalRapida: false, usarSenalRapida: true, config: cfg, rng: () => 0 }).objetivoMs, 5500);
  assert.strictEqual(calcularRitmoNivel5Ms({ senalRapida: false, usarSenalRapida: true, config: cfg, rng: () => 0.9999 }).objetivoMs, 7500);
  assert.strictEqual(calcularRitmoTurnoBotMs(cfg, false, () => 0, { nivel: 5, senalRapida: true, usarSenalRapida: true }).objetivoMs, 2000);
  assert.strictEqual(calcularRitmoTurnoBotMs(cfg, false, () => 0.9999, { nivel: 5, senalRapida: false, usarSenalRapida: true }).objetivoMs, 7500);
  assert.strictEqual(calcularRitmoTurnoBotMs(cfg, false, () => 0, { nivel: 4, senalRapida: true, usarSenalRapida: true }).objetivoMs, 2000);
  assert.strictEqual(calcularRitmoTurnoBotMs(cfg, false, () => 0, { nivel: 4, senalRapida: true, usarSenalRapida: false }).objetivoMs, 4000);
  assert.strictEqual(calcularRitmoTurnoBotMs(cfg, false, () => 0, { nivel: 5, senalRapida: true, usarSenalRapida: false }).objetivoMs, 4000);
  assert.strictEqual(calcularRitmoTurnoBotMs(cfg, false, () => 0, { nivel: 5, senalRapida: true, usarSenalRapida: true, velocidadBots: 'rapida' }).objetivoMs, 1500);
  assert.strictEqual(calcularRitmoTurnoBotMs(cfg, false, () => 0.9999, { nivel: 5, senalRapida: false, usarSenalRapida: true, velocidadBots: 'lenta' }).objetivoMs, 10500);

  const evt = construirEventoSenalRapidaPublico({
    seq: 7,
    playerId: 'BOT_1',
    turno: 4,
    ronda: 2,
    config: cfg
  });
  assert.deepStrictEqual(Object.keys(evt).sort(), ['duracionMs', 'playerId', 'ronda', 'seq', 'turno']);
  assert.strictEqual(evt.duracionMs, 3000);
});

test('Fase 3 - BOTS_IA: nivel uniforme, senalRapidaEvento mínimo/monotónico (solo con usarSenalRapida=true), cero ayudas y anti-spoiler N5', async () => {
  const estados = [];
  const sesion = crearSesionBotsAvanzados({
    sessionId: 'test_f3_bots_ia',
    nombreHumano: 'Wilmer',
    nivelesPorBot: { asiento1: 5, asiento2: 2, asiento3: 3 },
    usarSenalRapida: true,
    decisionService: crearMockDecisionServiceConSenal(true),
    sinTiemposAnimacion: true,
    sinPersistencia: true,
    emitir: (ev, data) => {
      if (ev === 'bots_ia_gameState') estados.push(data);
    }
  });

  try {
    sesion.iniciarPartida();
    for (let i = 0; i < 8; i++) {
      await new Promise((r) => setTimeout(r, 20));
      const est = sesion.obtenerEstadoParaCliente();
      if (!est || est.gameOver) break;
      if (est.currentTurn === 'HUMANO_IA') {
        const legales = listarJugadasValidas(est, 'HUMANO_IA');
        if (legales.length > 0) sesion.jugarHumano(legales[0].tile, legales[0].extreme);
        else sesion.pasarHumano();
      }
    }

    const est = sesion.obtenerEstadoParaCliente();
    assert.ok(est);
    assert.strictEqual(est.botsIaMeta.nivelBots, 5);
    assert.strictEqual(est.botsIaMeta.nivelesPorBot.BOT_IA_ESTE, 5);
    assert.strictEqual(est.botsIaMeta.nivelesPorBot.BOT_IA_COMPANERO, 5);
    assert.strictEqual(est.botsIaMeta.nivelesPorBot.BOT_IA_OESTE, 5);
    assert.ok(est.botsIaMeta.ritmoNivel5Ms);

    // Cero deducciones humanas expuestas en resumenPublico.jugadores
    for (const j of Object.values(est.botsIaMeta.resumenPublico.jugadores)) {
      assert.strictEqual(j.fallasSenalRapida, undefined, 'No debe filtrar fallasSenalRapida al cliente');
    }

    // Verificar evento público mínimo y seq monotónico
    const seqs = [];
    for (const e of estados) {
      if (e.senalRapidaEvento) {
        assert.deepStrictEqual(
          Object.keys(e.senalRapidaEvento).sort(),
          ['duracionMs', 'playerId', 'ronda', 'seq', 'turno']
        );
        if (seqs.length === 0 || seqs[seqs.length - 1] !== e.senalRapidaEvento.seq) {
          seqs.push(e.senalRapidaEvento.seq);
        }
      }
    }
    assert.ok(seqs.length >= 1, 'Debe emitirse al menos un senalRapidaEvento en N5');
    for (let i = 1; i < seqs.length; i++) {
      assert.ok(seqs[i] > seqs[i - 1], 'seq debe ser estrictamente monotónico');
    }

    // Anti-spoiler oculta matrizNivel5 cuando Juego Limpio está activo
    if (!est.gameOver) {
      const histLimpio = sesion.obtenerHistorialFiltrado();
      const entryBot = histLimpio.find((h) => !h.esHumano && h.nivel === 5 && h.origen === 'n5_consenso');
      if (entryBot) {
        assert.strictEqual(entryBot.ocultoPorAntiSpoiler, true);
        assert.strictEqual(entryBot.matrizNivel5, null);
      }
    }
  } finally {
    sesion.stop();
  }
});

test('Fase 3 - Persistencia, Replay y Auditoría preservan `+` solo en N5+ (y omiten en N4)', async () => {
  const idN5 = `test_f3_persist_n5_${process.pid}`;
  const idN4 = `test_f3_persist_n4_${process.pid}`;
  try {
    const jugadoresN5 = [
      { id: 'J0', nombre: 'Humano', silla: 0, equipo: 'A', esBot: false, nivel: null, fichasIniciales: [{ left: 6, right: 4 }, { left: 5, right: 3 }, { left: 4, right: 2 }, { left: 3, right: 1 }, { left: 2, right: 0 }, { left: 1, right: 0 }, { left: 0, right: 0 }] },
      { id: 'J1', nombre: 'Bot1', silla: 1, equipo: 'B', esBot: true, nivel: 5, fichasIniciales: [{ left: 6, right: 6 }, { left: 5, right: 5 }, { left: 4, right: 4 }, { left: 3, right: 3 }, { left: 2, right: 2 }, { left: 1, right: 1 }, { left: 5, right: 4 }] },
      { id: 'J2', nombre: 'Bot2', silla: 2, equipo: 'A', esBot: true, nivel: 5, fichasIniciales: [{ left: 6, right: 5 }, { left: 6, right: 3 }, { left: 6, right: 2 }, { left: 6, right: 1 }, { left: 6, right: 0 }, { left: 5, right: 2 }, { left: 4, right: 3 }] },
      { id: 'J3', nombre: 'Bot3', silla: 3, equipo: 'B', esBot: true, nivel: 5, fichasIniciales: [{ left: 5, right: 1 }, { left: 5, right: 0 }, { left: 4, right: 1 }, { left: 4, right: 0 }, { left: 3, right: 2 }, { left: 3, right: 0 }, { left: 2, right: 1 }] }
    ];
    const rondaN5 = {
      roundNumber: 1,
      nivelBots: 5,
      usarSenalRapida: true,
      salidorId: 'J1',
      requireDoubleSix: true,
      jugadores: jugadoresN5,
      acciones: [
        { paso: 1, jugadorId: 'J1', tipo: 'jugar', ficha: { left: 6, right: 6 }, extremo: 'CENTER', senalRapida: true },
        { paso: 2, jugadorId: 'J2', tipo: 'jugar', ficha: { left: 6, right: 5 }, extremo: 'LEFT', senalRapida: false }
      ]
    };

    guardarRondaEnPartida(idN5, { nombreHumano: 'Wilmer', nivelBots: 5, usarSenalRapida: true, nivelesPorBot: { BOT_IA_ESTE: 5 } }, rondaN5);
    const cargadaN5 = cargarPartidaGuardada(idN5);
    assert.strictEqual(cargadaN5.nivelBots, 5);
    assert.strictEqual(cargadaN5.rondas[0].nivelBots, 5);
    assert.strictEqual(cargadaN5.rondas[0].acciones[0].senalRapida, true);

    const replayN5 = construirReplayCanonicoDeRonda(cargadaN5.rondas[0]);
    assert.strictEqual(replayN5.nivelBots, 5);
    assert.strictEqual(replayN5.acciones[0].senalRapida, true);
    assert.strictEqual(replayN5.acciones[1].senalRapida, false);

    // Reconstrucción para auditoría debe deducir falla 6 por `+` en salida obligada [6|6]
    const recon = reconstruirEstadoHastaPaso(cargadaN5.rondas[0], 2);
    assert.deepStrictEqual(recon.memoria.jugadores.J1.fallasSenalRapida, [6]);

    const aud = await auditarRondaMonteCarlo(cargadaN5.rondas[0], { playoutsPorOpcion: 20, timeoutPorTurnoMs: 250 });
    assert.strictEqual(aud.ok, true);

    // N4 no persiste ni emite senalRapida en replay
    const rondaN4 = {
      roundNumber: 1,
      nivelBots: 4,
      salidorId: 'J1',
      requireDoubleSix: true,
      jugadores: jugadoresN5.map((j) => ({ ...j, nivel: j.esBot ? 4 : null })),
      acciones: [
        { paso: 1, jugadorId: 'J1', tipo: 'jugar', ficha: { left: 6, right: 6 }, extremo: 'CENTER' }
      ]
    };
    guardarRondaEnPartida(idN4, { nombreHumano: 'Wilmer', nivelBots: 4 }, rondaN4);
    const cargadaN4 = cargarPartidaGuardada(idN4);
    const replayN4 = construirReplayCanonicoDeRonda(cargadaN4.rondas[0]);
    assert.strictEqual(Object.prototype.hasOwnProperty.call(replayN4.acciones[0], 'senalRapida'), false);
  } finally {
    eliminarPartidaGuardada(idN5);
    eliminarPartidaGuardada(idN4);
  }
});

test('Fase 3 - GUEST: default N5, N1/N2 no consumen plaza GeminiGuard y senalRapidaEvento en N5', async () => {
  const dbPath = path.join(__dirname, '..', 'data', `test_f3_guest_${process.pid}.db`);
  let sesionN2 = null;
  let sesionN5 = null;
  try {
    const db = obtenerDB(dbPath);
    inicializarEsquema(db);
    resetearEstadoGeminiGuard(db);
    setGeminiManual(true, { actor: 'test', dbOpcional: db });

    assert.strictEqual(NIVEL_BOTS_GUEST, 5);
    const inv1 = crearInvitacion({ label: 'Guest N2', maxUses: 5, expiresInHours: 4 }, db);
    const inv2 = crearInvitacion({ label: 'Guest N5', maxUses: 5, expiresInHours: 4 }, db);

    const eventosN5 = [];
    sesionN2 = crearSesionGuest({
      inviteToken: inv1.invite.token,
      inviteId: inv1.invite.id,
      attemptId: 0,
      nickname: 'InvitadoN2',
      nivelBots: 2,
      dbOpcional: db,
      sinTiemposAnimacion: true,
      decisionService: crearMockDecisionServiceConSenal(true)
    });
    sesionN2.iniciarPartida();
    assert.strictEqual(sesionN2.nivelBots, 2);
    assert.strictEqual(obtenerEstadoGeminiGuard(db).activeSlots, 0, 'N2 en GUEST no debe ocupar plaza GeminiGuard');

    sesionN5 = crearSesionGuest({
      inviteToken: inv2.invite.token,
      inviteId: inv2.invite.id,
      attemptId: 0,
      nickname: 'InvitadoN5',
      usarSenalRapida: true,
      dbOpcional: db,
      sinTiemposAnimacion: true,
      decisionService: crearMockDecisionServiceConSenal(true),
      emitir: (ev, data) => {
        if (ev === 'guest_gameState') eventosN5.push(data);
      }
    });
    sesionN5.iniciarPartida();
    assert.strictEqual(sesionN5.nivelBots, 5);
    assert.strictEqual(obtenerEstadoGeminiGuard(db).activeSlots, 1, 'N5 en GUEST debe solicitar plaza GeminiGuard');

    for (let i = 0; i < 6; i++) {
      await new Promise((r) => setTimeout(r, 20));
      const est = sesionN5.obtenerEstadoParaCliente();
      if (!est || est.gameOver) break;
      if (est.currentTurn === 'HUMANO_GUEST') {
        const legales = listarJugadasValidas(est, 'HUMANO_GUEST');
        if (legales.length > 0) sesionN5.jugarHumano(legales[0].tile, legales[0].extreme);
        else sesionN5.pasarHumano();
      }
    }

    const evtConSenal = eventosN5.find((e) => e.senalRapidaEvento);
    assert.ok(evtConSenal, 'GUEST en N5 debe emitir senalRapidaEvento');
    assert.deepStrictEqual(
      Object.keys(evtConSenal.senalRapidaEvento).sort(),
      ['duracionMs', 'playerId', 'ronda', 'seq', 'turno']
    );
  } finally {
    if (sesionN2) sesionN2.stop();
    if (sesionN5) sesionN5.stop();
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

test('Fase 3 - HUMANO (Multijugador): default N5 uniforme, 0 Gemini, reemplazo hereda nivel y senalRapidaEvento', async () => {
  const sala = crearSala({
    id_usuario: 'HUM_F3',
    nombre_usuario: 'Wilmer',
    nombre_sala: 'Sala N5 Default',
    usarSenalRapida: true
  });
  const resSala = resumenSala(sala);
  assert.strictEqual(resSala.nivelBots, 5);
  assert.strictEqual(resSala.botLevel, 'N5');

  sala.sillas[1] = { silla: 1, tipo: 'bot', nombre: 'Huracán', id: 'BOT_HURACAN', avatar: 'bot_icon', jugador: { id: 'BOT_HURACAN', nombre: 'Huracán', tipo: 'BOT', avatar: 'bot_icon' } };
  sala.sillas[2] = { silla: 2, tipo: 'bot', nombre: 'Tigre', id: 'BOT_TIGRE', avatar: 'bot_icon', jugador: { id: 'BOT_TIGRE', nombre: 'Tigre', tipo: 'BOT', avatar: 'bot_icon' } };
  sala.sillas[3] = { silla: 3, tipo: 'bot', nombre: 'Halcón', id: 'BOT_HALCON', avatar: 'bot_icon', jugador: { id: 'BOT_HALCON', nombre: 'Halcón', tipo: 'BOT', avatar: 'bot_icon' } };
  sala.jugadores = [
    { id: 'HUM_F3', nombre: 'Wilmer', tipo: 'HUMANO', silla: 0, avatar: 'human_icon' },
    { id: 'BOT_HURACAN', nombre: 'Huracán', tipo: 'BOT', silla: 1, avatar: 'bot_icon' },
    { id: 'BOT_TIGRE', nombre: 'Tigre', tipo: 'BOT', silla: 2, avatar: 'bot_icon' },
    { id: 'BOT_HALCON', nombre: 'Halcón', tipo: 'BOT', silla: 3, avatar: 'bot_icon' }
  ];
  sala.turnOrder = sala.jugadores.map((j) => j.id);
  sala.teams = {
    team1: { id: 'team1', name: 'Wilmer-Tigre', players: ['HUM_F3', 'BOT_TIGRE'], sillas: [0, 2] },
    team2: { id: 'team2', name: 'Huracán-Halcón', players: ['BOT_HURACAN', 'BOT_HALCON'], sillas: [1, 3] }
  };
  sala.estado = 'INICIADA';

  const emitidos = [];
  const sockH = {
    id: 'sock_f3',
    tipo: 'HUMANO',
    id_usuario: 'HUM_F3',
    nombre_usuario: 'Wilmer',
    sala_id: sala.id_sala,
    emit: (ev, payload) => {
      if (ev === 'sala_gameState') emitidos.push(payload);
    }
  };
  const io = crearMockIoSala([sockH]);
  const llamadasSpy = [];
  const baseSpy = crearMockDecisionServiceConSenal(true);
  const sesion = crearSesionJuego({
    sala,
    io,
    onFinalizar: () => {},
    sinTiemposAnimacion: true,
    decisionService: {
      async getMove(mem, botId, mano, perfil) {
        llamadasSpy.push(perfil);
        return baseSpy.getMove(mem, botId, mano, perfil);
      }
    }
  });
  sala.sesion = sesion;

  try {
    const stIni = sesion.getState();
    assert.strictEqual(stIni.nivelBots, 5);
    assert.strictEqual(stIni.botLevel, 'N5');
    for (const p of stIni.players.filter((x) => x.type === 'bot')) {
      assert.strictEqual(p.botLevel, 'N5');
      assert.strictEqual(p.nivel, 5);
    }

    for (let i = 0; i < 8; i++) {
      await new Promise((r) => setTimeout(r, 20));
      const st = sesion.getState();
      if (!st || st.gameOver) break;
      if (st.currentTurn === 'HUM_F3' && !st.turnLocked) {
        const validas = listarJugadasValidas(st, 'HUM_F3');
        if (validas.length > 0) sesion.jugar(sockH, { tile: validas[0].tile, extreme: validas[0].extreme });
        else sesion.pasar(sockH);
      }
    }

    assert.ok(llamadasSpy.length > 0);
    for (const call of llamadasSpy) {
      assert.strictEqual(call.nivel, 'N5');
      assert.strictEqual(call.permitirGemini, false);
      assert.strictEqual(call.maxLlamadasPorMano, 0);
    }

    const evt = emitidos.find((e) => e && e.senalRapidaEvento);
    assert.ok(evt, 'Multijugador N5 debe emitir senalRapidaEvento mínimo');
    assert.deepStrictEqual(
      Object.keys(evt.senalRapidaEvento).sort(),
      ['duracionMs', 'playerId', 'ronda', 'seq', 'turno']
    );

    sesion.reemplazarPorBot('HUM_F3', 'BotReemplazo');
    const reemplazo = sesion.getState().players.find((p) => p.id === 'HUM_F3');
    assert.strictEqual(reemplazo.botLevel, 'N5');
    assert.strictEqual(reemplazo.nivel, 5);
  } finally {
    sesion.stop();
    destruirSalaCompleta(sala.id_sala, io, 'fin_test_f3');
  }
});

test('Fase 3 - TORNEO_IA: default N5 en vivo (0 Gemini BOTS_VISIBLE), selector N1-N5 y BOTS_HEADLESS en N1 0ms', async () => {
  const eq = await generarEquiposTorneoIA({ nombreHumano: 'William', usarGemini: false });
  const torneo = crearTorneoIA({
    name: 'Torneo F3 N5',
    teams: eq.teams,
    source: eq.source,
    preserveOrder: true
  });
  assert.strictEqual(torneo.meta.nivelBotsVivo, 5);
  assert.strictEqual(torneo.meta.botLevelVivo, 'N5');

  const cfgVis = obtenerConfigModoIA('BOTS_VISIBLE');
  assert.strictEqual(cfgVis.botLevel, 'N5');
  assert.strictEqual(cfgVis.permitirGemini, false);
  assert.strictEqual(cfgVis.geminiMaxLlamadasPorMano, 0);

  const cfgHum = obtenerConfigModoIA('HUMAN_VS_BOTS');
  assert.strictEqual(cfgHum.botLevel, 'N5');
  assert.strictEqual(cfgHum.geminiMaxLlamadasPorMano, 21);

  assert.strictEqual(calcularRitmoJugadaMs('BOTS_VISIBLE', false, () => 0, { nivelBots: 5, senalRapida: true, usarSenalRapida: true }).objetivoMs, 2000);
  assert.strictEqual(calcularRitmoJugadaMs('BOTS_VISIBLE', false, () => 0.9999, { nivelBots: 5, senalRapida: false, usarSenalRapida: true }).objetivoMs, 7500);
  assert.strictEqual(calcularRitmoJugadaMs('BOTS_VISIBLE', false, () => 0, { nivelBots: 5, senalRapida: true }).objetivoMs, 4000);

  // BOTS_HEADLESS sigue en N1 a 0 ms
  const resHeadless = await simularPartidoHeadlessIA({
    matchId: 'F1_A_R1_M1',
    teamA: torneo.teams[2],
    teamB: torneo.teams[3],
    targetPoints: 100
  });
  assert.strictEqual(resHeadless.botLevel, 'N1');
  assert.strictEqual(resHeadless.executionMode, 'BOTS_HEADLESS');

  // BOTS_VISIBLE default N5 con senalRapidaEvento mínimo y 0 Gemini
  const emitidos = [];
  const sesion = crearSesionTorneoIA({
    torneoId: torneo.id,
    match: { matchId: 'F1_A_R1_M2', phase: 1, round: 1, groupId: 'A' },
    teamA: torneo.teams[2],
    teamB: torneo.teams[3],
    executionMode: 'BOTS_VISIBLE',
    usarSenalRapida: true,
    sinTiemposAnimacion: true,
    decisionService: crearMockDecisionServiceConSenal(true),
    emitir: (ev, data) => {
      if (ev === 'torneo_ia_gameState') emitidos.push(data);
    }
  });
  try {
    await new Promise((r) => setTimeout(r, 40));
    const st = sesion.getState();
    assert.strictEqual(st.torneoIaMeta.botLevel, 'N5');
    assert.strictEqual(st.torneoIaMeta.nivelBots, 5);
    assert.strictEqual(st.torneoIaMeta.geminiMaxLlamadasPorMano, 0);
    const conEvt = emitidos.find((e) => e && e.senalRapidaEvento);
    assert.ok(conEvt, 'Torneo BOTS_VISIBLE N5 debe emitir senalRapidaEvento');
    assert.deepStrictEqual(
      Object.keys(conEvt.senalRapidaEvento).sort(),
      ['duracionMs', 'playerId', 'ronda', 'seq', 'turno']
    );
  } finally {
    sesion.stop();
  }
});

async function ejecutar() {
  let ok = 0;
  for (let i = 0; i < pruebas.length; i++) {
    const t = pruebas[i];
    await t.fn();
    ok += 1;
    console.log(`  [OK] ${t.nombre}`);
  }
  console.log(`\nTotal Nivel 5 (Fase 2): ${ok}/${pruebas.length} pruebas aprobadas.`);
}

ejecutar().catch((err) => {
  console.error('\n[FALLO]', err);
  process.exit(1);
});
