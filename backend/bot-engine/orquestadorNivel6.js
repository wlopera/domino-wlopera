'use strict';

/**
 * OrquestadorNivel6 — Sistema de decisión limpio y acumulativo de Nivel 6 (`N6: Leyenda ⊃ N5`).
 *
 * 100% juego limpio (sin acceso a manos ocultas reales) con presupuesto local <= 1500 ms:
 * - Paso 1 (heredado de N4): Estadística Básica.
 * - Paso 2 (búsqueda/simulación):
 *   * `<= 14` ocultas o 1 mundo Sudoku -> `evaluarPimcSolverAsync` (Solver Puro o PIMC-Solver con TT + ID).
 *   * `> 14` ocultas -> Monte Carlo filtrado por Sudoku/Capa A + Capa B (aperturas + `+`).
 * - Paso 4 (heredado de N4): Heurística Cooperativa sobre Capa A.
 * - Paso 6 (local N6): `evaluarTacticaNivel6` (N5 + horizonte 4-ply + presión 168 pips / Sudoku).
 * - Paso 3 (Gemini N6 independiente de MC/PIMC): selectivo ante discrepancia o margen estrecho.
 * - Matriz de Decisión Final N6: Solver Exacto dominante -> Consenso estricto (>= 3 votos) con
 *   salvaguarda de puntos -> Utilidad Normalizada por Fase (`inicio | desarrollo | final`).
 */

const { sumarPips } = require('./memoriaPublica');
const {
  DEFAULTS_N4,
  claveJugadaN4,
  evaluarEstadisticaBasicaN4,
  evaluarHeuristicaCooperativaN4,
  calcularBonoBloqueoN4
} = require('./evaluadorNivel4');
const {
  DEFAULTS_N6,
  evaluarTacticaNivel6
} = require('./evaluadorNivel6');
const { evaluarOpcionesMonteCarlo } = require('./monteCarlo');
const {
  evaluarPimcSolverAsync,
  SOLVER_DEFECTO
} = require('./solverFinales');
const {
  consultarGeminiNivel6,
  estaGeminiDisponible
} = require('./geminiStrategist');

const PESOS_FASE_N6_DEFECTO = Object.freeze({
  inicio: Object.freeze({ sim: 0.30, n6: 0.26, gem: 0.18, coop: 0.16, est: 0.10 }),
  desarrollo: Object.freeze({ sim: 0.34, n6: 0.28, gem: 0.20, coop: 0.14, est: 0.04 }),
  final: Object.freeze({ sim: 0.44, n6: 0.26, gem: 0.16, coop: 0.12, est: 0.02 })
});

const DEFAULTS_ORQUESTADOR_N6 = Object.freeze({
  playouts: 180,
  timeoutTotalMs: 1500,
  timeoutMcMs: 900,
  timeoutPimcSolverMs: 1100,
  maxFichasOcultasPimcSolver: 14,
  maxFichasOcultasSolverPuro: 7,
  maxMundosPimc: SOLVER_DEFECTO.maxMundosPimc,
  loteSetImmediate: 8,
  loteNodosSetImmediate: SOLVER_DEFECTO.loteNodosSetImmediate,
  umbralAmbiguedadMcPct: 10,
  maxLlamadasGeminiMano: 21,
  timeoutGeminiMs: 10000,
  bonoBloqueoMax: DEFAULTS_N4.bonoBloqueoMax,
  umbralJuegoAvanzadoMesa: DEFAULTS_N4.umbralJuegoAvanzadoMesa,
  umbralJuegoAvanzadoMano: DEFAULTS_N4.umbralJuegoAvanzadoMano,
  umbralDesventajaPips: DEFAULTS_N4.umbralDesventajaPips,
  umbralInicioMesa: 8,
  umbralFinalMesa: 18,
  umbralFinalFichasJugador: 2,
  pesoWinRateSim: 0.78,
  pesoDifPuntosSim: 0.22,
  umbralEmpateWinRateConsensoPct: 1.5,
  umbralVentajaPuntosConsenso: 2.0,
  umbralEmpateUtilidad: 1.5,
  timeout4PlyMs: DEFAULTS_N6.timeout4PlyMs,
  pesosFase: PESOS_FASE_N6_DEFECTO
});

