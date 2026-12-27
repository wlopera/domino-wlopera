'use strict';

/**
 * MonteCarlo — Simulador acotado en backend (Node.js puro) para Nivel 2 y Nivel 3.
 *
 * Invariantes:
 * - Reparto restringido exclusivamente por fallasConfirmadas (determinizador.js).
 * - Playouts guiados por heurística rápida Nivel 1 (sin azar ciego).
 * - Protección de bucles y Event Loop: maxTurnosPlayout (<= 60), cesión con setImmediate
 *   cada lote y timeout global duro con retorno parcial seguro o fallback.
 * - Puntuación fiel al dominó por parejas del repositorio: {0,2} vs {1,3};
 *   en tranca gana estrictamente el equipo con menos pips (empate = 0).
 */

const { esDoble, sumarPips, claveFicha } = require('./memoriaPublica');
const { listarJugadasLegalesLocal, resolverDuenoExtremos } = require('./contextoBot');
const { generarDeterminizacion } = require('./determinizador');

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

/**
 * Política rápida para playouts (inspirada en Nivel 1 con cooperación ligera:
 * dobles, pips, respaldo en mano, protección de fallas del compañero, alerta de
 * rival a 1 ficha y evasión de auto-trancas perdedoras evidentes).
 * Ejecuta en microsegundos sin asignar objetos pesados.
 */
function elegirJugadaPlayoutRapida(mano, tablero, fallasRivalSiguiente, infoCooperativa = null) {
  const legales = listarJugadasLegalesLocal(mano, tablero, { requireDoubleSix: false });
  if (legales.length === 0) return null;
  if (legales.length === 1) return legales[0];

  // Contar pintas propias y pips totales una sola vez
  const conteo = [0, 0, 0, 0, 0, 0, 0];
  let pipsTotalesMano = 0;
  for (let i = 0; i < mano.length; i++) {
    const f = mano[i];
    conteo[f.left] += 1;
    if (f.right !== f.left) {
      conteo[f.right] += 1;
    }
    pipsTotalesMano += f.left + f.right;
  }

  const fallasCompanero = infoCooperativa ? infoCooperativa.fallasCompanero : null;
  const pintasCompanero = infoCooperativa ? infoCooperativa.pintasCompanero : null;
  const companeroId = infoCooperativa ? infoCooperativa.companeroId : null;
  const duenoExtremo = infoCooperativa ? infoCooperativa.duenoExtremo : null;
  const fichasRivalSiguiente = infoCooperativa ? infoCooperativa.fichasRivalSiguiente : 7;
  const ultimaPintaRivalSiguiente = infoCooperativa ? infoCooperativa.ultimaPintaRivalSiguiente : null;
  const pintasEnMesa = infoCooperativa ? infoCooperativa.pintasEnMesa : null;
  const rivalA1Ficha = fichasRivalSiguiente === 1;

  let mejor = legales[0];
  let mejorScore = -Infinity;

  for (let i = 0; i < legales.length; i++) {
    const jug = legales[i];
    const t = jug.tile;
    const pipsTile = sumarPips(t);
    const pipsRestantes = pipsTotalesMano - pipsTile;
    let score = pipsTile * (rivalA1Ficha ? 2.1 : 1.5);

    if (esDoble(t)) {
      score += 18 + t.left * 3;
    }

    const { leftValue: newLeft, rightValue: newRight } = jug.extremosResultantes;

    if (jug.nuevaPunta !== null) {
      const respaldo = Math.max(0, conteo[jug.nuevaPunta] - 1);
      score += respaldo * 6;

      if (fallasRivalSiguiente && fallasRivalSiguiente.has(jug.nuevaPunta)) {
        score += 18;
      }

      // Protección de fallas del compañero y respaldo a sus pintas abiertas
      if (fallasCompanero && fallasCompanero.has(jug.nuevaPunta)) {
        score -= 14;
      } else if (pintasCompanero && pintasCompanero.has(jug.nuevaPunta)) {
        score += 7;
      }
    }

    // Pinche doble confirmado al rival siguiente / evitar pinchar al compañero
    const pinchaRival = Boolean(
      fallasRivalSiguiente &&
      fallasRivalSiguiente.has(newLeft) &&
      fallasRivalSiguiente.has(newRight)
    );
    if (pinchaRival) {
      score += rivalA1Ficha ? 26 : 12;
    }
    if (
      fallasCompanero &&
      fallasCompanero.has(newLeft) &&
      fallasCompanero.has(newRight)
    ) {
      score -= 14;
    }

    // Respetar la pinta activa recién puesta por el compañero y premiar cuadrar a su punta
    if (duenoExtremo && companeroId && jug.extreme !== 'CENTER') {
      const otroLado = jug.extreme === 'LEFT' ? 'RIGHT' : 'LEFT';
      const mataActivaComp =
        duenoExtremo[jug.extreme] === companeroId &&
        jug.nuevaPunta !== jug.conectaPinta;
      const esCuadre = newLeft === newRight;
      const respaldoNueva = jug.nuevaPunta !== null ? Math.max(0, conteo[jug.nuevaPunta] - 1) : 0;

      if (mataActivaComp && !pinchaRival && respaldoNueva < 3) {
        score -= esCuadre ? 22 : 14;
      } else if (
        esCuadre &&
        duenoExtremo[otroLado] === companeroId &&
        !(fallasCompanero && fallasCompanero.has(newLeft))
      ) {
        score += 12;
      }
    }

    // Alerta rival siguiente a 1 ficha: cortar su última pinta abierta y no dejarla viva
    if (rivalA1Ficha && ultimaPintaRivalSiguiente !== null) {
      const dejaViva = newLeft === ultimaPintaRivalSiguiente || newRight === ultimaPintaRivalSiguiente;
      const cortaPinta =
        jug.conectaPinta === ultimaPintaRivalSiguiente &&
        jug.nuevaPunta !== ultimaPintaRivalSiguiente &&
        !dejaViva;
      if (cortaPinta) {
        score += 24;
      } else if (dejaViva) {
        score -= 26;
      }
    }

    // Evitar auto-trancas perdedoras evidentes cuando aún se carga mano pesada
    if (
      pintasEnMesa &&
      mano.length > 1 &&
      newLeft === newRight
    ) {
      const incremento = t.left === newLeft || t.right === newLeft ? 1 : 0;
      if ((pintasEnMesa[newLeft] || 0) + incremento >= 7) {
        score -= pipsRestantes >= 10 ? 45 : 18;
      }
    }

    if (score > mejorScore) {
      mejorScore = score;
      mejor = jug;
    }
  }

  return mejor;
}

