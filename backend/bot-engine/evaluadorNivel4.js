'use strict';

/**
 * EvaluadorNivel4 — Evaluadores deterministas exclusivos de Nivel 4 (Pasos 1 y 4).
 *
 * Responsabilidades:
 * - Paso 1 (`evaluarEstadisticaBasicaN4`): prioriza jugadas legales que aseguren
 *   continuidad de mano / salida respondiendo con la pinta más frecuente en mano.
 * - Paso 4 (`evaluarHeuristicaCooperativaN4`): puntúa jugadas usando exclusivamente
 *   estado público con fallas 100% confirmadas (bloqueo estratégico, cooperación
 *   con el compañero y control de tantos en juego avanzado/desventaja).
 * - Bono de bloqueo (`calcularBonoBloqueoN4`): aporte acotado [0..bonoBloqueoMax]
 *   para el desempate compuesto `MC% + bonoBloqueo` en la Matriz de Decisión Final.
 *
 * Invariantes:
 * - Aislado de N1, N2 y N3 (no modifica heuristicaNivel1.js ni reglasSalida.js).
 * - Solo consume fallas 100% confirmadas (`fallasConfirmadas` y `pintasMuertas`).
 * - Cero mutación de `contexto` o `memoria`.
 */

const {
  PINTAS,
  esDoble,
  sumarPips,
  claveFicha
} = require('./memoriaPublica');
const { resolverDuenoExtremos } = require('./contextoBot');
const { evaluarFinalDosFichas } = require('./solverFinales');

const DEFAULTS_N4 = Object.freeze({
  bonoBloqueoMax: 15,
  umbralJuegoAvanzadoMesa: 12,
  umbralJuegoAvanzadoMano: 3,
  umbralDesventajaPips: 25
});

function resolverCfgN4(cfgNivel4 = {}) {
  return {
    bonoBloqueoMax: typeof cfgNivel4.bonoBloqueoMax === 'number'
      ? cfgNivel4.bonoBloqueoMax
      : DEFAULTS_N4.bonoBloqueoMax,
    umbralJuegoAvanzadoMesa: typeof cfgNivel4.umbralJuegoAvanzadoMesa === 'number'
      ? cfgNivel4.umbralJuegoAvanzadoMesa
      : DEFAULTS_N4.umbralJuegoAvanzadoMesa,
    umbralJuegoAvanzadoMano: typeof cfgNivel4.umbralJuegoAvanzadoMano === 'number'
      ? cfgNivel4.umbralJuegoAvanzadoMano
      : DEFAULTS_N4.umbralJuegoAvanzadoMano,
    umbralDesventajaPips: typeof cfgNivel4.umbralDesventajaPips === 'number'
      ? cfgNivel4.umbralDesventajaPips
      : DEFAULTS_N4.umbralDesventajaPips
  };
}

/**
 * Identificador canónico de una jugada (ficha + extremo) para comparar votos entre pasos.
 */
function claveJugadaN4(jugada) {
  if (!jugada || !jugada.tile) return '';
  return `${claveFicha(jugada.tile)}@${jugada.extreme}`;
}

function pintaFallaConfirmada(registroJugador, pinta, pintasMuertas, creencias = null) {
  if (pinta === null || pinta === undefined) return false;
  if (Array.isArray(pintasMuertas) && pintasMuertas.includes(pinta)) return true;
  if (
    registroJugador &&
    Array.isArray(registroJugador.fallasConfirmadas) &&
    registroJugador.fallasConfirmadas.includes(pinta)
  ) {
    return true;
  }
  if (
    registroJugador &&
    creencias &&
    creencias.consistente &&
    creencias.fallasExtendidas100 &&
    Array.isArray(creencias.fallasExtendidas100[registroJugador.id]) &&
    creencias.fallasExtendidas100[registroJugador.id].includes(pinta)
  ) {
    return true;
  }
  return false;
}

function mapearAutoDominoDosFichas(contexto) {
  const mapa = new Map();
  if (!contexto || contexto.esTableroVacio || !Array.isArray(contexto.mano) || contexto.mano.length !== 2) {
    return mapa;
  }
  const evalDos = evaluarFinalDosFichas(contexto);
  if (!evalDos.encontrada || !Array.isArray(evalDos.candidatasGanadoras)) {
    return mapa;
  }
  for (let i = 0; i < evalDos.candidatasGanadoras.length; i++) {
    const item = evalDos.candidatasGanadoras[i];
    mapa.set(claveJugadaN4(item.candidata), item);
  }
  return mapa;
}

function calcularPintasMuertasTrasJugada(memoria, tile) {
  const pintasTras = { ...memoria.pintasEnMesa };
  pintasTras[tile.left] = (pintasTras[tile.left] || 0) + 1;
  if (tile.right !== tile.left) {
    pintasTras[tile.right] = (pintasTras[tile.right] || 0) + 1;
  }
  const muertas = [];
  for (let i = 0; i < PINTAS.length; i++) {
    const p = PINTAS[i];
    if (pintasTras[p] >= 7) {
      muertas.push(p);
    }
  }
  return muertas;
}

