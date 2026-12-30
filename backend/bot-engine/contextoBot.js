'use strict';

/**
 * ContextoBot — Cruce privado en backend (MemoriaPublica + mano del jugador/bot).
 *
 * Responsabilidades:
 * - Calcular roles relativos (yo, rivalSiguiente, companero, rivalAnterior).
 * - Calcular oxigenoOculto (inventario público menos pintas propias) y fichasOcultas exactas.
 * - Listar jugadas legales puras (sin doble sobre doble) y deduplicar extremos espejo.
 * - Evaluar tranca con certeza matemática 100% y vetar trancas no garantizadas.
 * - Detectar pinches 100% seguros contra fallasConfirmadas del rival siguiente.
 * - Calcular rolMano (Mano/Pie), alertaRivalUnaFicha y modelo de creencias en 2 capas.
 */

const {
  PINTAS,
  MAZO_COMPLETO,
  esDoble,
  sumarPips,
  claveFicha
} = require('./memoriaPublica');
const {
  construirModeloCreencias,
  deducirCapaExacta
} = require('./modeloCreencias');
const {
  esBotElegibleSenalRapida,
  resolverUsoSenalRapida
} = require('./protocoloSenalRapida');

const TOTAL_PIPS_MAZO = 168;
const UMBRAL_FICHA_PESADA_PIPS = 9;
const TRANCA_EXACTA_DEFECTO = Object.freeze({
  maxFichasOcultasExacto: 9,
  maxNodosExacto: 2500,
  maxMundosExacto: 500
});

function contarPintasEnMano(mano) {
  const conteo = {};
  for (let i = 0; i < PINTAS.length; i++) {
    conteo[PINTAS[i]] = 0;
  }
  for (let i = 0; i < mano.length; i++) {
    const ficha = mano[i];
    conteo[ficha.left] += 1;
    if (ficha.right !== ficha.left) {
      conteo[ficha.right] += 1;
    }
  }
  return conteo;
}

function obtenerRolesRelativos(memoria, botId) {
  const orden = memoria.ordenTurnos;
  const idx = orden.indexOf(botId);
  if (idx === -1 || orden.length !== 4) {
    throw new Error(`Jugador ${botId} no encontrado en ordenTurnos de MemoriaPublica.`);
  }

  return {
    yo: memoria.jugadores[orden[idx]],
    rivalSiguiente: memoria.jugadores[orden[(idx + 1) % 4]],
    companero: memoria.jugadores[orden[(idx + 2) % 4]],
    rivalAnterior: memoria.jugadores[orden[(idx + 3) % 4]]
  };
}

/**
 * Calcula el rol de Mano/Pie respecto al salidor oficial de la ronda (`memoria.meta.salidorId`).
 * Posiciones respecto al salidor: 0 = Mano (salidor), 1 = 2do, 2 = Compañero de Mano, 3 = Pie.
 */
function calcularRolMano(memoria, botId, roles) {
  const orden = Array.isArray(memoria && memoria.ordenTurnos) ? memoria.ordenTurnos : [];
  const salidorId = (memoria && memoria.meta && memoria.meta.salidorId) || orden[0] || null;
  const regSalidor = (salidorId && memoria && memoria.jugadores && memoria.jugadores[salidorId]) || null;
  const salidorNombre = (regSalidor && regSalidor.nombre) || salidorId || null;

  const idxSalidor = salidorId ? orden.indexOf(salidorId) : -1;
  const idxBot = orden.indexOf(botId);
  const posicionRespectoSalidor =
    idxSalidor >= 0 && idxBot >= 0 && orden.length === 4
      ? (idxBot - idxSalidor + 4) % 4
      : 0;

  const soyMano = posicionRespectoSalidor === 0;
  const soyPie = posicionRespectoSalidor === 3;
  const miEquipoEsMano = Boolean(
    regSalidor && roles && roles.yo
      ? regSalidor.equipo === roles.yo.equipo
      : (posicionRespectoSalidor === 0 || posicionRespectoSalidor === 2)
  );
  const rivalSiguienteEsMano = Boolean(
    roles && roles.rivalSiguiente && salidorId && roles.rivalSiguiente.id === salidorId
  );

  return {
    salidorId,
    salidorNombre,
    posicionRespectoSalidor,
    soyMano,
    soyPie,
    miEquipoEsMano,
    rivalSiguienteEsMano
  };
}

function obtenerUltimaPintaAbiertaPor(memoria, jugador) {
  if (!jugador || !jugador.id) return null;
  const historial = Array.isArray(memoria && memoria.tablero && memoria.tablero.historialCompleto)
    ? memoria.tablero.historialCompleto
    : [];

  for (let i = historial.length - 1; i >= 0; i--) {
    const ev = historial[i];
    if (!ev || ev.jugadorId !== jugador.id) continue;
    if (ev.accion === 'JUGO' || ev.accion === 'SALIO') {
      if (typeof ev.pintaAbierta === 'number') {
        return ev.pintaAbierta;
      }
      if (ev.accion === 'SALIO' && ev.ficha && typeof ev.ficha.left === 'number') {
        return ev.ficha.left;
      }
      break;
    }
  }

  if (Array.isArray(jugador.pintasAbiertas) && jugador.pintasAbiertas.length > 0) {
    return jugador.pintasAbiertas[jugador.pintasAbiertas.length - 1];
  }
  return null;
}

/**
 * Detecta alerta táctica cuando alguno de los otros 3 jugadores queda a 1 ficha,
 * exponiendo la última pinta abierta por rivalSiguiente y companero.
 */
function calcularAlertaRivalUnaFicha(memoria, roles) {
  const rivalSiguiente = roles && roles.rivalSiguiente;
  const rivalAnterior = roles && roles.rivalAnterior;
  const companero = roles && roles.companero;

  const rivalSiguienteA1Ficha = Boolean(rivalSiguiente && rivalSiguiente.fichasEnMano === 1);
  const rivalAnteriorA1Ficha = Boolean(rivalAnterior && rivalAnterior.fichasEnMano === 1);
  const companeroA1Ficha = Boolean(companero && companero.fichasEnMano === 1);

  return {
    rivalSiguienteA1Ficha,
    rivalAnteriorA1Ficha,
    companeroA1Ficha,
    ultimaPintaRivalSiguiente: obtenerUltimaPintaAbiertaPor(memoria, rivalSiguiente),
    ultimaPintaCompanero: obtenerUltimaPintaAbiertaPor(memoria, companero)
  };
}

/**
 * Resuelve quién colocó la ficha actual en cada extremo (LEFT y RIGHT), usando
 * `memoria.tablero.duenoEnExtremo` con respaldo seguro sobre `historialCompleto`.
 */
