'use strict';

/**
 * ModeloCreencias — Motor de inferencia estrictamente asimétrico en 2 capas.
 *
 * Separación inviolable:
 * - Capa A (100% certeza matemática): propagación de restricciones acotada (Arc Consistency,
 *   máx. 12 iteraciones) sobre `fichasOcultas`, `fallasConfirmadas`, `pintasMuertas` y
 *   `fichasEnMano`. Deduce `fichasDetectadas100` y `fallasExtendidas100`.
 * - Capa B (inferencia probabilística pura del tablero): pesos blandos acotados [0.08 .. 3.5]
 *   derivados únicamente de `historialCompleto` (sin usar tiempos de jugada / "pensadas").
 *   Nunca contamina `fallasConfirmadas` ni el veto de tranca 100% segura.
 */

const {
  PINTAS,
  MAZO_COMPLETO,
  esDoble,
  claveFicha
} = require('./memoriaPublica');
const {
  esBotElegibleSenalRapida,
  esNivelElegibleSenalRapida,
  resolverUsoSenalRapida
} = require('./protocoloSenalRapida');

const FACTORES_APERTURA_N6_DEFECTO = Object.freeze({
  turnosMaximos: 4,
  salidaSinDobleMayorRefuerzo: 0.84,
  salidaDobleBajoMayoria: 1.32,
  salidaMixtaMayoria: 1.16,
  cuadreTempranoPinta: 1.42,
  cuadreTempranoPintaTapada: 0.88,
  abrirPintaNuevaTemprano: 1.22,
  companeroEvitaPintaRival: 0.80,
  sacrificioDobleAltoTemprano: 0.82,
  dobleTempranoEvitaOtraPunta: 0.86,
  dobleBajoControlTemprano: 1.12
});

const FACTORES_DEFECTO = Object.freeze({
  maxIteracionesArcConsistency: 12,
  maxIteracionesSudoku: 24,
  maxOcultasInterseccion: 9,
  maxOcultasInterseccionSudoku: 10,
  maxNodosInterseccion: 2500,
  maxMundosInterseccion: 400,
  maxEventosHistorial: 60,
  pesoMin: 0.08,
  pesoMax: 3.5,
  factores: Object.freeze({
    salidaLibreSinDobleAlto: 0.42,
    dobleNoAcostadoAlto: 0.35,
    dobleNoAcostadoBajo: 0.62,
    pintaEvitadaReiterada: 0.50,
    pintaPropuestaVoluntaria: 1.65,
    pintaPropuestaReiterada: 2.25,
    pintaPropuestaFinal: 2.15,
    taparPintaCompanero: 0.85,
    senalRapidaSalidaLibreFuerte: 2.45,
    sinSenalRapidaRetencion: 1.75
  }),
  factoresAperturaN6: FACTORES_APERTURA_N6_DEFECTO
});

function limitarPeso(valor, pesoMin, pesoMax) {
  if (!Number.isFinite(valor)) return 1;
  if (valor < pesoMin) return pesoMin;
  if (valor > pesoMax) return pesoMax;
  return valor;
}

function ordenarNumerosUnicos(lista) {
  const unicos = [];
  if (!Array.isArray(lista)) return unicos;
  for (let i = 0; i < lista.length; i++) {
    const val = lista[i];
    if (typeof val === 'number' && !unicos.includes(val)) {
      unicos.push(val);
    }
  }
  unicos.sort((a, b) => a - b);
  return unicos;
}

function calcularFichasOcultasLocal(memoria, manoBot) {
  const vistas = new Set(memoria.tablero.clavesJugadas || []);
  for (let i = 0; i < manoBot.length; i++) {
    vistas.add(claveFicha(manoBot[i]));
  }

  const ocultas = [];
  for (let i = 0; i < MAZO_COMPLETO.length; i++) {
    const ficha = MAZO_COMPLETO[i];
    if (!vistas.has(claveFicha(ficha))) {
      ocultas.push({ left: ficha.left, right: ficha.right });
    }
  }
  return ocultas;
}

function construirResultadoInconsistente(otrosJugadores, fallasBasePorId, opciones = {}) {
  const fichasDetectadas100 = {};
  const fallasExtendidas100 = {};

  for (let i = 0; i < otrosJugadores.length; i++) {
    const id = otrosJugadores[i].id;
    fichasDetectadas100[id] = [];
    fallasExtendidas100[id] = ordenarNumerosUnicos(Array.from(fallasBasePorId[id]));
  }

  return {
    consistente: false,
    fichasDetectadas100,
    fallasExtendidas100,
    totalDetectadas100: 0,
    dominiosPorClave: {},
    pintasExclusivas100: {},
    interseccionExactaAplicada: false,
    mundosValidosCapaA: 0,
    resumenSudoku: {
      activo: Boolean(opciones.modoSudoku),
      iteracionesUsadas: 0,
      puntoFijoAlcanzado: false,
      pintasExclusivas100: {},
      fichasLocalizadasCruzadas: [],
      mundosValidosCapaA: 0
    }
  };
}

/**
 * Refinamiento exacto por intersección de mundos válidos (acotado) para finales/recta final
 * con 2-3 fichas por jugador (por defecto <= 9 fichas ocultas pendientes; <= 10 en Sudoku N6).
 *
 * Separa primero las fichas ya fijas por propagación de restricciones y explora únicamente
 * las pendientes, de modo que si Sudoku reduce el problema a 1 mundo se detecta aunque
 * haya > 9 fichas ocultas totales.
 * Solo descarta `(ficha, jugador)` si la enumeración completa sin truncar demuestra que
 * ningún reparto válido de Capa A permite esa asignación (100% libre de falsos positivos).
 */
