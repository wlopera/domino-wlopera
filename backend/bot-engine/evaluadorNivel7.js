'use strict';

/**
 * EvaluadorNivel7 — Motor omnisciente solo-servidor para `N7: Dios (Rayos X)`.
 *
 * Invariantes inviolables:
 * - Recibe el reparto real únicamente vía contenedor interno solo-servidor (`BotDecisionService`).
 * - Cero Monte Carlo (`0` playouts), cero Gemini (`0` cuota), cero señal `+` (`senalRapida: false`).
 * - Reutiliza selectivamente: ordenamiento N1 / doctrina de salida, evaluación de hoja cooperativa
 *   + presión 168 pips / WIN_SCORE = 100 y `resolverRaizAlphaBetaAsync` con tabla de transposiciones.
 * - Presupuesto estricto `<= 700 ms` con `setImmediate` y fallback garantizado desde profundidad >= 2
 *   o evaluación estática omnisciente.
 * - Jamás filtra manos rivales ni pips ocultos en `motivo` o campos visibles durante `gameOver === false`.
 */

const { sumarPips, claveFicha, esDoble } = require('./memoriaPublica');
const { evaluarSalidaLibre } = require('./reglasSalida');
const { puntuarJugadaRapida, decidirNivel1 } = require('./heuristicaNivel1');
const {
  resolverRaizAlphaBetaAsync,
  puntuarEstadoTerminal,
  puntuarHojaHeuristica,
  SOLVER_DEFECTO
} = require('./solverFinales');

const DEFAULTS_N7 = Object.freeze({
  timeoutTotalMs: 700,
  profundidadMinimaGarantizada: 2,
  profundidadMaxima: 28,
  maxEntradasTransposicion: 50000,
  loteNodosSetImmediate: 1500,
  maxNodosPorCandidata: 25000,
  maxNodosTotal: 85000,
  margenDesempateParejaHumanaPips: 2
});

function claveCandidataN7(cand) {
  if (!cand || !cand.tile) return '';
  return `${claveFicha(cand.tile)}:${cand.extreme || 'CENTER'}`;
}

function esFichaValidaN7(ficha) {
  return Boolean(
    ficha &&
    typeof ficha.left === 'number' &&
    typeof ficha.right === 'number' &&
    ficha.left >= 0 &&
    ficha.left <= 6 &&
    ficha.right >= 0 &&
    ficha.right <= 6
  );
}

/**
 * Valida que el reparto real solo-servidor contenga los 4 jugadores de la mesa
 * con manos consistentes y fichas válidas.
 */
function validarRepartoRealN7(manosReales, contexto) {
  if (!manosReales || typeof manosReales !== 'object' || Array.isArray(manosReales)) {
    return null;
  }
  const orden = contexto && contexto.memoria && Array.isArray(contexto.memoria.ordenTurnos)
    ? contexto.memoria.ordenTurnos
    : null;
  if (!orden || orden.length !== 4) {
    return null;
  }

  const copia = {};
  for (let i = 0; i < orden.length; i++) {
    const pid = orden[i];
    const manoRaw = manosReales[pid];
    if (!Array.isArray(manoRaw)) {
      return null;
    }
    if (pid === contexto.botId) {
      if (manoRaw.length !== contexto.mano.length) {
        return null;
      }
      copia[pid] = contexto.mano.map((f) => ({ left: f.left, right: f.right }));
      continue;
    }

    const limpia = [];
    for (let j = 0; j < manoRaw.length; j++) {
      if (!esFichaValidaN7(manoRaw[j])) {
        return null;
      }
      limpia.push({ left: manoRaw[j].left, right: manoRaw[j].right });
    }
    copia[pid] = limpia;
  }

  return copia;
}

/**
 * Ordena las candidatas raíz usando únicamente N1 / doctrina de salida como guía
 * de poda para Alpha-Beta (sin vetar ni descartar opciones legales).
 */