function resolverDuenoExtremos(memoria) {
  const tablero = memoria && memoria.tablero;
  if (
    tablero &&
    tablero.duenoEnExtremo &&
    (tablero.duenoEnExtremo.LEFT !== null || tablero.duenoEnExtremo.RIGHT !== null)
  ) {
    return {
      LEFT: tablero.duenoEnExtremo.LEFT || null,
      RIGHT: tablero.duenoEnExtremo.RIGHT || null
    };
  }

  let duenoIzq = null;
  let duenoDer = null;
  const historial = Array.isArray(tablero && tablero.historialCompleto)
    ? tablero.historialCompleto
    : [];

  for (let i = 0; i < historial.length; i++) {
    const ev = historial[i];
    if (!ev || (ev.accion !== 'SALIO' && ev.accion !== 'JUGO')) continue;
    if (ev.accion === 'SALIO' || ev.extremo === 'CENTER') {
      duenoIzq = ev.jugadorId;
      duenoDer = ev.jugadorId;
    } else if (ev.extremo === 'LEFT') {
      duenoIzq = ev.jugadorId;
    } else if (ev.extremo === 'RIGHT') {
      duenoDer = ev.jugadorId;
    }
  }

  return { LEFT: duenoIzq, RIGHT: duenoDer };
}

/**
 * Resume las señales públicas activas del compañero para proteger su pinta recién abierta
 * y su iniciativa cuando es Mano, sin mezclarlas con pintas viejas de turnos lejanos.
 */
function calcularContextoCompanero(memoria, roles, rolMano) {
  const companero = roles && roles.companero;
  const rivalSiguiente = roles && roles.rivalSiguiente;
  const rivalAnterior = roles && roles.rivalAnterior;
  const duenoExtremos = resolverDuenoExtremos(memoria);
  const extremos = (memoria && memoria.tablero && memoria.tablero.extremos) || {
    leftValue: null,
    rightValue: null
  };

  const companeroEsMano = Boolean(
    companero && rolMano && rolMano.salidorId && rolMano.salidorId === companero.id
  );
  const ultimaPintaCompanero = obtenerUltimaPintaAbiertaPor(memoria, companero);

  const pintasActivasCompanero = [];
  const pintasActivasRivales = [];
  const esRival = (pid) =>
    Boolean(pid && ((rivalSiguiente && pid === rivalSiguiente.id) || (rivalAnterior && pid === rivalAnterior.id)));

  if (extremos.leftValue !== null && extremos.leftValue !== undefined) {
    if (companero && duenoExtremos.LEFT === companero.id) {
      pintasActivasCompanero.push(extremos.leftValue);
    } else if (esRival(duenoExtremos.LEFT)) {
      pintasActivasRivales.push(extremos.leftValue);
    }
  }

  if (extremos.rightValue !== null && extremos.rightValue !== undefined) {
    if (companero && duenoExtremos.RIGHT === companero.id) {
      if (!pintasActivasCompanero.includes(extremos.rightValue)) {
        pintasActivasCompanero.push(extremos.rightValue);
      }
    } else if (esRival(duenoExtremos.RIGHT)) {
      if (!pintasActivasRivales.includes(extremos.rightValue)) {
        pintasActivasRivales.push(extremos.rightValue);
      }
    }
  }

  return {
    duenoExtremos,
    companeroEsMano,
    ultimaPintaCompanero,
    pintasActivasCompanero,
    pintasActivasRivales
  };
}

/**
 * Lista todas las jugadas legales respetando:
 * - Tablero vacío: solo 'CENTER' y [6|6] obligatorio si requireDoubleSix === true.
 * - Tablero activo: coincidencia numérica con leftValue/rightValue y prohibido doble sobre doble.
 */
function listarJugadasLegalesLocal(mano, tablero, opciones = {}) {
  const jugadas = [];
  const requireDoubleSix = Boolean(opciones.requireDoubleSix);

  if (tablero.totalFichasEnMesa === 0) {
    for (let i = 0; i < mano.length; i++) {
      const tile = mano[i];
      if (requireDoubleSix && !(tile.left === 6 && tile.right === 6)) {
        continue;
      }
      jugadas.push({
        tile: { left: tile.left, right: tile.right },
        extreme: 'CENTER',
        conectaPinta: null,
        nuevaPunta: esDoble(tile) ? tile.left : null,
        extremosResultantes: { leftValue: tile.left, rightValue: tile.right }
      });
    }
    return jugadas;
  }

  const { leftValue, rightValue } = tablero.extremos;
  const ultimoIzq = tablero.ultimoEnExtremo ? tablero.ultimoEnExtremo.LEFT : null;
  const ultimoDer = tablero.ultimoEnExtremo ? tablero.ultimoEnExtremo.RIGHT : null;

  for (let i = 0; i < mano.length; i++) {
    const tile = mano[i];
    const doble = esDoble(tile);

    // Evaluar extremo izquierdo
    if (tile.left === leftValue || tile.right === leftValue) {
      const bloqueadoDobleSobreDoble = doble && ultimoIzq && esDoble(ultimoIzq);
      if (!bloqueadoDobleSobreDoble) {
        const nuevaIzq = tile.left === leftValue ? tile.right : tile.left;
        jugadas.push({
          tile: { left: tile.left, right: tile.right },
          extreme: 'LEFT',
          conectaPinta: leftValue,
          nuevaPunta: nuevaIzq,
          extremosResultantes: { leftValue: nuevaIzq, rightValue }
        });
      }
    }

    // Evaluar extremo derecho
    if (tile.left === rightValue || tile.right === rightValue) {
      const bloqueadoDobleSobreDoble = doble && ultimoDer && esDoble(ultimoDer);
      if (!bloqueadoDobleSobreDoble) {
        const nuevaDer = tile.left === rightValue ? tile.right : tile.left;
        jugadas.push({
          tile: { left: tile.left, right: tile.right },
          extreme: 'RIGHT',
          conectaPinta: rightValue,
          nuevaPunta: nuevaDer,
          extremosResultantes: { leftValue, rightValue: nuevaDer }
        });
      }
    }
  }

  return jugadas;
}

/**
 * Cuando ambos extremos tienen el mismo valor, jugar la misma ficha por LEFT o RIGHT
 * es tácticamente idéntico. Deduplica eligiendo el lado con menos fichas (equilibrio visual).
 */
