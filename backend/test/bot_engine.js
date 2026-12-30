'use strict';

/**
 * Suite CLI de verificación para Fase 1 — backend/bot-engine/
 * Ejecutar con: node backend/test/bot_engine.js
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const {
  TOTAL_FICHAS_POR_PINTA,
  MAZO_COMPLETO,
  claveFicha,
  crearMemoriaPublica,
  registrarInicioMano,
  registrarJugada,
  registrarPaso,
  obtenerResumenPublico
} = require('../bot-engine/memoriaPublica');

const {
  TOTAL_PIPS_MAZO,
  UMBRAL_FICHA_PESADA_PIPS,
  listarJugadasLegalesLocal,
  deduplicarJugadasEspejo,
  calcularBalancePuntos,
  calcularPresionPuntos,
  calcularCotasPipsCompaneroCapaA,
  evaluarTranca100Segura,
  construirContextoBot
} = require('../bot-engine/contextoBot');

const {
  evaluarSalidaLibre
} = require('../bot-engine/reglasSalida');

const {
  decidirNivel1
} = require('../bot-engine/heuristicaNivel1');

const {
  generarDeterminizacion,
  calcularPesoMundo
} = require('../bot-engine/determinizador');

const {
  construirModeloCreencias,
  deducirCapaExacta
} = require('../bot-engine/modeloCreencias');

const {
  NIVEL_MINIMO_SENAL_RAPIDA,
  UMBRAL_SALIDA_LIBRE_FUERTE,
  TIPOS_SENAL_RAPIDA,
  esBotElegibleSenalRapida,
  contarFichasDePinta,
  evaluarSenalRapida
} = require('../bot-engine/protocoloSenalRapida');

const {
  evaluarFinalDosFichas,
  evaluarSolverFinales
} = require('../bot-engine/solverFinales');

const {
  evaluarOpcionesMonteCarlo
} = require('../bot-engine/monteCarlo');

const {
  crearBotDecisionService
} = require('../bot-engine/botDecisionService');

const {
  obtenerListaModelos,
  construirPayloadEjecutivo,
  consultarGeminiBot,
  consultarGeminiNivel4,
  consultarCoachGemini,
  generarResumenPostMano,
  consultarPreguntaJugadaGemini,
  consultarExplicacionTutorGemini
} = require('../bot-engine/geminiStrategist');

const {
  evaluarEstadisticaBasicaN4,
  evaluarHeuristicaCooperativaN4,
  calcularBonoBloqueoN4
} = require('../bot-engine/evaluadorNivel4');

const {
  requiereGeminiNivel4,
  resolverMatrizDecisionN4
} = require('../bot-engine/orquestadorNivel4');

const {
  guardarRondaEnPartida,
  actualizarAuditoriaRonda,
  cargarPartidaGuardada,
  listarPartidasGuardadas,
  eliminarPartidaGuardada,
  construirReplayCanonicoDeRonda
} = require('../bot-engine/persistenciaBots');

const {
  SIMBOLOS_TUTOR,
  reconstruirEstadoHastaPaso,
  auditarRondaMonteCarlo,
  auditarPartidaCompleta,
  clasificarJugada
} = require('../bot-engine/auditorPartida');

const {
  crearSesionBotsAvanzados,
  normalizarNivelBot,
  calcularRitmoTurnoBotMs,
  calcularDemoraRestanteMs
} = require('../bot-engine/sesionBotsAvanzados');

const pruebasPendientes = [];

function test(nombre, fn) {
  pruebasPendientes.push({ nombre, fn });
}

function crearJugadoresBase() {
  return [
    { id: 'J0', nombre: 'Humano', equipo: 'A', asiento: 0 },
    { id: 'J1', nombre: 'Bot_Este', equipo: 'B', asiento: 1 },
    { id: 'J2', nombre: 'Bot_Companero', equipo: 'A', asiento: 2 },
    { id: 'J3', nombre: 'Bot_Oeste', equipo: 'B', asiento: 3 }
  ];
}

console.log('=== Pruebas Fase 1: backend/bot-engine ===');

// 1. Configuración JSON
test('Config bots_avanzados_config.json es JSON válido con 3 niveles y topes', () => {
  const ruta = path.join(__dirname, '..', 'bot-engine', 'config', 'bots_avanzados_config.json');
  const cfg = JSON.parse(fs.readFileSync(ruta, 'utf8'));
  assert.strictEqual(cfg.niveles['1'].usaMonteCarlo, false);
  assert.strictEqual(cfg.niveles['1'].usaGemini, false);
  assert.strictEqual(cfg.niveles['2'].usaMonteCarlo, true);
  assert.strictEqual(cfg.niveles['2'].usaGemini, false);
  assert.strictEqual(cfg.niveles['3'].usaMonteCarlo, true);
  assert.strictEqual(cfg.niveles['3'].usaGemini, true);
  assert.strictEqual(cfg.gemini.umbralEmpatePct, 8);
  assert.strictEqual(cfg.gemini.maxLlamadasPorMano, 4);
});

// 2. MemoriaPublica — invariante doble = 1, faltantes, pintasMuertas, fallasConfirmadas
test('MemoriaPublica: mazo de 28 fichas y dobles cuentan UNA sola vez', () => {
  assert.strictEqual(MAZO_COMPLETO.length, 28);
  assert.strictEqual(TOTAL_FICHAS_POR_PINTA, 7);

  const mem = crearMemoriaPublica({ partidaId: 'test_1', jugadores: crearJugadoresBase() });
  registrarInicioMano(mem, { manoNumero: 1, salidorId: 'J0', requireDoubleSix: true });

  // J0 sale con [6|6]: debe descontar 1 sola vez del 6 (quedan 6)
  registrarJugada(mem, { jugadorId: 'J0', ficha: { left: 6, right: 6 }, extremo: 'CENTER' });
  assert.strictEqual(mem.pintasEnMesa[6], 1);
  assert.strictEqual(mem.inventarioPintas[6], 6);

  // J1 juega [6|4] por LEFT: descuenta 6 (->5) y 4 (->6)
  registrarJugada(mem, { jugadorId: 'J1', ficha: { left: 6, right: 4 }, extremo: 'LEFT' });
  assert.strictEqual(mem.pintasEnMesa[6], 2);
  assert.strictEqual(mem.inventarioPintas[6], 5);
  assert.strictEqual(mem.pintasEnMesa[4], 1);
  assert.strictEqual(mem.inventarioPintas[4], 6);
  assert.deepStrictEqual(mem.tablero.extremos, { leftValue: 4, rightValue: 6 });

  // J2 pasa con extremos 4 y 6: registra fallas 100% confirmadas [4, 6]
  registrarPaso(mem, { jugadorId: 'J2' });
  assert.deepStrictEqual(mem.jugadores.J2.fallasConfirmadas, [4, 6]);
  assert.strictEqual(mem.jugadores.J2.pintasEvitadas, undefined);
  assert.strictEqual(mem.meta.pasesConsecutivos, 1);

  const resumen = obtenerResumenPublico(mem);
  assert.strictEqual(resumen.tablero.totalFichasEnMesa, 2);
  assert.strictEqual(resumen.tablero.historialCompleto.length, 3);
});

test('MemoriaPublica: pinta entra en pintasMuertas exactamente al llegar a 7 fichas', () => {
  const mem = crearMemoriaPublica({ jugadores: crearJugadoresBase() });
  registrarInicioMano(mem, { manoNumero: 2, salidorId: 'J0' });

  const fichasDelSeis = [
    { left: 6, right: 6 },
    { left: 6, right: 5 },
    { left: 6, right: 4 },
    { left: 6, right: 3 },
    { left: 6, right: 2 },
    { left: 6, right: 1 },
    { left: 6, right: 0 }
  ];

  // Simular colocación legal alternada cerrando el 6 al final
  registrarJugada(mem, { jugadorId: 'J0', ficha: fichasDelSeis[0], extremo: 'CENTER' });
  registrarJugada(mem, { jugadorId: 'J1', ficha: fichasDelSeis[1], extremo: 'LEFT' });
  registrarJugada(mem, { jugadorId: 'J2', ficha: fichasDelSeis[2], extremo: 'RIGHT' });
  assert.strictEqual(mem.pintasEnMesa[6], 3);
  assert.strictEqual(mem.pintasMuertas.includes(6), false);

  // Jugar resto de fichas con 6 en mesa (forzando extremos resultantes para test de conteo)
  for (let i = 3; i < 7; i++) {
    registrarJugada(mem, {
      jugadorId: `J${i % 4}`,
      ficha: fichasDelSeis[i],
      extremo: 'LEFT',
      extremosResultantes: { leftValue: 6, rightValue: 6 }
    });
  }

  assert.strictEqual(mem.pintasEnMesa[6], 7);
  assert.strictEqual(mem.inventarioPintas[6], 0);
  assert.strictEqual(mem.pintasMuertas.includes(6), true);
});

// 3. ContextoBot — doble sobre doble, deduplicación espejo y oxígeno oculto
test('ContextoBot: prohíbe doble sobre doble y deduplica extremos espejo', () => {
  const mem = crearMemoriaPublica({ jugadores: crearJugadoresBase() });
  registrarInicioMano(mem, { manoNumero: 2, salidorId: 'J0' });

  // Mesa: [4|4] en el centro -> extremos 4 y 4, último en ambos extremos es doble [4|4]
  registrarJugada(mem, { jugadorId: 'J0', ficha: { left: 4, right: 4 }, extremo: 'CENTER' });

  // J1 intenta evaluar mano con [4|2] (juega en ambos extremos iguales)
  const manoJ1 = [{ left: 4, right: 2 }, { left: 3, right: 1 }];
  const legales = listarJugadasLegalesLocal(manoJ1, mem.tablero);
  assert.strictEqual(legales.length, 2); // LEFT y RIGHT

  const unicas = deduplicarJugadasEspejo(legales, mem.tablero);
  assert.strictEqual(unicas.length, 1);
  assert.strictEqual(unicas[0].extreme, 'LEFT'); // conteoLados 0 <= 0 -> LEFT

  // J1 juega [4|2] por LEFT y J2 juega [2|2] por LEFT -> último en LEFT es doble [2|2]
  registrarJugada(mem, { jugadorId: 'J1', ficha: { left: 4, right: 2 }, extremo: 'LEFT' });
  registrarJugada(mem, { jugadorId: 'J2', ficha: { left: 2, right: 2 }, extremo: 'LEFT' });

  // Si un jugador tuviera hipotéticamente otro doble para pegar sobre [2|2] en LEFT, debe bloquearse
  const legalesDoble = listarJugadasLegalesLocal([{ left: 2, right: 2 }], mem.tablero);
  assert.strictEqual(legalesDoble.length, 0);
});

// 4. Tranca 100% segura vs veto de tranca insegura vs dominó inmediato
test('ContextoBot: permite tranca SOLO si garantiza 100% de victoria en peor caso', () => {
  const mem = crearMemoriaPublica({ jugadores: crearJugadoresBase() });
  registrarInicioMano(mem, { manoNumero: 3, salidorId: 'J0' });

  // Construir escenario de final de mano donde ya se jugaron 6 fichas del 0 y 17 fichas en total
  // Dejamos exactamente 24 fichas en mesa + 4 en manos:
  // J0 (yo, equipo A): tiene [0|2] (que cierra el 0 con 7/7) y [5|1] (no cierra) y [1|0] (restante: 1 pt)
  // Esperen: ajustemos exacto para 28 fichas exactas sin duplicados.
  const manoJ0 = [
    { left: 0, right: 2 }, // cierra si extremos son 2 y 0 -> deja 0 y 0 con 7 fichas del 0
    { left: 0, right: 1 }, // 1 punto restante si juega [0|2]
    { left: 2, right: 1 }  // alternativa segura que no cierra
  ];
  const ocultasDefinidas = [
    { left: 6, right: 5 }, // 11 pts
    { left: 6, right: 4 }, // 10 pts
    { left: 6, right: 3 }  // 9 pts
  ];
  // Las otras 22 fichas van a la mesa (incluyendo las otras 5 fichas del 0: 0-0, 0-3, 0-4, 0-5, 0-6)
  const clavesExcluidas = new Set([...manoJ0, ...ocultasDefinidas].map(claveFicha));
  const enMesa = MAZO_COMPLETO.filter((f) => !clavesExcluidas.has(claveFicha(f)));
  assert.strictEqual(enMesa.length, 22);

  // Cargar las 22 fichas en mesa y fijar extremos { leftValue: 2, rightValue: 0 }
  mem.tablero.fichasJugadas = enMesa.map((f) => ({ ...f }));
  mem.tablero.clavesJugadas = enMesa.map(claveFicha);
  mem.tablero.totalFichasEnMesa = enMesa.length;
  mem.tablero.extremos = { leftValue: 2, rightValue: 0 };
  mem.tablero.ultimoEnExtremo = { LEFT: { left: 3, right: 2 }, RIGHT: { left: 4, right: 0 } };
  // Recalcular pintasEnMesa exactas de las 22 fichas
  for (let p = 0; p <= 6; p++) {
    mem.pintasEnMesa[p] = 0;
  }
  for (const f of enMesa) {
    mem.pintasEnMesa[f.left] += 1;
    if (f.right !== f.left) mem.pintasEnMesa[f.right] += 1;
  }
  for (let p = 0; p <= 6; p++) {
    mem.inventarioPintas[p] = 7 - mem.pintasEnMesa[p];
  }
  // Verificar: del 0 en mesa hay 5 (0-0, 0-3, 0-4, 0-5, 0-6) y en manoJ0 hay 0-2 y 0-1 -> total 7.
  // Para probar auto_deadlock con 7/7 en mesa al jugar [0|2], pongamos [0|1] también en mesa y demos [1|1] a J0!
  const ficha01 = { left: 0, right: 1 };
  const manoJ0CasoSeguro = [
    { left: 0, right: 2 }, // al jugar sobre LEFT=2 deja 0-0 y 7 fichas del 0 en mesa -> auto_deadlock!
    { left: 1, right: 1 }, // 2 pts restantes
    { left: 2, right: 1 }  // alternativa que no cierra (3 pts)
  ];
  const ocultasCaso = [
    { left: 6, right: 5 }, // 11 pts
    { left: 6, right: 4 }, // 10 pts
    { left: 6, right: 3 }  // 9 pts
  ];
  const excl2 = new Set([...manoJ0CasoSeguro, ...ocultasCaso].map(claveFicha));
  const enMesa2 = MAZO_COMPLETO.filter((f) => !excl2.has(claveFicha(f)));
  assert.strictEqual(enMesa2.length, 22);
  assert.strictEqual(enMesa2.some((f) => claveFicha(f) === claveFicha(ficha01)), true);

  mem.tablero.fichasJugadas = enMesa2.map((f) => ({ ...f }));
  mem.tablero.clavesJugadas = enMesa2.map(claveFicha);
  mem.tablero.totalFichasEnMesa = enMesa2.length;
  for (let p = 0; p <= 6; p++) mem.pintasEnMesa[p] = 0;
  for (const f of enMesa2) {
    mem.pintasEnMesa[f.left] += 1;
    if (f.right !== f.left) mem.pintasEnMesa[f.right] += 1;
  }
  for (let p = 0; p <= 6; p++) mem.inventarioPintas[p] = 7 - mem.pintasEnMesa[p];
  assert.strictEqual(mem.pintasEnMesa[0], 6); // falta solo [0|2] para 7/7

  // Distribución: J2 (compañero) tiene 1 ficha, J1 y J3 (rivales) tienen 1 y 1 (total 3 ocultas = 30 pts)
  // Peor caso: J2 tiene la más pesada (11 pts) + J0 restante ([1|1]+[2|1] = 5 pts) => Nosotros = 16 pts
  // Rivales tienen al menos 10 + 9 = 19 pts => 16 < 19 => 100% SEGURA!
  mem.jugadores.J0.fichasEnMano = 3;
  mem.jugadores.J1.fichasEnMano = 1;
  mem.jugadores.J2.fichasEnMano = 1;
  mem.jugadores.J3.fichasEnMano = 1;

  const ctxSeguro = construirContextoBot(mem, 'J0', manoJ0CasoSeguro);
  const candTranca = ctxSeguro.candidatas.find(
    (c) => claveFicha(c.tile) === '2-0' && c.extreme === 'LEFT'
  );
  assert.ok(candTranca, 'La tranca 100% segura debe permanecer en candidatas');
  assert.strictEqual(candTranca.evaluacionTranca.cierraMesa, true);
  assert.strictEqual(candTranca.evaluacionTranca.tranca100Segura, true);
  assert.strictEqual(candTranca.evaluacionTranca.peorCasoNosotros, 16);
  assert.strictEqual(candTranca.evaluacionTranca.peorCasoRivales, 19);

  // Ahora cambiamos el reparto: J2 (compañero) tiene 2 fichas y J1 tiene 1, J3 tiene 0.
  // Peor caso: J2 tiene 11 + 10 = 21 pts + J0 (5 pts) = 26 pts vs Rivales 9 pts -> INSEGURA -> debe VETARSE!
  mem.jugadores.J2.fichasEnMano = 2;
  mem.jugadores.J1.fichasEnMano = 1;
  mem.jugadores.J3.fichasEnMano = 0;

  const ctxInseguro = construirContextoBot(mem, 'J0', manoJ0CasoSeguro);
  const fueVetada = ctxInseguro.vetadasTranca.some(
    (c) => claveFicha(c.tile) === '2-0' && c.extreme === 'LEFT'
  );
  assert.strictEqual(fueVetada, true, 'La tranca sin certeza 100% debe ser vetada si hay otra jugada');
  assert.strictEqual(
    ctxInseguro.candidatas.some((c) => claveFicha(c.tile) === '2-0' && c.extreme === 'LEFT'),
    false
  );

  // Caso dominó inmediato: si J0 solo tiene [0|2] en mano, nunca se veta aunque cierre 7/7
  mem.jugadores.J0.fichasEnMano = 1;
  const evalDomino = evaluarTranca100Segura(
    {
      tile: { left: 0, right: 2 },
      extreme: 'LEFT',
      extremosResultantes: { leftValue: 0, rightValue: 0 }
    },
    [{ left: 0, right: 2 }],
    mem,
    'J0'
  );
  assert.strictEqual(evalDomino.esDominoInmediato, true);
  assert.strictEqual(evalDomino.cierraMesa, false);
});

// 5. Reglas de salida mejoradas (prioridad dobles en pelo 4/5/6 + doctrina venezolana)
test('ReglasSalida: salida obligada [6|6] en Ronda 1', () => {
  const mano = [
    { left: 6, right: 6 }, { left: 5, right: 5 }, { left: 4, right: 3 },
    { left: 3, right: 2 }, { left: 2, right: 1 }, { left: 1, right: 0 }, { left: 0, right: 0 }
  ];
  const res = evaluarSalidaLibre(mano, { requireDoubleSix: true });
  assert.strictEqual(claveFicha(res.jugadaRecomendada.tile), '6-6');
  assert.strictEqual(res.reglaId, 'SALIDA_OBLIGADA_6_6');
  assert.strictEqual(res.esAbierta, false);
});

test('ReglasSalida: PRIORIDAD #1 a dobles en pelo altos (6-6 > 5-5 > 4-4) incluso con mayoría de 4', () => {
  // Tiene mayoría de 4 fichas del 3 CON el doble [3|3], pero tiene [4|4] en pelo!
  const mano = [
    { left: 4, right: 4 }, // doble en pelo alto -> DEBE tener prioridad absoluta
    { left: 3, right: 3 },
    { left: 3, right: 2 },
    { left: 3, right: 1 },
    { left: 3, right: 0 },
    { left: 2, right: 1 },
    { left: 1, right: 0 }
  ];
  const res = evaluarSalidaLibre(mano, { requireDoubleSix: false });
  assert.strictEqual(claveFicha(res.jugadaRecomendada.tile), '4-4');
  assert.strictEqual(res.reglaId, 'SALIDA_DOBLE_EN_PELO_ALTO');
  assert.strictEqual(res.esAbierta, false);

  // Si tiene [5|5] en pelo y [4|4] en pelo, sale por [5|5]
  const manoDosAltos = [
    { left: 5, right: 5 },
    { left: 4, right: 4 },
    { left: 3, right: 2 },
    { left: 3, right: 1 },
    { left: 2, right: 1 },
    { left: 1, right: 0 },
    { left: 2, right: 0 }
  ];
  const res2 = evaluarSalidaLibre(manoDosAltos, { requireDoubleSix: false });
  assert.strictEqual(claveFicha(res2.jugadaRecomendada.tile), '5-5');
});

test('ReglasSalida: Súper violín 6 con doble sale por la única ficha ajena (sin excepciones) y sin doble por mixta apoyada', () => {
  const mano = [
    { left: 3, right: 3 },
    { left: 3, right: 6 },
    { left: 3, right: 5 },
    { left: 3, right: 4 },
    { left: 3, right: 2 },
    { left: 3, right: 1 },
    { left: 5, right: 2 } // única ficha ajena
  ];
  const res = evaluarSalidaLibre(mano, { requireDoubleSix: false });
  assert.strictEqual(claveFicha(res.jugadaRecomendada.tile), '5-2');
  assert.strictEqual(res.reglaId, 'SALIDA_SUPER_VIOLIN_6_CON_DOBLE');

  // Violín 6 con doble + única ficha ajena [6|6] en pelo -> sale [6|6] sin excepciones
  const manoAjenaDoble = [
    { left: 0, right: 0 }, { left: 0, right: 5 }, { left: 0, right: 4 },
    { left: 0, right: 3 }, { left: 0, right: 2 }, { left: 0, right: 1 }, { left: 6, right: 6 }
  ];
  const resAjenaDoble = evaluarSalidaLibre(manoAjenaDoble, { requireDoubleSix: false });
  assert.strictEqual(claveFicha(resAjenaDoble.jugadaRecomendada.tile), '6-6');
  assert.strictEqual(resAjenaDoble.reglaId, 'SALIDA_SUPER_VIOLIN_6_CON_DOBLE');

  // Violín 6 sin doble + [3|2] -> sale [0|3] (la mixta más alta del violín con apoyo en 3)
  const manoSinDoble = [
    { left: 0, right: 6 }, { left: 0, right: 5 }, { left: 0, right: 4 },
    { left: 0, right: 3 }, { left: 0, right: 2 }, { left: 0, right: 1 }, { left: 3, right: 2 }
  ];
  const resSinDoble = evaluarSalidaLibre(manoSinDoble, { requireDoubleSix: false });
  assert.strictEqual(claveFicha(resSinDoble.jugadaRecomendada.tile), '3-0');
  assert.strictEqual(resSinDoble.reglaId, 'SALIDA_SUPER_VIOLIN_6_SIN_DOBLE');
});

test('ReglasSalida: Violines de 5 (bajo ficha grande/mixta apoyada, sin doble con doble ajeno y alto con doble)', () => {
  // 1. Violín 5 sin doble + doble ajeno acompañado [5|5] -> sale [5|5]
  const manoSinDobleConAjeno = [
    { left: 1, right: 6 }, { left: 1, right: 5 }, { left: 1, right: 4 },
    { left: 1, right: 3 }, { left: 1, right: 0 }, { left: 5, right: 5 }, { left: 4, right: 2 }
  ];
  const resAjeno = evaluarSalidaLibre(manoSinDobleConAjeno, { requireDoubleSix: false });
  assert.strictEqual(claveFicha(resAjeno.jugadaRecomendada.tile), '5-5');
  assert.strictEqual(resAjeno.reglaId, 'SALIDA_VIOLIN_5_SIN_DOBLE_CON_DOBLE_AJENO');

  // 2. Violín 5 bajo con doble + ficha grande ajena [6|5] con apoyo en ambas puntas por el violín -> sale [6|5]
  const manoFichaGrande = [
    { left: 0, right: 0 }, { left: 0, right: 6 }, { left: 0, right: 5 },
    { left: 0, right: 4 }, { left: 0, right: 3 }, { left: 6, right: 5 }, { left: 4, right: 2 }
  ];
  const resGrande = evaluarSalidaLibre(manoFichaGrande, { requireDoubleSix: false });
  assert.strictEqual(claveFicha(resGrande.jugadaRecomendada.tile), '6-5');
  assert.strictEqual(resGrande.reglaId, 'SALIDA_VIOLIN_5_BAJO_FICHA_GRANDE');

  // 3. Violín 5 bajo con doble sin otro doble y sin ficha grande con doble apoyo -> ficha más alta del violín con apoyo ([0|5])
  const manoMixtaApoyada = [
    { left: 0, right: 0 }, { left: 0, right: 6 }, { left: 0, right: 5 },
    { left: 0, right: 4 }, { left: 0, right: 3 }, { left: 5, right: 2 }, { left: 4, right: 1 }
  ];
  const resMixta = evaluarSalidaLibre(manoMixtaApoyada, { requireDoubleSix: false });
  assert.strictEqual(claveFicha(resMixta.jugadaRecomendada.tile), '5-0');
  assert.strictEqual(resMixta.reglaId, 'SALIDA_VIOLIN_5_BAJO_MIXTA_APOYADA');

  // 4. Violín 5 alto (3..6) con doble y sin otro doble -> sale [3|3]; con otro doble mayor acompañado -> sale [6|6]
  const manoAltoSinOtro = [
    { left: 3, right: 3 }, { left: 3, right: 6 }, { left: 3, right: 5 },
    { left: 3, right: 4 }, { left: 3, right: 1 }, { left: 6, right: 5 }, { left: 4, right: 0 }
  ];
  const resAlto = evaluarSalidaLibre(manoAltoSinOtro, { requireDoubleSix: false });
  assert.strictEqual(claveFicha(resAlto.jugadaRecomendada.tile), '3-3');
  assert.strictEqual(resAlto.reglaId, 'SALIDA_VIOLIN_5_PINTA_ALTA');

  const manoAltoConOtroDoble = [
    { left: 3, right: 3 }, { left: 3, right: 6 }, { left: 3, right: 5 },
    { left: 3, right: 4 }, { left: 3, right: 1 }, { left: 6, right: 6 }, { left: 5, right: 0 }
  ];
  const resAltoOtro = evaluarSalidaLibre(manoAltoConOtroDoble, { requireDoubleSix: false });
  assert.strictEqual(claveFicha(resAltoOtro.jugadaRecomendada.tile), '6-6');
  assert.strictEqual(resAltoOtro.reglaId, 'SALIDA_DOBLE_PROTEGIDO_MAYOR');
});

test('ReglasSalida: Mayoría 4 sin doble esconde la serie y sale por mixta pesada ajena', () => {
  const mano = [
    { left: 5, right: 6 },
    { left: 5, right: 3 },
    { left: 5, right: 2 },
    { left: 5, right: 0 },
    { left: 6, right: 4 }, // ajena más pesada (10 pts)
    { left: 4, right: 1 }, // ajena (5 pts)
    { left: 2, right: 1 }  // ajena (3 pts)
  ];
  const res = evaluarSalidaLibre(mano, { requireDoubleSix: false });
  assert.strictEqual(claveFicha(res.jugadaRecomendada.tile), '6-4');
  assert.strictEqual(res.reglaId, 'SALIDA_MAYORIA_4_SIN_DOBLE');
});

test('ReglasSalida: Doble protegido mayor (Tigre de Carayaca) cuando no hay doble en pelo 4/5/6', () => {
  const mano = [
    { left: 5, right: 5 }, // protegido por [5|1]
    { left: 5, right: 1 },
    { left: 2, right: 2 }, // protegido por [2|0]
    { left: 2, right: 0 },
    { left: 6, right: 3 },
    { left: 4, right: 1 },
    { left: 3, right: 0 }
  ];
  const res = evaluarSalidaLibre(mano, { requireDoubleSix: false });
  assert.strictEqual(claveFicha(res.jugadaRecomendada.tile), '5-5');
  assert.strictEqual(res.reglaId, 'SALIDA_DOBLE_PROTEGIDO_MAYOR');
});

test('ReglasSalida: Mano sin dobles ni mayoría >=4 une las 2 pintas más frecuentes', () => {
  // Pintas frecuentes: 6 (3 veces: 6-4, 6-2, 6-1) y 4 (3 veces: 6-4, 4-3, 4-0) -> [6|4]
  const mano = [
    { left: 6, right: 4 },
    { left: 6, right: 2 },
    { left: 6, right: 1 },
    { left: 4, right: 3 },
    { left: 4, right: 0 },
    { left: 5, right: 3 },
    { left: 2, right: 0 }
  ];
  const res = evaluarSalidaLibre(mano, { requireDoubleSix: false });
  assert.strictEqual(claveFicha(res.jugadaRecomendada.tile), '6-4');
  assert.strictEqual(res.reglaId, 'SALIDA_MIXTA_DOS_PINTAS_FUERTES');
  assert.strictEqual(res.esAbierta, true);
  assert.strictEqual(res.candidatasTop.length, 3);
});

// 6. HeuristicaNivel1 — obligada y pinche 100% confirmado al rival siguiente
test('HeuristicaNivel1: prioriza pinche 100% seguro contra fallasConfirmadas del rival siguiente', () => {
  const mem = crearMemoriaPublica({ jugadores: crearJugadoresBase() });
  registrarInicioMano(mem, { manoNumero: 2, salidorId: 'J0' });

  registrarJugada(mem, { jugadorId: 'J0', ficha: { left: 4, right: 3 }, extremo: 'CENTER' });
  // J1 (rival siguiente de J0) pasa con extremos 4 y 3 -> fallasConfirmadas = [4, 3]
  registrarPaso(mem, { jugadorId: 'J1' });
  // J2 juega [3|5] por RIGHT -> extremos quedan { left: 4, right: 5 }
  registrarJugada(mem, { jugadorId: 'J2', ficha: { left: 3, right: 5 }, extremo: 'RIGHT' });
  // J3 juega [5|2] por RIGHT -> extremos quedan { left: 4, right: 2 }
  registrarJugada(mem, { jugadorId: 'J3', ficha: { left: 5, right: 2 }, extremo: 'RIGHT' });

  // Turno de J0: tiene [2|3] (deja 4 y 3 -> PINCHE 100% a J1!) vs [4|6] (deja 6 y 2, más pips)
  const manoJ0 = [
    { left: 2, right: 3 },
    { left: 4, right: 6 },
    { left: 1, right: 0 }
  ];
  const ctx = construirContextoBot(mem, 'J0', manoJ0);
  const decision = decidirNivel1(ctx);

  assert.strictEqual(decision.origen, 'heuristica_n1');
  assert.strictEqual(claveFicha(decision.jugada.tile), '3-2');
  assert.strictEqual(decision.jugada.extreme, 'RIGHT');
  assert.strictEqual(decision.jugada.pinchaRivalSiguiente, true);
});

test('HeuristicaNivel1: jugada obligada retorna origen=obligada sin puntaje extra', () => {
  const mem = crearMemoriaPublica({ jugadores: crearJugadoresBase() });
  registrarInicioMano(mem, { manoNumero: 2, salidorId: 'J0' });
  registrarJugada(mem, { jugadorId: 'J0', ficha: { left: 6, right: 5 }, extremo: 'CENTER' });

  const manoJ1 = [{ left: 5, right: 1 }, { left: 2, right: 0 }];
  const ctx = construirContextoBot(mem, 'J1', manoJ1);
  const decision = decidirNivel1(ctx);

  assert.strictEqual(decision.origen, 'obligada');
  assert.strictEqual(claveFicha(decision.jugada.tile), '5-1');
});

// =========================================================
// FASE 2: Determinizador, Monte Carlo y BotDecisionService
// =========================================================

test('Fase 2 - Determinizador: respeta estrictamente fallasConfirmadas y cupos exactos', () => {
  const fichasOcultas = [
    { left: 6, right: 5 },
    { left: 6, right: 4 },
    { left: 5, right: 2 },
    { left: 4, right: 1 },
    { left: 3, right: 0 },
    { left: 2, right: 0 }
  ];
  const otros = [
    { id: 'J1', fichasEnMano: 2, fallasConfirmadas: [6, 5] }, // NO puede recibir ninguna con 6 ni 5
    { id: 'J2', fichasEnMano: 2, fallasConfirmadas: [0] },    // NO puede recibir ninguna con 0
    { id: 'J3', fichasEnMano: 2, fallasConfirmadas: [] }
  ];

  const det = generarDeterminizacion(fichasOcultas, otros, { maxReintentos: 50 });
  assert.strictEqual(det.ok, true);
  assert.strictEqual(det.manos.J1.length, 2);
  assert.strictEqual(det.manos.J2.length, 2);
  assert.strictEqual(det.manos.J3.length, 2);

  for (const f of det.manos.J1) {
    assert.notStrictEqual(f.left, 6);
    assert.notStrictEqual(f.right, 6);
    assert.notStrictEqual(f.left, 5);
    assert.notStrictEqual(f.right, 5);
  }
  for (const f of det.manos.J2) {
    assert.notStrictEqual(f.left, 0);
    assert.notStrictEqual(f.right, 0);
  }
});

test('Fase 2 - Determinizador: aborta limpiamente si el conteo es inconsistente o imposible', () => {
  const detImposible = generarDeterminizacion(
    [{ left: 6, right: 6 }],
    [
      { id: 'J1', fichasEnMano: 1, fallasConfirmadas: [6] },
      { id: 'J2', fichasEnMano: 0, fallasConfirmadas: [] },
      { id: 'J3', fichasEnMano: 0, fallasConfirmadas: [] }
    ],
    { maxReintentos: 10 }
  );
  assert.strictEqual(detImposible.ok, false);
  assert.strictEqual(detImposible.metodo, 'sin_muestra_valida');
});

test('Fase 2 - MonteCarlo: evalúa opciones en tiempo acotado con ranking válido', async () => {
  const mem = crearMemoriaPublica({ jugadores: crearJugadoresBase() });
  registrarInicioMano(mem, { manoNumero: 2, salidorId: 'J0' });
  registrarJugada(mem, { jugadorId: 'J0', ficha: { left: 6, right: 4 }, extremo: 'CENTER' });
  registrarPaso(mem, { jugadorId: 'J1' }); // J1 falla confirmada [6, 4]
  registrarJugada(mem, { jugadorId: 'J2', ficha: { left: 4, right: 2 }, extremo: 'RIGHT' });
  registrarJugada(mem, { jugadorId: 'J3', ficha: { left: 2, right: 1 }, extremo: 'RIGHT' });

  const manoJ0 = [
    { left: 1, right: 4 }, // deja 6 y 4 -> pinche 100% a J1
    { left: 6, right: 3 },
    { left: 5, right: 5 },
    { left: 3, right: 0 },
    { left: 2, right: 0 },
    { left: 1, right: 0 }
  ];
  const ctx = construirContextoBot(mem, 'J0', manoJ0);
  const res = await evaluarOpcionesMonteCarlo(ctx, ctx.candidatas, {
    playoutsPorOpcion: 40,
    timeoutMs: 800
  });

  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.ranking.length, ctx.candidatas.length);
  assert.ok(res.tiempoMs < 800, `MC excedió presupuesto: ${res.tiempoMs}ms`);
  assert.ok(res.ranking[0].winRatePct >= res.ranking[res.ranking.length - 1].winRatePct);
});

test('Fase 2 - BotDecisionService: N1 sin MC, N2 con MC en >=2 opciones y bypass en salida clara (doble en pelo alto)', async () => {
  const service = crearBotDecisionService();

  // Salida libre con doble en pelo alto [5|5] -> N2 NO debe gastar MC (sale directo por doctrina)
  const memSalida = crearMemoriaPublica({ jugadores: crearJugadoresBase() });
  registrarInicioMano(memSalida, { manoNumero: 2, salidorId: 'J1', requireDoubleSix: false });
  const manoDoblePelo = [
    { left: 5, right: 5 },
    { left: 3, right: 2 }, { left: 3, right: 1 }, { left: 3, right: 0 },
    { left: 2, right: 1 }, { left: 2, right: 0 }, { left: 1, right: 0 }
  ];
  const decSalidaN2 = await service.getMove(memSalida, 'J1', manoDoblePelo, { nivel: 2 });
  assert.strictEqual(claveFicha(decSalidaN2.tile), '5-5');
  assert.strictEqual(decSalidaN2.decisionMeta.origen, 'doctrina_salida');
  assert.strictEqual(decSalidaN2.decisionMeta.rankingMC.length, 0);

  // Medio juego con >=2 opciones: N1 usa heurística, N2 usa Monte Carlo
  const memJuego = crearMemoriaPublica({ jugadores: crearJugadoresBase() });
  registrarInicioMano(memJuego, { manoNumero: 2, salidorId: 'J0', requireDoubleSix: false });
  registrarJugada(memJuego, { jugadorId: 'J0', ficha: { left: 6, right: 3 }, extremo: 'CENTER' });
  const manoJ1 = [
    { left: 6, right: 5 }, { left: 3, right: 2 }, { left: 4, right: 4 },
    { left: 5, right: 1 }, { left: 2, right: 0 }, { left: 1, right: 1 }, { left: 0, right: 0 }
  ];

  const decN1 = await service.getMove(memJuego, 'J1', manoJ1, { nivel: 1 });
  assert.strictEqual(decN1.decisionMeta.origen, 'heuristica_n1');

  const decN2 = await service.getMove(memJuego, 'J1', manoJ1, { nivel: 2 });
  assert.strictEqual(decN2.decisionMeta.origen, 'monte_carlo');
  assert.ok(decN2.decisionMeta.rankingMC.length >= 2);

  // Coach Humano MC bajo demanda
  const coach = await service.evaluarTurnoHumanoMC(memJuego, 'J1', manoJ1, { playoutsPorOpcion: 25 });
  assert.strictEqual(coach.ok, true);
  assert.ok(coach.rankingMC.length >= 2);
});

// =========================================================
// FASE 3: Estratega Gemini Híbrido (con mocks deterministas)
// =========================================================

test('Fase 3 - GeminiStrategist: serializa payload compacto, valida respuesta legal y detecta jugada ilegal', async () => {
  const mem = crearMemoriaPublica({ jugadores: crearJugadoresBase() });
  registrarInicioMano(mem, { manoNumero: 3, salidorId: 'J0' });
  registrarJugada(mem, { jugadorId: 'J0', ficha: { left: 4, right: 2 }, extremo: 'CENTER' });
  registrarPaso(mem, { jugadorId: 'J1' });
  registrarJugada(mem, { jugadorId: 'J2', ficha: { left: 2, right: 5 }, extremo: 'RIGHT' });

  const manoJ3 = [{ left: 4, right: 1 }, { left: 5, right: 0 }, { left: 3, right: 3 }];
  const ctx = construirContextoBot(mem, 'J3', manoJ3);
  const rankingMock = [
    { id: 'OP_1', tile: { left: 4, right: 1 }, extreme: 'LEFT', nuevaPunta: 1, winRatePct: 54.0, difPuntosProm: 5.0, playouts: 80 },
    { id: 'OP_2', tile: { left: 5, right: 0 }, extreme: 'RIGHT', nuevaPunta: 0, winRatePct: 51.5, difPuntosProm: 4.1, playouts: 80 }
  ];

  const payload = construirPayloadEjecutivo(ctx, rankingMock, { modo: 'BOT_NIVEL_3' });
  assert.strictEqual(payload.mesa.extremos.izq, 4);
  assert.strictEqual(payload.mesa.extremos.der, 5);
  assert.strictEqual(payload.evaluacionMonteCarlo, undefined, 'Gemini N3 no debe recibir porcentajes de MC');
  assert.strictEqual(payload.opcionesLegales[0].ficha, '4-1');
  assert.strictEqual(payload.opcionesLegales[0].lado, 'izq');
  assert.strictEqual(payload.opcionesLegales[0].winRatePct, undefined);
  assert.strictEqual(Array.isArray(payload.mesa.historialCompleto), true);
  assert.strictEqual(payload.mesa.historialCompleto.length, 3);
  assert.strictEqual(Array.isArray(payload.mesa.fichasOcultas), true);
  assert.strictEqual(payload.mesa.fichasOcultas.length, ctx.fichasOcultas.length);

  // Mock respuesta válida eligiendo OP_2
  const mockFetchValido = async () => ({
    ok: true,
    json: async () => ({
      candidates: [{
        content: {
          parts: [{
            text: JSON.stringify({
              opcionElegidaId: 'OP_2',
              ficha: '5-0',
              lado: 'der',
              confianza: 0.78,
              motivoPrincipal: 'Cierra el 5 y controla puntos.',
              descarteAlternativa: '4-1 dejaba la mano más abierta.'
            })
          }]
        }
      }]
    })
  });

  const okRes = await consultarGeminiBot(ctx, rankingMock, {
    apiKey: 'test-key',
    fetchImpl: mockFetchValido,
    timeoutMs: 1000
  });
  assert.strictEqual(okRes.ok, true);
  assert.strictEqual(claveFicha(okRes.jugadaValida.tile), '5-0');
  assert.strictEqual(okRes.jugadaValida.extreme, 'RIGHT');

  // Mock respuesta ILEGAL (ficha inexistente) -> debe rechazar para activar fallback MC #1
  const mockFetchIlegal = async () => ({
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
              motivoPrincipal: 'Alucinación',
              descarteAlternativa: 'Ninguna'
            })
          }]
        }
      }]
    })
  });

  const ilegalRes = await consultarGeminiBot(ctx, rankingMock, {
    apiKey: 'test-key',
    fetchImpl: mockFetchIlegal,
    timeoutMs: 1000
  });
  assert.strictEqual(ilegalRes.ok, false);

  // Fallback automático de modelo ante HTTP 503 (alta demanda) y no-reintento ante HTTP 401
  const modelosLlamados503 = [];
  const mockFetch503LuegoOk = async (url) => {
    modelosLlamados503.push(url);
    if (modelosLlamados503.length === 1) {
      return {
        ok: false,
        status: 503,
        statusText: 'Service Unavailable',
        json: async () => ({ error: { message: 'High demand' } })
      };
    }
    return mockFetchValido();
  };
  const fallbackRes = await consultarGeminiBot(ctx, rankingMock, {
    apiKey: 'test-key',
    models: ['gemini-3.5-flash', 'gemini-2.5-flash'],
    fetchImpl: mockFetch503LuegoOk,
    timeoutMs: 2500
  });
  assert.strictEqual(fallbackRes.ok, true);
  assert.strictEqual(fallbackRes.model, 'gemini-2.5-flash');
  assert.strictEqual(fallbackRes.usoFallbackModelo, true);
  assert.strictEqual(modelosLlamados503.length, 2);

  let llamadas401 = 0;
  const mockFetch401 = async () => {
    llamadas401 += 1;
    return {
      ok: false,
      status: 401,
      statusText: 'Unauthorized',
      json: async () => ({ error: { message: 'API key invalid' } })
    };
  };
  const err401Res = await consultarGeminiBot(ctx, rankingMock, {
    apiKey: 'bad-key',
    models: ['gemini-3.5-flash', 'gemini-2.5-flash'],
    fetchImpl: mockFetch401,
    timeoutMs: 2500
  });
  assert.strictEqual(err401Res.ok, false);
  assert.strictEqual(llamadas401, 1);

  // Mock Coach Humano y Resumen Post-Mano
  const mockFetchCoach = async () => ({
    ok: true,
    json: async () => ({
      candidates: [{
        content: {
          parts: [{
            text: JSON.stringify({
              opcionElegidaId: 'OP_1',
              ficha: '4-1',
              lado: 'izq',
              confianza: 0.72,
              motivoPrincipal: 'Conserva flexibilidad.',
              evaluacionMiIdea: 'Buena elección.',
              comparativaOpciones: ['OP_1: mejor control', 'OP_2: más arriesgada']
            })
          }]
        }
      }]
    })
  });
  const coachRes = await consultarCoachGemini(
    ctx,
    rankingMock,
    { tile: { left: 4, right: 1 }, extreme: 'LEFT' },
    { apiKey: 'test-key', fetchImpl: mockFetchCoach }
  );
  assert.strictEqual(coachRes.ok, true);
  assert.strictEqual(coachRes.respuesta.ficha, '4-1');

  const mockFetchResumen = async () => ({
    ok: true,
    json: async () => ({
      candidates: [{
        content: {
          parts: [{
            text: JSON.stringify({
              resumenRonda: 'Ronda cerrada con dominio del equipo A.',
              jugadasClave: ['Turno 1: salida 4-2'],
              oportunidadesMejora: ['Aprovechar fallas confirmadas antes.']
            })
          }]
        }
      }]
    })
  });
  const resumenRes = await generarResumenPostMano(
    obtenerResumenPublico(mem),
    [],
    { ganador: 'A', puntos: 18 },
    { apiKey: 'test-key', fetchImpl: mockFetchResumen }
  );
  assert.strictEqual(resumenRes.ok, true);
  assert.ok(resumenRes.resumen.resumenRonda.length > 0);
});

test('Fase 3 - BotDecisionService N3: respeta empate técnico, tope por mano y fallback automático a MC #1', async () => {
  const mem = crearMemoriaPublica({ jugadores: crearJugadoresBase() });
  registrarInicioMano(mem, { manoNumero: 2, salidorId: 'J0' });
  registrarJugada(mem, { jugadorId: 'J0', ficha: { left: 6, right: 3 }, extremo: 'CENTER' });
  const manoJ1 = [
    { left: 6, right: 5 }, { left: 3, right: 2 }, { left: 4, right: 4 },
    { left: 5, right: 1 }, { left: 2, right: 0 }, { left: 1, right: 1 }, { left: 0, right: 0 }
  ];

  // Forzar umbral alto (100%) para asegurar disparo de Gemini y probar fallback ante error/timeout
  let llamadas = 0;
  const serviceFallback = crearBotDecisionService({
    consultarGeminiBot: async () => {
      llamadas += 1;
      return { ok: false, error: 'Timeout Gemini (1800 ms)', consumioLlamada: true };
    }
  });

  const decFallback = await serviceFallback.getMove(mem, 'J1', manoJ1, {
    nivel: 3,
    playoutsPorOpcion: 20,
    umbralEmpatePct: 100,
    llamadasGeminiUsadas: 0,
    maxLlamadasPorMano: 4
  });
  assert.strictEqual(llamadas, 1);
  assert.strictEqual(decFallback.decisionMeta.origen, 'fallback_mc');
  assert.ok(decFallback.tile);

  // Con tope alcanzado (4/4), NO debe llamar a Gemini
  const decTope = await serviceFallback.getMove(mem, 'J1', manoJ1, {
    nivel: 3,
    playoutsPorOpcion: 20,
    umbralEmpatePct: 100,
    llamadasGeminiUsadas: 4,
    maxLlamadasPorMano: 4
  });
  assert.strictEqual(llamadas, 1, 'No debe invocar Gemini al alcanzar maxLlamadasPorMano');
  assert.strictEqual(decTope.decisionMeta.origen, 'monte_carlo');
});

// =========================================================
// FASE 4: SesionBotsAvanzados (aislamiento, enmascaramiento, pausa y anti-spoiler)
// =========================================================

test('Fase 4 - SesionBotsAvanzados: enmascara manos ajenas en vivo, pausa y aplica anti-spoiler', async () => {
  const eventos = [];
  const sesion = crearSesionBotsAvanzados({
    sessionId: 'test_sesion_ia',
    nombreHumano: 'William',
    nivelesPorBot: { asiento1: 1, asiento2: 2, asiento3: 1 },
    emitir: (ev, data) => eventos.push({ ev, data }),
    sinTiemposAnimacion: true,
    sinPersistencia: true
  });

  // Pausar antes de iniciar para inspeccionar el estado inicial con calma
  sesion.setPausado(true);
  sesion.iniciarPartida();

  const estado = sesion.obtenerEstadoParaCliente();
  assert.ok(estado, 'Debe existir estado inicial');
  assert.strictEqual(estado.paused, true);
  assert.strictEqual(estado.botsIaMeta.nivelBots, 1);
  assert.strictEqual(estado.botsIaMeta.nivelesPorBot.BOT_IA_ESTE, 1);
  assert.strictEqual(estado.botsIaMeta.nivelesPorBot.BOT_IA_COMPANERO, 1);
  assert.strictEqual(estado.botsIaMeta.nivelesPorBot.BOT_IA_OESTE, 1);

  // Enmascaramiento estricto: humano visible, bots enmascarados en hands Y dealtHands
  assert.strictEqual(estado.hands.HUMANO_IA.length, 7);
  assert.strictEqual(typeof estado.hands.HUMANO_IA[0].left, 'number');
  for (const botId of ['BOT_IA_ESTE', 'BOT_IA_COMPANERO', 'BOT_IA_OESTE']) {
    assert.strictEqual(estado.hands[botId][0].masked, true);
    assert.strictEqual(estado.hands[botId][0].left, null);
    assert.strictEqual(estado.dealtHands[botId][0].masked, true);
    assert.strictEqual(estado.dealtHands[botId][0].left, null);
  }

  // Reanudar brevemente si le toca a un bot para generar al menos 1 jugada y probar anti-spoiler
  sesion.setPausado(false);
  await new Promise((r) => setTimeout(r, 120));
  sesion.setPausado(true);

  const estadoTrasJuego = sesion.obtenerEstadoParaCliente();
  assert.ok(estadoTrasJuego);

  const histLimpio = sesion.obtenerHistorialFiltrado();
  const entradaBotLimpia = histLimpio.find((h) => !h.esHumano && h.origen !== 'paso');
  if (entradaBotLimpia && !estadoTrasJuego.gameOver) {
    assert.strictEqual(entradaBotLimpia.ocultoPorAntiSpoiler, true);
    assert.strictEqual(entradaBotLimpia.rankingMC.length, 0);
  }

  // Activar Modo Entrenamiento quita el filtro anti-spoiler
  sesion.setModoEntrenamiento(true);
  const histEntreno = sesion.obtenerHistorialFiltrado();
  const entradaBotEntreno = histEntreno.find((h) => !h.esHumano);
  if (entradaBotEntreno) {
    assert.strictEqual(entradaBotEntreno.ocultoPorAntiSpoiler, false);
  }

  sesion.stop();
});

test('Fase 4 - GeminiStrategist N3: desactiva thinking en gemini-2.5-* y usa fallback gemini-3.5-flash-lite', async () => {
  const listaDefecto = obtenerListaModelos({ model: 'gemini-2.5-flash' });
  assert.strictEqual(listaDefecto[0], 'gemini-2.5-flash');
  assert.strictEqual(listaDefecto.includes('gemini-3.5-flash-lite'), true);

  const mem = crearMemoriaPublica({ jugadores: crearJugadoresBase() });
  registrarInicioMano(mem, { manoNumero: 1, salidorId: 'J0', requireDoubleSix: true });
  registrarJugada(mem, { jugadorId: 'J0', ficha: { left: 6, right: 6 }, extremo: 'CENTER' });
  registrarPaso(mem, { jugadorId: 'J1' });
  registrarPaso(mem, { jugadorId: 'J2' });

  const manoJ3 = [{ left: 6, right: 0 }, { left: 6, right: 1 }, { left: 6, right: 2 }];
  const ctx = construirContextoBot(mem, 'J3', manoJ3);
  const rankingMock = [
    { id: 'OP_1', tile: { left: 6, right: 0 }, extreme: 'LEFT', nuevaPunta: 0, winRatePct: 38.1, difPuntosProm: -2.9, playouts: 80 },
    { id: 'OP_2', tile: { left: 6, right: 1 }, extreme: 'LEFT', nuevaPunta: 1, winRatePct: 36.9, difPuntosProm: -4.2, playouts: 80 }
  ];

  const cuerposEnviados = [];
  const mockFetchInspect = async (url, init) => {
    cuerposEnviados.push({ url, body: JSON.parse(init.body) });
    return {
      ok: true,
      json: async () => ({
        candidates: [{
          content: {
            parts: [{
              text: JSON.stringify({
                opcionElegidaId: 'OP_1',
                ficha: '6-0',
                lado: 'izq',
                confianza: 0.7,
                motivoPrincipal: 'Controla el 0.',
                descarteAlternativa: '6-1 expone más pips.'
              })
            }]
          }
        }]
      })
    };
  };

  const res25 = await consultarGeminiBot(ctx, rankingMock, {
    apiKey: 'test-key',
    models: ['gemini-2.5-flash'],
    fetchImpl: mockFetchInspect,
    timeoutMs: 2600
  });
  assert.strictEqual(res25.ok, true);
  assert.deepStrictEqual(cuerposEnviados[0].body.generationConfig.thinkingConfig, { thinkingBudget: 0 });

  const res20 = await consultarGeminiBot(ctx, rankingMock, {
    apiKey: 'test-key',
    models: ['gemini-2.0-flash'],
    fetchImpl: mockFetchInspect,
    timeoutMs: 2600
  });
  assert.strictEqual(res20.ok, true);
  assert.strictEqual(cuerposEnviados[1].body.generationConfig.thinkingConfig, undefined);
});

test('Fase 4 - SesionBotsAvanzados: nunca queda colgado en botPensando ante respuesta inválida del servicio', async () => {
  const sesion = crearSesionBotsAvanzados({
    sessionId: 'test_sesion_respaldo',
    nombreHumano: 'William',
    nivelesPorBot: { asiento1: 3, asiento2: 3, asiento3: 3 },
    emitir: () => {},
    decisionService: {
      getMove: async () => ({ pasar: true, tile: null }),
      evaluarTurnoHumanoMC: async () => ({ ok: false, sinJugadas: false, rankingMC: [] })
    },
    sinTiemposAnimacion: true,
    sinPersistencia: true
  });

  sesion.iniciarPartida();
  const inicioEstado = sesion.obtenerEstadoParaCliente();
  if (inicioEstado.currentTurn === 'HUMANO_IA') {
    const dobleSeis = inicioEstado.hands.HUMANO_IA.find((t) => t.left === 6 && t.right === 6);
    sesion.jugarHumano(dobleSeis, 'CENTER');
  }

  await new Promise((r) => setTimeout(r, 80));
  const trasRespaldo = sesion.obtenerEstadoParaCliente();
  assert.ok(trasRespaldo.board.length >= 1, 'El juego debe haber avanzado sin quedar colgado');
  assert.strictEqual(trasRespaldo.botsIaMeta.botPensando, false, 'botPensando debe limpiarse tras respaldo legal');
  sesion.stop();

  // Caso 2: fetchImpl colgado que ignora AbortSignal + servicio getMove que nunca resuelve
  const memColgado = crearMemoriaPublica({ jugadores: crearJugadoresBase() });
  registrarInicioMano(memColgado, { manoNumero: 1, salidorId: 'J0', requireDoubleSix: true });
  registrarJugada(memColgado, { jugadorId: 'J0', ficha: { left: 6, right: 6 }, extremo: 'CENTER' });
  registrarPaso(memColgado, { jugadorId: 'J1' });
  registrarPaso(memColgado, { jugadorId: 'J2' });
  const ctxColgado = construirContextoBot(memColgado, 'J3', [
    { left: 6, right: 3 },
    { left: 6, right: 1 },
    { left: 6, right: 0 }
  ]);
  const rankingColgado = [
    { id: 'OP_1', tile: { left: 6, right: 3 }, extreme: 'LEFT', nuevaPunta: 3, winRatePct: 33.1, difPuntosProm: -7.2, playouts: 80 },
    { id: 'OP_2', tile: { left: 6, right: 1 }, extreme: 'LEFT', nuevaPunta: 1, winRatePct: 31.3, difPuntosProm: -8.1, playouts: 80 }
  ];
  const resFetchColgado = await consultarGeminiBot(ctxColgado, rankingColgado, {
    apiKey: 'test-key',
    models: ['gemini-2.5-flash'],
    fetchImpl: () => new Promise(() => {}),
    timeoutMs: 260
  });
  assert.strictEqual(resFetchColgado.ok, false);

  const sesionWatchdog = crearSesionBotsAvanzados({
    sessionId: 'test_sesion_watchdog',
    nombreHumano: 'William',
    nivelesPorBot: { asiento1: 3, asiento2: 3, asiento3: 3 },
    emitir: () => {},
    decisionService: {
      getMove: () => new Promise(() => {}),
      evaluarTurnoHumanoMC: async () => ({ ok: false, sinJugadas: false, rankingMC: [] })
    },
    sinTiemposAnimacion: true,
    sinPersistencia: true,
    limiteGuardiaBotMs: 50
  });
  sesionWatchdog.iniciarPartida();
  const estInitW = sesionWatchdog.obtenerEstadoParaCliente();
  if (estInitW.currentTurn === 'HUMANO_IA') {
    const dobleSeis = estInitW.hands.HUMANO_IA.find((t) => t.left === 6 && t.right === 6);
    sesionWatchdog.jugarHumano(dobleSeis, 'CENTER');
  }
  await new Promise((r) => setTimeout(r, 180));
  const trasWatchdog = sesionWatchdog.obtenerEstadoParaCliente();
  assert.ok(trasWatchdog.board.length >= 1, 'Watchdog debe destrabar turno colgado');
  if (estInitW.currentTurn === 'HUMANO_IA') {
    assert.ok(trasWatchdog.historialDecisiones.length >= 2, 'Watchdog debe avanzar tras jugada humana');
  }
  const huboRespaldoWatchdog = trasWatchdog.historialDecisiones.some((h) => h.origen === 'fallback_error');
  assert.strictEqual(huboRespaldoWatchdog, true, 'Watchdog debe registrar fallback_error al destrabar bot colgado');
  sesionWatchdog.stop();
});

test('Fase 5 - SesionBotsAvanzados: toggle setVerFichasBots revela y vuelve a enmascarar manos de bots', () => {
  const sesion = crearSesionBotsAvanzados({
    sessionId: 'test_sesion_ojo',
    nombreHumano: 'William',
    nivelesPorBot: { asiento1: 1, asiento2: 1, asiento3: 1 },
    emitir: () => {},
    sinTiemposAnimacion: true,
    sinPersistencia: true
  });

  sesion.setPausado(true);
  sesion.iniciarPartida();

  const inicial = sesion.obtenerEstadoParaCliente();
  assert.strictEqual(inicial.botsIaMeta.verFichasBots, false);
  assert.strictEqual(inicial.hands.BOT_IA_ESTE[0].masked, true);

  sesion.setVerFichasBots(true);
  const visible = sesion.obtenerEstadoParaCliente();
  assert.strictEqual(visible.botsIaMeta.verFichasBots, true);
  assert.strictEqual(typeof visible.hands.BOT_IA_ESTE[0].left, 'number');
  assert.strictEqual(visible.hands.BOT_IA_ESTE[0].masked, undefined);

  sesion.setVerFichasBots(false);
  const oculto = sesion.obtenerEstadoParaCliente();
  assert.strictEqual(oculto.botsIaMeta.verFichasBots, false);
  assert.strictEqual(oculto.hands.BOT_IA_ESTE[0].masked, true);
  sesion.stop();
});

test('Fase 5 - PersistenciaBots y AuditorPartida: guarda JSON por partida, reconstruye pasos y audita con MC', async () => {
  const testPartidaId = `test_audit_${Date.now()}`;
  const mazo = MAZO_COMPLETO.map((f) => ({ left: f.left, right: f.right }));
  // Reparto válido garantizando [6|6] en J0 y fichas con 6 en J1
  const manoJ0 = [{ left: 6, right: 6 }, { left: 5, right: 4 }, { left: 5, right: 3 }, { left: 4, right: 2 }, { left: 3, right: 1 }, { left: 2, right: 0 }, { left: 1, right: 0 }];
  const manoJ1 = [{ left: 6, right: 5 }, { left: 6, right: 4 }, { left: 6, right: 3 }, { left: 5, right: 2 }, { left: 4, right: 1 }, { left: 3, right: 0 }, { left: 0, right: 0 }];
  const usadas = new Set([...manoJ0, ...manoJ1].map(claveFicha));
  const resto = mazo.filter((f) => !usadas.has(claveFicha(f)));
  const manoJ2 = resto.slice(0, 7);
  const manoJ3 = resto.slice(7, 14);

  const rondaMock = {
    partidaId: testPartidaId,
    roundNumber: 1,
    salidorId: 'HUMANO_IA',
    requireDoubleSix: true,
    marcadorInicial: { team1: 0, team2: 0 },
    marcadorFinal: { team1: 12, team2: 0 },
    jugadores: [
      { id: 'HUMANO_IA', nombre: 'William', silla: 0, equipo: 'A', esBot: false, fichasIniciales: manoJ0 },
      { id: 'BOT_IA_ESTE', nombre: 'Huracán N3', silla: 1, equipo: 'B', esBot: true, nivel: 3, fichasIniciales: manoJ1 },
      { id: 'BOT_IA_COMPANERO', nombre: 'Tigre N3', silla: 2, equipo: 'A', esBot: true, nivel: 3, fichasIniciales: manoJ2 },
      { id: 'BOT_IA_OESTE', nombre: 'Halcón N3', silla: 3, equipo: 'B', esBot: true, nivel: 3, fichasIniciales: manoJ3 }
    ],
    acciones: [
      { paso: 1, jugadorId: 'HUMANO_IA', tipo: 'jugar', ficha: { left: 6, right: 6 }, extremo: 'CENTER' },
      { paso: 2, jugadorId: 'BOT_IA_ESTE', tipo: 'jugar', ficha: { left: 6, right: 5 }, extremo: 'LEFT' }
    ]
  };

  try {
    const guardado = guardarRondaEnPartida(
      testPartidaId,
      { nombreHumano: 'William', nivelesPorBot: { asiento1: 3, asiento2: 3, asiento3: 3 }, marcador: { team1: 12, team2: 0 } },
      rondaMock
    );
    assert.strictEqual(guardado.totalRondas, 1);

    const cargada = cargarPartidaGuardada(testPartidaId);
    assert.ok(cargada);
    assert.strictEqual(cargada.rondas.length, 1);

    const replay = construirReplayCanonicoDeRonda(cargada.rondas[0]);
    assert.strictEqual(replay.jugadores.length, 4);
    assert.strictEqual(replay.acciones.length, 2);

    const recon = reconstruirEstadoHastaPaso(cargada.rondas[0], 2);
    assert.strictEqual(recon.memoria.tablero.totalFichasEnMesa, 1);
    assert.strictEqual(recon.manosAntes.HUMANO_IA.length, 6);
    assert.strictEqual(recon.manosAntes.BOT_IA_ESTE.length, 7);

    const auditoria = await auditarRondaMonteCarlo(cargada.rondas[0], { playoutsPorOpcion: 30, timeoutPorTurnoMs: 400 });
    assert.strictEqual(auditoria.ok, true);
    assert.strictEqual(auditoria.turnos.length, 2);
    assert.strictEqual(auditoria.turnos[0].categoria, 'obligada');
    assert.ok(['optima', 'imprecision', 'error', 'error_grave'].includes(auditoria.turnos[1].categoria));

    const upd = actualizarAuditoriaRonda(testPartidaId, 1, auditoria);
    assert.strictEqual(upd.ok, true);
    assert.strictEqual(listarPartidasGuardadas().some((p) => p.partidaId === testPartidaId), true);
  } finally {
    eliminarPartidaGuardada(testPartidaId);
  }
});

test('Fase 5 - GeminiStrategist: consultarPreguntaJugadaGemini respeta anti-spoiler en vivo y contexto completo en replay', async () => {
  const mem = crearMemoriaPublica({ jugadores: crearJugadoresBase() });
  registrarInicioMano(mem, { manoNumero: 1, salidorId: 'J0', requireDoubleSix: true });
  registrarJugada(mem, { jugadorId: 'J0', ficha: { left: 6, right: 6 }, extremo: 'CENTER' });

  const payloads = [];
  const mockFetch = async (_url, init) => {
    const body = JSON.parse(init.body);
    payloads.push(body.contents[0].parts[0].text);
    return {
      ok: true,
      json: async () => ({
        candidates: [{
          content: {
            parts: [{
              text: JSON.stringify({
                veredicto: 'Buena jugada',
                respuestaDirecta: 'Controla las pintas altas.',
                analisisJugadaReal: 'Descarga pips con respaldo.',
                analisisAlternativa: 'La alternativa dejaba el doble expuesto.',
                recomendacionAprendizaje: 'Prioriza flexibilidad de puntas.'
              })
            }]
          }
        }]
      })
    };
  };

  // En vivo con Juego Limpio sobre un bot -> NO debe enviar manoDelActor ni contextoRealManosVisibles
  const resLimpio = await consultarPreguntaJugadaGemini(
    {
      memoria: mem,
      esReplay: false,
      ocultoPorJuegoLimpio: true,
      pasoNumero: 2,
      actorId: 'J1',
      actorNombre: 'Bot_Este',
      esActorHumano: false,
      accionReal: { tipo: 'jugar', ficha: { left: 6, right: 4 }, extremo: 'LEFT' },
      manoActor: [{ left: 6, right: 4 }, { left: 4, right: 4 }],
      manosRealesPostMortem: { Bot_Este: ['6-4', '4-4'] }
    },
    '¿Por qué jugó [6|4] y no [4|4]?',
    { apiKey: 'test-key', fetchImpl: mockFetch }
  );
  assert.strictEqual(resLimpio.ok, true);
  assert.strictEqual(payloads[0].includes('contextoRealManosVisibles'), false);
  assert.strictEqual(payloads[0].includes('"manoDelActor":null'), true);

  // En replay -> SÍ envía manoDelActor y contextoRealManosVisibles separados de informacionLegalDelTurno
  const resReplay = await consultarPreguntaJugadaGemini(
    {
      memoria: mem,
      esReplay: true,
      ocultoPorJuegoLimpio: false,
      pasoNumero: 2,
      actorId: 'J1',
      actorNombre: 'Bot_Este',
      esActorHumano: false,
      accionReal: { tipo: 'jugar', ficha: { left: 6, right: 4 }, extremo: 'LEFT' },
      manoActor: [{ left: 6, right: 4 }, { left: 4, right: 4 }],
      manosRealesPostMortem: { Bot_Este: ['6-4', '4-4'] }
    },
    '¿Por qué jugó [6|4] y no [4|4]?',
    { apiKey: 'test-key', fetchImpl: mockFetch }
  );
  assert.strictEqual(resReplay.ok, true);
  assert.strictEqual(payloads[1].includes('contextoRealManosVisibles'), true);
  assert.strictEqual(payloads[1].includes('"6-4"'), true);
});

// =========================================================
// NIVEL 4: Configuración, Evaluadores, Orquestador, Ritmo 4-5s y Anti-Spoiler
// =========================================================

test('Nivel 4 - Config: parámetros nivel4 y ritmoTurnoMs 4000-5000 ms sin alterar N1/N2/N3', () => {
  const ruta = path.join(__dirname, '..', 'bot-engine', 'config', 'bots_avanzados_config.json');
  const cfg = JSON.parse(fs.readFileSync(ruta, 'utf8'));
  assert.strictEqual(cfg.niveles['4'].usaMonteCarlo, true);
  assert.strictEqual(cfg.niveles['4'].usaGemini, true);
  assert.strictEqual(cfg.niveles['4'].playoutsPorOpcion, 150);
  assert.strictEqual(cfg.nivel4.playouts, 150);
  assert.strictEqual(cfg.nivel4.timeoutMcMs, 1500);
  assert.strictEqual(cfg.nivel4.umbralAmbiguedadMcPct, 10);
  assert.strictEqual(cfg.nivel4.maxLlamadasGeminiMano, 21);
  assert.strictEqual(cfg.nivel4.timeoutGeminiMs, 10000);
  assert.strictEqual(cfg.nivel4.bonoBloqueoMax, 15);
  assert.strictEqual(cfg.nivel4.umbralJuegoAvanzadoMesa, 12);
  assert.strictEqual(cfg.nivel4.umbralJuegoAvanzadoMano, 3);
  assert.strictEqual(cfg.nivel4.umbralDesventajaPips, 25);
  assert.deepStrictEqual(cfg.ritmoTurnoMs, { min: 4000, max: 5500 });
});

test('Nivel 4 - Paso 1 y Paso 4: frecuencias, bloqueo 100% confirmado, protección compañero y control de tantos', () => {
  const mem1 = crearMemoriaPublica({ jugadores: crearJugadoresBase() });
  registrarInicioMano(mem1, { manoNumero: 2, salidorId: 'J1' });
  registrarJugada(mem1, { jugadorId: 'J1', ficha: { left: 6, right: 2 }, extremo: 'CENTER' });
  const manoFrecuente = [
    { left: 6, right: 4 },
    { left: 4, right: 3 },
    { left: 4, right: 1 },
    { left: 4, right: 0 },
    { left: 2, right: 5 }
  ];
  const ctxFreq = construirContextoBot(mem1, 'J0', manoFrecuente);
  const resP1 = evaluarEstadisticaBasicaN4(ctxFreq);
  assert.strictEqual(claveFicha(resP1.jugada.tile), '6-4');

  // Escenario de bloqueo 100% confirmado a rival siguiente (J1 pasa a 4 y 3)
  const mem2 = crearMemoriaPublica({ jugadores: crearJugadoresBase() });
  registrarInicioMano(mem2, { manoNumero: 2, salidorId: 'J0' });
  registrarJugada(mem2, { jugadorId: 'J0', ficha: { left: 4, right: 3 }, extremo: 'CENTER' });
  registrarPaso(mem2, { jugadorId: 'J1' }); // fallasConfirmadas: [4, 3]
  registrarJugada(mem2, { jugadorId: 'J2', ficha: { left: 3, right: 5 }, extremo: 'RIGHT' });
  registrarJugada(mem2, { jugadorId: 'J3', ficha: { left: 5, right: 2 }, extremo: 'RIGHT' });

  const ctxBloq = construirContextoBot(mem2, 'J0', [
    { left: 2, right: 3 },
    { left: 4, right: 6 },
    { left: 1, right: 0 }
  ]);
  const resP4 = evaluarHeuristicaCooperativaN4(ctxBloq);
  assert.strictEqual(claveFicha(resP4.jugada.tile), '3-2');
  const bono = calcularBonoBloqueoN4(resP4.jugada, ctxBloq, { bonoBloqueoMax: 15 });
  assert.strictEqual(bono.pinchaRivalSiguiente, true);
  assert.ok(bono.bono >= 10 && bono.bono <= 15);

  // Escenario protección compañero: si el compañero (J2) falla al 6 y la mesa está en 2|4,
  // jugar [4|6] por RIGHT abre el 6 (falla del compañero), mientras [4|5] protege al compañero.
  const mem3 = crearMemoriaPublica({ jugadores: crearJugadoresBase() });
  registrarInicioMano(mem3, { manoNumero: 2, salidorId: 'J1' });
  registrarJugada(mem3, { jugadorId: 'J1', ficha: { left: 6, right: 1 }, extremo: 'CENTER' });
  registrarPaso(mem3, { jugadorId: 'J2' }); // compañero falla 6 y 1
  registrarJugada(mem3, { jugadorId: 'J3', ficha: { left: 6, right: 2 }, extremo: 'LEFT' });
  registrarJugada(mem3, { jugadorId: 'J0', ficha: { left: 1, right: 3 }, extremo: 'RIGHT' });
  registrarJugada(mem3, { jugadorId: 'J1', ficha: { left: 3, right: 4 }, extremo: 'RIGHT' });
  // Extremos: LEFT=2, RIGHT=4; J2 falla 6 y 1
  const ctxComp = construirContextoBot(mem3, 'J0', [
    { left: 4, right: 6 }, // única legal: RIGHT -> nuevaPunta=6 (falla del compañero)
    { left: 4, right: 5 }  // única legal: RIGHT -> nuevaPunta=5 (evita falla del compañero)
  ]);
  const resComp = evaluarHeuristicaCooperativaN4(ctxComp);
  assert.strictEqual(claveFicha(resComp.jugada.tile), '5-4');

  // Escenario juego avanzado + desventaja: prioriza descarga de ficha pesada
  const mem4 = crearMemoriaPublica({ jugadores: crearJugadoresBase() });
  registrarInicioMano(mem4, { manoNumero: 3, salidorId: 'J1', marcador: { A: 10, B: 60 } });
  registrarJugada(mem4, { jugadorId: 'J1', ficha: { left: 5, right: 1 }, extremo: 'CENTER' });
  mem4.tablero.totalFichasEnMesa = 14;
  const ctxLate = construirContextoBot(mem4, 'J0', [
    { left: 5, right: 6 },
    { left: 1, right: 0 }
  ]);
  const resLate = evaluarHeuristicaCooperativaN4(ctxLate);
  assert.strictEqual(resLate.juegoAvanzado, true);
  assert.strictEqual(resLate.enDesventaja, true);
  assert.strictEqual(claveFicha(resLate.jugada.tile), '6-5');
});

test('Nivel 4 - GeminiStrategist: consultarGeminiNivel4 valida jugada legal y rechaza ilegal', async () => {
  const mem = crearMemoriaPublica({ jugadores: crearJugadoresBase() });
  registrarInicioMano(mem, { manoNumero: 2, salidorId: 'J1' });
  registrarJugada(mem, { jugadorId: 'J1', ficha: { left: 6, right: 4 }, extremo: 'CENTER' });
  const ctx = construirContextoBot(mem, 'J0', [{ left: 6, right: 5 }, { left: 4, right: 2 }]);
  const ranking = [
    { id: 'OP_1', tile: { left: 6, right: 5 }, extreme: 'LEFT', nuevaPunta: 5, winRatePct: 52, difPuntosProm: 2, playouts: 150 },
    { id: 'OP_2', tile: { left: 4, right: 2 }, extreme: 'RIGHT', nuevaPunta: 2, winRatePct: 49, difPuntosProm: 1, playouts: 150 }
  ];

  const cuerposN4 = [];
  const fetchLegal = async (_url, init) => {
    cuerposN4.push(JSON.parse(init.body));
    return {
      ok: true,
      json: async () => ({
        candidates: [{
          content: {
            parts: [{
              text: JSON.stringify({
                opcionElegidaId: 'OP_2',
                ficha: '4-2',
                lado: 'der',
                confianza: 0.78,
                motivoPrincipal: 'Protege mejor al compañero y equilibra puntas.',
                descarteAlternativa: '6-5 arriesga el 5.'
              })
            }]
          }
        }]
      })
    };
  };

  const okRes = await consultarGeminiNivel4(
    ctx,
    ranking,
    {
      paso2: { ficha: '6-5', lado: 'LEFT', winRatePct: 52, brechaMcPct: 3 },
      motivoAmbiguedad: 'discrepancia_total_1_1_1'
    },
    {
      apiKey: 'test-n4',
      models: ['gemini-2.5-flash'],
      fetchImpl: fetchLegal,
      timeoutMs: 2000
    }
  );
  assert.strictEqual(okRes.ok, true);
  assert.strictEqual(claveFicha(okRes.jugadaValida.tile), '4-2');

  // Verificar independencia estricta de MC y contexto completo (historialCompleto + fichasOcultas + thinkingBudget)
  assert.strictEqual(cuerposN4.length, 1);
  const promptEnviadoN4 = cuerposN4[0].contents[0].parts[0].text;
  assert.strictEqual(promptEnviadoN4.includes('winRatePct'), false, 'Gemini N4 no debe recibir winRatePct de MC');
  assert.strictEqual(promptEnviadoN4.includes('evaluacionMonteCarlo'), false, 'Gemini N4 no debe recibir evaluacionMonteCarlo');
  assert.strictEqual(promptEnviadoN4.includes('evaluacionLocalNivel4'), false, 'Gemini N4 no debe anclarse a votos locales/MC');
  assert.strictEqual(promptEnviadoN4.includes('"historialCompleto"'), true, 'Gemini N4 debe recibir historial completo');
  assert.strictEqual(promptEnviadoN4.includes('"fichasOcultas"'), true, 'Gemini N4 debe recibir fichasOcultas');
  assert.strictEqual(promptEnviadoN4.includes('"esSalidaLibreRonda":true'), true, 'Gemini N4 debe saber si la ronda fue salida libre');
  assert.deepStrictEqual(cuerposN4[0].generationConfig.thinkingConfig, { thinkingBudget: 512 });

  // Verificar que historialCompleto NO se recorta a 6 jugadas en bots ni en humano
  const memLarga = crearMemoriaPublica({ jugadores: crearJugadoresBase() });
  registrarInicioMano(memLarga, { manoNumero: 2, salidorId: 'J0', requireDoubleSix: false });
  registrarJugada(memLarga, { jugadorId: 'J0', ficha: { left: 2, right: 2 }, extremo: 'CENTER' });
  registrarJugada(memLarga, { jugadorId: 'J1', ficha: { left: 2, right: 1 }, extremo: 'LEFT' });
  registrarJugada(memLarga, { jugadorId: 'J2', ficha: { left: 5, right: 1 }, extremo: 'LEFT' });
  registrarJugada(memLarga, { jugadorId: 'J3', ficha: { left: 6, right: 2 }, extremo: 'RIGHT' });
  registrarJugada(memLarga, { jugadorId: 'J0', ficha: { left: 5, right: 2 }, extremo: 'LEFT' });
  registrarJugada(memLarga, { jugadorId: 'J1', ficha: { left: 6, right: 4 }, extremo: 'RIGHT' });
  registrarJugada(memLarga, { jugadorId: 'J2', ficha: { left: 4, right: 0 }, extremo: 'RIGHT' });
  registrarJugada(memLarga, { jugadorId: 'J3', ficha: { left: 4, right: 2 }, extremo: 'LEFT' });
  const ctxLargo = construirContextoBot(memLarga, 'J0', [{ left: 4, right: 3 }, { left: 3, right: 0 }]);
  for (const modo of ['BOT_NIVEL_4', 'BOT_NIVEL_3', 'COACH_HUMANO']) {
    const pModo = construirPayloadEjecutivo(ctxLargo, ctxLargo.candidatas.map((c, idx) => ({ ...c, id: `OP_${idx + 1}`, winRatePct: 55 })), { modo });
    assert.strictEqual(pModo.mesa.historialCompleto.length, 8, `${modo} debe recibir las 8 jugadas completas sin recorte`);
    assert.strictEqual(pModo.evaluacionMonteCarlo, undefined, `${modo} no debe incluir evaluacionMonteCarlo`);
    assert.strictEqual(pModo.opcionesLegales.every((op) => op.winRatePct === undefined), true, `${modo} no debe filtrar winRatePct`);
    assert.ok(pModo.mesa.fichasOcultas.length > 0, `${modo} debe incluir fichasOcultas`);
  }

  const fetchIlegal = async () => ({
    ok: true,
    json: async () => ({
      candidates: [{
        content: {
          parts: [{
            text: JSON.stringify({
              opcionElegidaId: 'OP_9',
              ficha: '0-0',
              lado: 'izq',
              confianza: 0.9,
              motivoPrincipal: 'Inexistente',
              descarteAlternativa: 'N/A'
            })
          }]
        }
      }]
    })
  });

  const badRes = await consultarGeminiNivel4(ctx, ranking, null, {
    apiKey: 'test-n4',
    fetchImpl: fetchIlegal,
    timeoutMs: 2000
  });
  assert.strictEqual(badRes.ok, false);
  assert.strictEqual(badRes.consumioLlamada, true);
});

test('Nivel 4 - Orquestador: consenso 3/3 omite Gemini, 3/4 usa Gemini, desempate MC%+Bloqueo y fallback', async () => {
  // Compuerta de ambigüedad
  const c33 = requiereGeminiNivel4({
    votoPaso1: '3-2@RIGHT',
    votoPaso2: '3-2@RIGHT',
    votoPaso4: '3-2@RIGHT',
    brechaMcPct: 1,
    geminiDisponible: true
  });
  assert.strictEqual(c33.consultar, false);
  assert.strictEqual(c33.motivo, 'consenso_local_3_de_3');

  const c21Claro = requiereGeminiNivel4({
    votoPaso1: '3-2@RIGHT',
    votoPaso2: '3-2@RIGHT',
    votoPaso4: '6-4@LEFT',
    brechaMcPct: 18,
    umbralAmbiguedadMcPct: 10,
    geminiDisponible: true
  });
  assert.strictEqual(c21Claro.consultar, false);

  const c21Disidente = requiereGeminiNivel4({
    votoPaso1: '3-2@RIGHT',
    votoPaso2: '6-4@LEFT',
    votoPaso4: '3-2@RIGHT',
    brechaMcPct: 22,
    umbralAmbiguedadMcPct: 10,
    geminiDisponible: true
  });
  assert.strictEqual(c21Disidente.consultar, true);
  assert.strictEqual(c21Disidente.motivo, 'mc_disidente_2_vs_1');

  // Escenario real con pinche 100% confirmado (3-2@RIGHT) vs 6-4@LEFT
  const mem = crearMemoriaPublica({ jugadores: crearJugadoresBase() });
  registrarInicioMano(mem, { manoNumero: 2, salidorId: 'J0' });
  registrarJugada(mem, { jugadorId: 'J0', ficha: { left: 4, right: 3 }, extremo: 'CENTER' });
  registrarPaso(mem, { jugadorId: 'J1' }); // fallasConfirmadas [4, 3]
  registrarJugada(mem, { jugadorId: 'J2', ficha: { left: 3, right: 5 }, extremo: 'RIGHT' });
  registrarJugada(mem, { jugadorId: 'J3', ficha: { left: 5, right: 2 }, extremo: 'RIGHT' });
  const mano = [
    { left: 2, right: 3 },
    { left: 4, right: 6 },
    { left: 3, right: 1 },
    { left: 3, right: 0 }
  ];

  // 1) Consenso 3/3: Pasos 1, 2 y 4 eligen [3|2] -> NO debe llamar a Gemini
  let llamadas33 = 0;
  const svc33 = crearBotDecisionService({
    evaluarMCN4: async (_ctx, cands) => ({
      ok: true,
      tiempoMs: 6,
      playoutsTotales: 300,
      ranking: cands.map((c) => ({
        ...c,
        winRatePct: claveFicha(c.tile) === '3-2' ? 74 : 42,
        difPuntosProm: 9,
        playouts: 150
      })).sort((a, b) => b.winRatePct - a.winRatePct)
    }),
    consultarGeminiNivel4: async () => {
      llamadas33 += 1;
      return { ok: true };
    }
  });
  const res33 = await svc33.getMove(mem, 'J0', mano, { nivel: 'N4' });
  assert.strictEqual(res33.decisionMeta.nivel, 4);
  assert.strictEqual(res33.decisionMeta.origen, 'n4_consenso');
  assert.strictEqual(res33.decisionMeta.matrizNivel4.tipoResolucion, 'consenso_3_de_3');
  assert.strictEqual(res33.decisionMeta.matrizNivel4.gemini.omitidoPorConsensoLocal, true);
  assert.strictEqual(llamadas33, 0);

  // 2) Consenso 3/4: Paso 1 y Paso 4 votan [3|2], MC disiente votando [6|4] -> Gemini desempata a favor de [3|2] (3/4)
  let llamadas34 = 0;
  const svc34 = crearBotDecisionService({
    evaluarMCN4: async (_ctx, cands) => ({
      ok: true,
      tiempoMs: 6,
      playoutsTotales: 300,
      ranking: cands.map((c) => ({
        ...c,
        winRatePct: claveFicha(c.tile) === '6-4' ? 58 : 53,
        difPuntosProm: 3,
        playouts: 150
      })).sort((a, b) => b.winRatePct - a.winRatePct)
    }),
    consultarGeminiNivel4: async (_ctx, opciones) => {
      llamadas34 += 1;
      const op32 = opciones.find((o) => claveFicha(o.tile) === '3-2');
      return {
        ok: true,
        jugadaValida: op32,
        respuesta: {
          opcionElegidaId: op32.id,
          ficha: '3-2',
          lado: 'der',
          confianza: 0.85,
          motivoPrincipal: 'Pinche confirmado al rival siguiente.',
          descarteAlternativa: '6-4 da respiro al rival.'
        },
        tiempoMs: 120,
        consumioLlamada: true
      };
    }
  });
  const res34 = await svc34.getMove(mem, 'J0', mano, { nivel: 4 });
  assert.strictEqual(llamadas34, 1);
  assert.strictEqual(res34.decisionMeta.origen, 'n4_consenso');
  assert.strictEqual(res34.decisionMeta.matrizNivel4.tipoResolucion, 'consenso_3_de_4');
  assert.strictEqual(claveFicha(res34.tile), '3-2');

  // 3) Discrepancia con fallback (Gemini hace timeout) -> desempate MC% + bonoBloqueo
  // [6|4] tiene MC=56% + bono~0 = 56; [3|2] tiene MC=51% + bono>=10 >= 61 -> gana [3|2]!
  const svcFallback = crearBotDecisionService({
    evaluarMCN4: async (_ctx, cands) => ({
      ok: true,
      tiempoMs: 6,
      playoutsTotales: 300,
      ranking: cands.map((c) => ({
        ...c,
        winRatePct: claveFicha(c.tile) === '6-4' ? 56 : 51,
        difPuntosProm: 2,
        playouts: 150
      })).sort((a, b) => b.winRatePct - a.winRatePct)
    }),
    consultarGeminiNivel4: async () => ({
      ok: false,
      error: 'Timeout Gemini (2000 ms)',
      tiempoMs: 2000,
      consumioLlamada: true
    })
  });
  const resFall = await svcFallback.getMove(mem, 'J0', mano, { nivel: 4 });
  assert.strictEqual(resFall.decisionMeta.origen, 'n4_fallback_local');
  assert.strictEqual(resFall.decisionMeta.matrizNivel4.tipoResolucion, 'desempate_mc_bloqueo_fallback_gemini');
  assert.strictEqual(claveFicha(resFall.tile), '3-2');

  // 4) Pre-filtro heredado en N4: salida libre con doble alto en pelo [5|5] juega inmediato sin MC/Gemini
  const memSal = crearMemoriaPublica({ jugadores: crearJugadoresBase() });
  registrarInicioMano(memSal, { manoNumero: 2, salidorId: 'J0', requireDoubleSix: false });
  const manoDoblePelo = [
    { left: 5, right: 5 },
    { left: 4, right: 3 },
    { left: 4, right: 2 },
    { left: 4, right: 1 },
    { left: 4, right: 0 },
    { left: 2, right: 1 },
    { left: 1, right: 0 }
  ];
  const resSal = await svc33.getMove(memSal, 'J0', manoDoblePelo, { nivel: 4 });
  assert.strictEqual(resSal.decisionMeta.origen, 'doctrina_salida');
  assert.strictEqual(claveFicha(resSal.tile), '5-5');
});

test('Nivel 4 - SesionBotsAvanzados: ritmo 4-5s descontando cómputo y anti-spoiler de matrizNivel4', async () => {
  assert.strictEqual(normalizarNivelBot('N4', 2), 4);
  assert.strictEqual(normalizarNivelBot(4, 2), 4);

  const rutaCfg = path.join(__dirname, '..', 'bot-engine', 'config', 'bots_avanzados_config.json');
  const cfg = JSON.parse(fs.readFileSync(rutaCfg, 'utf8'));
  const ritmoMin = calcularRitmoTurnoBotMs(cfg, false, () => 0);
  const ritmoMax = calcularRitmoTurnoBotMs(cfg, false, () => 0.9999);
  assert.strictEqual(ritmoMin.objetivoMs, 4000);
  assert.strictEqual(ritmoMax.objetivoMs, 5500);
  assert.strictEqual(calcularDemoraRestanteMs(4500, 1200, false), 3300);
  assert.strictEqual(calcularDemoraRestanteMs(4500, 5200, false), 0);

  // Verificar anti-spoiler de matrizNivel4 en sesión en vivo
  const mockServiceN4 = {
    getMove: async (mem, botId, mano) => {
      const ctx = construirContextoBot(mem, botId, mano, { requireDoubleSix: mem.meta.requireDoubleSix });
      const cand = ctx.candidatas[0];
      if (!cand) return { pasar: true, tile: null };
      return {
        pasar: false,
        tile: cand.tile,
        extreme: cand.extreme,
        decisionMeta: {
          nivel: 4,
          origen: 'n4_consenso',
          motivo: 'Consenso 3/3 secreto con ficha alternativa.',
          tiempoMs: 12,
          rankingMC: [{ id: 'OP_1', tile: cand.tile, extreme: cand.extreme, winRatePct: 70 }],
          respuestaGemini: null,
          usoGemini: false,
          matrizNivel4: {
            tipoResolucion: 'consenso_3_de_3',
            totalVotantes: 3,
            votosGanadora: 3,
            reglaAplicada: 'Consenso estricto (3/3)',
            gemini: { requerido: false, consultado: false, omitidoPorConsensoLocal: true },
            pasos: {},
            tablaDecision: [{ tile: { left: 6, right: 0 }, extreme: 'LEFT', totalVotos: 0 }]
          }
        }
      };
    },
    evaluarTurnoHumanoMC: async () => ({ ok: true, sinJugadas: true, rankingMC: [] })
  };

  let ultimoEstado = null;
  const sesion = crearSesionBotsAvanzados({
    sessionId: 'test_n4_antispoiler',
    nombreHumano: 'William',
    nivelesPorBot: { asiento1: 4, asiento2: 4, asiento3: 4 },
    emitir: (ev, data) => {
      if (ev === 'bots_ia_gameState') ultimoEstado = data;
    },
    decisionService: mockServiceN4,
    sinTiemposAnimacion: true,
    sinPersistencia: true
  });

  try {
    sesion.iniciarPartida();
    // Esperar un turno de bot si salió bot, o jugar humano si salió humano
    await new Promise((r) => setTimeout(r, 40));
    if (ultimoEstado && ultimoEstado.currentTurn === 'HUMANO_IA' && !ultimoEstado.gameOver) {
      const manoH = ultimoEstado.hands.HUMANO_IA;
      const seisSeis = manoH.find((t) => t.left === 6 && t.right === 6) || manoH[0];
      sesion.jugarHumano(seisSeis, 'CENTER');
      await new Promise((r) => setTimeout(r, 40));
    }

    assert.ok(ultimoEstado);
    assert.strictEqual(ultimoEstado.botsIaMeta.nivelesPorBot.BOT_IA_ESTE, 4);
    assert.deepStrictEqual(ultimoEstado.botsIaMeta.ritmoTurnoMs, { min: 4000, max: 5500 });

    if (!ultimoEstado.gameOver) {
      const histLimpio = sesion.obtenerHistorialFiltrado();
      const entradaBot = histLimpio.find((h) => !h.esHumano && h.nivel === 4 && h.origen === 'n4_consenso');
      assert.ok(entradaBot, 'Debe existir una decisión N4 registrada en historial');
      assert.strictEqual(entradaBot.ocultoPorAntiSpoiler, true);
      assert.strictEqual(entradaBot.matrizNivel4, null);

      sesion.setModoEntrenamiento(true);
      const histEntr = sesion.obtenerHistorialFiltrado();
      const entradaRevelada = histEntr.find((h) => !h.esHumano && h.nivel === 4 && h.origen === 'n4_consenso');
      assert.strictEqual(entradaRevelada.ocultoPorAntiSpoiler, false);
      assert.ok(entradaRevelada.matrizNivel4);
      assert.strictEqual(entradaRevelada.matrizNivel4.tipoResolucion, 'consenso_3_de_3');
    }
  } finally {
    sesion.stop();
  }
});

// =========================================================
// MEJORAS ESTRATÉGICAS (FASE 4): Regresiones Reales, Creencias, Solver y Utilidad N4
// =========================================================

function construirEscenarioRonda2T23() {
  const mem = crearMemoriaPublica({ jugadores: crearJugadoresBase() });
  registrarInicioMano(mem, { manoNumero: 2, salidorId: 'J1', requireDoubleSix: false });

  // Bot J0 con 2 fichas: [6|6] y [6|1]; puntas 1|6; los otros 5 seises ya están en mesa -> oxigenoOculto[6] === 0
  const manoJ0 = [
    { left: 6, right: 6 },
    { left: 6, right: 1 }
  ];
  const ocultas = [
    { left: 5, right: 1 },
    { left: 4, right: 3 },
    { left: 3, right: 2 },
    { left: 2, right: 0 }
  ];
  const excluidas = new Set([...manoJ0, ...ocultas].map(claveFicha));
  const enMesa = MAZO_COMPLETO.filter((f) => !excluidas.has(claveFicha(f)));
  assert.strictEqual(enMesa.length, 22);

  mem.tablero.fichasJugadas = enMesa.map((f) => ({ left: f.left, right: f.right }));
  mem.tablero.clavesJugadas = enMesa.map(claveFicha);
  mem.tablero.totalFichasEnMesa = enMesa.length;
  mem.tablero.extremos = { leftValue: 1, rightValue: 6 };
  mem.tablero.ultimoEnExtremo = {
    LEFT: { left: 2, right: 1 },
    RIGHT: { left: 3, right: 6 }
  };

  for (let p = 0; p <= 6; p++) {
    mem.pintasEnMesa[p] = 0;
  }
  for (let i = 0; i < enMesa.length; i++) {
    const f = enMesa[i];
    mem.pintasEnMesa[f.left] += 1;
    if (f.right !== f.left) {
      mem.pintasEnMesa[f.right] += 1;
    }
  }
  for (let p = 0; p <= 6; p++) {
    mem.inventarioPintas[p] = 7 - mem.pintasEnMesa[p];
  }
  mem.pintasMuertas = [];
  for (let p = 0; p <= 6; p++) {
    if (mem.inventarioPintas[p] === 0) mem.pintasMuertas.push(p);
  }

  mem.jugadores.J0.fichasEnMano = 2;
  mem.jugadores.J1.fichasEnMano = 1;
  mem.jugadores.J2.fichasEnMano = 2;
  mem.jugadores.J3.fichasEnMano = 1;

  return { mem, manoJ0, ocultas };
}

function construirEscenarioRonda6T27() {
  const jugadores = [
    { id: 'J0', nombre: 'Bot_N4', equipo: 'A', asiento: 0 },
    { id: 'J1', nombre: 'Diego', equipo: 'B', asiento: 1 },
    { id: 'J2', nombre: 'Companero', equipo: 'A', asiento: 2 },
    { id: 'J3', nombre: 'Rival_Oeste', equipo: 'B', asiento: 3 }
  ];
  const mem = crearMemoriaPublica({ jugadores });
  registrarInicioMano(mem, {
    manoNumero: 6,
    salidorId: 'J1',
    requireDoubleSix: false,
    marcador: { A: 72, B: 68 }
  });

  // 21 fichas jugadas en cadena 100% legal (sin doble sobre doble), dejando exactamente:
  // - Puntas 0|3 (última en RIGHT es [4|3], no doble -> [3|3] legal por RIGHT y [1|0] legal por LEFT)
  // - J1 (Diego, salidor libre con [5|5]) queda a 1 ficha tras abrir el 0 con [2|0] por LEFT
  // - J0 en turno con [1|0, 1|1, 5|1, 3|3] (4 fichas)
  // - Exactamente 3 fichas ocultas: [6|6], [5|0], [3|0] (1 para cada otro jugador)
  const eventos = [
    // Ciclo 1
    { tipo: 'J', j: 'J1', f: { left: 5, right: 5 }, e: 'CENTER' },
    { tipo: 'J', j: 'J2', f: { left: 5, right: 2 }, e: 'RIGHT' },
    { tipo: 'J', j: 'J3', f: { left: 5, right: 6 }, e: 'LEFT' },
    { tipo: 'P', j: 'J0' }, // extremos (6,2), J0 sin 6 ni 2
    // Ciclo 2
    { tipo: 'J', j: 'J1', f: { left: 2, right: 2 }, e: 'RIGHT' },
    { tipo: 'J', j: 'J2', f: { left: 6, right: 4 }, e: 'LEFT' },
    { tipo: 'J', j: 'J3', f: { left: 2, right: 6 }, e: 'RIGHT' },
    { tipo: 'P', j: 'J0' }, // extremos (4,6)
    // Ciclo 3
    { tipo: 'J', j: 'J1', f: { left: 4, right: 0 }, e: 'LEFT' },
    { tipo: 'J', j: 'J2', f: { left: 0, right: 0 }, e: 'LEFT' },
    { tipo: 'J', j: 'J3', f: { left: 0, right: 6 }, e: 'LEFT' },
    { tipo: 'J', j: 'J0', f: { left: 6, right: 1 }, e: 'RIGHT' },
    // Ciclo 4
    { tipo: 'J', j: 'J1', f: { left: 6, right: 3 }, e: 'LEFT' },
    { tipo: 'J', j: 'J2', f: { left: 3, right: 5 }, e: 'LEFT' },
    { tipo: 'J', j: 'J3', f: { left: 5, right: 4 }, e: 'LEFT' },
    { tipo: 'J', j: 'J0', f: { left: 4, right: 2 }, e: 'LEFT' },
    // Ciclo 5
    { tipo: 'J', j: 'J1', f: { left: 2, right: 3 }, e: 'LEFT' },
    { tipo: 'J', j: 'J2', f: { left: 3, right: 1 }, e: 'LEFT' },
    { tipo: 'J', j: 'J3', f: { left: 1, right: 2 }, e: 'LEFT' },
    { tipo: 'J', j: 'J0', f: { left: 1, right: 4 }, e: 'RIGHT' },
    // Ciclo 6: Diego (J1) baja a 1 ficha abriendo 0 por LEFT
    { tipo: 'J', j: 'J1', f: { left: 2, right: 0 }, e: 'LEFT' },
    { tipo: 'J', j: 'J2', f: { left: 4, right: 4 }, e: 'RIGHT' },
    { tipo: 'J', j: 'J3', f: { left: 4, right: 3 }, e: 'RIGHT' }
  ];

  for (let i = 0; i < eventos.length; i++) {
    const ev = eventos[i];
    if (ev.tipo === 'P') {
      registrarPaso(mem, { jugadorId: ev.j });
    } else {
      registrarJugada(mem, { jugadorId: ev.j, ficha: ev.f, extremo: ev.e });
    }
  }

  const manoJ0 = [
    { left: 1, right: 0 },
    { left: 1, right: 1 },
    { left: 5, right: 1 },
    { left: 3, right: 3 }
  ];

  return { mem, manoJ0 };
}

test('Fase 4 Regresión - Ronda 2 T23: [6|6, 6|1] en puntas 1|6 con oxigenoOculto[6]=0 elige [6|1] por LEFT y salvaguarda de consenso N4', async () => {
  const { mem, manoJ0 } = construirEscenarioRonda2T23();
  const ctx = construirContextoBot(mem, 'J0', manoJ0);

  assert.strictEqual(ctx.oxigenoOculto[6], 0, 'Los otros 5 seises están en mesa y 2 en mano -> oxigenoOculto[6] === 0');
  assert.strictEqual(ctx.candidatas.length, 3, 'Deben existir [6|1]@LEFT, [6|1]@RIGHT y [6|6]@RIGHT');

  // 1) Detector determinista de 2 fichas (0 ms)
  const evalDos = evaluarFinalDosFichas(ctx);
  assert.strictEqual(evalDos.aplica, true);
  assert.strictEqual(evalDos.encontrada, true);
  assert.strictEqual(claveFicha(evalDos.mejorCandidata.tile), '6-1');
  assert.strictEqual(evalDos.mejorCandidata.extreme, 'LEFT');
  assert.strictEqual(evalDos.candidatasGanadoras[0].esCuadreSellado, true);

  // 2) BotDecisionService N4 (y N2) corta inmediatamente en auto_domino_2_fichas sin llamar a Gemini
  let llamadasGemini = 0;
  const service = crearBotDecisionService({
    consultarGeminiNivel4: async () => {
      llamadasGemini += 1;
      return { ok: false, error: 'no debe llamarse' };
    },
    consultarGeminiBot: async () => {
      llamadasGemini += 1;
      return { ok: false, error: 'no debe llamarse' };
    }
  });

  const decN4 = await service.getMove(mem, 'J0', manoJ0, { nivel: 4 });
  assert.strictEqual(claveFicha(decN4.tile), '6-1');
  assert.strictEqual(decN4.extreme, 'LEFT');
  assert.strictEqual(decN4.decisionMeta.origen, 'auto_domino_2_fichas');
  assert.strictEqual(decN4.decisionMeta.autoDomino2Fichas.encontrada, true);
  assert.strictEqual(llamadasGemini, 0);

  const decN2 = await service.getMove(mem, 'J0', manoJ0, { nivel: 2 });
  assert.strictEqual(claveFicha(decN2.tile), '6-1');
  assert.strictEqual(decN2.extreme, 'LEFT');
  assert.strictEqual(decN2.decisionMeta.origen, 'auto_domino_2_fichas');

  // 3) Salvaguarda de consenso en resolverMatrizDecisionN4: empate en Win% (100% vs 100%)
  //    donde la opción consensuada gana menos puntos (+6) que [6|1]@LEFT (+18) -> prevalece +18 pts
  const cand61Izq = ctx.candidatas.find((c) => claveFicha(c.tile) === '6-1' && c.extreme === 'LEFT');
  const cand66Der = ctx.candidatas.find((c) => claveFicha(c.tile) === '6-6' && c.extreme === 'RIGHT');
  assert.ok(cand61Izq && cand66Der);

  const matSalvaguarda = resolverMatrizDecisionN4({
    contexto: ctx,
    candidatas: [cand66Der, cand61Izq],
    paso1: {
      claveJugada: '6-6@RIGHT',
      ranking: [
        { claveJugada: '6-6@RIGHT', puntaje: 80 },
        { claveJugada: '6-1@LEFT', puntaje: 70 }
      ]
    },
    paso2: {
      ok: true,
      fuenteSimulacion: 'solver_exacto',
      claveJugada: '6-6@RIGHT',
      ranking: [
        { tile: cand66Der.tile, extreme: cand66Der.extreme, winRatePct: 100, difPuntosProm: 6.0, playouts: 12 },
        { tile: cand61Izq.tile, extreme: cand61Izq.extreme, winRatePct: 100, difPuntosProm: 18.0, playouts: 12 }
      ]
    },
    paso3: null,
    paso4: {
      claveJugada: '6-6@RIGHT',
      ranking: [
        { claveJugada: '6-6@RIGHT', puntaje: 75, bonoBloqueo: 0 },
        { claveJugada: '6-1@LEFT', puntaje: 72, bonoBloqueo: 0 }
      ]
    }
  });

  assert.strictEqual(matSalvaguarda.salvaguardaConsensoActivada, true);
  assert.strictEqual(matSalvaguarda.tipoResolucion, 'salvaguarda_consenso_puntos');
  assert.strictEqual(claveFicha(matSalvaguarda.ganadora.tile), '6-1');
  assert.strictEqual(matSalvaguarda.ganadora.extreme, 'LEFT');
});

test('Fase 4 Regresión - Ronda 6 T27: [1|0, 1|1, 5|1, 3|3] en puntas 0|3, 3 ocultas, salida libre [5|5] y Diego a 1 ficha abriendo 0 -> elige [1|0] por LEFT', async () => {
  const { mem, manoJ0 } = construirEscenarioRonda6T27();
  const ctx = construirContextoBot(mem, 'J0', manoJ0);

  // Verificar invariantes del escenario
  assert.deepStrictEqual(mem.tablero.extremos, { leftValue: 0, rightValue: 3 });
  assert.strictEqual(mem.tablero.totalFichasEnMesa, 21);
  assert.strictEqual(ctx.fichasOcultas.length, 3);
  assert.strictEqual(ctx.alertaRivalUnaFicha.rivalSiguienteA1Ficha, true);
  assert.strictEqual(ctx.alertaRivalUnaFicha.ultimaPintaRivalSiguiente, 0);
  assert.strictEqual(ctx.rolMano.salidorId, 'J1');
  assert.strictEqual(ctx.rolMano.soyPie, true);
  assert.strictEqual(ctx.rolMano.rivalSiguienteEsMano, true);

  // Capa B debe penalizar [6|6] en Diego (salió libre con [5|5]) y potenciar 0 en Diego (abrió 0 al quedar a 1 ficha)
  assert.ok(
    ctx.creencias.pesosPorJugador.J1['6-6'] < 0.5,
    `Peso esperado de [6|6] en Diego < 0.5, recibido ${ctx.creencias.pesosPorJugador.J1['6-6']}`
  );
  assert.ok(
    ctx.creencias.pesosPorJugador.J1['5-0'] > 1.2,
    `Peso esperado de [5|0] en Diego > 1.2, recibido ${ctx.creencias.pesosPorJugador.J1['5-0']}`
  );

  // Solver Exacto Alpha-Beta ponderado por Capa B debe preferir [1|0]@LEFT sobre [3|3]@RIGHT
  const resSolver = evaluarSolverFinales(ctx, ctx.candidatas);
  assert.strictEqual(resSolver.ok, true);
  assert.strictEqual(resSolver.esExacto, true);
  assert.strictEqual(resSolver.mundosEvaluados, 6);
  assert.strictEqual(claveFicha(resSolver.ranking[0].tile), '1-0');
  assert.strictEqual(resSolver.ranking[0].extreme, 'LEFT');
  assert.ok(resSolver.ranking[0].winRatePct > resSolver.ranking[1].winRatePct);

  // Orquestador Nivel 4 completo (sin Gemini para validar decisión determinista pura) debe elegir [1|0] por LEFT
  const service = crearBotDecisionService({ consultarGeminiNivel4: null });
  const decN4 = await service.getMove(mem, 'J0', manoJ0, { nivel: 4, permitirGemini: false });
  assert.strictEqual(claveFicha(decN4.tile), '1-0');
  assert.strictEqual(decN4.extreme, 'LEFT');
  assert.strictEqual(decN4.decisionMeta.fuenteSimulacion, 'solver_exacto');
  assert.strictEqual(decN4.decisionMeta.solverFinales.esExacto, true);
  assert.strictEqual(decN4.decisionMeta.alertaRivalUnaFicha.rivalSiguienteA1Ficha, true);
  assert.ok(decN4.decisionMeta.matrizNivel4.utilidadNormalizada);
  assert.strictEqual(decN4.decisionMeta.matrizNivel4.utilidadNormalizada.fase, 'final');
});

test('Fase 4 - ModeloCreencias: Capa A deduce 100% por eliminación y Capa B infiere conducta pura sin contaminar fallasConfirmadas', () => {
  // 1) Capa A (Arc Consistency): 3 fichas ocultas, restricciones que determinan 100% los 3 dueños
  const ocultas = [
    { left: 6, right: 5 },
    { left: 4, right: 2 },
    { left: 3, right: 1 }
  ];
  const otros = [
    { id: 'J1', fichasEnMano: 1, fallasConfirmadas: [6, 4] }, // solo puede tener [3|1]
    { id: 'J2', fichasEnMano: 1, fallasConfirmadas: [6] },    // sin [3|1], solo puede tener [4|2]
    { id: 'J3', fichasEnMano: 1, fallasConfirmadas: [] }      // forzado a tener [6|5]
  ];
  const capaA = deducirCapaExacta(ocultas, otros, { pintasMuertas: [0] });
  assert.strictEqual(capaA.consistente, true);
  assert.strictEqual(capaA.totalDetectadas100, 3);
  assert.strictEqual(claveFicha(capaA.fichasDetectadas100.J1[0]), '3-1');
  assert.strictEqual(claveFicha(capaA.fichasDetectadas100.J2[0]), '4-2');
  assert.strictEqual(claveFicha(capaA.fichasDetectadas100.J3[0]), '6-5');
  assert.strictEqual(capaA.fallasExtendidas100.J1.includes(5), true, 'J1 solo puede tener [3|1], luego falla 5 al 100%');
  assert.strictEqual(capaA.fallasExtendidas100.J3.includes(1), true, 'J3 solo puede tener [6|5], luego falla 1 al 100%');

  // Estado inconsistente: limpia deducciones sin afirmar falsas certezas
  const inc = deducirCapaExacta(ocultas, [
    { id: 'J1', fichasEnMano: 2, fallasConfirmadas: [] },
    { id: 'J2', fichasEnMano: 2, fallasConfirmadas: [] },
    { id: 'J3', fichasEnMano: 1, fallasConfirmadas: [] }
  ]);
  assert.strictEqual(inc.consistente, false);
  assert.strictEqual(inc.totalDetectadas100, 0);

  // 2) Capa B: salida libre sin doble alto + doble no acostado + pinta evitada reiteradamente + pinta propuesta
  const mem = crearMemoriaPublica({ jugadores: crearJugadoresBase() });
  registrarInicioMano(mem, { manoNumero: 2, salidorId: 'J1', requireDoubleSix: false });

  // J1 sale libre con [4|4] -> [6|6] y [5|5] bajan de peso en J1
  registrarJugada(mem, { jugadorId: 'J1', ficha: { left: 4, right: 4 }, extremo: 'CENTER' });
  // J2 juega [4|6] por LEFT -> extremos (6,4)
  registrarJugada(mem, { jugadorId: 'J2', ficha: { left: 4, right: 6 }, extremo: 'LEFT' });
  // J3 juega [4|5] por RIGHT -> extremos (6,5) sin acostar [6|6] (y abre 5)
  registrarJugada(mem, { jugadorId: 'J3', ficha: { left: 4, right: 5 }, extremo: 'RIGHT' });
  // J0 juega [6|2] por LEFT -> extremos (2,5)
  registrarJugada(mem, { jugadorId: 'J0', ficha: { left: 6, right: 2 }, extremo: 'LEFT' });
  // J1 juega [2|1] por LEFT -> extremos (1,5) (evita 5 por 1.ª vez)
  registrarJugada(mem, { jugadorId: 'J1', ficha: { left: 2, right: 1 }, extremo: 'LEFT' });
  // J2 juega [1|3] por LEFT -> extremos (3,5) (evita 5)
  registrarJugada(mem, { jugadorId: 'J2', ficha: { left: 1, right: 3 }, extremo: 'LEFT' });
  // J3 juega [3|2] por LEFT -> extremos (2,5)
  registrarJugada(mem, { jugadorId: 'J3', ficha: { left: 3, right: 2 }, extremo: 'LEFT' });
  // J0 juega [2|0] por LEFT -> extremos (0,5)
  registrarJugada(mem, { jugadorId: 'J0', ficha: { left: 2, right: 0 }, extremo: 'LEFT' });
  // J1 juega [0|3] por LEFT -> extremos (3,5) (evita 5 por 2.ª vez -> activa pintaEvitadaReiterada!)
  registrarJugada(mem, { jugadorId: 'J1', ficha: { left: 0, right: 3 }, extremo: 'LEFT' });

  const manoJ0 = [
    { left: 3, right: 3 }, { left: 1, right: 1 }, { left: 0, right: 1 },
    { left: 0, right: 0 }, { left: 0, right: 4 }
  ];
  const fallasAntesJ1 = [...mem.jugadores.J1.fallasConfirmadas];
  const creencias = construirModeloCreencias(mem, 'J0', manoJ0);

  assert.strictEqual(creencias.consistente, true);
  assert.ok(creencias.pesosPorJugador.J1['6-6'] < 0.5, 'Salida libre [4|4] reduce peso de [6|6] en J1');
  assert.ok(creencias.pesosPorJugador.J3['6-6'] < 0.5, 'No acostar [6|6] sobre 6 abierto reduce peso en J3');
  assert.ok(creencias.pesosPorJugador.J1['5-1'] < 1.0, 'Evitar el 5 en 2+ turnos reduce peso de fichas con 5 en J1');
  assert.ok(
    creencias.resumenProbabilistico.porJugador.J1.pintasEvitadasProbables.some((p) => p.pinta === 5),
    'Resumen debe listar pinta 5 como evitada probable en J1'
  );
  assert.ok(
    creencias.resumenProbabilistico.doblesPocoProbables.some((d) => d.jugadorId === 'J1' && d.clave === '6-6'),
    'Resumen debe listar [6|6] como doble poco probable en J1'
  );
  // Separación estricta Capa A vs Capa B: fallasConfirmadas jamás se muta
  assert.deepStrictEqual(mem.jugadores.J1.fallasConfirmadas, fallasAntesJ1);
});

test('Fase 4 - Determinizador ponderado y Solver Alpha-Beta con meta 100 pts y cota maxFichasOcultas', () => {
  // 1) Determinizador ponderado: respeta Capa A y sesga hacia pesos mayores de Capa B
  const ocultas = [{ left: 5, right: 0 }, { left: 6, right: 6 }];
  const otros = [
    { id: 'J1', fichasEnMano: 1, fallasConfirmadas: [] },
    { id: 'J2', fichasEnMano: 1, fallasConfirmadas: [] },
    { id: 'J3', fichasEnMano: 0, fallasConfirmadas: [] }
  ];
  const pesos = {
    J1: { '5-0': 3.5, '6-6': 0.1 },
    J2: { '5-0': 0.1, '6-6': 3.5 },
    J3: { '5-0': 1, '6-6': 1 }
  };

  let semilla = 12345;
  const rng = () => {
    semilla = (1664525 * semilla + 1013904223) >>> 0;
    return semilla / 4294967296;
  };

  let j1Recibio50 = 0;
  for (let i = 0; i < 80; i++) {
    const det = generarDeterminizacion(ocultas, otros, { pesosPorJugador: pesos, rng });
    assert.strictEqual(det.ok, true);
    assert.ok(typeof det.pesoMundo === 'number' && det.pesoMundo > 0);
    if (claveFicha(det.manos.J1[0]) === '5-0') j1Recibio50 += 1;
  }
  assert.ok(j1Recibio50 >= 65, `Se esperaba fuerte sesgo ponderado hacia J1=[5|0], recibido ${j1Recibio50}/80`);
  assert.ok(
    calcularPesoMundo({ J1: [{ left: 5, right: 0 }], J2: [{ left: 6, right: 6 }] }, pesos) >
      calcularPesoMundo({ J1: [{ left: 6, right: 6 }], J2: [{ left: 5, right: 0 }] }, pesos)
  );

  // 2) Solver Alpha-Beta detecta cierre a 100 pts cuando el marcador está cerca de meta
  const { mem, manoJ0 } = construirEscenarioRonda6T27();
  mem.meta.marcador = { A: 95, B: 60 };
  const ctxCierre = construirContextoBot(mem, 'J0', manoJ0);
  const resSolver = evaluarSolverFinales(ctxCierre, ctxCierre.candidatas);
  assert.strictEqual(resSolver.ok, true);
  assert.strictEqual(resSolver.esExacto, true);
  assert.ok(resSolver.nodosEvaluados > 0);
  assert.ok(resSolver.probCierre100Pct > 0, 'Con marcador 95/100, las victorias deben activar probCierre100Pct');

  // 3) Solver rechaza limpiamente cuando fichasOcultas > maxFichasOcultas
  const memInicio = crearMemoriaPublica({ jugadores: crearJugadoresBase() });
  registrarInicioMano(memInicio, { manoNumero: 2, salidorId: 'J0' });
  registrarJugada(memInicio, { jugadorId: 'J0', ficha: { left: 6, right: 5 }, extremo: 'CENTER' });
  const ctxInicio = construirContextoBot(memInicio, 'J1', [
    { left: 6, right: 4 }, { left: 5, right: 3 }, { left: 4, right: 2 },
    { left: 3, right: 1 }, { left: 2, right: 0 }, { left: 1, right: 0 }, { left: 0, right: 0 }
  ]);
  const resNoAplica = evaluarSolverFinales(ctxInicio, ctxInicio.candidatas);
  assert.strictEqual(resNoAplica.ok, false);
  assert.strictEqual(resNoAplica.aplica, false);
  assert.strictEqual(resNoAplica.motivoFallo, 'excede_max_fichas_ocultas');
});

test('Fase 4 - Rol Mano/Pie, Independencia estricta de Gemini con inferenciasTablero y Anti-Spoiler de telemetría avanzada', async () => {
  // 1) Rol Mano/Pie para las 4 posiciones respecto al salidor J1
  const memRol = crearMemoriaPublica({ jugadores: crearJugadoresBase() });
  registrarInicioMano(memRol, { manoNumero: 2, salidorId: 'J1', requireDoubleSix: false });
  registrarJugada(memRol, { jugadorId: 'J1', ficha: { left: 5, right: 5 }, extremo: 'CENTER' });

  const manoDummy = [{ left: 5, right: 4 }, { left: 3, right: 2 }];
  const rJ1 = construirContextoBot(memRol, 'J1', manoDummy).rolMano;
  const rJ2 = construirContextoBot(memRol, 'J2', manoDummy).rolMano;
  const rJ3 = construirContextoBot(memRol, 'J3', manoDummy).rolMano;
  const rJ0 = construirContextoBot(memRol, 'J0', manoDummy).rolMano;

  assert.strictEqual(rJ1.posicionRespectoSalidor, 0);
  assert.strictEqual(rJ1.soyMano, true);
  assert.strictEqual(rJ1.miEquipoEsMano, true);
  assert.strictEqual(rJ2.posicionRespectoSalidor, 1);
  assert.strictEqual(rJ2.miEquipoEsMano, false);
  assert.strictEqual(rJ3.posicionRespectoSalidor, 2);
  assert.strictEqual(rJ3.miEquipoEsMano, true);
  assert.strictEqual(rJ0.posicionRespectoSalidor, 3);
  assert.strictEqual(rJ0.soyPie, true);
  assert.strictEqual(rJ0.miEquipoEsMano, false);
  assert.strictEqual(rJ0.rivalSiguienteEsMano, true);

  // 2) Independencia estricta de Gemini: incluye rolMano, alertaRivalUnaFicha e inferenciasTablero
  //    pero NUNCA filtra winRatePct, difPuntosProm, uSim ni utilidadFinal
  const { mem: memR6, manoJ0: manoR6 } = construirEscenarioRonda6T27();
  const ctxR6 = construirContextoBot(memR6, 'J0', manoR6);
  const rankingConMetricasMC = ctxR6.candidatas.map((c, idx) => ({
    ...c,
    id: `OP_${idx + 1}`,
    winRatePct: idx === 0 ? 74.2 : 18.5,
    difPuntosProm: idx === 0 ? 11.4 : -9.8,
    uSim: 88.1,
    utilidadFinal: 84.5,
    playouts: 150
  }));

  const payloadN4 = construirPayloadEjecutivo(ctxR6, rankingConMetricasMC, { modo: 'BOT_NIVEL_4' });
  assert.ok(payloadN4.meta.rolMano);
  assert.strictEqual(payloadN4.meta.rolMano.soyPie, true);
  assert.strictEqual(payloadN4.meta.rolMano.rivalSiguienteEsMano, true);
  assert.ok(payloadN4.mesa.alertaRivalUnaFicha);
  assert.strictEqual(payloadN4.mesa.alertaRivalUnaFicha.rivalSiguienteA1Ficha, true);
  assert.strictEqual(payloadN4.mesa.alertaRivalUnaFicha.ultimaPintaRivalSiguiente, 0);
  assert.ok(payloadN4.mesa.inferenciasTablero);
  assert.ok(Array.isArray(payloadN4.mesa.inferenciasTablero.doblesPocoProbables));
  assert.ok(payloadN4.mesa.inferenciasTablero.doblesPocoProbables.length > 0);
  assert.strictEqual(payloadN4.evaluacionMonteCarlo, undefined);

  const textoPayload = JSON.stringify(payloadN4);
  assert.strictEqual(textoPayload.includes('winRatePct'), false);
  assert.strictEqual(textoPayload.includes('difPuntosProm'), false);
  assert.strictEqual(textoPayload.includes('utilidadFinal'), false);
  assert.strictEqual(textoPayload.includes('uSim'), false);

  // 3) Anti-spoiler en SesionBotsAvanzados oculta TODA la nueva telemetría en vivo hasta entrenamiento/fin
  const mockSvcAvanzado = {
    getMove: async (mem, botId, mano) => {
      const ctx = construirContextoBot(mem, botId, mano, { requireDoubleSix: mem.meta.requireDoubleSix });
      const cand = ctx.candidatas[0];
      if (!cand) return { pasar: true, tile: null };
      return {
        pasar: false,
        tile: cand.tile,
        extreme: cand.extreme,
        decisionMeta: {
          nivel: 4,
          origen: 'solver_exacto',
          motivo: 'Solver exacto secreto con alternativa.',
          tiempoMs: 9,
          fuenteSimulacion: 'solver_exacto',
          solverFinales: { ok: true, esExacto: true, mundosEvaluados: 6, totalFichasOcultas: 3, probCierre100Pct: 50, nodosEvaluados: 42 },
          autoDomino2Fichas: { aplica: false, encontrada: false, razon: null },
          rolMano: ctx.rolMano,
          alertaRivalUnaFicha: ctx.alertaRivalUnaFicha,
          creenciasResumen: { consistente: true, totalDetectadas100: 1, fichasDetectadas100: {}, fallasExtendidas100: {} },
          rankingMC: [{ id: 'OP_1', tile: cand.tile, extreme: cand.extreme, winRatePct: 91, difPuntosProm: 14 }],
          respuestaGemini: null,
          usoGemini: false,
          matrizNivel4: {
            tipoResolucion: 'desempate_mc_bloqueo',
            fuenteSimulacion: 'solver_exacto',
            utilidadNormalizada: { fase: 'final', pesosAplicados: { sim: 0.55, gem: 0, coop: 0.4, est: 0.05 } },
            tablaDecision: [{ tile: cand.tile, extreme: cand.extreme, utilidadFinal: 92.4 }]
          }
        }
      };
    },
    evaluarTurnoHumanoMC: async () => ({ ok: true, sinJugadas: true, rankingMC: [] })
  };

  let estadoVivo = null;
  const sesion = crearSesionBotsAvanzados({
    sessionId: 'test_fase4_antispoiler_tel',
    nombreHumano: 'William',
    nivelesPorBot: { asiento1: 4, asiento2: 4, asiento3: 4 },
    emitir: (ev, data) => {
      if (ev === 'bots_ia_gameState') estadoVivo = data;
    },
    decisionService: mockSvcAvanzado,
    sinTiemposAnimacion: true,
    sinPersistencia: true
  });

  try {
    sesion.iniciarPartida();
    await new Promise((r) => setTimeout(r, 40));
    if (estadoVivo && estadoVivo.currentTurn === 'HUMANO_IA' && !estadoVivo.gameOver) {
      const manoH = estadoVivo.hands.HUMANO_IA;
      const seisSeis = manoH.find((t) => t.left === 6 && t.right === 6) || manoH[0];
      sesion.jugarHumano(seisSeis, 'CENTER');
      await new Promise((r) => setTimeout(r, 40));
    }

    if (estadoVivo && !estadoVivo.gameOver) {
      const limpio = sesion.obtenerHistorialFiltrado();
      const entrada = limpio.find((h) => !h.esHumano && h.origen === 'solver_exacto');
      assert.ok(entrada, 'Debe existir decisión con nueva telemetría en historial');
      assert.strictEqual(entrada.ocultoPorAntiSpoiler, true);
      assert.strictEqual(entrada.fuenteSimulacion, null);
      assert.strictEqual(entrada.solverFinales, null);
      assert.strictEqual(entrada.autoDomino2Fichas, null);
      assert.strictEqual(entrada.rolMano, null);
      assert.strictEqual(entrada.alertaRivalUnaFicha, null);
      assert.strictEqual(entrada.creenciasResumen, null);
      assert.strictEqual(entrada.matrizNivel4, null);

      sesion.setModoEntrenamiento(true);
      const revelado = sesion.obtenerHistorialFiltrado().find((h) => !h.esHumano && h.origen === 'solver_exacto');
      assert.strictEqual(revelado.ocultoPorAntiSpoiler, false);
      assert.strictEqual(revelado.fuenteSimulacion, 'solver_exacto');
      assert.strictEqual(revelado.solverFinales.esExacto, true);
      assert.ok(revelado.rolMano);
      assert.ok(revelado.creenciasResumen);
      assert.strictEqual(revelado.matrizNivel4.utilidadNormalizada.fase, 'final');
    }
  } finally {
    sesion.stop();
  }
});

test('Fase 5 - Deducción exacta 168 pts (escenario 3 ocultas) y balancePuntos en Contexto/Gemini', () => {
  const mem = crearMemoriaPublica({ jugadores: crearJugadoresBase() });
  registrarInicioMano(mem, { manoNumero: 1, salidorId: 'J0', requireDoubleSix: false });

  // Colocar 24 fichas en mesa dejando únicamente [4|2] en mano de J0 y [6|6], [6|5], [5|5] ocultas
  const excluidas = new Set(['4-2', '6-6', '6-5', '5-5']);
  const enMesa = MAZO_COMPLETO.filter((f) => !excluidas.has(claveFicha(f)));
  assert.strictEqual(enMesa.length, 24);

  mem.tablero.fichasJugadas = enMesa.map((f) => ({ left: f.left, right: f.right }));
  mem.tablero.clavesJugadas = enMesa.map((f) => claveFicha(f));
  mem.tablero.totalFichasEnMesa = 24;
  mem.tablero.extremos = { leftValue: 4, rightValue: 6 };
  mem.tablero.ultimoEnExtremo = { LEFT: { left: 4, right: 0 }, RIGHT: { left: 6, right: 0 } };
  mem.pintasEnMesa = { 0: 7, 1: 7, 2: 6, 3: 7, 4: 6, 5: 5, 6: 5 };
  mem.inventarioPintas = { 0: 0, 1: 0, 2: 1, 3: 0, 4: 1, 5: 2, 6: 2 };
  mem.pintasMuertas = [0, 1, 3];

  mem.jugadores.J0.fichasEnMano = 1;
  mem.jugadores.J1.fichasEnMano = 1; // Este (Rival 2)
  mem.jugadores.J2.fichasEnMano = 1; // Norte (Compañero)
  mem.jugadores.J3.fichasEnMano = 1; // Oeste (Rival 1)
  mem.jugadores.J3.fallasConfirmadas = [6]; // Oeste pasó al 6
  mem.jugadores.J2.fallasConfirmadas = [5]; // Norte pasó al 5

  const manoSur = [{ left: 4, right: 2 }];
  const ctx = construirContextoBot(mem, 'J0', manoSur);

  // Balance exacto: 168 - 129 = 39 sin jugar; 39 - 6 = 33 ocultos
  assert.strictEqual(TOTAL_PIPS_MAZO, 168);
  assert.strictEqual(ctx.balancePuntos.totalMazo, 168);
  assert.strictEqual(ctx.balancePuntos.pipsEnMesa, 129);
  assert.strictEqual(ctx.balancePuntos.pipsMiMano, 6);
  assert.strictEqual(ctx.balancePuntos.pipsOcultos, 33);
  assert.strictEqual(ctx.balancePuntos.pipsRestantesSinJugar, 39);
  assert.strictEqual(ctx.balancePuntos.consistente, true);

  // Deducción 100% exacta: Oeste=[5|5], Norte=[6|6], Este=[6|5]
  assert.strictEqual(ctx.creencias.consistente, true);
  assert.strictEqual(ctx.creencias.totalDetectadas100, 3);
  assert.deepStrictEqual(ctx.creencias.dominiosPorClave['5-5'], ['J3']);
  assert.deepStrictEqual(ctx.creencias.dominiosPorClave['6-6'], ['J2']);
  assert.deepStrictEqual(ctx.creencias.dominiosPorClave['6-5'], ['J1']);

  // Gemini payload expone balancePuntos
  const payload = construirPayloadEjecutivo(ctx, ctx.candidatas.map((c, idx) => ({ ...c, id: `OP_${idx + 1}` })));
  assert.deepStrictEqual(payload.mesa.balancePuntos, ctx.balancePuntos);
});

test('Fase 5 - Tabla de descartes (2-3 fichas/jugador) y dominiosPorClave en Determinizador', () => {
  // 6 fichas ocultas (2 por jugador) con restricciones cruzadas
  const fichasOcultas = [
    { left: 6, right: 5 },
    { left: 6, right: 4 },
    { left: 5, right: 4 },
    { left: 3, right: 2 },
    { left: 3, right: 1 },
    { left: 2, right: 0 }
  ];
  const otros = [
    { id: 'J1', fichasEnMano: 2, fallasConfirmadas: [0, 1, 2, 3] }, // Solo fichas con {4,5,6}
    { id: 'J2', fichasEnMano: 2, fallasConfirmadas: [6, 5] },       // Solo fichas con {0,1,2,3,4} sin 5/6
    { id: 'J3', fichasEnMano: 2, fallasConfirmadas: [0, 1] }        // Puede tener 6-5, 6-4, 5-4, 3-2
  ];

  const capaA = deducirCapaExacta(fichasOcultas, otros);
  assert.strictEqual(capaA.consistente, true);
  assert.strictEqual(capaA.interseccionExactaAplicada, true);
  // J2 solo puede recibir {3-2, 3-1, 2-0}, y J3 falla 0 y 1 -> [3|1] y [2|0] son 100% de J2 -> cupo J2 lleno -> [3|2] es 100% de J3!
  assert.deepStrictEqual(capaA.dominiosPorClave['3-1'], ['J2']);
  assert.deepStrictEqual(capaA.dominiosPorClave['2-0'], ['J2']);
  assert.deepStrictEqual(capaA.dominiosPorClave['3-2'], ['J3']);

  // Determinizador debe honrar dominiosPorClave incluso si le pasáramos solo fallasConfirmadas base
  let seed = 77;
  const rng = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let k = 0; k < 25; k++) {
    const det = generarDeterminizacion(fichasOcultas, otros, {
      rng,
      dominiosPorClave: capaA.dominiosPorClave
    });
    assert.strictEqual(det.ok, true);
    const clavesJ2 = det.manos.J2.map(claveFicha).sort();
    assert.deepStrictEqual(clavesJ2, ['2-0', '3-1']);
    assert.ok(det.manos.J3.map(claveFicha).includes('3-2'));
  }
});

test('Fase 5 - Tranca exacta con cupos cruzados (sin falso negativo del greedy) y tranca100Perdedora', () => {
  // Caso 1: 4 fichas ocultas (Comp=1, Riv1=2, Riv2=1).
  // Fichas ocultas: [6|6](12), [5|5](10), [1|0](1), [0|0](0) -> totalPipsOcultas = 23.
  // Riv1 (cupo 2) falla 0 -> Riv1 solo puede tener [6|6] y [5|5] (¡OBLIGATORIAMENTE AMBAS!).
  // Riv2 (cupo 1) falla 6 y 5 -> solo puede tener [1|0] o [0|0].
  // Comp (cupo 1) no tiene fallas -> el greedy antiguo le habría cargado [6|6] (12 pts)
  // dando peorCasoNosotros = 3 + 12 = 15 >= 11 (veto erróneo).
  // Con cotas exactas Capa A: Comp solo puede tener [1|0] (1) o [0|0] (0) => maxPipsComp = 1!
  const mem = crearMemoriaPublica({ jugadores: crearJugadoresBase() });
  registrarInicioMano(mem, { manoNumero: 1, salidorId: 'J0', requireDoubleSix: false });

  const ocultas = [
    { left: 6, right: 6 },
    { left: 5, right: 5 },
    { left: 1, right: 0 },
    { left: 0, right: 0 }
  ];
  const manoBot = [
    { left: 4, right: 4 }, // Jugar [4|4] cierra auto_deadlock 4|4 (7ma ficha de 4)
    { left: 2, right: 1 }  // Restante = 3 pips
  ];
  const excluidas = new Set([...ocultas, ...manoBot].map(claveFicha));
  const enMesa = MAZO_COMPLETO.filter((f) => !excluidas.has(claveFicha(f)));

  mem.tablero.fichasJugadas = enMesa.map((f) => ({ left: f.left, right: f.right }));
  mem.tablero.clavesJugadas = enMesa.map(claveFicha);
  mem.tablero.totalFichasEnMesa = enMesa.length;
  mem.tablero.extremos = { leftValue: 4, rightValue: 4 };
  mem.tablero.ultimoEnExtremo = { LEFT: { left: 4, right: 3 }, RIGHT: { left: 4, right: 2 } };
  mem.pintasEnMesa = { 0: 5, 1: 5, 2: 6, 3: 7, 4: 6, 5: 6, 6: 6 };
  mem.inventarioPintas = { 0: 2, 1: 2, 2: 1, 3: 0, 4: 1, 5: 1, 6: 1 };
  mem.pintasMuertas = [3];

  mem.jugadores.J0.fichasEnMano = 2;
  mem.jugadores.J1.fichasEnMano = 2; // Rival 1
  mem.jugadores.J2.fichasEnMano = 1; // Compañero
  mem.jugadores.J3.fichasEnMano = 1; // Rival 2
  mem.jugadores.J1.fallasConfirmadas = [0];
  mem.jugadores.J3.fallasConfirmadas = [6, 5];
  mem.jugadores.J2.fallasConfirmadas = [];

  const jugadaTranca = {
    tile: { left: 4, right: 4 },
    extreme: 'LEFT',
    conectaPinta: 4,
    nuevaPunta: 4,
    extremosResultantes: { leftValue: 4, rightValue: 4 }
  };

  const evalExacta = evaluarTranca100Segura(jugadaTranca, manoBot, mem, 'J0');
  assert.strictEqual(evalExacta.cierraMesa, true);
  assert.strictEqual(evalExacta.metodoCotaTranca, 'exacto_capa_a');
  assert.strictEqual(evalExacta.minPipsCompanero, 0);
  assert.strictEqual(evalExacta.maxPipsCompanero, 1);
  assert.strictEqual(evalExacta.peorCasoNosotros, 4);   // 3 + 1
  assert.strictEqual(evalExacta.peorCasoRivales, 22);   // 23 - 1
  assert.strictEqual(evalExacta.tranca100Segura, true);
  assert.strictEqual(evalExacta.tranca100Perdedora, false);

  // Caso 2: Tranca 100% perdedora cuando incluso en el mejor caso tenemos más pips que rivales
  const cotas = calcularCotasPipsCompaneroCapaA(
    ocultas,
    mem.jugadores.J2,
    mem.jugadores.J1,
    mem.jugadores.J3,
    [3, 4]
  );
  assert.strictEqual(cotas.ok, true);
  assert.strictEqual(cotas.exacto, true);
  assert.strictEqual(cotas.maxPipsCompanero, 1);

  // Si nosotros cargáramos [6|4] en mano (en vez de [2|1]) y rivales tuvieran menos, sería perdedora;
  // probemos con la misma estructura intercambiando fallas de Comp y Riv1:
  mem.jugadores.J2.fichasEnMano = 2;
  mem.jugadores.J2.fallasConfirmadas = [0];    // Ahora Comp lleva obligatoriamente [6|6] + [5|5] = 22 pts!
  mem.jugadores.J1.fichasEnMano = 1;
  mem.jugadores.J1.fallasConfirmadas = [];
  const evalPerdedora = evaluarTranca100Segura(jugadaTranca, manoBot, mem, 'J0');
  assert.strictEqual(evalPerdedora.tranca100Segura, false);
  assert.strictEqual(evalPerdedora.tranca100Perdedora, true);
  assert.strictEqual(evalPerdedora.mejorCasoNosotros, 25); // 3 + 22
  assert.strictEqual(evalPerdedora.mejorCasoRivales, 1);   // 23 - 22
});

test('Fase 5 - ContextoBot ordena creencias antes de pinche y N1 desempata trancaForzada por diferencia esperada', () => {
  // En construirContextoBot, una falla extendida deducida por Capa A debe reflejarse en pinchaRivalSiguiente
  const mem = crearMemoriaPublica({ jugadores: crearJugadoresBase() });
  registrarInicioMano(mem, { manoNumero: 1, salidorId: 'J0', requireDoubleSix: false });

  // 3 fichas ocultas: [6|6], [6|5], [5|5]. J1 (rival siguiente, cupo 1) no tiene fallas directas de 6 ni 5,
  // pero J2 falla 5 y J3 falla 6 y 5 -> espera: J3 no puede tener ninguna si falla 6 y 5.
  // Mejor: J1 falla 6, J2 falla 5, J3 sin fallas -> J1=[5|5] (falla extendida 6, y también 4),
  // J2=[6|6] (falla extendida 5), J3=[6|5].
  // Además probamos trancaForzada con 2 opciones que cierran la mesa y N1 elige la de mejor difEsperadaTranca.
  const ocultas = [
    { left: 6, right: 6 },
    { left: 6, right: 5 },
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
  mem.pintasEnMesa = { 0: 7, 1: 6, 2: 6, 3: 6, 4: 6, 5: 5, 6: 5 };
  mem.inventarioPintas = { 0: 0, 1: 1, 2: 1, 3: 1, 4: 1, 5: 2, 6: 2 };
  mem.pintasMuertas = [0];

  mem.jugadores.J0.fichasEnMano = 2;
  mem.jugadores.J1.fichasEnMano = 1;
  mem.jugadores.J2.fichasEnMano = 1;
  mem.jugadores.J3.fichasEnMano = 1;
  mem.jugadores.J1.fallasConfirmadas = [6];
  mem.jugadores.J2.fallasConfirmadas = [5];
  mem.jugadores.J3.fallasConfirmadas = [];

  const ctx = construirContextoBot(mem, 'J0', manoBot);
  // J1=[5|5] => fallasExtendidas100[J1] incluye 1, 2, 3, 4, 6 (todas excepto 5)!
  // Por tanto al jugar [4|2] por LEFT (extremos 2|3), pinchaRivalSiguiente debe ser TRUE por Capa A!
  const cand42 = ctx.candidatas.find((c) => claveFicha(c.tile) === '4-2');
  assert.ok(cand42, 'Debe existir candidata [4|2]');
  assert.strictEqual(cand42.pinchaRivalSiguiente, true);

  // Verificar que calcularBalancePuntos cuadra exacto
  const bp = calcularBalancePuntos(mem, manoBot, ctx.fichasOcultas);
  assert.strictEqual(bp.consistente, true);
  assert.strictEqual(bp.pipsOcultos, 33);

  // Simular trancaForzada con 2 opciones que cierran ambas perdiendo distinto
  const ctxForzada = {
    ...ctx,
    trancaForzada: true,
    candidatas: [
      {
        tile: { left: 4, right: 2 },
        extreme: 'LEFT',
        conectaPinta: 4,
        nuevaPunta: 2,
        extremosResultantes: { leftValue: 2, rightValue: 3 },
        pinchaRivalSiguiente: false,
        presionaRivalSiguiente: false,
        afectaCompanero: false,
        apoyaCompanero: false,
        evaluacionTranca: {
          cierraMesa: true,
          esDominoInmediato: false,
          tranca100Segura: false,
          tranca100Perdedora: true,
          difEsperadaTranca: -18,
          peorCasoNosotros: 24,
          peorCasoRivales: 6
        }
      },
      {
        tile: { left: 3, right: 1 },
        extreme: 'RIGHT',
        conectaPinta: 3,
        nuevaPunta: 1,
        extremosResultantes: { leftValue: 4, rightValue: 1 },
        pinchaRivalSiguiente: false,
        presionaRivalSiguiente: false,
        afectaCompanero: false,
        apoyaCompanero: false,
        evaluacionTranca: {
          cierraMesa: true,
          esDominoInmediato: false,
          tranca100Segura: false,
          tranca100Perdedora: false,
          difEsperadaTranca: 2,
          peorCasoNosotros: 16,
          peorCasoRivales: 14
        }
      }
    ]
  };
  const decN1 = decidirNivel1(ctxForzada);
  assert.strictEqual(claveFicha(decN1.jugada.tile), '3-1');
});

test('Nivel 4 Regresión - Respeta pinta activa del compañero/Mano en cuadres puente ([6|3] sobre 6|3) y no premia matar su doble', async () => {
  // Escenario 1: Compañero (Mano, J0) abre 6 con [6|5] por LEFT; rival (J1) pone [3|3] por RIGHT.
  // Bot (J2) tiene [6|3] + dos 3s (sin dominio abrumador de 4+ fichas): debe cuadrar a 6 por RIGHT o respetar el 6,
  // nunca premiar matar el 6 del compañero con [6|3] por LEFT.
  const mem = crearMemoriaPublica({ partidaId: 'reg_comp_cuadre' });
  registrarInicioMano(mem, {
    manoNumero: 3,
    salidorId: 'J0',
    requireDoubleSix: false,
    marcador: { A: 10, B: 21 },
    jugadores: [
      { id: 'J0', nombre: 'Wlopera', equipo: 'A', asiento: 0, fichasEnMano: 7 },
      { id: 'J1', nombre: 'Lazaro', equipo: 'B', asiento: 1, fichasEnMano: 7 },
      { id: 'J2', nombre: 'Tigre', equipo: 'A', asiento: 2, fichasEnMano: 7 },
      { id: 'J3', nombre: 'Yosvani', equipo: 'B', asiento: 3, fichasEnMano: 7 }
    ]
  });
  registrarJugada(mem, { jugadorId: 'J0', ficha: { left: 5, right: 0 }, extremo: 'CENTER' });
  registrarJugada(mem, { jugadorId: 'J1', ficha: { left: 0, right: 4 }, extremo: 'RIGHT' });
  registrarJugada(mem, { jugadorId: 'J2', ficha: { left: 4, right: 5 }, extremo: 'RIGHT' });
  registrarJugada(mem, { jugadorId: 'J3', ficha: { left: 5, right: 3 }, extremo: 'RIGHT' });
  registrarJugada(mem, { jugadorId: 'J0', ficha: { left: 6, right: 5 }, extremo: 'LEFT' });
  registrarJugada(mem, { jugadorId: 'J1', ficha: { left: 3, right: 3 }, extremo: 'RIGHT' });

  assert.strictEqual(mem.tablero.duenoEnExtremo.LEFT, 'J0');
  assert.strictEqual(mem.tablero.duenoEnExtremo.RIGHT, 'J1');

  const manoTigre = [
    { left: 6, right: 3 },
    { left: 3, right: 2 },
    { left: 3, right: 0 },
    { left: 4, right: 2 },
    { left: 2, right: 0 },
    { left: 1, right: 0 }
  ];
  const ctx = construirContextoBot(mem, 'J2', manoTigre);
  assert.strictEqual(ctx.contextoCompanero.companeroEsMano, true);
  assert.strictEqual(ctx.contextoCompanero.ultimaPintaCompanero, 6);

  const candCuadre6 = ctx.candidatas.find((c) => claveFicha(c.tile) === '6-3' && c.extreme === 'RIGHT');
  const candMata6 = ctx.candidatas.find((c) => claveFicha(c.tile) === '6-3' && c.extreme === 'LEFT');
  assert.strictEqual(candCuadre6.cuadraAPintaCompanero, true);
  assert.strictEqual(candCuadre6.cortaPintaActivaRival, true);
  assert.strictEqual(candMata6.mataPintaActivaCompanero, true);
  assert.strictEqual(candMata6.cuadraMatandoPintaCompanero, true);

  const p4 = evaluarHeuristicaCooperativaN4(ctx);
  assert.strictEqual(p4.claveJugada, '6-3@RIGHT', 'Paso 4 debe preferir cuadrar al 6 del compañero/Mano');
  const bono6 = calcularBonoBloqueoN4(candCuadre6, ctx);
  const bono3 = calcularBonoBloqueoN4(candMata6, ctx);
  assert.ok(bono6.bono > bono3.bono, 'Bono de bloqueo debe premiar cuadrar al 6 del compañero sobre matarlo');

  // Escenario 2 (Ronda 10 Paso 14): Rival abrió 5 antes, pero el compañero acaba de acostar [5|5] en LEFT.
  // Matar [5|5] con [5|2]@LEFT NUNCA debe contar como cortaPintaRival; debe cuadrar a 5 por RIGHT.
  const mem2 = crearMemoriaPublica({ partidaId: 'reg_comp_doble5' });
  registrarInicioMano(mem2, {
    manoNumero: 10,
    salidorId: 'J1',
    requireDoubleSix: false,
    marcador: { A: 0, B: 0 },
    jugadores: [
      { id: 'J0', nombre: 'Wlopera', equipo: 'A', asiento: 0, fichasEnMano: 7 },
      { id: 'J1', nombre: 'Rafael', equipo: 'B', asiento: 1, fichasEnMano: 7 },
      { id: 'J2', nombre: 'Tigre', equipo: 'A', asiento: 2, fichasEnMano: 7 },
      { id: 'J3', nombre: 'Mateo', equipo: 'B', asiento: 3, fichasEnMano: 7 }
    ]
  });
  registrarJugada(mem2, { jugadorId: 'J1', ficha: { left: 6, right: 6 }, extremo: 'CENTER' });
  registrarJugada(mem2, { jugadorId: 'J2', ficha: { left: 3, right: 6 }, extremo: 'LEFT' });
  registrarJugada(mem2, { jugadorId: 'J3', ficha: { left: 4, right: 6 }, extremo: 'RIGHT' });
  registrarJugada(mem2, { jugadorId: 'J0', ficha: { left: 2, right: 4 }, extremo: 'RIGHT' });
  registrarJugada(mem2, { jugadorId: 'J1', ficha: { left: 2, right: 3 }, extremo: 'RIGHT' });
  registrarJugada(mem2, { jugadorId: 'J2', ficha: { left: 3, right: 4 }, extremo: 'LEFT' });
  registrarJugada(mem2, { jugadorId: 'J3', ficha: { left: 4, right: 4 }, extremo: 'LEFT' });
  registrarJugada(mem2, { jugadorId: 'J0', ficha: { left: 3, right: 5 }, extremo: 'RIGHT' });
  registrarJugada(mem2, { jugadorId: 'J1', ficha: { left: 5, right: 6 }, extremo: 'RIGHT' });
  registrarJugada(mem2, { jugadorId: 'J2', ficha: { left: 2, right: 6 }, extremo: 'RIGHT' });
  registrarJugada(mem2, { jugadorId: 'J3', ficha: { left: 4, right: 5 }, extremo: 'LEFT' });
  registrarJugada(mem2, { jugadorId: 'J0', ficha: { left: 5, right: 5 }, extremo: 'LEFT' });
  registrarPaso(mem2, { jugadorId: 'J1' });

  const manoTigre2 = [
    { left: 0, right: 0 },
    { left: 5, right: 2 },
    { left: 1, right: 1 },
    { left: 5, right: 1 }
  ];
  const ctx2 = construirContextoBot(mem2, 'J2', manoTigre2);
  const cand52Left = ctx2.candidatas.find((c) => claveFicha(c.tile) === '5-2' && c.extreme === 'LEFT');
  const bonoMata5 = calcularBonoBloqueoN4(cand52Left, ctx2);
  assert.strictEqual(bonoMata5.cortaPintaRival, false, 'Matar el [5|5] del compañero no debe premiarse como cortaPintaRival');

  const p4R10 = evaluarHeuristicaCooperativaN4(ctx2);
  assert.strictEqual(p4R10.claveJugada, '5-2@RIGHT', 'Paso 4 debe cuadrar a 5 por RIGHT en lugar de matar [5|5]');

  const p1R10 = evaluarEstadisticaBasicaN4(ctx2);
  assert.strictEqual(p1R10.claveJugada, '5-2@RIGHT', 'Paso 1 debe acompañar el cuadre a 5 por RIGHT');

  // Escenario 3: Payload de Gemini expone las banderas activas del compañero
  const payloadGem = construirPayloadEjecutivo(ctx, ctx.candidatas.map((c, idx) => ({
    id: `OP_${idx + 1}`,
    tile: c.tile,
    extreme: c.extreme,
    nuevaPunta: c.nuevaPunta,
    pinchaRivalSiguiente: c.pinchaRivalSiguiente,
    cierraMesa: false,
    tranca100Segura: false
  })), { modo: 'BOT_NIVEL_4' });
  assert.strictEqual(payloadGem.actores.companero.esMano, true);
  assert.strictEqual(payloadGem.actores.companero.ultimaPintaAbierta, 6);
  const opGem6 = payloadGem.opcionesLegales.find((o) => o.ficha === '6-3' && o.lado === 'der');
  const opGem3 = payloadGem.opcionesLegales.find((o) => o.ficha === '6-3' && o.lado === 'izq');
  assert.strictEqual(opGem6.cuadraAPintaCompanero, true);
  assert.strictEqual(opGem3.mataPintaActivaCompanero, true);
  assert.strictEqual(opGem3.cuadraMatandoPintaCompanero, true);
});

// =========================================================
// NIVEL 5 — FASE 1: Protocolo `+`, Memoria Pública y Creencias
// =========================================================

function crearJugadoresNivel5Base() {
  return [
    { id: 'J0', nombre: 'Humano', equipo: 'A', asiento: 0, esBot: false, nivelBot: null },
    { id: 'J1', nombre: 'Bot_N5_Este', equipo: 'B', asiento: 1, esBot: true, nivelBot: 5 },
    { id: 'J2', nombre: 'Bot_N5_Comp', equipo: 'A', asiento: 2, esBot: true, nivelBot: 5 },
    { id: 'J3', nombre: 'Bot_N5_Oeste', equipo: 'B', asiento: 3, esBot: true, nivelBot: 5 }
  ];
}

test('Nivel 5 Fase 1 - Config: parámetros N5+ y factores Capa B sin alterar N1-N4', () => {
  const ruta = path.join(__dirname, '..', 'bot-engine', 'config', 'bots_avanzados_config.json');
  const cfg = JSON.parse(fs.readFileSync(ruta, 'utf8'));

  assert.strictEqual(cfg.niveles['5'].usaMonteCarlo, true);
  assert.strictEqual(cfg.niveles['5'].usaGemini, true);
  assert.strictEqual(cfg.niveles['5'].usaSenalRapida, true);
  assert.strictEqual(cfg.niveles['5'].playoutsPorOpcion, 150);
  assert.strictEqual(cfg.niveles['5'].timeoutMs, 1500);

  assert.strictEqual(cfg.nivel5.nivelMinimoSenalRapida, 5);
  assert.strictEqual(cfg.nivel5.umbralSalidaLibreFuerte, 3);
  assert.deepStrictEqual(cfg.nivel5.ritmoRapidoMs, { min: 2000, max: 3500 });
  assert.deepStrictEqual(cfg.nivel5.ritmoNormalMs, { min: 5500, max: 7500 });
  assert.strictEqual(cfg.nivel5.duracionDestelloNombreMs, 3000);

  assert.ok(cfg.solverFinales.habilitadoEnNiveles.includes(5));
  assert.ok(cfg.creencias.factores.senalRapidaSalidaLibreFuerte > 1);
  assert.ok(cfg.creencias.factores.sinSenalRapidaRetencion > 1);
  assert.deepStrictEqual(cfg.ritmoTurnoMs, { min: 4000, max: 5500 });
});

test('Nivel 5 Fase 1 - Protocolo `+`: 3 reglas exactas (dobles=1), default OFF y compuerta estricta N4–N7', () => {
  assert.strictEqual(NIVEL_MINIMO_SENAL_RAPIDA, 4);
  assert.strictEqual(UMBRAL_SALIDA_LIBRE_FUERTE, 3);

  // Por defecto (usarSenalRapida = false), ningún nivel emite ni interpreta `+`
  assert.strictEqual(esBotElegibleSenalRapida(5, false), false);
  assert.strictEqual(esBotElegibleSenalRapida(6, false), false);
  assert.strictEqual(esBotElegibleSenalRapida(7, false), false);
  assert.strictEqual(esBotElegibleSenalRapida(4, false), false);

  // Con usarSenalRapida = true: habilitado exclusivamente en N4–N7 (nunca N1–N3 ni humanos lectores)
  assert.strictEqual(esBotElegibleSenalRapida(4, false, true), true);
  assert.strictEqual(esBotElegibleSenalRapida(5, false, true), true);
  assert.strictEqual(esBotElegibleSenalRapida(6, false, true), true);
  assert.strictEqual(esBotElegibleSenalRapida(7, false, true), true);
  assert.strictEqual(esBotElegibleSenalRapida(3, false, true), false);
  assert.strictEqual(esBotElegibleSenalRapida(1, false, true), false);
  assert.strictEqual(esBotElegibleSenalRapida(5, true, true), false);
  assert.strictEqual(esBotElegibleSenalRapida(null, false, true), false);
  assert.strictEqual(esBotElegibleSenalRapida(undefined, false, true), false);
  assert.strictEqual(esBotElegibleSenalRapida('', false, true), false);
  assert.strictEqual(esBotElegibleSenalRapida(true, false, true), false);

  // Dobles cuentan como 1 sola ficha
  assert.strictEqual(contarFichasDePinta([{ left: 5, right: 5 }, { left: 5, right: 1 }], 5), 2);
  assert.strictEqual(contarFichasDePinta([{ left: 5, right: 5 }, { left: 5, right: 3 }, { left: 5, right: 1 }], 5), 3);

  // Regla 1: Salida libre con doble
  const r1DobleSi = evaluarSenalRapida({
    nivelBot: 5,
    usarSenalRapida: true,
    manoAntes: [{ left: 5, right: 5 }, { left: 5, right: 3 }, { left: 5, right: 1 }],
    ficha: { left: 5, right: 5 },
    esSalida: true,
    esSalidaObligada: false
  });
  assert.strictEqual(r1DobleSi.senalRapida, true);
  assert.strictEqual(r1DobleSi.tipoSenal, TIPOS_SENAL_RAPIDA.SALIDA_LIBRE_FUERTE);

  // Con usarSenalRapida=false (defecto), la misma jugada NO emite `+`
  const r1DobleOff = evaluarSenalRapida({
    nivelBot: 5,
    manoAntes: [{ left: 5, right: 5 }, { left: 5, right: 3 }, { left: 5, right: 1 }],
    ficha: { left: 5, right: 5 },
    esSalida: true,
    esSalidaObligada: false
  });
  assert.strictEqual(r1DobleOff.senalRapida, false);

  const r1DobleNo = evaluarSenalRapida({
    nivelBot: 5,
    usarSenalRapida: true,
    manoAntes: [{ left: 5, right: 5 }, { left: 5, right: 1 }, { left: 2, right: 0 }],
    ficha: { left: 5, right: 5 },
    esSalida: true,
    esSalidaObligada: false
  });
  assert.strictEqual(r1DobleNo.senalRapida, false);

  // Regla 1: Salida libre con mixta
  const r1MixtaSi = evaluarSenalRapida({
    nivelBot: 5,
    usarSenalRapida: true,
    manoAntes: [{ left: 6, right: 4 }, { left: 4, right: 2 }, { left: 4, right: 1 }],
    ficha: { left: 6, right: 4 },
    esSalida: true,
    esSalidaObligada: false
  });
  assert.strictEqual(r1MixtaSi.senalRapida, true);
  assert.strictEqual(r1MixtaSi.pintaReferencia, 4);

  const r1MixtaNo = evaluarSenalRapida({
    nivelBot: 5,
    usarSenalRapida: true,
    manoAntes: [{ left: 6, right: 4 }, { left: 6, right: 1 }, { left: 4, right: 2 }],
    ficha: { left: 6, right: 4 },
    esSalida: true,
    esSalidaObligada: false
  });
  assert.strictEqual(r1MixtaNo.senalRapida, false);

  // Regla 2: Salida obligada [6|6] — NO aplica >=3; SÍ aplica si es el único 6
  const r2VariosSeises = evaluarSenalRapida({
    nivelBot: 5,
    usarSenalRapida: true,
    manoAntes: [
      { left: 6, right: 6 },
      { left: 6, right: 5 },
      { left: 6, right: 4 },
      { left: 6, right: 3 }
    ],
    ficha: { left: 6, right: 6 },
    esSalida: true,
    esSalidaObligada: true
  });
  assert.strictEqual(r2VariosSeises.senalRapida, false);

  const r2UnicoSeis = evaluarSenalRapida({
    nivelBot: 5,
    usarSenalRapida: true,
    manoAntes: [{ left: 6, right: 6 }, { left: 5, right: 4 }, { left: 3, right: 2 }],
    ficha: { left: 6, right: 6 },
    esSalida: true,
    esSalidaObligada: true
  });
  assert.strictEqual(r2UnicoSeis.senalRapida, true);
  assert.strictEqual(r2UnicoSeis.tipoSenal, TIPOS_SENAL_RAPIDA.SALIDA_OBLIGADA_UNICA);
  assert.strictEqual(r2UnicoSeis.pintaReferencia, 6);

  // Regla 3: Turno normal — solo evalúa la pinta golpeada P
  const r3FallaP = evaluarSenalRapida({
    nivelBot: 5,
    usarSenalRapida: true,
    manoAntes: [{ left: 4, right: 1 }, { left: 1, right: 0 }, { left: 1, right: 2 }],
    ficha: { left: 4, right: 1 },
    extremo: 'LEFT',
    esSalida: false,
    pintaGolpeada: 4
  });
  assert.strictEqual(r3FallaP.senalRapida, true);
  assert.strictEqual(r3FallaP.tipoSenal, TIPOS_SENAL_RAPIDA.FALLA_PINTA_GOLPEADA);
  assert.strictEqual(r3FallaP.pintaReferencia, 4);

  const r3ConservaDobleP = evaluarSenalRapida({
    nivelBot: 5,
    usarSenalRapida: true,
    manoAntes: [{ left: 4, right: 1 }, { left: 4, right: 4 }],
    ficha: { left: 4, right: 1 },
    extremo: 'LEFT',
    esSalida: false,
    pintaGolpeada: 4
  });
  assert.strictEqual(r3ConservaDobleP.senalRapida, false);

  const r3JuegaDobleUnicoP = evaluarSenalRapida({
    nivelBot: 5,
    usarSenalRapida: true,
    manoAntes: [{ left: 4, right: 4 }, { left: 2, right: 1 }],
    ficha: { left: 4, right: 4 },
    extremo: 'LEFT',
    esSalida: false,
    pintaGolpeada: 4
  });
  assert.strictEqual(r3JuegaDobleUnicoP.senalRapida, true);
  assert.strictEqual(r3JuegaDobleUnicoP.pintaReferencia, 4);

  // Humanos y bots en mesas N4–N7 con usarSenalRapida=true sí emiten `+`; N1–N3 jamás emiten `+`
  const rHumano = evaluarSenalRapida({
    nivelBot: 5,
    usarSenalRapida: true,
    esHumano: true,
    manoAntes: [{ left: 4, right: 1 }],
    ficha: { left: 4, right: 1 },
    esSalida: false,
    pintaGolpeada: 4
  });
  assert.strictEqual(rHumano.senalRapida, true);

  const rHumanoN4 = evaluarSenalRapida({
    nivelBot: 4,
    usarSenalRapida: true,
    esHumano: true,
    manoAntes: [{ left: 4, right: 1 }],
    ficha: { left: 4, right: 1 },
    esSalida: false,
    pintaGolpeada: 4
  });
  assert.strictEqual(rHumanoN4.senalRapida, true);

  const rN3 = evaluarSenalRapida({
    nivelBot: 3,
    usarSenalRapida: true,
    esHumano: false,
    manoAntes: [{ left: 4, right: 1 }],
    ficha: { left: 4, right: 1 },
    esSalida: false,
    pintaGolpeada: 4
  });
  assert.strictEqual(rN3.senalRapida, false);
});

test('Nivel 5 Fase 1 - MemoriaPublica: separa fallasSenalRapida, permite humano en N4–N7 con flag y limpia por mano', () => {
  const mem = crearMemoriaPublica({
    partidaId: 'n5_mem_test',
    nivelBotsMesa: 5,
    usarSenalRapida: true,
    jugadores: crearJugadoresNivel5Base()
  });

  // Ronda 1 obligada [6|6] con `+` en J1 (N5) -> añade 6 a fallasSenalRapida sin mutar fallasConfirmadas
  registrarInicioMano(mem, { manoNumero: 1, salidorId: 'J1', requireDoubleSix: true });
  registrarJugada(mem, {
    jugadorId: 'J1',
    ficha: { left: 6, right: 6 },
    extremo: 'CENTER',
    senalRapida: true
  });
  assert.deepStrictEqual(mem.jugadores.J1.fallasSenalRapida, [6]);
  assert.deepStrictEqual(mem.jugadores.J1.fallasConfirmadas, []);
  assert.strictEqual(mem.tablero.historialCompleto[0].senalRapida, true);
  assert.strictEqual(mem.tablero.historialCompleto[0].emisorElegibleSenalRapida, true);

  // J0 (humano) en mesa N5 emite senalRapida=true -> se registra para ayudar al bot compañero y mesa
  registrarJugada(mem, {
    jugadorId: 'J0',
    ficha: { left: 6, right: 4 },
    extremo: 'LEFT',
    senalRapida: true
  });
  assert.deepStrictEqual(mem.jugadores.J0.fallasSenalRapida, [6]);
  assert.strictEqual(mem.tablero.historialCompleto[1].senalRapida, true);
  assert.strictEqual(mem.tablero.historialCompleto[1].emisorElegibleSenalRapida, true);

  // J2 (N5) golpea 4 con `+` -> falla 4 en fallasSenalRapida, fallasConfirmadas intacta
  registrarJugada(mem, {
    jugadorId: 'J2',
    ficha: { left: 4, right: 1 },
    extremo: 'LEFT',
    senalRapida: true
  });
  assert.deepStrictEqual(mem.jugadores.J2.fallasSenalRapida, [4]);
  assert.deepStrictEqual(mem.jugadores.J2.fallasConfirmadas, []);
  assert.strictEqual(mem.tablero.historialCompleto[2].pintaConectada, 4);

  // Emisor N3 con usarSenalRapida=true bloqueado (N1-N3 nunca emiten) y N5 con usarSenalRapida=false (defecto) bloqueado
  const memN3 = crearMemoriaPublica({
    nivelBotsMesa: 3,
    usarSenalRapida: true,
    jugadores: [
      { id: 'J0', nombre: 'Humano', equipo: 'A', asiento: 0, esBot: false, nivelBot: null },
      { id: 'J1', nombre: 'Bot_N3_1', equipo: 'B', asiento: 1, esBot: true, nivelBot: 3 },
      { id: 'J2', nombre: 'Bot_N3_2', equipo: 'A', asiento: 2, esBot: true, nivelBot: 3 },
      { id: 'J3', nombre: 'Bot_N3_3', equipo: 'B', asiento: 3, esBot: true, nivelBot: 3 }
    ]
  });
  registrarInicioMano(memN3, { manoNumero: 1, salidorId: 'J1', requireDoubleSix: true });
  registrarJugada(memN3, { jugadorId: 'J1', ficha: { left: 6, right: 6 }, extremo: 'CENTER', senalRapida: true });
  assert.deepStrictEqual(memN3.jugadores.J1.fallasSenalRapida, []);
  assert.strictEqual(memN3.tablero.historialCompleto[0].senalRapida, false);

  // Nueva mano libre con `+` en J1 (N5): limpia fallasSenalRapida y NO registra falla en salida libre
  registrarInicioMano(mem, { manoNumero: 2, salidorId: 'J1', requireDoubleSix: false });
  assert.deepStrictEqual(mem.jugadores.J1.fallasSenalRapida, []);
  assert.deepStrictEqual(mem.jugadores.J2.fallasSenalRapida, []);
  registrarJugada(mem, { jugadorId: 'J1', ficha: { left: 5, right: 5 }, extremo: 'CENTER', senalRapida: true });
  assert.deepStrictEqual(mem.jugadores.J1.fallasSenalRapida, []);
  assert.strictEqual(mem.tablero.historialCompleto[0].senalRapida, true);
});

test('Nivel 5 Fase 1 - ModeloCreencias: Capa A/B de `+` y compuerta estricta de lector N4–N7', () => {
  // Escenario 1: Salida obligada [6|6] con `+` por J1 (N5), J2 (N5) golpea 6 SIN `+`, J3 (N5) golpea 4 CON `+`
  const mem = crearMemoriaPublica({
    nivelBotsMesa: 5,
    usarSenalRapida: true,
    jugadores: crearJugadoresNivel5Base()
  });
  registrarInicioMano(mem, { manoNumero: 1, salidorId: 'J1', requireDoubleSix: true });
  registrarJugada(mem, { jugadorId: 'J1', ficha: { left: 6, right: 6 }, extremo: 'CENTER', senalRapida: true });
  registrarJugada(mem, { jugadorId: 'J2', ficha: { left: 6, right: 4 }, extremo: 'LEFT', senalRapida: false });
  registrarJugada(mem, { jugadorId: 'J3', ficha: { left: 4, right: 2 }, extremo: 'LEFT', senalRapida: true });
  // Humano J0 golpea 6 SIN `+` -> genera evidencia de retención cuando usarSenalRapida=true
  registrarJugada(mem, { jugadorId: 'J0', ficha: { left: 6, right: 1 }, extremo: 'RIGHT', senalRapida: false });

  const manoLector = [
    { left: 5, right: 5 }, { left: 5, right: 3 }, { left: 3, right: 3 },
    { left: 2, right: 2 }, { left: 1, right: 1 }, { left: 0, right: 0 }
  ];

  // Lector N5 (J2 evaluado desde perspectiva externa J1/J3 con botId J2): usamos J2 y también comprobamos J1/J3
  const creenciasN5 = construirModeloCreencias(mem, 'J2', manoLector, { nivelBot: 5, usarSenalRapida: true });
  assert.strictEqual(creenciasN5.interpretarSenalRapida, true);
  assert.strictEqual(creenciasN5.fallasExtendidas100.J1.includes(6), true, 'Capa A: [6|6] único con + falla 6');
  assert.strictEqual(creenciasN5.fallasExtendidas100.J3.includes(4), true, 'Capa A: golpe en 4 con + falla 4');
  assert.strictEqual(creenciasN5.dominiosPorClave['6-5'].includes('J1'), false);
  assert.strictEqual(creenciasN5.dominiosPorClave['4-3'].includes('J3'), false);
  assert.deepStrictEqual(mem.jugadores.J1.fallasConfirmadas, []);
  assert.deepStrictEqual(mem.jugadores.J3.fallasConfirmadas, []);

  // Humano J0 en mesa N5 con usarSenalRapida=true sin `+` registra evidencia Capa B de retención en 6
  assert.strictEqual(creenciasN5.resumenProbabilistico.porJugador.J0.senalesRapidas.pintasRetenidas.length, 1);

  // Lector N3 y lector humano (o cualquier nivel con usarSenalRapida=false) ignoran `+`
  const creenciasN3 = construirModeloCreencias(mem, 'J2', manoLector, { nivelBot: 3, usarSenalRapida: true });
  assert.strictEqual(creenciasN3.interpretarSenalRapida, false);
  assert.strictEqual(creenciasN3.fallasExtendidas100.J1.includes(6), false);
  assert.strictEqual(creenciasN3.fallasExtendidas100.J3.includes(4), false);
  assert.strictEqual(creenciasN3.resumenProbabilistico.senalesRapidasActivas, false);
  assert.strictEqual(creenciasN3.resumenProbabilistico.porJugador.J1.senalesRapidas, null);

  const creenciasN5Off = construirModeloCreencias(mem, 'J2', manoLector, { nivelBot: 5, usarSenalRapida: false });
  assert.strictEqual(creenciasN5Off.interpretarSenalRapida, false);
  assert.strictEqual(creenciasN5Off.fallasExtendidas100.J1.includes(6), false);

  const creenciasHumano = construirModeloCreencias(mem, 'J0', manoLector, { esHumano: true, usarSenalRapida: true });
  assert.strictEqual(creenciasHumano.interpretarSenalRapida, false);
  assert.strictEqual(creenciasHumano.fallasExtendidas100.J1.includes(6), false);

  // Escenario 2: Capa B — salida libre [5|5] con `+` sube peso de 5; golpe en 5 sin `+` por N5 sube retención
  const memLibre = crearMemoriaPublica({
    nivelBotsMesa: 5,
    usarSenalRapida: true,
    jugadores: crearJugadoresNivel5Base()
  });
  registrarInicioMano(memLibre, { manoNumero: 2, salidorId: 'J1', requireDoubleSix: false });
  registrarJugada(memLibre, { jugadorId: 'J1', ficha: { left: 5, right: 5 }, extremo: 'CENTER', senalRapida: true });
  registrarJugada(memLibre, { jugadorId: 'J2', ficha: { left: 5, right: 3 }, extremo: 'LEFT', senalRapida: false });
  const manoN5 = [
    { left: 6, right: 6 }, { left: 4, right: 4 }, { left: 2, right: 2 },
    { left: 1, right: 1 }, { left: 0, right: 0 }, { left: 6, right: 4 }, { left: 4, right: 1 }
  ];
  const crLibreN5 = construirModeloCreencias(memLibre, 'J3', manoN5, { nivelBot: 5, usarSenalRapida: true });
  assert.ok(crLibreN5.pesosPorJugador.J1['5-4'] > 1.5, 'Salida libre [5|5] con + sube peso de 5 en J1');
  assert.ok(crLibreN5.pesosPorJugador.J2['5-4'] > 1.3, 'Golpe en 5 sin + por N5 sube peso de retención en J2');
  assert.ok(crLibreN5.resumenProbabilistico.porJugador.J1.senalesRapidas.salidasFuertes.includes(5));
  assert.ok(crLibreN5.resumenProbabilistico.porJugador.J2.senalesRapidas.pintasRetenidas.includes(5));

  // Un golpe SIN `+` en mesa sin usarSenalRapida (defecto OFF) no genera retención
  const memOff = crearMemoriaPublica({
    nivelBotsMesa: 4,
    usarSenalRapida: false,
    jugadores: [
      { id: 'J0', nombre: 'Humano', equipo: 'A', asiento: 0, esBot: false, nivelBot: null },
      { id: 'J1', nombre: 'Bot_N4_1', equipo: 'B', asiento: 1, esBot: true, nivelBot: 4 },
      { id: 'J2', nombre: 'Bot_N4_2', equipo: 'A', asiento: 2, esBot: true, nivelBot: 4 },
      { id: 'J3', nombre: 'Bot_N4_3', equipo: 'B', asiento: 3, esBot: true, nivelBot: 4 }
    ]
  });
  registrarInicioMano(memOff, { manoNumero: 2, salidorId: 'J1', requireDoubleSix: false });
  registrarJugada(memOff, { jugadorId: 'J1', ficha: { left: 5, right: 5 }, extremo: 'CENTER', senalRapida: false });
  registrarJugada(memOff, { jugadorId: 'J2', ficha: { left: 5, right: 3 }, extremo: 'LEFT', senalRapida: false });
  const crSinRetencionOff = construirModeloCreencias(memOff, 'J3', manoN5, { nivelBot: 5, usarSenalRapida: true });
  assert.strictEqual(crSinRetencionOff.resumenProbabilistico.porJugador.J2.senalesRapidas.pintasRetenidas.length, 0);
});

test('Nivel 5 Fase 1 - Determinizador y ContextoBot aprovechan Capa A de `+` (y N3 / OFF la ignoran)', () => {
  // 3 fichas ocultas: [6|6], [6|2], [5|5]. J1 (rival siguiente) falla 6 vía `+`; J2 falla 5 vía pase oficial.
  // Con N5 + usarSenalRapida=true: J1 no puede tener 6 -> J1 queda forzado a [5|5] (pinche exacto con [4|2]).
  // Con usarSenalRapida=false (defecto) o N3: J1 podría tener [6|2] => NO hay pinche 100% seguro.
  const mem = crearMemoriaPublica({
    nivelBotsMesa: 5,
    usarSenalRapida: true,
    jugadores: crearJugadoresNivel5Base().map((j) => ({ ...j, esBot: true, nivelBot: 5 }))
  });
  registrarInicioMano(mem, { manoNumero: 3, salidorId: 'J0', requireDoubleSix: false });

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
  mem.jugadores.J1.fallasConfirmadas = [];
  mem.jugadores.J1.fallasSenalRapida = [6];
  mem.jugadores.J2.fallasConfirmadas = [5];
  mem.jugadores.J3.fallasConfirmadas = [];

  // Determinizador con interpretarSenalRapida=true jamás entrega ficha con 6 a J1
  let seed = 31415;
  const rng = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let i = 0; i < 20; i++) {
    const det = generarDeterminizacion(
      ocultas,
      [mem.jugadores.J1, mem.jugadores.J2, mem.jugadores.J3],
      { rng, interpretarSenalRapida: true }
    );
    assert.strictEqual(det.ok, true);
    assert.strictEqual(claveFicha(det.manos.J1[0]), '5-5');
    assert.notStrictEqual(det.manos.J2[0].left, 5);
    assert.notStrictEqual(det.manos.J2[0].right, 5);
    assert.ok(['6-6', '6-2'].includes(claveFicha(det.manos.J3[0])));
  }

  // ContextoBot N5 con usarSenalRapida=true detecta pinche exacto sobre J1 usando la falla Capa A de `+`
  const ctxN5 = construirContextoBot(mem, 'J0', manoBot, { nivelBot: 5, usarSenalRapida: true });
  const cand42N5 = ctxN5.candidatas.find((c) => claveFicha(c.tile) === '4-2');
  assert.strictEqual(cand42N5.pinchaRivalSiguiente, true);

  // ContextoBot con usarSenalRapida=false NO usa la falla Capa A de `+`
  const ctxN5Off = construirContextoBot(mem, 'J0', manoBot, { nivelBot: 5, usarSenalRapida: false });
  const cand42Off = ctxN5Off.candidatas.find((c) => claveFicha(c.tile) === '4-2');
  assert.strictEqual(cand42Off.pinchaRivalSiguiente, false);

  // Tranca 100% segura apoyada en falla `+` (4 ocultas: Comp=1, Riv1=2 con fallaSenalRapida=[0], Riv2=1 con falla=[6,5])
  const memTranca = crearMemoriaPublica({
    nivelBotsMesa: 5,
    usarSenalRapida: true,
    jugadores: crearJugadoresNivel5Base().map((j) => ({ ...j, esBot: true, nivelBot: 5 }))
  });
  registrarInicioMano(memTranca, { manoNumero: 4, salidorId: 'J0', requireDoubleSix: false });
  const ocultasT = [
    { left: 6, right: 6 },
    { left: 5, right: 5 },
    { left: 1, right: 0 },
    { left: 0, right: 0 }
  ];
  const manoT = [
    { left: 4, right: 4 },
    { left: 2, right: 1 }
  ];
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
  memTranca.jugadores.J1.fallasConfirmadas = [];
  memTranca.jugadores.J1.fallasSenalRapida = [0];
  memTranca.jugadores.J3.fallasConfirmadas = [6, 5];

  const ctxTrancaN5 = construirContextoBot(memTranca, 'J0', manoT, { nivelBot: 5, usarSenalRapida: true });
  const candCierreN5 = ctxTrancaN5.candidatas.find((c) => claveFicha(c.tile) === '4-4');
  assert.ok(candCierreN5, 'N5 con pensada activa debe conservar la tranca 100% segura derivada de `+`');
  assert.strictEqual(candCierreN5.evaluacionTranca.tranca100Segura, true);

  const ctxTrancaOff = construirContextoBot(memTranca, 'J0', manoT, { nivelBot: 5, usarSenalRapida: false });
  const candCierreOff = ctxTrancaOff.candidatas.find((c) => claveFicha(c.tile) === '4-4');
  assert.ok(candCierreOff);
  assert.strictEqual(
    candCierreOff.evaluacionTranca.tranca100Segura,
    false,
    'Con usarSenalRapida=false no interpreta `+`, por lo que no alcanza certeza 100% en la tranca'
  );
  assert.strictEqual(ctxTrancaOff.trancaForzada, true);
});

// =========================================================================
// Pruebas Fase 2 (plan/bots_niveles_6_y_7.md) — Inteligencia limpia N6
// =========================================================================

test('N6 Fase 2 - Sudoku Capa A a punto fijo: pintas cerradas, cascada de cupos, [A|B] y >9 ocultas', () => {
  // Escenario con 10 fichas ocultas (> 9) donde pintas cerradas + cascada de cupos resuelven al 100% (1 mundo)
  const fichasOcultas = [
    { left: 6, right: 6 },
    { left: 6, right: 5 },
    { left: 6, right: 4 },
    { left: 5, right: 5 },
    { left: 5, right: 4 },
    { left: 4, right: 4 },
    { left: 3, right: 2 },
    { left: 3, right: 1 },
    { left: 2, right: 1 },
    { left: 1, right: 0 }
  ];
  const otros = [
    // J1 falla en 3, 2, 1, 0 -> solo puede tener fichas en {4,5,6} (exactamente 6 ocultas)
    { id: 'J1', fichasEnMano: 4, fallasConfirmadas: [3, 2, 1, 0] },
    // J2 falla en 6, 3, 2, 1, 0 -> solo puede tener fichas sin 6 ni {0..3} => {5-5, 5-4, 4-4}
    { id: 'J2', fichasEnMano: 2, fallasConfirmadas: [6, 3, 2, 1, 0] },
    // J3 falla en 6, 5, 4 -> todas las de {3,2,1,0} (exactamente 4 fichas) van a J3
    { id: 'J3', fichasEnMano: 4, fallasConfirmadas: [6, 5, 4] }
  ];

  // Primera verificación: 2 jugadores fallos en 6 (J2 y J3) -> pinta 6 exclusiva de J1
  // y 2 jugadores fallos en 3,2,1,0 (J1 y J2) -> pintas 3,2,1,0 exclusivas de J3 (cierra cupo J3=4)
  const res = deducirCapaExacta(fichasOcultas, otros, {
    modoSudoku: true,
    maxIteracionesSudoku: 24
  });

  assert.strictEqual(res.consistente, true);
  assert.strictEqual(res.resumenSudoku.activo, true);
  assert.strictEqual(res.resumenSudoku.puntoFijoAlcanzado, true);
  assert.strictEqual(res.pintasExclusivas100[6], 'J1');
  assert.strictEqual(res.pintasExclusivas100[3], 'J3');
  assert.strictEqual(res.pintasExclusivas100[2], 'J3');
  assert.strictEqual(res.pintasExclusivas100[1], 'J3');
  assert.strictEqual(res.pintasExclusivas100[0], 'J3');

  // Cascada exacta de localización [A|B]: 6-6, 6-5, 6-4 van a J1; 3-2, 3-1, 2-1, 1-0 van a J3
  assert.deepStrictEqual(res.dominiosPorClave['6-6'], ['J1']);
  assert.deepStrictEqual(res.dominiosPorClave['6-5'], ['J1']);
  assert.deepStrictEqual(res.dominiosPorClave['6-4'], ['J1']);
  assert.deepStrictEqual(res.dominiosPorClave['3-2'], ['J3']);
  assert.deepStrictEqual(res.dominiosPorClave['1-0'], ['J3']);
  assert.ok(
    res.resumenSudoku.fichasLocalizadasCruzadas.some((x) => x.clave === '6-6' && x.metodo === 'pinta_cerrada')
  );

  // Segundo escenario con 10 fichas ocultas que colapsan a exactamente 1 mundo único
  const otrosUnicoMundo = [
    // J1 falla en 3,2,1,0,5 -> solo {6-6, 6-4, 4-4} (3 fichas exactas para cupo 3!)
    { id: 'J1', fichasEnMano: 3, fallasConfirmadas: [5, 3, 2, 1, 0] },
    // J2 falla en 3,2,1,0 -> tras asignar {6-6,6-4,4-4} a J1 (cupo lleno 3),
    // quedan exactamente 3 fichas {6-5, 5-5, 5-4} para J2 por descarte cruzado!
    { id: 'J2', fichasEnMano: 3, fallasConfirmadas: [3, 2, 1, 0] },
    // J3 falla en 6,5,4 -> exactamente 4 fichas {3-2,3-1,2-1,1-0}
    { id: 'J3', fichasEnMano: 4, fallasConfirmadas: [6, 5, 4] }
  ];
  const ocultas10 = [
    { left: 6, right: 6 },
    { left: 6, right: 4 },
    { left: 4, right: 4 },
    { left: 6, right: 5 },
    { left: 5, right: 5 },
    { left: 5, right: 4 },
    { left: 3, right: 2 },
    { left: 3, right: 1 },
    { left: 2, right: 1 },
    { left: 1, right: 0 }
  ];
  const res1Mundo = deducirCapaExacta(ocultas10, otrosUnicoMundo, {
    modoSudoku: true,
    maxIteracionesSudoku: 24
  });
  assert.strictEqual(res1Mundo.consistente, true);
  assert.strictEqual(res1Mundo.totalDetectadas100, 10);
  assert.strictEqual(res1Mundo.mundosValidosCapaA, 1);
  assert.strictEqual(res1Mundo.interseccionExactaAplicada, true);
  assert.deepStrictEqual(res1Mundo.dominiosPorClave['6-5'], ['J2']);
  assert.deepStrictEqual(res1Mundo.dominiosPorClave['5-4'], ['J2']);
  assert.deepStrictEqual(res1Mundo.dominiosPorClave['4-4'], ['J1']);
  assert.ok(
    res1Mundo.resumenSudoku.fichasLocalizadasCruzadas.some(
      (x) => x.clave === '5-4' && (x.metodo === 'descarte_cruzado' || x.metodo === 'pinta_cerrada')
    )
  );
});

test('N6 Fase 2 - Compuerta estricta de +: N4–N7 con usarSenalRapida=true; nunca N1–N3 ni OFF', () => {
  const crearMemCaso = (nivelEmisor, esBotEmisor, usarSenalRapida = true) => {
    const mem = crearMemoriaPublica({
      partidaId: `gate_${nivelEmisor}_${esBotEmisor}_${usarSenalRapida}`,
      nivelBotsMesa: 6,
      usarSenalRapida,
      jugadores: [
        { id: 'J0', nombre: 'LectorN6', equipo: 'A', asiento: 0, esBot: true, nivelBot: 6 },
        { id: 'J1', nombre: 'Emisor', equipo: 'B', asiento: 1, esBot: esBotEmisor, nivelBot: nivelEmisor },
        { id: 'J2', nombre: 'CompN6', equipo: 'A', asiento: 2, esBot: true, nivelBot: 6 },
        { id: 'J3', nombre: 'RivalN6', equipo: 'B', asiento: 3, esBot: true, nivelBot: 6 }
      ]
    });
    registrarInicioMano(mem, { manoNumero: 1, salidorId: 'J0', requireDoubleSix: true });
    registrarJugada(mem, {
      jugadorId: 'J0',
      ficha: { left: 6, right: 6 },
      extremo: 'CENTER',
      esHumano: false,
      nivelBot: 6,
      senalRapida: false
    });
    // Intentar forzar una marca senalRapida=true y emisorElegibleSenalRapida=true manualmente
    mem.jugadores.J1.fallasSenalRapida = [6];
    registrarJugada(mem, {
      jugadorId: 'J1',
      ficha: { left: 6, right: 4 },
      extremo: 'LEFT',
      esHumano: !esBotEmisor,
      nivelBot: nivelEmisor,
      senalRapida: true
    });
    const ultimoEv = mem.tablero.historialCompleto[mem.tablero.historialCompleto.length - 1];
    ultimoEv.senalRapida = true;
    ultimoEv.emisorElegibleSenalRapida = true;
    return mem;
  };

  const manoBot = [
    { left: 5, right: 5 },
    { left: 5, right: 3 },
    { left: 4, right: 3 },
    { left: 2, right: 2 },
    { left: 2, right: 0 },
    { left: 1, right: 1 }
  ];

  // Bot N6 SÍ genera falla Capa A en 6 cuando usarSenalRapida=true
  const creenciasN6 = construirModeloCreencias(crearMemCaso(6, true, true), 'J0', manoBot, { nivelBot: 6, usarSenalRapida: true });
  assert.ok(creenciasN6.fallasExtendidas100.J1.includes(6), 'N6 debe interpretar + de otro bot N6');

  // Con usarSenalRapida=false (defecto), N6 NO interpreta +
  const creenciasN6Off = construirModeloCreencias(crearMemCaso(6, true, false), 'J0', manoBot, { nivelBot: 6 });
  assert.strictEqual(creenciasN6Off.fallasExtendidas100.J1.includes(6), false, 'Con usarSenalRapida=false nunca interpreta +');

  // Humano en mesa N6 con flag activo SÍ genera falla Capa A en 6
  const creenciasHumano = construirModeloCreencias(crearMemCaso(null, false, true), 'J0', manoBot, { nivelBot: 6, usarSenalRapida: true });
  assert.strictEqual(creenciasHumano.fallasExtendidas100.J1.includes(6), true, 'Humano en mesa N6 con flag emite +');
  assert.deepStrictEqual(
    creenciasHumano.resumenProbabilistico.porJugador.J1.senalesRapidas.fallasConfirmadasSenal,
    [6]
  );

  // Bot N3 NUNCA genera falla Capa A aunque se pase flag
  const creenciasN3 = construirModeloCreencias(crearMemCaso(3, true, true), 'J0', manoBot, { nivelBot: 6, usarSenalRapida: true });
  assert.strictEqual(creenciasN3.fallasExtendidas100.J1.includes(6), false, 'N3 jamás emite +');

  // Bot N4 y N7 SÍ generan falla Capa A cuando usarSenalRapida=true
  const creenciasN4 = construirModeloCreencias(crearMemCaso(4, true, true), 'J0', manoBot, { nivelBot: 6, usarSenalRapida: true });
  assert.strictEqual(creenciasN4.fallasExtendidas100.J1.includes(6), true, 'N4 emite + cuando usarSenalRapida=true');
  const creenciasN7 = construirModeloCreencias(crearMemCaso(7, true, true), 'J0', manoBot, { nivelBot: 6, usarSenalRapida: true });
  assert.strictEqual(creenciasN7.fallasExtendidas100.J1.includes(6), true, 'N7 emite + cuando usarSenalRapida=true');
});

test('N6 Fase 2 - Libro de Aperturas Venezolano: solo Capa B, turnos <=4, solo N6 y sin dejar sin mundos', () => {
  const crearMemApertura = (nivelMesa) => {
    const mem = crearMemoriaPublica({
      partidaId: `apertura_${nivelMesa}`,
      nivelBotsMesa: nivelMesa,
      jugadores: [
        { id: 'J0', nombre: 'Humano', equipo: 'A', asiento: 0, esBot: false, nivelBot: null },
        { id: 'J1', nombre: 'Bot1', equipo: 'B', asiento: 1, esBot: true, nivelBot: nivelMesa },
        { id: 'J2', nombre: 'Bot2', equipo: 'A', asiento: 2, esBot: true, nivelBot: nivelMesa },
        { id: 'J3', nombre: 'Bot3', equipo: 'B', asiento: 3, esBot: true, nivelBot: nivelMesa }
      ]
    });
    registrarInicioMano(mem, { manoNumero: 2, salidorId: 'J0', requireDoubleSix: false });
    // Turno 1: Humano abre atípicamente con mixta [3|2] (aunque podría tener [6|6])
    registrarJugada(mem, {
      jugadorId: 'J0',
      ficha: { left: 3, right: 2 },
      extremo: 'CENTER',
      esHumano: true
    });
    // Turno 2: Bot1 abre pinta nueva [2|5]
    registrarJugada(mem, {
      jugadorId: 'J1',
      ficha: { left: 2, right: 5 },
      extremo: 'RIGHT',
      esHumano: false,
      nivelBot: nivelMesa
    });
    // Turno 3: Bot2 cuadra a 5 con [3|5]
    registrarJugada(mem, {
      jugadorId: 'J2',
      ficha: { left: 3, right: 5 },
      extremo: 'LEFT',
      esHumano: false,
      nivelBot: nivelMesa
    });
    // Turno 4: Bot3 sacrifica doble alto [5|5] con señal + (único 5 en mano)
    registrarJugada(mem, {
      jugadorId: 'J3',
      ficha: { left: 5, right: 5 },
      extremo: 'LEFT',
      esHumano: false,
      nivelBot: nivelMesa,
      senalRapida: true
    });
    return mem;
  };

  const manoBotJ1 = [
    { left: 6, right: 4 },
    { left: 4, right: 4 },
    { left: 4, right: 1 },
    { left: 1, right: 1 },
    { left: 1, right: 0 },
    { left: 0, right: 0 }
  ];

  const memN6 = crearMemApertura(6);
  const cN6 = construirModeloCreencias(memN6, 'J1', manoBotJ1, { nivelBot: 6 });
  assert.strictEqual(cN6.usarLibroAperturas, true);
  assert.strictEqual(cN6.resumenProbabilistico.libroAperturas.activo, true);
  assert.strictEqual(cN6.resumenProbabilistico.libroAperturas.eventosEvaluados, 3);
  const patrones = cN6.resumenProbabilistico.libroAperturas.patrones.map((p) => p.patron);
  assert.ok(patrones.includes('salida_mixta_sin_doble_mayor'));
  assert.ok(patrones.includes('cuadre_temprano'));
  assert.ok(patrones.includes('sacrificio_doble_alto_temprano'));

  // Capa A NO se contamina por el libro de aperturas: [6|6] sigue siendo válido para J0
  assert.ok(
    cN6.dominiosPorClave['6-6'].includes('J0'),
    'Libro de aperturas jamás debe excluir [6|6] de Capa A'
  );
  assert.strictEqual(cN6.fallasExtendidas100.J0.includes(6), false);

  // Capa B sí reduce el peso de [6|6] en J0 respecto a N5 (sin libro de aperturas)
  const memN5 = crearMemApertura(5);
  const cN5 = construirModeloCreencias(memN5, 'J1', manoBotJ1, { nivelBot: 5 });
  assert.strictEqual(cN5.usarLibroAperturas, false);
  assert.strictEqual(cN5.resumenProbabilistico.libroAperturas.activo, false);
  assert.ok(
    cN6.pesosPorJugador.J0['6-6'] < cN5.pesosPorJugador.J0['6-6'],
    'N6 debe ajustar el peso Capa B de [6|6] ante apertura mixta'
  );

  // N4 y N7 tampoco activan libro de aperturas
  const cN4 = construirModeloCreencias(crearMemApertura(4), 'J1', manoBotJ1, { nivelBot: 4 });
  const cN7 = construirModeloCreencias(crearMemApertura(7), 'J1', manoBotJ1, { nivelBot: 7 });
  assert.strictEqual(cN4.usarLibroAperturas, false);
  assert.strictEqual(cN7.usarLibroAperturas, false);

  // Determinizador siempre produce repartos válidos aunque el humano sí tenga [6|6]
  const ocultas = [];
  const vistas = new Set([...memN6.tablero.clavesJugadas, ...manoBotJ1.map(claveFicha)]);
  for (let i = 0; i < MAZO_COMPLETO.length; i++) {
    if (!vistas.has(claveFicha(MAZO_COMPLETO[i]))) {
      ocultas.push({ left: MAZO_COMPLETO[i].left, right: MAZO_COMPLETO[i].right });
    }
  }
  const otros = ['J0', 'J2', 'J3'].map((id) => ({
    id,
    fichasEnMano: memN6.jugadores[id].fichasEnMano,
    fallasConfirmadas: memN6.jugadores[id].fallasConfirmadas
  }));
  const det = generarDeterminizacion(ocultas, otros, {
    pesosPorJugador: cN6.pesosPorJugador,
    dominiosPorClave: cN6.dominiosPorClave,
    maxReintentos: 50
  });
  assert.strictEqual(det.ok, true, 'Determinizador no debe fallar ante apertura humana atípica');
});

test('N6 Fase 2 - Tracker de Presión sobre 168 pips y preservación del veto de tranca 100%', () => {
  const mem = crearMemoriaPublica({
    partidaId: 'presion_168_test',
    nivelBotsMesa: 6,
    jugadores: [
      { id: 'J0', nombre: 'BotN6', equipo: 'A', asiento: 0, esBot: true, nivelBot: 6 },
      { id: 'J1', nombre: 'Rival1', equipo: 'B', asiento: 1, esBot: true, nivelBot: 6 },
      { id: 'J2', nombre: 'Comp', equipo: 'A', asiento: 2, esBot: true, nivelBot: 6 },
      { id: 'J3', nombre: 'Rival2', equipo: 'B', asiento: 3, esBot: true, nivelBot: 6 }
    ]
  });
  registrarInicioMano(mem, {
    manoNumero: 3,
    salidorId: 'J0',
    requireDoubleSix: false,
    marcador: { A: 80, B: 50 }
  });

  // Dejar 6 ocultas exactas: rivales atrapados con [6|6], [6|5], [5|5], [6|4]
  const manoBot = [
    { left: 0, right: 0 },
    { left: 1, right: 0 }
  ];
  const ocultas = [
    { left: 6, right: 6 },
    { left: 6, right: 5 },
    { left: 5, right: 5 },
    { left: 6, right: 4 },
    { left: 2, right: 0 },
    { left: 2, right: 1 }
  ];
  const excl = new Set([...manoBot, ...ocultas].map(claveFicha));
  const enMesa = MAZO_COMPLETO.filter((f) => !excl.has(claveFicha(f)));
  mem.tablero.fichasJugadas = enMesa.map((f) => ({ left: f.left, right: f.right }));
  mem.tablero.clavesJugadas = enMesa.map(claveFicha);
  mem.tablero.totalFichasEnMesa = enMesa.length;
  mem.tablero.extremos = { leftValue: 4, rightValue: 3 };
  mem.tablero.ultimoEnExtremo = { LEFT: { left: 4, right: 2 }, RIGHT: { left: 3, right: 1 } };
  mem.pintasEnMesa = { 0: 4, 1: 5, 2: 5, 3: 7, 4: 6, 5: 5, 6: 4 };
  mem.inventarioPintas = { 0: 3, 1: 2, 2: 2, 3: 0, 4: 1, 5: 2, 6: 3 };
  mem.pintasMuertas = [3];
  mem.jugadores.J0.fichasEnMano = 2;
  mem.jugadores.J1.fichasEnMano = 2;
  mem.jugadores.J2.fichasEnMano = 2;
  mem.jugadores.J3.fichasEnMano = 2;
  // J2 (compañero) falla en 6, 5 y 4 -> todas las pesadas (6-6, 6-5, 5-5, 6-4) son de los rivales
  mem.jugadores.J2.fallasConfirmadas = [6, 5, 4];

  const ctx = construirContextoBot(mem, 'J0', manoBot, { nivelBot: 6 });
  const p = ctx.presionPuntos;
  assert.ok(p, 'contexto.presionPuntos debe existir');
  assert.strictEqual(p.totalMazo, TOTAL_PIPS_MAZO);
  assert.strictEqual(p.pipsEnMesa + p.pipsMiMano + p.pipsOcultos, 168);
  assert.strictEqual(p.consistente, true);
  assert.strictEqual(p.umbralFichaPesadaPips, UMBRAL_FICHA_PESADA_PIPS);

  // [6|6] y [6|5] detectadas como atrapadas en rivales al 100%
  const f66 = p.fichasPesadasOcultas.find((f) => f.clave === '6-6');
  const f65 = p.fichasPesadasOcultas.find((f) => f.clave === '6-5');
  assert.ok(f66 && f66.atrapadaEnRival === true && f66.probRivales === 1);
  assert.ok(f65 && f65.atrapadaEnRival === true && f65.probRivales === 1);
  assert.strictEqual(p.posturaTranca, 'BUSCAR_TRANCA');
  assert.strictEqual(p.marcadorObjetivo.cierrePotencialNosotros100, true);

  // Invocar calcularPresionPuntos directamente mantiene consistencia
  const pDirecto = calcularPresionPuntos(mem, manoBot, ocultas, ctx.roles, ctx.creencias, ctx.balancePuntos, ctx.marcador);
  assert.strictEqual(pDirecto.diferencialEsperadoTranca, p.diferencialEsperadoTranca);
  assert.strictEqual(pDirecto.pipsPesadosEsperadosRivales, 12 + 11 + 10 + 10);
  assert.strictEqual(pDirecto.pipsPesadosEsperadosCompanero, 0);
  assert.strictEqual(pDirecto.pipsPesadosConfirmadosRivales, 0);
});

test('Fase B1 - Tutor IA: clasificarJugada asigna símbolos y colores estilo ajedrez (!!, !, ?!, ?, ??)', () => {
  const brillante = clasificarJugada(0.5, false, { esTrancaGanadora: true });
  assert.strictEqual(brillante.categoria, 'brillante');
  assert.strictEqual(brillante.simbolo, '!!');
  assert.strictEqual(brillante.color, 'cian');

  const optima = clasificarJugada(1.8, false);
  assert.strictEqual(optima.categoria, 'optima');
  assert.strictEqual(optima.simbolo, '!');
  assert.strictEqual(optima.color, 'verde');

  const imprecision = clasificarJugada(8.5, false);
  assert.strictEqual(imprecision.categoria, 'imprecision');
  assert.strictEqual(imprecision.simbolo, '?!');
  assert.strictEqual(imprecision.color, 'amarillo');

  const error = clasificarJugada(16.0, false);
  assert.strictEqual(error.categoria, 'error');
  assert.strictEqual(error.simbolo, '?');
  assert.strictEqual(error.color, 'naranja');

  const grave = clasificarJugada(28.0, false);
  assert.strictEqual(grave.categoria, 'error_grave');
  assert.strictEqual(grave.simbolo, '??');
  assert.strictEqual(grave.color, 'rojo');

  const trancaVetada = clasificarJugada(0, true);
  assert.strictEqual(trancaVetada.categoria, 'error_grave');
  assert.strictEqual(trancaVetada.simbolo, '??');
  assert.strictEqual(SIMBOLOS_TUTOR.paso.simbolo, '✦');
});

test('Fase B1 - Tutor IA: auditarPartidaCompleta agrega precisión, contadores, curvaVentaja y momentosClave por mano y global', async () => {
  const partidaSintetica = {
    partidaId: 'tutor_test_b1',
    nombreHumano: 'Wilmer',
    nivelBots: 5,
    usarSenalRapida: true,
    equipos: { team1: { name: 'Nosotros' }, team2: { name: 'Rivales' } },
    marcador: { team1: 105, team2: 40 },
    finalizada: true,
    ganadorPartidoTeamId: 'team1',
    rondas: [
      {
        roundNumber: 1,
        nivelBots: 5,
        usarSenalRapida: true,
        salidorId: 'HUMANO_IA',
        requireDoubleSix: true,
        marcadorInicial: { team1: 0, team2: 0 },
        marcadorFinal: { team1: 35, team2: 0 },
        jugadores: [
          {
            id: 'HUMANO_IA',
            nombre: 'Wilmer',
            silla: 0,
            equipo: 'A',
            esBot: false,
            fichasIniciales: [
              { left: 6, right: 6 },
              { left: 5, right: 4 },
              { left: 4, right: 2 },
              { left: 3, right: 1 },
              { left: 2, right: 0 },
              { left: 1, right: 0 },
              { left: 0, right: 0 }
            ]
          },
          {
            id: 'BOT_ESTE',
            nombre: 'Huracán',
            silla: 1,
            equipo: 'B',
            esBot: true,
            nivel: 5,
            fichasIniciales: [
              { left: 6, right: 5 },
              { left: 6, right: 4 },
              { left: 5, right: 5 },
              { left: 5, right: 2 },
              { left: 4, right: 4 },
              { left: 3, right: 3 },
              { left: 2, right: 2 }
            ]
          },
          {
            id: 'BOT_NORTE',
            nombre: 'Tigre',
            silla: 2,
            equipo: 'A',
            esBot: true,
            nivel: 5,
            fichasIniciales: [
              { left: 6, right: 3 },
              { left: 6, right: 2 },
              { left: 5, right: 3 },
              { left: 4, right: 3 },
              { left: 4, right: 1 },
              { left: 3, right: 2 },
              { left: 1, right: 1 }
            ]
          },
          {
            id: 'BOT_OESTE',
            nombre: 'Halcón',
            silla: 3,
            equipo: 'B',
            esBot: true,
            nivel: 5,
            fichasIniciales: [
              { left: 6, right: 1 },
              { left: 6, right: 0 },
              { left: 5, right: 1 },
              { left: 5, right: 0 },
              { left: 4, right: 0 },
              { left: 3, right: 0 },
              { left: 2, right: 1 }
            ]
          }
        ],
        acciones: [
          { paso: 1, jugadorId: 'HUMANO_IA', tipo: 'jugar', ficha: { left: 6, right: 6 }, extremo: 'CENTER', senalRapida: true },
          { paso: 2, jugadorId: 'BOT_ESTE', tipo: 'jugar', ficha: { left: 6, right: 5 }, extremo: 'RIGHT', senalRapida: false },
          { paso: 3, jugadorId: 'BOT_NORTE', tipo: 'jugar', ficha: { left: 6, right: 3 }, extremo: 'LEFT', senalRapida: false },
          { paso: 4, jugadorId: 'BOT_OESTE', tipo: 'pasar', ficha: null, extremo: null },
          { paso: 5, jugadorId: 'HUMANO_IA', tipo: 'jugar', ficha: { left: 5, right: 4 }, extremo: 'RIGHT', senalRapida: true }
        ]
      }
    ]
  };

  const res = await auditarPartidaCompleta(partidaSintetica, {
    playoutsPorOpcion: 25,
    timeoutPorTurnoMs: 350,
    reutilizarCache: false
  });

  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.partidaId, 'tutor_test_b1');
  assert.strictEqual(res.usarSenalRapida, true);
  assert.strictEqual(res.manos.length, 1);
  assert.ok(res.global.precisionPct >= 0 && res.global.precisionPct <= 100);
  assert.strictEqual(res.global.curvaVentaja.length, 5);
  assert.strictEqual(res.jugadas.length, 5, 'Cada turno debe aparecer exactamente una vez en jugadas');
  assert.strictEqual(res.manos[0].jugadas.length, 5, 'Cada turno debe aparecer exactamente una vez en la mano');
  assert.strictEqual(new Set(res.jugadas.map((j) => j.id)).size, res.jugadas.length, 'No debe haber IDs duplicados en jugadas');
  assert.strictEqual(new Set(res.momentosClave.map((m) => m.id)).size, res.momentosClave.length, 'No debe haber IDs duplicados en momentosClave');
  assert.ok(res.global.contadores.hitosClave >= 2, 'Debe contabilizar pases y señales (+) como hitos clave');
  assert.ok(res.momentosClave.some((m) => m.categoria === 'paso' && m.simbolo === '✦'));
  assert.ok(res.jugadas.some((j) => j.paso === 5 && j.esHumano && j.mejorOpcion && j.jugadaHumana));
});

test('Fase B2 - Tutor IA: consultarExplicacionTutorGemini responde 3 viñetas con Gemini y usa fallback limpio sin API key', async () => {
  const momentoEjemplo = {
    mano: 2,
    paso: 7,
    jugadorNombre: 'Wilmer',
    esHumano: true,
    nivelBots: 5,
    usarSenalRapida: true,
    simbolo: '?',
    categoria: 'error',
    etiqueta: 'Error',
    deltaWinRatePct: 16.5,
    extremosAntes: { leftValue: 5, rightValue: 2 },
    jugadaHumana: { tile: { left: 2, right: 0 }, extreme: 'RIGHT', winRatePct: 41.2, difPuntosProm: -4.5 },
    mejorOpcion: { tile: { left: 5, right: 4 }, extreme: 'LEFT', winRatePct: 57.7, difPuntosProm: 6.1 },
    senalRapida: false,
    nota: 'Cedió la iniciativa y mató la pinta del compañero.'
  };

  // 1) Con Gemini mock responde las 3 viñetas estructuradas
  const mockFetchTutor = async () => ({
    ok: true,
    json: async () => ({
      candidates: [{
        content: {
          parts: [{
            text: JSON.stringify({
              porQue: 'Jugar [2|0] por derecha cedió 16.5% frente a [5|4] por izquierda.',
              claveTactica: 'Mantener el 2 vivo favorecía a tu pareja mientras [5|4] presionaba la punta 5.',
              reglaPractica: 'No mates la punta fuerte de tu compañero cuando puedes golpear el extremo rival.'
            })
          }]
        }
      }]
    })
  });

  const resGemini = await consultarExplicacionTutorGemini(momentoEjemplo, {
    apiKey: 'test-key',
    fetchImpl: mockFetchTutor,
    timeoutMs: 1200
  });
  assert.strictEqual(resGemini.ok, true);
  assert.strictEqual(resGemini.origen, 'gemini');
  assert.ok(resGemini.explicacion.porQue.includes('[2|0]'));
  assert.ok(resGemini.explicacion.claveTactica.length > 10);
  assert.ok(resGemini.explicacion.reglaPractica.length > 10);

  // 2) Sin API key debe devolver fallback local limpio en 3 viñetas (sin lanzar error ni consumir cuota)
  const prevGeminiKey = process.env.GEMINI_API_KEY;
  const prevOpenAiKey = process.env.OPENAI_API_KEY;
  try {
    delete process.env.GEMINI_API_KEY;
    delete process.env.OPENAI_API_KEY;
    const resSinKey = await consultarExplicacionTutorGemini(momentoEjemplo);
    assert.strictEqual(resSinKey.ok, true);
    assert.strictEqual(resSinKey.origen, 'fallback_local');
    assert.ok(resSinKey.avisoFallback && resSinKey.avisoFallback.length > 0);
    assert.ok(resSinKey.explicacion.porQue.includes('[2|0]'));
    assert.ok(resSinKey.explicacion.claveTactica.length > 10);
    assert.ok(resSinKey.explicacion.reglaPractica.length > 10);
  } finally {
    if (prevGeminiKey !== undefined) process.env.GEMINI_API_KEY = prevGeminiKey;
    if (prevOpenAiKey !== undefined) process.env.OPENAI_API_KEY = prevOpenAiKey;
  }

  // 3) Ante error HTTP de Gemini también degrada con fallback local limpio
  const mockFetch503 = async () => ({
    ok: false,
    status: 503,
    statusText: 'Service Unavailable',
    json: async () => ({ error: { message: 'Overloaded' } })
  });
  const resError = await consultarExplicacionTutorGemini(momentoEjemplo, {
    apiKey: 'test-key',
    models: ['gemini-2.5-flash'],
    fetchImpl: mockFetch503,
    timeoutMs: 1000
  });
  assert.strictEqual(resError.ok, true);
  assert.strictEqual(resError.origen, 'fallback_local');
  assert.ok(resError.explicacion.porQue.length > 10);
});

async function ejecutarTodas() {
  let aprobadas = 0;
  for (let i = 0; i < pruebasPendientes.length; i++) {
    const p = pruebasPendientes[i];
    await p.fn();
    aprobadas += 1;
    console.log(`  [OK] ${p.nombre}`);
  }
  console.log(`\nTotal BotEngine: ${aprobadas}/${pruebasPendientes.length} pruebas aprobadas.`);
}

ejecutarTodas().catch((err) => {
  console.error('\n[FALLO]', err);
  process.exit(1);
});