function refinarDominiosPorInterseccionMundos(fichasOcultas, ids, cupos, dominios, opciones = {}) {
  const maxOcultasDefecto = opciones.modoSudoku
    ? FACTORES_DEFECTO.maxOcultasInterseccionSudoku
    : FACTORES_DEFECTO.maxOcultasInterseccion;
  const maxOcultas = Math.max(
    1,
    Number(opciones.maxOcultasInterseccion) || maxOcultasDefecto
  );
  const maxNodos = Math.max(
    100,
    Number(opciones.maxNodosInterseccion) || FACTORES_DEFECTO.maxNodosInterseccion
  );
  const maxMundos = Math.max(
    10,
    Number(opciones.maxMundosInterseccion) || FACTORES_DEFECTO.maxMundosInterseccion
  );

  const nFichas = fichasOcultas.length;
  if (nFichas === 0) {
    return { aplicada: false, inconsistente: false, mundosValidos: null };
  }

  const cuposPendientes = { ...cupos };
  const pendientes = [];

  for (let t = 0; t < nFichas; t++) {
    const dom = dominios[t];
    if (dom.size === 0) {
      return { aplicada: true, inconsistente: true, mundosValidos: 0 };
    }
    if (dom.size === 1) {
      const unicoId = dom.values().next().value;
      cuposPendientes[unicoId] -= 1;
      if (cuposPendientes[unicoId] < 0) {
        return { aplicada: true, inconsistente: true, mundosValidos: 0 };
      }
    } else {
      pendientes.push({
        t,
        permitidos: Array.from(dom)
      });
    }
  }

  if (pendientes.length === 0) {
    for (let i = 0; i < ids.length; i++) {
      if (cuposPendientes[ids[i]] !== 0) {
        return { aplicada: true, inconsistente: true, mundosValidos: 0 };
      }
    }
    return { aplicada: true, inconsistente: false, mundosValidos: 1 };
  }

  if (pendientes.length > maxOcultas) {
    return { aplicada: false, inconsistente: false, mundosValidos: null };
  }

  // Ordenar fichas pendientes por menor dominio primero (MRV) para podar rápido
  pendientes.sort((a, b) => a.permitidos.length - b.permitidos.length);

  const nPend = pendientes.length;
  const sufijos = new Array(nPend + 1);
  sufijos[nPend] = {};
  for (let i = 0; i < ids.length; i++) {
    sufijos[nPend][ids[i]] = 0;
  }
  for (let idx = nPend - 1; idx >= 0; idx--) {
    const prev = sufijos[idx + 1];
    const actual = {};
    for (let i = 0; i < ids.length; i++) {
      const id = ids[i];
      actual[id] = prev[id] + (pendientes[idx].permitidos.includes(id) ? 1 : 0);
    }
    sufijos[idx] = actual;
  }

  const cuposRestantes = { ...cuposPendientes };
  const asignacionActual = new Array(nPend);
  const vistoEnAlgunMundo = new Array(nPend);
  for (let idx = 0; idx < nPend; idx++) {
    vistoEnAlgunMundo[idx] = new Set();
  }

  let nodos = 0;
  let mundosValidos = 0;
  let truncado = false;

  function explorar(indice) {
    if (truncado) return;

    if (indice === nPend) {
      if (mundosValidos >= maxMundos) {
        truncado = true;
        return;
      }
      mundosValidos += 1;
      for (let idx = 0; idx < nPend; idx++) {
        vistoEnAlgunMundo[idx].add(asignacionActual[idx]);
      }
      return;
    }

    if (nodos >= maxNodos) {
      truncado = true;
      return;
    }
    nodos += 1;

    // Poda por sufijo: si algún jugador necesita más fichas de las que quedan permitidas
    const dispSufijo = sufijos[indice];
    for (let i = 0; i < ids.length; i++) {
      const id = ids[i];
      if (cuposRestantes[id] > dispSufijo[id]) {
        return;
      }
    }

    const { permitidos } = pendientes[indice];
    for (let i = 0; i < permitidos.length; i++) {
      const id = permitidos[i];
      if (cuposRestantes[id] <= 0) continue;

      cuposRestantes[id] -= 1;
      asignacionActual[indice] = id;
      explorar(indice + 1);
      cuposRestantes[id] += 1;

      if (truncado) return;
    }
  }

  explorar(0);

  if (truncado) {
    return { aplicada: false, inconsistente: false, mundosValidos: null };
  }

  if (mundosValidos === 0) {
    return { aplicada: true, inconsistente: true, mundosValidos: 0 };
  }

  for (let idx = 0; idx < nPend; idx++) {
    const t = pendientes[idx].t;
    for (const id of Array.from(dominios[t])) {
      if (!vistoEnAlgunMundo[idx].has(id)) {
        dominios[t].delete(id);
      }
    }
  }

  return { aplicada: true, inconsistente: false, mundosValidos };
}

/**
 * Capa A — Deducción exacta 100% por propagación de restricciones (Arc Consistency).
 *
 * @param {Array<{left:number,right:number}>} fichasOcultas
 * @param {Array<{id:string,fichasEnMano:number,fallasConfirmadas:number[]}>} otrosJugadores
 * @param {Object} [opciones]
 */