function clonarTableroMinimo(tablero) {
  return {
    extremos: {
      leftValue: tablero.extremos.leftValue,
      rightValue: tablero.extremos.rightValue
    },
    ultimoEnExtremo: {
      LEFT: tablero.ultimoEnExtremo && tablero.ultimoEnExtremo.LEFT
        ? { left: tablero.ultimoEnExtremo.LEFT.left, right: tablero.ultimoEnExtremo.LEFT.right }
        : null,
      RIGHT: tablero.ultimoEnExtremo && tablero.ultimoEnExtremo.RIGHT
        ? { left: tablero.ultimoEnExtremo.RIGHT.left, right: tablero.ultimoEnExtremo.RIGHT.right }
        : null
    },
    conteoLados: {
      LEFT: tablero.conteoLados ? tablero.conteoLados.LEFT : 0,
      RIGHT: tablero.conteoLados ? tablero.conteoLados.RIGHT : 0
    },
    totalFichasEnMesa: tablero.totalFichasEnMesa
  };
}

function aplicarJugadaEnTableroMinimo(tablero, pintasEnMesa, jugada) {
  const t = jugada.tile;
  if (tablero.totalFichasEnMesa === 0 || jugada.extreme === 'CENTER') {
    tablero.extremos.leftValue = t.left;
    tablero.extremos.rightValue = t.right;
    tablero.ultimoEnExtremo.LEFT = { left: t.left, right: t.right };
    tablero.ultimoEnExtremo.RIGHT = { left: t.left, right: t.right };
  } else if (jugada.extreme === 'LEFT') {
    tablero.extremos.leftValue = jugada.extremosResultantes.leftValue;
    tablero.ultimoEnExtremo.LEFT = { left: t.left, right: t.right };
    tablero.conteoLados.LEFT += 1;
  } else {
    tablero.extremos.rightValue = jugada.extremosResultantes.rightValue;
    tablero.ultimoEnExtremo.RIGHT = { left: t.left, right: t.right };
    tablero.conteoLados.RIGHT += 1;
  }

  tablero.totalFichasEnMesa += 1;
  pintasEnMesa[t.left] += 1;
  if (t.right !== t.left) {
    pintasEnMesa[t.right] += 1;
  }
}

