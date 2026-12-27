'use strict';

/**
 * OrquestadorNivel4 — Sistema de decisión multi-estrategia exclusivo de Nivel 4.
 *
 * Flujo híbrido asíncrono:
 * 1) Paso 1 (local): Evaluación Estadística Básica (`evaluarEstadisticaBasicaN4`).
 * 2) Paso 2 (local): Simulación Monte Carlo acotada (`evaluarOpcionesMonteCarlo`,
 *    con presupuesto propio de Nivel 4 sin alterar N2/N3).
 * 3) Paso 4 (local): Evaluación Heurística Cooperativa (`evaluarHeuristicaCooperativaN4`,
 *    usando exclusivamente fallas 100% confirmadas).
 * 4) Compuerta de ambigüedad (`requiereGeminiNivel4`):
 *    - Si los 3 locales coinciden (3/3), ya hay consenso estricto (>= 3) y se omite Gemini.
 *    - Solo ante ambigüedad real (1-1-1, o 2-1 con margen MC < umbral o MC disidente),
 *      con cupo disponible y GEMINI_API_KEY activa, se invoca Paso 3 (`consultarGeminiNivel4`).
 * 5) Matriz de Decisión Final (`resolverMatrizDecisionN4`):
 *    - Consenso estricto (>= 3 votos) -> gana la jugada consensuada.
 *    - Discrepancia (< 3 votos o fallback sin Gemini) -> mayor puntaje compuesto
 *      `winRateMC (0..100) + bonoBloqueoCooperativo (0..bonoBloqueoMax)`.
 *
 * Invariantes:
 * - Aislado de N1, N2 y N3.
 * - Cero bloqueo del Event Loop (delega en MC con setImmediate y fetch asíncrono).
 * - Fallback limpio ante timeout, error o jugada ilegal de Gemini.
 */

const { claveFicha, sumarPips } = require('./memoriaPublica');
const {
  DEFAULTS_N4,
  claveJugadaN4,
  evaluarEstadisticaBasicaN4,
  evaluarHeuristicaCooperativaN4,
  calcularBonoBloqueoN4
} = require('./evaluadorNivel4');
const { evaluarOpcionesMonteCarlo } = require('./monteCarlo');
const { evaluarSolverFinales, SOLVER_DEFECTO } = require('./solverFinales');
const { consultarGeminiNivel4, estaGeminiDisponible } = require('./geminiStrategist');

const PESOS_FASE_DEFECTO = Object.freeze({
  inicio: Object.freeze({ sim: 0.40, gem: 0.25, coop: 0.20, est: 0.15 }),
  desarrollo: Object.freeze({ sim: 0.45, gem: 0.30, coop: 0.20, est: 0.05 }),
  final: Object.freeze({ sim: 0.55, gem: 0.25, coop: 0.18, est: 0.02 })
});

const DEFAULTS_ORQUESTADOR_N4 = Object.freeze({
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
  pesosFase: PESOS_FASE_DEFECTO
});