function resolverCfgNivel6(config = {}, perfil = {}) {
  const base4 = (config && config.nivel4) || {};
  const base5 = (config && config.nivel5) || {};
  const base6 = (config && config.nivel6) || {};
  const pesosFaseCfg = base6.pesosFase || {};

  const pesosFase = {
    inicio: { ...PESOS_FASE_N6_DEFECTO.inicio, ...(pesosFaseCfg.inicio || {}) },
    desarrollo: { ...PESOS_FASE_N6_DEFECTO.desarrollo, ...(pesosFaseCfg.desarrollo || {}) },
    final: { ...PESOS_FASE_N6_DEFECTO.final, ...(pesosFaseCfg.final || {}) }
  };

  return {
    playouts: typeof perfil.playoutsPorOpcion === 'number'
      ? perfil.playoutsPorOpcion
      : (typeof base6.playouts === 'number' ? base6.playouts : DEFAULTS_ORQUESTADOR_N6.playouts),
    timeoutTotalMs: typeof perfil.timeoutTotalMs === 'number'
      ? perfil.timeoutTotalMs
      : (typeof base6.timeoutTotalMs === 'number' ? base6.timeoutTotalMs : DEFAULTS_ORQUESTADOR_N6.timeoutTotalMs),
    timeoutMcMs: typeof perfil.timeoutMcMs === 'number'
      ? perfil.timeoutMcMs
      : (typeof base6.timeoutMcMs === 'number' ? base6.timeoutMcMs : DEFAULTS_ORQUESTADOR_N6.timeoutMcMs),
    timeoutPimcSolverMs: typeof perfil.timeoutPimcSolverMs === 'number'
      ? perfil.timeoutPimcSolverMs
      : (typeof base6.timeoutPimcSolverMs === 'number'
        ? base6.timeoutPimcSolverMs
        : DEFAULTS_ORQUESTADOR_N6.timeoutPimcSolverMs),
    maxFichasOcultasPimcSolver: typeof base6.maxFichasOcultasPimcSolver === 'number'
      ? base6.maxFichasOcultasPimcSolver
      : DEFAULTS_ORQUESTADOR_N6.maxFichasOcultasPimcSolver,
    maxFichasOcultasSolverPuro: typeof base6.maxFichasOcultasSolverPuro === 'number'
      ? base6.maxFichasOcultasSolverPuro
      : DEFAULTS_ORQUESTADOR_N6.maxFichasOcultasSolverPuro,
    maxMundosPimc: typeof base6.maxMundosPimc === 'number'
      ? base6.maxMundosPimc
      : DEFAULTS_ORQUESTADOR_N6.maxMundosPimc,
    loteSetImmediate: typeof base6.loteSetImmediate === 'number'
      ? base6.loteSetImmediate
      : DEFAULTS_ORQUESTADOR_N6.loteSetImmediate,
    loteNodosSetImmediate: typeof base6.loteNodosSetImmediate === 'number'
      ? base6.loteNodosSetImmediate
      : DEFAULTS_ORQUESTADOR_N6.loteNodosSetImmediate,
    umbralAmbiguedadMcPct: typeof perfil.umbralAmbiguedadMcPct === 'number'
      ? perfil.umbralAmbiguedadMcPct
      : (typeof base6.umbralAmbiguedadMcPct === 'number'
        ? base6.umbralAmbiguedadMcPct
        : DEFAULTS_ORQUESTADOR_N6.umbralAmbiguedadMcPct),
    maxLlamadasGeminiMano: typeof perfil.maxLlamadasPorMano === 'number'
      ? perfil.maxLlamadasPorMano
      : (typeof base6.maxLlamadasGeminiMano === 'number'
        ? base6.maxLlamadasGeminiMano
        : DEFAULTS_ORQUESTADOR_N6.maxLlamadasGeminiMano),
    timeoutGeminiMs: typeof perfil.timeoutGeminiMs === 'number'
      ? perfil.timeoutGeminiMs
      : (typeof base6.timeoutGeminiMs === 'number'
        ? base6.timeoutGeminiMs
        : DEFAULTS_ORQUESTADOR_N6.timeoutGeminiMs),
    bonoBloqueoMax: typeof base4.bonoBloqueoMax === 'number'
      ? base4.bonoBloqueoMax
      : DEFAULTS_ORQUESTADOR_N6.bonoBloqueoMax,
    umbralJuegoAvanzadoMesa: typeof base4.umbralJuegoAvanzadoMesa === 'number'
      ? base4.umbralJuegoAvanzadoMesa
      : DEFAULTS_ORQUESTADOR_N6.umbralJuegoAvanzadoMesa,
    umbralJuegoAvanzadoMano: typeof base4.umbralJuegoAvanzadoMano === 'number'
      ? base4.umbralJuegoAvanzadoMano
      : DEFAULTS_ORQUESTADOR_N6.umbralJuegoAvanzadoMano,
    umbralDesventajaPips: typeof base4.umbralDesventajaPips === 'number'
      ? base4.umbralDesventajaPips
      : DEFAULTS_ORQUESTADOR_N6.umbralDesventajaPips,
    umbralInicioMesa: typeof base4.umbralInicioMesa === 'number'
      ? base4.umbralInicioMesa
      : DEFAULTS_ORQUESTADOR_N6.umbralInicioMesa,
    umbralFinalMesa: typeof base4.umbralFinalMesa === 'number'
      ? base4.umbralFinalMesa
      : DEFAULTS_ORQUESTADOR_N6.umbralFinalMesa,
    umbralFinalFichasJugador: typeof base4.umbralFinalFichasJugador === 'number'
      ? base4.umbralFinalFichasJugador
      : DEFAULTS_ORQUESTADOR_N6.umbralFinalFichasJugador,
    pesoWinRateSim: typeof base4.pesoWinRateSim === 'number'
      ? base4.pesoWinRateSim
      : DEFAULTS_ORQUESTADOR_N6.pesoWinRateSim,
    pesoDifPuntosSim: typeof base4.pesoDifPuntosSim === 'number'
      ? base4.pesoDifPuntosSim
      : DEFAULTS_ORQUESTADOR_N6.pesoDifPuntosSim,
    umbralEmpateWinRateConsensoPct: typeof base4.umbralEmpateWinRateConsensoPct === 'number'
      ? base4.umbralEmpateWinRateConsensoPct
      : DEFAULTS_ORQUESTADOR_N6.umbralEmpateWinRateConsensoPct,
    umbralVentajaPuntosConsenso: typeof base4.umbralVentajaPuntosConsenso === 'number'
      ? base4.umbralVentajaPuntosConsenso
      : DEFAULTS_ORQUESTADOR_N6.umbralVentajaPuntosConsenso,
    umbralEmpateUtilidad: typeof base4.umbralEmpateUtilidad === 'number'
      ? base4.umbralEmpateUtilidad
      : DEFAULTS_ORQUESTADOR_N6.umbralEmpateUtilidad,
    timeout4PlyMs: typeof base6.timeout4PlyMs === 'number'
      ? base6.timeout4PlyMs
      : DEFAULTS_ORQUESTADOR_N6.timeout4PlyMs,
    base5,
    base6,
    pesosFase
  };
}

function limitarRango(valor, min, max) {
  if (!Number.isFinite(valor)) return min;
  if (valor < min) return min;
  if (valor > max) return max;
  return valor;
}

function determinarFaseUtilidadN6(contexto, cfgN6) {
  const totalMesa =
    (contexto && contexto.memoria && contexto.memoria.tablero && contexto.memoria.tablero.totalFichasEnMesa) || 0;
  const misFichas = (contexto && Array.isArray(contexto.mano)) ? contexto.mano.length : 7;
  const roles = (contexto && contexto.roles) || {};
  const minFichas = Math.min(
    misFichas,
    roles.rivalSiguiente ? roles.rivalSiguiente.fichasEnMano : 7,
    roles.companero ? roles.companero.fichasEnMano : 7,
    roles.rivalAnterior ? roles.rivalAnterior.fichasEnMano : 7
  );

  if (totalMesa >= cfgN6.umbralFinalMesa || minFichas <= cfgN6.umbralFinalFichasJugador) {
    return 'final';
  }
  if (totalMesa <= cfgN6.umbralInicioMesa) {
    return 'inicio';
  }
  return 'desarrollo';
}

function calcularPesosEfectivosN6(fase, cfgN6, disponibilidad) {
  const base = (cfgN6.pesosFase && cfgN6.pesosFase[fase]) || PESOS_FASE_N6_DEFECTO.desarrollo;
  const crudos = {
    sim: disponibilidad.tieneSim ? (Number(base.sim) || 0) : 0,
    n6: disponibilidad.tieneN6 ? (Number(base.n6) || 0) : 0,
    gem: disponibilidad.tieneGem ? (Number(base.gem) || 0) : 0,
    coop: disponibilidad.tieneCoop ? (Number(base.coop) || 0) : 0,
    est: disponibilidad.tieneEst ? (Number(base.est) || 0) : 0
  };
  const suma = crudos.sim + crudos.n6 + crudos.gem + crudos.coop + crudos.est;
  if (suma <= 0) {
    return {
      pesosBase: { ...base },
      pesosAplicados: { sim: 0, n6: 1, gem: 0, coop: 0, est: 0 }
    };
  }
  return {
    pesosBase: { ...base },
    pesosAplicados: {
      sim: Number((crudos.sim / suma).toFixed(4)),
      n6: Number((crudos.n6 / suma).toFixed(4)),
      gem: Number((crudos.gem / suma).toFixed(4)),
      coop: Number((crudos.coop / suma).toFixed(4)),
      est: Number((crudos.est / suma).toFixed(4))
    }
  };
}

function normalizarPuntosSim(difPuntosProm) {
  if (typeof difPuntosProm !== 'number' || !Number.isFinite(difPuntosProm)) {
    return 50;
  }
  return Number(limitarRango(50 + difPuntosProm * 1.25, 0, 100).toFixed(2));
}