function contarFrecuenciaManoSinFicha(mano, fichaExcluida) {
  const claveExcluida = claveFicha(fichaExcluida);
  const conteo = {};
  for (let i = 0; i < PINTAS.length; i++) {
    conteo[PINTAS[i]] = 0;
  }

  let removida = false;
  for (let i = 0; i < mano.length; i++) {
    const ficha = mano[i];
    if (!removida && claveFicha(ficha) === claveExcluida) {
      removida = true;
      continue;
    }
    conteo[ficha.left] += 1;
    if (ficha.right !== ficha.left) {
      conteo[ficha.right] += 1;
    }
  }
  return conteo;
}

function obtenerPintaMasFrecuente(conteoPintas) {
  let mejorPinta = null;
  let maxFrecuencia = -1;

  for (let i = 0; i < PINTAS.length; i++) {
    const p = PINTAS[i];
    const freq = conteoPintas[p] || 0;
    if (freq > maxFrecuencia || (freq === maxFrecuencia && (mejorPinta === null || p > mejorPinta))) {
      maxFrecuencia = freq;
      mejorPinta = p;
    }
  }

  return { pinta: mejorPinta, frecuencia: Math.max(0, maxFrecuencia) };
}

function ordenarEvaluacionesDeterminista(evaluadas) {
  evaluadas.sort((a, b) => {
    if (b.puntaje !== a.puntaje) return b.puntaje - a.puntaje;
    const pipsDiff = sumarPips(b.candidata.tile) - sumarPips(a.candidata.tile);
    if (pipsDiff !== 0) return pipsDiff;
    const claveA = claveJugadaN4(a.candidata);
    const claveB = claveJugadaN4(b.candidata);
    return claveB.localeCompare(claveA);
  });
}

/**
 * Resuelve las señales públicas activas del compañero para una candidata (dueño real de cada
 * punta, última pinta abierta del compañero, cuadre a favor/en contra y rol Mano del compañero).
 * Funciona tanto con `contexto.contextoCompanero` como con contextos mínimos de pruebas.
 */
function evaluarSenalesCompaneroCandidata(cand, contexto, respaldoNuevaOverride = null) {
  const roles = (contexto && contexto.roles) || {};
  const companero = roles.companero || null;
  const rivalSiguiente = roles.rivalSiguiente || null;
  const rivalAnterior = roles.rivalAnterior || null;
  const rolMano = (contexto && contexto.rolMano) || null;
  const ctxComp = (contexto && contexto.contextoCompanero) || null;
  const duenoExtremos = (ctxComp && ctxComp.duenoExtremos)
    || (contexto && contexto.memoria ? resolverDuenoExtremos(contexto.memoria) : { LEFT: null, RIGHT: null });

  const companeroEsMano = ctxComp
    ? Boolean(ctxComp.companeroEsMano)
    : Boolean(companero && rolMano && rolMano.salidorId && rolMano.salidorId === companero.id);

  let ultimaPintaCompanero = ctxComp && typeof ctxComp.ultimaPintaCompanero === 'number'
    ? ctxComp.ultimaPintaCompanero
    : null;
  if (
    ultimaPintaCompanero === null &&
    companero &&
    Array.isArray(companero.pintasAbiertas) &&
    companero.pintasAbiertas.length > 0
  ) {
    ultimaPintaCompanero = companero.pintasAbiertas[companero.pintasAbiertas.length - 1];
  }

  const pintasActivasCompanero = ctxComp && Array.isArray(ctxComp.pintasActivasCompanero)
    ? ctxComp.pintasActivasCompanero
    : [];

  const { leftValue: newLeft, rightValue: newRight } = cand.extremosResultantes || {};
  const otroLado = cand.extreme === 'LEFT' ? 'RIGHT' : (cand.extreme === 'RIGHT' ? 'LEFT' : null);
  const duenoExtremoJugado = cand.extreme === 'LEFT' || cand.extreme === 'RIGHT'
    ? duenoExtremos[cand.extreme]
    : null;
  const duenoOtroExtremo = otroLado ? duenoExtremos[otroLado] : null;
  const esCuadre = Boolean(cand.extreme !== 'CENTER' && newLeft !== null && newLeft === newRight);

  const mataPintaActivaCompanero = typeof cand.mataPintaActivaCompanero === 'boolean'
    ? cand.mataPintaActivaCompanero
    : Boolean(
        companero &&
        cand.extreme !== 'CENTER' &&
        duenoExtremoJugado === companero.id &&
        cand.nuevaPunta !== cand.conectaPinta
      );

  const cuadraAPintaCompanero = typeof cand.cuadraAPintaCompanero === 'boolean'
    ? cand.cuadraAPintaCompanero
    : Boolean(
        esCuadre &&
        !cand.afectaCompanero &&
        !mataPintaActivaCompanero &&
        companero &&
        (
          duenoOtroExtremo === companero.id ||
          (cand.nuevaPunta !== null && cand.nuevaPunta === ultimaPintaCompanero)
        )
      );

  const cuadraMatandoPintaCompanero = typeof cand.cuadraMatandoPintaCompanero === 'boolean'
    ? cand.cuadraMatandoPintaCompanero
    : Boolean(esCuadre && mataPintaActivaCompanero);

  const cortaPintaActivaRival = typeof cand.cortaPintaActivaRival === 'boolean'
    ? cand.cortaPintaActivaRival
    : Boolean(
        cand.extreme !== 'CENTER' &&
        cand.conectaPinta !== null &&
        cand.nuevaPunta !== cand.conectaPinta &&
        !mataPintaActivaCompanero &&
        (
          (rivalSiguiente && duenoExtremoJugado === rivalSiguiente.id) ||
          (rivalAnterior && duenoExtremoJugado === rivalAnterior.id)
        )
      );

  const apoyaPintaActivaOReciente = Boolean(
    cand.nuevaPunta !== null &&
    (
      cand.nuevaPunta === ultimaPintaCompanero ||
      pintasActivasCompanero.includes(cand.nuevaPunta) ||
      (companero && duenoOtroExtremo === companero.id && esCuadre)
    )
  );

  const misFichas = Array.isArray(contexto && contexto.mano) ? contexto.mano.length : 7;
  const respaldoNueva = typeof respaldoNuevaOverride === 'number'
    ? respaldoNuevaOverride
    : (cand.nuevaPunta !== null
      ? Math.max(0, ((contexto && contexto.misPintasEnMano && contexto.misPintasEnMano[cand.nuevaPunta]) || 0) - 1)
      : 0);

  // Justificación táctica para tomar el control propio sobre la pinta activa del compañero:
  // 4+ fichas de esa pinta (3+ restantes), cierre inminente con respaldo fuerte o doble en mano corta.
  const tieneDominioPropioAbrumador = Boolean(
    respaldoNueva >= 3 ||
    (respaldoNueva >= 2 && misFichas <= 3) ||
    (esDoble(cand.tile) && misFichas <= 3)
  );

  return {
    companeroEsMano,
    ultimaPintaCompanero,
    esCuadre,
    mataPintaActivaCompanero,
    cuadraAPintaCompanero,
    cuadraMatandoPintaCompanero,
    cortaPintaActivaRival,
    apoyaPintaActivaOReciente,
    tieneDominioPropioAbrumador
  };
}