function quitarFichaDeMano(mano, ficha) {
  const clave = claveFicha(ficha);
  for (let i = 0; i < mano.length; i++) {
    if (claveFicha(mano[i]) === clave) {
      mano.splice(i, 1);
      return;
    }
  }
}

/**
 * Simula una partida completa desde el estado posterior a aplicar `candidata` del bot.
 * Retorna { ganoNuestroEquipo: boolean, empate: boolean, difPuntos: number }.
 */
function simularPlayout(candidata, contexto, manosOcultas, maxTurnosPlayout) {
  const memoria = contexto.memoria;
  const orden = memoria.ordenTurnos;
  const miEquipo = contexto.roles.yo.equipo;

  // Clonar manos de los 4 jugadores y señales públicas para cooperación ligera
  const manos = {};
  const fallas = {};
  const pintasAbiertas = {};
  const ultimaPintaPorJugador = {};
  for (let i = 0; i < orden.length; i++) {
    const id = orden[i];
    if (id === contexto.botId) {
      manos[id] = contexto.mano.map((f) => ({ left: f.left, right: f.right }));
    } else {
      manos[id] = (manosOcultas[id] || []).map((f) => ({ left: f.left, right: f.right }));
    }
    const reg = memoria.jugadores[id];
    fallas[id] = new Set((reg && reg.fallasConfirmadas) || []);
    const abiertas = (reg && Array.isArray(reg.pintasAbiertas)) ? reg.pintasAbiertas : [];
    pintasAbiertas[id] = new Set(abiertas);
    ultimaPintaPorJugador[id] = abiertas.length > 0 ? abiertas[abiertas.length - 1] : null;
  }

  const tablero = clonarTableroMinimo(memoria.tablero);
  const duenoInicial = resolverDuenoExtremos(memoria);
  const duenoExtremo = { LEFT: duenoInicial.LEFT, RIGHT: duenoInicial.RIGHT };
  const pintasEnMesa = [
    memoria.pintasEnMesa[0],
    memoria.pintasEnMesa[1],
    memoria.pintasEnMesa[2],
    memoria.pintasEnMesa[3],
    memoria.pintasEnMesa[4],
    memoria.pintasEnMesa[5],
    memoria.pintasEnMesa[6]
  ];

  // 1. Aplicar la jugada candidata del bot
  quitarFichaDeMano(manos[contexto.botId], candidata.tile);
  aplicarJugadaEnTableroMinimo(tablero, pintasEnMesa, candidata);
  if (candidata.extreme === 'CENTER') {
    duenoExtremo.LEFT = contexto.botId;
    duenoExtremo.RIGHT = contexto.botId;
  } else if (candidata.extreme === 'LEFT') {
    duenoExtremo.LEFT = contexto.botId;
  } else if (candidata.extreme === 'RIGHT') {
    duenoExtremo.RIGHT = contexto.botId;
  }
  if (typeof candidata.nuevaPunta === 'number') {
    pintasAbiertas[contexto.botId].add(candidata.nuevaPunta);
    ultimaPintaPorJugador[contexto.botId] = candidata.nuevaPunta;
  }

  const evaluarPuntajeFinal = (ganadorPorDominoId) => {
    let pipsNosotros = 0;
    let pipsRivales = 0;
    for (let i = 0; i < orden.length; i++) {
      const id = orden[i];
      const p = sumarPipsMano(manos[id]);
      if (memoria.jugadores[id].equipo === miEquipo) {
        pipsNosotros += p;
      } else {
        pipsRivales += p;
      }
    }

    if (ganadorPorDominoId) {
      const equipoGanador = memoria.jugadores[ganadorPorDominoId].equipo;
      if (equipoGanador === miEquipo) {
        return { ganoNuestroEquipo: true, empate: false, difPuntos: pipsRivales };
      }
      return { ganoNuestroEquipo: false, empate: false, difPuntos: -pipsNosotros };
    }

    // Tranca: gana estrictamente el equipo con menos puntos restantes (empate = 0)
    if (pipsNosotros < pipsRivales) {
      return { ganoNuestroEquipo: true, empate: false, difPuntos: pipsRivales };
    }
    if (pipsRivales < pipsNosotros) {
      return { ganoNuestroEquipo: false, empate: false, difPuntos: -pipsNosotros };
    }
    return { ganoNuestroEquipo: false, empate: true, difPuntos: 0 };
  };

  // Chequear dominó inmediato
  if (manos[contexto.botId].length === 0) {
    return evaluarPuntajeFinal(contexto.botId);
  }

  // Chequear auto-tranca (7 fichas de la misma pinta y ambas puntas en esa pinta)
  if (
    tablero.extremos.leftValue === tablero.extremos.rightValue &&
    pintasEnMesa[tablero.extremos.leftValue] >= 7
  ) {
    return evaluarPuntajeFinal(null);
  }

  // 2. Continuar turnos hasta cierre o límite explícito de iteraciones
  let idxTurno = (orden.indexOf(contexto.botId) + 1) % 4;
  let pasesConsecutivos = 0;

  for (let paso = 0; paso < maxTurnosPlayout; paso++) {
    const jugadorId = orden[idxTurno];
    const siguienteId = orden[(idxTurno + 1) % 4];
    const companeroId = orden[(idxTurno + 2) % 4];
    const jugada = elegirJugadaPlayoutRapida(manos[jugadorId], tablero, fallas[siguienteId], {
      fallasCompanero: fallas[companeroId],
      pintasCompanero: pintasAbiertas[companeroId],
      companeroId,
      duenoExtremo,
      fichasRivalSiguiente: manos[siguienteId].length,
      ultimaPintaRivalSiguiente: ultimaPintaPorJugador[siguienteId],
      pintasEnMesa
    });

    if (!jugada) {
      fallas[jugadorId].add(tablero.extremos.leftValue);
      fallas[jugadorId].add(tablero.extremos.rightValue);
      pasesConsecutivos += 1;
      if (pasesConsecutivos >= 4) {
        return evaluarPuntajeFinal(null);
      }
    } else {
      quitarFichaDeMano(manos[jugadorId], jugada.tile);
      aplicarJugadaEnTableroMinimo(tablero, pintasEnMesa, jugada);
      if (jugada.extreme === 'CENTER') {
        duenoExtremo.LEFT = jugadorId;
        duenoExtremo.RIGHT = jugadorId;
      } else if (jugada.extreme === 'LEFT') {
        duenoExtremo.LEFT = jugadorId;
      } else if (jugada.extreme === 'RIGHT') {
        duenoExtremo.RIGHT = jugadorId;
      }
      if (typeof jugada.nuevaPunta === 'number') {
        pintasAbiertas[jugadorId].add(jugada.nuevaPunta);
        ultimaPintaPorJugador[jugadorId] = jugada.nuevaPunta;
      }
      pasesConsecutivos = 0;

      if (manos[jugadorId].length === 0) {
        return evaluarPuntajeFinal(jugadorId);
      }

      if (
        tablero.extremos.leftValue === tablero.extremos.rightValue &&
        pintasEnMesa[tablero.extremos.leftValue] >= 7
      ) {
        return evaluarPuntajeFinal(null);
      }
    }

    idxTurno = (idxTurno + 1) % 4;
  }

  return evaluarPuntajeFinal(null);
}