function deduplicarJugadasEspejo(jugadasLegales, tablero) {
  if (tablero.totalFichasEnMesa === 0) {
    return [...jugadasLegales];
  }

  const { leftValue, rightValue } = tablero.extremos;
  if (leftValue !== rightValue) {
    return [...jugadasLegales];
  }

  const conteoIzq = tablero.conteoLados ? tablero.conteoLados.LEFT : 0;
  const conteoDer = tablero.conteoLados ? tablero.conteoLados.RIGHT : 0;
  const ladoPreferido = conteoIzq <= conteoDer ? 'LEFT' : 'RIGHT';

  const porClave = new Map();
  for (let i = 0; i < jugadasLegales.length; i++) {
    const jugada = jugadasLegales[i];
    const clave = claveFicha(jugada.tile);
    const existente = porClave.get(clave);
    if (!existente || jugada.extreme === ladoPreferido) {
      porClave.set(clave, jugada);
    }
  }

  return Array.from(porClave.values());
}

/**
 * Obtiene la bolsa exacta de fichas ocultas (28 - mesa - manoBot).
 */
function calcularFichasOcultas(memoria, manoBot, fichaAdicionalExcluida = null) {
  const vistas = new Set(memoria.tablero.clavesJugadas);
  for (let i = 0; i < manoBot.length; i++) {
    vistas.add(claveFicha(manoBot[i]));
  }
  if (fichaAdicionalExcluida) {
    vistas.add(claveFicha(fichaAdicionalExcluida));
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

function jugadorFallaPintaConfirmada(registroJugador, pinta, pintasMuertas) {
  if (pintasMuertas.includes(pinta)) return true;
  return registroJugador.fallasConfirmadas.includes(pinta);
}

function jugadorFallaPintaCapaA(registroJugador, pinta, pintasMuertas, creencias = null) {
  if (jugadorFallaPintaConfirmada(registroJugador, pinta, pintasMuertas)) {
    return true;
  }
  if (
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

/**
 * Calcula el balance exacto de puntos del mazo doble-6 (168 = mesa + mi mano + ocultos).
 */
function calcularBalancePuntos(memoria, manoBot, fichasOcultas) {
  const jugadas = Array.isArray(memoria && memoria.tablero && memoria.tablero.fichasJugadas)
    ? memoria.tablero.fichasJugadas
    : [];

  let pipsEnMesa = 0;
  for (let i = 0; i < jugadas.length; i++) {
    pipsEnMesa += sumarPips(jugadas[i]);
  }

  let pipsMiMano = 0;
  for (let i = 0; i < manoBot.length; i++) {
    pipsMiMano += sumarPips(manoBot[i]);
  }

  let pipsOcultos = 0;
  for (let i = 0; i < fichasOcultas.length; i++) {
    pipsOcultos += sumarPips(fichasOcultas[i]);
  }

  const pipsOcultosFormula = TOTAL_PIPS_MAZO - pipsEnMesa - pipsMiMano;
  return {
    totalMazo: TOTAL_PIPS_MAZO,
    pipsEnMesa,
    pipsMiMano,
    pipsOcultos,
    pipsRestantesSinJugar: TOTAL_PIPS_MAZO - pipsEnMesa,
    consistente: pipsOcultos === pipsOcultosFormula
  };
}

/**
 * Calcula las cotas exactas [minPipsCompanero, maxPipsCompanero] respetando simultáneamente
 * fallas 100% confirmadas, pintas muertas, tabla de descartes Capa A y cupos exactos de los
 * 3 jugadores ajenos.
 *
 * - Para <= 9 fichas ocultas (hasta ~3 fichas por jugador): enumeración exacta acotada.
 * - Si supera el umbral o se trunca: cota superior/inferior conservadora basada en
 *   `capaA.dominiosPorClave` (cero falsos positivos para `tranca100Segura`).
 */
function calcularCotasPipsCompaneroCapaA(
  fichasOcultas,
  companero,
  rivalSiguiente,
  rivalAnterior,
  pintasMuertasTras,
  pesosPorJugador = null,
  opciones = {}
) {
  const combinarFallas = (jugador) => {
    const lista = [...(jugador.fallasConfirmadas || [])];
    const emisorElegible =
      opciones.interpretarSenalRapida === true &&
      (typeof jugador.nivelBot === 'number'
        ? esBotElegibleSenalRapida(jugador.nivelBot, false, true)
        : true);
    if (emisorElegible && Array.isArray(jugador.fallasSenalRapida)) {
      for (let i = 0; i < jugador.fallasSenalRapida.length; i++) {
        const p = jugador.fallasSenalRapida[i];
        if (!lista.includes(p)) {
          lista.push(p);
        }
      }
    }
    return lista;
  };

  const otros = [
    {
      id: companero.id,
      fichasEnMano: companero.fichasEnMano,
      fallasConfirmadas: combinarFallas(companero)
    },
    {
      id: rivalSiguiente.id,
      fichasEnMano: rivalSiguiente.fichasEnMano,
      fallasConfirmadas: combinarFallas(rivalSiguiente)
    },
    {
      id: rivalAnterior.id,
      fichasEnMano: rivalAnterior.fichasEnMano,
      fallasConfirmadas: combinarFallas(rivalAnterior)
    }
  ];

  const capaA = deducirCapaExacta(fichasOcultas, otros, {
    pintasMuertas: pintasMuertasTras
  });

  if (!capaA.consistente) {
    return {
      ok: false,
      exacto: false,
      metodo: 'inconsistente',
      motivoInseguridad: 'restricciones_no_acotables'
    };
  }

  const nFichas = fichasOcultas.length;
  const maxFichasExacto = Math.max(
    1,
    Number(opciones.maxFichasOcultasExacto) || TRANCA_EXACTA_DEFECTO.maxFichasOcultasExacto
  );
  const maxNodosExacto = Math.max(
    100,
    Number(opciones.maxNodosExacto) || TRANCA_EXACTA_DEFECTO.maxNodosExacto
  );
  const maxMundosExacto = Math.max(
    10,
    Number(opciones.maxMundosExacto) || TRANCA_EXACTA_DEFECTO.maxMundosExacto
  );

  // Caso 1: Enumeración exacta acotada respetando los 3 cupos simultáneamente
  if (nFichas <= maxFichasExacto) {
    const ids = [companero.id, rivalSiguiente.id, rivalAnterior.id];
    const cupos = {
      [companero.id]: companero.fichasEnMano,
      [rivalSiguiente.id]: rivalSiguiente.fichasEnMano,
      [rivalAnterior.id]: rivalAnterior.fichasEnMano
    };

    const orden = [];
    for (let t = 0; t < nFichas; t++) {
      const f = fichasOcultas[t];
      const clave = claveFicha(f);
      const permitidos = Array.isArray(capaA.dominiosPorClave[clave])
        ? capaA.dominiosPorClave[clave]
        : [];
      orden.push({
        ficha: f,
        clave,
        pips: sumarPips(f),
        permitidos
      });
    }
    orden.sort((a, b) => a.permitidos.length - b.permitidos.length);

    const sufijos = new Array(nFichas + 1);
    sufijos[nFichas] = {};
    for (let i = 0; i < ids.length; i++) {
      sufijos[nFichas][ids[i]] = 0;
    }
    for (let idx = nFichas - 1; idx >= 0; idx--) {
      const prev = sufijos[idx + 1];
      const actual = {};
      for (let i = 0; i < ids.length; i++) {
        const id = ids[i];
        actual[id] = prev[id] + (orden[idx].permitidos.includes(id) ? 1 : 0);
      }
      sufijos[idx] = actual;
    }

    const obtenerPeso = (id, clave) => {
      if (!pesosPorJugador || !pesosPorJugador[id]) return 1;
      const w = pesosPorJugador[id][clave];
      return typeof w === 'number' && Number.isFinite(w) && w > 0 ? w : 1;
    };

    let minPipsComp = Infinity;
    let maxPipsComp = -Infinity;
    let sumaPeso = 0;
    let sumaPipsPonderada = 0;
    let mundosValidos = 0;
    let nodos = 0;
    let truncado = false;

    function explorar(indice, pipsCompActual, pesoActual) {
      if (truncado) return;

      if (indice === nFichas) {
        if (mundosValidos >= maxMundosExacto) {
          truncado = true;
          return;
        }
        mundosValidos += 1;
        if (pipsCompActual < minPipsComp) minPipsComp = pipsCompActual;
        if (pipsCompActual > maxPipsComp) maxPipsComp = pipsCompActual;
        const w = Math.max(1e-12, pesoActual);
        sumaPeso += w;
        sumaPipsPonderada += w * pipsCompActual;
        return;
      }

      if (nodos >= maxNodosExacto) {
        truncado = true;
        return;
      }
      nodos += 1;

      const disp = sufijos[indice];
      for (let i = 0; i < ids.length; i++) {
        const id = ids[i];
        if (cupos[id] > disp[id]) {
          return;
        }
      }

      const item = orden[indice];
      for (let i = 0; i < item.permitidos.length; i++) {
        const id = item.permitidos[i];
        if (cupos[id] <= 0) continue;

        cupos[id] -= 1;
        const nextPipsComp = id === companero.id ? pipsCompActual + item.pips : pipsCompActual;
        const nextPeso = pesoActual * obtenerPeso(id, item.clave);
        explorar(indice + 1, nextPipsComp, nextPeso);
        cupos[id] += 1;

        if (truncado) return;
      }
    }

    explorar(0, 0, 1);

    if (!truncado) {
      if (mundosValidos === 0) {
        return {
          ok: false,
          exacto: true,
          metodo: 'sin_reparto_valido',
          motivoInseguridad: 'restricciones_no_acotables'
        };
      }
      const esperado = sumaPeso > 0
        ? sumaPipsPonderada / sumaPeso
        : (minPipsComp + maxPipsComp) / 2;
      return {
        ok: true,
        exacto: true,
        metodo: 'exacto_capa_a',
        minPipsCompanero: minPipsComp,
        maxPipsCompanero: maxPipsComp,
        pipsCompaneroEsperado: Number(esperado.toFixed(2)),
        mundosValidos
      };
    }
  }

  // Caso 2: Cota conservadora (sound) apoyada en dominiosPorClave de Capa A
  const obligatoriasCompanero = [];
  const posiblesCompanero = [];

  for (let i = 0; i < nFichas; i++) {
    const f = fichasOcultas[i];
    const dom = capaA.dominiosPorClave[claveFicha(f)] || [];
    if (dom.length === 1 && dom[0] === companero.id) {
      obligatoriasCompanero.push(f);
    } else if (dom.includes(companero.id)) {
      posiblesCompanero.push(f);
    }
  }

  const nComp = companero.fichasEnMano;
  if (
    obligatoriasCompanero.length > nComp ||
    obligatoriasCompanero.length + posiblesCompanero.length < nComp
  ) {
    return {
      ok: false,
      exacto: false,
      metodo: 'inconsistente',
      motivoInseguridad: 'restricciones_no_acotables'
    };
  }

  const faltantesCompanero = nComp - obligatoriasCompanero.length;
  let pipsObligatorias = 0;
  for (let i = 0; i < obligatoriasCompanero.length; i++) {
    pipsObligatorias += sumarPips(obligatoriasCompanero[i]);
  }

  const ordenDesc = posiblesCompanero.slice().sort((a, b) => sumarPips(b) - sumarPips(a));
  let maxExtra = 0;
  for (let i = 0; i < faltantesCompanero; i++) {
    maxExtra += sumarPips(ordenDesc[i]);
  }

  let minExtra = 0;
  for (let i = ordenDesc.length - faltantesCompanero; i < ordenDesc.length; i++) {
    minExtra += sumarPips(ordenDesc[i]);
  }

  const maxPipsCompanero = pipsObligatorias + maxExtra;
  const minPipsCompanero = pipsObligatorias + minExtra;

  return {
    ok: true,
    exacto: false,
    metodo: 'cota_superior_capa_a',
    minPipsCompanero,
    maxPipsCompanero,
    pipsCompaneroEsperado: Number(((minPipsCompanero + maxPipsCompanero) / 2).toFixed(2)),
    mundosValidos: null
  };
}

function manoTieneJugadaEnExtremos(mano, leftValue, rightValue, ultimoIzq, ultimoDer) {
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

/**
 * Evalúa si una jugada cierra la mesa (tranca) y, en ese caso, si el equipo del bot
 * garantiza la victoria con 100% de certeza matemática en el peor escenario posible.
 *
 * Regla de dominó del repositorio:
 * - Gana la tranca el equipo con ESTRICTAMENTE menos puntos restantes (empate = 0 pts).
 * - Si jugar la ficha vacía la mano (0 fichas restantes), es dominó inmediato (gana siempre).
 */
function evaluarTranca100Segura(jugada, manoBot, memoria, botId, creencias = null) {
  const claveJugada = claveFicha(jugada.tile);
  const manoRestante = [];
  let removida = false;
  for (let i = 0; i < manoBot.length; i++) {
    if (!removida && claveFicha(manoBot[i]) === claveJugada) {
      removida = true;
      continue;
    }
    manoRestante.push(manoBot[i]);
  }

  // Última ficha en mano: es dominó inmediato, nunca una tranca.
  if (manoRestante.length === 0) {
    return {
      cierraMesa: false,
      esDominoInmediato: true,
      tranca100Segura: false,
      tranca100Perdedora: false,
      tipoCierre: 'empty_hand',
      peorCasoNosotros: 0,
      peorCasoRivales: null
    };
  }

  // Simular conteo de pintas y extremos tras colocar la jugada
  const pintasEnMesaTras = { ...memoria.pintasEnMesa };
  pintasEnMesaTras[jugada.tile.left] += 1;
  if (jugada.tile.right !== jugada.tile.left) {
    pintasEnMesaTras[jugada.tile.right] += 1;
  }

  const pintasMuertasTras = [];
  for (let i = 0; i < PINTAS.length; i++) {
    const p = PINTAS[i];
    if (pintasEnMesaTras[p] >= 7) {
      pintasMuertasTras.push(p);
    }
  }

  const { leftValue: newLeft, rightValue: newRight } = jugada.extremosResultantes;
  const ultimoIzqTras = jugada.extreme === 'LEFT' || jugada.extreme === 'CENTER'
    ? jugada.tile
    : memoria.tablero.ultimoEnExtremo.LEFT;
  const ultimoDerTras = jugada.extreme === 'RIGHT' || jugada.extreme === 'CENTER'
    ? jugada.tile
    : memoria.tablero.ultimoEnExtremo.RIGHT;

  const { rivalSiguiente, companero, rivalAnterior } = obtenerRolesRelativos(memoria, botId);

  const esAutoDeadlock = newLeft === newRight && pintasEnMesaTras[newLeft] >= 7;

  let esDeadlockPorFallas = false;
  if (!esAutoDeadlock) {
    const yoTambienSinJugada = !manoTieneJugadaEnExtremos(
      manoRestante,
      newLeft,
      newRight,
      ultimoIzqTras,
      ultimoDerTras
    );
    if (yoTambienSinJugada) {
      let creenciasParaFallas = creencias;
      if (!creenciasParaFallas) {
        const ocultasPre = calcularFichasOcultas(memoria, manoRestante, jugada.tile);
        creenciasParaFallas = deducirCapaExacta(
          ocultasPre,
          [rivalSiguiente, companero, rivalAnterior],
          { pintasMuertas: pintasMuertasTras }
        );
      }
      const todosOtrosFalla = [rivalSiguiente, companero, rivalAnterior].every((j) =>
        jugadorFallaPintaCapaA(j, newLeft, pintasMuertasTras, creenciasParaFallas) &&
        jugadorFallaPintaCapaA(j, newRight, pintasMuertasTras, creenciasParaFallas)
      );
      esDeadlockPorFallas = todosOtrosFalla;
    }
  }

  if (!esAutoDeadlock && !esDeadlockPorFallas) {
    return {
      cierraMesa: false,
      esDominoInmediato: false,
      tranca100Segura: false,
      tranca100Perdedora: false,
      tipoCierre: null,
      peorCasoNosotros: null,
      peorCasoRivales: null
    };
  }

  const tipoCierre = esAutoDeadlock ? 'auto_deadlock' : 'deadlock_fallas_confirmadas';

  // Calcular cota exacta de peor y mejor caso sobre las fichas ocultas respetando Capa A
  const fichasOcultas = calcularFichasOcultas(memoria, manoRestante, jugada.tile);
  const nComp = companero.fichasEnMano;
  const nRivales = rivalSiguiente.fichasEnMano + rivalAnterior.fichasEnMano;

  let misPipsRestantes = 0;
  for (let i = 0; i < manoRestante.length; i++) {
    misPipsRestantes += sumarPips(manoRestante[i]);
  }

  if (nComp + nRivales !== fichasOcultas.length) {
    return {
      cierraMesa: true,
      esDominoInmediato: false,
      tranca100Segura: false,
      tranca100Perdedora: false,
      tipoCierre,
      peorCasoNosotros: null,
      peorCasoRivales: null,
      motivoInseguridad: 'conteo_ocultas_inconsistente'
    };
  }

  let totalPipsOcultas = 0;
  for (let i = 0; i < fichasOcultas.length; i++) {
    totalPipsOcultas += sumarPips(fichasOcultas[i]);
  }

  const pesosPorJugador = creencias && creencias.pesosPorJugador ? creencias.pesosPorJugador : null;
  const cotas = calcularCotasPipsCompaneroCapaA(
    fichasOcultas,
    companero,
    rivalSiguiente,
    rivalAnterior,
    pintasMuertasTras,
    pesosPorJugador,
    {
      interpretarSenalRapida: Boolean(creencias && creencias.interpretarSenalRapida)
    }
  );

  if (!cotas.ok) {
    return {
      cierraMesa: true,
      esDominoInmediato: false,
      tranca100Segura: false,
      tranca100Perdedora: false,
      tipoCierre,
      peorCasoNosotros: null,
      peorCasoRivales: null,
      motivoInseguridad: cotas.motivoInseguridad || 'restricciones_no_acotables'
    };
  }

  const maxPipsCompanero = cotas.maxPipsCompanero;
  const minPipsCompanero = cotas.minPipsCompanero;
  const peorCasoNosotros = misPipsRestantes + maxPipsCompanero;
  const peorCasoRivales = totalPipsOcultas - maxPipsCompanero;
  const mejorCasoNosotros = misPipsRestantes + minPipsCompanero;
  const mejorCasoRivales = totalPipsOcultas - minPipsCompanero;
  const tranca100Segura = peorCasoNosotros < peorCasoRivales;
  const tranca100Perdedora = mejorCasoNosotros >= mejorCasoRivales;
  const difEsperadaTranca = Number(
    ((totalPipsOcultas - cotas.pipsCompaneroEsperado) - (misPipsRestantes + cotas.pipsCompaneroEsperado)).toFixed(2)
  );

  return {
    cierraMesa: true,
    esDominoInmediato: false,
    tranca100Segura,
    tranca100Perdedora,
    tipoCierre,
    peorCasoNosotros,
    peorCasoRivales,
    mejorCasoNosotros,
    mejorCasoRivales,
    difEsperadaTranca,
    metodoCotaTranca: cotas.metodo,
    misPipsRestantes,
    minPipsCompanero,
    maxPipsCompanero,
    totalPipsOcultas
  };
}

/**
 * Regla estricta de tranca: descarta jugadas que cierren la mesa sin 100% de certeza
 * de victoria, siempre y cuando exista al menos una jugada alternativa segura.
 */
function filtrarTrancasNoSeguras(jugadasUnicas, manoBot, memoria, botId, creencias = null) {
  const evaluadas = [];
  const seguras = [];
  const vetadas = [];

  for (let i = 0; i < jugadasUnicas.length; i++) {
    const jugada = jugadasUnicas[i];
    const evalTranca = evaluarTranca100Segura(jugada, manoBot, memoria, botId, creencias);
    const enriquecida = {
      ...jugada,
      evaluacionTranca: evalTranca
    };
    evaluadas.push(enriquecida);

    if (evalTranca.cierraMesa && !evalTranca.tranca100Segura && !evalTranca.esDominoInmediato) {
      vetadas.push(enriquecida);
    } else {
      seguras.push(enriquecida);
    }
  }

  // Si TODAS las jugadas legales cierran sin certeza, es forzado conservarlas.
  if (seguras.length === 0) {
    return {
      candidatas: evaluadas,
      vetadas: [],
      trancaForzada: evaluadas.length > 0
    };
  }

  return {
    candidatas: seguras,
    vetadas,
    trancaForzada: false
  };
}

/**
 * Tracker limpio de Presión sobre 168 pips y Riesgo de Tranca en Tiempo Real.
 * Solo consume `memoria` pública, `manoBot`, `fichasOcultas`, `roles` y `creencias`.
 * Jamás lee manos ocultas reales.
 */
function calcularPresionPuntos(
  memoria,
  manoBot,
  fichasOcultas,
  roles,
  creencias,
  balancePuntos = null,
  marcador = null
) {
  const balance = balancePuntos || calcularBalancePuntos(memoria, manoBot || [], fichasOcultas || []);
  const otros = [roles.rivalSiguiente, roles.companero, roles.rivalAnterior].filter(Boolean);
  const otrosIds = otros.map((j) => j.id);
  const totalFichasOcultas = Array.isArray(fichasOcultas) ? fichasOcultas.length : 0;

  const pipsConfirmados100PorJugador = {};
  const pipsEsperadosPorJugador = {};
  const duenoConfirmadoPorClave = {};

  for (let i = 0; i < otrosIds.length; i++) {
    pipsConfirmados100PorJugador[otrosIds[i]] = 0;
    pipsEsperadosPorJugador[otrosIds[i]] = 0;
  }

  if (creencias && creencias.fichasDetectadas100) {
    for (let i = 0; i < otrosIds.length; i++) {
      const id = otrosIds[i];
      const lista = creencias.fichasDetectadas100[id];
      if (!Array.isArray(lista)) continue;
      for (let k = 0; k < lista.length; k++) {
        const f = lista[k];
        pipsConfirmados100PorJugador[id] += sumarPips(f);
        duenoConfirmadoPorClave[claveFicha(f)] = id;
      }
    }
  }

  const probPorFicha = (creencias && creencias.probabilidadPorFicha) || {};
  const totalCuposOtros = otros.reduce((acc, j) => acc + Math.max(0, Number(j.fichasEnMano) || 0), 0);

  const compId = roles.companero ? roles.companero.id : null;
  const rivSigId = roles.rivalSiguiente ? roles.rivalSiguiente.id : null;
  const rivAntId = roles.rivalAnterior ? roles.rivalAnterior.id : null;

  const fichasPesadasOcultas = [];
  let totalPipsPesadosOcultos = 0;
  let pipsPesadosEsperadosRivales = 0;
  let pipsPesadosEsperadosCompanero = 0;
  let pipsPesadosConfirmadosRivales = 0;
  let pipsPesadosConfirmadosCompanero = 0;

  for (let t = 0; t < totalFichasOcultas; t++) {
    const f = fichasOcultas[t];
    const clave = claveFicha(f);
    const pips = sumarPips(f);
    const distCruda = probPorFicha[clave] || null;
    const dist = {};

    let sumaDist = 0;
    if (distCruda) {
      for (let i = 0; i < otrosIds.length; i++) {
        const id = otrosIds[i];
        const v = Number(distCruda[id]);
        if (Number.isFinite(v) && v > 0) {
          dist[id] = v;
          sumaDist += v;
        } else {
          dist[id] = 0;
        }
      }
    }

    if (sumaDist > 0) {
      for (let i = 0; i < otrosIds.length; i++) {
        const id = otrosIds[i];
        const probNorm = dist[id] / sumaDist;
        pipsEsperadosPorJugador[id] += pips * probNorm;
        dist[id] = probNorm;
      }
    } else if (totalCuposOtros > 0) {
      for (let i = 0; i < otros.length; i++) {
        const j = otros[i];
        const probNorm = Math.max(0, Number(j.fichasEnMano) || 0) / totalCuposOtros;
        pipsEsperadosPorJugador[j.id] += pips * probNorm;
        dist[j.id] = probNorm;
      }
    }

    if (pips >= UMBRAL_FICHA_PESADA_PIPS) {
      totalPipsPesadosOcultos += pips;
      const probCompanero = Number((compId ? (dist[compId] || 0) : 0).toFixed(3));
      const probRivalesRaw = (rivSigId ? (dist[rivSigId] || 0) : 0) + (rivAntId ? (dist[rivAntId] || 0) : 0);
      const probRivales = Number(probRivalesRaw.toFixed(3));
      const duenoConfirmado100 = duenoConfirmadoPorClave[clave] || null;
      const esRivalConfirmado = Boolean(
        duenoConfirmado100 && (duenoConfirmado100 === rivSigId || duenoConfirmado100 === rivAntId)
      );
      const esCompConfirmado = Boolean(duenoConfirmado100 && duenoConfirmado100 === compId);
      const atrapadaEnRival = esRivalConfirmado || probRivales >= 0.65;

      pipsPesadosEsperadosRivales += pips * probRivalesRaw;
      pipsPesadosEsperadosCompanero += pips * (compId ? (dist[compId] || 0) : 0);
      if (esRivalConfirmado) {
        pipsPesadosConfirmadosRivales += pips;
      } else if (esCompConfirmado) {
        pipsPesadosConfirmadosCompanero += pips;
      }

      fichasPesadasOcultas.push({
        ficha: { left: f.left, right: f.right },
        clave,
        pips,
        esDoble: esDoble(f),
        probRivales,
        probCompanero,
        duenoConfirmado100,
        atrapadaEnRival
      });
    }
  }

  fichasPesadasOcultas.sort((a, b) => b.pips - a.pips);

  for (let i = 0; i < otrosIds.length; i++) {
    const id = otrosIds[i];
    pipsEsperadosPorJugador[id] = Number(pipsEsperadosPorJugador[id].toFixed(2));
  }

  const pipsEsperadosCompanero = compId ? pipsEsperadosPorJugador[compId] : 0;
  const pipsEsperadosRivales = Number(
    ((rivSigId ? pipsEsperadosPorJugador[rivSigId] : 0) +
     (rivAntId ? pipsEsperadosPorJugador[rivAntId] : 0)).toFixed(2)
  );
  const pipsEsperadosNosotros = Number((balance.pipsMiMano + pipsEsperadosCompanero).toFixed(2));
  const diferencialEsperadoTranca = Number((pipsEsperadosRivales - pipsEsperadosNosotros).toFixed(2));

  const pintasCriticas = [];
  const inv = (memoria && memoria.inventarioPintas) || {};
  for (let pIdx = 0; pIdx < PINTAS.length; pIdx++) {
    const p = PINTAS[pIdx];
    const faltantes = Number(inv[p]);
    if (Number.isFinite(faltantes) && faltantes > 0 && faltantes <= 2) {
      pintasCriticas.push(p);
    }
  }

  const extremos = (memoria && memoria.tablero && memoria.tablero.extremos) || {
    leftValue: null,
    rightValue: null
  };
  const pasesConsecutivos = (memoria && memoria.meta && Number(memoria.meta.pasesConsecutivos)) || 0;
  const extremoIzqCritico = extremos.leftValue !== null && pintasCriticas.includes(extremos.leftValue);
  const extremoDerCritico = extremos.rightValue !== null && pintasCriticas.includes(extremos.rightValue);

  let riesgoTrancaActual = 'BAJO';
  if (
    pasesConsecutivos >= 2 ||
    (extremoIzqCritico && extremoDerCritico) ||
    pintasCriticas.length >= 4
  ) {
    riesgoTrancaActual = 'ALTO';
  } else if (
    pasesConsecutivos >= 1 ||
    extremoIzqCritico ||
    extremoDerCritico ||
    pintasCriticas.length >= 2
  ) {
    riesgoTrancaActual = 'MEDIO';
  }

  let posturaTranca = 'NEUTRAL';
  if (diferencialEsperadoTranca >= 6 && (riesgoTrancaActual !== 'BAJO' || balance.pipsEnMesa >= 60)) {
    posturaTranca = 'BUSCAR_TRANCA';
  } else if (diferencialEsperadoTranca <= -6) {
    posturaTranca = 'EVITAR_TRANCA';
  }

  const meta = (marcador && Number(marcador.meta)) || (memoria && memoria.meta && Number(memoria.meta.metaPuntos)) || 100;
  const puntosNosotros = marcador ? (Number(marcador.nosotros) || 0) : 0;
  const puntosRivales = marcador ? (Number(marcador.rivales) || 0) : 0;
  const puntosFaltantesNosotros = Math.max(0, meta - puntosNosotros);
  const puntosFaltantesRivales = Math.max(0, meta - puntosRivales);
  const cierrePotencialNosotros100 =
    diferencialEsperadoTranca > 0 && pipsEsperadosRivales >= puntosFaltantesNosotros;
  const riesgoCierreRivales100 =
    diferencialEsperadoTranca < 0 && pipsEsperadosNosotros >= puntosFaltantesRivales;

  return {
    totalMazo: TOTAL_PIPS_MAZO,
    pipsEnMesa: balance.pipsEnMesa,
    pipsMiMano: balance.pipsMiMano,
    pipsOcultos: balance.pipsOcultos,
    consistente: Boolean(balance.consistente),
    porcentajePipsJugados: Number(((balance.pipsEnMesa / TOTAL_PIPS_MAZO) * 100).toFixed(1)),
    pipsConfirmados100PorJugador,
    pipsEsperadosPorJugador,
    pipsEsperadosCompanero,
    pipsEsperadosNosotros,
    pipsEsperadosRivales,
    diferencialEsperadoTranca,
    umbralFichaPesadaPips: UMBRAL_FICHA_PESADA_PIPS,
    totalPipsPesadosOcultos,
    pipsPesadosEsperadosRivales: Number(pipsPesadosEsperadosRivales.toFixed(2)),
    pipsPesadosEsperadosCompanero: Number(pipsPesadosEsperadosCompanero.toFixed(2)),
    pipsPesadosConfirmadosRivales,
    pipsPesadosConfirmadosCompanero,
    fichasPesadasOcultas,
    pintasCriticas,
    riesgoTrancaActual,
    posturaTranca,
    marcadorObjetivo: {
      meta,
      puntosFaltantesNosotros,
      puntosFaltantesRivales,
      cierrePotencialNosotros100,
      riesgoCierreRivales100
    }
  };
}

/**
 * Construye el contexto privado completo para el turno del bot o del humano (Coach).
 */
function construirContextoBot(memoria, botId, manoBot, opciones = {}) {
  const roles = obtenerRolesRelativos(memoria, botId);
  const misPintasEnMano = contarPintasEnMano(manoBot);

  const oxigenoOculto = {};
  for (let i = 0; i < PINTAS.length; i++) {
    const p = PINTAS[i];
    oxigenoOculto[p] = Math.max(0, memoria.inventarioPintas[p] - misPintasEnMano[p]);
  }

  const fichasOcultas = calcularFichasOcultas(memoria, manoBot);
  const balancePuntos = calcularBalancePuntos(memoria, manoBot, fichasOcultas);
  const nivelBotResuelto = typeof opciones.nivelBot === 'number'
    ? opciones.nivelBot
    : (opciones.creencias && typeof opciones.creencias.nivelBot === 'number'
      ? opciones.creencias.nivelBot
      : (memoria && memoria.meta && typeof memoria.meta.nivelBotsMesa === 'number'
        ? memoria.meta.nivelBotsMesa
        : null));
  const usarSenalRapidaRaw = typeof opciones.usarSenalRapida === 'boolean'
    ? opciones.usarSenalRapida
    : (opciones.creencias && typeof opciones.creencias.usarSenalRapida === 'boolean'
      ? opciones.creencias.usarSenalRapida
      : Boolean(memoria && memoria.meta && memoria.meta.usarSenalRapida === true));
  const usarSenalRapida = resolverUsoSenalRapida(nivelBotResuelto, usarSenalRapidaRaw);

  const creencias = construirModeloCreencias(memoria, botId, manoBot, {
    ...(opciones.creencias || {}),
    nivelBot: typeof opciones.nivelBot === 'number'
      ? opciones.nivelBot
      : (opciones.creencias && opciones.creencias.nivelBot),
    esHumano: typeof opciones.esHumano === 'boolean'
      ? opciones.esHumano
      : (opciones.creencias && opciones.creencias.esHumano),
    usarSenalRapida,
    interpretarSenalRapida: typeof opciones.interpretarSenalRapida === 'boolean'
      ? opciones.interpretarSenalRapida
      : (opciones.creencias && opciones.creencias.interpretarSenalRapida),
    fichasOcultas
  });

  const requireDoubleSix = typeof opciones.requireDoubleSix === 'boolean'
    ? opciones.requireDoubleSix
    : memoria.meta.requireDoubleSix;

  const jugadasLegales = listarJugadasLegalesLocal(manoBot, memoria.tablero, { requireDoubleSix });
  const jugadasUnicas = deduplicarJugadasEspejo(jugadasLegales, memoria.tablero);
  const { candidatas, vetadas, trancaForzada } = filtrarTrancasNoSeguras(
    jugadasUnicas,
    manoBot,
    memoria,
    botId,
    creencias
  );

  const rolMano = calcularRolMano(memoria, botId, roles);
  const alertaRivalUnaFicha = calcularAlertaRivalUnaFicha(memoria, roles);
  const contextoCompanero = calcularContextoCompanero(memoria, roles, rolMano);

  // Enriquecer cada candidata con señales 100% confirmadas (Capa A: fallas confirmadas + extendidas)
  const candidatasEnriquecidas = candidatas.map((cand) => {
    const { leftValue: newLeft, rightValue: newRight } = cand.extremosResultantes;
    const pintasEnMesaTras = { ...memoria.pintasEnMesa };
    pintasEnMesaTras[cand.tile.left] += 1;
    if (cand.tile.right !== cand.tile.left) {
      pintasEnMesaTras[cand.tile.right] += 1;
    }
    const pintasMuertasTras = PINTAS.filter((p) => pintasEnMesaTras[p] >= 7);

    const pinchaRivalSiguiente =
      jugadorFallaPintaCapaA(roles.rivalSiguiente, newLeft, pintasMuertasTras, creencias) &&
      jugadorFallaPintaCapaA(roles.rivalSiguiente, newRight, pintasMuertasTras, creencias);

    const presionaRivalSiguiente =
      cand.nuevaPunta !== null &&
      jugadorFallaPintaCapaA(roles.rivalSiguiente, cand.nuevaPunta, pintasMuertasTras, creencias);

    const afectaCompanero =
      cand.nuevaPunta !== null &&
      jugadorFallaPintaCapaA(roles.companero, cand.nuevaPunta, pintasMuertasTras, creencias);

    const apoyaCompanero =
      cand.nuevaPunta !== null &&
      roles.companero.pintasAbiertas.includes(cand.nuevaPunta);

    const otroLado = cand.extreme === 'LEFT' ? 'RIGHT' : (cand.extreme === 'RIGHT' ? 'LEFT' : null);
    const duenoExtremoJugado = cand.extreme === 'LEFT' || cand.extreme === 'RIGHT'
      ? contextoCompanero.duenoExtremos[cand.extreme]
      : null;
    const duenoOtroExtremo = otroLado ? contextoCompanero.duenoExtremos[otroLado] : null;
    const esCuadre = cand.extreme !== 'CENTER' && newLeft !== null && newLeft === newRight;

    const mataPintaActivaCompanero = Boolean(
      cand.extreme !== 'CENTER' &&
      duenoExtremoJugado === roles.companero.id &&
      cand.nuevaPunta !== cand.conectaPinta
    );

    const cuadraAPintaCompanero = Boolean(
      esCuadre &&
      !afectaCompanero &&
      !mataPintaActivaCompanero &&
      (
        duenoOtroExtremo === roles.companero.id ||
        (cand.nuevaPunta !== null && cand.nuevaPunta === contextoCompanero.ultimaPintaCompanero)
      )
    );

    const cuadraMatandoPintaCompanero = Boolean(esCuadre && mataPintaActivaCompanero);

    const cortaPintaActivaRival = Boolean(
      cand.extreme !== 'CENTER' &&
      cand.conectaPinta !== null &&
      cand.nuevaPunta !== cand.conectaPinta &&
      !mataPintaActivaCompanero &&
      (duenoExtremoJugado === roles.rivalSiguiente.id || duenoExtremoJugado === roles.rivalAnterior.id)
    );

    return {
      ...cand,
      pinchaRivalSiguiente,
      presionaRivalSiguiente,
      afectaCompanero,
      apoyaCompanero,
      esCuadre,
      mataPintaActivaCompanero,
      cuadraAPintaCompanero,
      cuadraMatandoPintaCompanero,
      cortaPintaActivaRival
    };
  });

  const equipoPropio = roles.yo.equipo;
  const equipoRival = equipoPropio === 'A' ? 'B' : 'A';
  const marcadorPropio = memoria.meta.marcador[equipoPropio] || 0;
  const marcadorRival = memoria.meta.marcador[equipoRival] || 0;
  const marcadorObj = {
    nosotros: marcadorPropio,
    rivales: marcadorRival,
    meta: memoria.meta.metaPuntos
  };
  const presionPuntos = calcularPresionPuntos(
    memoria,
    manoBot,
    fichasOcultas,
    roles,
    creencias,
    balancePuntos,
    marcadorObj
  );

  return {
    botId,
    mano: manoBot.map((f) => ({ left: f.left, right: f.right })),
    roles,
    rolMano,
    alertaRivalUnaFicha,
    contextoCompanero,
    creencias,
    balancePuntos,
    presionPuntos,
    marcador: marcadorObj,
    misPintasEnMano,
    oxigenoPublico: { ...memoria.inventarioPintas },
    oxigenoOculto,
    pintasMuertas: [...memoria.pintasMuertas],
    fichasOcultas,
    jugadasLegales,
    jugadasUnicas,
    candidatas: candidatasEnriquecidas,
    vetadasTranca: vetadas,
    trancaForzada,
    esTableroVacio: memoria.tablero.totalFichasEnMesa === 0,
    requireDoubleSix,
    usarSenalRapida,
    memoria
  };
}

module.exports = {
  TOTAL_PIPS_MAZO,
  UMBRAL_FICHA_PESADA_PIPS,
  contarPintasEnMano,
  obtenerRolesRelativos,
  calcularRolMano,
  calcularAlertaRivalUnaFicha,
  resolverDuenoExtremos,
  calcularContextoCompanero,
  calcularBalancePuntos,
  calcularPresionPuntos,
  calcularCotasPipsCompaneroCapaA,
  listarJugadasLegalesLocal,
  deduplicarJugadasEspejo,
  calcularFichasOcultas,
  evaluarTranca100Segura,
  filtrarTrancasNoSeguras,
  construirContextoBot
};