function calcularUtilidadSimulacion(itemSim, cfgN6) {
  if (!itemSim) return 0;
  const winRate = limitarRango(Number(itemSim.winRatePct) || 0, 0, 100);
  const normPts = normalizarPuntosSim(itemSim.difPuntosProm);
  const probCierre100 = typeof itemSim.probCierre100Pct === 'number'
    ? limitarRango(itemSim.probCierre100Pct, 0, 100)
    : 0;
  const bonoCierre100 = (probCierre100 / 100) * 8;
  return Number(
    limitarRango(
      cfgN6.pesoWinRateSim * winRate + cfgN6.pesoDifPuntosSim * normPts + bonoCierre100,
      0,
      100
    ).toFixed(2)
  );
}

function normalizarMinMaxValores(mapaValores, claves) {
  const resultado = new Map();
  let minVal = Infinity;
  let maxVal = -Infinity;

  for (let i = 0; i < claves.length; i++) {
    const val = mapaValores.get(claves[i]);
    if (typeof val === 'number' && Number.isFinite(val)) {
      if (val < minVal) minVal = val;
      if (val > maxVal) maxVal = val;
    }
  }

  for (let i = 0; i < claves.length; i++) {
    const clave = claves[i];
    const val = mapaValores.get(clave);
    if (typeof val !== 'number' || !Number.isFinite(val) || maxVal === minVal) {
      resultado.set(clave, 50);
    } else {
      const norm = ((val - minVal) / (maxVal - minVal)) * 100;
      resultado.set(clave, Number(limitarRango(norm, 0, 100).toFixed(2)));
    }
  }
  return resultado;
}

function evaluarRiesgoRivalUnaFicha(cand, contexto) {
  const alerta = contexto && contexto.alertaRivalUnaFicha;
  if (!alerta || !alerta.rivalSiguienteA1Ficha || typeof alerta.ultimaPintaRivalSiguiente !== 'number') {
    return 0;
  }
  const pintaPeligro = alerta.ultimaPintaRivalSiguiente;
  const { leftValue: newLeft, rightValue: newRight } = cand.extremosResultantes;
  if (newLeft === pintaPeligro || newRight === pintaPeligro) return 1;
  if (cand.conectaPinta === pintaPeligro && cand.nuevaPunta !== pintaPeligro) return -1;
  return 0;
}

function construirCreenciasResumen(contexto) {
  const c = contexto && contexto.creencias;
  if (!c) return null;
  return {
    consistente: Boolean(c.consistente),
    interpretarSenalRapida: Boolean(c.interpretarSenalRapida),
    usarLibroAperturas: Boolean(c.usarLibroAperturas),
    totalDetectadas100: c.totalDetectadas100 || 0,
    fichasDetectadas100: c.fichasDetectadas100 || {},
    fallasExtendidas100: c.fallasExtendidas100 || {},
    pintasExclusivas100: c.pintasExclusivas100 || {},
    mundosValidosCapaA: c.mundosValidosCapaA ?? null,
    resumenSudoku: c.resumenSudoku || null,
    resumenProbabilistico: c.resumenProbabilistico || null
  };
}

function formatearRankingSimN6(ranking) {
  return (ranking || []).map((item, idx) => ({
    id: `OP_${idx + 1}`,
    tile: { left: item.tile.left, right: item.tile.right },
    extreme: item.extreme,
    nuevaPunta: item.nuevaPunta,
    winRatePct: item.winRatePct,
    difPuntosProm: item.difPuntosProm,
    ...(typeof item.probCierre100Pct === 'number' ? { probCierre100Pct: item.probCierre100Pct } : {}),
    playouts: item.playouts,
    pinchaRivalSiguiente: Boolean(item.pinchaRivalSiguiente),
    cierraMesa: Boolean(item.cierraMesa),
    tranca100Segura: Boolean(item.tranca100Segura)
  }));
}

function formatearOpcionesSinSim(candidatas) {
  return (candidatas || []).map((cand, idx) => ({
    id: `OP_${idx + 1}`,
    tile: { left: cand.tile.left, right: cand.tile.right },
    extreme: cand.extreme,
    nuevaPunta: cand.nuevaPunta,
    winRatePct: 0,
    difPuntosProm: 0,
    playouts: 0,
    pinchaRivalSiguiente: Boolean(cand.pinchaRivalSiguiente),
    cierraMesa: Boolean(cand.evaluacionTranca && cand.evaluacionTranca.cierraMesa),
    tranca100Segura: Boolean(cand.evaluacionTranca && cand.evaluacionTranca.tranca100Segura)
  }));
}

function formatearFichaCorta(tile) {
  if (!tile) return null;
  return `[${tile.left}|${tile.right}]`;
}

function etiquetaFuenteSimulacion(fuenteSimulacion, esExacto) {
  if (fuenteSimulacion === 'solver_puro_sudoku') {
    return esExacto ? 'Solver Puro Sudoku α-β' : 'Solver Sudoku α-β';
  }
  if (fuenteSimulacion === 'solver_exacto') {
    return esExacto ? 'Solver Exacto α-β' : 'Solver Finales α-β';
  }
  if (fuenteSimulacion === 'pimc_solver') {
    return 'PIMC-Solver α-β';
  }
  return 'Monte Carlo';
}

function solverExactoTieneGanadorClaro(paso2, cfgN6) {
  if (!paso2 || !paso2.ok || !paso2.esExacto || !Array.isArray(paso2.ranking) || paso2.ranking.length === 0) {
    return false;
  }
  if (paso2.ranking.length === 1) return true;
  const top1 = paso2.ranking[0];
  const top2 = paso2.ranking[1];
  const difWin = (Number(top1.winRatePct) || 0) - (Number(top2.winRatePct) || 0);
  if (difWin > cfgN6.umbralEmpateWinRateConsensoPct) return true;
  if (
    typeof top1.difPuntosProm === 'number' &&
    typeof top2.difPuntosProm === 'number' &&
    Math.abs(difWin) <= cfgN6.umbralEmpateWinRateConsensoPct &&
    (top1.difPuntosProm - top2.difPuntosProm) >= cfgN6.umbralVentajaPuntosConsenso
  ) {
    return true;
  }
  return false;
}

/**
 * Compuerta selectiva de Gemini para Nivel 6 (independiente de MC/PIMC).
 */