function ordenarCandidatasNivel7(candidatas, contexto) {
  const puntajesOrden = new Map();
  let evalSalida = null;

  if (contexto.esTableroVacio) {
    evalSalida = evaluarSalidaLibre(contexto.mano, {
      requireDoubleSix: false,
      marcadorRival: contexto.marcador ? contexto.marcador.rivales : 0
    });
    const claveRec = evalSalida && evalSalida.jugadaRecomendada
      ? claveCandidataN7(evalSalida.jugadaRecomendada)
      : null;
    const clavesTop = new Set(
      evalSalida && Array.isArray(evalSalida.candidatasTop)
        ? evalSalida.candidatasTop.map((j) => claveCandidataN7(j))
        : []
    );

    const ordenadas = [...candidatas].map((cand) => {
      const clave = claveCandidataN7(cand);
      const pips = sumarPips(cand.tile);
      let score = pips * 2 + (esDoble(cand.tile) ? 18 : 0);
      if (clave === claveRec) score += 200;
      else if (clavesTop.has(clave)) score += 90;
      puntajesOrden.set(clave, score);
      return { cand, score, pips };
    });

    ordenadas.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return b.pips - a.pips;
    });

    return {
      candidatasOrdenadas: ordenadas.map((item) => item.cand),
      evalSalida,
      puntajesOrden
    };
  }

  const ordenadas = [...candidatas].map((cand) => {
    const clave = claveCandidataN7(cand);
    const resN1 = puntuarJugadaRapida(cand, contexto);
    const pips = sumarPips(cand.tile);
    const score = (resN1 && typeof resN1.puntaje === 'number' ? resN1.puntaje : 0) + pips * 0.25;
    puntajesOrden.set(clave, score);
    return { cand, score, pips };
  });

  ordenadas.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return b.pips - a.pips;
  });

  return {
    candidatasOrdenadas: ordenadas.map((item) => item.cand),
    evalSalida: null,
    puntajesOrden
  };
}

/**
 * Ante empates marginales (`<= margenPips`) cuando el compañero en asiento opuesto
 * es humano, prioriza una línea más clara y legible sin sacrificar el desenlace.
 */
