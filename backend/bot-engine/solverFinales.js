'use strict';

/**
 * SolverFinales — Detector exacto de auto-dominó de 2 fichas (0 ms) y
 * Solver Exacto Double-Dummy Alpha-Beta cooperativo para finales cortos (<= 7 ocultas).
 *
 * Invariantes:
 * - Validez y enumeración de mundos dependen exclusivamente de Capa A (100% certeza).
 * - Ponderación de mundos usa verosimilitud conductual de Capa B (`pesoMundo`).
 * - Respeta todas las reglas del repositorio: doble cuenta 1 sola vez, prohibido doble
 *   sobre doble, tranca gana estrictamente el equipo con menos pips (empate = 0).
 * - Topes explícitos de mundos, nodos de enumeración, nodos por mundo, profundidad y tiempo.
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
  maxMundos: 120,
  maxNodosEnumeracion: 3500,
  maxNodosPorMundo: 6000,
  maxProfundidad: 24,
  timeoutMs: 250,
  bonoCierre100: 12
});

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

function listarJugadasSolver(mano, leftValue, rightValue, ultimoIzqEsDoble, ultimoDerEsDoble) {
  const jugadas = [];
  const extremosIguales = leftValue === rightValue;

  for (let i = 0; i < mano.length; i++) {
    const f = mano[i];
    const doble = f.left === f.right;
    let agregadaIzq = false;

    if (f.left === leftValue || f.right === leftValue) {
      if (!(doble && ultimoIzqEsDoble)) {
        const nuevaIzq = f.left === leftValue ? f.right : f.left;
        jugadas.push({
          indice: i,
          tile: f,
          extreme: 'LEFT',
          newLeft: nuevaIzq,
          newRight: rightValue,
          ordenScore: (doble ? 100 : 0) + f.left + f.right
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
        jugadas.push({
          indice: i,
          tile: f,
          extreme: 'RIGHT',
          newLeft: leftValue,
          newRight: nuevaDer,
          ordenScore: (doble ? 100 : 0) + f.left + f.right
        });
      }
    }
  }

  // Ordenamiento heurístico para maximizar podas Alpha-Beta (dobles y fichas pesadas primero)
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

function puntuarHojaHeuristica(manos, ordenTurnos, equipoPorJugador, miEquipo) {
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

  const dif = pipsRivales - pipsNosotros;
  return {
    valor: Math.max(-5000, Math.min(5000, dif * 20)),
    ganoNuestroEquipo: dif > 0,
    empate: dif === 0,
    difPuntos: dif,
    cierra100Nosotros: false,
    cierra100Rivales: false
  };
}

/**
 * Resuelve un mundo determinista mediante Minimax con poda Alpha-Beta cooperativo por pareja.
 *
 * @param {Object} estadoInicial
 * @param {Object} [opciones]
 */