function resolverCfgNivel4(config = {}, perfil = {}) {
  const base = (config && config.nivel4) || {};
  const pesosFaseCfg = (base && base.pesosFase) || {};
  const pesosFase = {
    inicio: { ...PESOS_FASE_DEFECTO.inicio, ...(pesosFaseCfg.inicio || {}) },
    desarrollo: { ...PESOS_FASE_DEFECTO.desarrollo, ...(pesosFaseCfg.desarrollo || {}) },
    final: { ...PESOS_FASE_DEFECTO.final, ...(pesosFaseCfg.final || {}) }
  };

  return {
    playouts: typeof perfil.playoutsPorOpcion === 'number'
      ? perfil.playoutsPorOpcion
      : (typeof base.playouts === 'number' ? base.playouts : DEFAULTS_ORQUESTADOR_N4.playouts),
    timeoutMcMs: typeof perfil.timeoutMcMs === 'number'
      ? perfil.timeoutMcMs
      : (typeof base.timeoutMcMs === 'number' ? base.timeoutMcMs : DEFAULTS_ORQUESTADOR_N4.timeoutMcMs),
    umbralAmbiguedadMcPct: typeof perfil.umbralAmbiguedadMcPct === 'number'
      ? perfil.umbralAmbiguedadMcPct
      : (typeof base.umbralAmbiguedadMcPct === 'number'
        ? base.umbralAmbiguedadMcPct
        : DEFAULTS_ORQUESTADOR_N4.umbralAmbiguedadMcPct),
    maxLlamadasGeminiMano: typeof perfil.maxLlamadasPorMano === 'number'
      ? perfil.maxLlamadasPorMano
      : (typeof base.maxLlamadasGeminiMano === 'number'
        ? base.maxLlamadasGeminiMano
        : DEFAULTS_ORQUESTADOR_N4.maxLlamadasGeminiMano),
    timeoutGeminiMs: typeof perfil.timeoutGeminiMs === 'number'
      ? perfil.timeoutGeminiMs
      : (typeof base.timeoutGeminiMs === 'number'
        ? base.timeoutGeminiMs
        : DEFAULTS_ORQUESTADOR_N4.timeoutGeminiMs),
    bonoBloqueoMax: typeof base.bonoBloqueoMax === 'number'
      ? base.bonoBloqueoMax
      : DEFAULTS_ORQUESTADOR_N4.bonoBloqueoMax,
    umbralJuegoAvanzadoMesa: typeof base.umbralJuegoAvanzadoMesa === 'number'
      ? base.umbralJuegoAvanzadoMesa
      : DEFAULTS_ORQUESTADOR_N4.umbralJuegoAvanzadoMesa,
    umbralJuegoAvanzadoMano: typeof base.umbralJuegoAvanzadoMano === 'number'
      ? base.umbralJuegoAvanzadoMano
      : DEFAULTS_ORQUESTADOR_N4.umbralJuegoAvanzadoMano,
    umbralDesventajaPips: typeof base.umbralDesventajaPips === 'number'
      ? base.umbralDesventajaPips
      : DEFAULTS_ORQUESTADOR_N4.umbralDesventajaPips,
    umbralInicioMesa: typeof base.umbralInicioMesa === 'number'
      ? base.umbralInicioMesa
      : DEFAULTS_ORQUESTADOR_N4.umbralInicioMesa,
    umbralFinalMesa: typeof base.umbralFinalMesa === 'number'
      ? base.umbralFinalMesa
      : DEFAULTS_ORQUESTADOR_N4.umbralFinalMesa,
    umbralFinalFichasJugador: typeof base.umbralFinalFichasJugador === 'number'
      ? base.umbralFinalFichasJugador
      : DEFAULTS_ORQUESTADOR_N4.umbralFinalFichasJugador,
    pesoWinRateSim: typeof base.pesoWinRateSim === 'number'
      ? base.pesoWinRateSim
      : DEFAULTS_ORQUESTADOR_N4.pesoWinRateSim,
    pesoDifPuntosSim: typeof base.pesoDifPuntosSim === 'number'
      ? base.pesoDifPuntosSim
      : DEFAULTS_ORQUESTADOR_N4.pesoDifPuntosSim,
    umbralEmpateWinRateConsensoPct: typeof base.umbralEmpateWinRateConsensoPct === 'number'
      ? base.umbralEmpateWinRateConsensoPct
      : DEFAULTS_ORQUESTADOR_N4.umbralEmpateWinRateConsensoPct,
    umbralVentajaPuntosConsenso: typeof base.umbralVentajaPuntosConsenso === 'number'
      ? base.umbralVentajaPuntosConsenso
      : DEFAULTS_ORQUESTADOR_N4.umbralVentajaPuntosConsenso,
    umbralEmpateUtilidad: typeof base.umbralEmpateUtilidad === 'number'
      ? base.umbralEmpateUtilidad
      : DEFAULTS_ORQUESTADOR_N4.umbralEmpateUtilidad,
    pesosFase
  };
}

function limitarRango(valor, min, max) {
  if (!Number.isFinite(valor)) return min;
  if (valor < min) return min;
  if (valor > max) return max;
  return valor;
}

function determinarFaseUtilidadN4(contexto, cfgN4) {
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

  if (totalMesa >= cfgN4.umbralFinalMesa || minFichas <= cfgN4.umbralFinalFichasJugador) {
    return 'final';
  }
  if (totalMesa <= cfgN4.umbralInicioMesa) {
    return 'inicio';
  }
  return 'desarrollo';
}

