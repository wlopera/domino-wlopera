'use strict';

/**
 * AuditorPartida — Reconstructor determinista y auditor Monte Carlo post-ronda para Bots Avanzados.
 *
 * Invariantes:
 * - Cero dependencias de motores core (game-engine, analysis-engine, knowledge-engine, statistics-engine).
 * - Reconstruye MemoriaPublica limpia paso a paso (sin ver el futuro ni hacer trampa).
 * - Cede el Event Loop entre pasos con `setImmediate` para jamás bloquear sockets activos.
 * - Sirve tanto para auditar una ronda completa con simulaciones MC como para reconstruir
 *   el contexto exacto de un turno específico para consultas en caliente a Gemini.
 */

const {
  claveFicha,
  crearMemoriaPublica,
  registrarInicioMano,
  registrarJugada,
  registrarPaso
} = require('./memoriaPublica');
const { construirContextoBot } = require('./contextoBot');
const { evaluarSalidaLibre } = require('./reglasSalida');
const { evaluarOpcionesMonteCarlo } = require('./monteCarlo');
const { formatearRankingParaTelemetria } = require('./botDecisionService');

function cederEventLoop() {
  return new Promise((resolve) => setImmediate(resolve));
}

function clonarMano(mano) {
  return (mano || []).map((f) => ({ left: f.left, right: f.right }));
}

function quitarFichaDeMano(mano, ficha) {
  const clave = claveFicha(ficha);
  for (let i = 0; i < mano.length; i++) {
    if (claveFicha(mano[i]) === clave) {
      mano.splice(i, 1);
      return true;
    }
  }
  return false;
}

function normalizarExtremoParaMemoria(extremo, totalEnMesa) {
  if (totalEnMesa === 0) return 'CENTER';
  if (extremo === 'LEFT' || extremo === 'RIGHT' || extremo === 'CENTER') return extremo;
  return 'LEFT';
}

/**
 * Reconstruye la MemoriaPublica y las manos exactas de los 4 jugadores justo ANTES
 * de ejecutarse el paso `pasoObjetivo` (base 1: paso 1 = primera jugada).
 *
 * Si `pasoObjetivo` es 0 o supera el número de acciones, se acota al rango válido.
 */
function reconstruirEstadoHastaPaso(ronda, pasoObjetivo) {
  if (!ronda || !Array.isArray(ronda.jugadores) || ronda.jugadores.length !== 4) {
    throw new Error('La ronda debe contener exactamente 4 jugadores con sus fichas iniciales.');
  }

  const acciones = Array.isArray(ronda.acciones) ? ronda.acciones : [];
  const jugadoresOrdenados = [...ronda.jugadores].sort((a, b) => (a.silla ?? 0) - (b.silla ?? 0));

  const memoria = crearMemoriaPublica({
    partidaId: ronda.partidaId || `audit_r${ronda.roundNumber || 1}`,
    metaPuntos: 100
  });

  const marcadorIni = ronda.marcadorInicial || { team1: 0, team2: 0 };
  registrarInicioMano(memoria, {
    manoNumero: Number(ronda.roundNumber) || 1,
    salidorId: ronda.salidorId || jugadoresOrdenados[0].id,
    requireDoubleSix: Boolean(ronda.requireDoubleSix),
    marcador: {
      A: Number(marcadorIni.team1) || 0,
      B: Number(marcadorIni.team2) || 0
    },
    jugadores: jugadoresOrdenados.map((j, idx) => ({
      id: j.id,
      nombre: j.nombre || j.name || j.id,
      equipo: j.equipo || (idx % 2 === 0 ? 'A' : 'B'),
      asiento: typeof j.silla === 'number' ? j.silla : idx,
      fichasEnMano: (j.fichasIniciales || []).length
    }))
  });

  const manos = {};
  for (let i = 0; i < jugadoresOrdenados.length; i++) {
    const j = jugadoresOrdenados[i];
    manos[j.id] = clonarMano(j.fichasIniciales);
  }

  const maxAplicar = Math.max(0, Math.min(acciones.length, (Number(pasoObjetivo) || 1) - 1));

  for (let i = 0; i < maxAplicar; i++) {
    const acc = acciones[i];
    if (!acc || !acc.jugadorId) continue;

    if (acc.tipo === 'pasar' || !acc.ficha) {
      registrarPaso(memoria, { jugadorId: acc.jugadorId });
    } else {
      const extremoNorm = normalizarExtremoParaMemoria(acc.extremo, memoria.tablero.totalFichasEnMesa);
      quitarFichaDeMano(manos[acc.jugadorId] || [], acc.ficha);
      registrarJugada(memoria, {
        jugadorId: acc.jugadorId,
        ficha: acc.ficha,
        extremo: extremoNorm
      });
    }
  }

  const indiceObjetivo = (Number(pasoObjetivo) || 1) - 1;
  const accionEnPaso = indiceObjetivo >= 0 && indiceObjetivo < acciones.length
    ? acciones[indiceObjetivo]
    : null;

  const manosSnapshot = {};
  for (let i = 0; i < jugadoresOrdenados.length; i++) {
    const id = jugadoresOrdenados[i].id;
    manosSnapshot[id] = clonarMano(manos[id]);
  }

  return {
    memoria,
    manosAntes: manosSnapshot,
    accionEnPaso,
    pasoNumero: indiceObjetivo + 1,
    totalAcciones: acciones.length
  };
}

