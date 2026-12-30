'use strict';

/**
 * EvaluadorNivel5 — Motor táctico exclusivo y acumulativo de Nivel 5 (`N5`).
 *
 * Tres pilares tácticos puros (sin acceso a manos ocultas reales):
 * 1. `evaluarLecturaRelativaManoN5`: asimetría de puntos, tempo de fichas,
 *    dobles peligrosos, postura táctica y resumen de señales públicas `+` (N5+).
 * 2. `evaluarHorizonteDosTurnosN5`: proyección determinista acotada a 2 turnos
 *    (Ply 1: rivalSiguiente sobre Capa A/B; Ply 2: continuidad de companero).
 * 3. `evaluarPlanificacionTrancaN5`: preparación proactiva de tranca ganadora
 *    (llaves de cierre 5/7 o 6/7) y evasión de tranca rival sin debilitar jamás
 *    el veto estricto de tranca 100% segura.
 *
 * Invariantes:
 * - Dobles cuentan UNA sola vez en pintas y oxígeno proyectados.
 * - Prohibido doble sobre doble al proyectar Ply 1 y Ply 2.
 * - Cero mutación de `contexto` o `memoria`.
 * - Todos los bucles acotados explícitamente.
 */

const {
  PINTAS,
  esDoble,
  sumarPips,
  claveFicha
} = require('./memoriaPublica');
const { calcularCotasPipsCompaneroCapaA } = require('./contextoBot');
const {
  claveJugadaN4,
  calcularBonoBloqueoN4
} = require('./evaluadorNivel4');
const { evaluarFinalDosFichas } = require('./solverFinales');
const { evaluarSenalRapida } = require('./protocoloSenalRapida');

const DEFAULTS_N5 = Object.freeze({
  maxRespuestasRival2Ply: 6,
  maxRespuestasCompanero2Ply: 6,
  umbralVentajaTrancaProactiva: 6,
  umbralRiesgoTrancaRival: -4,
  peso2Ply: 0.48,
  pesoLecturaRelativa: 0.24,
  pesoPlanTranca: 0.28,
  umbralSalidaLibreFuerte: 3
});

function resolverCfgN5(cfgNivel5 = {}) {
  return {
    maxRespuestasRival2Ply: Math.max(
      1,
      Math.min(
        12,
        typeof cfgNivel5.maxRespuestasRival2Ply === 'number'
          ? cfgNivel5.maxRespuestasRival2Ply
          : DEFAULTS_N5.maxRespuestasRival2Ply
      )
    ),
    maxRespuestasCompanero2Ply: Math.max(
      1,
      Math.min(
        12,
        typeof cfgNivel5.maxRespuestasCompanero2Ply === 'number'
          ? cfgNivel5.maxRespuestasCompanero2Ply
          : DEFAULTS_N5.maxRespuestasCompanero2Ply
      )
    ),
    umbralVentajaTrancaProactiva: typeof cfgNivel5.umbralVentajaTrancaProactiva === 'number'
      ? cfgNivel5.umbralVentajaTrancaProactiva
      : DEFAULTS_N5.umbralVentajaTrancaProactiva,
    umbralRiesgoTrancaRival: typeof cfgNivel5.umbralRiesgoTrancaRival === 'number'
      ? cfgNivel5.umbralRiesgoTrancaRival
      : DEFAULTS_N5.umbralRiesgoTrancaRival,
    peso2Ply: typeof cfgNivel5.peso2Ply === 'number'
      ? cfgNivel5.peso2Ply
      : DEFAULTS_N5.peso2Ply,
    pesoLecturaRelativa: typeof cfgNivel5.pesoLecturaRelativa === 'number'
      ? cfgNivel5.pesoLecturaRelativa
      : DEFAULTS_N5.pesoLecturaRelativa,
    pesoPlanTranca: typeof cfgNivel5.pesoPlanTranca === 'number'
      ? cfgNivel5.pesoPlanTranca
      : DEFAULTS_N5.pesoPlanTranca,
    umbralSalidaLibreFuerte: typeof cfgNivel5.umbralSalidaLibreFuerte === 'number'
      ? cfgNivel5.umbralSalidaLibreFuerte
      : DEFAULTS_N5.umbralSalidaLibreFuerte
  };
}

function limitarRango(valor, min, max) {
  if (!Number.isFinite(valor)) return min;
  if (valor < min) return min;
  if (valor > max) return max;
  return valor;
}

function extremoALadoCorto(extreme) {
  if (extreme === 'LEFT') return 'izq';
  if (extreme === 'RIGHT') return 'der';
  return 'centro';
}

function formatearFicha(tile) {
  if (!tile) return '';
  return `[${tile.left}|${tile.right}]`;
}

function removerUnaFicha(mano, fichaObjetivo) {
  if (!Array.isArray(mano) || !fichaObjetivo) return [];
  const claveObjetivo = claveFicha(fichaObjetivo);
  const resultado = [];
  let removida = false;

  for (let i = 0; i < mano.length; i++) {
    const actual = mano[i];
    if (!removida && actual && claveFicha(actual) === claveObjetivo) {
      removida = true;
      continue;
    }
    resultado.push(actual);
  }
  return resultado;
}

/**
 * Cuenta pintas en una mano respetando el invariante: cada doble cuenta UNA sola vez.
 */
function contarPintas(mano) {
  const conteo = { 0: 0, 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0 };
  if (!Array.isArray(mano)) return conteo;
  for (let i = 0; i < mano.length; i++) {
    const f = mano[i];
    if (!f) continue;
    conteo[f.left] = (conteo[f.left] || 0) + 1;
    if (f.right !== f.left) {
      conteo[f.right] = (conteo[f.right] || 0) + 1;
    }
  }
  return conteo;
}

/**
 * Proyecta pintasEnMesa tras jugar `tile` (doble cuenta UNA sola vez).
 */
function proyectarPintasTrasJugada(pintasBase, tile) {
  const pintasTras = { 0: 0, 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0 };
  for (let i = 0; i < PINTAS.length; i++) {
    const p = PINTAS[i];
    pintasTras[p] = (pintasBase && pintasBase[p]) || 0;
  }
  if (tile) {
    pintasTras[tile.left] += 1;
    if (tile.right !== tile.left) {
      pintasTras[tile.right] += 1;
    }
  }
  return pintasTras;
}

function calcularPintasMuertasDesde(pintasEnMesa) {
  const muertas = [];
  for (let i = 0; i < PINTAS.length; i++) {
    const p = PINTAS[i];
    if ((pintasEnMesa[p] || 0) >= 7) {
      muertas.push(p);
    }
  }
  return muertas;
}

function calcularOxigenoOcultoDesde(pintasEnMesa, manoRestante) {
  const conteoMano = contarPintas(manoRestante);
  const oxigeno = {};
  for (let i = 0; i < PINTAS.length; i++) {
    const p = PINTAS[i];
    oxigeno[p] = Math.max(0, 7 - (pintasEnMesa[p] || 0) - (conteoMano[p] || 0));
  }
  return oxigeno;
}