function calcularPesosEfectivosN4(fase, cfgN4, disponibilidad) {
  const base = (cfgN4.pesosFase && cfgN4.pesosFase[fase]) || PESOS_FASE_DEFECTO.desarrollo;
  const crudos = {
    sim: disponibilidad.tieneSim ? (Number(base.sim) || 0) : 0,
    gem: disponibilidad.tieneGem ? (Number(base.gem) || 0) : 0,
    coop: disponibilidad.tieneCoop ? (Number(base.coop) || 0) : 0,
    est: disponibilidad.tieneEst ? (Number(base.est) || 0) : 0
  };
  const suma = crudos.sim + crudos.gem + crudos.coop + crudos.est;
  if (suma <= 0) {
    return {
      pesosBase: { ...base },
      pesosAplicados: { sim: 0, gem: 0, coop: 1, est: 0 }
    };
  }
  return {
    pesosBase: { ...base },
    pesosAplicados: {
      sim: Number((crudos.sim / suma).toFixed(4)),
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
  // Escala lineal acotada [-40..+40] -> [0..100] para evitar amplificar ruido mínimo
  return Number(limitarRango(50 + difPuntosProm * 1.25, 0, 100).toFixed(2));
}

function calcularUtilidadSimulacion(itemMC, cfgN4) {
  if (!itemMC) return 0;
  const winRate = limitarRango(Number(itemMC.winRatePct) || 0, 0, 100);
  const normPts = normalizarPuntosSim(itemMC.difPuntosProm);
  const probCierre100 = typeof itemMC.probCierre100Pct === 'number'
    ? limitarRango(itemMC.probCierre100Pct, 0, 100)
    : 0;
  const bonoCierre100 = (probCierre100 / 100) * 8;
  const uSim =
    cfgN4.pesoWinRateSim * winRate +
    cfgN4.pesoDifPuntosSim * normPts +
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
    if (typeof val !== 'number' || !Number.isFinite(val)) {
      resultado.set(clave, 50);
    } else if (maxVal === minVal) {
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
  const dejaViva = newLeft === pintaPeligro || newRight === pintaPeligro;
  if (dejaViva) return 1;
  if (cand.conectaPinta === pintaPeligro && cand.nuevaPunta !== pintaPeligro) return -1;
  return 0;
}

function construirCreenciasResumen(contexto) {
  const c = contexto && contexto.creencias;
  if (!c) return null;
  return {
    consistente: Boolean(c.consistente),
    totalDetectadas100: c.totalDetectadas100 || 0,
    fichasDetectadas100: c.fichasDetectadas100 || {},
    fallasExtendidas100: c.fallasExtendidas100 || {},
    resumenProbabilistico: c.resumenProbabilistico || null
  };
}

function formatearRankingMCN4(rankingMC) {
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
 * Evalúa la compuerta de ambigüedad local para decidir si Nivel 4 debe consultar
 * al Paso 3 (Gemini API).
 *
 * Reglas aprobadas:
 * - Si Pasos 1, 2 y 4 coinciden (3/3): consenso estricto local -> NO consultar Gemini.
 * - Si hay discrepancia 1 vs 1 vs 1 -> ambigüedad real.
 * - Si hay 2 vs 1 con MC disidente o con brecha MC < umbralAmbiguedadMcPct -> ambigüedad real.
 * - Si hay 2 vs 1 donde MC forma parte de la mayoría y brecha MC >= umbral -> NO consultar Gemini.
 * - Aun con ambigüedad real, requiere permitirGemini, geminiDisponible y cupo en mano.
 */
function requiereGeminiNivel4({
  votoPaso1 = null,
  votoPaso2 = null,
  votoPaso4 = null,
  brechaMcPct = 100,
  umbralAmbiguedadMcPct = DEFAULTS_ORQUESTADOR_N4.umbralAmbiguedadMcPct,
  llamadasGeminiUsadas = 0,
  maxLlamadasGeminiMano = DEFAULTS_ORQUESTADOR_N4.maxLlamadasGeminiMano,
  permitirGemini = true,
  geminiDisponible = false
} = {}) {
  const votosLocales = [
    { paso: 'paso1', clave: votoPaso1 },
    { paso: 'paso2', clave: votoPaso2 },
    { paso: 'paso4', clave: votoPaso4 }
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

  // Consenso total 3/3 entre los métodos locales -> omitir Gemini
  if (votosLocales.length === 3 && maxVotos === 3) {
    return {
      consultar: false,
      ambiguedadReal: false,
      motivo: 'consenso_local_3_de_3'
    };
  }

  let ambiguedadReal = false;
  let razonAmbiguedad = 'mayoria_local_con_mc_claro';

  if (votosLocales.length === 3) {
    if (maxVotos === 1) {
      // 1 vs 1 vs 1
      ambiguedadReal = true;
      razonAmbiguedad = 'discrepancia_total_1_1_1';
    } else if (maxVotos === 2) {
      const mcEsDisidente = votoPaso2 !== claveMayoria;
      const margenEstrecho = Number(brechaMcPct) < Number(umbralAmbiguedadMcPct);
      if (mcEsDisidente) {
        ambiguedadReal = true;
        razonAmbiguedad = 'mc_disidente_2_vs_1';
      } else if (margenEstrecho) {
        ambiguedadReal = true;
        razonAmbiguedad = 'margen_mc_estrecho_2_vs_1';
      }
    }
  } else if (maxVotos < votosLocales.length) {
    // Caso sin MC (2 evaluadores locales y desacuerdo entre Paso 1 y Paso 4)
    ambiguedadReal = true;
    razonAmbiguedad = 'discrepancia_sin_mc';
  }

  if (!ambiguedadReal) {
    return {
      consultar: false,
      ambiguedadReal: false,
      motivo: razonAmbiguedad
    };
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
 * Matriz de Decisión Final de Nivel 4.
 *
 * Reglas aprobadas:
 * 1) Consenso estricto (>= 3 votos): gana la jugada consensuada, salvo salvaguarda de puntos
 *    si empata en winRatePct (<= 1.5%) con otra opción que entrega >= 2.0 pts más de difPuntosProm.
 * 2) Discrepancia (< 3 votos): Utilidad Normalizada por Fase (`inicio | desarrollo | final`)
 *    combinando uSim (winRate + difPuntosProm + bonoCierre100), uGem (confianza), uCoop y uEst.
 *    Si |U1 - U2| < 1.5, desempate determinista: mayor difPuntosProm, menor riesgo rival a 1 ficha,
 *    mayor descarga de pips.
 * 3) Mantiene compatibilidad total de tipoResolucion y campos previos de matrizNivel4.
 */
function resolverMatrizDecisionN4({
  candidatas = [],
  contexto,
  paso1,
  paso2,
  paso3,
  paso4,
  cfgNivel4 = {}
}) {
  const cfg = resolverCfgNivel4({ nivel4: cfgNivel4 }, {});

  const mapaMC = new Map();
  const rankingMC = (paso2 && Array.isArray(paso2.ranking)) ? paso2.ranking : [];
  for (let i = 0; i < rankingMC.length; i++) {
    const item = rankingMC[i];
    mapaMC.set(claveJugadaN4(item), item);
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
    votos.push({ paso: 'paso3', etiqueta: 'Gemini', clave: paso3.claveJugada });
  }
  if (paso4 && paso4.claveJugada) {
    votos.push({ paso: 'paso4', etiqueta: 'Cooperativa', clave: paso4.claveJugada });
  }

  const tieneDatosMC = Boolean(paso2 && paso2.ok && rankingMC.length > 0);
  const tieneGem = Boolean(paso3 && paso3.ok && paso3.claveJugada);
  const tieneCoop = rankingP4.length > 0;
  const tieneEst = rankingP1.length > 0;

  const faseUtilidad = determinarFaseUtilidadN4(contexto, cfg);
  const { pesosBase, pesosAplicados } = calcularPesosEfectivosN4(faseUtilidad, cfg, {
    tieneSim: tieneDatosMC,
    tieneGem,
    tieneCoop,
    tieneEst
  });

  // Normalización min-max [0..100] de Paso 1 y Paso 4 sobre las candidatas del turno
  const clavesCandidatas = candidatas.map((c) => claveJugadaN4(c));
  const valsP1 = new Map();
  const valsP4 = new Map();
  for (let i = 0; i < candidatas.length; i++) {
    const clave = clavesCandidatas[i];
    const itemP1 = mapaPaso1.get(clave);
    const itemP4 = mapaPaso4.get(clave);
    valsP1.set(clave, itemP1 ? Number(itemP1.puntaje) || 0 : 0);
    valsP4.set(clave, itemP4 ? Number(itemP4.puntaje) || 0 : 0);
  }
  const mapaUEst = normalizarMinMaxValores(valsP1, clavesCandidatas);
  const mapaUCoop = normalizarMinMaxValores(valsP4, clavesCandidatas);

  const confianzaGem = tieneGem
    ? limitarRango(
        Number(paso3.respuesta && paso3.respuesta.confianza) || 0.7,
        0,
        1
      )
    : 0;

  const filas = [];

  for (let i = 0; i < candidatas.length; i++) {
    const cand = candidatas[i];
    const clave = clavesCandidatas[i];
    const votosCand = votos.filter((v) => v.clave === clave);
    const itemMC = mapaMC.get(clave) || null;
    const itemP1 = mapaPaso1.get(clave) || null;
    const itemP4 = mapaPaso4.get(clave) || null;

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
    const puntajeCompuesto = Number((winRateMc + bonoBloqueo).toFixed(2));

    const uSim = tieneDatosMC ? calcularUtilidadSimulacion(itemMC, cfg) : null;
    const uGem = tieneGem
      ? (clave === paso3.claveJugada ? Number((confianzaGem * 100).toFixed(2)) : 0)
      : null;
    const uCoop = mapaUCoop.get(clave) ?? 50;
    const uEst = mapaUEst.get(clave) ?? 50;

    const utilidadFinal = Number(
      (
        pesosAplicados.sim * (uSim !== null ? uSim : 0) +
        pesosAplicados.gem * (uGem !== null ? uGem : 0) +
        pesosAplicados.coop * uCoop +
        pesosAplicados.est * uEst
      ).toFixed(2)
    );

    const riesgoRivalUnaFicha = evaluarRiesgoRivalUnaFicha(cand, contexto);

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
      puntajeCompuesto,
      puntajeEstadistico: itemP1 ? itemP1.puntaje : 0,
      puntajeCooperativo: itemP4 ? itemP4.puntaje : 0,
      uSim,
      uGem,
      uCoop,
      uEst,
      utilidadFinal,
      riesgoRivalUnaFicha,
      pipsDescargados: sumarPips(cand.tile)
    });
  }

  // 1. Verificar consenso estricto (>= 3 votos) con salvaguarda de puntos en empates de winRate
  const filaConsenso = filas.find((f) => f.totalVotos >= 3) || null;
  const geminiFallo = Boolean(paso3 && paso3.consultado && !paso3.ok);

  let ganadora = null;
  let tipoResolucion = '';
  let origen = '';
  let reglaAplicada = '';
  let salvaguardaConsensoActivada = false;

  if (filaConsenso) {
    let alternativaSuperiorPuntos = null;
    if (tieneDatosMC && typeof filaConsenso.difPuntosPromMc === 'number') {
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
          if (b.winRateMc !== a.winRateMc) return b.winRateMc - a.winRateMc;
          return b.pipsDescargados - a.pipsDescargados;
        });
        alternativaSuperiorPuntos = mejoresEnPuntos[0];
      }
    }

    if (alternativaSuperiorPuntos) {
      ganadora = alternativaSuperiorPuntos;
      salvaguardaConsensoActivada = true;
      tipoResolucion = 'salvaguarda_consenso_puntos';
      origen = 'n4_desempate_mc_bloqueo';
      reglaAplicada = `Salvaguarda de consenso: empate en Win% (${ganadora.winRateMc}% vs ${filaConsenso.winRateMc}%) con ventaja de puntos (+${(ganadora.difPuntosPromMc - filaConsenso.difPuntosPromMc).toFixed(1)} pts esperados)`;
    } else {
      ganadora = filaConsenso;
      if (filaConsenso.totalVotos === 4) {
        tipoResolucion = 'consenso_4_de_4';
      } else if (paso3 && paso3.ok) {
        tipoResolucion = 'consenso_3_de_4';
      } else {
        tipoResolucion = 'consenso_3_de_3';
      }
      origen = 'n4_consenso';
      reglaAplicada = `Consenso estricto (${filaConsenso.totalVotos}/${votos.length} votos: ${filaConsenso.votosEtiquetas.join(' + ')})`;
    }
  } else if (tieneDatosMC) {
    // 2. Discrepancia con Simulación/Solver -> Utilidad Normalizada por Fase + desempate final determinista
    const porUtilidad = [...filas].sort((a, b) => {
      if (b.utilidadFinal !== a.utilidadFinal) return b.utilidadFinal - a.utilidadFinal;
      if (b.winRateMc !== a.winRateMc) return b.winRateMc - a.winRateMc;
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
        if (b.pipsDescargados !== a.pipsDescargados) return b.pipsDescargados - a.pipsDescargados;
        if (b.utilidadFinal !== a.utilidadFinal) return b.utilidadFinal - a.utilidadFinal;
        if (b.winRateMc !== a.winRateMc) return b.winRateMc - a.winRateMc;
        if (b.bonoBloqueo !== a.bonoBloqueo) return b.bonoBloqueo - a.bonoBloqueo;
        return b.claveJugada.localeCompare(a.claveJugada);
      });
    }

    ganadora = grupoEmpate[0];
    tipoResolucion = geminiFallo
      ? 'desempate_mc_bloqueo_fallback_gemini'
      : 'desempate_mc_bloqueo';
    origen = geminiFallo ? 'n4_fallback_local' : 'n4_desempate_mc_bloqueo';
    const sufijoFallback = geminiFallo ? ` tras fallback de Gemini (${paso3.error || 'error'})` : '';
    const difTxt = typeof ganadora.difPuntosPromMc === 'number'
      ? `, ${ganadora.difPuntosPromMc >= 0 ? '+' : ''}${ganadora.difPuntosPromMc} pts`
      : '';
    reglaAplicada = `Utilidad Normalizada [${faseUtilidad}] (U=${ganadora.utilidadFinal}, ${etiquetaSim} ${ganadora.winRateMc}%${difTxt})${sufijoFallback}`;
  } else {
    // 3. Fallback limpio sin MC ni Solver
    filas.sort((a, b) => {
      if (b.utilidadFinal !== a.utilidadFinal) return b.utilidadFinal - a.utilidadFinal;
      if (b.totalVotos !== a.totalVotos) return b.totalVotos - a.totalVotos;
      if (b.bonoBloqueo !== a.bonoBloqueo) return b.bonoBloqueo - a.bonoBloqueo;
      if (b.puntajeCooperativo !== a.puntajeCooperativo) return b.puntajeCooperativo - a.puntajeCooperativo;
      if (b.puntajeEstadistico !== a.puntajeEstadistico) return b.puntajeEstadistico - a.puntajeEstadistico;
      return b.claveJugada.localeCompare(a.claveJugada);
    });
    ganadora = filas[0];
    tipoResolucion = 'fallback_local_sin_mc';
    origen = 'n4_fallback_local';
    reglaAplicada = `Fallback local (sin simulación): Utilidad [${faseUtilidad}]=${ganadora.utilidadFinal}`;
  }

  // Ordenar tabla de decisión para telemetría clara (ganadora siempre primero)
  const tablaOrdenada = [...filas].sort((a, b) => {
    if (a.claveJugada === ganadora.claveJugada) return -1;
    if (b.claveJugada === ganadora.claveJugada) return 1;
    if (b.utilidadFinal !== a.utilidadFinal) return b.utilidadFinal - a.utilidadFinal;
    if (b.totalVotos !== a.totalVotos) return b.totalVotos - a.totalVotos;
    if (b.puntajeCompuesto !== a.puntajeCompuesto) return b.puntajeCompuesto - a.puntajeCompuesto;
    return b.puntajeCooperativo - a.puntajeCooperativo;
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
      puntajeCompuesto: f.puntajeCompuesto,
      puntajeEstadistico: f.puntajeEstadistico,
      puntajeCooperativo: f.puntajeCooperativo,
      uSim: f.uSim,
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
 * Orquestador principal de Nivel 4.
 * Ejecuta Pasos 1, 2 y 4 localmente, consulta Paso 3 (Gemini N4) solo en ambigüedad
 * real y aplica la Matriz de Decisión Final.
 */
async function decidirNivel4({
  contexto,
  candidatas,
  config = {},
  perfil = {},
  inicio = Date.now(),
  reglaSalidaId = null,
  evaluarMCFn = evaluarOpcionesMonteCarlo,
  evaluarSolverFn = evaluarSolverFinales,
  consultarGeminiNivel4Fn = undefined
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
        nivel: 4,
        origen: 'sin_jugadas',
        reglaId: reglaSalidaId,
        motivo: 'Sin jugadas legales disponibles.',
        tiempoMs: Date.now() - inicio,
        rankingMC: [],
        respuestaGemini: null,
        vetadasTranca: contexto ? contexto.vetadasTranca.length : 0,
        usoGemini: false,
        matrizNivel4: null,
        rolMano: contexto ? contexto.rolMano : null,
        alertaRivalUnaFicha: contexto ? contexto.alertaRivalUnaFicha : null,
        creenciasResumen: construirCreenciasResumen(contexto)
      }
    };
  }

  const cfgN4 = resolverCfgNivel4(config, perfil);
  const cfgMC = (config && config.monteCarlo) || {};
  const cfgGemini = (config && config.gemini) || {};
  const cfgSolver = (config && config.solverFinales) || {};

  // ---------------------------------------------------------
  // PASO 1 (Local): Evaluación Estadística Básica
  // ---------------------------------------------------------
  const resPaso1 = evaluarEstadisticaBasicaN4(contexto, listaCandidatas);

  // ---------------------------------------------------------
  // PASO 2 (Local): Solver Exacto α-β (si <= maxFichasOcultas) o Monte Carlo ponderado
  // ---------------------------------------------------------
  const nivelesSolver = Array.isArray(cfgSolver.habilitadoEnNiveles)
    ? cfgSolver.habilitadoEnNiveles
    : [2, 3, 4];
  const maxOcultasSolver = typeof cfgSolver.maxFichasOcultas === 'number'
    ? cfgSolver.maxFichasOcultas
    : SOLVER_DEFECTO.maxFichasOcultas;
  const totalOcultas = Array.isArray(contexto && contexto.fichasOcultas)
    ? contexto.fichasOcultas.length
    : 99;
  const intentarSolver =
    perfil.usarSolverFinales !== false &&
    !contexto.esTableroVacio &&
    nivelesSolver.includes(4) &&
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
      playoutsPorOpcion: cfgN4.playouts,
      timeoutMs: cfgN4.timeoutMcMs,
      maxReintentosDeterminizacion: cfgMC.maxReintentosDeterminizacion || 50,
      maxTurnosPlayout: cfgMC.maxTurnosPlayout || 60,
      loteSetImmediate: cfgMC.loteSetImmediate || 10,
      rng: perfil.rng
    });
    fuenteSimulacion = 'monte_carlo';
  }

  const mcOk = Boolean(resultadoSim && resultadoSim.ok && Array.isArray(resultadoSim.ranking) && resultadoSim.ranking.length > 0);
  const rankingFormateado = mcOk
    ? formatearRankingMCN4(resultadoSim.ranking)
    : [];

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

  // ---------------------------------------------------------
  // PASO 4 (Local): Evaluación Heurística Cooperativa
  // ---------------------------------------------------------
  const resPaso4 = evaluarHeuristicaCooperativaN4(contexto, listaCandidatas, cfgN4);

  // ---------------------------------------------------------
  // COMPUERTA DE AMBIGÜEDAD -> PASO 3 (Gemini API N4)
  // ---------------------------------------------------------
  const geminiFn = consultarGeminiNivel4Fn !== undefined
    ? consultarGeminiNivel4Fn
    : (estaGeminiDisponible() ? consultarGeminiNivel4 : null);

  const compuerta = requiereGeminiNivel4({
    votoPaso1: resPaso1.claveJugada,
    votoPaso2: resPaso2.ok ? resPaso2.claveJugada : null,
    votoPaso4: resPaso4.claveJugada,
    brechaMcPct,
    umbralAmbiguedadMcPct: cfgN4.umbralAmbiguedadMcPct,
    llamadasGeminiUsadas: Number(perfil.llamadasGeminiUsadas) || 0,
    maxLlamadasGeminiMano: cfgN4.maxLlamadasGeminiMano,
    permitirGemini: perfil.permitirGemini !== false,
    geminiDisponible: Boolean(geminiFn)
  });

  const resPaso3 = {
    paso: 'paso3_gemini',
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
    // Paso 3 (Gemini) evalúa las opciones legales en orden neutro, completamente independiente de Monte Carlo
    const opcionesGemini = formatearOpcionesSinMC(listaCandidatas);

    const resumenLocales = {
      paso1: resPaso1.jugada
        ? {
            ficha: claveFicha(resPaso1.jugada.tile),
            lado: resPaso1.jugada.extreme,
            puntaje: resPaso1.puntaje,
            motivo: resPaso1.motivo
          }
        : null,
      paso2: resPaso2.jugada
        ? {
            ficha: claveFicha(resPaso2.jugada.tile),
            lado: resPaso2.jugada.extreme,
            winRatePct: resPaso2.winRatePct,
            brechaMcPct
          }
        : null,
      paso4: resPaso4.jugada
        ? {
            ficha: claveFicha(resPaso4.jugada.tile),
            lado: resPaso4.jugada.extreme,
            puntaje: resPaso4.puntaje,
            bonoBloqueo: resPaso4.bonoBloqueo,
            juegoAvanzado: resPaso4.juegoAvanzado,
            enDesventaja: resPaso4.enDesventaja,
            motivo: resPaso4.motivo
          }
        : null,
      motivoAmbiguedad: compuerta.motivo
    };

    try {
      const rGem = await geminiFn(contexto, opcionesGemini, resumenLocales, {
        timeoutMs: cfgN4.timeoutGeminiMs,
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
        resPaso3.error = (rGem && rGem.error) || 'Sin respuesta válida de Gemini N4';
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
      resPaso3.error = (err && err.message) || 'Error inesperado en Gemini N4';
      resPaso3.httpStatus = (err && err.httpStatus) || 0;
      resPaso3.cuotaAgotada = Boolean(
        err && (
          Number(err.httpStatus) === 429 ||
          /\b429\b|RESOURCE_EXHAUSTED/i.test(String(err.message || ''))
        )
      );
    }
  }

  // ---------------------------------------------------------
  // MATRIZ DE DECISIÓN FINAL
  // ---------------------------------------------------------
  const resolucion = resolverMatrizDecisionN4({
    candidatas: listaCandidatas,
    contexto,
    paso1: resPaso1,
    paso2: resPaso2,
    paso3: resPaso3,
    paso4: resPaso4,
    cfgNivel4: cfgN4
  });

  const ganadora = resolucion.ganadora;

  const matrizNivel4 = {
    tipoResolucion: resolucion.tipoResolucion,
    totalVotantes: resolucion.totalVotantes,
    votosGanadora: resolucion.votosGanadora,
    reglaAplicada: resolucion.reglaAplicada,
    fuenteSimulacion,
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
      omitidoPorConsensoLocal: compuerta.motivo === 'consenso_local_3_de_3',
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
        nombre: 'Gemini API',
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
      }
    },
    tablaDecision: resolucion.tablaDecision
  };

  const motivoFinal = `Nivel 4 (${resolucion.reglaAplicada}): ${formatearFichaCorta(ganadora.tile)} por ${ganadora.extreme}.`;

  return {
    tile: { left: ganadora.tile.left, right: ganadora.tile.right },
    extreme: ganadora.extreme,
    pasar: false,
    decisionMeta: {
      nivel: 4,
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
      matrizNivel4,
      solverFinales: resumenSolverFinales,
      rolMano: contexto.rolMano || null,
      alertaRivalUnaFicha: contexto.alertaRivalUnaFicha || null,
      creenciasResumen: construirCreenciasResumen(contexto)
    }
  };
}

module.exports = {
  DEFAULTS_ORQUESTADOR_N4,
  requiereGeminiNivel4,
  resolverMatrizDecisionN4,
  decidirNivel4
};
