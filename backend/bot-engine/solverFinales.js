'use strict';

/**
 * SolverFinales — Detector exacto de auto-dominó de 2 fichas (0 ms),
 * Solver Exacto Double-Dummy Alpha-Beta cooperativo con Iterative Deepening y
 * Tabla de Transposiciones (TT) por bitmask, y PIMC-Solver async (<= 14 ocultas).
 *
 * Invariantes:
 * - Validez y enumeración de mundos dependen exclusivamente de Capa A (100% certeza).
 * - Ponderación de mundos usa verosimilitud conductual de Capa B (`pesoMundo`).
 * - Respeta todas las reglas del repositorio: doble cuenta 1 sola vez, prohibido doble
 *   sobre doble, tranca gana estrictamente el equipo con menos pips (empate = 0).
 * - Topes explícitos de mundos, nodos de enumeración, nodos por mundo, profundidad,
 *   entradas TT, tiempo y cortes cooperativos con `setImmediate`.
 */

const {
  PINTAS,
  esDoble,
  sumarPips,
  claveFicha
} = require('./memoriaPublica');
const {
  generarDeterminizacion,
  jugadorPuedeRecibirFicha,
  calcularPesoMundo
} = require('./determinizador');

const SOLVER_DEFECTO = Object.freeze({
  maxFichasOcultas: 7,
  maxFichasOcultasSolverPuro: 7,
  maxFichasOcultasPimc: 14,
  maxMundos: 120,
  maxMundosPimc: 20,
  maxNodosEnumeracion: 3500,
  maxNodosPorMundo: 6000,
  maxNodosPorMundoPimc: 8000,
  maxProfundidad: 24,
  profundidadMinimaGarantizada: 2,
  timeoutMs: 250,
  timeoutPimcMs: 1100,
  maxEntradasTransposicion: 50000,
  loteNodosSetImmediate: 1500,
  bonoCierre100: 12
});

const TT_EXACT = 0;
const TT_LOWER = 1;
const TT_UPPER = 2;

const TILE_ID_TABLA = (() => {
  const tabla = Array.from({ length: 7 }, () => new Array(7).fill(-1));
  let id = 0;
  for (let a = 0; a <= 6; a++) {
    for (let b = a; b <= 6; b++) {
      tabla[a][b] = id;
      tabla[b][a] = id;
      id += 1;
    }
  }
  return tabla;
})();

function obtenerTileId(ficha) {
  return TILE_ID_TABLA[ficha.left][ficha.right];
}

function construirMascaraMano(mano) {
  let mask = 0;
  for (let i = 0; i < mano.length; i++) {
    mask |= 1 << obtenerTileId(mano[i]);
  }
  return mask;
}

function construirClaveTT(
  m0,
  m1,
  m2,
  m3,
  idxTurno,
  leftValue,
  rightValue,
  ultimoIzqEsDoble,
  ultimoDerEsDoble,
  pasesConsecutivos
) {
  return `${m0}|${m1}|${m2}|${m3}|${idxTurno}|${leftValue}|${rightValue}|${ultimoIzqEsDoble ? 1 : 0}${ultimoDerEsDoble ? 1 : 0}|${pasesConsecutivos}`;
}

function cederEventLoop() {
  return new Promise((resolve) => setImmediate(resolve));
}

function sumarPipsMano(mano) {
  let total = 0;
  for (let i = 0; i < mano.length; i++) {
    total += sumarPips(mano[i]);
  }
  return total;
}

function quitarFichaDeLista(mano, ficha) {
  const clave = claveFicha(ficha);
  const resultado = [];
  let removida = false;
  for (let i = 0; i < mano.length; i++) {
    if (!removida && claveFicha(mano[i]) === clave) {
      removida = true;
      continue;
    }
    resultado.push({ left: mano[i].left, right: mano[i].right });
  }
  return resultado;
}