function resolverMundoAlphaBeta(estadoInicial, opciones = {}) {
  const maxNodos = Math.max(50, Number(opciones.maxNodosPorMundo) || SOLVER_DEFECTO.maxNodosPorMundo);
  const maxProfundidad = Math.max(
    4,
    Number(opciones.maxProfundidad) || SOLVER_DEFECTO.maxProfundidad
  );
  const deadlineMs = typeof opciones.deadlineMs === 'number' ? opciones.deadlineMs : Infinity;

  const ordenTurnos = estadoInicial.ordenTurnos;
  const equipoPorJugador = estadoInicial.equipoPorJugador;
  const miEquipo = estadoInicial.miEquipo;
  const marcadorNosotros = Number(estadoInicial.marcadorNosotros) || 0;
  const marcadorRivales = Number(estadoInicial.marcadorRivales) || 0;
  const metaPuntos = Number(estadoInicial.metaPuntos) || 100;

  // Clonar manos y conteo de pintas para mutación in-place con backtrack (cero basura de GC)
  const manos = {};
  for (let i = 0; i < ordenTurnos.length; i++) {
    const id = ordenTurnos[i];
    manos[id] = (estadoInicial.manos[id] || []).map((f) => ({ left: f.left, right: f.right }));
  }
  const pintasEnMesa = estadoInicial.pintasEnMesa.slice();

  let nodosEvaluados = 0;
  let cortePorLimite = false;

  function buscar(
    idxTurno,
    leftValue,
    rightValue,
    ultimoIzqEsDoble,
    ultimoDerEsDoble,
    pasesConsecutivos,
    profundidad,
    alpha,
    beta
  ) {
    if (
      profundidad >= maxProfundidad ||
      nodosEvaluados >= maxNodos ||
      (nodosEvaluados % 64 === 0 && Date.now() >= deadlineMs)
    ) {
      cortePorLimite = true;
      return puntuarHojaHeuristica(manos, ordenTurnos, equipoPorJugador, miEquipo);
    }

    nodosEvaluados += 1;

    const jugadorId = ordenTurnos[idxTurno];
    const esMax = equipoPorJugador[jugadorId] === miEquipo;
    const manoActual = manos[jugadorId];
    const jugadas = listarJugadasSolver(
      manoActual,
      leftValue,
      rightValue,
      ultimoIzqEsDoble,
      ultimoDerEsDoble
    );

    const siguienteIdx = (idxTurno + 1) % ordenTurnos.length;

    // Sin jugadas legales: el jugador pasa
    if (jugadas.length === 0) {
      const nuevosPases = pasesConsecutivos + 1;
      if (nuevosPases >= 4) {
        return puntuarEstadoTerminal(
          manos,
          ordenTurnos,
          equipoPorJugador,
          miEquipo,
          marcadorNosotros,
          marcadorRivales,
          metaPuntos,
          null,
          profundidad
        );
      }
      return buscar(
        siguienteIdx,
        leftValue,
        rightValue,
        ultimoIzqEsDoble,
        ultimoDerEsDoble,
        nuevosPases,
        profundidad + 1,
        alpha,
        beta
      );
    }

    let mejorRes = null;
    let a = alpha;
    let b = beta;

    for (let i = 0; i < jugadas.length; i++) {
      const jug = jugadas[i];
      const f = jug.tile;
      const esFichaDoble = f.left === f.right;

      // Aplicar jugada in-place
      manoActual.splice(jug.indice, 1);
      pintasEnMesa[f.left] += 1;
      if (!esFichaDoble) {
        pintasEnMesa[f.right] += 1;
      }

      let resHijo;
      if (manoActual.length === 0) {
        resHijo = puntuarEstadoTerminal(
          manos,
          ordenTurnos,
          equipoPorJugador,
          miEquipo,
          marcadorNosotros,
          marcadorRivales,
          metaPuntos,
          jugadorId,
          profundidad + 1
        );
      } else if (jug.newLeft === jug.newRight && pintasEnMesa[jug.newLeft] >= 7) {
        resHijo = puntuarEstadoTerminal(
          manos,
          ordenTurnos,
          equipoPorJugador,
          miEquipo,
          marcadorNosotros,
          marcadorRivales,
          metaPuntos,
          null,
          profundidad + 1
        );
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
          profundidad + 1,
          a,
          b
        );
      }

      // Deshacer jugada in-place
      pintasEnMesa[f.left] -= 1;
      if (!esFichaDoble) {
        pintasEnMesa[f.right] -= 1;
      }
      manoActual.splice(jug.indice, 0, f);

      if (esMax) {
        if (!mejorRes || resHijo.valor > mejorRes.valor) {
          mejorRes = resHijo;
        }
        if (resHijo.valor > a) {
          a = resHijo.valor;
        }
      } else {
        if (!mejorRes || resHijo.valor < mejorRes.valor) {
          mejorRes = resHijo;
        }
        if (resHijo.valor < b) {
          b = resHijo.valor;
        }
      }

      if (b <= a) {
        break;
      }
    }

    return mejorRes;
  }

  const resultado = buscar(
    estadoInicial.idxTurnoInicial,
    estadoInicial.leftValue,
    estadoInicial.rightValue,
    Boolean(estadoInicial.ultimoIzqEsDoble),
    Boolean(estadoInicial.ultimoDerEsDoble),
    Number(estadoInicial.pasesConsecutivos) || 0,
    0,
    -Infinity,
    Infinity
  );

  return {
    ...resultado,
    nodosEvaluados,
    cortePorLimite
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

module.exports = {
  evaluarFinalDosFichas,
  evaluarSolverFinales,
  enumerarMundosExactos,
  resolverMundoAlphaBeta,
  SOLVER_DEFECTO
};