function pintaFallaCapaA(jugador, pinta, pintasMuertas, creencias = null) {
  if (!jugador || pinta === null || pinta === undefined) return false;
  if (Array.isArray(pintasMuertas) && pintasMuertas.includes(pinta)) return true;
  if (Array.isArray(jugador.fallasConfirmadas) && jugador.fallasConfirmadas.includes(pinta)) {
    return true;
  }
  if (
    creencias &&
    creencias.interpretarSenalRapida === true &&
    Array.isArray(jugador.fallasSenalRapida) &&
    jugador.fallasSenalRapida.includes(pinta)
  ) {
    return true;
  }
  if (
    creencias &&
    creencias.consistente &&
    creencias.fallasExtendidas100 &&
    Array.isArray(creencias.fallasExtendidas100[jugador.id]) &&
    creencias.fallasExtendidas100[jugador.id].includes(pinta)
  ) {
    return true;
  }
  return false;
}

function fichaPermitidaJugadorCapaA(ficha, jugador, pintasMuertas, creencias = null) {
  if (!ficha || !jugador) return false;
  if ((jugador.fichasEnMano || 0) <= 0) return false;
  if (pintaFallaCapaA(jugador, ficha.left, pintasMuertas, creencias)) return false;
  if (pintaFallaCapaA(jugador, ficha.right, pintasMuertas, creencias)) return false;

  if (creencias && creencias.consistente && creencias.dominiosPorClave) {
    const dom = creencias.dominiosPorClave[claveFicha(ficha)];
    if (Array.isArray(dom) && !dom.includes(jugador.id)) {
      return false;
    }
  }
  return true;
}

function obtenerProbabilidadFichaJugador(ficha, jugadorId, creencias = null) {
  if (!creencias || !creencias.probabilidadPorFicha) return 0.33;
  const dist = creencias.probabilidadPorFicha[claveFicha(ficha)];
  if (!dist || typeof dist[jugadorId] !== 'number') return 0.33;
  return limitarRango(dist[jugadorId], 0, 1);
}

function obtenerSenalesRapidasJugador(creencias, jugadorId) {
  if (
    !creencias ||
    creencias.interpretarSenalRapida !== true ||
    !creencias.resumenProbabilistico ||
    !creencias.resumenProbabilistico.porJugador
  ) {
    return null;
  }
  const info = creencias.resumenProbabilistico.porJugador[jugadorId];
  if (!info || !info.senalesRapidas) return null;
  return {
    fallasConfirmadasSenal: Array.isArray(info.senalesRapidas.fallasConfirmadasSenal)
      ? [...info.senalesRapidas.fallasConfirmadasSenal]
      : [],
    salidasFuertes: Array.isArray(info.senalesRapidas.salidasFuertes)
      ? [...info.senalesRapidas.salidasFuertes]
      : [],
    pintasRetenidas: Array.isArray(info.senalesRapidas.pintasRetenidas)
      ? [...info.senalesRapidas.pintasRetenidas]
      : []
  };
}

function calcularProbPinche(respuestas) {
  if (!Array.isArray(respuestas) || respuestas.length === 0) {
    return 1;
  }
  let productoNoTiene = 1;
  for (let i = 0; i < respuestas.length; i++) {
    const p = limitarRango(respuestas[i].prob, 0, 1);
    if (p >= 0.999) {
      return 0;
    }
    productoNoTiene *= (1 - limitarRango(p, 0, 0.98));
  }
  return Number(limitarRango(productoNoTiene, 0, 1).toFixed(3));
}

function generarRespuestasLegalesDeBolsa({
  fichasOcultas,
  leftValue,
  rightValue,
  ultimoIzq,
  ultimoDer,
  jugador,
  pintasMuertas,
  creencias
}) {
  const respuestas = [];
  if (!Array.isArray(fichasOcultas) || !jugador || (jugador.fichasEnMano || 0) <= 0) {
    return respuestas;
  }

  for (let i = 0; i < fichasOcultas.length; i++) {
    const ficha = fichasOcultas[i];
    if (!fichaPermitidaJugadorCapaA(ficha, jugador, pintasMuertas, creencias)) {
      continue;
    }
    const prob = obtenerProbabilidadFichaJugador(ficha, jugador.id, creencias);
    if (prob <= 0) continue;

    const doble = esDoble(ficha);
    const puedeIzq =
      (ficha.left === leftValue || ficha.right === leftValue) &&
      !(doble && ultimoIzq && esDoble(ultimoIzq));
    const puedeDer =
      leftValue !== rightValue &&
      (ficha.left === rightValue || ficha.right === rightValue) &&
      !(doble && ultimoDer && esDoble(ultimoDer));

    if (puedeIzq) {
      const nuevaIzq = ficha.left === leftValue ? ficha.right : ficha.left;
      respuestas.push({
        tile: { left: ficha.left, right: ficha.right },
        extreme: 'LEFT',
        conectaPinta: leftValue,
        nuevaPunta: nuevaIzq,
        newLeft: nuevaIzq,
        newRight: rightValue,
        prob,
        pips: sumarPips(ficha)
      });
    }

    if (puedeDer) {
      const nuevaDer = ficha.left === rightValue ? ficha.right : ficha.left;
      respuestas.push({
        tile: { left: ficha.left, right: ficha.right },
        extreme: 'RIGHT',
        conectaPinta: rightValue,
        nuevaPunta: nuevaDer,
        newLeft: leftValue,
        newRight: nuevaDer,
        prob,
        pips: sumarPips(ficha)
      });
    }
  }

  respuestas.sort((a, b) => {
    if (b.prob !== a.prob) return b.prob - a.prob;
    return b.pips - a.pips;
  });

  return respuestas;
}

