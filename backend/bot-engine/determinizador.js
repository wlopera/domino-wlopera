'use strict';

/**
 * Determinizador — Repartidor acotado de fichas ocultas para Monte Carlo y Solver.
 *
 * Invariantes:
 * - Usa exclusivamente fallasConfirmadas (100% Capa A) y pintasMuertas para validez dura.
 * - Soporta ponderación conductual opcional de Capa B (`pesosPorJugador`) sin alterar
 *   jamás la validez dura; cuando se omite es 100% retrocompatible (peso = 1).
 * - Respeta el número exacto de fichas en mano de los otros 3 jugadores.
 * - Protección estricta de bucles: tope explícito de reintentos + fallback determinista acotado.
 */

function claveFichaLocal(ficha) {
  const mayor = Math.max(ficha.left, ficha.right);
  const menor = Math.min(ficha.left, ficha.right);
  return `${mayor}-${menor}`;
}

function obtenerPesoFichaJugador(pesosPorJugador, jugadorId, ficha) {
  if (!pesosPorJugador || !pesosPorJugador[jugadorId]) {
    return 1;
  }
  const clave = claveFichaLocal(ficha);
  const valor = pesosPorJugador[jugadorId][clave];
  if (typeof valor === 'number' && Number.isFinite(valor) && valor > 0) {
    return valor;
  }
  return 1;
}

/**
 * Calcula la verosimilitud multiplicativa de un reparto completo respecto a Capa B.
 * Si no se provee `pesosPorJugador`, retorna 1.
 */
function calcularPesoMundo(manos, pesosPorJugador) {
  if (!pesosPorJugador || !manos) {
    return 1;
  }

  let producto = 1;
  let tieneFichas = false;
  const ids = Object.keys(manos);

  for (let i = 0; i < ids.length; i++) {
    const id = ids[i];
    const mano = manos[id];
    if (!Array.isArray(mano)) continue;
    for (let k = 0; k < mano.length; k++) {
      tieneFichas = true;
      producto *= obtenerPesoFichaJugador(pesosPorJugador, id, mano[k]);
    }
  }

  if (!tieneFichas) return 1;
  if (!Number.isFinite(producto) || producto <= 0) return 1e-12;
  return Math.max(1e-12, producto);
}

function construirFallasEfectivas(obj, opciones = {}) {
  const fallas = new Set(obj.fallasConfirmadas || []);
  if (opciones.interpretarSenalRapida === true && Array.isArray(obj.fallasSenalRapida)) {
    for (let i = 0; i < obj.fallasSenalRapida.length; i++) {
      fallas.add(obj.fallasSenalRapida[i]);
    }
  }
  if (
    opciones.fallasExtraPorJugador &&
    Array.isArray(opciones.fallasExtraPorJugador[obj.id])
  ) {
    const extra = opciones.fallasExtraPorJugador[obj.id];
    for (let i = 0; i < extra.length; i++) {
      fallas.add(extra[i]);
    }
  }
  return fallas;
}

function jugadorPuedeRecibirFicha(ficha, fallasSet, jugadorId = null, dominiosPorClave = null) {
  if (fallasSet.has(ficha.left)) return false;
  if (fallasSet.has(ficha.right)) return false;
  if (dominiosPorClave && jugadorId !== null && jugadorId !== undefined) {
    const dom = dominiosPorClave[claveFichaLocal(ficha)];
    if (Array.isArray(dom) && !dom.includes(jugadorId)) {
      return false;
    }
  }
  return true;
}

function mezclarCopia(arreglo, rng) {
  const copia = arreglo.slice();
  for (let i = copia.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = copia[i];
    copia[i] = copia[j];
    copia[j] = tmp;
  }
  return copia;
}

/**
 * Intenta asignar todas las fichas ocultas respetando fallasConfirmadas mediante
 * heurística MRV (Most Restricted Variable: asigna primero las fichas con menos destinos válidos)
 * con orden aleatorio para diversidad estadística y ponderación opcional de Capa B.
 */
function intentarAsignacionMRV(
  fichasOcultas,
  objetivos,
  rng,
  pesosPorJugador = null,
  dominiosPorClave = null,
  opcionesFallas = null
) {
  const manos = {};
  const cupos = {};
  const fallasPorId = {};

  for (let i = 0; i < objetivos.length; i++) {
    const obj = objetivos[i];
    manos[obj.id] = [];
    cupos[obj.id] = obj.fichasEnMano;
    fallasPorId[obj.id] = construirFallasEfectivas(obj, opcionesFallas || {});
  }

  // Anotar opciones válidas por ficha y ordenar por menor cantidad de candidatos (MRV)
  const fichasBarajadas = mezclarCopia(fichasOcultas, rng);
  const fichasConOpciones = fichasBarajadas.map((ficha) => {
    const permitidos = [];
    for (let i = 0; i < objetivos.length; i++) {
      const id = objetivos[i].id;
      if (cupos[id] > 0 && jugadorPuedeRecibirFicha(ficha, fallasPorId[id], id, dominiosPorClave)) {
        permitidos.push(id);
      }
    }
    return { ficha, permitidos };
  });

  fichasConOpciones.sort((a, b) => a.permitidos.length - b.permitidos.length);

  for (let i = 0; i < fichasConOpciones.length; i++) {
    const { ficha, permitidos } = fichasConOpciones[i];
    const disponibles = [];
    const pesosEfectivos = [];
    let totalPesoEfectivo = 0;

    for (let k = 0; k < permitidos.length; k++) {
      const id = permitidos[k];
      if (cupos[id] > 0) {
        const pesoConductual = obtenerPesoFichaJugador(pesosPorJugador, id, ficha);
        const pesoEfectivo = cupos[id] * pesoConductual;
        disponibles.push(id);
        pesosEfectivos.push(pesoEfectivo);
        totalPesoEfectivo += pesoEfectivo;
      }
    }

    if (disponibles.length === 0) {
      return null;
    }

    // Selección ponderada por cupo restante * peso(id, ficha)
    let elegido = disponibles[disponibles.length - 1];
    if (totalPesoEfectivo > 0) {
      let umbral = rng() * totalPesoEfectivo;
      for (let k = 0; k < disponibles.length; k++) {
        umbral -= pesosEfectivos[k];
        if (umbral <= 0) {
          elegido = disponibles[k];
          break;
        }
      }
    }

    manos[elegido].push({ left: ficha.left, right: ficha.right });
    cupos[elegido] -= 1;
  }

  return manos;
}