/**
 * PASO 1 (Nivel 4): Evaluación Estadística Básica.
 * - Evalúa las candidatas legales ya depuradas (sin doble sobre doble, sin espejo,
 *   sin tranca insegura).
 * - Prioriza continuidad de mano y respuesta con la pinta más frecuente en la mano
 *   (asegurando salida o control de extremos propios).
 */
function evaluarEstadisticaBasicaN4(contexto, candidatasEntrada = null) {
  const candidatas = Array.isArray(candidatasEntrada)
    ? candidatasEntrada
    : (contexto && contexto.candidatas) || [];

  if (candidatas.length === 0) {
    return {
      paso: 'paso1_estadistica',
      jugada: null,
      claveJugada: null,
      motivo: 'Sin candidatas legales para evaluar en Paso 1.',
      ranking: []
    };
  }

  const frecuenciasActuales = contexto.misPintasEnMano || {};
  const { pinta: pintaDominante, frecuencia: maxFrecuenciaMano } = obtenerPintaMasFrecuente(frecuenciasActuales);
  const autoDominoMapa = mapearAutoDominoDosFichas(contexto);

  const evaluadas = [];
  for (let i = 0; i < candidatas.length; i++) {
    const cand = candidatas[i];
    const tile = cand.tile;
    const tranca = cand.evaluacionTranca || {};
    const pips = sumarPips(tile);
    const esFichaDoble = esDoble(tile);
    const autoDomino = autoDominoMapa.get(claveJugadaN4(cand)) || null;

    // Casos terminales deterministas
    if (tranca.esDominoInmediato) {
      evaluadas.push({
        candidata: cand,
        puntaje: 10000,
        frecuenciaNuevaPunta: 0,
        motivo: 'Última ficha en mano: victoria inmediata por dominó.'
      });
      continue;
    }

    if (autoDomino) {
      const puntajeAuto =
        8000 +
        (autoDomino.esCuadreSellado ? 200 : 0) +
        autoDomino.pipsPrimera * 10 +
        autoDomino.pipsSegunda;
      evaluadas.push({
        candidata: cand,
        puntaje: puntajeAuto,
        frecuenciaNuevaPunta: 1,
        motivo: `Auto-dominó garantizado en 2 turnos: ${autoDomino.razon}.`
      });
      continue;
    }

    if (tranca.cierraMesa && tranca.tranca100Segura) {
      evaluadas.push({
        candidata: cand,
        puntaje: 5000 + (tranca.peorCasoRivales - tranca.peorCasoNosotros),
        frecuenciaNuevaPunta: 0,
        motivo: `Tranca 100% segura (${tranca.peorCasoNosotros} vs ${tranca.peorCasoRivales} pts).`
      });
      continue;
    }

    const conteoRestante = contarFrecuenciaManoSinFicha(contexto.mano || [], tile);
    const { leftValue: newLeft, rightValue: newRight } = cand.extremosResultantes;
    const respaldoIzq = conteoRestante[newLeft] || 0;
    const respaldoDer = newRight === newLeft ? respaldoIzq : (conteoRestante[newRight] || 0);
    const respaldoAmbos = respaldoIzq > 0 && respaldoDer > 0;
    const respaldoTotalExtremos = newLeft === newRight ? respaldoIzq : (respaldoIzq + respaldoDer);

    let puntaje = 0;
    const razones = [];

    if (contexto.esTableroVacio) {
      // En salida libre, priorizar la pinta más frecuente en mano (o doble alto en pelo)
      const freqIzq = frecuenciasActuales[tile.left] || 0;
      const freqDer = tile.right === tile.left ? freqIzq : (frecuenciasActuales[tile.right] || 0);
      const sumaFrecuencias = tile.left === tile.right ? freqIzq * 2 : (freqIzq + freqDer);
      puntaje += sumaFrecuencias * 14;

      if (esFichaDoble && tile.left >= 4 && freqIzq === 1) {
        puntaje += 45 + tile.left * 4;
        razones.push(`doble alto en pelo [${tile.left}|${tile.right}]`);
      } else if (esFichaDoble) {
        puntaje += 18 + tile.left * 2;
        razones.push(`asegura salida con doble [${tile.left}|${tile.right}]`);
      }

      if (tile.left === pintaDominante || tile.right === pintaDominante) {
        puntaje += 16;
        razones.push(`usa pinta más frecuente en mano (${pintaDominante}, ×${maxFrecuenciaMano})`);
      }

      puntaje += pips * 1.4;
    } else {
      const nuevaPunta = cand.nuevaPunta;
      const freqNuevaAntes = nuevaPunta !== null ? (frecuenciasActuales[nuevaPunta] || 0) : 0;
      const respaldoNueva = nuevaPunta !== null ? (conteoRestante[nuevaPunta] || 0) : 0;

      // 1. Responder/orientar el juego hacia la pinta más frecuente en la mano
      puntaje += respaldoNueva * 18;
      if (nuevaPunta !== null && nuevaPunta === pintaDominante && respaldoNueva > 0) {
        puntaje += 18;
        razones.push(`abre pinta dominante en mano (${pintaDominante})`);
      } else if (respaldoNueva >= 2) {
        razones.push(`alto respaldo en nueva punta ${nuevaPunta} (${respaldoNueva} fichas)`);
      } else if (freqNuevaAntes > 0 && respaldoNueva === 0) {
        puntaje -= 6;
      }

      // 2. Continuidad de ambos extremos (evitar quedarse sin salida en el próximo turno)
      if (respaldoAmbos) {
        puntaje += 14;
        razones.push('mantiene cobertura en ambos extremos');
      } else if (respaldoTotalExtremos === 0) {
        puntaje -= 18;
        razones.push('riesgo de quedar sin respuesta en ambos extremos');
      } else {
        puntaje += respaldoTotalExtremos * 4;
      }

      // 3. Evacuar dobles oportunamente para no quedar ahorcado
      if (esFichaDoble) {
        const oxigeno = (contexto.oxigenoOculto && contexto.oxigenoOculto[tile.left]) || 0;
        puntaje += 12 + tile.left * 2 + (oxigeno <= 2 ? 12 : 0);
        razones.push(`evacúa doble [${tile.left}|${tile.right}]`);
      }

      // 4. Descarga moderada de puntos como desempate estadístico
      puntaje += pips * 1.1;

      // 5. Respeto básico de pareja: evitar matar la pinta activa del compañero sin dominio abrumador
      const senalesComp = evaluarSenalesCompaneroCandidata(cand, contexto, respaldoNueva);
      if (senalesComp.cuadraAPintaCompanero && !cand.afectaCompanero) {
        puntaje += senalesComp.companeroEsMano ? 16 : 12;
        razones.push(`cuadra a la pinta del compañero (${cand.nuevaPunta})`);
      }
      if (
        senalesComp.mataPintaActivaCompanero &&
        !cand.pinchaRivalSiguiente &&
        !senalesComp.tieneDominioPropioAbrumador
      ) {
        let castigo = 14;
        if (senalesComp.cuadraMatandoPintaCompanero) castigo += 10;
        if (senalesComp.companeroEsMano) castigo += 4;
        puntaje -= castigo;
        razones.push(`evita matar pinta activa del compañero (${cand.conectaPinta})`);
      }

      if (tranca.cierraMesa && !tranca.tranca100Segura) {
        puntaje -= 500;
        razones.push('tranca forzada sin certeza');
      }
    }

    evaluadas.push({
      candidata: cand,
      puntaje: Number(puntaje.toFixed(2)),
      frecuenciaNuevaPunta: cand.nuevaPunta !== null ? (conteoRestante[cand.nuevaPunta] || 0) : 0,
      motivo: razones.length > 0
        ? `Paso 1 (Estadística): ${razones.join(', ')}.`
        : `Paso 1 (Estadística): mejor balance de frecuencias y descarga (${pips} pts).`
    });
  }

  ordenarEvaluacionesDeterminista(evaluadas);
  const mejor = evaluadas[0];

  return {
    paso: 'paso1_estadistica',
    jugada: mejor.candidata,
    claveJugada: claveJugadaN4(mejor.candidata),
    puntaje: mejor.puntaje,
    motivo: mejor.motivo,
    pintaDominanteMano: pintaDominante,
    ranking: evaluadas.map((item) => ({
      claveJugada: claveJugadaN4(item.candidata),
      tile: { left: item.candidata.tile.left, right: item.candidata.tile.right },
      extreme: item.candidata.extreme,
      nuevaPunta: item.candidata.nuevaPunta,
      puntaje: item.puntaje,
      frecuenciaNuevaPunta: item.frecuenciaNuevaPunta,
      motivo: item.motivo
    }))
  };
}