function requiereGeminiNivel6({
  votoPaso1 = null,
  votoPaso2 = null,
  votoPaso4 = null,
  votoPaso6 = null,
  brechaMcPct = 100,
  umbralAmbiguedadMcPct = DEFAULTS_ORQUESTADOR_N6.umbralAmbiguedadMcPct,
  solverExactoResolvio = false,
  llamadasGeminiUsadas = 0,
  maxLlamadasGeminiMano = DEFAULTS_ORQUESTADOR_N6.maxLlamadasGeminiMano,
  permitirGemini = true,
  geminiDisponible = false
} = {}) {
  if (solverExactoResolvio) {
    return {
      consultar: false,
      ambiguedadReal: false,
      motivo: 'resuelto_solver_exacto'
    };
  }

  const votosLocales = [
    { paso: 'paso1', clave: votoPaso1 },
    { paso: 'paso2', clave: votoPaso2 },
    { paso: 'paso4', clave: votoPaso4 },
    { paso: 'paso6', clave: votoPaso6 }
  ].filter((v) => Boolean(v.clave));

  if (votosLocales.length === 0) {
    return {
      consultar: false,
      ambiguedadReal: false,
      motivo: 'sin_votos_locales'
    };
  }

  const conteo = new Map();
  for (let i = 0; i < votosLocales.length; i++) {
    const k = votosLocales[i].clave;
    conteo.set(k, (conteo.get(k) || 0) + 1);
  }

  let maxVotos = 0;
  let claveMayoria = null;
  for (const [clave, cantidad] of conteo.entries()) {
    if (cantidad > maxVotos) {
      maxVotos = cantidad;
      claveMayoria = clave;
    }
  }

  if (votosLocales.length === maxVotos && votosLocales.length >= 3) {
    return {
      consultar: false,
      ambiguedadReal: false,
      motivo: 'consenso_local_4_de_4'
    };
  }

  let razonAmbiguedad = 'discrepancia_local_n6';
  if (votosLocales.length === 4 && maxVotos === 3) {
    const simYN6Coinciden = votoPaso2 === claveMayoria && votoPaso6 === claveMayoria;
    const margenClaro = Number(brechaMcPct) >= Number(umbralAmbiguedadMcPct);
    if (simYN6Coinciden && margenClaro) {
      return {
        consultar: false,
        ambiguedadReal: false,
        motivo: 'mayoria_local_n6_clara'
      };
    }
    razonAmbiguedad = simYN6Coinciden
      ? 'margen_sim_estrecho_3_vs_1'
      : 'discrepancia_sim_o_n6_3_vs_1';
  } else if (maxVotos === 2) {
    razonAmbiguedad = votoPaso2 !== votoPaso6
      ? 'discrepancia_sim_vs_n6'
      : 'empate_o_mayoria_debil_2';
  } else if (maxVotos === 1) {
    razonAmbiguedad = 'discrepancia_total_n6';
  }

  if (permitirGemini === false) {
    return {
      consultar: false,
      ambiguedadReal: true,
      motivo: 'gemini_deshabilitado',
      razonAmbiguedad
    };
  }

  if (!geminiDisponible) {
    return {
      consultar: false,
      ambiguedadReal: true,
      motivo: 'gemini_no_disponible',
      razonAmbiguedad
    };
  }

  if (Number(llamadasGeminiUsadas) >= Number(maxLlamadasGeminiMano)) {
    return {
      consultar: false,
      ambiguedadReal: true,
      motivo: 'cupo_gemini_agotado',
      razonAmbiguedad
    };
  }

  return {
    consultar: true,
    ambiguedadReal: true,
    motivo: razonAmbiguedad,
    razonAmbiguedad
  };
}

/**
 * Matriz de Decisión Final acumulativa de Nivel 6.
 */
