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
const { resolverUsoSenalRapida } = require('./protocoloSenalRapida');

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

function resolverNivelBotsRonda(ronda, jugadoresOrdenados) {
  if (ronda && typeof ronda.nivelBots === 'number') {
    return ronda.nivelBots;
  }
  const botConNivel = (jugadoresOrdenados || []).find(
    (j) => Boolean(j && j.esBot) && typeof j.nivel === 'number'
  );
  return botConNivel ? botConNivel.nivel : null;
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
  const nivelBotsMesa = resolverNivelBotsRonda(ronda, jugadoresOrdenados);
  const usarSenalRapida = resolverUsoSenalRapida(nivelBotsMesa, ronda.usarSenalRapida === true);
  const jugadoresPorId = {};
  for (let i = 0; i < jugadoresOrdenados.length; i++) {
    jugadoresPorId[jugadoresOrdenados[i].id] = jugadoresOrdenados[i];
  }

  const memoria = crearMemoriaPublica({
    partidaId: ronda.partidaId || `audit_r${ronda.roundNumber || 1}`,
    metaPuntos: 100,
    nivelBotsMesa,
    usarSenalRapida
  });

  const marcadorIni = ronda.marcadorInicial || { team1: 0, team2: 0 };
  registrarInicioMano(memoria, {
    manoNumero: Number(ronda.roundNumber) || 1,
    salidorId: ronda.salidorId || jugadoresOrdenados[0].id,
    requireDoubleSix: Boolean(ronda.requireDoubleSix),
    nivelBotsMesa,
    usarSenalRapida,
    marcador: {
      A: Number(marcadorIni.team1) || 0,
      B: Number(marcadorIni.team2) || 0
    },
    jugadores: jugadoresOrdenados.map((j, idx) => ({
      id: j.id,
      nombre: j.nombre || j.name || j.id,
      equipo: j.equipo || (idx % 2 === 0 ? 'A' : 'B'),
      asiento: typeof j.silla === 'number' ? j.silla : idx,
      esBot: Boolean(j.esBot),
      nivelBot: j.esBot ? (typeof j.nivel === 'number' ? j.nivel : nivelBotsMesa) : null,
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
      const infoJ = jugadoresPorId[acc.jugadorId];
      const esBot = Boolean(infoJ && infoJ.esBot);
      const nivelBot = esBot
        ? (typeof infoJ.nivel === 'number' ? infoJ.nivel : nivelBotsMesa)
        : null;
      quitarFichaDeMano(manos[acc.jugadorId] || [], acc.ficha);
      registrarJugada(memoria, {
        jugadorId: acc.jugadorId,
        ficha: acc.ficha,
        extremo: extremoNorm,
        esHumano: !esBot,
        nivelBot,
        usarSenalRapida,
        senalRapida: Boolean(
          resolverUsoSenalRapida(nivelBot !== null ? nivelBot : nivelBotsMesa, usarSenalRapida) &&
          acc.senalRapida === true
        )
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

const SIMBOLOS_TUTOR = Object.freeze({
  brillante: { simbolo: '!!', etiqueta: 'Brillante', color: 'cian' },
  optima: { simbolo: '!', etiqueta: 'Óptima', color: 'verde' },
  imprecision: { simbolo: '?!', etiqueta: 'Imprecisión', color: 'amarillo' },
  error: { simbolo: '?', etiqueta: 'Error', color: 'naranja' },
  error_grave: { simbolo: '??', etiqueta: 'Error grave', color: 'rojo' },
  hito_clave: { simbolo: '✦', etiqueta: 'Momento clave', color: 'violeta' },
  paso: { simbolo: '✦', etiqueta: 'Paso (Falla)', color: 'violeta' },
  obligada: { simbolo: '·', etiqueta: 'Obligada', color: 'neutro' }
});

/**
 * Clasifica la calidad de una jugada estilo ajedrez según la pérdida de % de victoria
 * respecto a la #1 de MC y señales tácticas decisivas.
 */
function clasificarJugada(deltaWinRatePct, fueVetadaPorTranca, contextoBrillante = null) {
  if (fueVetadaPorTranca) {
    return {
      categoria: 'error_grave',
      simbolo: SIMBOLOS_TUTOR.error_grave.simbolo,
      etiqueta: 'Tranca sin certeza',
      color: SIMBOLOS_TUTOR.error_grave.color
    };
  }

  const delta = Number.isFinite(Number(deltaWinRatePct)) ? Math.max(0, Number(deltaWinRatePct)) : 0;

  if (delta <= 2 && contextoBrillante && typeof contextoBrillante === 'object') {
    const esBrillante = Boolean(
      contextoBrillante.esTrancaGanadora ||
      contextoBrillante.esCierreExacto ||
      contextoBrillante.revierteManoPerdida
    );
    if (esBrillante) {
      return {
        categoria: 'brillante',
        simbolo: SIMBOLOS_TUTOR.brillante.simbolo,
        etiqueta: SIMBOLOS_TUTOR.brillante.etiqueta,
        color: SIMBOLOS_TUTOR.brillante.color
      };
    }
  }

  if (delta <= 5) {
    return {
      categoria: 'optima',
      simbolo: SIMBOLOS_TUTOR.optima.simbolo,
      etiqueta: SIMBOLOS_TUTOR.optima.etiqueta,
      color: SIMBOLOS_TUTOR.optima.color
    };
  }
  if (delta <= 12) {
    return {
      categoria: 'imprecision',
      simbolo: SIMBOLOS_TUTOR.imprecision.simbolo,
      etiqueta: SIMBOLOS_TUTOR.imprecision.etiqueta,
      color: SIMBOLOS_TUTOR.imprecision.color
    };
  }
  if (delta <= 22) {
    return {
      categoria: 'error',
      simbolo: SIMBOLOS_TUTOR.error.simbolo,
      etiqueta: SIMBOLOS_TUTOR.error.etiqueta,
      color: SIMBOLOS_TUTOR.error.color
    };
  }
  return {
    categoria: 'error_grave',
    simbolo: SIMBOLOS_TUTOR.error_grave.simbolo,
    etiqueta: SIMBOLOS_TUTOR.error_grave.etiqueta,
    color: SIMBOLOS_TUTOR.error_grave.color
  };
}

function esCategoriaMomentoClave(categoria, esHitoClave) {
  return Boolean(
    esHitoClave ||
    categoria === 'brillante' ||
    categoria === 'imprecision' ||
    categoria === 'error' ||
    categoria === 'error_grave'
  );
}

function crearContadoresVacios() {
  return {
    brillante: 0,
    optima: 0,
    imprecision: 0,
    error: 0,
    error_grave: 0,
    hitosClave: 0,
    evaluadas: 0,
    obligadas: 0,
    pasos: 0
  };
}

function calcularPrecisionDesdePerdidas(sumaPerdidaPct, evaluadas) {
  if (!evaluadas || evaluadas <= 0) return 100;
  const promedio = sumaPerdidaPct / evaluadas;
  return Number(Math.max(0, Math.min(100, 100 - promedio * 2.5)).toFixed(1));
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
  const nivelBotsMesa = resolverNivelBotsRonda(ronda, jugadoresOrdenados);
  const usarSenalRapida = resolverUsoSenalRapida(nivelBotsMesa, ronda.usarSenalRapida === true);
  const jugadoresPorId = {};
  for (let i = 0; i < jugadoresOrdenados.length; i++) {
    jugadoresPorId[jugadoresOrdenados[i].id] = jugadoresOrdenados[i];
  }

  const memoria = crearMemoriaPublica({
    partidaId: ronda.partidaId || `audit_r${ronda.roundNumber || 1}`,
    metaPuntos: 100,
    nivelBotsMesa,
    usarSenalRapida
  });

  const marcadorIni = ronda.marcadorInicial || { team1: 0, team2: 0 };
  registrarInicioMano(memoria, {
    manoNumero: Number(ronda.roundNumber) || 1,
    salidorId: ronda.salidorId || jugadoresOrdenados[0].id,
    requireDoubleSix: Boolean(ronda.requireDoubleSix),
    nivelBotsMesa,
    usarSenalRapida,
    marcador: {
      A: Number(marcadorIni.team1) || 0,
      B: Number(marcadorIni.team2) || 0
    },
    jugadores: jugadoresOrdenados.map((j, idx) => ({
      id: j.id,
      nombre: j.nombre || j.name || j.id,
      equipo: j.equipo || (idx % 2 === 0 ? 'A' : 'B'),
      asiento: typeof j.silla === 'number' ? j.silla : idx,
      esBot: Boolean(j.esBot),
      nivelBot: j.esBot ? (typeof j.nivel === 'number' ? j.nivel : nivelBotsMesa) : null,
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
      equipo: j.equipo || (i % 2 === 0 ? 'A' : 'B'),
      esBot: Boolean(j.esBot),
      nivel: j.nivel ?? null,
      turnosTotales: 0,
      pasos: 0,
      obligadas: 0,
      evaluadas: 0,
      brillantes: 0,
      optimas: 0,
      imprecisiones: 0,
      errores: 0,
      erroresGraves: 0,
      hitosClave: 0,
      sumaPerdidaPct: 0,
      perdidaPromedioPct: 0,
      precisionPct: 100
    };
  }

  const turnosAuditados = [];
  const curvaVentaja = [];
  let ventajaEquipoAPct = 50;
  let simulacionesTotales = 0;

  for (let i = 0; i < acciones.length; i++) {
    const acc = acciones[i];
    const pasoNum = Number(acc.paso) || (i + 1);
    const jugadorId = acc.jugadorId;
    const regJugador = resumenJugadores[jugadorId];
    const infoActor = jugadoresPorId[jugadorId];
    const esBotActor = Boolean(infoActor && infoActor.esBot);
    const esHumanoActor = !esBotActor;
    const equipoActor = (regJugador && regJugador.equipo) || (infoActor && infoActor.equipo) || 'A';
    if (regJugador) regJugador.turnosTotales += 1;

    // Caso 1: Paso oficial (falla confirmada -> hito clave ✦)
    if (acc.tipo === 'pasar' || !acc.ficha) {
      const extremosAntesPaso = { ...memoria.tablero.extremos };
      ventajaEquipoAPct = Number(
        Math.max(5, Math.min(95, ventajaEquipoAPct + (equipoActor === 'A' ? -4 : 4))).toFixed(1)
      );
      if (regJugador) {
        regJugador.pasos += 1;
        regJugador.hitosClave += 1;
      }
      const extremosTxt =
        extremosAntesPaso.leftValue !== null && extremosAntesPaso.rightValue !== null
          ? ` con extremos ${extremosAntesPaso.leftValue}|${extremosAntesPaso.rightValue}`
          : '';
      turnosAuditados.push({
        paso: pasoNum,
        jugadorId,
        jugadorNombre: regJugador ? regJugador.nombre : jugadorId,
        esHumano: esHumanoActor,
        equipo: equipoActor,
        tipo: 'pasar',
        fichaReal: null,
        extremoReal: null,
        extremosAntes: extremosAntesPaso,
        categoria: 'paso',
        simbolo: SIMBOLOS_TUTOR.paso.simbolo,
        etiqueta: SIMBOLOS_TUTOR.paso.etiqueta,
        color: SIMBOLOS_TUTOR.paso.color,
        senalRapida: false,
        esHitoClave: true,
        motivoHito: `Falla confirmada${extremosTxt}`,
        esMomentoClave: true,
        deltaWinRatePct: 0,
        winRateRealPct: null,
        ventajaEquipoAPct,
        mejorJugadaMC: null,
        topOpcionesMC: [],
        nota: `Paso oficial${extremosTxt}: falla confirmada en Memoria Pública.`
      });
      curvaVentaja.push({
        paso: pasoNum,
        jugadorId,
        jugadorNombre: regJugador ? regJugador.nombre : jugadorId,
        esHumano: esHumanoActor,
        ventajaPct: ventajaEquipoAPct,
        simbolo: SIMBOLOS_TUTOR.paso.simbolo,
        categoria: 'paso',
        etiqueta: SIMBOLOS_TUTOR.paso.etiqueta,
        fichaTexto: 'PASO'
      });
      registrarPaso(memoria, { jugadorId });
      continue;
    }

    const manoActual = manos[jugadorId] || [];
    const extremoReal = normalizarExtremoParaMemoria(acc.extremo, memoria.tablero.totalFichasEnMesa);
    const extremosAntes = { ...memoria.tablero.extremos };
    const nivelActor = esBotActor
      ? (typeof infoActor.nivel === 'number' ? infoActor.nivel : nivelBotsMesa)
      : null;
    const emitioSenalRapida = Boolean(
      resolverUsoSenalRapida(nivelActor !== null ? nivelActor : nivelBotsMesa, usarSenalRapida) &&
      acc.senalRapida === true
    );
    const motivoHitoSenal = emitioSenalRapida ? 'Señal rápida (+)' : null;
    if (emitioSenalRapida && regJugador) {
      regJugador.hitosClave += 1;
    }

    const contexto = construirContextoBot(memoria, jugadorId, manoActual, {
      requireDoubleSix: Boolean(ronda.requireDoubleSix),
      esHumano: esHumanoActor,
      nivelBot: nivelActor,
      creencias: esBotActor && nivelActor === 6
        ? { modoSudoku: true, usarLibroAperturas: true }
        : undefined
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
      const simboloObligada = emitioSenalRapida ? SIMBOLOS_TUTOR.hito_clave.simbolo : SIMBOLOS_TUTOR.obligada.simbolo;
      const colorObligada = emitioSenalRapida ? SIMBOLOS_TUTOR.hito_clave.color : SIMBOLOS_TUTOR.obligada.color;
      turnosAuditados.push({
        paso: pasoNum,
        jugadorId,
        jugadorNombre: regJugador ? regJugador.nombre : jugadorId,
        esHumano: esHumanoActor,
        equipo: equipoActor,
        tipo: 'jugar',
        fichaReal: { left: acc.ficha.left, right: acc.ficha.right },
        extremoReal,
        extremosAntes,
        categoria: 'obligada',
        simbolo: simboloObligada,
        etiqueta: emitioSenalRapida ? 'Obligada (+)' : SIMBOLOS_TUTOR.obligada.etiqueta,
        color: colorObligada,
        senalRapida: emitioSenalRapida,
        esHitoClave: emitioSenalRapida,
        motivoHito: motivoHitoSenal,
        esMomentoClave: emitioSenalRapida,
        deltaWinRatePct: 0,
        winRateRealPct: null,
        ventajaEquipoAPct,
        mejorJugadaMC: null,
        topOpcionesMC: [],
        nota: contexto.requireDoubleSix && contexto.esTableroVacio
          ? 'Salida obligatoria [6|6].'
          : 'Única jugada tácticamente distinta.'
      });
      curvaVentaja.push({
        paso: pasoNum,
        jugadorId,
        jugadorNombre: regJugador ? regJugador.nombre : jugadorId,
        esHumano: esHumanoActor,
        ventajaPct: ventajaEquipoAPct,
        simbolo: simboloObligada,
        categoria: 'obligada',
        etiqueta: emitioSenalRapida ? 'Obligada (+)' : SIMBOLOS_TUTOR.obligada.etiqueta,
        fichaTexto: `[${acc.ficha.left}|${acc.ficha.right}]`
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
      const segundaMC = rankingFormateado[1] || null;
      const opcionReal = buscarJugadaEnRanking(rankingFormateado, acc.ficha, extremoReal, extremosAntes);

      const deltaWinRatePct = mejorMC && opcionReal
        ? Number(Math.max(0, mejorMC.winRatePct - opcionReal.winRatePct).toFixed(1))
        : 0;

      const ventajaAntesActor = equipoActor === 'A' ? ventajaEquipoAPct : Number((100 - ventajaEquipoAPct).toFixed(1));
      const winRateReal = opcionReal ? opcionReal.winRatePct : null;
      const margenSobreSegunda = mejorMC && segundaMC
        ? Number((mejorMC.winRatePct - segundaMC.winRatePct).toFixed(1))
        : 0;

      const esCierreExacto = manoActual.length === 1 && opcionesEvaluar.length >= 2;
      const esTrancaGanadora = Boolean(
        !fueVetadaPorTranca &&
        opcionReal &&
        winRateReal !== null &&
        winRateReal >= 95 &&
        margenSobreSegunda >= 15 &&
        memoria.tablero.totalFichasEnMesa >= 12
      );
      const revierteManoPerdida = Boolean(
        winRateReal !== null &&
        ventajaAntesActor < 42 &&
        winRateReal >= 58 &&
        margenSobreSegunda >= 12
      );

      const { categoria, simbolo, etiqueta, color } = clasificarJugada(deltaWinRatePct, fueVetadaPorTranca, {
        esTrancaGanadora,
        esCierreExacto,
        revierteManoPerdida
      });

      if (winRateReal !== null) {
        ventajaEquipoAPct = equipoActor === 'A'
          ? Number(winRateReal.toFixed(1))
          : Number((100 - winRateReal).toFixed(1));
      }

      if (regJugador) {
        regJugador.evaluadas += 1;
        regJugador.sumaPerdidaPct += deltaWinRatePct;
        if (categoria === 'brillante') regJugador.brillantes += 1;
        else if (categoria === 'optima') regJugador.optimas += 1;
        else if (categoria === 'imprecision') regJugador.imprecisiones += 1;
        else if (categoria === 'error') regJugador.errores += 1;
        else if (categoria === 'error_grave') regJugador.erroresGraves += 1;
      }

      let nota = '';
      if (fueVetadaPorTranca) {
        nota = 'Cerró la mesa sin certeza matemática del 100% habiendo alternativa segura.';
      } else if (categoria === 'brillante') {
        nota = esTrancaGanadora
          ? `Jugada brillante (!!): asegura cierre ganador (${winRateReal}% victoria, +${margenSobreSegunda}% sobre la 2da opción).`
          : revierteManoPerdida
            ? `Jugada brillante (!!): revierte una mano adversa hasta ${winRateReal}% de victoria.`
            : `Jugada brillante (!!): cierre exacto óptimo (${winRateReal}% victoria).`;
      } else if (categoria === 'optima') {
        nota = mejorMC && opcionReal && mejorMC.id === opcionReal.id
          ? `Coincide con la mejor jugada de Monte Carlo (${opcionReal.winRatePct}% victoria).`
          : `Muy cercana a la #1 de MC (diferencia de ${deltaWinRatePct}%).`;
      } else if (mejorMC) {
        nota = `MC prefería [${mejorMC.tile.left}|${mejorMC.tile.right}] (${mejorMC.winRatePct}%) frente a [${acc.ficha.left}|${acc.ficha.right}] (${opcionReal ? opcionReal.winRatePct : '?'}%), pérdida estimada de ${deltaWinRatePct}%.`;
      }

      const esMomentoClave = esCategoriaMomentoClave(categoria, emitioSenalRapida);

      turnosAuditados.push({
        paso: pasoNum,
        jugadorId,
        jugadorNombre: regJugador ? regJugador.nombre : jugadorId,
        esHumano: esHumanoActor,
        equipo: equipoActor,
        tipo: 'jugar',
        fichaReal: { left: acc.ficha.left, right: acc.ficha.right },
        extremoReal,
        extremosAntes,
        categoria,
        simbolo,
        etiqueta,
        color,
        senalRapida: emitioSenalRapida,
        esHitoClave: emitioSenalRapida,
        motivoHito: motivoHitoSenal,
        esMomentoClave,
        fueVetadaPorTranca,
        deltaWinRatePct,
        winRateRealPct: winRateReal,
        difPuntosReal: opcionReal ? opcionReal.difPuntosProm : null,
        ventajaEquipoAPct,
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

      curvaVentaja.push({
        paso: pasoNum,
        jugadorId,
        jugadorNombre: regJugador ? regJugador.nombre : jugadorId,
        esHumano: esHumanoActor,
        ventajaPct: ventajaEquipoAPct,
        simbolo,
        categoria,
        etiqueta,
        fichaTexto: `[${acc.ficha.left}|${acc.ficha.right}]`
      });

      await cederEventLoop();
    }

    // Avanzar estado de mesa y mano real
    quitarFichaDeMano(manoActual, acc.ficha);
    registrarJugada(memoria, {
      jugadorId,
      ficha: acc.ficha,
      extremo: extremoReal,
      esHumano: esHumanoActor,
      nivelBot: nivelActor,
      usarSenalRapida,
      senalRapida: emitioSenalRapida
    });
  }

  // Finalizar métricas agregadas por jugador
  const resumenLista = Object.values(resumenJugadores).map((r) => {
    const perdidaPromedioPct = r.evaluadas > 0
      ? Number((r.sumaPerdidaPct / r.evaluadas).toFixed(1))
      : 0;
    const precisionPct = calcularPrecisionDesdePerdidas(r.sumaPerdidaPct, r.evaluadas);
    return {
      jugadorId: r.jugadorId,
      nombre: r.nombre,
      equipo: r.equipo,
      esBot: r.esBot,
      nivel: r.nivel,
      turnosTotales: r.turnosTotales,
      pasos: r.pasos,
      obligadas: r.obligadas,
      evaluadas: r.evaluadas,
      brillantes: r.brillantes,
      optimas: r.optimas,
      imprecisiones: r.imprecisiones,
      errores: r.errores,
      erroresGraves: r.erroresGraves,
      hitosClave: r.hitosClave,
      sumaPerdidaPct: Number(r.sumaPerdidaPct.toFixed(1)),
      perdidaPromedioPct,
      precisionPct
    };
  });

  const erroresDestacados = turnosAuditados
    .filter((t) => t.categoria === 'error' || t.categoria === 'error_grave')
    .sort((a, b) => b.deltaWinRatePct - a.deltaWinRatePct);

  return {
    ok: true,
    versionTutor: 1,
    roundNumber: Number(ronda.roundNumber) || 1,
    nivelBots: nivelBotsMesa,
    esPartidaRayosX: nivelBotsMesa === 7,
    usarSenalRapida,
    generadaEn: new Date().toISOString(),
    playoutsPorOpcion,
    simulacionesTotales,
    tiempoMs: Date.now() - inicioTotal,
    resumenJugadores: resumenLista,
    curvaVentaja,
    totalErrores: erroresDestacados.length,
    erroresDestacados: erroresDestacados.slice(0, 8),
    turnos: turnosAuditados
  };
}

/**
 * Construye una entrada normalizada de jugada/momento para el Tutor de Partida IA.
 */
function construirEntradaTutorDeTurno(turno, roundNumber) {
  const esPaso = turno.tipo === 'pasar' || turno.categoria === 'paso';
  const simbolo = turno.simbolo || (SIMBOLOS_TUTOR[turno.categoria] ? SIMBOLOS_TUTOR[turno.categoria].simbolo : '·');
  const color = turno.color || (SIMBOLOS_TUTOR[turno.categoria] ? SIMBOLOS_TUTOR[turno.categoria].color : 'neutro');
  const esHitoClave = Boolean(turno.esHitoClave || esPaso || turno.senalRapida);
  const esMomentoClave =
    turno.esMomentoClave !== undefined
      ? Boolean(turno.esMomentoClave)
      : esCategoriaMomentoClave(turno.categoria, esHitoClave);

  return {
    id: `m${roundNumber}_p${turno.paso}`,
    mano: roundNumber,
    paso: turno.paso,
    jugadorId: turno.jugadorId,
    jugadorNombre: turno.jugadorNombre,
    esHumano: Boolean(turno.esHumano),
    equipo: turno.equipo || (turno.esHumano ? 'A' : 'B'),
    tipo: turno.tipo || 'jugar',
    categoria: turno.categoria,
    simbolo,
    etiqueta: turno.etiqueta || (SIMBOLOS_TUTOR[turno.categoria] ? SIMBOLOS_TUTOR[turno.categoria].etiqueta : 'Jugada'),
    color,
    senalRapida: Boolean(turno.senalRapida),
    esHitoClave,
    motivoHito: turno.motivoHito || null,
    esMomentoClave,
    fueVetadaPorTranca: Boolean(turno.fueVetadaPorTranca),
    extremosAntes: turno.extremosAntes || null,
    jugadaHumana: esPaso || !turno.fichaReal
      ? null
      : {
          tile: turno.fichaReal,
          extreme: turno.extremoReal,
          winRatePct: turno.winRateRealPct ?? null,
          difPuntosProm: turno.difPuntosReal ?? null
        },
    mejorOpcion: turno.mejorJugadaMC
      ? {
          tile: turno.mejorJugadaMC.tile,
          extreme: turno.mejorJugadaMC.extreme,
          winRatePct: turno.mejorJugadaMC.winRatePct ?? null,
          difPuntosProm: turno.mejorJugadaMC.difPuntosProm ?? null
        }
      : null,
    deltaWinRatePct: Number(turno.deltaWinRatePct) || 0,
    ventajaEquipoAPct: turno.ventajaEquipoAPct ?? 50,
    topOpcionesMC: Array.isArray(turno.topOpcionesMC) ? turno.topOpcionesMC : [],
    nota: turno.nota || ''
  };
}

/**
 * Audita una partida completa (todas las rondas finalizadas) para el Modal "Tutor de Partida IA".
 *
 * Calcula por mano y de forma global:
 * - precisionPct (0–100%)
 * - contadores (brillante, optima, imprecision, error, error_grave, hitosClave)
 * - curvaVentaja[]
 * - jugadas[] (turnos humanos + hitos clave relevantes) y momentosClave[]
 *
 * 100% local en backend (0 cuota Gemini) y cediendo el Event Loop con setImmediate.
 */
async function auditarPartidaCompleta(partida, opciones = {}) {
  const inicioTotal = Date.now();
  if (!partida || !Array.isArray(partida.rondas) || partida.rondas.length === 0) {
    return {
      ok: false,
      error: 'La partida no tiene manos finalizadas para analizar con el Tutor IA.'
    };
  }

  const playoutsPorOpcion = Math.max(20, Math.min(250, Number(opciones.playoutsPorOpcion) || 90));
  const timeoutPorTurnoMs = Math.max(150, Math.min(1500, Number(opciones.timeoutPorTurnoMs) || 500));
  const reutilizarCache = opciones.reutilizarCache !== false;

  const rondasOrdenadas = [...partida.rondas].sort(
    (a, b) => (Number(a.roundNumber) || 1) - (Number(b.roundNumber) || 1)
  );

  const contadoresGlobal = crearContadoresVacios();
  let sumaPerdidaGlobal = 0;
  let simulacionesTotales = 0;
  const manosResultado = [];
  const jugadasGlobal = [];
  const curvaGlobal = [];
  let indiceCurva = 0;

  for (let rIdx = 0; rIdx < rondasOrdenadas.length; rIdx++) {
    const ronda = rondasOrdenadas[rIdx];
    const roundNumber = Number(ronda.roundNumber) || (rIdx + 1);

    let auditoriaRonda = null;
    if (
      reutilizarCache &&
      ronda.auditoriaMC &&
      ronda.auditoriaMC.ok &&
      Number(ronda.auditoriaMC.versionTutor) >= 1 &&
      Array.isArray(ronda.auditoriaMC.turnos)
    ) {
      auditoriaRonda = ronda.auditoriaMC;
    } else {
      auditoriaRonda = await auditarRondaMonteCarlo(ronda, {
        playoutsPorOpcion,
        timeoutPorTurnoMs
      });
    }

    if (!auditoriaRonda || !auditoriaRonda.ok) {
      continue;
    }

    simulacionesTotales += Number(auditoriaRonda.simulacionesTotales) || 0;

    const contadoresMano = crearContadoresVacios();
    let sumaPerdidaMano = 0;
    const jugadasMano = [];
    const curvaMano = [];

    const turnos = Array.isArray(auditoriaRonda.turnos) ? auditoriaRonda.turnos : [];
    for (let tIdx = 0; tIdx < turnos.length; tIdx++) {
      const t = turnos[tIdx];
      const entrada = construirEntradaTutorDeTurno(t, roundNumber);

      indiceCurva += 1;
      const puntoCurva = {
        indice: indiceCurva,
        mano: roundNumber,
        paso: entrada.paso,
        jugadorNombre: entrada.jugadorNombre,
        esHumano: entrada.esHumano,
        ventajaPct: entrada.ventajaEquipoAPct,
        simbolo: entrada.simbolo,
        categoria: entrada.categoria,
        etiqueta: entrada.etiqueta,
        fichaTexto: entrada.jugadaHumana
          ? `[${entrada.jugadaHumana.tile.left}|${entrada.jugadaHumana.tile.right}]`
          : 'PASO'
      };
      curvaMano.push(puntoCurva);
      curvaGlobal.push(puntoCurva);

      if (entrada.esHumano) {
        if (entrada.categoria === 'paso') {
          contadoresMano.pasos += 1;
          contadoresMano.hitosClave += 1;
          contadoresGlobal.pasos += 1;
          contadoresGlobal.hitosClave += 1;
        } else if (entrada.categoria === 'obligada') {
          contadoresMano.obligadas += 1;
          contadoresGlobal.obligadas += 1;
          if (entrada.esHitoClave) {
            contadoresMano.hitosClave += 1;
            contadoresGlobal.hitosClave += 1;
          }
        } else {
          contadoresMano.evaluadas += 1;
          contadoresGlobal.evaluadas += 1;
          sumaPerdidaMano += entrada.deltaWinRatePct;
          sumaPerdidaGlobal += entrada.deltaWinRatePct;
          if (entrada.categoria === 'brillante') {
            contadoresMano.brillante += 1;
            contadoresGlobal.brillante += 1;
          } else if (entrada.categoria === 'optima') {
            contadoresMano.optima += 1;
            contadoresGlobal.optima += 1;
          } else if (entrada.categoria === 'imprecision') {
            contadoresMano.imprecision += 1;
            contadoresGlobal.imprecision += 1;
          } else if (entrada.categoria === 'error') {
            contadoresMano.error += 1;
            contadoresGlobal.error += 1;
          } else if (entrada.categoria === 'error_grave') {
            contadoresMano.error_grave += 1;
            contadoresGlobal.error_grave += 1;
          }
          if (entrada.esHitoClave) {
            contadoresMano.hitosClave += 1;
            contadoresGlobal.hitosClave += 1;
          }
        }

        jugadasMano.push(entrada);
        jugadasGlobal.push(entrada);
      } else if (entrada.esHitoClave) {
        // Pases decisivos o señales (+) de bots se contabilizan como hitos de contexto (✦)
        contadoresMano.hitosClave += 1;
        contadoresGlobal.hitosClave += 1;
      }

      // Incluir todos los movimientos de la partida (humano y bots) para estudio paso a paso
      jugadasMano.push(entrada);
      jugadasGlobal.push(entrada);
    }

    const precisionMano = calcularPrecisionDesdePerdidas(sumaPerdidaMano, contadoresMano.evaluadas);
    const momentosClaveMano = jugadasMano.filter(
      (j) => j.esMomentoClave && (j.esHumano || j.esHitoClave)
    );

    manosResultado.push({
      roundNumber,
      marcadorInicial: ronda.marcadorInicial || { team1: 0, team2: 0 },
      marcadorFinal: ronda.marcadorFinal || { team1: 0, team2: 0 },
      resultado: ronda.resultado || null,
      precisionPct: precisionMano,
      contadores: contadoresMano,
      curvaVentaja: curvaMano,
      totalJugadas: jugadasMano.length,
      totalMomentosClave: momentosClaveMano.length,
      jugadas: jugadasMano,
      momentosClave: momentosClaveMano,
      auditoriaRonda
    });

    await cederEventLoop();
  }

  const precisionGlobal = calcularPrecisionDesdePerdidas(sumaPerdidaGlobal, contadoresGlobal.evaluadas);
  const momentosClaveGlobal = jugadasGlobal.filter(
    (j) => j.esMomentoClave && (j.esHumano || j.esHitoClave)
  );
  const nivelBots = typeof partida.nivelBots === 'number'
    ? partida.nivelBots
    : (manosResultado[0] && manosResultado[0].auditoriaRonda ? manosResultado[0].auditoriaRonda.nivelBots : 5);
  const usarSenalRapida = resolverUsoSenalRapida(nivelBots, partida.usarSenalRapida === true);

  return {
    ok: true,
    versionTutor: 1,
    partidaId: partida.partidaId || null,
    nombreHumano: partida.nombreHumano || 'Jugador',
    nivelBots,
    esPartidaRayosX: nivelBots === 7,
    usarSenalRapida,
    equipos: partida.equipos || { team1: { name: 'Nosotros' }, team2: { name: 'Rivales' } },
    marcador: partida.marcador || { team1: 0, team2: 0 },
    finalizada: Boolean(partida.finalizada),
    ganadorPartidoTeamId: partida.ganadorPartidoTeamId || null,
    generadaEn: new Date().toISOString(),
    tiempoMs: Date.now() - inicioTotal,
    simulacionesTotales,
    global: {
      precisionPct: precisionGlobal,
      contadores: contadoresGlobal,
      curvaVentaja: curvaGlobal,
      totalJugadas: jugadasGlobal.length,
      totalMomentosClave: momentosClaveGlobal.length
    },
    manos: manosResultado,
    jugadas: jugadasGlobal,
    momentosClave: momentosClaveGlobal
  };
}

module.exports = {
  SIMBOLOS_TUTOR,
  reconstruirEstadoHastaPaso,
  auditarRondaMonteCarlo,
  auditarPartidaCompleta,
  clasificarJugada
};