function deducirCapaExacta(fichasOcultas, otrosJugadores, opciones = {}) {
  const modoSudoku = Boolean(opciones.modoSudoku);
  const rawMaxIter = modoSudoku
    ? (opciones.maxIteracionesSudoku || opciones.maxIteraciones || FACTORES_DEFECTO.maxIteracionesSudoku)
    : (opciones.maxIteraciones || FACTORES_DEFECTO.maxIteracionesArcConsistency);
  const maxIteraciones = Math.max(1, Math.min(48, Number(rawMaxIter) || FACTORES_DEFECTO.maxIteracionesArcConsistency));
  const pintasMuertas = Array.isArray(opciones.pintasMuertas) ? opciones.pintasMuertas : [];

  const cupos = {};
  const fallasBasePorId = {};
  const asignadas = {};
  const ids = [];
  let sumaCupos = 0;

  for (let i = 0; i < otrosJugadores.length; i++) {
    const j = otrosJugadores[i];
    ids.push(j.id);
    cupos[j.id] = Math.max(0, Number(j.fichasEnMano) || 0);
    sumaCupos += cupos[j.id];
    fallasBasePorId[j.id] = new Set([...(j.fallasConfirmadas || []), ...pintasMuertas]);
    asignadas[j.id] = new Set();
  }

  // Verificar coherencia básica de conteo
  if (sumaCupos !== fichasOcultas.length) {
    return construirResultadoInconsistente(otrosJugadores, fallasBasePorId, { modoSudoku });
  }

  // Dominios iniciales por ficha oculta
  const dominios = new Array(fichasOcultas.length);
  for (let t = 0; t < fichasOcultas.length; t++) {
    const ficha = fichasOcultas[t];
    const dom = new Set();
    for (let i = 0; i < ids.length; i++) {
      const id = ids[i];
      if (cupos[id] <= 0) continue;
      if (!fallasBasePorId[id].has(ficha.left) && !fallasBasePorId[id].has(ficha.right)) {
        dom.add(id);
      }
    }
    dominios[t] = dom;
  }

  // Precomputar índices de fichas ocultas por pinta para la regla de pintas cerradas (Sudoku)
  const indicesPorPinta = {};
  for (let pIdx = 0; pIdx < PINTAS.length; pIdx++) {
    indicesPorPinta[PINTAS[pIdx]] = [];
  }
  for (let t = 0; t < fichasOcultas.length; t++) {
    const f = fichasOcultas[t];
    indicesPorPinta[f.left].push(t);
    if (f.right !== f.left) {
      indicesPorPinta[f.right].push(t);
    }
  }

  let inconsistente = false;
  let iteracionesUsadas = 0;
  let puntoFijoAlcanzado = false;

  for (let iter = 0; iter < maxIteraciones; iter++) {
    iteracionesUsadas = iter + 1;
    let huboCambio = false;

    // 1. Dominio vacío o propietario único por ficha
    for (let t = 0; t < fichasOcultas.length; t++) {
      const dom = dominios[t];
      if (dom.size === 0) {
        inconsistente = true;
        break;
      }
      if (dom.size === 1) {
        const unicoId = dom.values().next().value;
        if (!asignadas[unicoId].has(t)) {
          asignadas[unicoId].add(t);
          huboCambio = true;
        }
      }
    }
    if (inconsistente) break;

    // 2. Verificar sobreasignación y cerrar cupos llenos
    for (let i = 0; i < ids.length; i++) {
      const id = ids[i];
      if (asignadas[id].size > cupos[id]) {
        inconsistente = true;
        break;
      }
      if (asignadas[id].size === cupos[id]) {
        for (let t = 0; t < fichasOcultas.length; t++) {
          if (!asignadas[id].has(t) && dominios[t].has(id)) {
            dominios[t].delete(id);
            huboCambio = true;
          }
        }
      }
    }
    if (inconsistente) break;

    // 3. Si el total de fichas posibles para un jugador iguala exactamente su cupo, todas son suyas
    for (let i = 0; i < ids.length; i++) {
      const id = ids[i];
      const posibles = [];
      for (let t = 0; t < fichasOcultas.length; t++) {
        if (dominios[t].has(id)) {
          posibles.push(t);
        }
      }

      if (posibles.length < cupos[id]) {
        inconsistente = true;
        break;
      }

      if (posibles.length === cupos[id] && cupos[id] > 0) {
        for (let k = 0; k < posibles.length; k++) {
          const t = posibles[k];
          if (dominios[t].size > 1) {
            dominios[t] = new Set([id]);
            huboCambio = true;
          }
          if (!asignadas[id].has(t)) {
            asignadas[id].add(t);
            huboCambio = true;
          }
        }
      }
    }
    if (inconsistente) break;

    // 4. Pintas cerradas / exclusividad por pinta (Sudoku Capa A):
    // Si solo un jugador puede tener las fichas ocultas de una pinta P, se asignan todas al 100%.
    // Además verifica capacidad restante (pigeonhole) para fichas aún no asignadas de P.
    for (let pIdx = 0; pIdx < PINTAS.length; pIdx++) {
      const p = PINTAS[pIdx];
      const indicesP = indicesPorPinta[p];
      if (indicesP.length === 0) continue;

      const candidatosPinta = new Set();
      const candidatosPendientes = new Set();
      let cantidadPendientesDeP = 0;

      for (let k = 0; k < indicesP.length; k++) {
        const t = indicesP[k];
        const dom = dominios[t];
        if (dom.size === 0) {
          inconsistente = true;
          break;
        }
        for (const candId of dom) {
          candidatosPinta.add(candId);
        }
        if (dom.size > 1) {
          cantidadPendientesDeP += 1;
          for (const candId of dom) {
            candidatosPendientes.add(candId);
          }
        }
      }
      if (inconsistente) break;

      if (candidatosPinta.size === 0) {
        inconsistente = true;
        break;
      }

      if (candidatosPinta.size === 1) {
        const idUnico = candidatosPinta.values().next().value;
        for (let k = 0; k < indicesP.length; k++) {
          const t = indicesP[k];
          if (!dominios[t].has(idUnico)) {
            inconsistente = true;
            break;
          }
          if (dominios[t].size > 1) {
            dominios[t] = new Set([idUnico]);
            huboCambio = true;
          }
          if (!asignadas[idUnico].has(t)) {
            asignadas[idUnico].add(t);
            huboCambio = true;
          }
        }
        if (inconsistente) break;
      } else if (cantidadPendientesDeP > 0) {
        let sumaCuposLibres = 0;
        for (const candId of candidatosPendientes) {
          sumaCuposLibres += Math.max(0, cupos[candId] - asignadas[candId].size);
        }
        if (sumaCuposLibres < cantidadPendientesDeP) {
          inconsistente = true;
          break;
        }
      }
    }
    if (inconsistente) break;

    // 5. Regla de pares ajustados (Hall para 2 de 3 jugadores ajenos):
    // Si las fichas exclusivas de {idA, idB} igualan cupo(idA) + cupo(idB),
    // ninguna otra ficha puede pertenecer a idA ni a idB.
    if (ids.length === 3) {
      for (let a = 0; a < 3; a++) {
        for (let b = a + 1; b < 3; b++) {
          const idA = ids[a];
          const idB = ids[b];
          const cupoPar = cupos[idA] + cupos[idB];
          const exclusivas = [];

          for (let t = 0; t < fichasOcultas.length; t++) {
            const dom = dominios[t];
            let soloEnPar = true;
            for (const candId of dom) {
              if (candId !== idA && candId !== idB) {
                soloEnPar = false;
                break;
              }
            }
            if (soloEnPar) {
              exclusivas.push(t);
            }
          }

          if (exclusivas.length > cupoPar) {
            inconsistente = true;
            break;
          }

          if (exclusivas.length === cupoPar) {
            const setExclusivas = new Set(exclusivas);
            for (let t = 0; t < fichasOcultas.length; t++) {
              if (setExclusivas.has(t)) continue;
              if (dominios[t].delete(idA)) huboCambio = true;
              if (dominios[t].delete(idB)) huboCambio = true;
            }
          }
        }
        if (inconsistente) break;
      }
    }
    if (inconsistente) break;

    if (!huboCambio) {
      puntoFijoAlcanzado = true;
      break;
    }
  }

  if (inconsistente) {
    return construirResultadoInconsistente(otrosJugadores, fallasBasePorId, { modoSudoku });
  }

  // 6. Refinamiento exacto por intersección de mundos (acotado)
  const refInterseccion = refinarDominiosPorInterseccionMundos(
    fichasOcultas,
    ids,
    cupos,
    dominios,
    { ...opciones, modoSudoku }
  );

  if (refInterseccion.inconsistente) {
    return construirResultadoInconsistente(otrosJugadores, fallasBasePorId, { modoSudoku });
  }

  if (refInterseccion.aplicada) {
    for (let t = 0; t < fichasOcultas.length; t++) {
      if (dominios[t].size === 0) {
        return construirResultadoInconsistente(otrosJugadores, fallasBasePorId, { modoSudoku });
      }
      if (dominios[t].size === 1) {
        const unicoId = dominios[t].values().next().value;
        asignadas[unicoId].add(t);
      }
    }
  }

  // Consolidar pintas exclusivas 100%, fichas detectadas al 100%, dominios por clave y fallas extendidas
  const pintasExclusivas100 = {};
  for (let pIdx = 0; pIdx < PINTAS.length; pIdx++) {
    const p = PINTAS[pIdx];
    const indicesP = indicesPorPinta[p];
    if (indicesP.length === 0) continue;

    let duenoUnico = null;
    let exclusiva = true;
    for (let k = 0; k < indicesP.length; k++) {
      const dom = dominios[indicesP[k]];
      if (dom.size !== 1) {
        exclusiva = false;
        break;
      }
      const unicoId = dom.values().next().value;
      if (duenoUnico === null) {
        duenoUnico = unicoId;
      } else if (duenoUnico !== unicoId) {
        exclusiva = false;
        break;
      }
    }

    if (exclusiva && duenoUnico !== null) {
      pintasExclusivas100[p] = duenoUnico;
    }
  }

  const fichasLocalizadasCruzadas = [];
  for (let t = 0; t < fichasOcultas.length; t++) {
    if (dominios[t].size !== 1) continue;
    const unicoId = dominios[t].values().next().value;
    const f = fichasOcultas[t];
    const esPorPintaCerrada =
      pintasExclusivas100[f.left] === unicoId || pintasExclusivas100[f.right] === unicoId;
    fichasLocalizadasCruzadas.push({
      ficha: { left: f.left, right: f.right },
      clave: claveFicha(f),
      jugadorId: unicoId,
      metodo: esPorPintaCerrada ? 'pinta_cerrada' : 'descarte_cruzado'
    });
  }

  const fichasDetectadas100 = {};
  const fallasExtendidas100 = {};
  const dominiosPorClave = {};
  let totalDetectadas100 = 0;

  for (let t = 0; t < fichasOcultas.length; t++) {
    const clave = claveFicha(fichasOcultas[t]);
    dominiosPorClave[clave] = Array.from(dominios[t]);
  }

  for (let i = 0; i < ids.length; i++) {
    const id = ids[i];
    const detectadas = [];
    for (const t of asignadas[id]) {
      const f = fichasOcultas[t];
      detectadas.push({ left: f.left, right: f.right });
    }
    fichasDetectadas100[id] = detectadas;
    totalDetectadas100 += detectadas.length;

    const fallasSet = new Set(fallasBasePorId[id]);
    for (let pIdx = 0; pIdx < PINTAS.length; pIdx++) {
      const pinta = PINTAS[pIdx];
      if (fallasSet.has(pinta)) continue;

      let puedeTenerPinta = false;
      for (let t = 0; t < fichasOcultas.length; t++) {
        if (!dominios[t].has(id)) continue;
        const f = fichasOcultas[t];
        if (f.left === pinta || f.right === pinta) {
          puedeTenerPinta = true;
          break;
        }
      }
      if (!puedeTenerPinta) {
        fallasSet.add(pinta);
      }
    }

    fallasExtendidas100[id] = ordenarNumerosUnicos(Array.from(fallasSet));
  }

  return {
    consistente: true,
    fichasDetectadas100,
    fallasExtendidas100,
    totalDetectadas100,
    dominiosPorClave,
    pintasExclusivas100,
    interseccionExactaAplicada: Boolean(refInterseccion.aplicada),
    mundosValidosCapaA: refInterseccion.mundosValidos,
    resumenSudoku: {
      activo: modoSudoku,
      iteracionesUsadas,
      puntoFijoAlcanzado,
      pintasExclusivas100: { ...pintasExclusivas100 },
      fichasLocalizadasCruzadas,
      mundosValidosCapaA: refInterseccion.mundosValidos
    }
  };
}