function resolverMatrizDecisionN6({
  candidatas = [],
  contexto,
  paso1,
  paso2,
  paso3,
  paso4,
  paso6,
  cfgNivel6 = {}
}) {
  const cfg = resolverCfgNivel6({ nivel6: cfgNivel6 }, {});

  const mapaSim = new Map();
  const rankingSim = (paso2 && Array.isArray(paso2.ranking)) ? paso2.ranking : [];
  for (let i = 0; i < rankingSim.length; i++) {
    mapaSim.set(claveJugadaN4(rankingSim[i]), rankingSim[i]);
  }

  const mapaPaso1 = new Map();
  const rankingP1 = (paso1 && Array.isArray(paso1.ranking)) ? paso1.ranking : [];
  for (let i = 0; i < rankingP1.length; i++) {
    mapaPaso1.set(rankingP1[i].claveJugada, rankingP1[i]);
  }

  const mapaPaso4 = new Map();
  const rankingP4 = (paso4 && Array.isArray(paso4.ranking)) ? paso4.ranking : [];
  for (let i = 0; i < rankingP4.length; i++) {
    mapaPaso4.set(rankingP4[i].claveJugada, rankingP4[i]);
  }

  const mapaPaso6 = new Map();
  const rankingP6 = (paso6 && Array.isArray(paso6.ranking)) ? paso6.ranking : [];
  for (let i = 0; i < rankingP6.length; i++) {
    mapaPaso6.set(rankingP6[i].claveJugada, rankingP6[i]);
  }

  const etiquetaSim = etiquetaFuenteSimulacion(
    paso2 && paso2.fuenteSimulacion,
    Boolean(paso2 && paso2.esExacto)
  );

  const votos = [];
  if (paso1 && paso1.claveJugada) {
    votos.push({ paso: 'paso1', etiqueta: 'Estadística', clave: paso1.claveJugada });
  }
  if (paso2 && paso2.ok && paso2.claveJugada) {
    votos.push({ paso: 'paso2', etiqueta: etiquetaSim, clave: paso2.claveJugada });
  }
  if (paso3 && paso3.ok && paso3.claveJugada) {
    votos.push({ paso: 'paso3', etiqueta: 'Gemini N6', clave: paso3.claveJugada });
  }
  if (paso4 && paso4.claveJugada) {
    votos.push({ paso: 'paso4', etiqueta: 'Cooperativa', clave: paso4.claveJugada });
  }
  if (paso6 && paso6.claveJugada) {
    votos.push({ paso: 'paso6', etiqueta: 'Táctico N6', clave: paso6.claveJugada });
  }

  const tieneSim = Boolean(paso2 && paso2.ok && rankingSim.length > 0);
  const tieneGem = Boolean(paso3 && paso3.ok && paso3.claveJugada);
  const tieneCoop = rankingP4.length > 0;
  const tieneEst = rankingP1.length > 0;
  const tieneN6 = rankingP6.length > 0;

  const faseUtilidad = determinarFaseUtilidadN6(contexto, cfg);
  const { pesosBase, pesosAplicados } = calcularPesosEfectivosN6(faseUtilidad, cfg, {
    tieneSim,
    tieneN6,
    tieneGem,
    tieneCoop,
    tieneEst
  });

  const clavesCandidatas = candidatas.map((c) => claveJugadaN4(c));
  const valsP1 = new Map();
  const valsP4 = new Map();
  const valsP6 = new Map();
  for (let i = 0; i < candidatas.length; i++) {
    const clave = clavesCandidatas[i];
    valsP1.set(clave, mapaPaso1.get(clave) ? Number(mapaPaso1.get(clave).puntaje) || 0 : 0);
    valsP4.set(clave, mapaPaso4.get(clave) ? Number(mapaPaso4.get(clave).puntaje) || 0 : 0);
    valsP6.set(clave, mapaPaso6.get(clave) ? Number(mapaPaso6.get(clave).puntaje) || 0 : 0);
  }
  const mapaUEst = normalizarMinMaxValores(valsP1, clavesCandidatas);
  const mapaUCoop = normalizarMinMaxValores(valsP4, clavesCandidatas);
  const mapaUN6 = normalizarMinMaxValores(valsP6, clavesCandidatas);

  const confianzaGem = tieneGem
    ? limitarRango(Number(paso3.respuesta && paso3.respuesta.confianza) || 0.72, 0, 1)
    : 0;

  const filas = [];
  for (let i = 0; i < candidatas.length; i++) {
    const cand = candidatas[i];
    const clave = clavesCandidatas[i];
    const votosCand = votos.filter((v) => v.clave === clave);
    const itemSim = mapaSim.get(clave) || null;
    const itemP1 = mapaPaso1.get(clave) || null;
    const itemP4 = mapaPaso4.get(clave) || null;
    const itemP6 = mapaPaso6.get(clave) || null;

    const winRateMc = itemSim ? Number(itemSim.winRatePct) || 0 : 0;
    const difPuntosPromMc = itemSim && typeof itemSim.difPuntosProm === 'number'
      ? itemSim.difPuntosProm
      : null;
    const probCierre100Pct = itemSim && typeof itemSim.probCierre100Pct === 'number'
      ? itemSim.probCierre100Pct
      : null;
    const bonoBloqueo = itemP4 && typeof itemP4.bonoBloqueo === 'number'
      ? itemP4.bonoBloqueo
      : calcularBonoBloqueoN4(cand, contexto, cfg).bono;
    const puntajeTacticoN6 = itemP6 ? Number(itemP6.puntaje) || 0 : 0;

    const uSim = tieneSim ? calcularUtilidadSimulacion(itemSim, cfg) : null;
    const uN6 = tieneN6 ? (mapaUN6.get(clave) ?? 50) : null;
    const uGem = tieneGem
      ? (clave === paso3.claveJugada ? Number((confianzaGem * 100).toFixed(2)) : 0)
      : null;
    const uCoop = mapaUCoop.get(clave) ?? 50;
    const uEst = mapaUEst.get(clave) ?? 50;

    const utilidadFinal = Number(
      (
        pesosAplicados.sim * (uSim !== null ? uSim : 0) +
        pesosAplicados.n6 * (uN6 !== null ? uN6 : 0) +
        pesosAplicados.gem * (uGem !== null ? uGem : 0) +
        pesosAplicados.coop * uCoop +
        pesosAplicados.est * uEst
      ).toFixed(2)
    );

    filas.push({
      candidata: cand,
      claveJugada: clave,
      tile: { left: cand.tile.left, right: cand.tile.right },
      extreme: cand.extreme,
      votosPor: votosCand.map((v) => v.paso),
      votosEtiquetas: votosCand.map((v) => v.etiqueta),
      totalVotos: votosCand.length,
      winRateMc,
      difPuntosPromMc,
      probCierre100Pct,
      bonoBloqueo,
      puntajeEstadistico: itemP1 ? itemP1.puntaje : 0,
      puntajeCooperativo: itemP4 ? itemP4.puntaje : 0,
      puntajeTacticoN6,
      uSim,
      uN6,
      uGem,
      uCoop,
      uEst,
      utilidadFinal,
      riesgoRivalUnaFicha: evaluarRiesgoRivalUnaFicha(cand, contexto),
      pipsDescargados: sumarPips(cand.tile)
    });
  }

  const solverExactoDomina = solverExactoTieneGanadorClaro(paso2, cfg);
  const filaConsenso = filas.find((f) => f.totalVotos >= 3) || null;
  const geminiFallo = Boolean(paso3 && paso3.consultado && !paso3.ok);

  let ganadora = null;
  let tipoResolucion = '';
  let origen = '';
  let reglaAplicada = '';
  let salvaguardaConsensoActivada = false;

  if (solverExactoDomina) {
    ganadora = filas.find((f) => f.claveJugada === paso2.claveJugada) || filas[0];
    tipoResolucion = 'solver_exacto_dominante';
    origen = 'n6_solver_exacto';
    const difTxt = typeof ganadora.difPuntosPromMc === 'number'
      ? `, ${ganadora.difPuntosPromMc >= 0 ? '+' : ''}${ganadora.difPuntosPromMc} pts`
      : '';
    reglaAplicada = `Solución exacta N6 (${etiquetaSim}: ${ganadora.winRateMc}%${difTxt})`;
  } else if (filaConsenso) {
    let alternativaSuperiorPuntos = null;
    if (tieneSim && typeof filaConsenso.difPuntosPromMc === 'number') {
      const mejoresEnPuntos = filas.filter(
        (otra) =>
          otra.claveJugada !== filaConsenso.claveJugada &&
          typeof otra.difPuntosPromMc === 'number' &&
          Math.abs(otra.winRateMc - filaConsenso.winRateMc) <= cfg.umbralEmpateWinRateConsensoPct &&
          (otra.difPuntosPromMc - filaConsenso.difPuntosPromMc) >= cfg.umbralVentajaPuntosConsenso
      );
      if (mejoresEnPuntos.length > 0) {
        mejoresEnPuntos.sort((a, b) => {
          if (b.difPuntosPromMc !== a.difPuntosPromMc) return b.difPuntosPromMc - a.difPuntosPromMc;
          if (b.utilidadFinal !== a.utilidadFinal) return b.utilidadFinal - a.utilidadFinal;
          if (b.puntajeTacticoN6 !== a.puntajeTacticoN6) return b.puntajeTacticoN6 - a.puntajeTacticoN6;
          return b.pipsDescargados - a.pipsDescargados;
        });
        alternativaSuperiorPuntos = mejoresEnPuntos[0];
      }
    }

    if (alternativaSuperiorPuntos) {
      ganadora = alternativaSuperiorPuntos;
      salvaguardaConsensoActivada = true;
      tipoResolucion = 'salvaguarda_consenso_puntos';
      origen = 'n6_utilidad_tactica';
      reglaAplicada = `Salvaguarda de consenso N6: empate en Win% (${ganadora.winRateMc}% vs ${filaConsenso.winRateMc}%) con ventaja de puntos (+${(ganadora.difPuntosPromMc - filaConsenso.difPuntosPromMc).toFixed(1)} pts)`;
    } else {
      ganadora = filaConsenso;
      tipoResolucion = `consenso_${filaConsenso.totalVotos}_de_${votos.length}`;
      origen = 'n6_consenso';
      reglaAplicada = `Consenso estricto N6 (${filaConsenso.totalVotos}/${votos.length} votos: ${filaConsenso.votosEtiquetas.join(' + ')})`;
    }
  } else if (tieneSim) {
    const porUtilidad = [...filas].sort((a, b) => {
      if (b.utilidadFinal !== a.utilidadFinal) return b.utilidadFinal - a.utilidadFinal;
      if (b.puntajeTacticoN6 !== a.puntajeTacticoN6) return b.puntajeTacticoN6 - a.puntajeTacticoN6;
      return b.claveJugada.localeCompare(a.claveJugada);
    });
    const topeUtilidad = porUtilidad[0].utilidadFinal;
    const grupoEmpate = porUtilidad.filter(
      (f) => (topeUtilidad - f.utilidadFinal) < cfg.umbralEmpateUtilidad
    );

    if (grupoEmpate.length > 1) {
      grupoEmpate.sort((a, b) => {
        const difA = typeof a.difPuntosPromMc === 'number' ? a.difPuntosPromMc : -Infinity;
        const difB = typeof b.difPuntosPromMc === 'number' ? b.difPuntosPromMc : -Infinity;
        if (difB !== difA) return difB - difA;
        if (a.riesgoRivalUnaFicha !== b.riesgoRivalUnaFicha) {
          return a.riesgoRivalUnaFicha - b.riesgoRivalUnaFicha;
        }
        if (b.puntajeTacticoN6 !== a.puntajeTacticoN6) return b.puntajeTacticoN6 - a.puntajeTacticoN6;
        if (b.pipsDescargados !== a.pipsDescargados) return b.pipsDescargados - a.pipsDescargados;
        return b.claveJugada.localeCompare(a.claveJugada);
      });
    }

    ganadora = grupoEmpate[0];
    tipoResolucion = geminiFallo
      ? 'utilidad_tactica_fallback_gemini'
      : 'utilidad_tactica_n6';
    origen = geminiFallo ? 'n6_fallback_local' : 'n6_utilidad_tactica';
    const sufijoFallback = geminiFallo ? ` tras fallback de Gemini (${paso3.error || 'error'})` : '';
    const difTxt = typeof ganadora.difPuntosPromMc === 'number'
      ? `, ${ganadora.difPuntosPromMc >= 0 ? '+' : ''}${ganadora.difPuntosPromMc} pts`
      : '';
    reglaAplicada = `Utilidad Normalizada N6 [${faseUtilidad}] (U=${ganadora.utilidadFinal}, ${etiquetaSim} ${ganadora.winRateMc}%${difTxt})${sufijoFallback}`;
  } else {
    filas.sort((a, b) => {
      if (b.utilidadFinal !== a.utilidadFinal) return b.utilidadFinal - a.utilidadFinal;
      if (b.puntajeTacticoN6 !== a.puntajeTacticoN6) return b.puntajeTacticoN6 - a.puntajeTacticoN6;
      if (b.totalVotos !== a.totalVotos) return b.totalVotos - a.totalVotos;
      return b.claveJugada.localeCompare(a.claveJugada);
    });
    ganadora = filas[0];
    tipoResolucion = 'fallback_local_sin_sim';
    origen = 'n6_fallback_local';
    reglaAplicada = `Fallback local N6 (sin simulación): Utilidad [${faseUtilidad}]=${ganadora.utilidadFinal}`;
  }

  const tablaOrdenada = [...filas].sort((a, b) => {
    if (a.claveJugada === ganadora.claveJugada) return -1;
    if (b.claveJugada === ganadora.claveJugada) return 1;
    if (b.utilidadFinal !== a.utilidadFinal) return b.utilidadFinal - a.utilidadFinal;
    if (b.totalVotos !== a.totalVotos) return b.totalVotos - a.totalVotos;
    return b.puntajeTacticoN6 - a.puntajeTacticoN6;
  });

  return {
    ganadora,
    tipoResolucion,
    origen,
    reglaAplicada,
    faseUtilidad,
    pesosBase,
    pesosAplicados,
    salvaguardaConsensoActivada,
    totalVotantes: votos.length,
    votosGanadora: ganadora ? ganadora.totalVotos : 0,
    tablaDecision: tablaOrdenada.map((f) => ({
      claveJugada: f.claveJugada,
      tile: f.tile,
      extreme: f.extreme,
      votosPor: f.votosPor,
      votosEtiquetas: f.votosEtiquetas,
      totalVotos: f.totalVotos,
      winRateMc: f.winRateMc,
      difPuntosPromMc: f.difPuntosPromMc,
      probCierre100Pct: f.probCierre100Pct,
      bonoBloqueo: f.bonoBloqueo,
      puntajeEstadistico: f.puntajeEstadistico,
      puntajeCooperativo: f.puntajeCooperativo,
      puntajeTacticoN6: f.puntajeTacticoN6,
      uSim: f.uSim,
      uN6: f.uN6,
      uGem: f.uGem,
      uCoop: f.uCoop,
      uEst: f.uEst,
      utilidadFinal: f.utilidadFinal,
      riesgoRivalUnaFicha: f.riesgoRivalUnaFicha,
      esGanadora: f.claveJugada === ganadora.claveJugada
    }))
  };
}