/**
 * Calcula el bono acotado de bloqueo estratégico + cooperación [0 .. bonoBloqueoMax]
 * basado estrictamente en fallas 100% confirmadas y pintas públicas abiertas.
 * Se suma al porcentaje de victoria de Monte Carlo en caso de desempate sin consenso.
 */
function calcularBonoBloqueoN4(candidata, contexto, cfgNivel4 = {}) {
  if (!candidata || !contexto || !contexto.roles || !contexto.memoria) {
    return {
      bono: 0,
      pinchaRivalSiguiente: false,
      bloqueaRivalSiguiente: false,
      bloqueaRivalAnterior: false,
      afectaCompanero: false,
      apoyaCompanero: false,
      cortaPintaRival: false
    };
  }

  const cfg = resolverCfgN4(cfgNivel4);
  const { rivalSiguiente, companero, rivalAnterior } = contexto.roles;
  const creencias = contexto.creencias || null;
  const alerta = contexto.alertaRivalUnaFicha || null;
  const { leftValue: newLeft, rightValue: newRight } = candidata.extremosResultantes;
  const pintasMuertasTras = calcularPintasMuertasTrasJugada(contexto.memoria, candidata.tile);

  const pinchaRivalSiguiente =
    pintaFallaConfirmada(rivalSiguiente, newLeft, pintasMuertasTras, creencias) &&
    pintaFallaConfirmada(rivalSiguiente, newRight, pintasMuertasTras, creencias);

  const bloqueaRivalSiguiente =
    candidata.nuevaPunta !== null &&
    pintaFallaConfirmada(rivalSiguiente, candidata.nuevaPunta, pintasMuertasTras, creencias);

  const pinchaRivalAnterior =
    pintaFallaConfirmada(rivalAnterior, newLeft, pintasMuertasTras, creencias) &&
    pintaFallaConfirmada(rivalAnterior, newRight, pintasMuertasTras, creencias);

  const bloqueaRivalAnterior =
    candidata.nuevaPunta !== null &&
    pintaFallaConfirmada(rivalAnterior, candidata.nuevaPunta, pintasMuertasTras, creencias);

  const afectaCompanero =
    candidata.nuevaPunta !== null &&
    pintaFallaConfirmada(companero, candidata.nuevaPunta, pintasMuertasTras, creencias);

  const pinchaCompanero =
    pintaFallaConfirmada(companero, newLeft, pintasMuertasTras, creencias) &&
    pintaFallaConfirmada(companero, newRight, pintasMuertasTras, creencias);

  const senalesComp = evaluarSenalesCompaneroCandidata(candidata, contexto);

  const apoyaCompanero =
    !afectaCompanero &&
    candidata.nuevaPunta !== null &&
    (
      senalesComp.apoyaPintaActivaOReciente ||
      (Array.isArray(companero.pintasAbiertas) && companero.pintasAbiertas.includes(candidata.nuevaPunta))
    );

  const pintasRivales = new Set([
    ...((rivalSiguiente && rivalSiguiente.pintasAbiertas) || []),
    ...((rivalAnterior && rivalAnterior.pintasAbiertas) || [])
  ]);
  const cortaPintaRival =
    !senalesComp.mataPintaActivaCompanero &&
    candidata.conectaPinta !== null &&
    candidata.nuevaPunta !== candidata.conectaPinta &&
    (senalesComp.cortaPintaActivaRival || pintasRivales.has(candidata.conectaPinta));

  const pintaPeligro1Ficha =
    alerta && alerta.rivalSiguienteA1Ficha && typeof alerta.ultimaPintaRivalSiguiente === 'number'
      ? alerta.ultimaPintaRivalSiguiente
      : null;
  const dejaVivaPintaRival1Ficha =
    pintaPeligro1Ficha !== null &&
    (newLeft === pintaPeligro1Ficha || newRight === pintaPeligro1Ficha);
  const cortaPintaRival1Ficha =
    pintaPeligro1Ficha !== null &&
    candidata.conectaPinta === pintaPeligro1Ficha &&
    candidata.nuevaPunta !== pintaPeligro1Ficha &&
    !dejaVivaPintaRival1Ficha;

  let bonoBruto = 0;

  // 1. Bloqueo estratégico sobre fallas 100% confirmadas / Capa A de rivales
  if (pinchaRivalSiguiente) {
    bonoBruto += 10;
  } else if (bloqueaRivalSiguiente) {
    bonoBruto += 5;
  }

  if (pinchaRivalAnterior) {
    bonoBruto += 4;
  } else if (bloqueaRivalAnterior) {
    bonoBruto += 2.5;
  }

  if (cortaPintaRival1Ficha) {
    bonoBruto += 3.5;
  } else if (senalesComp.cortaPintaActivaRival) {
    bonoBruto += 2.0;
  } else if (cortaPintaRival) {
    bonoBruto += 1.0;
  }

  if (dejaVivaPintaRival1Ficha) {
    bonoBruto -= 4;
  }

  // 2. Cooperación con el compañero (proteger sus fallas confirmadas y su pinta activa/Mano)
  if (senalesComp.cuadraAPintaCompanero && !afectaCompanero) {
    bonoBruto += senalesComp.companeroEsMano ? 5.5 : 4.0;
  } else if (apoyaCompanero) {
    bonoBruto += senalesComp.apoyaPintaActivaOReciente ? 2.5 : 1.2;
  }
  if (pinchaCompanero) {
    bonoBruto -= 9;
  } else if (afectaCompanero) {
    bonoBruto -= 6;
  }
  if (
    senalesComp.mataPintaActivaCompanero &&
    !pinchaRivalSiguiente &&
    !cortaPintaRival1Ficha &&
    !senalesComp.tieneDominioPropioAbrumador
  ) {
    bonoBruto -= (senalesComp.cuadraMatandoPintaCompanero || senalesComp.companeroEsMano) ? 7.5 : 5.0;
  }

  const bonoAcotado = Math.max(0, Math.min(cfg.bonoBloqueoMax, Number(bonoBruto.toFixed(2))));

  return {
    bono: bonoAcotado,
    pinchaRivalSiguiente,
    bloqueaRivalSiguiente,
    pinchaRivalAnterior,
    bloqueaRivalAnterior,
    pinchaCompanero,
    afectaCompanero,
    apoyaCompanero,
    apoyaPintaActivaOReciente: senalesComp.apoyaPintaActivaOReciente,
    mataPintaActivaCompanero: senalesComp.mataPintaActivaCompanero,
    cuadraAPintaCompanero: senalesComp.cuadraAPintaCompanero,
    cuadraMatandoPintaCompanero: senalesComp.cuadraMatandoPintaCompanero,
    companeroEsMano: senalesComp.companeroEsMano,
    tieneDominioPropioAbrumador: senalesComp.tieneDominioPropioAbrumador,
    cortaPintaActivaRival: senalesComp.cortaPintaActivaRival,
    cortaPintaRival,
    cortaPintaRival1Ficha,
    dejaVivaPintaRival1Ficha
  };
}

