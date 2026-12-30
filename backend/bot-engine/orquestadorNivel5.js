'use strict';

/**
 * OrquestadorNivel5 — Sistema de decisión acumulativo exclusivo de Nivel 5 (`N5 ⊃ N4`).
 *
 * Hereda íntegramente Pasos 1, 2 (Solver Exacto α-β <= 7 ocultas / MC 150 playouts)
 * y 4 de Nivel 4, alimentados con creencias Capa A/B extendidas por señal `+`, y suma:
 * - Paso 5 (local): `evaluarTacticaNivel5` (2-ply rival+compañero, lectura relativa, tranca proactiva).
 * - Paso 3 (Gemini N5 independiente de MC): recibe historial `+` y resumen 2-ply.
 * - Matriz de Decisión Final N5: consenso estricto (>= 3 votos) con salvaguarda de puntos
 *   o Utilidad Normalizada por Fase (`inicio | desarrollo | final`) con peso `uN5`.
 */

const { claveFicha, sumarPips } = require('./memoriaPublica');
const {
  DEFAULTS_N4,
  claveJugadaN4,
  evaluarEstadisticaBasicaN4,
  evaluarHeuristicaCooperativaN4,
  calcularBonoBloqueoN4
} = require('./evaluadorNivel4');
const {
  DEFAULTS_N5,
  evaluarTacticaNivel5
} = require('./evaluadorNivel5');
const { evaluarOpcionesMonteCarlo } = require('./monteCarlo');
const { evaluarSolverFinales, SOLVER_DEFECTO } = require('./solverFinales');
const { consultarGeminiNivel5, estaGeminiDisponible } = require('./geminiStrategist');

const PESOS_FASE_N5_DEFECTO = Object.freeze({
  inicio: Object.freeze({ sim: 0.32, n5: 0.22, gem: 0.20, coop: 0.16, est: 0.10 }),
  desarrollo: Object.freeze({ sim: 0.36, n5: 0.24, gem: 0.22, coop: 0.14, est: 0.04 }),
  final: Object.freeze({ sim: 0.46, n5: 0.22, gem: 0.18, coop: 0.12, est: 0.02 })
});

const DEFAULTS_ORQUESTADOR_N5 = Object.freeze({
  playouts: 150,
  timeoutMcMs: 1500,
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
  maxRespuestasRival2Ply: DEFAULTS_N5.maxRespuestasRival2Ply,
  maxRespuestasCompanero2Ply: DEFAULTS_N5.maxRespuestasCompanero2Ply,
  umbralVentajaTrancaProactiva: DEFAULTS_N5.umbralVentajaTrancaProactiva,
  umbralRiesgoTrancaRival: DEFAULTS_N5.umbralRiesgoTrancaRival,
  peso2Ply: DEFAULTS_N5.peso2Ply,
  pesoLecturaRelativa: DEFAULTS_N5.pesoLecturaRelativa,
  pesoPlanTranca: DEFAULTS_N5.pesoPlanTranca,
  umbralSalidaLibreFuerte: DEFAULTS_N5.umbralSalidaLibreFuerte,
  pesosFase: PESOS_FASE_N5_DEFECTO
});