function jugadorFallaPintaCapaA(jugador, pinta, pintasMuertasTras, oxigenoOculto, creencias) {
  if (oxigenoOculto && oxigenoOculto[pinta] === 0) return true;
  if (pintasMuertasTras.includes(pinta)) return true;
  if (Array.isArray(jugador.fallasConfirmadas) && jugador.fallasConfirmadas.includes(pinta)) {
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

function fichaEntraEnExtremos(ficha, leftValue, rightValue, ultimoIzq, ultimoDer) {
  const doble = esDoble(ficha);
  const entraIzq =
    (ficha.left === leftValue || ficha.right === leftValue) &&
    !(doble && ultimoIzq && esDoble(ultimoIzq));
  if (entraIzq) return true;

  const entraDer =
    (ficha.left === rightValue || ficha.right === rightValue) &&
    !(doble && ultimoDer && esDoble(ultimoDer));
  return entraDer;
}

/**
 * Detector determinista en 0 ms de auto-dominó forzado en 2 turnos.
 * Activo cuando el bot tiene exactamente 2 fichas en tablero no vacío.
 *
 * Detecta si jugar la 1.ª ficha deja extremos donde los otros 3 jugadores fallan
 * al 100% (cuadre sellado con oxigenoOculto === 0 o fallas 100% de Capa A), sin
 * provocar auto-tranca inmediata, y la 2.ª ficha propia entra legalmente sin doble
 * sobre doble garantizando dominó en el turno siguiente.
 */
function evaluarFinalDosFichas(contexto) {
  if (
    !contexto ||
    contexto.esTableroVacio ||
    !Array.isArray(contexto.mano) ||
    contexto.mano.length !== 2 ||
    !Array.isArray(contexto.candidatas) ||
    contexto.candidatas.length === 0
  ) {
    return {
      aplica: false,
      encontrada: false,
      mejorCandidata: null,
      candidatasGanadoras: [],
      razon: null
    };
  }

  const memoria = contexto.memoria;
  const { rivalSiguiente, companero, rivalAnterior } = contexto.roles;
  const otros = [rivalSiguiente, companero, rivalAnterior];
  const ultimoEnExtremo = (memoria.tablero && memoria.tablero.ultimoEnExtremo) || {
    LEFT: null,
    RIGHT: null
  };

  const ganadoras = [];

  for (let i = 0; i < contexto.candidatas.length; i++) {
    const cand = contexto.candidatas[i];
    if (cand.evaluacionTranca && cand.evaluacionTranca.cierraMesa) {
      continue;
    }

    const restantes = quitarFichaDeLista(contexto.mano, cand.tile);
    if (restantes.length !== 1) continue;
    const segundaFicha = restantes[0];

    // Simular pintas en mesa tras la 1.ª ficha (doble cuenta UNA vez)
    const pintasEnMesaTras = { ...memoria.pintasEnMesa };
    pintasEnMesaTras[cand.tile.left] = (pintasEnMesaTras[cand.tile.left] || 0) + 1;
    if (cand.tile.right !== cand.tile.left) {
      pintasEnMesaTras[cand.tile.right] = (pintasEnMesaTras[cand.tile.right] || 0) + 1;
    }

    const { leftValue: newLeft, rightValue: newRight } = cand.extremosResultantes;

    // Si ya cierra por auto-deadlock 7/7 en esta jugada, no es auto-dominó en 2 turnos
    if (newLeft === newRight && pintasEnMesaTras[newLeft] >= 7) {
      continue;
    }

    const pintasMuertasTras = [];
    for (let pIdx = 0; pIdx < PINTAS.length; pIdx++) {
      const p = PINTAS[pIdx];
      if (pintasEnMesaTras[p] >= 7) {
        pintasMuertasTras.push(p);
      }
    }

    // Verificar con 100% certeza (Capa A) que los otros 3 jugadores pasan ambos extremos
    let todosOtrosPasan100 = true;
    for (let j = 0; j < otros.length; j++) {
      const otro = otros[j];
      const fallaIzq = jugadorFallaPintaCapaA(
        otro,
        newLeft,
        pintasMuertasTras,
        contexto.oxigenoOculto,
        contexto.creencias
      );
      const fallaDer = jugadorFallaPintaCapaA(
        otro,
        newRight,
        pintasMuertasTras,
        contexto.oxigenoOculto,
        contexto.creencias
      );
      if (!fallaIzq || !fallaDer) {
        todosOtrosPasan100 = false;
        break;
      }
    }

    if (!todosOtrosPasan100) {
      continue;
    }

    const ultimoIzqTras = cand.extreme === 'LEFT' ? cand.tile : ultimoEnExtremo.LEFT;
    const ultimoDerTras = cand.extreme === 'RIGHT' ? cand.tile : ultimoEnExtremo.RIGHT;

    if (!fichaEntraEnExtremos(segundaFicha, newLeft, newRight, ultimoIzqTras, ultimoDerTras)) {
      continue;
    }

    const esCuadreSellado =
      newLeft === newRight && contexto.oxigenoOculto && contexto.oxigenoOculto[newLeft] === 0;

    ganadoras.push({
      candidata: cand,
      segundaFicha,
      esCuadreSellado,
      pipsPrimera: sumarPips(cand.tile),
      pipsSegunda: sumarPips(segundaFicha),
      extremosResultantes: { leftValue: newLeft, rightValue: newRight },
      razon: esCuadreSellado
        ? `Cuadre sellado ${newLeft}|${newLeft} sin oxígeno oculto y cierre garantizado con [${segundaFicha.left}|${segundaFicha.right}]`
        : `Los 3 rivales/compañero fallan ${newLeft}|${newRight} al 100% y cierra con [${segundaFicha.left}|${segundaFicha.right}]`
    });
  }

  // Priorizar cuadre sellado y mayor descarga/cierre de pips
  ganadoras.sort((a, b) => {
    if (a.esCuadreSellado !== b.esCuadreSellado) {
      return a.esCuadreSellado ? -1 : 1;
    }
    if (b.pipsPrimera !== a.pipsPrimera) {
      return b.pipsPrimera - a.pipsPrimera;
    }
    return b.pipsSegunda - a.pipsSegunda;
  });

  return {
    aplica: true,
    encontrada: ganadoras.length > 0,
    mejorCandidata: ganadoras.length > 0 ? ganadoras[0].candidata : null,
    candidatasGanadoras: ganadoras,
    razon: ganadoras.length > 0 ? ganadoras[0].razon : null
  };
}

/**
 * Enumera exhaustivamente todos los mundos legales consistentes con Capa A.
 * Si excede `maxMundos` o `maxNodosEnumeracion`, cae limpiamente a muestreo ponderado
 * acotado usando `generarDeterminizacion` con `pesosPorJugador`.
 */
function enumerarMundosExactos(fichasOcultas, otrosJugadores, opciones = {}) {
  const maxMundos = Math.max(1, Number(opciones.maxMundos) || SOLVER_DEFECTO.maxMundos);
  const maxNodosEnumeracion = Math.max(
    100,
    Number(opciones.maxNodosEnumeracion) || SOLVER_DEFECTO.maxNodosEnumeracion
  );
  const pesosPorJugador = opciones.pesosPorJugador || null;
  const dominiosPorClave = opciones.dominiosPorClave || null;
  const rng = typeof opciones.rng === 'function' ? opciones.rng : Math.random;
  const maxReintentosMuestreo = Math.max(1, Number(opciones.maxReintentosMuestreo) || 50);

  let sumaCupos = 0;
  for (let i = 0; i < otrosJugadores.length; i++) {
    sumaCupos += otrosJugadores[i].fichasEnMano;
  }

  if (sumaCupos !== fichasOcultas.length) {
    return {
      ok: false,
      esExacto: false,
      metodo: 'conteo_inconsistente',
      mundos: [],
      nodosEnumeracion: 0,
      truncado: false
    };
  }

  if (fichasOcultas.length === 0) {
    const vacias = {};
    for (let i = 0; i < otrosJugadores.length; i++) {
      vacias[otrosJugadores[i].id] = [];
    }
    return {
      ok: true,
      esExacto: true,
      metodo: 'vacio',
      mundos: [{ manos: vacias, pesoMundo: 1 }],
      nodosEnumeracion: 0,
      truncado: false
    };
  }

  const ids = otrosJugadores.map((o) => o.id);
  const cupos = {};
  const manos = {};
  const fallasPorId = {};

  for (let i = 0; i < otrosJugadores.length; i++) {
    const obj = otrosJugadores[i];
    cupos[obj.id] = obj.fichasEnMano;
    manos[obj.id] = [];
    fallasPorId[obj.id] = new Set(obj.fallasConfirmadas || []);
  }

  // Orden MRV: fichas más restringidas primero
  const ordenadas = fichasOcultas
    .map((ficha) => {
      const permitidos = [];
      for (let i = 0; i < ids.length; i++) {
        const id = ids[i];
        if (cupos[id] > 0 && jugadorPuedeRecibirFicha(ficha, fallasPorId[id], id, dominiosPorClave)) {
          permitidos.push(id);
        }
      }
      return { ficha, permitidos };
    })
    .sort((a, b) => a.permitidos.length - b.permitidos.length);

  // Precomputar sufijos de fichas permitidas por jugador para poda rápida de factibilidad
  const nFichas = ordenadas.length;
  const sufijosPermitidos = new Array(nFichas + 1);
  sufijosPermitidos[nFichas] = {};
  for (let i = 0; i < ids.length; i++) {
    sufijosPermitidos[nFichas][ids[i]] = 0;
  }
  for (let idx = nFichas - 1; idx >= 0; idx--) {
    const prev = sufijosPermitidos[idx + 1];
    const actual = {};
    for (let i = 0; i < ids.length; i++) {
      const id = ids[i];
      actual[id] = prev[id] + (ordenadas[idx].permitidos.includes(id) ? 1 : 0);
    }
    sufijosPermitidos[idx] = actual;
  }

  const mundos = [];
  let nodosEnumeracion = 0;
  let truncado = false;

  function clonarManosActuales() {
    const copia = {};
    for (let i = 0; i < ids.length; i++) {
      const id = ids[i];
      copia[id] = manos[id].map((f) => ({ left: f.left, right: f.right }));
    }
    return copia;
  }

  function explorar(indice) {
    if (truncado) return;

    if (indice === nFichas) {
      if (mundos.length >= maxMundos) {
        truncado = true;
        return;
      }
      const manosCopia = clonarManosActuales();
      mundos.push({
        manos: manosCopia,
        pesoMundo: calcularPesoMundo(manosCopia, pesosPorJugador)
      });
      return;
    }

    if (nodosEnumeracion >= maxNodosEnumeracion) {
      truncado = true;
      return;
    }
    nodosEnumeracion += 1;

    // Poda por sufijo: si algún jugador necesita más fichas de las que quedan permitidas para él
    const disponiblesSufijo = sufijosPermitidos[indice];
    for (let i = 0; i < ids.length; i++) {
      const id = ids[i];
      if (cupos[id] > disponiblesSufijo[id]) {
        return;
      }
    }

    const { ficha, permitidos } = ordenadas[indice];
    for (let i = 0; i < permitidos.length; i++) {
      const id = permitidos[i];
      if (cupos[id] <= 0) continue;

      cupos[id] -= 1;
      manos[id].push({ left: ficha.left, right: ficha.right });
      explorar(indice + 1);
      manos[id].pop();
      cupos[id] += 1;

      if (truncado) return;
    }
  }

  explorar(0);

  if (!truncado) {
    return {
      ok: mundos.length > 0,
      esExacto: true,
      metodo: 'enumeracion_exacta',
      mundos,
      nodosEnumeracion,
      truncado: false
    };
  }

  // Fallback a muestreo ponderado cuando el espacio de mundos excede los límites exactos
  const mundosMuestreados = [];
  for (let i = 0; i < maxMundos; i++) {
    const det = generarDeterminizacion(fichasOcultas, otrosJugadores, {
      maxReintentos: maxReintentosMuestreo,
      rng,
      pesosPorJugador,
      dominiosPorClave
    });
    if (det.ok && det.manos) {
      mundosMuestreados.push({
        manos: det.manos,
        pesoMundo: det.pesoMundo
      });
    }
  }

  if (mundosMuestreados.length === 0 && mundos.length > 0) {
    return {
      ok: true,
      esExacto: false,
      metodo: 'enumeracion_parcial',
      mundos,
      nodosEnumeracion,
      truncado: true
    };
  }

  return {
    ok: mundosMuestreados.length > 0,
    esExacto: false,
    metodo: 'muestreo_ponderado',
    mundos: mundosMuestreados,
    nodosEnumeracion,
    truncado: true
  };
}

function listarJugadasSolver(
  mano,
  leftValue,
  rightValue,
  ultimoIzqEsDoble,
  ultimoDerEsDoble,
  pintasEnMesa = null,
  bestMoveKeyTT = null
) {
  const jugadas = [];
  const extremosIguales = leftValue === rightValue;
  const esUltimaFicha = mano.length === 1;

  for (let i = 0; i < mano.length; i++) {
    const f = mano[i];
    const doble = f.left === f.right;
    const tileId = obtenerTileId(f);
    const basePips = (f.left + f.right) * 3;
    const baseDoble = doble ? 120 + f.left * 4 : 0;
    const baseDomino = esUltimaFicha ? 5000 : 0;
    let agregadaIzq = false;

    if (f.left === leftValue || f.right === leftValue) {
      if (!(doble && ultimoIzqEsDoble)) {
        const nuevaIzq = f.left === leftValue ? f.right : f.left;
        const moveKey = `${tileId}:LEFT`;
        const bonoTT = bestMoveKeyTT && moveKey === bestMoveKeyTT ? 10000 : 0;
        const bonoCuadre = nuevaIzq === rightValue ? 15 : 0;
        const bonoPresion = pintasEnMesa && pintasEnMesa[nuevaIzq] >= 5 ? 12 : 0;
        jugadas.push({
          indice: i,
          tile: f,
          tileId,
          extreme: 'LEFT',
          moveKey,
          newLeft: nuevaIzq,
          newRight: rightValue,
          ordenScore: bonoTT + baseDomino + baseDoble + basePips + bonoCuadre + bonoPresion
        });
        agregadaIzq = true;
      }
    }

    if (f.left === rightValue || f.right === rightValue) {
      // Deduplicar jugada espejo si ambos extremos tienen el mismo valor y mismo estado de doble
      if (extremosIguales && agregadaIzq && ultimoIzqEsDoble === ultimoDerEsDoble) {
        continue;
      }
      if (!(doble && ultimoDerEsDoble)) {
        const nuevaDer = f.left === rightValue ? f.right : f.left;
        const moveKey = `${tileId}:RIGHT`;
        const bonoTT = bestMoveKeyTT && moveKey === bestMoveKeyTT ? 10000 : 0;
        const bonoCuadre = leftValue === nuevaDer ? 15 : 0;
        const bonoPresion = pintasEnMesa && pintasEnMesa[nuevaDer] >= 5 ? 12 : 0;
        jugadas.push({
          indice: i,
          tile: f,
          tileId,
          extreme: 'RIGHT',
          moveKey,
          newLeft: leftValue,
          newRight: nuevaDer,
          ordenScore: bonoTT + baseDomino + baseDoble + basePips + bonoCuadre + bonoPresion
        });
      }
    }
  }

  // Ordenamiento heurístico para maximizar podas Alpha-Beta (TT, dominó, dobles, pips, cuadre y presión)
  if (jugadas.length > 1) {
    jugadas.sort((a, b) => b.ordenScore - a.ordenScore);
  }

  return jugadas;
}

function puntuarEstadoTerminal(
  manos,
  ordenTurnos,
  equipoPorJugador,
  miEquipo,
  marcadorNosotros,
  marcadorRivales,
  metaPuntos,
  ganadorPorDominoId,
  profundidad
) {
  let pipsNosotros = 0;
  let pipsRivales = 0;

  for (let i = 0; i < ordenTurnos.length; i++) {
    const id = ordenTurnos[i];
    const p = sumarPipsMano(manos[id]);
    if (equipoPorJugador[id] === miEquipo) {
      pipsNosotros += p;
    } else {
      pipsRivales += p;
    }
  }

  let ganoNuestroEquipo = false;
  let empate = false;
  let difPuntos = 0;

  if (ganadorPorDominoId) {
    if (equipoPorJugador[ganadorPorDominoId] === miEquipo) {
      ganoNuestroEquipo = true;
      difPuntos = pipsRivales;
    } else {
      ganoNuestroEquipo = false;
      difPuntos = -pipsNosotros;
    }
  } else if (pipsNosotros < pipsRivales) {
    ganoNuestroEquipo = true;
    difPuntos = pipsRivales;
  } else if (pipsRivales < pipsNosotros) {
    ganoNuestroEquipo = false;
    difPuntos = -pipsNosotros;
  } else {
    empate = true;
    difPuntos = 0;
  }

  const cierra100Nosotros = ganoNuestroEquipo && marcadorNosotros + difPuntos >= metaPuntos;
  const cierra100Rivales =
    !ganoNuestroEquipo && !empate && marcadorRivales + Math.abs(difPuntos) >= metaPuntos;

  let valor = 0;
  if (cierra100Nosotros) {
    valor = 12000 + difPuntos * 10 - profundidad * 0.01;
  } else if (ganoNuestroEquipo) {
    valor = 10000 + difPuntos * 10 - profundidad * 0.01;
  } else if (empate) {
    valor = 0;
  } else if (cierra100Rivales) {
    valor = -12000 + difPuntos * 10 + profundidad * 0.01;
  } else {
    valor = -10000 + difPuntos * 10 + profundidad * 0.01;
  }

  return {
    valor,
    ganoNuestroEquipo,
    empate,
    difPuntos,
    cierra100Nosotros,
    cierra100Rivales
  };
}

function manoTieneJugadaRapida(mano, leftValue, rightValue, ultimoIzqEsDoble, ultimoDerEsDoble) {
  for (let i = 0; i < mano.length; i++) {
    const f = mano[i];
    const doble = f.left === f.right;
    if (f.left === leftValue || f.right === leftValue) {
      if (!(doble && ultimoIzqEsDoble)) return true;
    }
    if (f.left === rightValue || f.right === rightValue) {
      if (!(doble && ultimoDerEsDoble)) return true;
    }
  }
  return false;
}

function puntuarHojaHeuristica(manos, ordenTurnos, equipoPorJugador, miEquipo, infoHoja = null) {
  let pipsNosotros = 0;
  let pipsRivales = 0;
  let fichasNosotros = 0;
  let fichasRivales = 0;
  let alertaNosotrosUnaFicha = false;
  let alertaRivalUnaFicha = false;
  let movilidadScore = 0;

  const evaluarMovilidad = Boolean(
    infoHoja &&
    typeof infoHoja.leftValue === 'number' &&
    typeof infoHoja.rightValue === 'number'
  );

  for (let i = 0; i < ordenTurnos.length; i++) {
    const id = ordenTurnos[i];
    const mano = manos[id] || [];
    const p = sumarPipsMano(mano);
    const n = mano.length;
    const esNuestro = equipoPorJugador[id] === miEquipo;

    if (esNuestro) {
      pipsNosotros += p;
      fichasNosotros += n;
      if (n === 1) alertaNosotrosUnaFicha = true;
    } else {
      pipsRivales += p;
      fichasRivales += n;
      if (n === 1) alertaRivalUnaFicha = true;
    }

    if (evaluarMovilidad && n > 0) {
      const tiene = manoTieneJugadaRapida(
        mano,
        infoHoja.leftValue,
        infoHoja.rightValue,
        Boolean(infoHoja.ultimoIzqEsDoble),
        Boolean(infoHoja.ultimoDerEsDoble)
      );
      if (tiene) {
        movilidadScore += esNuestro ? 25 : -25;
      }
    }
  }

  const dif = pipsRivales - pipsNosotros;
  const tempo = fichasRivales - fichasNosotros;
  let valor = dif * 24 + tempo * 35 + movilidadScore;

  if (alertaNosotrosUnaFicha) {
    valor += 110;
  }
  if (alertaRivalUnaFicha) {
    valor -= 110;
  }

  if (infoHoja) {
    const pases = Number(infoHoja.pasesConsecutivos) || 0;
    if (pases >= 2) {
      valor += dif > 0 ? 45 * pases : (dif < 0 ? -45 * pases : 0);
    }
    const metaPuntos = Number(infoHoja.metaPuntos) || 100;
    const marcadorNosotros = Number(infoHoja.marcadorNosotros) || 0;
    const marcadorRivales = Number(infoHoja.marcadorRivales) || 0;
    if (pipsRivales > pipsNosotros && marcadorNosotros + pipsRivales >= metaPuntos) {
      valor += 180;
    } else if (pipsNosotros > pipsRivales && marcadorRivales + pipsNosotros >= metaPuntos) {
      valor -= 180;
    }
  }

  return {
    valor: Math.max(-6500, Math.min(6500, valor)),
    ganoNuestroEquipo: dif > 0,
    empate: dif === 0,
    difPuntos: dif,
    cierra100Nosotros: false,
    cierra100Rivales: false,
    esTerminalExacto: false
  };
}

function prepararContextoBusqueda(estadoInicial) {
  const ordenTurnos = estadoInicial.ordenTurnos;
  const equipoPorJugador = estadoInicial.equipoPorJugador;
  const miEquipo = estadoInicial.miEquipo;
  const marcadorNosotros = Number(estadoInicial.marcadorNosotros) || 0;
  const marcadorRivales = Number(estadoInicial.marcadorRivales) || 0;
  const metaPuntos = Number(estadoInicial.metaPuntos) || 100;

  const manos = {};
  const mascaras = new Array(ordenTurnos.length).fill(0);
  for (let i = 0; i < ordenTurnos.length; i++) {
    const id = ordenTurnos[i];
    const copia = (estadoInicial.manos[id] || []).map((f) => ({ left: f.left, right: f.right }));
    manos[id] = copia;
    mascaras[i] = construirMascaraMano(copia);
  }
  const pintasEnMesa = estadoInicial.pintasEnMesa.slice();

  return {
    ordenTurnos,
    equipoPorJugador,
    miEquipo,
    marcadorNosotros,
    marcadorRivales,
    metaPuntos,
    manos,
    mascaras,
    pintasEnMesa
  };
}

function guardarEnTT(tt, clave, entry, maxEntradas) {
  if (tt.has(clave)) {
    tt.set(clave, entry);
    return;
  }
  if (tt.size >= maxEntradas) {
    return;
  }
  tt.set(clave, entry);
}

/**
 * Resuelve un mundo determinista mediante Iterative Deepening Alpha-Beta cooperativo
 * por pareja con tabla de transposiciones (TT) por bitmask.
 * Versión síncrona (compatible con N2–N5 y suites existentes).
 */
function resolverMundoAlphaBeta(estadoInicial, opciones = {}) {
  const maxNodos = Math.max(50, Number(opciones.maxNodosPorMundo) || SOLVER_DEFECTO.maxNodosPorMundo);
  const maxProfundidad = Math.max(
    1,
    Number(opciones.maxProfundidad) || SOLVER_DEFECTO.maxProfundidad
  );
  const forzarCorteTiempo = opciones.permitirCorteTiempo === true;
  const profundidadMinimaGarantizada = Math.max(
    1,
    Math.min(
      maxProfundidad,
      Number(opciones.profundidadMinimaGarantizada) || SOLVER_DEFECTO.profundidadMinimaGarantizada
    )
  );
  const maxEntradasTT = Math.max(
    1000,
    Number(opciones.maxEntradasTransposicion) || SOLVER_DEFECTO.maxEntradasTransposicion
  );
  const deadlineMs = typeof opciones.deadlineMs === 'number' ? opciones.deadlineMs : Infinity;
  const tt = opciones.tt instanceof Map ? opciones.tt : new Map();

  const ctx = prepararContextoBusqueda(estadoInicial);
  const {
    ordenTurnos,
    equipoPorJugador,
    miEquipo,
    marcadorNosotros,
    marcadorRivales,
    metaPuntos,
    manos,
    mascaras,
    pintasEnMesa
  } = ctx;

  let nodosEvaluados = 0;
  let cortePorLimite = false;
  let iteracionAbortada = false;
  let huboHojaHeuristica = false;
  let permitirCorteTiempo = false;

  function buscar(
    idxTurno,
    leftValue,
    rightValue,
    ultimoIzqEsDoble,
    ultimoDerEsDoble,
    pasesConsecutivos,
    profActual,
    profRestante,
    alpha,
    beta
  ) {
    if (
      nodosEvaluados >= maxNodos ||
      (permitirCorteTiempo && nodosEvaluados % 32 === 0 && Date.now() >= deadlineMs)
    ) {
      iteracionAbortada = true;
      cortePorLimite = true;
      huboHojaHeuristica = true;
      return null;
    }

    if (profRestante <= 0) {
      huboHojaHeuristica = true;
      return puntuarHojaHeuristica(manos, ordenTurnos, equipoPorJugador, miEquipo, {
        leftValue,
        rightValue,
        ultimoIzqEsDoble,
        ultimoDerEsDoble,
        pasesConsecutivos,
        marcadorNosotros,
        marcadorRivales,
        metaPuntos
      });
    }

    nodosEvaluados += 1;

    const claveTT = construirClaveTT(
      mascaras[0],
      mascaras[1],
      mascaras[2],
      mascaras[3],
      idxTurno,
      leftValue,
      rightValue,
      ultimoIzqEsDoble,
      ultimoDerEsDoble,
      pasesConsecutivos
    );
    const alphaOrig = alpha;
    const betaOrig = beta;
    let bestMoveKeyTT = null;

    const entradaTT = tt.get(claveTT);
    if (entradaTT) {
      bestMoveKeyTT = entradaTT.bestMoveKey || null;
      const sirveProfundidad = entradaTT.esTerminalExacto || entradaTT.profRestante >= profRestante;
      if (sirveProfundidad) {
        if (entradaTT.flag === TT_EXACT) {
          if (!entradaTT.esTerminalExacto) {
            huboHojaHeuristica = true;
          }
          return {
            valor: entradaTT.valor,
            ganoNuestroEquipo: entradaTT.ganoNuestroEquipo,
            empate: entradaTT.empate,
            difPuntos: entradaTT.difPuntos,
            cierra100Nosotros: entradaTT.cierra100Nosotros,
            cierra100Rivales: entradaTT.cierra100Rivales,
            esTerminalExacto: entradaTT.esTerminalExacto,
            mejorJugadaClave: entradaTT.bestMoveKey || null
          };
        }
        if (entradaTT.flag === TT_LOWER && entradaTT.valor > alpha) {
          alpha = entradaTT.valor;
        } else if (entradaTT.flag === TT_UPPER && entradaTT.valor < beta) {
          beta = entradaTT.valor;
        }
        if (alpha >= beta) {
          if (!entradaTT.esTerminalExacto) {
            huboHojaHeuristica = true;
          }
          return {
            valor: entradaTT.valor,
            ganoNuestroEquipo: entradaTT.ganoNuestroEquipo,
            empate: entradaTT.empate,
            difPuntos: entradaTT.difPuntos,
            cierra100Nosotros: entradaTT.cierra100Nosotros,
            cierra100Rivales: entradaTT.cierra100Rivales,
            esTerminalExacto: entradaTT.esTerminalExacto,
            mejorJugadaClave: entradaTT.bestMoveKey || null
          };
        }
      }
    }

    const jugadorId = ordenTurnos[idxTurno];
    const esMax = equipoPorJugador[jugadorId] === miEquipo;
    const manoActual = manos[jugadorId];
    const jugadas = listarJugadasSolver(
      manoActual,
      leftValue,
      rightValue,
      ultimoIzqEsDoble,
      ultimoDerEsDoble,
      pintasEnMesa,
      bestMoveKeyTT
    );

    const siguienteIdx = (idxTurno + 1) % ordenTurnos.length;

    // Sin jugadas legales: el jugador pasa
    if (jugadas.length === 0) {
      const nuevosPases = pasesConsecutivos + 1;
      if (nuevosPases >= 4) {
        const resTerm = {
          ...puntuarEstadoTerminal(
            manos,
            ordenTurnos,
            equipoPorJugador,
            miEquipo,
            marcadorNosotros,
            marcadorRivales,
            metaPuntos,
            null,
            profActual
          ),
          esTerminalExacto: true,
          mejorJugadaClave: null
        };
        guardarEnTT(tt, claveTT, {
          valor: resTerm.valor,
          flag: TT_EXACT,
          profRestante,
          bestMoveKey: null,
          esTerminalExacto: true,
          ganoNuestroEquipo: resTerm.ganoNuestroEquipo,
          empate: resTerm.empate,
          difPuntos: resTerm.difPuntos,
          cierra100Nosotros: resTerm.cierra100Nosotros,
          cierra100Rivales: resTerm.cierra100Rivales
        }, maxEntradasTT);
        return resTerm;
      }

      const prevHeur = huboHojaHeuristica;
      huboHojaHeuristica = false;
      const resPase = buscar(
        siguienteIdx,
        leftValue,
        rightValue,
        ultimoIzqEsDoble,
        ultimoDerEsDoble,
        nuevosPases,
        profActual + 1,
        profRestante - 1,
        alpha,
        beta
      );
      const subExacto = !iteracionAbortada && !huboHojaHeuristica;
      huboHojaHeuristica = prevHeur || huboHojaHeuristica;
      if (iteracionAbortada || !resPase) return null;

      if (resPase.valor > alphaOrig && resPase.valor < betaOrig) {
        guardarEnTT(tt, claveTT, {
          valor: resPase.valor,
          flag: TT_EXACT,
          profRestante,
          bestMoveKey: null,
          esTerminalExacto: subExacto,
          ganoNuestroEquipo: resPase.ganoNuestroEquipo,
          empate: resPase.empate,
          difPuntos: resPase.difPuntos,
          cierra100Nosotros: resPase.cierra100Nosotros,
          cierra100Rivales: resPase.cierra100Rivales
        }, maxEntradasTT);
      }
      return resPase;
    }

    const prevHeur = huboHojaHeuristica;
    huboHojaHeuristica = false;
    let mejorRes = null;
    let mejorClave = null;
    let a = alpha;
    let b = beta;
    let huboPoda = false;

    for (let i = 0; i < jugadas.length; i++) {
      const jug = jugadas[i];
      const f = jug.tile;
      const esFichaDoble = f.left === f.right;
      const bit = 1 << jug.tileId;

      // Aplicar jugada in-place
      manoActual.splice(jug.indice, 1);
      mascaras[idxTurno] ^= bit;
      pintasEnMesa[f.left] += 1;
      if (!esFichaDoble) {
        pintasEnMesa[f.right] += 1;
      }

      let resHijo;
      if (manoActual.length === 0) {
        resHijo = {
          ...puntuarEstadoTerminal(
            manos,
            ordenTurnos,
            equipoPorJugador,
            miEquipo,
            marcadorNosotros,
            marcadorRivales,
            metaPuntos,
            jugadorId,
            profActual + 1
          ),
          esTerminalExacto: true
        };
      } else if (jug.newLeft === jug.newRight && pintasEnMesa[jug.newLeft] >= 7) {
        resHijo = {
          ...puntuarEstadoTerminal(
            manos,
            ordenTurnos,
            equipoPorJugador,
            miEquipo,
            marcadorNosotros,
            marcadorRivales,
            metaPuntos,
            null,
            profActual + 1
          ),
          esTerminalExacto: true
        };
      } else {
        const sigIzqDoble = jug.extreme === 'LEFT' ? esFichaDoble : ultimoIzqEsDoble;
        const sigDerDoble = jug.extreme === 'RIGHT' ? esFichaDoble : ultimoDerEsDoble;
        resHijo = buscar(
          siguienteIdx,
          jug.newLeft,
          jug.newRight,
          sigIzqDoble,
          sigDerDoble,
          0,
          profActual + 1,
          profRestante - 1,
          a,
          b
        );
      }

      // Deshacer jugada in-place
      pintasEnMesa[f.left] -= 1;
      if (!esFichaDoble) {
        pintasEnMesa[f.right] -= 1;
      }
      mascaras[idxTurno] ^= bit;
      manoActual.splice(jug.indice, 0, f);

      if (iteracionAbortada || !resHijo) {
        huboHojaHeuristica = true;
        return null;
      }

      if (esMax) {
        if (!mejorRes || resHijo.valor > mejorRes.valor) {
          mejorRes = resHijo;
          mejorClave = jug.moveKey;
        }
        if (resHijo.valor > a) {
          a = resHijo.valor;
        }
      } else {
        if (!mejorRes || resHijo.valor < mejorRes.valor) {
          mejorRes = resHijo;
          mejorClave = jug.moveKey;
        }
        if (resHijo.valor < b) {
          b = resHijo.valor;
        }
      }

      if (b <= a) {
        huboPoda = true;
        break;
      }
    }

    const subExacto = !iteracionAbortada && !huboHojaHeuristica && !huboPoda;
    huboHojaHeuristica = prevHeur || huboHojaHeuristica;

    let flag = TT_EXACT;
    if (mejorRes.valor <= alphaOrig) {
      flag = TT_UPPER;
    } else if (mejorRes.valor >= betaOrig) {
      flag = TT_LOWER;
    }

    guardarEnTT(tt, claveTT, {
      valor: mejorRes.valor,
      flag,
      profRestante,
      bestMoveKey: mejorClave,
      esTerminalExacto: subExacto || Boolean(flag === TT_EXACT && !huboHojaHeuristica),
      ganoNuestroEquipo: mejorRes.ganoNuestroEquipo,
      empate: mejorRes.empate,
      difPuntos: mejorRes.difPuntos,
      cierra100Nosotros: mejorRes.cierra100Nosotros,
      cierra100Rivales: mejorRes.cierra100Rivales
    }, maxEntradasTT);

    return {
      ...mejorRes,
      mejorJugadaClave: mejorClave
    };
  }

  let mejorCompleto = null;
  let profundidadAlcanzada = 0;
  let esExacto = false;

  for (let profObjetivo = profundidadMinimaGarantizada; profObjetivo <= maxProfundidad; profObjetivo++) {
    permitirCorteTiempo = forzarCorteTiempo || profObjetivo > profundidadMinimaGarantizada;
    iteracionAbortada = false;
    huboHojaHeuristica = false;

    const resIter = buscar(
      estadoInicial.idxTurnoInicial,
      estadoInicial.leftValue,
      estadoInicial.rightValue,
      Boolean(estadoInicial.ultimoIzqEsDoble),
      Boolean(estadoInicial.ultimoDerEsDoble),
      Number(estadoInicial.pasesConsecutivos) || 0,
      0,
      profObjetivo,
      -Infinity,
      Infinity
    );

    if (iteracionAbortada || !resIter) {
      break;
    }

    mejorCompleto = resIter;
    profundidadAlcanzada = profObjetivo;

    if (!huboHojaHeuristica) {
      esExacto = true;
      break;
    }

    if (profObjetivo >= profundidadMinimaGarantizada && Date.now() >= deadlineMs) {
      cortePorLimite = true;
      break;
    }
  }

  if (!mejorCompleto) {
    mejorCompleto = puntuarHojaHeuristica(manos, ordenTurnos, equipoPorJugador, miEquipo, {
      leftValue: estadoInicial.leftValue,
      rightValue: estadoInicial.rightValue,
      ultimoIzqEsDoble: Boolean(estadoInicial.ultimoIzqEsDoble),
      ultimoDerEsDoble: Boolean(estadoInicial.ultimoDerEsDoble),
      pasesConsecutivos: Number(estadoInicial.pasesConsecutivos) || 0,
      marcadorNosotros,
      marcadorRivales,
      metaPuntos
    });
    cortePorLimite = true;
  }

  return {
    ...mejorCompleto,
    nodosEvaluados,
    cortePorLimite,
    profundidadAlcanzada,
    esExacto,
    mejorJugadaRaiz: mejorCompleto.mejorJugadaClave || null,
    ttEntradas: tt.size
  };
}

/**
 * Versión async de Iterative Deepening Alpha-Beta + TT con cesiones cooperativas
 * al Event Loop (`setImmediate`) cada `loteNodosSetImmediate` nodos y entre profundidades.
 */
async function resolverMundoAlphaBetaAsync(estadoInicial, opciones = {}) {
  const maxNodos = Math.max(50, Number(opciones.maxNodosPorMundo) || SOLVER_DEFECTO.maxNodosPorMundo);
  const maxProfundidad = Math.max(
    1,
    Number(opciones.maxProfundidad) || SOLVER_DEFECTO.maxProfundidad
  );
  const forzarCorteTiempo = opciones.permitirCorteTiempo === true;
  const profundidadMinimaGarantizada = Math.max(
    1,
    Math.min(
      maxProfundidad,
      Number(opciones.profundidadMinimaGarantizada) || SOLVER_DEFECTO.profundidadMinimaGarantizada
    )
  );
  const maxEntradasTT = Math.max(
    1000,
    Number(opciones.maxEntradasTransposicion) || SOLVER_DEFECTO.maxEntradasTransposicion
  );
  const loteNodos = Math.max(
    200,
    Number(opciones.loteNodosSetImmediate) || SOLVER_DEFECTO.loteNodosSetImmediate
  );
  const deadlineMs = typeof opciones.deadlineMs === 'number' ? opciones.deadlineMs : Infinity;
  const tt = opciones.tt instanceof Map ? opciones.tt : new Map();

  const ctx = prepararContextoBusqueda(estadoInicial);
  const {
    ordenTurnos,
    equipoPorJugador,
    miEquipo,
    marcadorNosotros,
    marcadorRivales,
    metaPuntos,
    manos,
    mascaras,
    pintasEnMesa
  } = ctx;

  let nodosEvaluados = 0;
  let nodosDesdeUltimaCesion = 0;
  let cortePorLimite = false;
  let iteracionAbortada = false;
  let huboHojaHeuristica = false;
  let permitirCorteTiempo = false;

  async function buscarAsync(
    idxTurno,
    leftValue,
    rightValue,
    ultimoIzqEsDoble,
    ultimoDerEsDoble,
    pasesConsecutivos,
    profActual,
    profRestante,
    alpha,
    beta
  ) {
    if (
      nodosEvaluados >= maxNodos ||
      (permitirCorteTiempo && nodosEvaluados % 32 === 0 && Date.now() >= deadlineMs)
    ) {
      iteracionAbortada = true;
      cortePorLimite = true;
      huboHojaHeuristica = true;
      return null;
    }

    if (profRestante <= 0) {
      huboHojaHeuristica = true;
      return puntuarHojaHeuristica(manos, ordenTurnos, equipoPorJugador, miEquipo, {
        leftValue,
        rightValue,
        ultimoIzqEsDoble,
        ultimoDerEsDoble,
        pasesConsecutivos,
        marcadorNosotros,
        marcadorRivales,
        metaPuntos
      });
    }

    nodosEvaluados += 1;
    nodosDesdeUltimaCesion += 1;
    if (nodosDesdeUltimaCesion >= loteNodos) {
      nodosDesdeUltimaCesion = 0;
      await cederEventLoop();
      if (permitirCorteTiempo && Date.now() >= deadlineMs) {
        iteracionAbortada = true;
        cortePorLimite = true;
        huboHojaHeuristica = true;
        return null;
      }
    }

    const claveTT = construirClaveTT(
      mascaras[0],
      mascaras[1],
      mascaras[2],
      mascaras[3],
      idxTurno,
      leftValue,
      rightValue,
      ultimoIzqEsDoble,
      ultimoDerEsDoble,
      pasesConsecutivos
    );
    const alphaOrig = alpha;
    const betaOrig = beta;
    let bestMoveKeyTT = null;

    const entradaTT = tt.get(claveTT);
    if (entradaTT) {
      bestMoveKeyTT = entradaTT.bestMoveKey || null;
      const sirveProfundidad = entradaTT.esTerminalExacto || entradaTT.profRestante >= profRestante;
      if (sirveProfundidad) {
        if (entradaTT.flag === TT_EXACT) {
          if (!entradaTT.esTerminalExacto) {
            huboHojaHeuristica = true;
          }
          return {
            valor: entradaTT.valor,
            ganoNuestroEquipo: entradaTT.ganoNuestroEquipo,
            empate: entradaTT.empate,
            difPuntos: entradaTT.difPuntos,
            cierra100Nosotros: entradaTT.cierra100Nosotros,
            cierra100Rivales: entradaTT.cierra100Rivales,
            esTerminalExacto: entradaTT.esTerminalExacto,
            mejorJugadaClave: entradaTT.bestMoveKey || null
          };
        }
        if (entradaTT.flag === TT_LOWER && entradaTT.valor > alpha) {
          alpha = entradaTT.valor;
        } else if (entradaTT.flag === TT_UPPER && entradaTT.valor < beta) {
          beta = entradaTT.valor;
        }
        if (alpha >= beta) {
          if (!entradaTT.esTerminalExacto) {
            huboHojaHeuristica = true;
          }
          return {
            valor: entradaTT.valor,
            ganoNuestroEquipo: entradaTT.ganoNuestroEquipo,
            empate: entradaTT.empate,
            difPuntos: entradaTT.difPuntos,
            cierra100Nosotros: entradaTT.cierra100Nosotros,
            cierra100Rivales: entradaTT.cierra100Rivales,
            esTerminalExacto: entradaTT.esTerminalExacto,
            mejorJugadaClave: entradaTT.bestMoveKey || null
          };
        }
      }
    }

    const jugadorId = ordenTurnos[idxTurno];
    const esMax = equipoPorJugador[jugadorId] === miEquipo;
    const manoActual = manos[jugadorId];
    const jugadas = listarJugadasSolver(
      manoActual,
      leftValue,
      rightValue,
      ultimoIzqEsDoble,
      ultimoDerEsDoble,
      pintasEnMesa,
      bestMoveKeyTT
    );

    const siguienteIdx = (idxTurno + 1) % ordenTurnos.length;

    if (jugadas.length === 0) {
      const nuevosPases = pasesConsecutivos + 1;
      if (nuevosPases >= 4) {
        const resTerm = {
          ...puntuarEstadoTerminal(
            manos,
            ordenTurnos,
            equipoPorJugador,
            miEquipo,
            marcadorNosotros,
            marcadorRivales,
            metaPuntos,
            null,
            profActual
          ),
          esTerminalExacto: true,
          mejorJugadaClave: null
        };
        guardarEnTT(tt, claveTT, {
          valor: resTerm.valor,
          flag: TT_EXACT,
          profRestante,
          bestMoveKey: null,
          esTerminalExacto: true,
          ganoNuestroEquipo: resTerm.ganoNuestroEquipo,
          empate: resTerm.empate,
          difPuntos: resTerm.difPuntos,
          cierra100Nosotros: resTerm.cierra100Nosotros,
          cierra100Rivales: resTerm.cierra100Rivales
        }, maxEntradasTT);
        return resTerm;
      }

      const prevHeur = huboHojaHeuristica;
      huboHojaHeuristica = false;
      const resPase = await buscarAsync(
        siguienteIdx,
        leftValue,
        rightValue,
        ultimoIzqEsDoble,
        ultimoDerEsDoble,
        nuevosPases,
        profActual + 1,
        profRestante - 1,
        alpha,
        beta
      );
      const subExacto = !iteracionAbortada && !huboHojaHeuristica;
      huboHojaHeuristica = prevHeur || huboHojaHeuristica;
      if (iteracionAbortada || !resPase) return null;

      if (resPase.valor > alphaOrig && resPase.valor < betaOrig) {
        guardarEnTT(tt, claveTT, {
          valor: resPase.valor,
          flag: TT_EXACT,
          profRestante,
          bestMoveKey: null,
          esTerminalExacto: subExacto,
          ganoNuestroEquipo: resPase.ganoNuestroEquipo,
          empate: resPase.empate,
          difPuntos: resPase.difPuntos,
          cierra100Nosotros: resPase.cierra100Nosotros,
          cierra100Rivales: resPase.cierra100Rivales
        }, maxEntradasTT);
      }
      return resPase;
    }

    const prevHeur = huboHojaHeuristica;
    huboHojaHeuristica = false;
    let mejorRes = null;
    let mejorClave = null;
    let a = alpha;
    let b = beta;
    let huboPoda = false;

    for (let i = 0; i < jugadas.length; i++) {
      const jug = jugadas[i];
      const f = jug.tile;
      const esFichaDoble = f.left === f.right;
      const bit = 1 << jug.tileId;

      manoActual.splice(jug.indice, 1);
      mascaras[idxTurno] ^= bit;
      pintasEnMesa[f.left] += 1;
      if (!esFichaDoble) {
        pintasEnMesa[f.right] += 1;
      }

      let resHijo;
      if (manoActual.length === 0) {
        resHijo = {
          ...puntuarEstadoTerminal(
            manos,
            ordenTurnos,
            equipoPorJugador,
            miEquipo,
            marcadorNosotros,
            marcadorRivales,
            metaPuntos,
            jugadorId,
            profActual + 1
          ),
          esTerminalExacto: true
        };
      } else if (jug.newLeft === jug.newRight && pintasEnMesa[jug.newLeft] >= 7) {
        resHijo = {
          ...puntuarEstadoTerminal(
            manos,
            ordenTurnos,
            equipoPorJugador,
            miEquipo,
            marcadorNosotros,
            marcadorRivales,
            metaPuntos,
            null,
            profActual + 1
          ),
          esTerminalExacto: true
        };
      } else {
        const sigIzqDoble = jug.extreme === 'LEFT' ? esFichaDoble : ultimoIzqEsDoble;
        const sigDerDoble = jug.extreme === 'RIGHT' ? esFichaDoble : ultimoDerEsDoble;
        resHijo = await buscarAsync(
          siguienteIdx,
          jug.newLeft,
          jug.newRight,
          sigIzqDoble,
          sigDerDoble,
          0,
          profActual + 1,
          profRestante - 1,
          a,
          b
        );
      }

      pintasEnMesa[f.left] -= 1;
      if (!esFichaDoble) {
        pintasEnMesa[f.right] -= 1;
      }
      mascaras[idxTurno] ^= bit;
      manoActual.splice(jug.indice, 0, f);

      if (iteracionAbortada || !resHijo) {
        huboHojaHeuristica = true;
        return null;
      }

      if (esMax) {
        if (!mejorRes || resHijo.valor > mejorRes.valor) {
          mejorRes = resHijo;
          mejorClave = jug.moveKey;
        }
        if (resHijo.valor > a) {
          a = resHijo.valor;
        }
      } else {
        if (!mejorRes || resHijo.valor < mejorRes.valor) {
          mejorRes = resHijo;
          mejorClave = jug.moveKey;
        }
        if (resHijo.valor < b) {
          b = resHijo.valor;
        }
      }

      if (b <= a) {
        huboPoda = true;
        break;
      }
    }

    const subExacto = !iteracionAbortada && !huboHojaHeuristica && !huboPoda;
    huboHojaHeuristica = prevHeur || huboHojaHeuristica;

    let flag = TT_EXACT;
    if (mejorRes.valor <= alphaOrig) {
      flag = TT_UPPER;
    } else if (mejorRes.valor >= betaOrig) {
      flag = TT_LOWER;
    }

    guardarEnTT(tt, claveTT, {
      valor: mejorRes.valor,
      flag,
      profRestante,
      bestMoveKey: mejorClave,
      esTerminalExacto: subExacto || Boolean(flag === TT_EXACT && !huboHojaHeuristica),
      ganoNuestroEquipo: mejorRes.ganoNuestroEquipo,
      empate: mejorRes.empate,
      difPuntos: mejorRes.difPuntos,
      cierra100Nosotros: mejorRes.cierra100Nosotros,
      cierra100Rivales: mejorRes.cierra100Rivales
    }, maxEntradasTT);

    return {
      ...mejorRes,
      mejorJugadaClave: mejorClave
    };
  }

  let mejorCompleto = null;
  let profundidadAlcanzada = 0;
  let esExacto = false;

  for (let profObjetivo = profundidadMinimaGarantizada; profObjetivo <= maxProfundidad; profObjetivo++) {
    permitirCorteTiempo = forzarCorteTiempo || profObjetivo > profundidadMinimaGarantizada;
    iteracionAbortada = false;
    huboHojaHeuristica = false;

    const resIter = await buscarAsync(
      estadoInicial.idxTurnoInicial,
      estadoInicial.leftValue,
      estadoInicial.rightValue,
      Boolean(estadoInicial.ultimoIzqEsDoble),
      Boolean(estadoInicial.ultimoDerEsDoble),
      Number(estadoInicial.pasesConsecutivos) || 0,
      0,
      profObjetivo,
      -Infinity,
      Infinity
    );

    if (iteracionAbortada || !resIter) {
      break;
    }

    mejorCompleto = resIter;
    profundidadAlcanzada = profObjetivo;

    if (!huboHojaHeuristica) {
      esExacto = true;
      break;
    }

    if (profObjetivo >= profundidadMinimaGarantizada && Date.now() >= deadlineMs) {
      cortePorLimite = true;
      break;
    }

    await cederEventLoop();
  }

  if (!mejorCompleto) {
    mejorCompleto = puntuarHojaHeuristica(manos, ordenTurnos, equipoPorJugador, miEquipo, {
      leftValue: estadoInicial.leftValue,
      rightValue: estadoInicial.rightValue,
      ultimoIzqEsDoble: Boolean(estadoInicial.ultimoIzqEsDoble),
      ultimoDerEsDoble: Boolean(estadoInicial.ultimoDerEsDoble),
      pasesConsecutivos: Number(estadoInicial.pasesConsecutivos) || 0,
      marcadorNosotros,
      marcadorRivales,
      metaPuntos
    });
    cortePorLimite = true;
  }

  return {
    ...mejorCompleto,
    nodosEvaluados,
    cortePorLimite,
    profundidadAlcanzada,
    esExacto,
    mejorJugadaRaiz: mejorCompleto.mejorJugadaClave || null,
    ttEntradas: tt.size
  };
}

/**
 * Evalúa una lista de candidatas raíz sobre un ÚNICO mundo determinista usando
 * Iterative Deepening Alpha-Beta + TT compartida + cesiones `setImmediate`.
 * Reutilizable tanto en el caso 1-mundo Sudoku de N6 como en el motor omnisciente N7.
 */
async function resolverRaizAlphaBetaAsync(estadoInicial, candidatasRaiz, opciones = {}) {
  const inicio = Date.now();
  const maxNodosPorCandidata = Math.max(
    100,
    Number(opciones.maxNodosPorMundo) || SOLVER_DEFECTO.maxNodosPorMundoPimc
  );
  const maxNodosTotal = Math.max(
    maxNodosPorCandidata,
    Number(opciones.maxNodosTotal) || maxNodosPorCandidata * Math.max(1, candidatasRaiz.length)
  );
  const maxProfundidad = Math.max(
    2,
    Number(opciones.maxProfundidad) || SOLVER_DEFECTO.maxProfundidad
  );
  const profundidadMinimaGarantizada = Math.max(
    1,
    Math.min(
      maxProfundidad,
      Number(opciones.profundidadMinimaGarantizada) || SOLVER_DEFECTO.profundidadMinimaGarantizada
    )
  );
  const timeoutMs = Math.max(30, Number(opciones.timeoutMs) || SOLVER_DEFECTO.timeoutPimcMs);
  const deadlineMs = typeof opciones.deadlineMs === 'number'
    ? opciones.deadlineMs
    : inicio + timeoutMs;
  const maxEntradasTT = Math.max(
    1000,
    Number(opciones.maxEntradasTransposicion) || SOLVER_DEFECTO.maxEntradasTransposicion
  );
  const loteNodos = Math.max(
    200,
    Number(opciones.loteNodosSetImmediate) || SOLVER_DEFECTO.loteNodosSetImmediate
  );

  const tt = opciones.tt instanceof Map ? opciones.tt : new Map();
  const ordenTurnos = estadoInicial.ordenTurnos;
  const idxYo = estadoInicial.idxTurnoInicial;
  const botId = ordenTurnos[idxYo];
  const siguienteIdx = (idxYo + 1) % ordenTurnos.length;
  const manoBase = (estadoInicial.manos[botId] || []).map((f) => ({ left: f.left, right: f.right }));
  const pintasBase = estadoInicial.pintasEnMesa.slice();

  const estadosCandidata = candidatasRaiz.map((cand) => {
    const manoTras = quitarFichaDeLista(manoBase, cand.tile);
    const pintasTras = pintasBase.slice();
    pintasTras[cand.tile.left] += 1;
    if (cand.tile.right !== cand.tile.left) {
      pintasTras[cand.tile.right] += 1;
    }
    const candEsDoble = esDoble(cand.tile);
    const ultimoIzqEsDoble = cand.extreme === 'LEFT' || cand.extreme === 'CENTER'
      ? candEsDoble
      : Boolean(estadoInicial.ultimoIzqEsDoble);
    const ultimoDerEsDoble = cand.extreme === 'RIGHT' || cand.extreme === 'CENTER'
      ? candEsDoble
      : Boolean(estadoInicial.ultimoDerEsDoble);

    return {
      candidata: cand,
      manoTras,
      pintasTras,
      newLeft: cand.extremosResultantes.leftValue,
      newRight: cand.extremosResultantes.rightValue,
      ultimoIzqEsDoble,
      ultimoDerEsDoble,
      esTerminalInmediato:
        manoTras.length === 0 ||
        (cand.extremosResultantes.leftValue === cand.extremosResultantes.rightValue &&
          pintasTras[cand.extremosResultantes.leftValue] >= 7)
    };
  });

  let nodosTotales = 0;
  let timeoutAlcanzado = false;
  let profundidadAlcanzada = 0;
  let esExactoGlobal = false;
  let ultimosResultados = null;

  for (let profObjetivo = profundidadMinimaGarantizada; profObjetivo <= maxProfundidad; profObjetivo++) {
    const permitirCorte = profObjetivo > profundidadMinimaGarantizada;
    if (permitirCorte && (Date.now() >= deadlineMs || nodosTotales >= maxNodosTotal)) {
      timeoutAlcanzado = true;
      break;
    }
    const resultadosIter = [];
    let abortada = false;
    let todosExactos = true;

    for (let i = 0; i < estadosCandidata.length; i++) {
      if (permitirCorte && (Date.now() >= deadlineMs || nodosTotales >= maxNodosTotal)) {
        abortada = true;
        timeoutAlcanzado = true;
        break;
      }

      const st = estadosCandidata[i];
      const manosMundo = {
        ...estadoInicial.manos,
        [botId]: st.manoTras
      };

      let res;
      if (st.manoTras.length === 0) {
        res = {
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
          nodosEvaluados: 1,
          cortePorLimite: false,
          profundidadAlcanzada: 1,
          esExacto: true
        };
      } else if (st.newLeft === st.newRight && st.pintasTras[st.newLeft] >= 7) {
        res = {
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
          nodosEvaluados: 1,
          cortePorLimite: false,
          profundidadAlcanzada: 1,
          esExacto: true
        };
      } else {
        const nodosRestantes = Math.max(200, maxNodosTotal - nodosTotales);
        res = await resolverMundoAlphaBetaAsync(
          {
            ordenTurnos,
            equipoPorJugador: estadoInicial.equipoPorJugador,
            miEquipo: estadoInicial.miEquipo,
            marcadorNosotros: estadoInicial.marcadorNosotros,
            marcadorRivales: estadoInicial.marcadorRivales,
            metaPuntos: estadoInicial.metaPuntos,
            manos: manosMundo,
            pintasEnMesa: st.pintasTras,
            idxTurnoInicial: siguienteIdx,
            leftValue: st.newLeft,
            rightValue: st.newRight,
            ultimoIzqEsDoble: st.ultimoIzqEsDoble,
            ultimoDerEsDoble: st.ultimoDerEsDoble,
            pasesConsecutivos: 0
          },
          {
            maxNodosPorMundo: Math.min(maxNodosPorCandidata, nodosRestantes),
            maxProfundidad: Math.max(1, profObjetivo - 1),
            profundidadMinimaGarantizada: Math.max(1, profObjetivo - 1),
            deadlineMs: permitirCorte ? deadlineMs : Infinity,
            permitirCorteTiempo: permitirCorte,
            maxEntradasTransposicion: maxEntradasTT,
            loteNodosSetImmediate: loteNodos,
            tt
          }
        );
      }

      nodosTotales += res.nodosEvaluados || 0;
      if (res.cortePorLimite && permitirCorte) {
        abortada = true;
        timeoutAlcanzado = true;
        break;
      }
      if (!res.esExacto) {
        todosExactos = false;
      }
      resultadosIter.push({
        candidata: st.candidata,
        ...res
      });
    }

    if (abortada) {
      break;
    }

    ultimosResultados = resultadosIter;
    profundidadAlcanzada = profObjetivo;
    if (resultadosIter.length > 1) {
      const ordenPorValor = new Map();
      for (let rIdx = 0; rIdx < resultadosIter.length; rIdx++) {
        const resCand = resultadosIter[rIdx];
        ordenPorValor.set(resCand.candidata, resCand.valor);
      }
      estadosCandidata.sort((a, b) => (ordenPorValor.get(b.candidata) ?? -Infinity) - (ordenPorValor.get(a.candidata) ?? -Infinity));
    }
    if (todosExactos) {
      esExactoGlobal = true;
      break;
    }

    if (permitirCorte && Date.now() >= deadlineMs) {
      timeoutAlcanzado = true;
      break;
    }

    await cederEventLoop();
  }

  if (!ultimosResultados) {
    // Fallback estático garantizado si no hubo ninguna iteración completa
    ultimosResultados = estadosCandidata.map((st) => {
      const manosMundo = { ...estadoInicial.manos, [botId]: st.manoTras };
      const h = puntuarHojaHeuristica(
        manosMundo,
        ordenTurnos,
        estadoInicial.equipoPorJugador,
        estadoInicial.miEquipo,
        {
          leftValue: st.newLeft,
          rightValue: st.newRight,
          ultimoIzqEsDoble: st.ultimoIzqEsDoble,
          ultimoDerEsDoble: st.ultimoDerEsDoble,
          pasesConsecutivos: 0,
          marcadorNosotros: estadoInicial.marcadorNosotros,
          marcadorRivales: estadoInicial.marcadorRivales,
          metaPuntos: estadoInicial.metaPuntos
        }
      );
      return {
        candidata: st.candidata,
        ...h,
        nodosEvaluados: 1,
        cortePorLimite: true,
        profundidadAlcanzada: 1,
        esExacto: false
      };
    });
  }

  ultimosResultados.sort((a, b) => {
    if (b.valor !== a.valor) return b.valor - a.valor;
    if (b.difPuntos !== a.difPuntos) return b.difPuntos - a.difPuntos;
    return sumarPips(b.candidata.tile) - sumarPips(a.candidata.tile);
  });

  return {
    ok: ultimosResultados.length > 0,
    resultados: ultimosResultados,
    profundidadAlcanzada,
    esExacto: esExactoGlobal,
    nodosEvaluados: nodosTotales,
    ttEntradas: tt.size,
    timeoutAlcanzado,
    tiempoMs: Date.now() - inicio
  };
}

/**
 * Evalúa las jugadas candidatas mediante el Solver Exacto Double-Dummy Alpha-Beta cooperativo
 * cuando `fichasOcultas.length <= maxFichasOcultas` (por defecto 7).
 *
 * Retorna `ranking` 100% compatible con Monte Carlo más métricas exactas del solver.
 */
function evaluarSolverFinales(contexto, candidatas, opciones = {}) {
  const inicio = Date.now();
  const maxFichasOcultas =
    typeof opciones.maxFichasOcultas === 'number'
      ? opciones.maxFichasOcultas
      : SOLVER_DEFECTO.maxFichasOcultas;
  const maxMundos = Math.max(1, Number(opciones.maxMundos) || SOLVER_DEFECTO.maxMundos);
  const maxNodosEnumeracion = Math.max(
    100,
    Number(opciones.maxNodosEnumeracion) || SOLVER_DEFECTO.maxNodosEnumeracion
  );
  const maxNodosPorMundo = Math.max(
    100,
    Number(opciones.maxNodosPorMundo) || SOLVER_DEFECTO.maxNodosPorMundo
  );
  const maxProfundidad = Math.max(
    6,
    Number(opciones.maxProfundidad) || SOLVER_DEFECTO.maxProfundidad
  );
  const timeoutMs = Math.max(20, Number(opciones.timeoutMs) || SOLVER_DEFECTO.timeoutMs);
  const deadlineMs = inicio + timeoutMs;

  if (
    !contexto ||
    contexto.esTableroVacio ||
    !Array.isArray(candidatas) ||
    candidatas.length === 0
  ) {
    return {
      ok: false,
      aplica: false,
      esExacto: false,
      fuente: 'solver_exacto',
      ranking: [],
      mundosEvaluados: 0,
      totalFichasOcultas: contexto && contexto.fichasOcultas ? contexto.fichasOcultas.length : 0,
      probCierre100Pct: 0,
      nodosEvaluados: 0,
      playoutsTotales: 0,
      tiempoMs: Date.now() - inicio,
      timeoutAlcanzado: false,
      motivoFallo: 'sin_candidatas_o_tablero_vacio'
    };
  }

  const totalFichasOcultas = Array.isArray(contexto.fichasOcultas)
    ? contexto.fichasOcultas.length
    : 0;

  if (totalFichasOcultas > maxFichasOcultas) {
    return {
      ok: false,
      aplica: false,
      esExacto: false,
      fuente: 'solver_exacto',
      ranking: [],
      mundosEvaluados: 0,
      totalFichasOcultas,
      probCierre100Pct: 0,
      nodosEvaluados: 0,
      playoutsTotales: 0,
      tiempoMs: Date.now() - inicio,
      timeoutAlcanzado: false,
      motivoFallo: 'excede_max_fichas_ocultas'
    };
  }

  const memoria = contexto.memoria;
  const ordenTurnos = memoria.ordenTurnos;
  const { rivalSiguiente, companero, rivalAnterior } = contexto.roles;
  const creencias = contexto.creencias || null;

  const construirFallasCapaA = (jugador) => {
    if (
      creencias &&
      creencias.consistente &&
      creencias.fallasExtendidas100 &&
      Array.isArray(creencias.fallasExtendidas100[jugador.id])
    ) {
      return [...creencias.fallasExtendidas100[jugador.id]];
    }
    return [...(jugador.fallasConfirmadas || []), ...(contexto.pintasMuertas || [])];
  };

  const otrosJugadores = [
    {
      id: rivalSiguiente.id,
      fichasEnMano: rivalSiguiente.fichasEnMano,
      fallasConfirmadas: construirFallasCapaA(rivalSiguiente)
    },
    {
      id: companero.id,
      fichasEnMano: companero.fichasEnMano,
      fallasConfirmadas: construirFallasCapaA(companero)
    },
    {
      id: rivalAnterior.id,
      fichasEnMano: rivalAnterior.fichasEnMano,
      fallasConfirmadas: construirFallasCapaA(rivalAnterior)
    }
  ];

  const pesosPorJugador =
    opciones.pesosPorJugador || (creencias && creencias.pesosPorJugador) || null;
  const dominiosPorClave =
    opciones.dominiosPorClave || (creencias && creencias.consistente ? creencias.dominiosPorClave : null) || null;

  const enumRes = enumerarMundosExactos(contexto.fichasOcultas, otrosJugadores, {
    maxMundos,
    maxNodosEnumeracion,
    pesosPorJugador,
    dominiosPorClave,
    rng: opciones.rng
  });

  if (!enumRes.ok || enumRes.mundos.length === 0) {
    return {
      ok: false,
      aplica: true,
      esExacto: false,
      fuente: 'solver_exacto',
      ranking: [],
      mundosEvaluados: 0,
      totalFichasOcultas,
      probCierre100Pct: 0,
      nodosEvaluados: enumRes.nodosEnumeracion || 0,
      playoutsTotales: 0,
      tiempoMs: Date.now() - inicio,
      timeoutAlcanzado: false,
      motivoFallo: 'sin_mundos_validos'
    };
  }

  const equipoPorJugador = {};
  for (let i = 0; i < ordenTurnos.length; i++) {
    const id = ordenTurnos[i];
    equipoPorJugador[id] = memoria.jugadores[id].equipo;
  }

  const miEquipo = contexto.roles.yo.equipo;
  const marcadorNosotros = contexto.marcador ? Number(contexto.marcador.nosotros) || 0 : 0;
  const marcadorRivales = contexto.marcador ? Number(contexto.marcador.rivales) || 0 : 0;
  const metaPuntos = contexto.marcador ? Number(contexto.marcador.meta) || 100 : 100;
  const siguienteIdx = (ordenTurnos.indexOf(contexto.botId) + 1) % ordenTurnos.length;

  const pintasBase = [
    memoria.pintasEnMesa[0] || 0,
    memoria.pintasEnMesa[1] || 0,
    memoria.pintasEnMesa[2] || 0,
    memoria.pintasEnMesa[3] || 0,
    memoria.pintasEnMesa[4] || 0,
    memoria.pintasEnMesa[5] || 0,
    memoria.pintasEnMesa[6] || 0
  ];

  const ultimoIzqBaseDoble = Boolean(
    memoria.tablero.ultimoEnExtremo &&
      memoria.tablero.ultimoEnExtremo.LEFT &&
      esDoble(memoria.tablero.ultimoEnExtremo.LEFT)
  );
  const ultimoDerBaseDoble = Boolean(
    memoria.tablero.ultimoEnExtremo &&
      memoria.tablero.ultimoEnExtremo.RIGHT &&
      esDoble(memoria.tablero.ultimoEnExtremo.RIGHT)
  );

  // Preparar estado tras cada jugada candidata una sola vez
  const acumuladores = candidatas.map((cand) => {
    const manoTras = quitarFichaDeLista(contexto.mano, cand.tile);
    const pintasTras = pintasBase.slice();
    pintasTras[cand.tile.left] += 1;
    if (cand.tile.right !== cand.tile.left) {
      pintasTras[cand.tile.right] += 1;
    }
    const candEsDoble = esDoble(cand.tile);
    const ultimoIzqEsDoble = cand.extreme === 'LEFT' ? candEsDoble : ultimoIzqBaseDoble;
    const ultimoDerEsDoble = cand.extreme === 'RIGHT' ? candEsDoble : ultimoDerBaseDoble;

    return {
      candidata: cand,
      manoTras,
      pintasTras,
      newLeft: cand.extremosResultantes.leftValue,
      newRight: cand.extremosResultantes.rightValue,
      ultimoIzqEsDoble,
      ultimoDerEsDoble,
      sumaPeso: 0,
      sumaVictorias: 0,
      sumaDifPuntos: 0,
      sumaCierre100: 0,
      sumaValor: 0,
      peorDifPuntos: Infinity,
      mejorDifPuntos: -Infinity,
      mundosEvaluados: 0
    };
  });

  let mundosEvaluados = 0;
  let nodosEvaluados = enumRes.nodosEnumeracion || 0;
  let timeoutAlcanzado = false;
  let huboCorteLimite = false;

  for (let wIdx = 0; wIdx < enumRes.mundos.length; wIdx++) {
    if (Date.now() >= deadlineMs) {
      timeoutAlcanzado = true;
      break;
    }

    const mundo = enumRes.mundos[wIdx];
    // En enumeración exacta ponderamos por pesoMundo (verosimilitud Capa B);
    // en muestreo ponderado cada muestra ya fue extraída proporcionalmente a Capa B.
    const pesoEval = enumRes.esExacto ? mundo.pesoMundo : 1;

    for (let cIdx = 0; cIdx < acumuladores.length; cIdx++) {
      const acc = acumuladores[cIdx];
      const manosMundo = {
        ...mundo.manos,
        [contexto.botId]: acc.manoTras
      };

      let res;
      if (acc.manoTras.length === 0) {
        res = {
          ...puntuarEstadoTerminal(
            manosMundo,
            ordenTurnos,
            equipoPorJugador,
            miEquipo,
            marcadorNosotros,
            marcadorRivales,
            metaPuntos,
            contexto.botId,
            0
          ),
          nodosEvaluados: 1,
          cortePorLimite: false
        };
      } else if (acc.newLeft === acc.newRight && acc.pintasTras[acc.newLeft] >= 7) {
        res = {
          ...puntuarEstadoTerminal(
            manosMundo,
            ordenTurnos,
            equipoPorJugador,
            miEquipo,
            marcadorNosotros,
            marcadorRivales,
            metaPuntos,
            null,
            0
          ),
          nodosEvaluados: 1,
          cortePorLimite: false
        };
      } else {
        res = resolverMundoAlphaBeta(
          {
            ordenTurnos,
            equipoPorJugador,
            miEquipo,
            marcadorNosotros,
            marcadorRivales,
            metaPuntos,
            manos: manosMundo,
            pintasEnMesa: acc.pintasTras,
            idxTurnoInicial: siguienteIdx,
            leftValue: acc.newLeft,
            rightValue: acc.newRight,
            ultimoIzqEsDoble: acc.ultimoIzqEsDoble,
            ultimoDerEsDoble: acc.ultimoDerEsDoble,
            pasesConsecutivos: 0
          },
          {
            maxNodosPorMundo,
            maxProfundidad,
            deadlineMs
          }
        );
      }

      nodosEvaluados += res.nodosEvaluados || 0;
      if (res.cortePorLimite) {
        huboCorteLimite = true;
      }

      acc.sumaPeso += pesoEval;
      acc.sumaVictorias += pesoEval * (res.ganoNuestroEquipo ? 1 : res.empate ? 0.5 : 0);
      acc.sumaDifPuntos += pesoEval * res.difPuntos;
      acc.sumaCierre100 += pesoEval * (res.cierra100Nosotros ? 1 : 0);
      acc.sumaValor += pesoEval * res.valor;
      if (res.difPuntos < acc.peorDifPuntos) acc.peorDifPuntos = res.difPuntos;
      if (res.difPuntos > acc.mejorDifPuntos) acc.mejorDifPuntos = res.difPuntos;
      acc.mundosEvaluados += 1;
    }

    mundosEvaluados += 1;
  }

  if (mundosEvaluados === 0) {
    return {
      ok: false,
      aplica: true,
      esExacto: false,
      fuente: 'solver_exacto',
      ranking: [],
      mundosEvaluados: 0,
      totalFichasOcultas,
      probCierre100Pct: 0,
      nodosEvaluados,
      playoutsTotales: 0,
      tiempoMs: Date.now() - inicio,
      timeoutAlcanzado,
      motivoFallo: 'timeout_sin_mundos'
    };
  }

  const ranking = acumuladores
    .map((acc) => {
      const denom = acc.sumaPeso > 0 ? acc.sumaPeso : 1;
      const winRatePct = Number(((acc.sumaVictorias / denom) * 100).toFixed(1));
      const difPuntosProm = Number((acc.sumaDifPuntos / denom).toFixed(1));
      const probCierre100Pct = Number(((acc.sumaCierre100 / denom) * 100).toFixed(1));
      const valorSolverProm = Number((acc.sumaValor / denom).toFixed(2));

      return {
        candidata: acc.candidata,
        tile: acc.candidata.tile,
        extreme: acc.candidata.extreme,
        nuevaPunta: acc.candidata.nuevaPunta,
        winRatePct,
        difPuntosProm,
        probCierre100Pct,
        valorSolverProm,
        peorDifPuntos: Number.isFinite(acc.peorDifPuntos) ? acc.peorDifPuntos : 0,
        mejorDifPuntos: Number.isFinite(acc.mejorDifPuntos) ? acc.mejorDifPuntos : 0,
        playouts: acc.mundosEvaluados,
        pinchaRivalSiguiente: Boolean(acc.candidata.pinchaRivalSiguiente),
        cierraMesa: Boolean(acc.candidata.evaluacionTranca && acc.candidata.evaluacionTranca.cierraMesa),
        tranca100Segura: Boolean(acc.candidata.evaluacionTranca && acc.candidata.evaluacionTranca.tranca100Segura)
      };
    })
    .sort((a, b) => {
      if (b.winRatePct !== a.winRatePct) return b.winRatePct - a.winRatePct;
      if (b.probCierre100Pct !== a.probCierre100Pct) return b.probCierre100Pct - a.probCierre100Pct;
      if (b.difPuntosProm !== a.difPuntosProm) return b.difPuntosProm - a.difPuntosProm;
      return sumarPips(b.tile) - sumarPips(a.tile);
    });

  return {
    ok: true,
    aplica: true,
    esExacto: Boolean(enumRes.esExacto && !timeoutAlcanzado && !huboCorteLimite),
    fuente: 'solver_exacto',
    ranking,
    mundosEvaluados,
    totalMundosEnumerados: enumRes.mundos.length,
    totalFichasOcultas,
    probCierre100Pct: ranking[0] ? ranking[0].probCierre100Pct : 0,
    nodosEvaluados,
    playoutsTotales: mundosEvaluados * candidatas.length,
    tiempoMs: Date.now() - inicio,
    timeoutAlcanzado,
    motivoFallo: null
  };
}

/**
 * PIMC-Solver async cooperativo para Nivel 6 (<= 14 fichas ocultas o 1 mundo Sudoku).
 * - Si Sudoku/Capa A reduce a 1 mundo válido -> 'solver_puro_sudoku'.
 * - Si <= maxFichasOcultasSolverPuro (7) y enumeración completa -> 'solver_exacto'.
 * - En 8..14 ocultas (o enumeración truncada) -> 'pimc_solver' sobre mundos ponderados Capa B.
 * Cede el Event Loop con `setImmediate` entre mundos y dentro de la búsqueda.
 */
async function evaluarPimcSolverAsync(contexto, candidatas, opciones = {}) {
  const inicio = Date.now();
  const maxFichasOcultasPimc =
    typeof opciones.maxFichasOcultas === 'number'
      ? opciones.maxFichasOcultas
      : SOLVER_DEFECTO.maxFichasOcultasPimc;
  const maxFichasOcultasSolverPuro =
    typeof opciones.maxFichasOcultasSolverPuro === 'number'
      ? opciones.maxFichasOcultasSolverPuro
      : SOLVER_DEFECTO.maxFichasOcultasSolverPuro;
  const maxMundosPimc = Math.max(1, Number(opciones.maxMundosPimc) || SOLVER_DEFECTO.maxMundosPimc);
  const timeoutMs = Math.max(50, Number(opciones.timeoutMs) || SOLVER_DEFECTO.timeoutPimcMs);
  const maxProfundidad = Math.max(
    1,
    Number(opciones.maxProfundidad) || SOLVER_DEFECTO.maxProfundidad
  );
  const forzarCorteTiempo = opciones.permitirCorteTiempo === true;
  const maxEntradasTT = Math.max(
    1000,
    Number(opciones.maxEntradasTransposicion) || SOLVER_DEFECTO.maxEntradasTransposicion
  );
  const loteNodos = Math.max(
    200,
    Number(opciones.loteNodosSetImmediate) || SOLVER_DEFECTO.loteNodosSetImmediate
  );
  const deadlineMs = inicio + timeoutMs;

  if (
    !contexto ||
    contexto.esTableroVacio ||
    !Array.isArray(candidatas) ||
    candidatas.length === 0
  ) {
    return {
      ok: false,
      aplica: false,
      esExacto: false,
      fuente: 'pimc_solver',
      modoSolver: 'pimc_solver',
      ranking: [],
      mundosEvaluados: 0,
      totalMundosEnumerados: 0,
      totalFichasOcultas: contexto && contexto.fichasOcultas ? contexto.fichasOcultas.length : 0,
      probCierre100Pct: 0,
      profundidadPromedio: 0,
      nodosEvaluados: 0,
      playoutsTotales: 0,
      tiempoMs: Date.now() - inicio,
      timeoutAlcanzado: false,
      motivoFallo: 'sin_candidatas_o_tablero_vacio'
    };
  }

  const totalFichasOcultas = Array.isArray(contexto.fichasOcultas)
    ? contexto.fichasOcultas.length
    : 0;
  const creencias = contexto.creencias || null;
  const sudokuUnMundo = Boolean(creencias && creencias.mundosValidosCapaA === 1);

  if (totalFichasOcultas > maxFichasOcultasPimc && !sudokuUnMundo) {
    return {
      ok: false,
      aplica: false,
      esExacto: false,
      fuente: 'pimc_solver',
      modoSolver: 'pimc_solver',
      ranking: [],
      mundosEvaluados: 0,
      totalMundosEnumerados: 0,
      totalFichasOcultas,
      probCierre100Pct: 0,
      profundidadPromedio: 0,
      nodosEvaluados: 0,
      playoutsTotales: 0,
      tiempoMs: Date.now() - inicio,
      timeoutAlcanzado: false,
      motivoFallo: 'excede_max_fichas_ocultas_pimc'
    };
  }

  const memoria = contexto.memoria;
  const ordenTurnos = memoria.ordenTurnos;
  const { rivalSiguiente, companero, rivalAnterior } = contexto.roles;

  const construirFallasCapaA = (jugador) => {
    if (
      creencias &&
      creencias.consistente &&
      creencias.fallasExtendidas100 &&
      Array.isArray(creencias.fallasExtendidas100[jugador.id])
    ) {
      return [...creencias.fallasExtendidas100[jugador.id]];
    }
    return [...(jugador.fallasConfirmadas || []), ...(contexto.pintasMuertas || [])];
  };

  const otrosJugadores = [
    {
      id: rivalSiguiente.id,
      fichasEnMano: rivalSiguiente.fichasEnMano,
      fallasConfirmadas: construirFallasCapaA(rivalSiguiente)
    },
    {
      id: companero.id,
      fichasEnMano: companero.fichasEnMano,
      fallasConfirmadas: construirFallasCapaA(companero)
    },
    {
      id: rivalAnterior.id,
      fichasEnMano: rivalAnterior.fichasEnMano,
      fallasConfirmadas: construirFallasCapaA(rivalAnterior)
    }
  ];

  const pesosPorJugador =
    opciones.pesosPorJugador || (creencias && creencias.pesosPorJugador) || null;
  const dominiosPorClave =
    opciones.dominiosPorClave ||
    (creencias && creencias.consistente ? creencias.dominiosPorClave : null) ||
    null;

  const esRangoExacto = totalFichasOcultas <= maxFichasOcultasSolverPuro || sudokuUnMundo;
  const maxMundosEnum = esRangoExacto
    ? Math.max(1, Number(opciones.maxMundos) || 80)
    : maxMundosPimc;
  const maxNodosEnum = esRangoExacto
    ? Math.max(500, Number(opciones.maxNodosEnumeracion) || 2500)
    : Math.max(300, Number(opciones.maxNodosEnumeracionPimc) || 1200);

  const enumRes = enumerarMundosExactos(contexto.fichasOcultas, otrosJugadores, {
    maxMundos: maxMundosEnum,
    maxNodosEnumeracion: maxNodosEnum,
    pesosPorJugador,
    dominiosPorClave,
    rng: opciones.rng
  });

  if (!enumRes.ok || enumRes.mundos.length === 0) {
    return {
      ok: false,
      aplica: true,
      esExacto: false,
      fuente: 'pimc_solver',
      modoSolver: 'pimc_solver',
      ranking: [],
      mundosEvaluados: 0,
      totalMundosEnumerados: 0,
      totalFichasOcultas,
      probCierre100Pct: 0,
      profundidadPromedio: 0,
      nodosEvaluados: enumRes.nodosEnumeracion || 0,
      playoutsTotales: 0,
      tiempoMs: Date.now() - inicio,
      timeoutAlcanzado: false,
      motivoFallo: 'sin_mundos_validos'
    };
  }

  let modoSolver = 'pimc_solver';
  if (!enumRes.truncado && enumRes.mundos.length === 1) {
    modoSolver = 'solver_puro_sudoku';
  } else if (!enumRes.truncado && totalFichasOcultas <= maxFichasOcultasSolverPuro) {
    modoSolver = 'solver_exacto';
  }

  const equipoPorJugador = {};
  for (let i = 0; i < ordenTurnos.length; i++) {
    const id = ordenTurnos[i];
    equipoPorJugador[id] = memoria.jugadores[id].equipo;
  }

  const miEquipo = contexto.roles.yo.equipo;
  const marcadorNosotros = contexto.marcador ? Number(contexto.marcador.nosotros) || 0 : 0;
  const marcadorRivales = contexto.marcador ? Number(contexto.marcador.rivales) || 0 : 0;
  const metaPuntos = contexto.marcador ? Number(contexto.marcador.meta) || 100 : 100;
  const idxYo = ordenTurnos.indexOf(contexto.botId);
  const siguienteIdx = (idxYo + 1) % ordenTurnos.length;

  const pintasBase = [
    memoria.pintasEnMesa[0] || 0,
    memoria.pintasEnMesa[1] || 0,
    memoria.pintasEnMesa[2] || 0,
    memoria.pintasEnMesa[3] || 0,
    memoria.pintasEnMesa[4] || 0,
    memoria.pintasEnMesa[5] || 0,
    memoria.pintasEnMesa[6] || 0
  ];

  const ultimoIzqBaseDoble = Boolean(
    memoria.tablero.ultimoEnExtremo &&
      memoria.tablero.ultimoEnExtremo.LEFT &&
      esDoble(memoria.tablero.ultimoEnExtremo.LEFT)
  );
  const ultimoDerBaseDoble = Boolean(
    memoria.tablero.ultimoEnExtremo &&
      memoria.tablero.ultimoEnExtremo.RIGHT &&
      esDoble(memoria.tablero.ultimoEnExtremo.RIGHT)
  );

  // Caso 1: Sudoku / Capa A dejó exactamente 1 mundo posible -> todo el presupuesto a ese mundo
  if (modoSolver === 'solver_puro_sudoku') {
    const mundoUnico = enumRes.mundos[0];
    const manosMundo = {
      ...mundoUnico.manos,
      [contexto.botId]: contexto.mano.map((f) => ({ left: f.left, right: f.right }))
    };
    const resUnico = await resolverRaizAlphaBetaAsync(
      {
        ordenTurnos,
        equipoPorJugador,
        miEquipo,
        marcadorNosotros,
        marcadorRivales,
        metaPuntos,
        manos: manosMundo,
        pintasEnMesa: pintasBase,
        idxTurnoInicial: idxYo,
        leftValue: memoria.tablero.extremos.leftValue,
        rightValue: memoria.tablero.extremos.rightValue,
        ultimoIzqEsDoble: ultimoIzqBaseDoble,
        ultimoDerEsDoble: ultimoDerBaseDoble,
        pasesConsecutivos: 0
      },
      candidatas,
      {
        maxNodosPorMundo: Number(opciones.maxNodosPorMundoPimc) || SOLVER_DEFECTO.maxNodosPorMundoPimc,
        maxNodosTotal: Number(opciones.maxNodosTotal) || 40000,
        maxProfundidad,
        profundidadMinimaGarantizada: SOLVER_DEFECTO.profundidadMinimaGarantizada,
        deadlineMs,
        maxEntradasTransposicion: maxEntradasTT,
        loteNodosSetImmediate: loteNodos
      }
    );

    const ranking = resUnico.resultados
      .map((r) => ({
        candidata: r.candidata,
        tile: r.candidata.tile,
        extreme: r.candidata.extreme,
        nuevaPunta: r.candidata.nuevaPunta,
        winRatePct: r.ganoNuestroEquipo ? 100 : (r.empate ? 50 : 0),
        difPuntosProm: Number(r.difPuntos.toFixed(1)),
        probCierre100Pct: r.cierra100Nosotros ? 100 : 0,
        valorSolverProm: Number(r.valor.toFixed(2)),
        peorDifPuntos: r.difPuntos,
        mejorDifPuntos: r.difPuntos,
        playouts: 1,
        pinchaRivalSiguiente: Boolean(r.candidata.pinchaRivalSiguiente),
        cierraMesa: Boolean(r.candidata.evaluacionTranca && r.candidata.evaluacionTranca.cierraMesa),
        tranca100Segura: Boolean(r.candidata.evaluacionTranca && r.candidata.evaluacionTranca.tranca100Segura)
      }))
      .sort((a, b) => {
        if (b.valorSolverProm !== a.valorSolverProm) return b.valorSolverProm - a.valorSolverProm;
        if (b.winRatePct !== a.winRatePct) return b.winRatePct - a.winRatePct;
        if (b.difPuntosProm !== a.difPuntosProm) return b.difPuntosProm - a.difPuntosProm;
        return sumarPips(b.tile) - sumarPips(a.tile);
      });

    return {
      ok: ranking.length > 0,
      aplica: true,
      esExacto: Boolean(resUnico.esExacto),
      fuente: modoSolver,
      modoSolver,
      ranking,
      mundosEvaluados: 1,
      totalMundosEnumerados: 1,
      totalFichasOcultas,
      probCierre100Pct: ranking[0] ? ranking[0].probCierre100Pct : 0,
      profundidadPromedio: resUnico.profundidadAlcanzada || 0,
      nodosEvaluados: (enumRes.nodosEnumeracion || 0) + (resUnico.nodosEvaluados || 0),
      playoutsTotales: candidatas.length,
      tiempoMs: Date.now() - inicio,
      timeoutAlcanzado: Boolean(resUnico.timeoutAlcanzado),
      motivoFallo: null
    };
  }

  // Caso 2: Múltiples mundos (solver_exacto o pimc_solver)
  const mundos = enumRes.mundos;
  const acumuladores = candidatas.map((cand) => {
    const manoTras = quitarFichaDeLista(contexto.mano, cand.tile);
    const pintasTras = pintasBase.slice();
    pintasTras[cand.tile.left] += 1;
    if (cand.tile.right !== cand.tile.left) {
      pintasTras[cand.tile.right] += 1;
    }
    const candEsDoble = esDoble(cand.tile);
    const ultimoIzqEsDoble = cand.extreme === 'LEFT' ? candEsDoble : ultimoIzqBaseDoble;
    const ultimoDerEsDoble = cand.extreme === 'RIGHT' ? candEsDoble : ultimoDerBaseDoble;

    return {
      candidata: cand,
      manoTras,
      pintasTras,
      newLeft: cand.extremosResultantes.leftValue,
      newRight: cand.extremosResultantes.rightValue,
      ultimoIzqEsDoble,
      ultimoDerEsDoble,
      sumaPeso: 0,
      sumaVictorias: 0,
      sumaDifPuntos: 0,
      sumaCierre100: 0,
      sumaValor: 0,
      peorDifPuntos: Infinity,
      mejorDifPuntos: -Infinity,
      mundosEvaluados: 0
    };
  });

  const maxNodosPorMundo = modoSolver === 'solver_exacto'
    ? Math.max(100, Number(opciones.maxNodosPorMundo) || SOLVER_DEFECTO.maxNodosPorMundo)
    : Math.max(100, Number(opciones.maxNodosPorMundoPimc) || SOLVER_DEFECTO.maxNodosPorMundoPimc);
  const maxProfPorModo = modoSolver === 'solver_exacto'
    ? maxProfundidad
    : Math.min(maxProfundidad, 12);

  let mundosEvaluados = 0;
  let nodosEvaluados = enumRes.nodosEnumeracion || 0;
  let sumaProfundidades = 0;
  let conteoProfundidades = 0;
  let timeoutAlcanzado = false;
  let todosExactos = modoSolver === 'solver_exacto';

  for (let wIdx = 0; wIdx < mundos.length; wIdx++) {
    const restanteMs = deadlineMs - Date.now();
    if (restanteMs <= 5) {
      timeoutAlcanzado = true;
      break;
    }

    const mundosRestantes = Math.max(1, mundos.length - wIdx);
    const presupuestoMundoMs = Math.max(20, Math.floor(restanteMs / mundosRestantes));
    const deadlineMundoMs = Math.min(deadlineMs, Date.now() + presupuestoMundoMs);
    const mundo = mundos[wIdx];
    const pesoEval = enumRes.esExacto ? mundo.pesoMundo : 1;
    const ttMundo = new Map();

    for (let cIdx = 0; cIdx < acumuladores.length; cIdx++) {
      const acc = acumuladores[cIdx];
      const manosMundo = {
        ...mundo.manos,
        [contexto.botId]: acc.manoTras
      };

      let res;
      if (acc.manoTras.length === 0) {
        res = {
          ...puntuarEstadoTerminal(
            manosMundo,
            ordenTurnos,
            equipoPorJugador,
            miEquipo,
            marcadorNosotros,
            marcadorRivales,
            metaPuntos,
            contexto.botId,
            0
          ),
          nodosEvaluados: 1,
          cortePorLimite: false,
          profundidadAlcanzada: 1,
          esExacto: true
        };
      } else if (acc.newLeft === acc.newRight && acc.pintasTras[acc.newLeft] >= 7) {
        res = {
          ...puntuarEstadoTerminal(
            manosMundo,
            ordenTurnos,
            equipoPorJugador,
            miEquipo,
            marcadorNosotros,
            marcadorRivales,
            metaPuntos,
            null,
            0
          ),
          nodosEvaluados: 1,
          cortePorLimite: false,
          profundidadAlcanzada: 1,
          esExacto: true
        };
      } else {
        res = await resolverMundoAlphaBetaAsync(
          {
            ordenTurnos,
            equipoPorJugador,
            miEquipo,
            marcadorNosotros,
            marcadorRivales,
            metaPuntos,
            manos: manosMundo,
            pintasEnMesa: acc.pintasTras,
            idxTurnoInicial: siguienteIdx,
            leftValue: acc.newLeft,
            rightValue: acc.newRight,
            ultimoIzqEsDoble: acc.ultimoIzqEsDoble,
            ultimoDerEsDoble: acc.ultimoDerEsDoble,
            pasesConsecutivos: 0
          },
          {
            maxNodosPorMundo,
            maxProfundidad: maxProfPorModo,
            profundidadMinimaGarantizada: SOLVER_DEFECTO.profundidadMinimaGarantizada,
            deadlineMs: deadlineMundoMs,
            maxEntradasTransposicion: Math.min(maxEntradasTT, 12000),
            loteNodosSetImmediate: loteNodos,
            tt: ttMundo
          }
        );
      }

      nodosEvaluados += res.nodosEvaluados || 0;
      if (res.profundidadAlcanzada > 0) {
        sumaProfundidades += res.profundidadAlcanzada;
        conteoProfundidades += 1;
      }
      if (!res.esExacto || res.cortePorLimite) {
        todosExactos = false;
      }

      acc.sumaPeso += pesoEval;
      acc.sumaVictorias += pesoEval * (res.ganoNuestroEquipo ? 1 : res.empate ? 0.5 : 0);
      acc.sumaDifPuntos += pesoEval * res.difPuntos;
      acc.sumaCierre100 += pesoEval * (res.cierra100Nosotros ? 1 : 0);
      acc.sumaValor += pesoEval * res.valor;
      if (res.difPuntos < acc.peorDifPuntos) acc.peorDifPuntos = res.difPuntos;
      if (res.difPuntos > acc.mejorDifPuntos) acc.mejorDifPuntos = res.difPuntos;
      acc.mundosEvaluados += 1;
    }

    mundosEvaluados += 1;
    if (wIdx + 1 < mundos.length) {
      await cederEventLoop();
    }
  }

  if (mundosEvaluados === 0) {
    return {
      ok: false,
      aplica: true,
      esExacto: false,
      fuente: modoSolver,
      modoSolver,
      ranking: [],
      mundosEvaluados: 0,
      totalMundosEnumerados: mundos.length,
      totalFichasOcultas,
      probCierre100Pct: 0,
      profundidadPromedio: 0,
      nodosEvaluados,
      playoutsTotales: 0,
      tiempoMs: Date.now() - inicio,
      timeoutAlcanzado,
      motivoFallo: 'timeout_sin_mundos'
    };
  }

  const ranking = acumuladores
    .map((acc) => {
      const denom = acc.sumaPeso > 0 ? acc.sumaPeso : 1;
      const winRatePct = Number(((acc.sumaVictorias / denom) * 100).toFixed(1));
      const difPuntosProm = Number((acc.sumaDifPuntos / denom).toFixed(1));
      const probCierre100Pct = Number(((acc.sumaCierre100 / denom) * 100).toFixed(1));
      const valorSolverProm = Number((acc.sumaValor / denom).toFixed(2));

      return {
        candidata: acc.candidata,
        tile: acc.candidata.tile,
        extreme: acc.candidata.extreme,
        nuevaPunta: acc.candidata.nuevaPunta,
        winRatePct,
        difPuntosProm,
        probCierre100Pct,
        valorSolverProm,
        peorDifPuntos: Number.isFinite(acc.peorDifPuntos) ? acc.peorDifPuntos : 0,
        mejorDifPuntos: Number.isFinite(acc.mejorDifPuntos) ? acc.mejorDifPuntos : 0,
        playouts: acc.mundosEvaluados,
        pinchaRivalSiguiente: Boolean(acc.candidata.pinchaRivalSiguiente),
        cierraMesa: Boolean(acc.candidata.evaluacionTranca && acc.candidata.evaluacionTranca.cierraMesa),
        tranca100Segura: Boolean(acc.candidata.evaluacionTranca && acc.candidata.evaluacionTranca.tranca100Segura)
      };
    })
    .sort((a, b) => {
      if (b.winRatePct !== a.winRatePct) return b.winRatePct - a.winRatePct;
      if (b.probCierre100Pct !== a.probCierre100Pct) return b.probCierre100Pct - a.probCierre100Pct;
      if (b.difPuntosProm !== a.difPuntosProm) return b.difPuntosProm - a.difPuntosProm;
      return sumarPips(b.tile) - sumarPips(a.tile);
    });

  return {
    ok: true,
    aplica: true,
    esExacto: Boolean(modoSolver === 'solver_exacto' && todosExactos && !timeoutAlcanzado),
    fuente: modoSolver,
    modoSolver,
    ranking,
    mundosEvaluados,
    totalMundosEnumerados: mundos.length,
    totalFichasOcultas,
    probCierre100Pct: ranking[0] ? ranking[0].probCierre100Pct : 0,
    profundidadPromedio: conteoProfundidades > 0
      ? Number((sumaProfundidades / conteoProfundidades).toFixed(1))
      : 0,
    nodosEvaluados,
    playoutsTotales: mundosEvaluados * candidatas.length,
    tiempoMs: Date.now() - inicio,
    timeoutAlcanzado,
    motivoFallo: null
  };
}

module.exports = {
  evaluarFinalDosFichas,
  evaluarSolverFinales,
  evaluarPimcSolverAsync,
  enumerarMundosExactos,
  resolverMundoAlphaBeta,
  resolverMundoAlphaBetaAsync,
  resolverRaizAlphaBetaAsync,
  puntuarHojaHeuristica,
  puntuarEstadoTerminal,
  SOLVER_DEFECTO
};