/**
 * Encuentra en el ranking de Monte Carlo la opción que coincide con la jugada real
 * (tolerando extremos espejo cuando leftValue === rightValue).
 */
function buscarJugadaEnRanking(ranking, fichaReal, extremoReal, extremosMesa) {
  if (!fichaReal || !Array.isArray(ranking) || ranking.length === 0) return null;
  const claveReal = claveFicha(fichaReal);

  const exacta = ranking.find(
    (op) => claveFicha(op.tile) === claveReal && op.extreme === extremoReal
  );
  if (exacta) return exacta;

  // En extremos iguales o salida (CENTER), el lado es tácticamente equivalente
  const extremosIguales = extremosMesa && extremosMesa.leftValue === extremosMesa.rightValue;
  if (extremosIguales || extremoReal === 'CENTER') {
    return ranking.find((op) => claveFicha(op.tile) === claveReal) || null;
  }

  return null;
}

/**
 * Clasifica la calidad de una jugada según la pérdida de % de victoria respecto a la #1 de MC.
 */
function clasificarJugada(deltaWinRatePct, fueVetadaPorTranca) {
  if (fueVetadaPorTranca) {
    return { categoria: 'error_grave', etiqueta: 'Tranca sin certeza' };
  }
  if (deltaWinRatePct < 4) {
    return { categoria: 'optima', etiqueta: 'Óptima' };
  }
  if (deltaWinRatePct < 10) {
    return { categoria: 'imprecision', etiqueta: 'Imprecisión' };
  }
  if (deltaWinRatePct < 18) {
    return { categoria: 'error', etiqueta: 'Error táctico' };
  }
  return { categoria: 'error_grave', etiqueta: 'Error grave' };
}

/**
 * Audita una ronda completa paso a paso ejecutando simulaciones Monte Carlo en backend.
 *
 * @param {Object} ronda - Objeto de ronda (jugadores con fichasIniciales + acciones)
 * @param {Object} [opciones]
 * @returns {Promise<Object>} Informe completo de auditoría por turno y resumen por jugador.
 */