function resolverCfgNivel5(config = {}, perfil = {}) {
  const base4 = (config && config.nivel4) || {};
  const base5 = (config && config.nivel5) || {};
  const pesosFaseCfg = base5.pesosFase || {};

  const pesosFase = {
    inicio: { ...PESOS_FASE_N5_DEFECTO.inicio, ...(pesosFaseCfg.inicio || {}) },
    desarrollo: { ...PESOS_FASE_N5_DEFECTO.desarrollo, ...(pesosFaseCfg.desarrollo || {}) },
    final: { ...PESOS_FASE_N5_DEFECTO.final, ...(pesosFaseCfg.final || {}) }
  };

  return {
    playouts: typeof perfil.playoutsPorOpcion === 'number'
      ? perfil.playoutsPorOpcion
      : (typeof base5.playouts === 'number'
        ? base5.playouts
        : (typeof base4.playouts === 'number' ? base4.playouts : DEFAULTS_ORQUESTADOR_N5.playouts)),
    timeoutMcMs: typeof perfil.timeoutMcMs === 'number'
      ? perfil.timeoutMcMs
      : (typeof base5.timeoutMcMs === 'number'
        ? base5.timeoutMcMs
        : (typeof base4.timeoutMcMs === 'number' ? base4.timeoutMcMs : DEFAULTS_ORQUESTADOR_N5.timeoutMcMs)),
    umbralAmbiguedadMcPct: typeof perfil.umbralAmbiguedadMcPct === 'number'
      ? perfil.umbralAmbiguedadMcPct
      : (typeof base5.umbralAmbiguedadMcPct === 'number'
        ? base5.umbralAmbiguedadMcPct
        : DEFAULTS_ORQUESTADOR_N5.umbralAmbiguedadMcPct),
    maxLlamadasGeminiMano: typeof perfil.maxLlamadasPorMano === 'number'
      ? perfil.maxLlamadasPorMano
      : (typeof base5.maxLlamadasGeminiMano === 'number'
        ? base5.maxLlamadasGeminiMano
        : DEFAULTS_ORQUESTADOR_N5.maxLlamadasGeminiMano),
    timeoutGeminiMs: typeof perfil.timeoutGeminiMs === 'number'
      ? perfil.timeoutGeminiMs
      : (typeof base5.timeoutGeminiMs === 'number'
        ? base5.timeoutGeminiMs
        : DEFAULTS_ORQUESTADOR_N5.timeoutGeminiMs),
    bonoBloqueoMax: typeof base4.bonoBloqueoMax === 'number'
      ? base4.bonoBloqueoMax
      : DEFAULTS_ORQUESTADOR_N5.bonoBloqueoMax,
    umbralJuegoAvanzadoMesa: typeof base4.umbralJuegoAvanzadoMesa === 'number'
      ? base4.umbralJuegoAvanzadoMesa
      : DEFAULTS_ORQUESTADOR_N5.umbralJuegoAvanzadoMesa,
    umbralJuegoAvanzadoMano: typeof base4.umbralJuegoAvanzadoMano === 'number'
      ? base4.umbralJuegoAvanzadoMano
      : DEFAULTS_ORQUESTADOR_N5.umbralJuegoAvanzadoMano,
    umbralDesventajaPips: typeof base4.umbralDesventajaPips === 'number'
      ? base4.umbralDesventajaPips
      : DEFAULTS_ORQUESTADOR_N5.umbralDesventajaPips,
    umbralInicioMesa: typeof base4.umbralInicioMesa === 'number'
      ? base4.umbralInicioMesa
      : DEFAULTS_ORQUESTADOR_N5.umbralInicioMesa,
    umbralFinalMesa: typeof base4.umbralFinalMesa === 'number'
      ? base4.umbralFinalMesa
      : DEFAULTS_ORQUESTADOR_N5.umbralFinalMesa,
    umbralFinalFichasJugador: typeof base4.umbralFinalFichasJugador === 'number'
      ? base4.umbralFinalFichasJugador
      : DEFAULTS_ORQUESTADOR_N5.umbralFinalFichasJugador,
    pesoWinRateSim: typeof base4.pesoWinRateSim === 'number'
      ? base4.pesoWinRateSim
      : DEFAULTS_ORQUESTADOR_N5.pesoWinRateSim,
    pesoDifPuntosSim: typeof base4.pesoDifPuntosSim === 'number'
      ? base4.pesoDifPuntosSim
      : DEFAULTS_ORQUESTADOR_N5.pesoDifPuntosSim,
    umbralEmpateWinRateConsensoPct: typeof base4.umbralEmpateWinRateConsensoPct === 'number'
      ? base4.umbralEmpateWinRateConsensoPct
      : DEFAULTS_ORQUESTADOR_N5.umbralEmpateWinRateConsensoPct,
    umbralVentajaPuntosConsenso: typeof base4.umbralVentajaPuntosConsenso === 'number'
      ? base4.umbralVentajaPuntosConsenso
      : DEFAULTS_ORQUESTADOR_N5.umbralVentajaPuntosConsenso,
    umbralEmpateUtilidad: typeof base4.umbralEmpateUtilidad === 'number'
      ? base4.umbralEmpateUtilidad
      : DEFAULTS_ORQUESTADOR_N5.umbralEmpateUtilidad,
    maxRespuestasRival2Ply: typeof base5.maxRespuestasRival2Ply === 'number'
      ? base5.maxRespuestasRival2Ply
      : DEFAULTS_ORQUESTADOR_N5.maxRespuestasRival2Ply,
    maxRespuestasCompanero2Ply: typeof base5.maxRespuestasCompanero2Ply === 'number'
      ? base5.maxRespuestasCompanero2Ply
      : DEFAULTS_ORQUESTADOR_N5.maxRespuestasCompanero2Ply,
    umbralVentajaTrancaProactiva: typeof base5.umbralVentajaTrancaProactiva === 'number'
      ? base5.umbralVentajaTrancaProactiva
      : DEFAULTS_ORQUESTADOR_N5.umbralVentajaTrancaProactiva,
    umbralRiesgoTrancaRival: typeof base5.umbralRiesgoTrancaRival === 'number'
      ? base5.umbralRiesgoTrancaRival
      : DEFAULTS_ORQUESTADOR_N5.umbralRiesgoTrancaRival,
    peso2Ply: typeof base5.peso2Ply === 'number'
      ? base5.peso2Ply
      : DEFAULTS_ORQUESTADOR_N5.peso2Ply,
    pesoLecturaRelativa: typeof base5.pesoLecturaRelativa === 'number'
      ? base5.pesoLecturaRelativa
      : DEFAULTS_ORQUESTADOR_N5.pesoLecturaRelativa,
    pesoPlanTranca: typeof base5.pesoPlanTranca === 'number'
      ? base5.pesoPlanTranca
      : DEFAULTS_ORQUESTADOR_N5.pesoPlanTranca,
    umbralSalidaLibreFuerte: typeof base5.umbralSalidaLibreFuerte === 'number'
      ? base5.umbralSalidaLibreFuerte
      : DEFAULTS_ORQUESTADOR_N5.umbralSalidaLibreFuerte,
    pesosFase
  };
}