function resolverInterpretacionSenalRapida(memoria, botId, opciones = {}) {
  if (typeof opciones.interpretarSenalRapida === 'boolean') {
    return opciones.interpretarSenalRapida;
  }

  const regBot = memoria && memoria.jugadores && memoria.jugadores[botId];
  const lectorEsHumano = typeof opciones.esHumano === 'boolean'
    ? opciones.esHumano
    : Boolean(regBot && regBot.esBot === false);

  let nivelLector = null;
  if (typeof opciones.nivelBot === 'number') {
    nivelLector = opciones.nivelBot;
  } else if (regBot && regBot.esBot === true && typeof regBot.nivelBot === 'number') {
    nivelLector = regBot.nivelBot;
  } else if (
    regBot &&
    regBot.esBot === true &&
    memoria &&
    memoria.meta &&
    typeof memoria.meta.nivelBotsMesa === 'number'
  ) {
    nivelLector = memoria.meta.nivelBotsMesa;
  }

  const usarSenalFlag = typeof opciones.usarSenalRapida === 'boolean'
    ? opciones.usarSenalRapida
    : Boolean(memoria && memoria.meta && memoria.meta.usarSenalRapida === true);

  return esBotElegibleSenalRapida(nivelLector, lectorEsHumano, usarSenalFlag);
}

/**
 * Compuerta de emisor `+` en memoria: aplica a toda la mesa (bots y humano)
 * únicamente cuando la partida activó `usarSenalRapida === true` en `N4–N7`.
 */
function esEmisorElegibleSenalRapidaEnMemoria(memoria, jugadorId, evento = null) {
  const reg = memoria && memoria.jugadores && memoria.jugadores[jugadorId];
  const nivelMesa =
    memoria && memoria.meta && typeof memoria.meta.nivelBotsMesa === 'number'
      ? memoria.meta.nivelBotsMesa
      : null;
  const usarSenalMesa = Boolean(memoria && memoria.meta && memoria.meta.usarSenalRapida === true);

  if (evento && evento.emisorElegibleSenalRapida === false) {
    return false;
  }

  if (evento && typeof evento.nivelBot === 'number') {
    return resolverUsoSenalRapida(
      evento.nivelBot,
      usarSenalMesa || evento.emisorElegibleSenalRapida === true
    );
  }
  if (reg && typeof reg.nivelBot === 'number') {
    return resolverUsoSenalRapida(
      reg.nivelBot,
      usarSenalMesa || Boolean(evento && evento.emisorElegibleSenalRapida === true)
    );
  }

  if (evento) {
    if (evento.emisorElegibleSenalRapida !== true) {
      return false;
    }
    if (nivelMesa !== null) {
      return esNivelElegibleSenalRapida(nivelMesa);
    }
    return true;
  }

  if (nivelMesa !== null) {
    return resolverUsoSenalRapida(nivelMesa, usarSenalMesa);
  }

  const historial = memoria && memoria.tablero && Array.isArray(memoria.tablero.historialCompleto)
    ? memoria.tablero.historialCompleto
    : [];
  for (let i = 0; i < historial.length; i++) {
    const ev = historial[i];
    if (ev && ev.jugadorId === jugadorId && ev.emisorElegibleSenalRapida === true) {
      return true;
    }
  }
  return false;
}

function resolverUsoLibroAperturas(memoria, botId, opciones = {}) {
  if (typeof opciones.usarLibroAperturas === 'boolean') {
    return opciones.usarLibroAperturas;
  }

  const regBot = memoria && memoria.jugadores && memoria.jugadores[botId];
  const lectorEsHumano = typeof opciones.esHumano === 'boolean'
    ? opciones.esHumano
    : Boolean(regBot && regBot.esBot === false);
  if (lectorEsHumano) {
    return false;
  }

  let nivelLector = null;
  if (typeof opciones.nivelBot === 'number') {
    nivelLector = opciones.nivelBot;
  } else if (regBot && regBot.esBot === true && typeof regBot.nivelBot === 'number') {
    nivelLector = regBot.nivelBot;
  } else if (
    regBot &&
    regBot.esBot === true &&
    memoria &&
    memoria.meta &&
    typeof memoria.meta.nivelBotsMesa === 'number'
  ) {
    nivelLector = memoria.meta.nivelBotsMesa;
  }

  return nivelLector === 6;
}

function agregarUnicoNumero(lista, valor) {
  if (typeof valor !== 'number' || !Number.isFinite(valor)) return;
  if (!lista.includes(valor)) {
    lista.push(valor);
  }
}

function extraerFallasSenalRapidaDesdeMemoria(memoria, jugadorId) {
  const fallas = [];
  const reg = memoria && memoria.jugadores && memoria.jugadores[jugadorId];
  if (
    reg &&
    Array.isArray(reg.fallasSenalRapida) &&
    reg.fallasSenalRapida.length > 0 &&
    esEmisorElegibleSenalRapidaEnMemoria(memoria, jugadorId, null)
  ) {
    for (let i = 0; i < reg.fallasSenalRapida.length; i++) {
      agregarUnicoNumero(fallas, reg.fallasSenalRapida[i]);
    }
  }

  const historial = memoria && memoria.tablero && Array.isArray(memoria.tablero.historialCompleto)
    ? memoria.tablero.historialCompleto
    : [];
  const esSalidaObligada = Boolean(memoria && memoria.meta && memoria.meta.requireDoubleSix);

  for (let i = 0; i < historial.length; i++) {
    const ev = historial[i];
    if (!ev || ev.jugadorId !== jugadorId) continue;
    if (ev.senalRapida !== true) continue;
    if (!esEmisorElegibleSenalRapidaEnMemoria(memoria, jugadorId, ev)) continue;

    if (ev.accion === 'JUGO' && typeof ev.pintaConectada === 'number') {
      agregarUnicoNumero(fallas, ev.pintaConectada);
    } else if (ev.accion === 'SALIO' && esSalidaObligada && ev.ficha && esDoble(ev.ficha)) {
      agregarUnicoNumero(fallas, ev.ficha.left);
    }
  }

  return fallas;
}

function obtenerCompaneroId(memoria, jugadorId) {
  const jugador = memoria.jugadores && memoria.jugadores[jugadorId];
  if (!jugador) return null;
  const equipo = memoria.equipos && memoria.equipos[jugador.equipo];
  if (!Array.isArray(equipo)) return null;
  for (let i = 0; i < equipo.length; i++) {
    if (equipo[i] !== jugadorId) return equipo[i];
  }
  return null;
}

/**
 * Capa B — Inferencia probabilística pura del tablero (sin tiempos de jugada).
 * Recorre `memoria.tablero.historialCompleto` (máx. 60 eventos) y calcula pesos
 * multiplicativos acotados `[0.08 .. 3.5]` por jugador y ficha oculta.
 */