async function auditarRondaMonteCarlo(ronda, opciones = {}) {
  const inicioTotal = Date.now();
  const playoutsPorOpcion = Math.max(20, Math.min(400, Number(opciones.playoutsPorOpcion) || 120));
  const timeoutPorTurnoMs = Math.max(150, Math.min(2000, Number(opciones.timeoutPorTurnoMs) || 650));

  if (!ronda || !Array.isArray(ronda.jugadores) || ronda.jugadores.length !== 4) {
    return { ok: false, error: 'Datos de ronda incompletos (se requieren 4 jugadores con manos iniciales).' };
  }

  const acciones = Array.isArray(ronda.acciones) ? ronda.acciones : [];
  const jugadoresOrdenados = [...ronda.jugadores].sort((a, b) => (a.silla ?? 0) - (b.silla ?? 0));

  const memoria = crearMemoriaPublica({
    partidaId: ronda.partidaId || `audit_r${ronda.roundNumber || 1}`,
    metaPuntos: 100
  });

  const marcadorIni = ronda.marcadorInicial || { team1: 0, team2: 0 };
  registrarInicioMano(memoria, {
    manoNumero: Number(ronda.roundNumber) || 1,
    salidorId: ronda.salidorId || jugadoresOrdenados[0].id,
    requireDoubleSix: Boolean(ronda.requireDoubleSix),
    marcador: {
      A: Number(marcadorIni.team1) || 0,
      B: Number(marcadorIni.team2) || 0
    },
    jugadores: jugadoresOrdenados.map((j, idx) => ({
      id: j.id,
      nombre: j.nombre || j.name || j.id,
      equipo: j.equipo || (idx % 2 === 0 ? 'A' : 'B'),
      asiento: typeof j.silla === 'number' ? j.silla : idx,
      fichasEnMano: (j.fichasIniciales || []).length
    }))
  });

  const manos = {};
  const resumenJugadores = {};
  for (let i = 0; i < jugadoresOrdenados.length; i++) {
    const j = jugadoresOrdenados[i];
    manos[j.id] = clonarMano(j.fichasIniciales);
    resumenJugadores[j.id] = {
      jugadorId: j.id,
      nombre: j.nombre || j.name || j.id,
      esBot: Boolean(j.esBot),
      nivel: j.nivel ?? null,
      turnosTotales: 0,
      pasos: 0,
      obligadas: 0,
      evaluadas: 0,
      optimas: 0,
      imprecisiones: 0,
      errores: 0,
      erroresGraves: 0,
      sumaPerdidaPct: 0,
      perdidaPromedioPct: 0,
      precisionPct: 100
    };
  }

  const turnosAuditados = [];
  let simulacionesTotales = 0;

  for (let i = 0; i < acciones.length; i++) {
    const acc = acciones[i];
    const pasoNum = Number(acc.paso) || (i + 1);
    const jugadorId = acc.jugadorId;
    const regJugador = resumenJugadores[jugadorId];
    if (regJugador) regJugador.turnosTotales += 1;

    // Caso 1: Paso oficial
    if (acc.tipo === 'pasar' || !acc.ficha) {
      if (regJugador) regJugador.pasos += 1;
      turnosAuditados.push({
        paso: pasoNum,
        jugadorId,
        jugadorNombre: regJugador ? regJugador.nombre : jugadorId,
        tipo: 'pasar',
        fichaReal: null,
        extremoReal: null,
        categoria: 'paso',
        etiqueta: 'Paso',
        deltaWinRatePct: 0,
        winRateRealPct: null,
        mejorJugadaMC: null,
        topOpcionesMC: [],
        nota: 'Paso sin jugadas legales disponibles.'
      });
      registrarPaso(memoria, { jugadorId });
      continue;
    }

    const manoActual = manos[jugadorId] || [];
    const extremoReal = normalizarExtremoParaMemoria(acc.extremo, memoria.tablero.totalFichasEnMesa);
    const extremosAntes = { ...memoria.tablero.extremos };

    const contexto = construirContextoBot(memoria, jugadorId, manoActual, {
      requireDoubleSix: Boolean(ronda.requireDoubleSix)
    });

    const claveReal = claveFicha(acc.ficha);
    const fueVetadaPorTranca = contexto.vetadasTranca.some(
      (v) => claveFicha(v.tile) === claveReal && (v.extreme === extremoReal || extremosAntes.leftValue === extremosAntes.rightValue)
    );

    // Determinar las opciones a evaluar (en salida libre, incluir todas las candidatas legales)
    let opcionesEvaluar = contexto.candidatas;
    let doctrinaSalida = null;
    if (contexto.esTableroVacio) {
      doctrinaSalida = evaluarSalidaLibre(manoActual, {
        requireDoubleSix: Boolean(ronda.requireDoubleSix),
        marcadorRival: contexto.marcador.rivales
      });
      opcionesEvaluar = contexto.requireDoubleSix
        ? [doctrinaSalida.jugadaRecomendada]
        : contexto.candidatas;
    } else if (fueVetadaPorTranca) {
      // Si el jugador ejecutó una tranca que habría sido vetada, incluirla para medir su impacto real
      const entradaVetada = contexto.vetadasTranca.find((v) => claveFicha(v.tile) === claveReal);
      if (entradaVetada) {
        opcionesEvaluar = [...contexto.candidatas, entradaVetada];
      }
    }

    // Caso 2: Solo una jugada táctica disponible (obligada o salida forzada 6-6)
    if (opcionesEvaluar.length <= 1 && !fueVetadaPorTranca) {
      if (regJugador) regJugador.obligadas += 1;
      turnosAuditados.push({
        paso: pasoNum,
        jugadorId,
        jugadorNombre: regJugador ? regJugador.nombre : jugadorId,
        tipo: 'jugar',
        fichaReal: { left: acc.ficha.left, right: acc.ficha.right },
        extremoReal,
        extremosAntes,
        categoria: 'obligada',
        etiqueta: 'Obligada',
        deltaWinRatePct: 0,
        winRateRealPct: null,
        mejorJugadaMC: null,
        topOpcionesMC: [],
        nota: contexto.requireDoubleSix && contexto.esTableroVacio
          ? 'Salida obligatoria [6|6].'
          : 'Única jugada tácticamente distinta.'
      });
    } else {
      // Caso 3: Decisión real con >= 2 opciones -> correr Monte Carlo acotado
      const resMC = await evaluarOpcionesMonteCarlo(contexto, opcionesEvaluar, {
        playoutsPorOpcion,
        timeoutMs: timeoutPorTurnoMs,
        maxReintentosDeterminizacion: 50,
        maxTurnosPlayout: 60,
        loteSetImmediate: 10
      });

      simulacionesTotales += resMC.playoutsTotales || 0;
      const rankingFormateado = resMC.ok ? formatearRankingParaTelemetria(resMC.ranking) : [];
      const mejorMC = rankingFormateado[0] || null;
      const opcionReal = buscarJugadaEnRanking(rankingFormateado, acc.ficha, extremoReal, extremosAntes);

      const deltaWinRatePct = mejorMC && opcionReal
        ? Number(Math.max(0, mejorMC.winRatePct - opcionReal.winRatePct).toFixed(1))
        : 0;
      const { categoria, etiqueta } = clasificarJugada(deltaWinRatePct, fueVetadaPorTranca);

      if (regJugador) {
        regJugador.evaluadas += 1;
        regJugador.sumaPerdidaPct += deltaWinRatePct;
        if (categoria === 'optima') regJugador.optimas += 1;
        else if (categoria === 'imprecision') regJugador.imprecisiones += 1;
        else if (categoria === 'error') regJugador.errores += 1;
        else if (categoria === 'error_grave') regJugador.erroresGraves += 1;
      }

      let nota = '';
      if (fueVetadaPorTranca) {
        nota = 'Cerró la mesa sin certeza matemática del 100% habiendo alternativa segura.';
      } else if (categoria === 'optima') {
        nota = mejorMC && opcionReal && mejorMC.id === opcionReal.id
          ? `Coincide con la mejor jugada de Monte Carlo (${opcionReal.winRatePct}% victoria).`
          : `Muy cercana a la #1 de MC (diferencia de ${deltaWinRatePct}%).`;
      } else if (mejorMC) {
        nota = `MC prefería [${mejorMC.tile.left}|${mejorMC.tile.right}] (${mejorMC.winRatePct}%) frente a [${acc.ficha.left}|${acc.ficha.right}] (${opcionReal ? opcionReal.winRatePct : '?'}%), pérdida estimada de ${deltaWinRatePct}%.`;
      }

      turnosAuditados.push({
        paso: pasoNum,
        jugadorId,
        jugadorNombre: regJugador ? regJugador.nombre : jugadorId,
        tipo: 'jugar',
        fichaReal: { left: acc.ficha.left, right: acc.ficha.right },
        extremoReal,
        extremosAntes,
        categoria,
        etiqueta,
        fueVetadaPorTranca,
        deltaWinRatePct,
        winRateRealPct: opcionReal ? opcionReal.winRatePct : null,
        difPuntosReal: opcionReal ? opcionReal.difPuntosProm : null,
        mejorJugadaMC: mejorMC
          ? {
              tile: mejorMC.tile,
              extreme: mejorMC.extreme,
              winRatePct: mejorMC.winRatePct,
              difPuntosProm: mejorMC.difPuntosProm
            }
          : null,
        topOpcionesMC: rankingFormateado.slice(0, 4),
        playoutsTurno: resMC.playoutsTotales || 0,
        doctrinaSalida: doctrinaSalida
          ? { reglaId: doctrinaSalida.reglaId, tile: doctrinaSalida.jugadaRecomendada.tile }
          : null,
        nota
      });

      await cederEventLoop();
    }

    // Avanzar estado de mesa y mano real
    quitarFichaDeMano(manoActual, acc.ficha);
    registrarJugada(memoria, {
      jugadorId,
      ficha: acc.ficha,
      extremo: extremoReal
    });
  }

  // Finalizar métricas agregadas por jugador
  const resumenLista = Object.values(resumenJugadores).map((r) => {
    const perdidaPromedioPct = r.evaluadas > 0
      ? Number((r.sumaPerdidaPct / r.evaluadas).toFixed(1))
      : 0;
    const precisionPct = r.evaluadas > 0
      ? Number(Math.max(0, Math.min(100, 100 - perdidaPromedioPct * 2.5)).toFixed(1))
      : 100;
    return {
      jugadorId: r.jugadorId,
      nombre: r.nombre,
      esBot: r.esBot,
      nivel: r.nivel,
      turnosTotales: r.turnosTotales,
      pasos: r.pasos,
      obligadas: r.obligadas,
      evaluadas: r.evaluadas,
      optimas: r.optimas,
      imprecisiones: r.imprecisiones,
      errores: r.errores,
      erroresGraves: r.erroresGraves,
      perdidaPromedioPct,
      precisionPct
    };
  });

  const erroresDestacados = turnosAuditados
    .filter((t) => t.categoria === 'error' || t.categoria === 'error_grave')
    .sort((a, b) => b.deltaWinRatePct - a.deltaWinRatePct);

  return {
    ok: true,
    roundNumber: Number(ronda.roundNumber) || 1,
    generadaEn: new Date().toISOString(),
    playoutsPorOpcion,
    simulacionesTotales,
    tiempoMs: Date.now() - inicioTotal,
    resumenJugadores: resumenLista,
    totalErrores: erroresDestacados.length,
    erroresDestacados: erroresDestacados.slice(0, 8),
    turnos: turnosAuditados
  };
}

module.exports = {
  reconstruirEstadoHastaPaso,
  auditarRondaMonteCarlo,
  clasificarJugada
};