function limitarRango(valor, min, max) {
  if (!Number.isFinite(valor)) return min;
  if (valor < min) return min;
  if (valor > max) return max;
  return valor;
}

function determinarFaseUtilidadN5(contexto, cfgN5) {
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

  if (totalMesa >= cfgN5.umbralFinalMesa || minFichas <= cfgN5.umbralFinalFichasJugador) {
    return 'final';
  }
  if (totalMesa <= cfgN5.umbralInicioMesa) {
    return 'inicio';
  }
  return 'desarrollo';
}

function calcularPesosEfectivosN5(fase, cfgN5, disponibilidad) {
  const base = (cfgN5.pesosFase && cfgN5.pesosFase[fase]) || PESOS_FASE_N5_DEFECTO.desarrollo;
  const crudos = {
    sim: disponibilidad.tieneSim ? (Number(base.sim) || 0) : 0,
    n5: disponibilidad.tieneN5 ? (Number(base.n5) || 0) : 0,
    gem: disponibilidad.tieneGem ? (Number(base.gem) || 0) : 0,
    coop: disponibilidad.tieneCoop ? (Number(base.coop) || 0) : 0,
    est: disponibilidad.tieneEst ? (Number(base.est) || 0) : 0
  };
  const suma = crudos.sim + crudos.n5 + crudos.gem + crudos.coop + crudos.est;
  if (suma <= 0) {
    return {
      pesosBase: { ...base },
      pesosAplicados: { sim: 0, n5: 1, gem: 0, coop: 0, est: 0 }
    };
  }
  return {
    pesosBase: { ...base },
    pesosAplicados: {
      sim: Number((crudos.sim / suma).toFixed(4)),
      n5: Number((crudos.n5 / suma).toFixed(4)),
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

function calcularUtilidadSimulacion(itemMC, cfgN5) {
  if (!itemMC) return 0;
  const winRate = limitarRango(Number(itemMC.winRatePct) || 0, 0, 100);
  const normPts = normalizarPuntosSim(itemMC.difPuntosProm);
  const probCierre100 = typeof itemMC.probCierre100Pct === 'number'
    ? limitarRango(itemMC.probCierre100Pct, 0, 100)
    : 0;
  const bonoCierre100 = (probCierre100 / 100) * 8;
  const uSim =
    cfgN5.pesoWinRateSim * winRate +
    cfgN5.pesoDifPuntosSim * normPts +
    bonoCierre100;
  return Number(limitarRango(uSim, 0, 100).toFixed(2));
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
    totalDetectadas100: c.totalDetectadas100 || 0,
    fichasDetectadas100: c.fichasDetectadas100 || {},
    fallasExtendidas100: c.fallasExtendidas100 || {},
    resumenProbabilistico: c.resumenProbabilistico || null
  };
}

function formatearRankingMCN5(rankingMC) {
  return (rankingMC || []).map((item, idx) => ({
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

function formatearOpcionesSinMC(candidatas) {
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

/**
 * Compuerta selectiva de Gemini para Nivel 5.
 * - 4/4 locales de acuerdo -> omite Gemini (`consenso_local_4_de_4`).
 * - 3/4 con coincidencia entre Sim (Paso 2) y Táctico N5 (Paso 5) y margen >= umbral -> omite Gemini.
 * - Cualquier otra discrepancia o margen MC estrecho -> consulta Gemini N5 si hay cupo y disponibilidad.
 */
function requiereGeminiNivel5({
  votoPaso1 = null,
  votoPaso2 = null,
  votoPaso4 = null,
  votoPaso5 = null,
  brechaMcPct = 100,
  umbralAmbiguedadMcPct = DEFAULTS_ORQUESTADOR_N5.umbralAmbiguedadMcPct,
  llamadasGeminiUsadas = 0,
  maxLlamadasGeminiMano = DEFAULTS_ORQUESTADOR_N5.maxLlamadasGeminiMano,
  permitirGemini = true,
  geminiDisponible = false
} = {}) {
  const votosLocales = [
    { paso: 'paso1', clave: votoPaso1 },
    { paso: 'paso2', clave: votoPaso2 },
    { paso: 'paso4', clave: votoPaso4 },
    { paso: 'paso5', clave: votoPaso5 }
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

  if (votosLocales.length === 4 && maxVotos === 4) {
    return {
      consultar: false,
      ambiguedadReal: false,
      motivo: 'consenso_local_4_de_4'
    };
  }

  if (votosLocales.length === 3 && maxVotos === 3) {
    return {
      consultar: false,
      ambiguedadReal: false,
      motivo: 'consenso_local_4_de_4'
    };
  }

  let ambiguedadReal = true;
  let razonAmbiguedad = 'discrepancia_local_n5';

  if (votosLocales.length === 4 && maxVotos === 3) {
    const simYN5Coinciden = votoPaso2 === claveMayoria && votoPaso5 === claveMayoria;
    const margenClaro = Number(brechaMcPct) >= Number(umbralAmbiguedadMcPct);
    if (simYN5Coinciden && margenClaro) {
      return {
        consultar: false,
        ambiguedadReal: false,
        motivo: 'mayoria_local_n5_clara'
      };
    }
    razonAmbiguedad = simYN5Coinciden
      ? 'margen_mc_estrecho_3_vs_1'
      : 'discrepancia_sim_o_n5_3_vs_1';
  } else if (maxVotos === 2) {
    razonAmbiguedad = votoPaso2 !== votoPaso5
      ? 'discrepancia_sim_vs_n5'
      : 'empate_o_mayoria_debil_2';
  } else if (maxVotos === 1) {
    razonAmbiguedad = 'discrepancia_total_n5';
  }

  if (permitirGemini === false) {
    return {
      consultar: false,
      ambiguedadReal,
      motivo: 'gemini_deshabilitado',
      razonAmbiguedad
    };
  }

  if (!geminiDisponible) {
    return {
      consultar: false,
      ambiguedadReal,
      motivo: 'gemini_no_disponible',
      razonAmbiguedad
    };
  }

  if (Number(llamadasGeminiUsadas) >= Number(maxLlamadasGeminiMano)) {
    return {
      consultar: false,
      ambiguedadReal,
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
 * Matriz de Decisión Final acumulativa de Nivel 5.
 * - Consenso estricto (>= 3 votos) con salvaguarda de puntos en empates de Win%.
 * - En discrepancia: Utilidad Normalizada por Fase combinando uSim, uN5, uGem, uCoop, uEst.
 */
function resolverMatrizDecisionN5({
  candidatas = [],
  contexto,
  paso1,
  paso2,
  paso3,
  paso4,
  paso5,
  cfgNivel5 = {}
}) {
  const cfg = resolverCfgNivel5({ nivel5: cfgNivel5 }, {});

  const mapaMC = new Map();
  const rankingMC = (paso2 && Array.isArray(paso2.ranking)) ? paso2.ranking : [];
  for (let i = 0; i < rankingMC.length; i++) {
    mapaMC.set(claveJugadaN4(rankingMC[i]), rankingMC[i]);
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

  const mapaPaso5 = new Map();
  const rankingP5 = (paso5 && Array.isArray(paso5.ranking)) ? paso5.ranking : [];
  for (let i = 0; i < rankingP5.length; i++) {
    mapaPaso5.set(rankingP5[i].claveJugada, rankingP5[i]);
  }

  const etiquetaSim = paso2 && paso2.fuenteSimulacion === 'solver_exacto'
    ? 'Solver α-β'
    : 'Monte Carlo';

  const votos = [];
  if (paso1 && paso1.claveJugada) {
    votos.push({ paso: 'paso1', etiqueta: 'Estadística', clave: paso1.claveJugada });
  }
  if (paso2 && paso2.ok && paso2.claveJugada) {
    votos.push({ paso: 'paso2', etiqueta: etiquetaSim, clave: paso2.claveJugada });
  }
  if (paso3 && paso3.ok && paso3.claveJugada) {
    votos.push({ paso: 'paso3', etiqueta: 'Gemini N5', clave: paso3.claveJugada });
  }
  if (paso4 && paso4.claveJugada) {
    votos.push({ paso: 'paso4', etiqueta: 'Cooperativa', clave: paso4.claveJugada });
  }
  if (paso5 && paso5.claveJugada) {
    votos.push({ paso: 'paso5', etiqueta: 'Táctico N5', clave: paso5.claveJugada });
  }

  const tieneSim = Boolean(paso2 && paso2.ok && rankingMC.length > 0);
  const tieneGem = Boolean(paso3 && paso3.ok && paso3.claveJugada);
  const tieneCoop = rankingP4.length > 0;
  const tieneEst = rankingP1.length > 0;
  const tieneN5 = rankingP5.length > 0;

  const faseUtilidad = determinarFaseUtilidadN5(contexto, cfg);
  const { pesosBase, pesosAplicados } = calcularPesosEfectivosN5(faseUtilidad, cfg, {
    tieneSim,
    tieneN5,
    tieneGem,
    tieneCoop,
    tieneEst
  });

  const clavesCandidatas = candidatas.map((c) => claveJugadaN4(c));
  const valsP1 = new Map();
  const valsP4 = new Map();
  const valsP5 = new Map();
  for (let i = 0; i < candidatas.length; i++) {
    const clave = clavesCandidatas[i];
    valsP1.set(clave, mapaPaso1.get(clave) ? Number(mapaPaso1.get(clave).puntaje) || 0 : 0);
    valsP4.set(clave, mapaPaso4.get(clave) ? Number(mapaPaso4.get(clave).puntaje) || 0 : 0);
    valsP5.set(clave, mapaPaso5.get(clave) ? Number(mapaPaso5.get(clave).puntaje) || 0 : 0);
  }
  const mapaUEst = normalizarMinMaxValores(valsP1, clavesCandidatas);
  const mapaUCoop = normalizarMinMaxValores(valsP4, clavesCandidatas);
  const mapaUN5 = normalizarMinMaxValores(valsP5, clavesCandidatas);

  const confianzaGem = tieneGem
    ? limitarRango(Number(paso3.respuesta && paso3.respuesta.confianza) || 0.7, 0, 1)
    : 0;

  const filas = [];
  for (let i = 0; i < candidatas.length; i++) {
    const cand = candidatas[i];
    const clave = clavesCandidatas[i];
    const votosCand = votos.filter((v) => v.clave === clave);
    const itemMC = mapaMC.get(clave) || null;
    const itemP1 = mapaPaso1.get(clave) || null;
    const itemP4 = mapaPaso4.get(clave) || null;
    const itemP5 = mapaPaso5.get(clave) || null;

    const winRateMc = itemMC ? Number(itemMC.winRatePct) || 0 : 0;
    const difPuntosPromMc = itemMC && typeof itemMC.difPuntosProm === 'number'
      ? itemMC.difPuntosProm
      : null;
    const probCierre100Pct = itemMC && typeof itemMC.probCierre100Pct === 'number'
      ? itemMC.probCierre100Pct
      : null;
    const bonoBloqueo = itemP4 && typeof itemP4.bonoBloqueo === 'number'
      ? itemP4.bonoBloqueo
      : calcularBonoBloqueoN4(cand, contexto, cfg).bono;
    const puntajeTacticoN5 = itemP5 ? Number(itemP5.puntaje) || 0 : 0;

    const uSim = tieneSim ? calcularUtilidadSimulacion(itemMC, cfg) : null;
    const uN5 = tieneN5 ? (mapaUN5.get(clave) ?? 50) : null;
    const uGem = tieneGem
      ? (clave === paso3.claveJugada ? Number((confianzaGem * 100).toFixed(2)) : 0)
      : null;
    const uCoop = mapaUCoop.get(clave) ?? 50;
    const uEst = mapaUEst.get(clave) ?? 50;

    const utilidadFinal = Number(
      (
        pesosAplicados.sim * (uSim !== null ? uSim : 0) +
        pesosAplicados.n5 * (uN5 !== null ? uN5 : 0) +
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
      puntajeTacticoN5,
      uSim,
      uN5,
      uGem,
      uCoop,
      uEst,
      utilidadFinal,
      riesgoRivalUnaFicha: evaluarRiesgoRivalUnaFicha(cand, contexto),
      pipsDescargados: sumarPips(cand.tile)
    });
  }

  // En 5 votantes puede existir a lo sumo una opción con >= 3 votos (consenso estricto)
  const filaConsenso = filas.find((f) => f.totalVotos >= 3) || null;
  const geminiFallo = Boolean(paso3 && paso3.consultado && !paso3.ok);

  let ganadora = null;
  let tipoResolucion = '';
  let origen = '';
  let reglaAplicada = '';
  let salvaguardaConsensoActivada = false;

  if (filaConsenso) {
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
          if (b.puntajeTacticoN5 !== a.puntajeTacticoN5) return b.puntajeTacticoN5 - a.puntajeTacticoN5;
          return b.pipsDescargados - a.pipsDescargados;
        });
        alternativaSuperiorPuntos = mejoresEnPuntos[0];
      }
    }

    if (alternativaSuperiorPuntos) {
      ganadora = alternativaSuperiorPuntos;
      salvaguardaConsensoActivada = true;
      tipoResolucion = 'salvaguarda_consenso_puntos';
      origen = 'n5_utilidad_tactica';
      reglaAplicada = `Salvaguarda de consenso N5: empate en Win% (${ganadora.winRateMc}% vs ${filaConsenso.winRateMc}%) con ventaja de puntos (+${(ganadora.difPuntosPromMc - filaConsenso.difPuntosPromMc).toFixed(1)} pts esperados)`;
    } else {
      ganadora = filaConsenso;
      tipoResolucion = `consenso_${filaConsenso.totalVotos}_de_${votos.length}`;
      origen = 'n5_consenso';
      reglaAplicada = `Consenso estricto N5 (${filaConsenso.totalVotos}/${votos.length} votos: ${filaConsenso.votosEtiquetas.join(' + ')})`;
    }
  } else if (tieneSim) {
    const porUtilidad = [...filas].sort((a, b) => {
      if (b.utilidadFinal !== a.utilidadFinal) return b.utilidadFinal - a.utilidadFinal;
      if (b.puntajeTacticoN5 !== a.puntajeTacticoN5) return b.puntajeTacticoN5 - a.puntajeTacticoN5;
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
        if (b.puntajeTacticoN5 !== a.puntajeTacticoN5) return b.puntajeTacticoN5 - a.puntajeTacticoN5;
        if (b.pipsDescargados !== a.pipsDescargados) return b.pipsDescargados - a.pipsDescargados;
        return b.claveJugada.localeCompare(a.claveJugada);
      });
    }

    ganadora = grupoEmpate[0];
    tipoResolucion = geminiFallo
      ? 'utilidad_tactica_fallback_gemini'
      : 'utilidad_tactica_n5';
    origen = geminiFallo ? 'n5_fallback_local' : 'n5_utilidad_tactica';
    const sufijoFallback = geminiFallo ? ` tras fallback de Gemini (${paso3.error || 'error'})` : '';
    const difTxt = typeof ganadora.difPuntosPromMc === 'number'
      ? `, ${ganadora.difPuntosPromMc >= 0 ? '+' : ''}${ganadora.difPuntosPromMc} pts`
      : '';
    reglaAplicada = `Utilidad Normalizada N5 [${faseUtilidad}] (U=${ganadora.utilidadFinal}, ${etiquetaSim} ${ganadora.winRateMc}%${difTxt})${sufijoFallback}`;
  } else {
    filas.sort((a, b) => {
      if (b.utilidadFinal !== a.utilidadFinal) return b.utilidadFinal - a.utilidadFinal;
      if (b.puntajeTacticoN5 !== a.puntajeTacticoN5) return b.puntajeTacticoN5 - a.puntajeTacticoN5;
      if (b.totalVotos !== a.totalVotos) return b.totalVotos - a.totalVotos;
      return b.claveJugada.localeCompare(a.claveJugada);
    });
    ganadora = filas[0];
    tipoResolucion = 'fallback_local_sin_mc';
    origen = 'n5_fallback_local';
    reglaAplicada = `Fallback local N5 (sin simulación): Utilidad [${faseUtilidad}]=${ganadora.utilidadFinal}`;
  }

  const tablaOrdenada = [...filas].sort((a, b) => {
    if (a.claveJugada === ganadora.claveJugada) return -1;
    if (b.claveJugada === ganadora.claveJugada) return 1;
    if (b.utilidadFinal !== a.utilidadFinal) return b.utilidadFinal - a.utilidadFinal;
    if (b.totalVotos !== a.totalVotos) return b.totalVotos - a.totalVotos;
    return b.puntajeTacticoN5 - a.puntajeTacticoN5;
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
      puntajeTacticoN5: f.puntajeTacticoN5,
      uSim: f.uSim,
      uN5: f.uN5,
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
 * Orquestador principal acumulativo de Nivel 5.
 */
async function decidirNivel5({
  contexto,
  candidatas,
  config = {},
  perfil = {},
  inicio = Date.now(),
  reglaSalidaId = null,
  evaluarMCFn = evaluarOpcionesMonteCarlo,
  evaluarSolverFn = evaluarSolverFinales,
  consultarGeminiNivel5Fn = undefined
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
        nivel: 5,
        origen: 'sin_jugadas',
        reglaId: reglaSalidaId,
        motivo: 'Sin jugadas legales disponibles.',
        tiempoMs: Date.now() - inicio,
        rankingMC: [],
        respuestaGemini: null,
        vetadasTranca: contexto ? contexto.vetadasTranca.length : 0,
        usoGemini: false,
        matrizNivel5: null,
        rolMano: contexto ? contexto.rolMano : null,
        alertaRivalUnaFicha: contexto ? contexto.alertaRivalUnaFicha : null,
        creenciasResumen: construirCreenciasResumen(contexto)
      }
    };
  }

  const cfgN5 = resolverCfgNivel5(config, perfil);
  const cfgMC = (config && config.monteCarlo) || {};
  const cfgGemini = (config && config.gemini) || {};
  const cfgSolver = (config && config.solverFinales) || {};

  // Paso 1 (heredado de N4): Estadística Básica
  const resPaso1 = evaluarEstadisticaBasicaN4(contexto, listaCandidatas);

  // Paso 2 (heredado de N4, alimentado con Capa A/B de `+`): Solver α-β o Monte Carlo
  const nivelesSolver = Array.isArray(cfgSolver.habilitadoEnNiveles)
    ? cfgSolver.habilitadoEnNiveles
    : [2, 3, 4, 5];
  const maxOcultasSolver = typeof cfgSolver.maxFichasOcultas === 'number'
    ? cfgSolver.maxFichasOcultas
    : SOLVER_DEFECTO.maxFichasOcultas;
  const totalOcultas = Array.isArray(contexto && contexto.fichasOcultas)
    ? contexto.fichasOcultas.length
    : 99;
  const intentarSolver =
    perfil.usarSolverFinales !== false &&
    !contexto.esTableroVacio &&
    nivelesSolver.includes(5) &&
    totalOcultas <= maxOcultasSolver &&
    typeof evaluarSolverFn === 'function';

  let resultadoSim = null;
  let fuenteSimulacion = 'monte_carlo';
  let resumenSolverFinales = null;

  if (intentarSolver) {
    const resSolver = evaluarSolverFn(contexto, listaCandidatas, {
      ...cfgSolver,
      rng: perfil.rng
    });
    if (resSolver && resSolver.ok && Array.isArray(resSolver.ranking) && resSolver.ranking.length > 0) {
      resultadoSim = resSolver;
      fuenteSimulacion = 'solver_exacto';
      resumenSolverFinales = {
        esExacto: Boolean(resSolver.esExacto),
        mundosEvaluados: resSolver.mundosEvaluados || 0,
        totalMundosEnumerados: resSolver.totalMundosEnumerados || resSolver.mundosEvaluados || 0,
        totalFichasOcultas: resSolver.totalFichasOcultas || totalOcultas,
        probCierre100Pct: resSolver.probCierre100Pct || 0,
        nodosEvaluados: resSolver.nodosEvaluados || 0,
        tiempoMs: resSolver.tiempoMs || 0,
        timeoutAlcanzado: Boolean(resSolver.timeoutAlcanzado)
      };
    }
  }

  if (!resultadoSim) {
    resultadoSim = await evaluarMCFn(contexto, listaCandidatas, {
      playoutsPorOpcion: cfgN5.playouts,
      timeoutMs: cfgN5.timeoutMcMs,
      maxReintentosDeterminizacion: cfgMC.maxReintentosDeterminizacion || 50,
      maxTurnosPlayout: cfgMC.maxTurnosPlayout || 60,
      loteSetImmediate: cfgMC.loteSetImmediate || 10,
      rng: perfil.rng
    });
    fuenteSimulacion = 'monte_carlo';
  }

  const mcOk = Boolean(resultadoSim && resultadoSim.ok && Array.isArray(resultadoSim.ranking) && resultadoSim.ranking.length > 0);
  const rankingFormateado = mcOk ? formatearRankingMCN5(resultadoSim.ranking) : [];
  const mejorMC = mcOk ? resultadoSim.ranking[0] : null;
  const segundoMC = mcOk && resultadoSim.ranking[1] ? resultadoSim.ranking[1] : null;
  const brechaMcPct = mcOk
    ? (segundoMC ? Number((mejorMC.winRatePct - segundoMC.winRatePct).toFixed(1)) : 100)
    : 0;

  const etiquetaMotorSim = fuenteSimulacion === 'solver_exacto'
    ? (resumenSolverFinales && resumenSolverFinales.esExacto ? 'Solver Exacto α-β' : 'Solver Finales α-β')
    : 'Monte Carlo';

  const resPaso2 = {
    paso: 'paso2_monte_carlo',
    fuenteSimulacion,
    esExacto: Boolean(resumenSolverFinales && resumenSolverFinales.esExacto),
    ok: mcOk,
    jugada: mejorMC,
    claveJugada: mejorMC ? claveJugadaN4(mejorMC) : null,
    winRatePct: mejorMC ? mejorMC.winRatePct : null,
    difPuntosProm: mejorMC && typeof mejorMC.difPuntosProm === 'number' ? mejorMC.difPuntosProm : null,
    probCierre100Pct: mejorMC && typeof mejorMC.probCierre100Pct === 'number' ? mejorMC.probCierre100Pct : null,
    brechaMcPct,
    playouts: mejorMC ? mejorMC.playouts : 0,
    playoutsTotales: (resultadoSim && resultadoSim.playoutsTotales) || 0,
    tiempoMs: (resultadoSim && resultadoSim.tiempoMs) || 0,
    ranking: mcOk ? resultadoSim.ranking : [],
    motivo: mejorMC
      ? `${etiquetaMotorSim} (${mejorMC.playouts} ${fuenteSimulacion === 'solver_exacto' ? 'mundos' : 'muestras'}): ${formatearFichaCorta(mejorMC.tile)} con ${mejorMC.winRatePct}% victoria y ${mejorMC.difPuntosProm >= 0 ? '+' : ''}${mejorMC.difPuntosProm} pts (brecha ${brechaMcPct}%).`
      : `Monte Carlo sin muestras (${(resultadoSim && resultadoSim.motivoFallo) || 'timeout'}).`
  };

  // Paso 4 (heredado de N4, alimentado con fallas Capa A de `+`): Cooperativa
  const resPaso4 = evaluarHeuristicaCooperativaN4(contexto, listaCandidatas, cfgN5);

  // Paso 5 (nuevo N5): Táctico 2-ply + lectura relativa + tranca proactiva
  const resPaso5 = evaluarTacticaNivel5(contexto, listaCandidatas, cfgN5);

  // Compuerta selectiva -> Paso 3 (Gemini N5 independiente de MC)
  const geminiFn = consultarGeminiNivel5Fn !== undefined
    ? consultarGeminiNivel5Fn
    : (estaGeminiDisponible() ? consultarGeminiNivel5 : null);

  const compuerta = requiereGeminiNivel5({
    votoPaso1: resPaso1.claveJugada,
    votoPaso2: resPaso2.ok ? resPaso2.claveJugada : null,
    votoPaso4: resPaso4.claveJugada,
    votoPaso5: resPaso5.claveJugada,
    brechaMcPct,
    umbralAmbiguedadMcPct: cfgN5.umbralAmbiguedadMcPct,
    llamadasGeminiUsadas: Number(perfil.llamadasGeminiUsadas) || 0,
    maxLlamadasGeminiMano: cfgN5.maxLlamadasGeminiMano,
    permitirGemini: perfil.permitirGemini !== false,
    geminiDisponible: Boolean(geminiFn)
  });

  const resPaso3 = {
    paso: 'paso3_gemini_n5',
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
    const opcionesGemini = formatearOpcionesSinMC(listaCandidatas);

    try {
      const rGem = await geminiFn(contexto, opcionesGemini, resPaso5.resumenParaGemini, {
        timeoutMs: cfgN5.timeoutGeminiMs,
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
        resPaso3.error = (rGem && rGem.error) || 'Sin respuesta válida de Gemini N5';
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
      resPaso3.error = (err && err.message) || 'Error inesperado en Gemini N5';
      resPaso3.httpStatus = (err && err.httpStatus) || 0;
      resPaso3.cuotaAgotada = Boolean(
        err && (
          Number(err.httpStatus) === 429 ||
          /\b429\b|RESOURCE_EXHAUSTED/i.test(String(err.message || ''))
        )
      );
    }
  }

  // Matriz de Decisión Final N5
  const resolucion = resolverMatrizDecisionN5({
    candidatas: listaCandidatas,
    contexto,
    paso1: resPaso1,
    paso2: resPaso2,
    paso3: resPaso3,
    paso4: resPaso4,
    paso5: resPaso5,
    cfgNivel5: cfgN5
  });

  const ganadora = resolucion.ganadora;

  const matrizNivel5 = {
    tipoResolucion: resolucion.tipoResolucion,
    totalVotantes: resolucion.totalVotantes,
    votosGanadora: resolucion.votosGanadora,
    reglaAplicada: resolucion.reglaAplicada,
    fuenteSimulacion,
    lecturaRelativa: resPaso5.lecturaRelativa,
    planTrancaResumen: resPaso5.planTrancaResumen,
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
      omitidoPorMayoriaN5: compuerta.motivo === 'mayoria_local_n5_clara',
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
        nombre: 'Gemini API N5',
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
      paso5: {
        nombre: 'Táctico N5 (2-ply + Tranca)',
        tile: resPaso5.jugada ? { left: resPaso5.jugada.tile.left, right: resPaso5.jugada.tile.right } : null,
        extreme: resPaso5.jugada ? resPaso5.jugada.extreme : null,
        claveJugada: resPaso5.claveJugada,
        puntaje: resPaso5.puntaje,
        posturaTactica: resPaso5.lecturaRelativa.posturaTactica,
        planTrancaResumen: resPaso5.planTrancaResumen,
        motivo: resPaso5.motivo
      }
    },
    tablaDecision: resolucion.tablaDecision
  };

  const motivoFinal = `Nivel 5 (${resolucion.reglaAplicada}): ${formatearFichaCorta(ganadora.tile)} por ${ganadora.extreme}.`;

  return {
    tile: { left: ganadora.tile.left, right: ganadora.tile.right },
    extreme: ganadora.extreme,
    pasar: false,
    decisionMeta: {
      nivel: 5,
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
      matrizNivel5,
      solverFinales: resumenSolverFinales,
      rolMano: contexto.rolMano || null,
      alertaRivalUnaFicha: contexto.alertaRivalUnaFicha || null,
      creenciasResumen: construirCreenciasResumen(contexto)
    }
  };
}

module.exports = {
  DEFAULTS_ORQUESTADOR_N5,
  requiereGeminiNivel5,
  resolverMatrizDecisionN5,
  decidirNivel5
};