/**
 * Evalúa un conjunto de jugadas candidatas mediante Monte Carlo acotado.
 *
 * @param {Object} contexto - Resultado de construirContextoBot()
 * @param {Array} candidatas - Jugadas candidatas a evaluar
 * @param {Object} [opciones]
 * @returns {Promise<{ ok: boolean, ranking: Array, playoutsTotales: number, tiempoMs: number, timeoutAlcanzado: boolean, motivoFallo: string|null }>}
 */
async function evaluarOpcionesMonteCarlo(contexto, candidatas, opciones = {}) {
  const inicio = Date.now();
  const playoutsPorOpcion = Math.max(1, Number(opciones.playoutsPorOpcion) || 40);
  const timeoutMs = Math.max(50, Number(opciones.timeoutMs) || 800);
  const maxReintentos = Math.max(1, Number(opciones.maxReintentosDeterminizacion) || 50);
  const maxTurnosPlayout = Math.max(10, Number(opciones.maxTurnosPlayout) || 60);
  const loteSetImmediate = Math.max(1, Number(opciones.loteSetImmediate) || 10);
  const rng = typeof opciones.rng === 'function' ? opciones.rng : Math.random;

  if (!Array.isArray(candidatas) || candidatas.length === 0) {
    return {
      ok: false,
      ranking: [],
      playoutsTotales: 0,
      tiempoMs: Date.now() - inicio,
      timeoutAlcanzado: false,
      motivoFallo: 'sin_candidatas'
    };
  }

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
    return [...jugador.fallasConfirmadas, ...contexto.pintasMuertas];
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
    opciones.pesosPorJugador !== undefined
      ? opciones.pesosPorJugador
      : (creencias && creencias.pesosPorJugador) || null;
  const dominiosPorClave =
    opciones.dominiosPorClave !== undefined
      ? opciones.dominiosPorClave
      : (creencias && creencias.consistente ? creencias.dominiosPorClave : null) || null;

  // Acumuladores por candidata (mismas determinizaciones comparadas en paralelo = menor varianza)
  const acumuladores = candidatas.map((cand) => ({
    candidata: cand,
    victorias: 0,
    empates: 0,
    sumaDifPuntos: 0,
    playouts: 0
  }));

  let playoutsTotales = 0;
  let muestrasValidas = 0;
  let timeoutAlcanzado = false;

  for (let muestra = 0; muestra < playoutsPorOpcion; muestra++) {
    if (Date.now() - inicio >= timeoutMs) {
      timeoutAlcanzado = true;
      break;
    }

    const det = generarDeterminizacion(contexto.fichasOcultas, otrosJugadores, {
      maxReintentos,
      rng,
      pesosPorJugador,
      dominiosPorClave
    });

    if (!det.ok) {
      continue;
    }

    muestrasValidas += 1;

    // Evaluar TODAS las candidatas sobre la misma determinización (Common Random Numbers)
    for (let i = 0; i < acumuladores.length; i++) {
      const acc = acumuladores[i];
      const res = simularPlayout(acc.candidata, contexto, det.manos, maxTurnosPlayout);
      if (res.ganoNuestroEquipo) acc.victorias += 1;
      if (res.empate) acc.empates += 1;
      acc.sumaDifPuntos += res.difPuntos;
      acc.playouts += 1;
      playoutsTotales += 1;
    }

    if ((muestra + 1) % loteSetImmediate === 0) {
      await cederEventLoop();
    }
  }

  if (muestrasValidas === 0) {
    return {
      ok: false,
      ranking: [],
      playoutsTotales: 0,
      tiempoMs: Date.now() - inicio,
      timeoutAlcanzado,
      motivoFallo: timeoutAlcanzado ? 'timeout_sin_muestras' : 'determinizacion_imposible'
    };
  }

  const ranking = acumuladores
    .map((acc) => {
      const n = Math.max(1, acc.playouts);
      const winRatePct = Number((((acc.victorias + acc.empates * 0.5) / n) * 100).toFixed(1));
      const difPuntosProm = Number((acc.sumaDifPuntos / n).toFixed(1));
      return {
        candidata: acc.candidata,
        tile: acc.candidata.tile,
        extreme: acc.candidata.extreme,
        nuevaPunta: acc.candidata.nuevaPunta,
        winRatePct,
        difPuntosProm,
        playouts: acc.playouts,
        pinchaRivalSiguiente: Boolean(acc.candidata.pinchaRivalSiguiente),
        cierraMesa: Boolean(acc.candidata.evaluacionTranca && acc.candidata.evaluacionTranca.cierraMesa),
        tranca100Segura: Boolean(acc.candidata.evaluacionTranca && acc.candidata.evaluacionTranca.tranca100Segura)
      };
    })
    .sort((a, b) => {
      if (b.winRatePct !== a.winRatePct) return b.winRatePct - a.winRatePct;
      if (b.difPuntosProm !== a.difPuntosProm) return b.difPuntosProm - a.difPuntosProm;
      return sumarPips(b.tile) - sumarPips(a.tile);
    });

  return {
    ok: true,
    fuente: 'monte_carlo',
    ponderadoPorCreencias: Boolean(pesosPorJugador),
    ranking,
    playoutsTotales,
    muestrasValidas,
    tiempoMs: Date.now() - inicio,
    timeoutAlcanzado,
    motivoFallo: null
  };
}

module.exports = {
  evaluarOpcionesMonteCarlo,
  simularPlayout,
  elegirJugadaPlayoutRapida
};