function inferirCapaProbabilistica(memoria, botId, fichasOcultas, otrosJugadores, capaA, opciones = {}) {
  const cfgFactores = {
    ...FACTORES_DEFECTO.factores,
    ...(opciones.factores || {})
  };
  const maxEventos = Math.max(
    1,
    Number(opciones.maxEventosHistorial) || FACTORES_DEFECTO.maxEventosHistorial
  );
  const pesoMin = typeof opciones.pesoMin === 'number' ? opciones.pesoMin : FACTORES_DEFECTO.pesoMin;
  const pesoMax = typeof opciones.pesoMax === 'number' ? opciones.pesoMax : FACTORES_DEFECTO.pesoMax;
  const interpretarSenalRapida = Boolean(opciones.interpretarSenalRapida);
  const usarLibroAperturas = Boolean(opciones.usarLibroAperturas);
  const cfgApertura = {
    ...FACTORES_APERTURA_N6_DEFECTO,
    ...(opciones.factoresAperturaN6 || {})
  };
  const turnosLibroAperturas = Math.max(
    1,
    Math.min(8, Number(opciones.turnosLibroAperturas) || cfgApertura.turnosMaximos)
  );
  let eventosAperturaEvaluados = 0;
  const patronesApertura = [];

  const otrosIds = otrosJugadores.map((j) => j.id);
  const otrosSet = new Set(otrosIds);

  // Mapa rápido de fichas ocultas por clave
  const fichasPorClave = {};
  for (let i = 0; i < fichasOcultas.length; i++) {
    const f = fichasOcultas[i];
    fichasPorClave[claveFicha(f)] = f;
  }

  // Inicializar pesos: 1.0 si es legal según Capa A, 0 si es imposible
  const pesosPorJugador = {};
  const evitacionesPorJugador = {};
  const pintasPropuestasPorJugador = {};
  const fichasInicialesEstimadas = {};
  const senalesRapidasPorJugador = {};

  for (let i = 0; i < otrosJugadores.length; i++) {
    const id = otrosJugadores[i].id;
    pesosPorJugador[id] = {};
    evitacionesPorJugador[id] = [0, 0, 0, 0, 0, 0, 0];
    pintasPropuestasPorJugador[id] = new Set();
    senalesRapidasPorJugador[id] = {
      fallasConfirmadasSenal: [],
      salidasFuertes: [],
      pintasRetenidas: []
    };

    for (let t = 0; t < fichasOcultas.length; t++) {
      const f = fichasOcultas[t];
      const clave = claveFicha(f);
      const dom = capaA.consistente ? capaA.dominiosPorClave[clave] : null;
      const permitida = dom
        ? dom.includes(id)
        : !otrosJugadores[i].fallasConfirmadas.includes(f.left) &&
          !otrosJugadores[i].fallasConfirmadas.includes(f.right);
      pesosPorJugador[id][clave] = permitida ? 1 : 0;
    }
  }

  const historial = Array.isArray(memoria.tablero && memoria.tablero.historialCompleto)
    ? memoria.tablero.historialCompleto
    : [];
  const limiteEventos = Math.min(historial.length, maxEventos);

  // Estimar fichas iniciales de cada jugador antes del historial (robusto ante historiales parciales)
  const jugadasPorJugador = {};
  const orden = Array.isArray(memoria.ordenTurnos) ? memoria.ordenTurnos : [];
  for (let i = 0; i < orden.length; i++) {
    jugadasPorJugador[orden[i]] = 0;
  }
  for (let i = 0; i < limiteEventos; i++) {
    const ev = historial[i];
    if (ev && (ev.accion === 'SALIO' || ev.accion === 'JUGO')) {
      jugadasPorJugador[ev.jugadorId] = (jugadasPorJugador[ev.jugadorId] || 0) + 1;
    }
  }
  for (let i = 0; i < orden.length; i++) {
    const id = orden[i];
    const reg = memoria.jugadores[id];
    const actuales = reg ? Number(reg.fichasEnMano) || 0 : 0;
    fichasInicialesEstimadas[id] = actuales + (jugadasPorJugador[id] || 0);
  }

  const multiplicarPesoFicha = (pid, clave, factor) => {
    if (!otrosSet.has(pid)) return;
    if (!pesosPorJugador[pid] || !(clave in pesosPorJugador[pid])) return;
    const actual = pesosPorJugador[pid][clave];
    if (actual <= 0) return;
    // Si Capa A ya fijó 100% la ficha a este único jugador, no distorsionar peso
    if (capaA.consistente && capaA.dominiosPorClave[clave] && capaA.dominiosPorClave[clave].length === 1) {
      return;
    }
    pesosPorJugador[pid][clave] = Number(
      limitarPeso(actual * factor, pesoMin, pesoMax).toFixed(4)
    );
  };

  const multiplicarPesoPinta = (pid, pinta, factor) => {
    if (!otrosSet.has(pid) || pinta === null || pinta === undefined) return;
    for (let t = 0; t < fichasOcultas.length; t++) {
      const f = fichasOcultas[t];
      if (f.left === pinta || f.right === pinta) {
        multiplicarPesoFicha(pid, claveFicha(f), factor);
      }
    }
  };

  const esSalidaLibreRonda = !(memoria.meta && memoria.meta.requireDoubleSix);
  const fichasRestantesSim = { ...fichasInicialesEstimadas };
  const ultimaJugadaDe = {};
  let extremosAntes = { leftValue: null, rightValue: null };
  let ultimoEnExtremoAntes = { LEFT: null, RIGHT: null };

  for (let i = 0; i < limiteEventos; i++) {
    const ev = historial[i];
    if (!ev || !ev.jugadorId) continue;

    const pid = ev.jugadorId;

    if (ev.accion === 'PASO') {
      continue;
    }

    if ((ev.accion === 'SALIO' || ev.accion === 'JUGO') && ev.ficha) {
      const f = ev.ficha;
      const esFichaDoble = esDoble(f);
      const esOtro = otrosSet.has(pid);

      if (ev.accion === 'SALIO') {
        // Señal 1: Salida libre reveladora
        // En salida libre, la doctrina prioriza 6-6 > 5-5 > 4-4: abrir con doble menor
        // (ej. [5|5] o [4|4] o [3|3]) o mixta reduce la probabilidad de dobles mayores ocultos.
        if (esOtro && esSalidaLibreRonda) {
          const dobleTope = esFichaDoble ? f.left : -1;
          if (6 > dobleTope) {
            multiplicarPesoFicha(pid, '6-6', cfgFactores.salidaLibreSinDobleAlto);
          }
          if (5 > dobleTope) {
            multiplicarPesoFicha(
              pid,
              '5-5',
              Math.min(0.95, cfgFactores.salidaLibreSinDobleAlto * 1.15)
            );
          }
          if (4 > dobleTope) {
            multiplicarPesoFicha(
              pid,
              '4-4',
              Math.min(0.95, cfgFactores.salidaLibreSinDobleAlto * 1.35)
            );
          }

          // Salida con mixta suele reflejar fuerza en una de sus pintas
          if (!esFichaDoble) {
            const factorSalidaMixta = 1 + (cfgFactores.pintaPropuestaVoluntaria - 1) * 0.45;
            multiplicarPesoPinta(pid, f.left, factorSalidaMixta);
            multiplicarPesoPinta(pid, f.right, factorSalidaMixta);
          }

          // Señal `+` exclusiva N5+/N6: en salida libre indica >= 3 fichas de la pinta de salida
          if (
            interpretarSenalRapida &&
            ev.senalRapida === true &&
            esEmisorElegibleSenalRapidaEnMemoria(memoria, pid, ev)
          ) {
            const factorFuerte = cfgFactores.senalRapidaSalidaLibreFuerte || 2.45;
            if (esFichaDoble) {
              multiplicarPesoPinta(pid, f.left, factorFuerte);
              agregarUnicoNumero(senalesRapidasPorJugador[pid].salidasFuertes, f.left);
            } else {
              const factorMixtaFuerte = 1 + (factorFuerte - 1) * 0.65;
              multiplicarPesoPinta(pid, f.left, factorMixtaFuerte);
              multiplicarPesoPinta(pid, f.right, factorMixtaFuerte);
              agregarUnicoNumero(senalesRapidasPorJugador[pid].salidasFuertes, f.left);
              agregarUnicoNumero(senalesRapidasPorJugador[pid].salidasFuertes, f.right);
            }
          }

          // Libro de Aperturas Venezolano (estrictamente Capa B, exclusivo N6)
          if (usarLibroAperturas && ev.turno <= turnosLibroAperturas) {
            eventosAperturaEvaluados += 1;
            if (!esFichaDoble) {
              multiplicarPesoFicha(pid, '6-6', cfgApertura.salidaSinDobleMayorRefuerzo);
              multiplicarPesoFicha(pid, '5-5', cfgApertura.salidaSinDobleMayorRefuerzo);
              multiplicarPesoFicha(pid, '4-4', cfgApertura.salidaSinDobleMayorRefuerzo);
              multiplicarPesoPinta(pid, f.left, cfgApertura.salidaMixtaMayoria);
              multiplicarPesoPinta(pid, f.right, cfgApertura.salidaMixtaMayoria);
              patronesApertura.push({
                turno: ev.turno,
                jugadorId: pid,
                patron: 'salida_mixta_sin_doble_mayor'
              });
            } else if (f.left <= 3) {
              multiplicarPesoFicha(pid, '6-6', cfgApertura.salidaSinDobleMayorRefuerzo);
              multiplicarPesoFicha(pid, '5-5', cfgApertura.salidaSinDobleMayorRefuerzo);
              multiplicarPesoFicha(pid, '4-4', cfgApertura.salidaSinDobleMayorRefuerzo);
              multiplicarPesoPinta(pid, f.left, cfgApertura.salidaDobleBajoMayoria);
              patronesApertura.push({
                turno: ev.turno,
                jugadorId: pid,
                patron: 'salida_doble_bajo_mayoria'
              });
            } else if (f.left >= 4 && f.left < 6) {
              for (let d = f.left + 1; d <= 6; d++) {
                multiplicarPesoFicha(pid, `${d}-${d}`, cfgApertura.salidaSinDobleMayorRefuerzo);
              }
              patronesApertura.push({
                turno: ev.turno,
                jugadorId: pid,
                patron: 'salida_doble_medio_sin_mayor'
              });
            }
          }
        }

        // Señal `+` exclusiva N5+/N6 en salida obligada [6|6]
        const fichasDespuesSalida = Math.max(0, (fichasRestantesSim[pid] || 1) - 1);
        if (
          esOtro &&
          !esSalidaLibreRonda &&
          esFichaDoble &&
          interpretarSenalRapida &&
          esEmisorElegibleSenalRapidaEnMemoria(memoria, pid, ev)
        ) {
          if (ev.senalRapida === true) {
            agregarUnicoNumero(senalesRapidasPorJugador[pid].fallasConfirmadasSenal, f.left);
          } else if (fichasDespuesSalida >= 1) {
            const factorRetencion = cfgFactores.sinSenalRapidaRetencion || 1.75;
            multiplicarPesoPinta(pid, f.left, factorRetencion);
            agregarUnicoNumero(senalesRapidasPorJugador[pid].pintasRetenidas, f.left);
          }
        }

        // Actualizar estado simulado de tablero tras salida
        extremosAntes = ev.extremosResultantes
          ? { leftValue: ev.extremosResultantes.leftValue, rightValue: ev.extremosResultantes.rightValue }
          : { leftValue: f.left, rightValue: f.right };
        ultimoEnExtremoAntes = { LEFT: f, RIGHT: f };
        fichasRestantesSim[pid] = fichasDespuesSalida;
        ultimaJugadaDe[pid] = {
          turno: ev.turno,
          extremo: 'CENTER',
          pintaAbierta: esFichaDoble ? f.left : null,
          esDoble: esFichaDoble
        };
        continue;
      }

      // Evento JUGO sobre tablero ya activo
      const L = extremosAntes.leftValue;
      const R = extremosAntes.rightValue;
      const extremo = ev.extremo === 'RIGHT' ? 'RIGHT' : 'LEFT';
      const pintaConectada = extremo === 'LEFT' ? L : R;
      const pintaNoJugada = extremo === 'LEFT' ? R : L;
      const pintaAbierta = typeof ev.pintaAbierta === 'number'
        ? ev.pintaAbierta
        : (f.left === pintaConectada ? f.right : f.left);
      const fichasDespues = Math.max(0, (fichasRestantesSim[pid] || 1) - 1);

      if (esOtro && L !== null && R !== null) {
        // Señal 2: Dobles no acostados
        // Si una pinta p estaba abierta sin doble en ese extremo y el jugador no acostó [p|p]
        const pintasConAccesoDoble = [];
        if (!(ultimoEnExtremoAntes.LEFT && esDoble(ultimoEnExtremoAntes.LEFT))) {
          pintasConAccesoDoble.push(L);
        }
        if (
          R !== L &&
          !(ultimoEnExtremoAntes.RIGHT && esDoble(ultimoEnExtremoAntes.RIGHT))
        ) {
          pintasConAccesoDoble.push(R);
        } else if (
          R === L &&
          !pintasConAccesoDoble.includes(R) &&
          !(ultimoEnExtremoAntes.RIGHT && esDoble(ultimoEnExtremoAntes.RIGHT))
        ) {
          pintasConAccesoDoble.push(R);
        }

        for (let k = 0; k < pintasConAccesoDoble.length; k++) {
          const p = pintasConAccesoDoble[k];
          const claveDoble = `${p}-${p}`;
          const jugoEseDoble = esFichaDoble && f.left === p;
          if (!jugoEseDoble && fichasPorClave[claveDoble]) {
            const factorDoble = p >= 4
              ? cfgFactores.dobleNoAcostadoAlto
              : cfgFactores.dobleNoAcostadoBajo;
            multiplicarPesoFicha(pid, claveDoble, factorDoble);
          }
        }

        // Señal 3: Pintas evitadas reiteradamente (2+ turnos con extremos distintos)
        if (L !== R && pintaNoJugada !== null) {
          evitacionesPorJugador[pid][pintaNoJugada] += 1;
          if (evitacionesPorJugador[pid][pintaNoJugada] >= 2) {
            multiplicarPesoPinta(pid, pintaNoJugada, cfgFactores.pintaEvitadaReiterada);
          }
        }

        // Señal 4: Pintas propuestas voluntariamente (especialmente con 2 extremos distintos, reiteradas o al quedar con 1-2 fichas)
        if (!esFichaDoble && fichasDespues >= 1 && pintaAbierta !== null) {
          const yaPropuesta = pintasPropuestasPorJugador[pid].has(pintaAbierta);
          pintasPropuestasPorJugador[pid].add(pintaAbierta);
          const esEleccionEntreDosPuntas = L !== R;
          const esSalidorMano = Boolean(memoria.meta && memoria.meta.salidorId === pid);

          let factorPropuesta = fichasDespues <= 2
            ? cfgFactores.pintaPropuestaFinal
            : (yaPropuesta
              ? (cfgFactores.pintaPropuestaReiterada || 2.25)
              : cfgFactores.pintaPropuestaVoluntaria);

          // Elegir una pinta teniendo dos puntas distintas o siendo Mano refuerza la señal real de respaldo
          if (esEleccionEntreDosPuntas && !yaPropuesta && fichasDespues > 2) {
            factorPropuesta = Number((factorPropuesta * 1.10).toFixed(3));
          }
          if (esSalidorMano && fichasDespues > 2) {
            factorPropuesta = Number((factorPropuesta * 1.06).toFixed(3));
          }
          multiplicarPesoPinta(pid, pintaAbierta, factorPropuesta);
        } else if (esFichaDoble && fichasDespues >= 1 && L !== R && pintaAbierta !== null) {
          // Acostar un doble eligiendo esa punta entre dos extremos distintos sugiere continuidad moderada
          multiplicarPesoPinta(pid, pintaAbierta, 1.25);
        }

        // Señal 5: Tapar pinta recién abierta del compañero (sin extremos iguales)
        if (L !== R && !esFichaDoble) {
          const compId = obtenerCompaneroId(memoria, pid);
          const ultComp = compId ? ultimaJugadaDe[compId] : null;
          if (
            ultComp &&
            ultComp.extremo === extremo &&
            ultComp.pintaAbierta === pintaConectada &&
            pintaAbierta !== pintaConectada &&
            ev.turno - ultComp.turno <= 3
          ) {
            multiplicarPesoPinta(pid, pintaNoJugada, cfgFactores.taparPintaCompanero);
          }
        }

        // Señal `+` exclusiva N5+/N6: fallo 100% (Capa A) o evidencia de retención (Capa B)
        if (
          interpretarSenalRapida &&
          typeof pintaConectada === 'number' &&
          esEmisorElegibleSenalRapidaEnMemoria(memoria, pid, ev)
        ) {
          if (ev.senalRapida === true) {
            agregarUnicoNumero(senalesRapidasPorJugador[pid].fallasConfirmadasSenal, pintaConectada);
          } else if (fichasDespues >= 1) {
            const factorRetencion = cfgFactores.sinSenalRapidaRetencion || 1.75;
            multiplicarPesoPinta(pid, pintaConectada, factorRetencion);
            agregarUnicoNumero(senalesRapidasPorJugador[pid].pintasRetenidas, pintaConectada);
          }
        }

        // Libro de Aperturas Venezolano en turnos 2..turnosLibroAperturas (estrictamente Capa B, N6)
        if (usarLibroAperturas && ev.turno <= turnosLibroAperturas) {
          eventosAperturaEvaluados += 1;
          const otroExtremo = extremo === 'LEFT' ? R : L;
          const esCuadre = !esFichaDoble && pintaAbierta === otroExtremo;

          if (esCuadre) {
            multiplicarPesoPinta(pid, pintaAbierta, cfgApertura.cuadreTempranoPinta);
            if (pintaConectada !== pintaAbierta) {
              multiplicarPesoPinta(pid, pintaConectada, cfgApertura.cuadreTempranoPintaTapada);
            }
            patronesApertura.push({
              turno: ev.turno,
              jugadorId: pid,
              patron: 'cuadre_temprano'
            });
          } else if (!esFichaDoble && pintaAbierta !== null && pintaAbierta !== pintaConectada) {
            multiplicarPesoPinta(pid, pintaAbierta, cfgApertura.abrirPintaNuevaTemprano);
            if (
              L !== R &&
              obtenerCompaneroId(memoria, pid) === (memoria.meta && memoria.meta.salidorId) &&
              pintaNoJugada !== null
            ) {
              multiplicarPesoPinta(pid, pintaNoJugada, cfgApertura.companeroEvitaPintaRival);
            }
            patronesApertura.push({
              turno: ev.turno,
              jugadorId: pid,
              patron: 'abrir_pinta_nueva_temprana'
            });
          } else if (esFichaDoble) {
            if (L !== R && pintaNoJugada !== null) {
              multiplicarPesoPinta(pid, pintaNoJugada, cfgApertura.dobleTempranoEvitaOtraPunta);
            }
            const tieneRetencionSinMas =
              interpretarSenalRapida &&
              esEmisorElegibleSenalRapidaEnMemoria(memoria, pid, ev) &&
              ev.senalRapida !== true;
            if (f.left >= 4 && !tieneRetencionSinMas) {
              multiplicarPesoPinta(pid, f.left, cfgApertura.sacrificioDobleAltoTemprano);
              patronesApertura.push({
                turno: ev.turno,
                jugadorId: pid,
                patron: 'sacrificio_doble_alto_temprano'
              });
            } else if (f.left <= 3) {
              multiplicarPesoPinta(pid, f.left, cfgApertura.dobleBajoControlTemprano);
              patronesApertura.push({
                turno: ev.turno,
                jugadorId: pid,
                patron: 'doble_bajo_control_temprano'
              });
            }
          }
        }
      }

      // Actualizar estado simulado tras JUGO
      if (ev.extremosResultantes) {
        extremosAntes = {
          leftValue: ev.extremosResultantes.leftValue,
          rightValue: ev.extremosResultantes.rightValue
        };
      } else if (extremo === 'LEFT') {
        extremosAntes = { leftValue: pintaAbierta, rightValue: R };
      } else {
        extremosAntes = { leftValue: L, rightValue: pintaAbierta };
      }

      if (extremo === 'LEFT') {
        ultimoEnExtremoAntes = { LEFT: f, RIGHT: ultimoEnExtremoAntes.RIGHT };
      } else {
        ultimoEnExtremoAntes = { LEFT: ultimoEnExtremoAntes.LEFT, RIGHT: f };
      }

      fichasRestantesSim[pid] = fichasDespues;
      ultimaJugadaDe[pid] = {
        turno: ev.turno,
        extremo,
        pintaAbierta,
        esDoble: esFichaDoble
      };
    }
  }

  // Normalizar probabilidad estimada por ficha entre los 3 jugadores ajenos
  const probabilidadPorFicha = {};
  for (let t = 0; t < fichasOcultas.length; t++) {
    const f = fichasOcultas[t];
    const clave = claveFicha(f);
    const dist = {};
    const dom = capaA.consistente ? capaA.dominiosPorClave[clave] : null;

    if (dom && dom.length === 1) {
      for (let i = 0; i < otrosIds.length; i++) {
        dist[otrosIds[i]] = otrosIds[i] === dom[0] ? 1 : 0;
      }
      probabilidadPorFicha[clave] = dist;
      continue;
    }

    let sumaCruda = 0;
    const crudos = {};
    for (let i = 0; i < otrosJugadores.length; i++) {
      const j = otrosJugadores[i];
      const peso = pesosPorJugador[j.id][clave] || 0;
      if (peso <= 0) {
        crudos[j.id] = 0;
        continue;
      }
      const detectadasCount = capaA.fichasDetectadas100[j.id]
        ? capaA.fichasDetectadas100[j.id].length
        : 0;
      const cupoLibre = Math.max(0, j.fichasEnMano - detectadasCount);
      const score = cupoLibre > 0 ? cupoLibre * peso : 0;
      crudos[j.id] = score;
      sumaCruda += score;
    }

    for (let i = 0; i < otrosIds.length; i++) {
      const id = otrosIds[i];
      dist[id] = sumaCruda > 0 ? Number((crudos[id] / sumaCruda).toFixed(3)) : 0;
    }
    probabilidadPorFicha[clave] = dist;
  }

  // Construir resumenProbabilistico transparente para Gemini y modales de análisis
  const resumenPorJugador = {};
  const doblesPocoProbablesGlobal = [];
  const pintasProbablesGlobal = [];
  const pintasEvitadasGlobal = [];

  for (let i = 0; i < otrosJugadores.length; i++) {
    const j = otrosJugadores[i];
    const id = j.id;
    const reg = memoria.jugadores[id];
    const nombre = (reg && reg.nombre) || id;

    const pintasProbables = [];
    const pintasEvitadasProbables = [];
    const doblesPocoProbables = [];

    // Promedio de pesos por pinta entre fichas ocultas permitidas para este jugador
    for (let pIdx = 0; pIdx < PINTAS.length; pIdx++) {
      const pinta = PINTAS[pIdx];
      let sumaPesos = 0;
      let sumaProb = 0;
      let conteo = 0;

      for (let t = 0; t < fichasOcultas.length; t++) {
        const f = fichasOcultas[t];
        if (f.left !== pinta && f.right !== pinta) continue;
        const clave = claveFicha(f);
        const w = pesosPorJugador[id][clave] || 0;
        if (w <= 0) continue;
        sumaPesos += w;
        sumaProb += probabilidadPorFicha[clave] ? probabilidadPorFicha[clave][id] || 0 : 0;
        conteo += 1;
      }

      if (conteo === 0) continue;
      const pesoPromedio = Number((sumaPesos / conteo).toFixed(2));
      const probPromedio = Number((sumaProb / conteo).toFixed(2));
      const vecesEvitada = evitacionesPorJugador[id][pinta] || 0;

      if (pesoPromedio >= 1.15) {
        const item = { pinta, pesoPromedio, probabilidadEstimada: probPromedio };
        pintasProbables.push(item);
        pintasProbablesGlobal.push({ jugadorId: id, nombre, ...item });
      } else if (pesoPromedio <= 0.82 || vecesEvitada >= 2) {
        const item = { pinta, vecesEvitada, pesoPromedio };
        pintasEvitadasProbables.push(item);
        pintasEvitadasGlobal.push({ jugadorId: id, nombre, ...item });
      }
    }

    // Dobles ocultos con baja probabilidad conductual
    for (let t = 0; t < fichasOcultas.length; t++) {
      const f = fichasOcultas[t];
      if (!esDoble(f)) continue;
      const clave = claveFicha(f);
      const w = pesosPorJugador[id][clave] || 0;
      if (w > 0 && w <= 0.65) {
        const prob = probabilidadPorFicha[clave] ? probabilidadPorFicha[clave][id] || 0 : 0;
        const item = { ficha: { left: f.left, right: f.right }, clave, peso: Number(w.toFixed(2)), probabilidad: prob };
        doblesPocoProbables.push(item);
        doblesPocoProbablesGlobal.push({ jugadorId: id, nombre, ...item });
      }
    }

    pintasProbables.sort((a, b) => b.pesoPromedio - a.pesoPromedio);
    pintasEvitadasProbables.sort((a, b) => a.pesoPromedio - b.pesoPromedio);
    doblesPocoProbables.sort((a, b) => a.peso - b.peso);

    const senalesJugador = senalesRapidasPorJugador[id];
    const senalesResumen = interpretarSenalRapida
      ? {
          fallasConfirmadasSenal: ordenarNumerosUnicos(senalesJugador.fallasConfirmadasSenal),
          salidasFuertes: ordenarNumerosUnicos(senalesJugador.salidasFuertes),
          pintasRetenidas: ordenarNumerosUnicos(senalesJugador.pintasRetenidas)
        }
      : null;

    resumenPorJugador[id] = {
      jugadorId: id,
      nombre,
      fichasEnMano: j.fichasEnMano,
      fichasDetectadas100: capaA.fichasDetectadas100[id] || [],
      fallasExtendidas100: capaA.fallasExtendidas100[id] || [],
      pintasProbables,
      pintasEvitadasProbables,
      doblesPocoProbables,
      senalesRapidas: senalesResumen
    };
  }

  return {
    pesosPorJugador,
    probabilidadPorFicha,
    resumenProbabilistico: {
      porJugador: resumenPorJugador,
      doblesPocoProbables: doblesPocoProbablesGlobal,
      pintasProbables: pintasProbablesGlobal,
      pintasEvitadasProbables: pintasEvitadasGlobal,
      eventosAnalizados: limiteEventos,
      senalesRapidasActivas: interpretarSenalRapida,
      libroAperturas: {
        activo: usarLibroAperturas,
        turnosMaximos: turnosLibroAperturas,
        eventosEvaluados: eventosAperturaEvaluados,
        patrones: patronesApertura
      }
    }
  };
}