function seleccionarDesempateParejaHumana(resultados, contexto, evalSalida, margenPips, perfil = {}) {
  if (!Array.isArray(resultados) || resultados.length === 0) {
    return { elegida: null, desempateParejaHumanaAplicado: false };
  }
  const top = resultados[0];
  const companeroEsHumano = typeof perfil.companeroEsHumano === 'boolean'
    ? perfil.companeroEsHumano
    : Boolean(contexto.roles && contexto.roles.companero && contexto.roles.companero.esBot === false);

  if (resultados.length === 1 || !companeroEsHumano) {
    return { elegida: top, desempateParejaHumanaAplicado: false };
  }

  const bandaValor = Math.max(0, Number(margenPips) || 0) * 24;
  const grupoEmpate = [];
  for (let i = 0; i < resultados.length; i++) {
    const r = resultados[i];
    const mismoDesenlace =
      Boolean(r.cierra100Nosotros) === Boolean(top.cierra100Nosotros) &&
      Boolean(r.cierra100Rivales) === Boolean(top.cierra100Rivales) &&
      Boolean(r.ganoNuestroEquipo) === Boolean(top.ganoNuestroEquipo) &&
      Boolean(r.empate) === Boolean(top.empate);
    if (!mismoDesenlace) continue;

    const difPips = Math.abs((Number(top.difPuntos) || 0) - (Number(r.difPuntos) || 0));
    if (difPips > margenPips) continue;

    const ambosExactos = Boolean(top.esExacto && r.esExacto);
    if (!ambosExactos) {
      const difValor = Math.abs((Number(top.valor) || 0) - (Number(r.valor) || 0));
      if (difValor > bandaValor) continue;
    }

    grupoEmpate.push(r);
  }

  if (grupoEmpate.length <= 1) {
    return { elegida: top, desempateParejaHumanaAplicado: false };
  }

  const claveSalidaRec = evalSalida && evalSalida.jugadaRecomendada
    ? claveCandidataN7(evalSalida.jugadaRecomendada)
    : null;
  const clavesSalidaTop = new Set(
    evalSalida && Array.isArray(evalSalida.candidatasTop)
      ? evalSalida.candidatasTop.map((j) => claveCandidataN7(j))
      : []
  );
  const alerta = contexto.alertaRivalUnaFicha || null;
  const pintaPeligroRival = alerta && alerta.rivalSiguienteA1Ficha && typeof alerta.ultimaPintaRivalSiguiente === 'number'
    ? alerta.ultimaPintaRivalSiguiente
    : null;
  const equipoEsMano = Boolean(contexto.rolMano && contexto.rolMano.miEquipoEsMano);

  let mejor = grupoEmpate[0];
  let mejorClaridad = -Infinity;

  for (let i = 0; i < grupoEmpate.length; i++) {
    const item = grupoEmpate[i];
    const cand = item.candidata;
    let claridad = 0;

    if (cand.mataPintaActivaCompanero) claridad -= 30;
    if (cand.afectaCompanero) claridad -= 25;
    if (pintaPeligroRival !== null && cand.extremosResultantes) {
      const { leftValue, rightValue } = cand.extremosResultantes;
      if (leftValue === pintaPeligroRival || rightValue === pintaPeligroRival) {
        claridad -= 25;
      }
    }

    if (cand.cuadraAPintaCompanero) claridad += 28;
    if (cand.apoyaCompanero) claridad += 20;
    if (cand.pinchaRivalSiguiente) claridad += 15;
    if (cand.cortaPintaActivaRival) claridad += equipoEsMano ? 10 : 16;
    if (equipoEsMano && cand.cuadraMatandoPintaCompanero) claridad -= 12;

    if (contexto.esTableroVacio) {
      const clave = claveCandidataN7(cand);
      if (clave === claveSalidaRec) claridad += 20;
      else if (clavesSalidaTop.has(clave)) claridad += 10;
    }

    claridad += sumarPips(cand.tile) * 0.5;

    if (claridad > mejorClaridad) {
      mejorClaridad = claridad;
      mejor = item;
    }
  }

  return {
    elegida: mejor,
    desempateParejaHumanaAplicado: claveCandidataN7(mejor.candidata) !== claveCandidataN7(top.candidata)
  };
}

function quitarFichaCopia(mano, tile) {
  const clave = claveFicha(tile);
  const res = [];
  let removida = false;
  for (let i = 0; i < mano.length; i++) {
    if (!removida && claveFicha(mano[i]) === clave) {
      removida = true;
      continue;
    }
    res.push({ left: mano[i].left, right: mano[i].right });
  }
  return res;
}

/**
 * Evaluación estática omnisciente de 1 paso (respaldo si el solver no retorna resultados).
 */