/**
 * Orquestador principal limpio y acumulativo de Nivel 6 (`N6: Leyenda`).
 */
async function decidirNivel6({
  contexto,
  candidatas,
  config = {},
  perfil = {},
  inicio = Date.now(),
  reglaSalidaId = null,
  evaluarMCFn = evaluarOpcionesMonteCarlo,
  evaluarPimcSolverFn = evaluarPimcSolverAsync,
  consultarGeminiNivel6Fn = undefined
}) {
  const listaCandidatas = Array.isArray(candidatas) && candidatas.length > 0
    ? candidatas
    : (contexto && contexto.candidatas) || [];

  if (listaCandidatas.length === 0) {
    return {
      tile: null,
      extreme: null,
      pasar: true,
      decisionMeta: {
        nivel: 6,
        origen: 'sin_jugadas',
        reglaId: reglaSalidaId,
        motivo: 'Sin jugadas legales disponibles.',
        tiempoMs: Date.now() - inicio,
        rankingMC: [],
        respuestaGemini: null,
        vetadasTranca: contexto ? contexto.vetadasTranca.length : 0,
        usoGemini: false,
        matrizNivel6: null,
        presionPuntos: contexto ? contexto.presionPuntos || null : null,
        rolMano: contexto ? contexto.rolMano : null,
        alertaRivalUnaFicha: contexto ? contexto.alertaRivalUnaFicha : null,
        creenciasResumen: construirCreenciasResumen(contexto)
      }
    };
  }

  const cfgN6 = resolverCfgNivel6(config, perfil);
  const cfgMC = (config && config.monteCarlo) || {};
  const cfgGemini = (config && config.gemini) || {};
  const cfgSolver = (config && config.solverFinales) || {};
  const deadlineLocalMs = inicio + Math.min(cfgN6.timeoutTotalMs, 1450);

  // Paso 1 (heredado de N4): Estadística Básica
  const resPaso1 = evaluarEstadisticaBasicaN4(contexto, listaCandidatas);

  // Paso 4 (heredado de N4): Heurística Cooperativa sobre Capa A Sudoku + `+`
  const resPaso4 = evaluarHeuristicaCooperativaN4(contexto, listaCandidatas, cfgN6);

  // Paso 6 (local N6): N5 + horizonte 4-ply + presión 168 pips / Sudoku
  const restantePara4Ply = Math.max(15, Math.min(cfgN6.timeout4PlyMs, deadlineLocalMs - Date.now() - 80));
  const resPaso6 = evaluarTacticaNivel6(
    contexto,
    listaCandidatas,
    { ...cfgN6.base6, timeout4PlyMs: restantePara4Ply },
    cfgN6.base5
  );

  // Paso 2: PIMC-Solver (<= 14 ocultas o 1 mundo Sudoku) o Monte Carlo filtrado (> 14 ocultas)
  const totalOcultas = Array.isArray(contexto && contexto.fichasOcultas)
    ? contexto.fichasOcultas.length
    : 99;
  const mundosValidosCapaA =
    contexto && contexto.creencias && typeof contexto.creencias.mundosValidosCapaA === 'number'
      ? contexto.creencias.mundosValidosCapaA
      : null;

  const intentarPimc =
    perfil.usarSolverFinales !== false &&
    !contexto.esTableroVacio &&
    (totalOcultas <= cfgN6.maxFichasOcultasPimcSolver || mundosValidosCapaA === 1) &&
    typeof evaluarPimcSolverFn === 'function';

  let resultadoSim = null;
  let fuenteSimulacion = 'monte_carlo';
  let resumenSolverFinales = null;
  const restanteLocalMs = Math.max(50, deadlineLocalMs - Date.now());

  if (intentarPimc) {
    const timeoutPimc = Math.max(50, Math.min(cfgN6.timeoutPimcSolverMs, restanteLocalMs));
    const resPimc = await evaluarPimcSolverFn(contexto, listaCandidatas, {
      ...cfgSolver,
      maxFichasOcultas: cfgN6.maxFichasOcultasPimcSolver,
      maxFichasOcultasSolverPuro: cfgN6.maxFichasOcultasSolverPuro,
      maxMundosPimc: cfgN6.maxMundosPimc,
      timeoutMs: timeoutPimc,
      loteNodosSetImmediate: cfgN6.loteNodosSetImmediate,
      rng: perfil.rng
    });
    if (resPimc && resPimc.ok && Array.isArray(resPimc.ranking) && resPimc.ranking.length > 0) {
      resultadoSim = resPimc;
      fuenteSimulacion = resPimc.modoSolver || resPimc.fuente || 'pimc_solver';
      resumenSolverFinales = {
        modoSolver: fuenteSimulacion,
        esExacto: Boolean(resPimc.esExacto),
        mundosEvaluados: resPimc.mundosEvaluados || 0,
        totalMundosEnumerados: resPimc.totalMundosEnumerados || resPimc.mundosEvaluados || 0,
        totalFichasOcultas: resPimc.totalFichasOcultas || totalOcultas,
        probCierre100Pct: resPimc.probCierre100Pct || 0,
        profundidadPromedio: resPimc.profundidadPromedio || 0,
        nodosEvaluados: resPimc.nodosEvaluados || 0,
        tiempoMs: resPimc.tiempoMs || 0,
        timeoutAlcanzado: Boolean(resPimc.timeoutAlcanzado)
      };
    }
  }

  if (!resultadoSim) {
    const restanteMcMs = Math.max(50, Math.min(cfgN6.timeoutMcMs, deadlineLocalMs - Date.now()));
    resultadoSim = await evaluarMCFn(contexto, listaCandidatas, {
      playoutsPorOpcion: cfgN6.playouts,
      timeoutMs: restanteMcMs,
      maxReintentosDeterminizacion: cfgMC.maxReintentosDeterminizacion || 50,
      maxTurnosPlayout: cfgMC.maxTurnosPlayout || 60,
      loteSetImmediate: cfgN6.loteSetImmediate,
      rng: perfil.rng
    });
    fuenteSimulacion = 'monte_carlo';
  }

  const simOk = Boolean(
    resultadoSim &&
    resultadoSim.ok &&
    Array.isArray(resultadoSim.ranking) &&
    resultadoSim.ranking.length > 0
  );
  const rankingFormateado = simOk ? formatearRankingSimN6(resultadoSim.ranking) : [];
  const mejorSim = simOk ? resultadoSim.ranking[0] : null;
  const segundoSim = simOk && resultadoSim.ranking[1] ? resultadoSim.ranking[1] : null;
  const brechaMcPct = simOk
    ? (segundoSim ? Number((mejorSim.winRatePct - segundoSim.winRatePct).toFixed(1)) : 100)
    : 0;

  const etiquetaMotorSim = etiquetaFuenteSimulacion(
    fuenteSimulacion,
    Boolean(resumenSolverFinales && resumenSolverFinales.esExacto)
  );
  const unidadSim = fuenteSimulacion === 'monte_carlo' ? 'muestras' : 'mundos';

  const resPaso2 = {
    paso: 'paso2_simulacion_n6',
    fuenteSimulacion,
    esExacto: Boolean(resumenSolverFinales && resumenSolverFinales.esExacto),
    ok: simOk,
    jugada: mejorSim,
    claveJugada: mejorSim ? claveJugadaN4(mejorSim) : null,
    winRatePct: mejorSim ? mejorSim.winRatePct : null,
    difPuntosProm: mejorSim && typeof mejorSim.difPuntosProm === 'number' ? mejorSim.difPuntosProm : null,
    probCierre100Pct: mejorSim && typeof mejorSim.probCierre100Pct === 'number' ? mejorSim.probCierre100Pct : null,
    brechaMcPct,
    playouts: mejorSim ? mejorSim.playouts : 0,
    playoutsTotales: (resultadoSim && resultadoSim.playoutsTotales) || 0,
    tiempoMs: (resultadoSim && resultadoSim.tiempoMs) || 0,
    ranking: simOk ? resultadoSim.ranking : [],
    motivo: mejorSim
      ? `${etiquetaMotorSim} (${mejorSim.playouts} ${unidadSim}): ${formatearFichaCorta(mejorSim.tile)} con ${mejorSim.winRatePct}% victoria y ${mejorSim.difPuntosProm >= 0 ? '+' : ''}${mejorSim.difPuntosProm} pts (brecha ${brechaMcPct}%).`
      : `Simulación N6 sin muestras (${(resultadoSim && resultadoSim.motivoFallo) || 'timeout'}).`
  };

  // Compuerta selectiva -> Paso 3 (Gemini N6 independiente de MC/PIMC)
  const geminiFn = consultarGeminiNivel6Fn !== undefined
    ? consultarGeminiNivel6Fn
    : (estaGeminiDisponible() ? consultarGeminiNivel6 : null);

  const compuerta = requiereGeminiNivel6({
    votoPaso1: resPaso1.claveJugada,
    votoPaso2: resPaso2.ok ? resPaso2.claveJugada : null,
    votoPaso4: resPaso4.claveJugada,
    votoPaso6: resPaso6.claveJugada,
    brechaMcPct,
    umbralAmbiguedadMcPct: cfgN6.umbralAmbiguedadMcPct,
    solverExactoResolvio: solverExactoTieneGanadorClaro(resPaso2, cfgN6),
    llamadasGeminiUsadas: Number(perfil.llamadasGeminiUsadas) || 0,
    maxLlamadasGeminiMano: cfgN6.maxLlamadasGeminiMano,
    permitirGemini: perfil.permitirGemini !== false,
    geminiDisponible: Boolean(geminiFn)
  });

  const resPaso3 = {
    paso: 'paso3_gemini_n6',
    consultado: false,
    ok: false,
    jugada: null,
    claveJugada: null,
    respuesta: null,
    error: null,
    httpStatus: 0,
    cuotaAgotada: false,
    tiempoMs: 0,
    consumioLlamada: false
  };

  if (compuerta.consultar && typeof geminiFn === 'function') {
    resPaso3.consultado = true;
    const opcionesGemini = formatearOpcionesSinSim(listaCandidatas);
    try {
      const rGem = await geminiFn(contexto, opcionesGemini, resPaso6.resumenParaGemini, {
        timeoutMs: cfgN6.timeoutGeminiMs,
        temperatura: typeof cfgGemini.temperaturaBot === 'number' ? cfgGemini.temperaturaBot : 0.15,
        maxTokens: 1200
      });

      resPaso3.tiempoMs = (rGem && rGem.tiempoMs) || 0;
      resPaso3.consumioLlamada = Boolean(rGem && rGem.consumioLlamada);

      if (rGem && rGem.ok && rGem.jugadaValida) {
        resPaso3.ok = true;
        resPaso3.jugada = rGem.jugadaValida;
        resPaso3.claveJugada = claveJugadaN4(rGem.jugadaValida);
        resPaso3.respuesta = rGem.respuesta || null;
      } else {
        resPaso3.error = (rGem && rGem.error) || 'Sin respuesta válida de Gemini N6';
        resPaso3.httpStatus = (rGem && rGem.httpStatus) || 0;
        resPaso3.cuotaAgotada = Boolean(
          rGem && (
            rGem.cuotaAgotada ||
            Number(rGem.httpStatus) === 429 ||
            /\b429\b|RESOURCE_EXHAUSTED/i.test(String(rGem.error || ''))
          )
        );
      }
    } catch (err) {
      resPaso3.error = (err && err.message) || 'Error inesperado en Gemini N6';
      resPaso3.httpStatus = (err && err.httpStatus) || 0;
      resPaso3.cuotaAgotada = Boolean(
        err && (
          Number(err.httpStatus) === 429 ||
          /\b429\b|RESOURCE_EXHAUSTED/i.test(String(err.message || ''))
        )
      );
    }
  }

  // Matriz Final N6
  const resolucion = resolverMatrizDecisionN6({
    candidatas: listaCandidatas,
    contexto,
    paso1: resPaso1,
    paso2: resPaso2,
    paso3: resPaso3,
    paso4: resPaso4,
    paso6: resPaso6,
    cfgNivel6: cfgN6
  });

  const ganadora = resolucion.ganadora;

  const matrizNivel6 = {
    tipoResolucion: resolucion.tipoResolucion,
    totalVotantes: resolucion.totalVotantes,
    votosGanadora: resolucion.votosGanadora,
    reglaAplicada: resolucion.reglaAplicada,
    fuenteSimulacion,
    lecturaRelativa: resPaso6.lecturaRelativa,
    planTrancaResumen: resPaso6.planTrancaResumen,
    presionResumen: resPaso6.presionResumen,
    tiempo4PlyMs: resPaso6.tiempo4PlyMs,
    utilidadNormalizada: {
      fase: resolucion.faseUtilidad,
      pesosBase: resolucion.pesosBase,
      pesosAplicados: resolucion.pesosAplicados,
      fuenteSimulacion,
      salvaguardaConsensoActivada: resolucion.salvaguardaConsensoActivada
    },
    gemini: {
      requerido: compuerta.consultar,
      consultado: resPaso3.consultado,
      omitidoPorConsensoLocal: compuerta.motivo === 'consenso_local_4_de_4',
      omitidoPorMayoriaN6: compuerta.motivo === 'mayoria_local_n6_clara',
      omitidoPorSolverExacto: compuerta.motivo === 'resuelto_solver_exacto',
      motivoCompuerta: compuerta.motivo,
      ok: resPaso3.ok,
      error: resPaso3.error,
      cuotaAgotada: resPaso3.cuotaAgotada,
      tiempoMs: resPaso3.tiempoMs
    },
    pasos: {
      paso1: {
        nombre: 'Estadística Básica',
        tile: resPaso1.jugada ? { left: resPaso1.jugada.tile.left, right: resPaso1.jugada.tile.right } : null,
        extreme: resPaso1.jugada ? resPaso1.jugada.extreme : null,
        claveJugada: resPaso1.claveJugada,
        puntaje: resPaso1.puntaje,
        motivo: resPaso1.motivo
      },
      paso2: {
        nombre: etiquetaMotorSim,
        fuenteSimulacion,
        esExacto: resPaso2.esExacto,
        ok: resPaso2.ok,
        tile: resPaso2.jugada ? { left: resPaso2.jugada.tile.left, right: resPaso2.jugada.tile.right } : null,
        extreme: resPaso2.jugada ? resPaso2.jugada.extreme : null,
        claveJugada: resPaso2.claveJugada,
        winRatePct: resPaso2.winRatePct,
        difPuntosProm: resPaso2.difPuntosProm,
        probCierre100Pct: resPaso2.probCierre100Pct,
        brechaMcPct: resPaso2.brechaMcPct,
        playouts: resPaso2.playouts,
        motivo: resPaso2.motivo
      },
      paso3: {
        nombre: 'Gemini API N6',
        consultado: resPaso3.consultado,
        ok: resPaso3.ok,
        tile: resPaso3.jugada ? { left: resPaso3.jugada.tile.left, right: resPaso3.jugada.tile.right } : null,
        extreme: resPaso3.jugada ? resPaso3.jugada.extreme : null,
        claveJugada: resPaso3.claveJugada,
        confianza: resPaso3.respuesta ? resPaso3.respuesta.confianza : null,
        motivo: resPaso3.respuesta
          ? resPaso3.respuesta.motivoPrincipal
          : (resPaso3.consultado
            ? `Fallback local: ${resPaso3.error || 'sin respuesta'}.`
            : `Omitido (${compuerta.motivo}).`),
        error: resPaso3.error
      },
      paso4: {
        nombre: 'Heurística Cooperativa',
        tile: resPaso4.jugada ? { left: resPaso4.jugada.tile.left, right: resPaso4.jugada.tile.right } : null,
        extreme: resPaso4.jugada ? resPaso4.jugada.extreme : null,
        claveJugada: resPaso4.claveJugada,
        puntaje: resPaso4.puntaje,
        bonoBloqueo: resPaso4.bonoBloqueo,
        juegoAvanzado: resPaso4.juegoAvanzado,
        enDesventaja: resPaso4.enDesventaja,
        motivo: resPaso4.motivo
      },
      paso6: {
        nombre: 'Táctico N6 (4-ply + Presión/Sudoku)',
        tile: resPaso6.jugada ? { left: resPaso6.jugada.tile.left, right: resPaso6.jugada.tile.right } : null,
        extreme: resPaso6.jugada ? resPaso6.jugada.extreme : null,
        claveJugada: resPaso6.claveJugada,
        puntaje: resPaso6.puntaje,
        presionResumen: resPaso6.presionResumen,
        motivo: resPaso6.motivo
      }
    },
    tablaDecision: resolucion.tablaDecision
  };

  const motivoFinal = `Nivel 6 (${resolucion.reglaAplicada}): ${formatearFichaCorta(ganadora.tile)} por ${ganadora.extreme}.`;

  return {
    tile: { left: ganadora.tile.left, right: ganadora.tile.right },
    extreme: ganadora.extreme,
    pasar: false,
    decisionMeta: {
      nivel: 6,
      origen: resolucion.origen,
      fuenteSimulacion,
      reglaId: reglaSalidaId,
      motivo: motivoFinal,
      tiempoMs: Date.now() - inicio,
      tiempoMcMs: resPaso2.tiempoMs,
      tiempoGeminiMs: resPaso3.tiempoMs,
      playoutsTotales: resPaso2.playoutsTotales,
      brechaMcPct,
      rankingMC: rankingFormateado,
      respuestaGemini: resPaso3.ok ? resPaso3.respuesta : null,
      vetadasTranca: contexto.vetadasTranca.length,
      usoGemini: resPaso3.consumioLlamada,
      geminiCuotaAgotada: resPaso3.cuotaAgotada,
      geminiError: resPaso3.error,
      matrizNivel6,
      solverFinales: resumenSolverFinales,
      presionPuntos: contexto.presionPuntos || null,
      rolMano: contexto.rolMano || null,
      alertaRivalUnaFicha: contexto.alertaRivalUnaFicha || null,
      creenciasResumen: construirCreenciasResumen(contexto)
    }
  };
}

module.exports = {
  DEFAULTS_ORQUESTADOR_N6,
  resolverCfgNivel6,
  requiereGeminiNivel6,
  resolverMatrizDecisionN6,
  decidirNivel6
};