/**
 * Función pura y estrictamente asimétrica que construye el Modelo de Creencias en 2 capas
 * para el jugador `botId` usando únicamente `memoria` pública y su propia `manoBot`.
 */
function construirModeloCreencias(memoria, botId, manoBot, opciones = {}) {
  const orden = Array.isArray(memoria && memoria.ordenTurnos) ? memoria.ordenTurnos : [];
  const pintasMuertas = Array.isArray(memoria && memoria.pintasMuertas)
    ? memoria.pintasMuertas
    : [];

  const interpretarSenalRapida = resolverInterpretacionSenalRapida(memoria, botId, opciones);
  const usarLibroAperturas = resolverUsoLibroAperturas(memoria, botId, opciones);
  const modoSudoku = typeof opciones.modoSudoku === 'boolean'
    ? opciones.modoSudoku
    : usarLibroAperturas;

  const otrosJugadores = [];
  for (let i = 0; i < orden.length; i++) {
    const id = orden[i];
    if (id === botId) continue;
    const reg = memoria.jugadores[id];
    if (!reg) continue;
    const fallasBase = [...(reg.fallasConfirmadas || [])];
    if (interpretarSenalRapida) {
      const fallasSenal = extraerFallasSenalRapidaDesdeMemoria(memoria, reg.id);
      for (let k = 0; k < fallasSenal.length; k++) {
        agregarUnicoNumero(fallasBase, fallasSenal[k]);
      }
    }
    otrosJugadores.push({
      id: reg.id,
      fichasEnMano: reg.fichasEnMano,
      fallasConfirmadas: fallasBase
    });
  }

  const fichasOcultas = Array.isArray(opciones.fichasOcultas)
    ? opciones.fichasOcultas
    : calcularFichasOcultasLocal(memoria, manoBot || []);

  const capaA = deducirCapaExacta(fichasOcultas, otrosJugadores, {
    modoSudoku,
    maxIteraciones: opciones.maxIteracionesArcConsistency || opciones.maxIteraciones,
    maxIteracionesSudoku: opciones.maxIteracionesSudoku,
    maxOcultasInterseccion: opciones.maxOcultasInterseccion,
    pintasMuertas
  });

  const capaB = inferirCapaProbabilistica(
    memoria,
    botId,
    fichasOcultas,
    otrosJugadores,
    capaA,
    {
      ...opciones,
      interpretarSenalRapida,
      usarLibroAperturas
    }
  );

  return {
    consistente: capaA.consistente,
    interpretarSenalRapida,
    usarLibroAperturas,
    fichasDetectadas100: capaA.fichasDetectadas100,
    fallasExtendidas100: capaA.fallasExtendidas100,
    totalDetectadas100: capaA.totalDetectadas100,
    dominiosPorClave: capaA.dominiosPorClave,
    pintasExclusivas100: capaA.pintasExclusivas100,
    interseccionExactaAplicada: capaA.interseccionExactaAplicada,
    mundosValidosCapaA: capaA.mundosValidosCapaA,
    resumenSudoku: capaA.resumenSudoku,
    pesosPorJugador: capaB.pesosPorJugador,
    probabilidadPorFicha: capaB.probabilidadPorFicha,
    resumenProbabilistico: capaB.resumenProbabilistico
  };
}

module.exports = {
  construirModeloCreencias,
  deducirCapaExacta,
  inferirCapaProbabilistica,
  esEmisorElegibleSenalRapidaEnMemoria,
  FACTORES_DEFECTO,
  FACTORES_APERTURA_N6_DEFECTO
};