/**
 * PASO 4 (Nivel 4): Evaluación Heurística Cooperativa (Estado Público vs. Privado).
 * Evalúa cada candidata en tres ejes:
 * 1. Bloqueo Estratégico (fallas 100% confirmadas de rivales + corte de pintas rivales).
 * 2. Cooperación en Equipo (proteger fallas confirmadas del compañero y respaldar sus pintas).
 * 3. Control de Tantos (descarga agresiva de pips en juego avanzado y/o equipo en desventaja).
 */
function evaluarHeuristicaCooperativaN4(contexto, candidatasEntrada = null, cfgNivel4 = {}) {
  const candidatas = Array.isArray(candidatasEntrada)
    ? candidatasEntrada
    : (contexto && contexto.candidatas) || [];

  if (candidatas.length === 0) {
    return {
      paso: 'paso4_cooperativa',
      jugada: null,
      claveJugada: null,
      motivo: 'Sin candidatas legales para evaluar en Paso 4.',
      juegoAvanzado: false,
      enDesventaja: false,
      ranking: []
    };
  }

  const cfg = resolverCfgN4(cfgNivel4);
  const { rivalSiguiente, companero, rivalAnterior } = contexto.roles;
  const totalMesa = (contexto.memoria && contexto.memoria.tablero && contexto.memoria.tablero.totalFichasEnMesa) || 0;
  const misFichas = (contexto.mano || []).length;
  const minFichasRival = Math.min(
    rivalSiguiente ? rivalSiguiente.fichasEnMano : 7,
    rivalAnterior ? rivalAnterior.fichasEnMano : 7
  );

  // Detectar juego avanzado (mesa avanzada o manos cortas)
  const juegoAvanzado =
    totalMesa >= cfg.umbralJuegoAvanzadoMesa ||
    misFichas <= cfg.umbralJuegoAvanzadoMano ||
    minFichasRival <= cfg.umbralJuegoAvanzadoMano;

  // Detectar desventaja de equipo (marcador global o carga alta de puntos frente a rival corto)
  const marcadorNosotros = (contexto.marcador && contexto.marcador.nosotros) || 0;
  const marcadorRivales = (contexto.marcador && contexto.marcador.rivales) || 0;
  const diferenciaMarcador = marcadorRivales - marcadorNosotros;

  let pipsEnMano = 0;
  for (let i = 0; i < (contexto.mano || []).length; i++) {
    pipsEnMano += sumarPips(contexto.mano[i]);
  }
  const rivalesConMenosFichas =
    (rivalSiguiente.fichasEnMano + rivalAnterior.fichasEnMano) < (misFichas + companero.fichasEnMano);

  const enDesventaja =
    diferenciaMarcador >= cfg.umbralDesventajaPips ||
    (juegoAvanzado && rivalesConMenosFichas) ||
    (juegoAvanzado && pipsEnMano >= cfg.umbralDesventajaPips);

  const pintasCompanero = new Set((companero && companero.pintasAbiertas) || []);
  const rolMano = contexto.rolMano || null;
  const alerta = contexto.alertaRivalUnaFicha || null;
  const autoDominoMapa = mapearAutoDominoDosFichas(contexto);

  const evaluadas = [];
  for (let i = 0; i < candidatas.length; i++) {
    const cand = candidatas[i];
    const tile = cand.tile;
    const tranca = cand.evaluacionTranca || {};
    const pips = sumarPips(tile);
    const detallesBloqueo = calcularBonoBloqueoN4(cand, contexto, cfg);
    const autoDomino = autoDominoMapa.get(claveJugadaN4(cand)) || null;

    if (tranca.esDominoInmediato) {
      evaluadas.push({
        candidata: cand,
        puntaje: 10000,
        bonoBloqueo: cfg.bonoBloqueoMax,
        desglose: { bloqueo: 0, cooperacion: 0, controlTantos: 0 },
        motivo: 'Última ficha en mano: victoria inmediata por dominó.'
      });
      continue;
    }

    if (autoDomino) {
      const puntajeAuto =
        8000 +
        (autoDomino.esCuadreSellado ? 200 : 0) +
        autoDomino.pipsPrimera * 10 +
        autoDomino.pipsSegunda;
      evaluadas.push({
        candidata: cand,
        puntaje: puntajeAuto,
        bonoBloqueo: cfg.bonoBloqueoMax,
        desglose: { bloqueo: 0, cooperacion: 0, controlTantos: 0 },
        motivo: `Auto-dominó garantizado en 2 turnos: ${autoDomino.razon}.`
      });
      continue;
    }

    if (tranca.cierraMesa && tranca.tranca100Segura) {
      evaluadas.push({
        candidata: cand,
        puntaje: 5000 + (tranca.peorCasoRivales - tranca.peorCasoNosotros),
        bonoBloqueo: cfg.bonoBloqueoMax,
        desglose: { bloqueo: 0, cooperacion: 0, controlTantos: 0 },
        motivo: `Tranca 100% segura (${tranca.peorCasoNosotros} vs ${tranca.peorCasoRivales} pts).`
      });
      continue;
    }

    let ptsBloqueo = 0;
    let ptsCooperacion = 0;
    let ptsControlTantos = 0;
    const factores = [];

    // 1. Bloqueo Estratégico (exclusivamente sobre fallas 100% confirmadas)
    if (detallesBloqueo.pinchaRivalSiguiente) {
      ptsBloqueo += 55;
      factores.push('pinche 100% confirmado al rival siguiente');
    } else if (detallesBloqueo.bloqueaRivalSiguiente) {
      ptsBloqueo += 28;
      factores.push(`bloquea falla confirmada (${cand.nuevaPunta}) del rival siguiente`);
    }

    if (detallesBloqueo.pinchaRivalAnterior) {
      ptsBloqueo += 24;
      factores.push('bloqueo doble al rival anterior');
    } else if (detallesBloqueo.bloqueaRivalAnterior) {
      ptsBloqueo += 14;
      factores.push(`presiona falla confirmada (${cand.nuevaPunta}) del rival anterior`);
    }

    if (detallesBloqueo.cortaPintaActivaRival) {
      ptsBloqueo += 12;
      factores.push(`corta punta activa rival (${cand.conectaPinta})`);
    } else if (detallesBloqueo.cortaPintaRival) {
      ptsBloqueo += 6;
      factores.push(`corta pinta rival (${cand.conectaPinta})`);
    }

    // 1B. Alerta rival siguiente a 1 ficha (cortar su última pinta y penalizar dejarla viva)
    if (alerta && alerta.rivalSiguienteA1Ficha) {
      const pintaPeligro = alerta.ultimaPintaRivalSiguiente;
      if (detallesBloqueo.cortaPintaRival1Ficha) {
        ptsBloqueo += 38;
        factores.push(`cierra/corta última pinta (${pintaPeligro}) de rival a 1 ficha`);
      } else if (detallesBloqueo.dejaVivaPintaRival1Ficha) {
        ptsBloqueo -= 35;
        factores.push(`alerta: deja viva última pinta (${pintaPeligro}) de rival a 1 ficha`);
      }
      if (detallesBloqueo.pinchaRivalSiguiente) {
        ptsBloqueo += 20;
        factores.push('pinche crítico a rival con 1 ficha');
      }
    }

    // 2. Cooperación en Equipo (proteger fallas confirmadas / Capa A y pinta activa/Mano del compañero)
    if (detallesBloqueo.pinchaCompanero) {
      ptsCooperacion -= 50;
      factores.push('riesgo: deja ambos extremos en fallas del compañero');
    } else if (detallesBloqueo.afectaCompanero) {
      ptsCooperacion -= 32;
      factores.push(`evitar abrir falla del compañero (${cand.nuevaPunta})`);
    } else if (detallesBloqueo.cuadraAPintaCompanero) {
      ptsCooperacion += detallesBloqueo.companeroEsMano ? 38 : 32;
      factores.push(`cuadra a la pinta del compañero (${cand.nuevaPunta})`);
    } else if (detallesBloqueo.apoyaPintaActivaOReciente) {
      ptsCooperacion += detallesBloqueo.companeroEsMano ? 26 : 22;
      factores.push(`apoya pinta reciente del compañero (${cand.nuevaPunta})`);
    } else if (detallesBloqueo.apoyaCompanero) {
      ptsCooperacion += 8;
      factores.push(`apoya pinta previa del compañero (${cand.nuevaPunta})`);
    }

    if (alerta && alerta.companeroA1Ficha) {
      const pintaComp = alerta.ultimaPintaCompanero;
      if (
        typeof pintaComp === 'number' &&
        cand.nuevaPunta === pintaComp &&
        !detallesBloqueo.afectaCompanero
      ) {
        ptsCooperacion += 24;
        factores.push(`sirve última pinta (${pintaComp}) al compañero a 1 ficha`);
      }
      if (detallesBloqueo.afectaCompanero) {
        ptsCooperacion -= 15;
      }
    }

    const mataPintaActiva =
      detallesBloqueo.mataPintaActivaCompanero &&
      !detallesBloqueo.pinchaRivalSiguiente &&
      !detallesBloqueo.cortaPintaRival1Ficha;
    if (mataPintaActiva) {
      if (detallesBloqueo.tieneDominioPropioAbrumador) {
        ptsCooperacion -= 6;
        factores.push(`toma control propio sobre punta del compañero (${cand.conectaPinta})`);
      } else {
        let penalizacionMata = 26;
        if (detallesBloqueo.companeroEsMano) penalizacionMata += 10;
        if (detallesBloqueo.cuadraMatandoPintaCompanero) penalizacionMata += 16;
        ptsCooperacion -= penalizacionMata;
        factores.push(
          detallesBloqueo.cuadraMatandoPintaCompanero
            ? `evita cuadrar matando la pinta activa del compañero (${cand.conectaPinta})`
            : `evita matar la pinta activa del compañero (${cand.conectaPinta})`
        );
      }
    } else {
      const tapaCompanero =
        cand.conectaPinta !== null &&
        cand.nuevaPunta !== cand.conectaPinta &&
        pintasCompanero.has(cand.conectaPinta) &&
        !detallesBloqueo.pinchaRivalSiguiente;
      if (tapaCompanero) {
        ptsCooperacion -= 8;
        factores.push(`tapa pinta previa del compañero (${cand.conectaPinta})`);
      }
    }

    // 2B. Postura según rol Mano/Pie
    if (rolMano) {
      if (rolMano.miEquipoEsMano) {
        // Postura ofensiva: proteger iniciativa y juego de pareja
        if (detallesBloqueo.apoyaCompanero) {
          ptsCooperacion += 4;
        }
        if (rolMano.soyMano && cand.nuevaPunta !== null) {
          const miRespaldoMano = Math.max(
            0,
            ((contexto.misPintasEnMano && contexto.misPintasEnMano[cand.nuevaPunta]) || 0) - 1
          );
          if (miRespaldoMano >= 1) {
            ptsCooperacion += 4;
          }
        }
      } else {
        // Postura defensiva/corte como equipo Pie o frente a rival Mano
        if (detallesBloqueo.cortaPintaRival) {
          ptsBloqueo += rolMano.soyPie || enDesventaja ? 6 : 3;
        }
        if (rolMano.rivalSiguienteEsMano && detallesBloqueo.bloqueaRivalSiguiente) {
          ptsBloqueo += 4;
        }
      }
    }

    // 3. Control de Tantos (descarga ponderada por fase, desventaja, rol Pie y alerta 1 ficha)
    let factorPips = juegoAvanzado && enDesventaja
      ? 4.2
      : (juegoAvanzado || enDesventaja)
        ? 2.6
        : 1.3;
    if (rolMano && !rolMano.miEquipoEsMano && enDesventaja) {
      factorPips += 0.4;
    }
    if (alerta && alerta.rivalSiguienteA1Ficha && !detallesBloqueo.pinchaRivalSiguiente) {
      factorPips += 0.8;
    }
    ptsControlTantos += pips * factorPips;

    if (esDoble(tile)) {
      const oxigeno = (contexto.oxigenoOculto && contexto.oxigenoOculto[tile.left]) || 0;
      const bonoDoble = (juegoAvanzado && enDesventaja ? 14 : 8) + tile.left * 2 + (oxigeno <= 2 ? 12 : 0);
      ptsControlTantos += bonoDoble;
      factores.push(`descarga doble [${tile.left}|${tile.right}]`);
    } else if (juegoAvanzado && enDesventaja && pips >= 8) {
      factores.push(`descarga crítica de ${pips} pts`);
    }

    // Respaldo propio moderado para no auto-ahorcarse
    if (cand.nuevaPunta !== null) {
      const miRespaldo = Math.max(0, ((contexto.misPintasEnMano && contexto.misPintasEnMano[cand.nuevaPunta]) || 0) - 1);
      ptsCooperacion += miRespaldo * 4;
    }

    let puntajeTotal = ptsBloqueo + ptsCooperacion + ptsControlTantos;
    if (tranca.cierraMesa && !tranca.tranca100Segura) {
      puntajeTotal -= 500;
      factores.push('tranca forzada sin certeza');
    }

    evaluadas.push({
      candidata: cand,
      puntaje: Number(puntajeTotal.toFixed(2)),
      bonoBloqueo: detallesBloqueo.bono,
      desglose: {
        bloqueo: Number(ptsBloqueo.toFixed(2)),
        cooperacion: Number(ptsCooperacion.toFixed(2)),
        controlTantos: Number(ptsControlTantos.toFixed(2))
      },
      motivo: factores.length > 0
        ? `Paso 4 (Cooperativa): ${factores.join(', ')}.`
        : `Paso 4 (Cooperativa): mejor equilibrio táctico y control de tantos (${pips} pts).`
    });
  }

  ordenarEvaluacionesDeterminista(evaluadas);
  const mejor = evaluadas[0];

  return {
    paso: 'paso4_cooperativa',
    jugada: mejor.candidata,
    claveJugada: claveJugadaN4(mejor.candidata),
    puntaje: mejor.puntaje,
    bonoBloqueo: mejor.bonoBloqueo,
    motivo: mejor.motivo,
    juegoAvanzado,
    enDesventaja,
    ranking: evaluadas.map((item) => ({
      claveJugada: claveJugadaN4(item.candidata),
      tile: { left: item.candidata.tile.left, right: item.candidata.tile.right },
      extreme: item.candidata.extreme,
      nuevaPunta: item.candidata.nuevaPunta,
      puntaje: item.puntaje,
      bonoBloqueo: item.bonoBloqueo,
      desglose: item.desglose,
      motivo: item.motivo
    }))
  };
}

module.exports = {
  DEFAULTS_N4,
  claveJugadaN4,
  evaluarEstadisticaBasicaN4,
  evaluarHeuristicaCooperativaN4,
  calcularBonoBloqueoN4
};