function evaluarFallbackEstaticoOmnisciente(estadoInicial, candidatas) {
  const ordenTurnos = estadoInicial.ordenTurnos;
  const botId = ordenTurnos[estadoInicial.idxTurnoInicial];
  const manoBase = estadoInicial.manos[botId] || [];

  const resultados = candidatas.map((cand) => {
    const manoTras = quitarFichaCopia(manoBase, cand.tile);
    const pintasTras = estadoInicial.pintasEnMesa.slice();
    pintasTras[cand.tile.left] += 1;
    if (cand.tile.right !== cand.tile.left) {
      pintasTras[cand.tile.right] += 1;
    }
    const manosMundo = {
      ...estadoInicial.manos,
      [botId]: manoTras
    };
    const candEsDoble = esDoble(cand.tile);
    const ultimoIzqEsDoble = cand.extreme === 'LEFT' || cand.extreme === 'CENTER'
      ? candEsDoble
      : Boolean(estadoInicial.ultimoIzqEsDoble);
    const ultimoDerEsDoble = cand.extreme === 'RIGHT' || cand.extreme === 'CENTER'
      ? candEsDoble
      : Boolean(estadoInicial.ultimoDerEsDoble);

    let resEval;
    if (manoTras.length === 0) {
      resEval = {
        ...puntuarEstadoTerminal(
          manosMundo,
          ordenTurnos,
          estadoInicial.equipoPorJugador,
          estadoInicial.miEquipo,
          estadoInicial.marcadorNosotros,
          estadoInicial.marcadorRivales,
          estadoInicial.metaPuntos,
          botId,
          1
        ),
        esExacto: true
      };
    } else if (
      cand.extremosResultantes.leftValue === cand.extremosResultantes.rightValue &&
      pintasTras[cand.extremosResultantes.leftValue] >= 7
    ) {
      resEval = {
        ...puntuarEstadoTerminal(
          manosMundo,
          ordenTurnos,
          estadoInicial.equipoPorJugador,
          estadoInicial.miEquipo,
          estadoInicial.marcadorNosotros,
          estadoInicial.marcadorRivales,
          estadoInicial.metaPuntos,
          null,
          1
        ),
        esExacto: true
      };
    } else {
      resEval = {
        ...puntuarHojaHeuristica(
          manosMundo,
          ordenTurnos,
          estadoInicial.equipoPorJugador,
          estadoInicial.miEquipo,
          {
            leftValue: cand.extremosResultantes.leftValue,
            rightValue: cand.extremosResultantes.rightValue,
            ultimoIzqEsDoble,
            ultimoDerEsDoble,
            pasesConsecutivos: 0,
            marcadorNosotros: estadoInicial.marcadorNosotros,
            marcadorRivales: estadoInicial.marcadorRivales,
            metaPuntos: estadoInicial.metaPuntos
          }
        ),
        esExacto: false
      };
    }

    return {
      candidata: cand,
      ...resEval,
      nodosEvaluados: 1
    };
  });

  resultados.sort((a, b) => {
    if (b.valor !== a.valor) return b.valor - a.valor;
    if (b.difPuntos !== a.difPuntos) return b.difPuntos - a.difPuntos;
    return sumarPips(b.candidata.tile) - sumarPips(a.candidata.tile);
  });

  return resultados;
}

function construirEstadoInicialN7(contexto, manosReales) {
  const memoria = contexto.memoria;
  const ordenTurnos = memoria.ordenTurnos;
  const equipoPorJugador = {};
  for (let i = 0; i < ordenTurnos.length; i++) {
    const pid = ordenTurnos[i];
    equipoPorJugador[pid] = memoria.jugadores[pid].equipo;
  }

  const pintasEnMesa = [
    memoria.pintasEnMesa[0] || 0,
    memoria.pintasEnMesa[1] || 0,
    memoria.pintasEnMesa[2] || 0,
    memoria.pintasEnMesa[3] || 0,
    memoria.pintasEnMesa[4] || 0,
    memoria.pintasEnMesa[5] || 0,
    memoria.pintasEnMesa[6] || 0
  ];

  const ultimoIzqEsDoble = Boolean(
    !contexto.esTableroVacio &&
    memoria.tablero &&
    memoria.tablero.ultimoEnExtremo &&
    memoria.tablero.ultimoEnExtremo.LEFT &&
    esDoble(memoria.tablero.ultimoEnExtremo.LEFT)
  );
  const ultimoDerEsDoble = Boolean(
    !contexto.esTableroVacio &&
    memoria.tablero &&
    memoria.tablero.ultimoEnExtremo &&
    memoria.tablero.ultimoEnExtremo.RIGHT &&
    esDoble(memoria.tablero.ultimoEnExtremo.RIGHT)
  );

  return {
    ordenTurnos,
    equipoPorJugador,
    miEquipo: contexto.roles.yo.equipo,
    marcadorNosotros: contexto.marcador ? (Number(contexto.marcador.nosotros) || 0) : 0,
    marcadorRivales: contexto.marcador ? (Number(contexto.marcador.rivales) || 0) : 0,
    metaPuntos: contexto.marcador ? (Number(contexto.marcador.meta) || 100) : 100,
    manos: manosReales,
    pintasEnMesa,
    idxTurnoInicial: ordenTurnos.indexOf(contexto.botId),
    leftValue: memoria.tablero && memoria.tablero.extremos ? memoria.tablero.extremos.leftValue : null,
    rightValue: memoria.tablero && memoria.tablero.extremos ? memoria.tablero.extremos.rightValue : null,
    ultimoIzqEsDoble,
    ultimoDerEsDoble,
    pasesConsecutivos: memoria.meta ? (Number(memoria.meta.pasesConsecutivos) || 0) : 0
  };
}