/**
 * Respaldo de backtracking estrictamente acotado (límite de nodos) si los reintentos
 * aleatorios no encontraron una asignación válida ante restricciones muy estrechas.
 */
function intentarBacktrackingAcotado(
  fichasOcultas,
  objetivos,
  maxNodos = 600,
  pesosPorJugador = null,
  dominiosPorClave = null,
  opcionesFallas = null
) {
  const manos = {};
  const cupos = {};
  const fallasPorId = {};

  for (let i = 0; i < objetivos.length; i++) {
    const obj = objetivos[i];
    manos[obj.id] = [];
    cupos[obj.id] = obj.fichasEnMano;
    fallasPorId[obj.id] = construirFallasEfectivas(obj, opcionesFallas || {});
  }

  // Ordenar fichas de más restringidas a menos restringidas
  const ordenadas = fichasOcultas
    .map((ficha) => {
      const permitidos = objetivos
        .filter((o) => jugadorPuedeRecibirFicha(ficha, fallasPorId[o.id], o.id, dominiosPorClave))
        .map((o) => o.id);

      if (pesosPorJugador && permitidos.length > 1) {
        permitidos.sort(
          (idA, idB) =>
            obtenerPesoFichaJugador(pesosPorJugador, idB, ficha) -
            obtenerPesoFichaJugador(pesosPorJugador, idA, ficha)
        );
      }

      return { ficha, permitidos };
    })
    .sort((a, b) => a.permitidos.length - b.permitidos.length);

  let nodosVisitados = 0;

  function buscar(indice) {
    if (indice === ordenadas.length) return true;
    if (nodosVisitados >= maxNodos) return false;
    nodosVisitados += 1;

    const { ficha, permitidos } = ordenadas[indice];
    for (let i = 0; i < permitidos.length; i++) {
      const id = permitidos[i];
      if (cupos[id] <= 0) continue;

      cupos[id] -= 1;
      manos[id].push({ left: ficha.left, right: ficha.right });
      if (buscar(indice + 1)) return true;
      manos[id].pop();
      cupos[id] += 1;
    }

    return false;
  }

  return buscar(0) ? manos : null;
}

/**
 * Genera un reparto válido de las fichas ocultas entre los otros 3 jugadores.
 *
 * @param {Array<{left:number,right:number}>} fichasOcultas
 * @param {Array<{id:string,fichasEnMano:number,fallasConfirmadas:number[]}>} otrosJugadores
 * @param {Object} [opciones]
 * @returns {{ ok: boolean, manos: Object|null, intentos: number, metodo: string, pesoMundo: number }}
 */
function generarDeterminizacion(fichasOcultas, otrosJugadores, opciones = {}) {
  const maxReintentos = Math.max(1, Number(opciones.maxReintentos) || 50);
  const rng = typeof opciones.rng === 'function' ? opciones.rng : Math.random;
  const pesosPorJugador = opciones.pesosPorJugador || null;
  const dominiosPorClave = opciones.dominiosPorClave || null;

  let sumaCupos = 0;
  for (let i = 0; i < otrosJugadores.length; i++) {
    sumaCupos += otrosJugadores[i].fichasEnMano;
  }

  if (sumaCupos !== fichasOcultas.length) {
    return {
      ok: false,
      manos: null,
      intentos: 0,
      metodo: 'conteo_inconsistente',
      pesoMundo: 0
    };
  }

  if (fichasOcultas.length === 0) {
    const vacias = {};
    for (let i = 0; i < otrosJugadores.length; i++) {
      vacias[otrosJugadores[i].id] = [];
    }
    return {
      ok: true,
      manos: vacias,
      intentos: 0,
      metodo: 'vacio',
      pesoMundo: 1
    };
  }

  for (let intento = 1; intento <= maxReintentos; intento++) {
    const manos = intentarAsignacionMRV(
      fichasOcultas,
      otrosJugadores,
      rng,
      pesosPorJugador,
      dominiosPorClave,
      opciones
    );
    if (manos) {
      return {
        ok: true,
        manos,
        intentos: intento,
        metodo: pesosPorJugador ? 'mrv_ponderado' : 'mrv_aleatorio',
        pesoMundo: calcularPesoMundo(manos, pesosPorJugador)
      };
    }
  }

  const respaldo = intentarBacktrackingAcotado(
    fichasOcultas,
    otrosJugadores,
    600,
    pesosPorJugador,
    dominiosPorClave,
    opciones
  );
  if (respaldo) {
    return {
      ok: true,
      manos: respaldo,
      intentos: maxReintentos,
      metodo: 'backtracking_acotado',
      pesoMundo: calcularPesoMundo(respaldo, pesosPorJugador)
    };
  }

  return {
    ok: false,
    manos: null,
    intentos: maxReintentos,
    metodo: 'sin_muestra_valida',
    pesoMundo: 0
  };
}

module.exports = {
  generarDeterminizacion,
  jugadorPuedeRecibirFicha,
  calcularPesoMundo,
  obtenerPesoFichaJugador
};