function manoTieneRespuestaLegal(mano, leftValue, rightValue, ultimoIzq, ultimoDer) {
  if (!Array.isArray(mano) || mano.length === 0) return false;
  for (let i = 0; i < mano.length; i++) {
    const f = mano[i];
    const doble = esDoble(f);
    if (f.left === leftValue || f.right === leftValue) {
      if (!(doble && ultimoIzq && esDoble(ultimoIzq))) return true;
    }
    if (f.left === rightValue || f.right === rightValue) {
      if (!(doble && ultimoDer && esDoble(ultimoDer))) return true;
    }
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

function ordenarDeterminista(evaluadas) {
  evaluadas.sort((a, b) => {
    if (b.puntaje !== a.puntaje) return b.puntaje - a.puntaje;
    const pipsDiff = sumarPips(b.candidata.tile) - sumarPips(a.candidata.tile);
    if (pipsDiff !== 0) return pipsDiff;
    return claveJugadaN4(b.candidata).localeCompare(claveJugadaN4(a.candidata));
  });
}

/**
 * Pilar 1 — Lectura relativa del contexto de la mano para `N5`.
 * Evalúa asimetría de pips respecto al pozo oculto, tempo de fichas entre parejas,
 * dobles en riesgo de quedar ahorcados y postura táctica recomendada.
 */
function evaluarLecturaRelativaManoN5(contexto, cfgNivel5 = {}) {
  void cfgNivel5;
  const mano = Array.isArray(contexto && contexto.mano) ? contexto.mano : [];
  const fichasOcultas = Array.isArray(contexto && contexto.fichasOcultas) ? contexto.fichasOcultas : [];
  const roles = (contexto && contexto.roles) || {};
  const yo = roles.yo || { id: 'yo', fichasEnMano: mano.length };
  const companero = roles.companero || { id: 'comp', fichasEnMano: 7 };
  const rivalSiguiente = roles.rivalSiguiente || { id: 'rivSig', fichasEnMano: 7 };
  const rivalAnterior = roles.rivalAnterior || { id: 'rivAnt', fichasEnMano: 7 };
  const oxigenoOculto = (contexto && contexto.oxigenoOculto) || {};
  const creencias = (contexto && contexto.creencias) || null;
  const senalesActivas = Boolean(creencias && creencias.interpretarSenalRapida === true);

  const misFichas = mano.length;
  let pipsMiMano = 0;
  let doblesEnMano = 0;
  const doblesPeligrosos = [];

  for (let i = 0; i < mano.length; i++) {
    const f = mano[i];
    pipsMiMano += sumarPips(f);
    if (esDoble(f)) {
      doblesEnMano += 1;
      const ox = typeof oxigenoOculto[f.left] === 'number' ? oxigenoOculto[f.left] : 7;
      if (f.left >= 4 && ox <= 2) {
        doblesPeligrosos.push({
          ficha: formatearFicha(f),
          pinta: f.left,
          oxigenoOculto: ox
        });
      }
    }
  }

  let pipsOcultos = 0;
  for (let i = 0; i < fichasOcultas.length; i++) {
    pipsOcultos += sumarPips(fichasOcultas[i]);
  }

  const promedioPipsPropio = misFichas > 0 ? Number((pipsMiMano / misFichas).toFixed(2)) : 0;
  const promedioPipsOcultos = fichasOcultas.length > 0
    ? Number((pipsOcultos / fichasOcultas.length).toFixed(2))
    : 0;
  const asimetriaPips = Number((promedioPipsPropio - promedioPipsOcultos).toFixed(2));

  const fichasRivales = (rivalSiguiente.fichasEnMano || 0) + (rivalAnterior.fichasEnMano || 0);
  const fichasEquipo = misFichas + (companero.fichasEnMano || 0);
  const ventajaTempoFichas = fichasRivales - fichasEquipo;
  const minFichasRivales = Math.min(
    typeof rivalSiguiente.fichasEnMano === 'number' ? rivalSiguiente.fichasEnMano : 7,
    typeof rivalAnterior.fichasEnMano === 'number' ? rivalAnterior.fichasEnMano : 7
  );

  const conteoPintas = contarPintas(mano);
  let pintasCubiertas = 0;
  let pintaDominante = null;
  let maxFrecuenciaMano = 0;
  for (let i = 0; i < PINTAS.length; i++) {
    const p = PINTAS[i];
    const freq = conteoPintas[p] || 0;
    if (freq > 0) pintasCubiertas += 1;
    if (freq > maxFrecuenciaMano || (freq === maxFrecuenciaMano && (pintaDominante === null || p > pintaDominante))) {
      maxFrecuenciaMano = freq;
      pintaDominante = p;
    }
  }

  const senalesRapidas = {
    activas: senalesActivas,
    companero: senalesActivas ? obtenerSenalesRapidasJugador(creencias, companero.id) : null,
    rivalSiguiente: senalesActivas ? obtenerSenalesRapidasJugador(creencias, rivalSiguiente.id) : null,
    rivalAnterior: senalesActivas ? obtenerSenalesRapidasJugador(creencias, rivalAnterior.id) : null
  };

  const totalMesa = (contexto && contexto.memoria && contexto.memoria.tablero && contexto.memoria.tablero.totalFichasEnMesa) || 0;
  const rolMano = (contexto && contexto.rolMano) || null;
  const companeroMasCorto = (companero.fichasEnMano || 7) < misFichas;

  let posturaTactica = 'OFENSIVA_DOMINO';
  if (
    asimetriaPips <= -1.2 &&
    (ventajaTempoFichas >= 0 || totalMesa >= 12) &&
    doblesPeligrosos.length === 0
  ) {
    posturaTactica = 'CANDIDATA_TRANCA';
  } else if (
    asimetriaPips >= 1.2 ||
    minFichasRivales <= 2 ||
    doblesPeligrosos.length >= 1
  ) {
    posturaTactica = 'DESCARGA_DEFENSIVA';
  } else if (
    companeroMasCorto ||
    (rolMano && rolMano.miEquipoEsMano && !rolMano.soyMano) ||
    Boolean(senalesRapidas.companero && senalesRapidas.companero.salidasFuertes.length > 0)
  ) {
    posturaTactica = 'CONTROL_PAREJA';
  } else if (maxFrecuenciaMano >= 3 && ventajaTempoFichas >= 0) {
    posturaTactica = 'OFENSIVA_DOMINO';
  }

  return {
    jugadorId: yo.id,
    misFichas,
    pipsMiMano,
    promedioPipsPropio,
    pipsOcultos,
    promedioPipsOcultos,
    asimetriaPips,
    ventajaTempoFichas,
    minFichasRivales,
    doblesEnMano,
    doblesPeligrosos,
    pintasCubiertas,
    pintaDominante,
    maxFrecuenciaMano,
    senalesRapidas,
    posturaTactica
  };
}

/**
 * Pilar 2 — Evaluación táctica a horizonte de 2 turnos (`rivalSiguiente` + `companero`).
 * Proyecta únicamente sobre `fichasOcultas` permitidas por Capa A y ponderadas por Capa B.
 */
function evaluarHorizonteDosTurnosN5(contexto, candidatas, lecturaRelativa, cfgNivel5 = {}) {
  const cfg = resolverCfgN5(cfgNivel5);
  const porClave = {};
  const items = [];

  if (!Array.isArray(candidatas) || candidatas.length === 0) {
    return { porClave, items };
  }

  const memoria = contexto.memoria;
  const { rivalSiguiente, companero } = contexto.roles;
  const creencias = contexto.creencias || null;
  const pintasMesaBase = (memoria && memoria.pintasEnMesa) || {};
  const ultimoBase = (memoria && memoria.tablero && memoria.tablero.ultimoEnExtremo) || {
    LEFT: null,
    RIGHT: null
  };

  const senalesComp = (lecturaRelativa && lecturaRelativa.senalesRapidas && lecturaRelativa.senalesRapidas.companero) || null;
  const senalesRivSig = (lecturaRelativa && lecturaRelativa.senalesRapidas && lecturaRelativa.senalesRapidas.rivalSiguiente) || null;
  const pintasFuertesComp = new Set([
    ...((companero && companero.pintasAbiertas) || []),
    ...((senalesComp && senalesComp.salidasFuertes) || []),
    ...((senalesComp && senalesComp.pintasRetenidas) || [])
  ]);
  const pintasFuertesRiv = new Set([
    ...((senalesRivSig && senalesRivSig.salidasFuertes) || []),
    ...((senalesRivSig && senalesRivSig.pintasRetenidas) || [])
  ]);

  for (let i = 0; i < candidatas.length; i++) {
    const cand = candidatas[i];
    const clave = claveJugadaN4(cand);
    const tranca = cand.evaluacionTranca || {};

    if (tranca.esDominoInmediato) {
      const evalTerm = {
        claveJugada: clave,
        puntaje2Ply: 100,
        probPincheRival: 1,
        riesgoContraataqueRival: 0,
        continuidadCompanero: 100,
        riesgoAutoBloqueo: 0,
        mejorRespuestaRivalEstimada: null,
        respuestasRivalEvaluadas: 0,
        respuestasCompaneroEvaluadas: 0,
        resumen: 'Dominó inmediato en este turno.'
      };
      porClave[clave] = evalTerm;
      items.push(evalTerm);
      continue;
    }

    if (tranca.cierraMesa && tranca.tranca100Segura) {
      const evalTranca = {
        claveJugada: clave,
        puntaje2Ply: 95,
        probPincheRival: 1,
        riesgoContraataqueRival: 0,
        continuidadCompanero: 90,
        riesgoAutoBloqueo: 0,
        mejorRespuestaRivalEstimada: null,
        respuestasRivalEvaluadas: 0,
        respuestasCompaneroEvaluadas: 0,
        resumen: 'Tranca 100% segura que anula respuesta rival.'
      };
      porClave[clave] = evalTranca;
      items.push(evalTranca);
      continue;
    }

    const manoRestante = removerUnaFicha(contexto.mano, cand.tile);
    const conteoRestante = contarPintas(manoRestante);
    const { leftValue: L1, rightValue: R1 } = cand.extremosResultantes;

    // En salida libre (tablero vacío), proyección ligera basada en fuerza propia y señales
    if (contexto.esTableroVacio) {
      const freqL = conteoRestante[L1] || 0;
      const freqR = R1 === L1 ? freqL : (conteoRestante[R1] || 0);
      const puntajeSalida = limitarRango(
        48 + (freqL + freqR) * 8 + (esDoble(cand.tile) ? 10 + cand.tile.left * 1.5 : 0),
        0,
        100
      );
      const evalSalida = {
        claveJugada: clave,
        puntaje2Ply: Number(puntajeSalida.toFixed(2)),
        probPincheRival: 0,
        riesgoContraataqueRival: Number((100 - puntajeSalida).toFixed(1)),
        continuidadCompanero: 50,
        riesgoAutoBloqueo: 0,
        mejorRespuestaRivalEstimada: null,
        respuestasRivalEvaluadas: 0,
        respuestasCompaneroEvaluadas: 0,
        resumen: `Salida ${formatearFicha(cand.tile)} con respaldo ${freqL + freqR} en mano.`
      };
      porClave[clave] = evalSalida;
      items.push(evalSalida);
      continue;
    }

    const pintasTras1 = proyectarPintasTrasJugada(pintasMesaBase, cand.tile);
    const muertasTras1 = calcularPintasMuertasDesde(pintasTras1);
    const fichasOcultasTras1 = removerUnaFicha(contexto.fichasOcultas, cand.tile);

    const ultimoIzq1 = cand.extreme === 'LEFT' || cand.extreme === 'CENTER' ? cand.tile : ultimoBase.LEFT;
    const ultimoDer1 = cand.extreme === 'RIGHT' || cand.extreme === 'CENTER' ? cand.tile : ultimoBase.RIGHT;

    // Ply 1: respuestas plausibles de rivalSiguiente
    const todasRespRival = generarRespuestasLegalesDeBolsa({
      fichasOcultas: fichasOcultasTras1,
      leftValue: L1,
      rightValue: R1,
      ultimoIzq: ultimoIzq1,
      ultimoDer: ultimoDer1,
      jugador: rivalSiguiente,
      pintasMuertas: muertasTras1,
      creencias
    });

    const probPincheRival = calcularProbPinche(todasRespRival);
    const respRival = todasRespRival.slice(0, cfg.maxRespuestasRival2Ply);

    // Evaluar continuidad de companero en el caso de que rivalSiguiente pase
    const evalContinuidadEstado = (L, R, uIzq, uDer, pintasMesaEstado, ocultasEstado, muertasEstado) => {
      const respComp = generarRespuestasLegalesDeBolsa({
        fichasOcultas: ocultasEstado,
        leftValue: L,
        rightValue: R,
        ultimoIzq: uIzq,
        ultimoDer: uDer,
        jugador: companero,
        pintasMuertas: muertasEstado,
        creencias
      }).slice(0, cfg.maxRespuestasCompanero2Ply);

      if (respComp.length === 0) {
        return { score: -24, evaluadas: 0 };
      }

      let mejorComp = -20;
      for (let c = 0; c < respComp.length; c++) {
        const rc = respComp[c];
        let val = 8 * (0.5 + rc.prob * 0.5);
        if (companero && companero.fichasEnMano === 1) {
          val += 30 * rc.prob;
        }
        if (pintasFuertesComp.has(rc.nuevaPunta)) {
          val += 10;
        }
        if ((conteoRestante[rc.nuevaPunta] || 0) >= 1) {
          val += 8;
        }
        if (rc.newLeft === rc.newRight && (pintasMesaEstado[rc.newLeft] || 0) >= 6) {
          val -= 6;
        }
        if (val > mejorComp) mejorComp = val;
      }
      return { score: limitarRango(mejorComp, -30, 40), evaluadas: respComp.length };
    };

    const compSiPasa = evalContinuidadEstado(
      L1,
      R1,
      ultimoIzq1,
      ultimoDer1,
      pintasTras1,
      fichasOcultasTras1,
      muertasTras1
    );

    let riesgoSum = 0;
    let pesoTotalRival = 0;
    let continuidadTrasRivalSum = 0;
    let autoBloqueoSum = 0;
    let respuestasCompEvaluadas = compSiPasa.evaluadas;

    let peorAmenazaScore = -Infinity;
    let mejorRespuestaRivalEstimada = null;

    for (let r = 0; r < respRival.length; r++) {
      const rr = respRival[r];
      const peso = Math.max(0.05, rr.prob);
      pesoTotalRival += peso;

      const pintasTras2 = proyectarPintasTrasJugada(pintasTras1, rr.tile);
      const muertasTras2 = calcularPintasMuertasDesde(pintasTras2);
      const ocultasTras2 = removerUnaFicha(fichasOcultasTras1, rr.tile);
      const ultimoIzq2 = rr.extreme === 'LEFT' ? rr.tile : ultimoIzq1;
      const ultimoDer2 = rr.extreme === 'RIGHT' ? rr.tile : ultimoDer1;

      let amenaza = 0;

      // RivalSiguiente podría hacer dominó inmediato
      if (rivalSiguiente && rivalSiguiente.fichasEnMano === 1) {
        amenaza += 45;
      }

      // RivalSiguiente cierra en auto-tranca
      if (rr.newLeft === rr.newRight && pintasTras2[rr.newLeft] >= 7) {
        amenaza += lecturaRelativa && lecturaRelativa.asimetriaPips > 0 ? 30 : 10;
      }

      // RivalSiguiente abre una pinta donde sabemos (por + o historial) que es fuerte
      if (pintasFuertesRiv.has(rr.nuevaPunta)) {
        amenaza += 12;
      }

      // RivalSiguiente corta nuestra pinta dominante o pinta fuerte del compañero
      if (
        lecturaRelativa &&
        rr.conectaPinta === lecturaRelativa.pintaDominante &&
        rr.nuevaPunta !== rr.conectaPinta
      ) {
        amenaza += 9;
      }
      if (pintasFuertesComp.has(rr.conectaPinta) && rr.nuevaPunta !== rr.conectaPinta) {
        amenaza += 8;
      }

      // RivalSiguiente nos pincha (deja ambos extremos en fallas propias / sin jugada legal)
      const yoPuedoResponder = manoTieneRespuestaLegal(
        manoRestante,
        rr.newLeft,
        rr.newRight,
        ultimoIzq2,
        ultimoDer2
      );
      if (!yoPuedoResponder) {
        amenaza += 18;
        autoBloqueoSum += peso * 24;
      }

      // Ply 2: continuidad de companero tras la respuesta rival
      const compL = evalContinuidadEstado(
        rr.newLeft,
        rr.newRight,
        ultimoIzq2,
        ultimoDer2,
        pintasTras2,
        ocultasTras2,
        muertasTras2
      );
      respuestasCompEvaluadas += compL.evaluadas;

      if (compL.score < 0) {
        // RivalSiguiente también pincha al compañero
        amenaza += 14;
      }

      continuidadTrasRivalSum += peso * compL.score;
      riesgoSum += peso * amenaza;

      const amenazaPonderada = amenaza * (0.4 + 0.6 * rr.prob);
      if (amenazaPonderada > peorAmenazaScore) {
        peorAmenazaScore = amenazaPonderada;
        mejorRespuestaRivalEstimada = `${formatearFicha(rr.tile)} por ${extremoALadoCorto(rr.extreme)}`;
      }
    }

    const riesgoContraataqueRival = pesoTotalRival > 0
      ? Number(limitarRango((riesgoSum / pesoTotalRival) * (1 - probPincheRival * 0.85), 0, 100).toFixed(1))
      : 0;

    const compTrasRivalProm = pesoTotalRival > 0
      ? (continuidadTrasRivalSum / pesoTotalRival)
      : compSiPasa.score;
    const continuidadCruda = probPincheRival * compSiPasa.score + (1 - probPincheRival) * compTrasRivalProm;
    const continuidadCompanero = Number(limitarRango(50 + continuidadCruda * 1.4, 0, 100).toFixed(1));

    const autoBloqueoBase = manoTieneRespuestaLegal(manoRestante, L1, R1, ultimoIzq1, ultimoDer1) ? 0 : 28;
    const autoBloqueoRival = pesoTotalRival > 0 ? (autoBloqueoSum / pesoTotalRival) : 0;
    const riesgoAutoBloqueo = Number(
      limitarRango(autoBloqueoBase + autoBloqueoRival * (1 - probPincheRival), 0, 100).toFixed(1)
    );

    const bonoPinche = probPincheRival * 38;
    const bonoRespaldo = ((conteoRestante[L1] || 0) > 0 && (conteoRestante[R1] || 0) > 0) ? 8 : 0;
    const puntaje2Ply = Number(
      limitarRango(
        48 +
          bonoPinche +
          bonoRespaldo +
          (continuidadCompanero - 50) * 0.42 -
          riesgoContraataqueRival * 0.55 -
          riesgoAutoBloqueo * 0.35,
        0,
        100
      ).toFixed(2)
    );

    let resumen = '';
    if (probPincheRival >= 0.999) {
      resumen = `Pinche 100% Capa A al rival siguiente (continuidad comp. ${continuidadCompanero}).`;
    } else if (probPincheRival >= 0.5) {
      resumen = `Alta prob. de pinche rival (${Math.round(probPincheRival * 100)}%); continuidad comp. ${continuidadCompanero}.`;
    } else if (mejorRespuestaRivalEstimada) {
      resumen = `Respuesta rival plausible: ${mejorRespuestaRivalEstimada} (riesgo ${riesgoContraataqueRival}, comp. ${continuidadCompanero}).`;
    } else {
      resumen = `Sin amenaza rival relevante en 2 turnos (comp. ${continuidadCompanero}).`;
    }

    const evaluacion = {
      claveJugada: clave,
      puntaje2Ply,
      probPincheRival,
      riesgoContraataqueRival,
      continuidadCompanero,
      riesgoAutoBloqueo,
      mejorRespuestaRivalEstimada,
      respuestasRivalEvaluadas: respRival.length,
      respuestasCompaneroEvaluadas: respuestasCompEvaluadas,
      resumen
    };
    porClave[clave] = evaluacion;
    items.push(evaluacion);
  }

  return { porClave, items };
}

/**
 * Pilar 3 — Planificación proactiva de tranca ganadora y evasión de tranca rival.
 * Invariante: jamás debilita `filtrarTrancasNoSeguras` (veto 100% de tranca inmediata).
 */
function evaluarPlanificacionTrancaN5(contexto, candidatas, lecturaRelativa, cfgNivel5 = {}) {
  const cfg = resolverCfgN5(cfgNivel5);
  const porClave = {};
  let hayOportunidadTranca = false;
  let hayRiesgoTrancaRival = false;
  let mejorPreparacion = null;

  if (!Array.isArray(candidatas) || candidatas.length === 0) {
    return {
      porClave,
      resumenGlobal: {
        hayOportunidadTranca,
        hayRiesgoTrancaRival,
        mejorPreparacion
      }
    };
  }

  const memoria = contexto.memoria;
  const { rivalSiguiente, companero, rivalAnterior } = contexto.roles;
  const creencias = contexto.creencias || null;
  const pintasMesaBase = (memoria && memoria.pintasEnMesa) || {};
  const ultimoBase = (memoria && memoria.tablero && memoria.tablero.ultimoEnExtremo) || {
    LEFT: null,
    RIGHT: null
  };
  const pesosPorJugador = creencias && creencias.pesosPorJugador ? creencias.pesosPorJugador : null;
  const interpretarSenalRapida = Boolean(creencias && creencias.interpretarSenalRapida);

  for (let i = 0; i < candidatas.length; i++) {
    const cand = candidatas[i];
    const clave = claveJugadaN4(cand);
    const tranca = cand.evaluacionTranca || {};

    if (tranca.esDominoInmediato) {
      porClave[clave] = {
        puntajeTranca: 100,
        difEsperadaTranca: null,
        preparacionTrancaGanadora: false,
        riesgoTrancaRival: false,
        fichaLlaveCierre: null,
        motivo: 'Dominó inmediato prioritario sobre tranca.'
      };
      continue;
    }

    if (tranca.cierraMesa && tranca.tranca100Segura) {
      hayOportunidadTranca = true;
      const margen = (tranca.peorCasoRivales ?? 0) - (tranca.peorCasoNosotros ?? 0);
      porClave[clave] = {
        puntajeTranca: Number(limitarRango(88 + margen * 0.6, 85, 100).toFixed(2)),
        difEsperadaTranca: tranca.difEsperadaTranca ?? margen,
        preparacionTrancaGanadora: true,
        riesgoTrancaRival: false,
        fichaLlaveCierre: formatearFicha(cand.tile),
        motivo: `Tranca 100% segura garantizada (+${margen} pts en peor caso).`
      };
      if (!mejorPreparacion) {
        mejorPreparacion = `${formatearFicha(cand.tile)} (tranca 100% segura)`;
      }
      continue;
    }

    // Jamás favorecer una tranca inmediata insegura (si llegara por trancaForzada)
    if (tranca.cierraMesa && !tranca.tranca100Segura) {
      porClave[clave] = {
        puntajeTranca: 0,
        difEsperadaTranca: tranca.difEsperadaTranca ?? null,
        preparacionTrancaGanadora: false,
        riesgoTrancaRival: true,
        fichaLlaveCierre: null,
        motivo: 'Veto N5: cierre inmediato sin certeza 100%.'
      };
      hayRiesgoTrancaRival = true;
      continue;
    }

    const manoRestante = removerUnaFicha(contexto.mano, cand.tile);
    const fichasOcultasTras = removerUnaFicha(contexto.fichasOcultas, cand.tile);
    const pintasTras = proyectarPintasTrasJugada(pintasMesaBase, cand.tile);
    const muertasTras = calcularPintasMuertasDesde(pintasTras);
    const oxigenoTras = calcularOxigenoOcultoDesde(pintasTras, manoRestante);
    const { leftValue: L1, rightValue: R1 } = cand.extremosResultantes;

    const misPipsTras = manoRestante.reduce((acc, f) => acc + sumarPips(f), 0);
    const pipsOcultosTras = fichasOcultasTras.reduce((acc, f) => acc + sumarPips(f), 0);

    // Estimar diferencial de puntos esperado en eventual cierre usando cotas Capa A/B
    let difEsperadaTranca = null;
    const cotas = calcularCotasPipsCompaneroCapaA(
      fichasOcultasTras,
      companero,
      rivalSiguiente,
      rivalAnterior,
      muertasTras,
      pesosPorJugador,
      { interpretarSenalRapida }
    );

    if (cotas && cotas.ok && typeof cotas.pipsCompaneroEsperado === 'number') {
      const pipsNosotrosEsp = misPipsTras + cotas.pipsCompaneroEsperado;
      const pipsRivalesEsp = pipsOcultosTras - cotas.pipsCompaneroEsperado;
      difEsperadaTranca = Number((pipsRivalesEsp - pipsNosotrosEsp).toFixed(2));
    } else if (lecturaRelativa) {
      // Respaldo conservador basado en asimetría relativa de pips
      difEsperadaTranca = Number((-(lecturaRelativa.asimetriaPips) * 3.5).toFixed(2));
    }

    let puntaje = 50;
    let preparacionTrancaGanadora = false;
    let riesgoTrancaRival = false;
    let fichaLlaveCierre = null;
    const notas = [];

    if (!contexto.esTableroVacio) {
      // 1. Detectar si dejamos un extremo comprimido (5/7 o 6/7) con llave de cierre propia
      const extremosUnicos = L1 === R1 ? [L1] : [L1, R1];
      for (let e = 0; e < extremosUnicos.length; e++) {
        const punta = extremosUnicos[e];
        const vistas = pintasTras[punta] || 0;
        const oxigenoAjeno = oxigenoTras[punta] || 0;

        if (vistas >= 6 && oxigenoAjeno === 0) {
          if (difEsperadaTranca !== null && difEsperadaTranca >= cfg.umbralVentajaTrancaProactiva) {
            preparacionTrancaGanadora = true;
            hayOportunidadTranca = true;
            puntaje += 22;
            notas.push(`sella punta ${punta} (${vistas}/7) con ventaja de cierre (+${difEsperadaTranca} pts)`);
          } else if (difEsperadaTranca !== null && difEsperadaTranca <= cfg.umbralRiesgoTrancaRival) {
            puntaje -= 14;
            notas.push(`sella punta ${punta} estando en desventaja de cierre (${difEsperadaTranca} pts)`);
          }
        } else if (vistas >= 5) {
          // Buscar llave de cierre en mano propia: ficha que conecte la punta dejando pinta muerta o cuadre 6/7
          const llave = manoRestante.find((f) => {
            if (f.left !== punta && f.right !== punta) return false;
            const otra = f.left === punta ? f.right : f.left;
            if (L1 === R1 && otra === punta) return true;
            return (pintasTras[otra] || 0) >= 5;
          });
          if (llave && difEsperadaTranca !== null && difEsperadaTranca >= cfg.umbralVentajaTrancaProactiva) {
            preparacionTrancaGanadora = true;
            hayOportunidadTranca = true;
            fichaLlaveCierre = formatearFicha(llave);
            puntaje += 16;
            notas.push(`prepara tranca ganadora sobre ${punta} (${vistas}/7) con llave ${fichaLlaveCierre}`);
          }
        }
      }

      // 2. Detectar riesgo de que rivalSiguiente cierre la mesa (7/7) en el turno siguiente
      const ultimoIzq1 = cand.extreme === 'LEFT' || cand.extreme === 'CENTER' ? cand.tile : ultimoBase.LEFT;
      const ultimoDer1 = cand.extreme === 'RIGHT' || cand.extreme === 'CENTER' ? cand.tile : ultimoBase.RIGHT;
      const respRival = generarRespuestasLegalesDeBolsa({
        fichasOcultas: fichasOcultasTras,
        leftValue: L1,
        rightValue: R1,
        ultimoIzq: ultimoIzq1,
        ultimoDer: ultimoDer1,
        jugador: rivalSiguiente,
        pintasMuertas: muertasTras,
        creencias
      });

      let maxProbCierreRival = 0;
      let fichaCierreRival = null;
      for (let r = 0; r < respRival.length; r++) {
        const rr = respRival[r];
        const pintasTrasRival = proyectarPintasTrasJugada(pintasTras, rr.tile);
        if (rr.newLeft === rr.newRight && pintasTrasRival[rr.newLeft] >= 7) {
          if (rr.prob > maxProbCierreRival) {
            maxProbCierreRival = rr.prob;
            fichaCierreRival = formatearFicha(rr.tile);
          }
        }
      }

      if (
        maxProbCierreRival > 0 &&
        (difEsperadaTranca === null || difEsperadaTranca <= cfg.umbralRiesgoTrancaRival)
      ) {
        riesgoTrancaRival = true;
        hayRiesgoTrancaRival = true;
        puntaje -= Math.round(18 + maxProbCierreRival * 20);
        notas.push(`riesgo de tranca rival con ${fichaCierreRival}`);
      }
    }

    // Ajuste moderado por balance de puntos de tranca en postura de cierre
    if (difEsperadaTranca !== null && lecturaRelativa && lecturaRelativa.posturaTactica === 'CANDIDATA_TRANCA') {
      puntaje += limitarRango(difEsperadaTranca * 0.9, -12, 14);
    } else if (difEsperadaTranca !== null) {
      puntaje += limitarRango(difEsperadaTranca * 0.35, -8, 8);
    }

    const puntajeFinal = Number(limitarRango(puntaje, 0, 100).toFixed(2));
    if (preparacionTrancaGanadora && !mejorPreparacion) {
      mejorPreparacion = `${formatearFicha(cand.tile)} (${notas[0] || 'preparación de cierre'})`;
    }

    porClave[clave] = {
      puntajeTranca: puntajeFinal,
      difEsperadaTranca,
      preparacionTrancaGanadora,
      riesgoTrancaRival,
      fichaLlaveCierre,
      motivo: notas.length > 0
        ? notas.join('; ')
        : (difEsperadaTranca !== null
          ? `Balance estimado de cierre: ${difEsperadaTranca >= 0 ? '+' : ''}${difEsperadaTranca} pts.`
          : 'Sin presión inmediata de tranca.')
    };
  }

  return {
    porClave,
    resumenGlobal: {
      hayOportunidadTranca,
      hayRiesgoTrancaRival,
      mejorPreparacion
    }
  };
}

/**
 * Evaluador táctico integral de Nivel 5 (`paso5_tactico_n5`).
 * Combina horizonte 2-ply, lectura relativa de mano (incluyendo conciencia propia
 * de la señal `+` que emitirá) y planificación proactiva de tranca.
 */
function evaluarTacticaNivel5(contexto, candidatasEntrada = null, cfgNivel5 = {}) {
  const candidatas = Array.isArray(candidatasEntrada)
    ? candidatasEntrada
    : (contexto && contexto.candidatas) || [];

  const cfg = resolverCfgN5(cfgNivel5);
  const lecturaRelativa = evaluarLecturaRelativaManoN5(contexto, cfg);

  if (candidatas.length === 0) {
    return {
      paso: 'paso5_tactico_n5',
      jugada: null,
      claveJugada: null,
      puntaje: 0,
      motivo: 'Sin candidatas legales para evaluar en Paso 5 (N5).',
      lecturaRelativa,
      planTrancaResumen: { hayOportunidadTranca: false, hayRiesgoTrancaRival: false, mejorPreparacion: null },
      ranking: [],
      resumenParaGemini: null
    };
  }

  const eval2Ply = evaluarHorizonteDosTurnosN5(contexto, candidatas, lecturaRelativa, cfg);
  const evalTranca = evaluarPlanificacionTrancaN5(contexto, candidatas, lecturaRelativa, cfg);
  const autoDominoMapa = mapearAutoDominoDosFichas(contexto);

  const sumaPesos = cfg.peso2Ply + cfg.pesoLecturaRelativa + cfg.pesoPlanTranca;
  const w2 = sumaPesos > 0 ? cfg.peso2Ply / sumaPesos : 0.48;
  const wL = sumaPesos > 0 ? cfg.pesoLecturaRelativa / sumaPesos : 0.24;
  const wT = sumaPesos > 0 ? cfg.pesoPlanTranca / sumaPesos : 0.28;

  const evaluadas = [];
  for (let i = 0; i < candidatas.length; i++) {
    const cand = candidatas[i];
    const clave = claveJugadaN4(cand);
    const tranca = cand.evaluacionTranca || {};
    const autoDomino = autoDominoMapa.get(clave) || null;
    const d2 = eval2Ply.porClave[clave];
    const dT = evalTranca.porClave[clave];

    if (tranca.esDominoInmediato) {
      evaluadas.push({
        candidata: cand,
        puntaje: 10000,
        desglose: { dosTurnos: 100, lecturaRelativa: 100, planTranca: 100 },
        detalle2Ply: d2,
        detalleTranca: dT,
        emitiraSenalRapida: false,
        motivo: 'Última ficha en mano: victoria inmediata por dominó.'
      });
      continue;
    }

    if (autoDomino) {
      evaluadas.push({
        candidata: cand,
        puntaje: 8000 + (autoDomino.esCuadreSellado ? 200 : 0) + autoDomino.pipsPrimera * 10 + autoDomino.pipsSegunda,
        desglose: { dosTurnos: 98, lecturaRelativa: 95, planTranca: 90 },
        detalle2Ply: d2,
        detalleTranca: dT,
        emitiraSenalRapida: false,
        motivo: `Auto-dominó garantizado en 2 turnos: ${autoDomino.razon}.`
      });
      continue;
    }

    if (tranca.cierraMesa && tranca.tranca100Segura) {
      evaluadas.push({
        candidata: cand,
        puntaje: 5000 + ((tranca.peorCasoRivales ?? 0) - (tranca.peorCasoNosotros ?? 0)),
        desglose: { dosTurnos: 95, lecturaRelativa: 95, planTranca: 100 },
        detalle2Ply: d2,
        detalleTranca: dT,
        emitiraSenalRapida: false,
        motivo: `Tranca 100% segura (${tranca.peorCasoNosotros} vs ${tranca.peorCasoRivales} pts).`
      });
      continue;
    }

    // Score relativo de postura y descarga sobre la mano
    let scoreLectura = 50;
    const pips = sumarPips(cand.tile);
    const bonoBloq = calcularBonoBloqueoN4(cand, contexto).bono;

    if (lecturaRelativa.posturaTactica === 'DESCARGA_DEFENSIVA') {
      scoreLectura += pips * 2.1 + (esDoble(cand.tile) && cand.tile.left >= 4 ? 14 : 0);
    } else if (lecturaRelativa.posturaTactica === 'CANDIDATA_TRANCA') {
      scoreLectura += (esDoble(cand.tile) ? 8 : 0) + pips * 0.9 + bonoBloq * 1.4;
    } else if (lecturaRelativa.posturaTactica === 'CONTROL_PAREJA') {
      scoreLectura += bonoBloq * 1.8 + (cand.cuadraAPintaCompanero ? 14 : 0) - (cand.mataPintaActivaCompanero ? 12 : 0);
    } else {
      scoreLectura += pips * 1.0 + bonoBloq * 1.3;
    }

    // Conciencia moderada de la señal `+` propia solo cuando la pensada rápida está activa en la partida
    const senalPropiaActiva = Boolean(
      contexto &&
      contexto.creencias &&
      contexto.creencias.interpretarSenalRapida === true
    );
    const evalSenalPropia = senalPropiaActiva
      ? evaluarSenalRapida({
          nivelBot: 5,
          usarSenalRapida: true,
          esHumano: false,
          manoAntes: contexto.mano,
          ficha: cand.tile,
          extremo: cand.extreme,
          esSalida: Boolean(contexto.esTableroVacio),
          esSalidaObligada: Boolean(contexto.esTableroVacio && contexto.requireDoubleSix),
          pintaGolpeada: cand.conectaPinta,
          umbralSalidaLibre: cfg.umbralSalidaLibreFuerte
        })
      : { senalRapida: false, tipoSenal: null };

    if (evalSenalPropia.senalRapida) {
      if (evalSenalPropia.tipoSenal === 'SALIDA_LIBRE_FUERTE') {
        scoreLectura += 4;
      } else if (evalSenalPropia.tipoSenal === 'FALLA_PINTA_GOLPEADA') {
        // Informar falla propia beneficia al compañero, pero se evita si el rival puede explotarla
        const companeroNecesitaInfo =
          lecturaRelativa.posturaTactica === 'CONTROL_PAREJA' ||
          (contexto.roles && contexto.roles.companero && contexto.roles.companero.fichasEnMano <= 3);
        scoreLectura += companeroNecesitaInfo ? 3 : -2;
      }
    }

    scoreLectura = limitarRango(scoreLectura, 0, 100);

    let puntajeTotal =
      w2 * (d2 ? d2.puntaje2Ply : 50) +
      wL * scoreLectura +
      wT * (dT ? dT.puntajeTranca : 50);

    if (tranca.cierraMesa && !tranca.tranca100Segura) {
      puntajeTotal -= 500;
    }

    const notas = [];
    if (d2 && d2.probPincheRival >= 0.5) {
      notas.push(d2.resumen);
    } else if (d2 && d2.mejorRespuestaRivalEstimada) {
      notas.push(`2-ply: rival ${d2.mejorRespuestaRivalEstimada}`);
    }
    if (dT && dT.preparacionTrancaGanadora) {
      notas.push(dT.motivo);
    } else if (dT && dT.riesgoTrancaRival) {
      notas.push(dT.motivo);
    }
    if (notas.length === 0) {
      notas.push(`postura ${lecturaRelativa.posturaTactica}`);
    }

    evaluadas.push({
      candidata: cand,
      puntaje: Number(puntajeTotal.toFixed(2)),
      desglose: {
        dosTurnos: d2 ? d2.puntaje2Ply : 50,
        lecturaRelativa: Number(scoreLectura.toFixed(2)),
        planTranca: dT ? dT.puntajeTranca : 50
      },
      detalle2Ply: d2,
      detalleTranca: dT,
      emitiraSenalRapida: evalSenalPropia.senalRapida,
      motivo: `Paso 5 (N5 ${lecturaRelativa.posturaTactica}): ${notas.join(' | ')}.`
    });
  }

  ordenarDeterminista(evaluadas);
  const mejor = evaluadas[0];

  const ranking = evaluadas.map((item) => ({
    claveJugada: claveJugadaN4(item.candidata),
    tile: { left: item.candidata.tile.left, right: item.candidata.tile.right },
    extreme: item.candidata.extreme,
    nuevaPunta: item.candidata.nuevaPunta,
    puntaje: item.puntaje,
    desglose: item.desglose,
    probPincheRival: item.detalle2Ply ? item.detalle2Ply.probPincheRival : 0,
    riesgoContraataqueRival: item.detalle2Ply ? item.detalle2Ply.riesgoContraataqueRival : 0,
    continuidadCompanero: item.detalle2Ply ? item.detalle2Ply.continuidadCompanero : 50,
    preparacionTrancaGanadora: Boolean(item.detalleTranca && item.detalleTranca.preparacionTrancaGanadora),
    riesgoTrancaRival: Boolean(item.detalleTranca && item.detalleTranca.riesgoTrancaRival),
    difEsperadaTranca: item.detalleTranca ? item.detalleTranca.difEsperadaTranca : null,
    emitiraSenalRapida: item.emitiraSenalRapida,
    motivo: item.motivo
  }));

  // Resumen táctico limpio para Gemini N5 (sin porcentajes de MC ni códigos OP_*)
  const resumenParaGemini = {
    posturaTactica: lecturaRelativa.posturaTactica,
    asimetriaPips: lecturaRelativa.asimetriaPips,
    promedioPipsPropio: lecturaRelativa.promedioPipsPropio,
    promedioPipsOcultos: lecturaRelativa.promedioPipsOcultos,
    ventajaTempoFichas: lecturaRelativa.ventajaTempoFichas,
    doblesPeligrosos: lecturaRelativa.doblesPeligrosos.map((d) => d.ficha),
    planTranca: evalTranca.resumenGlobal,
    proyeccion2Turnos: evaluadas.slice(0, 4).map((item) => ({
      ficha: formatearFicha(item.candidata.tile),
      lado: extremoALadoCorto(item.candidata.extreme),
      probPincheRival: item.detalle2Ply ? item.detalle2Ply.probPincheRival : 0,
      riesgoContraataqueRival: item.detalle2Ply ? item.detalle2Ply.riesgoContraataqueRival : 0,
      continuidadCompanero: item.detalle2Ply ? item.detalle2Ply.continuidadCompanero : 50,
      mejorRespuestaRival: item.detalle2Ply ? item.detalle2Ply.mejorRespuestaRivalEstimada : null,
      preparacionTrancaGanadora: Boolean(item.detalleTranca && item.detalleTranca.preparacionTrancaGanadora),
      riesgoTrancaRival: Boolean(item.detalleTranca && item.detalleTranca.riesgoTrancaRival),
      difEsperadaTranca: item.detalleTranca ? item.detalleTranca.difEsperadaTranca : null,
      emitiraSenalRapida: item.emitiraSenalRapida
    }))
  };

  return {
    paso: 'paso5_tactico_n5',
    jugada: mejor.candidata,
    claveJugada: claveJugadaN4(mejor.candidata),
    puntaje: mejor.puntaje,
    motivo: mejor.motivo,
    lecturaRelativa,
    planTrancaResumen: evalTranca.resumenGlobal,
    ranking,
    resumenParaGemini
  };
}

module.exports = {
  DEFAULTS_N5,
  resolverCfgN5,
  evaluarLecturaRelativaManoN5,
  evaluarHorizonteDosTurnosN5,
  evaluarPlanificacionTrancaN5,
  evaluarTacticaNivel5
};