/**
 * Resuelve la jugada para `N7: Dios (Rayos X)` en servidor con presupuesto <= 700 ms.
 */
async function decidirNivel7({
  contexto,
  candidatas,
  contextoServidor = null,
  config = {},
  perfil = {},
  inicio = Date.now()
} = {}) {
  const cfgN7 = (config && config.nivel7) || {};
  const manosRealesValidas = validarRepartoRealN7(
    contextoServidor && contextoServidor.manosReales,
    contexto
  );

  if (!manosRealesValidas) {
    const resFallback = decidirNivel1(contexto);
    const tileFallback = resFallback && resFallback.jugada ? resFallback.jugada.tile : candidatas[0].tile;
    const extremeFallback = resFallback && resFallback.jugada ? resFallback.jugada.extreme : candidatas[0].extreme;
    return {
      tile: tileFallback,
      extreme: extremeFallback,
      pasar: false,
      senalRapida: false,
      decisionMeta: {
        nivel: 7,
        origen: 'n7_fallback_sin_reparto',
        fuenteSimulacion: 'solver_n7',
        motivo: 'Motor N7: respaldo local seguro.',
        tiempoMs: Date.now() - inicio,
        rankingMC: [],
        respuestaGemini: null,
        vetadasTranca: 0,
        usoGemini: false,
        repartoRealDisponible: false,
        n7Resumen: null,
        rolMano: contexto.rolMano || null,
        alertaRivalUnaFicha: contexto.alertaRivalUnaFicha || null,
        presionPuntos: null,
        creenciasResumen: null
      }
    };
  }

  const estadoInicial = construirEstadoInicialN7(contexto, manosRealesValidas);
  const { candidatasOrdenadas, evalSalida } = ordenarCandidatasNivel7(candidatas, contexto);

  const timeoutCfg = typeof cfgN7.timeoutTotalMs === 'number'
    ? cfgN7.timeoutTotalMs
    : DEFAULTS_N7.timeoutTotalMs;
  const timeoutPerfil = typeof perfil.timeoutTotalMs === 'number' && perfil.timeoutTotalMs > 0
    ? perfil.timeoutTotalMs
    : timeoutCfg;
  const timeoutTotalMs = Math.max(50, Math.min(timeoutCfg, timeoutPerfil));
  const margenMs = Math.min(45, Math.max(15, Math.floor(timeoutTotalMs * 0.08)));
  const deadlineMs = inicio + Math.max(30, timeoutTotalMs - margenMs);

  const profundidadMinimaGarantizada = Math.max(
    2,
    Number(cfgN7.profundidadMinimaGarantizada) || DEFAULTS_N7.profundidadMinimaGarantizada
  );
  const maxProfundidad = Math.max(
    profundidadMinimaGarantizada,
    Number(cfgN7.profundidadMaxima) || DEFAULTS_N7.profundidadMaxima
  );
  const maxEntradasTransposicion = Math.max(
    1000,
    Number(cfgN7.maxEntradasTransposicion) || DEFAULTS_N7.maxEntradasTransposicion
  );
  const loteNodosSetImmediate = Math.max(
    200,
    Number(cfgN7.loteNodosSetImmediate) || SOLVER_DEFECTO.loteNodosSetImmediate
  );
  const margenPips = typeof cfgN7.margenDesempateParejaHumanaPips === 'number'
    ? cfgN7.margenDesempateParejaHumanaPips
    : DEFAULTS_N7.margenDesempateParejaHumanaPips;

  // TT aislada por equipo para la mano actual (reutiliza podas solo dentro del mismo equipo)
  const tt =
    contextoServidor &&
    contextoServidor.ttPorEquipo &&
    contextoServidor.ttPorEquipo[estadoInicial.miEquipo] instanceof Map
      ? contextoServidor.ttPorEquipo[estadoInicial.miEquipo]
      : new Map();

  let resSolver = null;
  let usoFallbackEstatico = false;
  try {
    resSolver = await resolverRaizAlphaBetaAsync(estadoInicial, candidatasOrdenadas, {
      maxNodosPorMundo: DEFAULTS_N7.maxNodosPorCandidata,
      maxNodosTotal: DEFAULTS_N7.maxNodosTotal,
      maxProfundidad,
      profundidadMinimaGarantizada,
      deadlineMs,
      maxEntradasTransposicion,
      loteNodosSetImmediate,
      tt
    });
  } catch {
    resSolver = null;
  }

  let resultados = resSolver && resSolver.ok && Array.isArray(resSolver.resultados) && resSolver.resultados.length > 0
    ? resSolver.resultados
    : null;

  if (!resultados) {
    resultados = evaluarFallbackEstaticoOmnisciente(estadoInicial, candidatasOrdenadas);
    usoFallbackEstatico = true;
  }

  const { elegida, desempateParejaHumanaAplicado } = seleccionarDesempateParejaHumana(
    resultados,
    contexto,
    evalSalida,
    margenPips,
    perfil
  );

  const candidataGanadora = elegida ? elegida.candidata : candidatasOrdenadas[0];
  const tiempoMs = Date.now() - inicio;
  const profundidadAlcanzada = usoFallbackEstatico
    ? 1
    : (resSolver ? resSolver.profundidadAlcanzada : 1);
  const nodosEvaluados = usoFallbackEstatico
    ? resultados.length
    : (resSolver ? resSolver.nodosEvaluados : 0);
  const esExacto = Boolean(!usoFallbackEstatico && resSolver && resSolver.esExacto);
  const origen = usoFallbackEstatico
    ? 'n7_fallback_estatico'
    : (esExacto ? 'n7_solver_exacto' : 'n7_solver_acotado');

  return {
    tile: { left: candidataGanadora.tile.left, right: candidataGanadora.tile.right },
    extreme: candidataGanadora.extreme,
    pasar: false,
    senalRapida: false,
    decisionMeta: {
      nivel: 7,
      origen,
      fuenteSimulacion: 'solver_n7',
      motivo: `Motor N7 Alpha-Beta (profundidad ${profundidadAlcanzada}, ${nodosEvaluados} nodos, ${tiempoMs} ms).`,
      tiempoMs,
      rankingMC: [],
      respuestaGemini: null,
      vetadasTranca: 0,
      usoGemini: false,
      repartoRealDisponible: true,
      n7Resumen: {
        profundidadAlcanzada,
        esExacto,
        nodosEvaluados,
        ttEntradas: resSolver ? (resSolver.ttEntradas || tt.size) : tt.size,
        timeoutAlcanzado: Boolean(resSolver && resSolver.timeoutAlcanzado),
        desempateParejaHumanaAplicado,
        difPuntosProyectado: elegida && typeof elegida.difPuntos === 'number' ? elegida.difPuntos : null,
        cierra100Nosotros: Boolean(elegida && elegida.cierra100Nosotros)
      },
      rolMano: contexto.rolMano || null,
      alertaRivalUnaFicha: contexto.alertaRivalUnaFicha || null,
      presionPuntos: null,
      creenciasResumen: null
    }
  };
}

module.exports = {
  DEFAULTS_N7,
  validarRepartoRealN7,
  ordenarCandidatasNivel7,
  seleccionarDesempateParejaHumana,
  evaluarFallbackEstaticoOmnisciente,
  decidirNivel7
};
