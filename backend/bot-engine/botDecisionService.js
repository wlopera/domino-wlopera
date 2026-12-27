'use strict';

/**
 * BotDecisionService — Orquestador agnóstico de decisiones para Bots Avanzados.
 *
 * Invariantes:
 * - Cero dependencias de Express o Socket.IO (listo para reutilizar en Modo Torneo).
 * - Cascada estricta:
 *   1) Salida libre: doctrina venezolana mejorada (prioridad #1 dobles en pelo 4/5/6);
 *      N2/N3 refinan salidas abiertas con MC (+ Gemini en N3 ante empate < 8%).
 *   2) Desde 2da ficha: deduplicación espejo -> veto de tranca sin 100% certeza ->
 *      jugada obligada (0 ms) -> N1 heurística / N2 MC (fallback N1) /
 *      N3 MC + Gemini selectivo (< 8% empate + tope/mano + API key, fallback MC #1).
 */

const fs = require('fs');
const path = require('path');

const { construirContextoBot } = require('./contextoBot');
const { claveFicha } = require('./memoriaPublica');
const { evaluarSalidaLibre } = require('./reglasSalida');
const { decidirNivel1 } = require('./heuristicaNivel1');
const { evaluarOpcionesMonteCarlo } = require('./monteCarlo');
const {
  evaluarFinalDosFichas,
  evaluarSolverFinales,
  SOLVER_DEFECTO
} = require('./solverFinales');
const { consultarGeminiBot, consultarGeminiNivel4, estaGeminiDisponible } = require('./geminiStrategist');
const { decidirNivel4 } = require('./orquestadorNivel4');

const RUTA_CONFIG_DEFECTO = path.join(__dirname, 'config', 'bots_avanzados_config.json');

function cargarConfigDefecto() {
  return JSON.parse(fs.readFileSync(RUTA_CONFIG_DEFECTO, 'utf8'));
}

function normalizarNivel(nivel) {
  if (typeof nivel === 'string') {
    const limpio = nivel.trim().toUpperCase();
    if (limpio === 'N4' || limpio === '4') return 4;
    if (limpio === 'N3' || limpio === '3') return 3;
    if (limpio === 'N2' || limpio === '2') return 2;
    if (limpio === 'N1' || limpio === '1') return 1;
  }
  const n = Number(nivel);
  if (n === 1 || n === 2 || n === 3 || n === 4) return n;
  return 2;
}

function formatearRankingParaTelemetria(rankingMC) {
  return rankingMC.map((item, idx) => ({
    id: `OP_${idx + 1}`,
    tile: { left: item.tile.left, right: item.tile.right },
    extreme: item.extreme,
    nuevaPunta: item.nuevaPunta,
    winRatePct: item.winRatePct,
    difPuntosProm: item.difPuntosProm,
    ...(typeof item.probCierre100Pct === 'number' ? { probCierre100Pct: item.probCierre100Pct } : {}),
    playouts: item.playouts,
    pinchaRivalSiguiente: Boolean(item.pinchaRivalSiguiente),
    cierraMesa: Boolean(item.cierraMesa),
    tranca100Segura: Boolean(item.tranca100Segura)
  }));
}

function construirTelemetriaContexto(contexto) {
  if (!contexto) {
    return {
      rolMano: null,
      alertaRivalUnaFicha: null,
      creenciasResumen: null
    };
  }
  const c = contexto.creencias || null;
  return {
    rolMano: contexto.rolMano || null,
    alertaRivalUnaFicha: contexto.alertaRivalUnaFicha || null,
    creenciasResumen: c
      ? {
          consistente: Boolean(c.consistente),
          totalDetectadas100: c.totalDetectadas100 || 0,
          fichasDetectadas100: c.fichasDetectadas100 || {},
          fallasExtendidas100: c.fallasExtendidas100 || {},
          resumenProbabilistico: c.resumenProbabilistico || null
        }
      : null
  };
}

function enriquecerRankingParaCoach(rankingFormateado, contexto) {
  const mem = contexto.memoria;
  const { rivalSiguiente, companero, rivalAnterior } = contexto.roles;
  const extIzq = mem.tablero.extremos.leftValue;
  const extDer = mem.tablero.extremos.rightValue;

  const pintasCompanero = new Set(companero.pintasAbiertas || []);
  const fallasCompanero = new Set(companero.fallasConfirmadas || []);
  const pintasRivales = new Set([
    ...(rivalAnterior.pintasAbiertas || []),
    ...(rivalSiguiente.pintasAbiertas || [])
  ]);

  return rankingFormateado.map((op) => {
    const claveOp = claveFicha(op.tile);
    const manoRestante = contexto.mano.filter((t) => claveFicha(t) !== claveOp);
    const pipsRestantes = manoRestante.reduce((acc, t) => acc + t.left + t.right, 0);
    const nuevaPunta = op.nuevaPunta;
    const pintaCubierta = op.extreme === 'LEFT'
      ? extIzq
      : op.extreme === 'RIGHT'
        ? extDer
        : null;
    const otroExtremo = op.extreme === 'LEFT'
      ? extDer
      : op.extreme === 'RIGHT'
        ? extIzq
        : null;

    const respaldoPropio = nuevaPunta === null || nuevaPunta === undefined
      ? 0
      : manoRestante.filter((t) => t.left === nuevaPunta || t.right === nuevaPunta).length;
    const oxigenoAjeno = nuevaPunta === null || nuevaPunta === undefined
      ? null
      : (contexto.oxigenoOculto[nuevaPunta] ?? 0);

    let fichaCuadreSiguiente = null;
    if (op.extreme !== 'CENTER' && nuevaPunta !== null && otroExtremo !== null && nuevaPunta !== otroExtremo) {
      const clavePuente = `${Math.max(nuevaPunta, otroExtremo)}-${Math.min(nuevaPunta, otroExtremo)}`;
      const puente = manoRestante.find((t) => claveFicha(t) === clavePuente);
      if (puente) {
        fichaCuadreSiguiente = `[${Math.max(puente.left, puente.right)}|${Math.min(puente.left, puente.right)}]`;
      }
    }

    const p = Math.max(0, Math.min(1, (Number(op.winRatePct) || 0) / 100));
    const n = Math.max(1, Number(op.playouts) || 1);
    const margenErrorPct = Number((1.96 * Math.sqrt((p * (1 - p)) / n) * 100).toFixed(1));

    return {
      ...op,
      margenErrorPct,
      pipsRestantes,
      respaldoPropio,
      oxigenoAjeno,
      mataLaPinta: oxigenoAjeno === 0 && respaldoPropio === 0,
      esCuadre: op.extreme !== 'CENTER' && nuevaPunta !== null && nuevaPunta === otroExtremo,
      fichaCuadreSiguiente,
      apoyaCompanero: nuevaPunta !== null && pintasCompanero.has(nuevaPunta),
      tapaCompanero: pintaCubierta !== null && pintasCompanero.has(pintaCubierta) && nuevaPunta !== pintaCubierta,
      cortaRival: pintaCubierta !== null && pintasRivales.has(pintaCubierta) && nuevaPunta !== pintaCubierta,
      companeroFalla: nuevaPunta !== null && fallasCompanero.has(nuevaPunta)
    };
  });
}

function construirResumenMesaCoach(contexto) {
  const mem = contexto.memoria;
  const { rivalSiguiente, companero, rivalAnterior } = contexto.roles;
  return {
    extremos: { ...mem.tablero.extremos },
    totalFichasEnMesa: mem.tablero.totalFichasEnMesa,
    oxigenoOculto: { ...contexto.oxigenoOculto },
    pintasMuertas: [...contexto.pintasMuertas],
    balancePuntos: contexto.balancePuntos || null,
    rolMano: contexto.rolMano || null,
    alertaRivalUnaFicha: contexto.alertaRivalUnaFicha || null,
    creenciasResumen: construirTelemetriaContexto(contexto).creenciasResumen,
    actores: [
      {
        rol: 'Compañero',
        nombre: companero.nombre,
        fichas: companero.fichasEnMano,
        fallas: [...companero.fallasConfirmadas],
        pintasAbiertas: [...companero.pintasAbiertas]
      },
      {
        rol: 'Rival der.',
        nombre: rivalSiguiente.nombre,
        fichas: rivalSiguiente.fichasEnMano,
        fallas: [...rivalSiguiente.fallasConfirmadas],
        pintasAbiertas: [...rivalSiguiente.pintasAbiertas]
      },
      {
        rol: 'Rival izq.',
        nombre: rivalAnterior.nombre,
        fichas: rivalAnterior.fichasEnMano,
        fallas: [...rivalAnterior.fallasConfirmadas],
        pintasAbiertas: [...rivalAnterior.pintasAbiertas]
      }
    ]
  };
}

/**
 * Crea una instancia del servicio de decisión (puede recibir config y estrategia Gemini inyectable).
 */
function crearBotDecisionService(opciones = {}) {
  const config = opciones.config || cargarConfigDefecto();
  const consultarGeminiBotFn = opciones.consultarGeminiBot !== undefined
    ? opciones.consultarGeminiBot
    : (estaGeminiDisponible() ? consultarGeminiBot : null);
  const consultarGeminiNivel4Fn = opciones.consultarGeminiNivel4 !== undefined
    ? opciones.consultarGeminiNivel4
    : (estaGeminiDisponible() ? consultarGeminiNivel4 : null);
  const evaluarMCN4Fn = typeof opciones.evaluarMCN4 === 'function'
    ? opciones.evaluarMCN4
    : evaluarOpcionesMonteCarlo;

  /**
   * Resuelve la jugada óptima para un bot según su perfil ({ nivel, permitirGemini, llamadasGeminiUsadas }).
   */
  async function getMove(memoria, botId, manoBot, perfil = {}) {
    const inicio = Date.now();
    const perfilObj = typeof perfil === 'string' ? { nivel: perfil } : (perfil || {});
    const nivel = normalizarNivel(
      perfilObj.nivel !== undefined ? perfilObj.nivel : perfilObj.perfil
    );
    const cfgNivel = config.niveles[String(nivel)] || config.niveles['2'];
    const contexto = construirContextoBot(memoria, botId, manoBot, {
      requireDoubleSix: perfilObj.requireDoubleSix,
      creencias: config.creencias
    });
    const telemetriaContexto = construirTelemetriaContexto(contexto);

    // Sin jugadas legales -> pasar
    if (contexto.candidatas.length === 0) {
      return {
        tile: null,
        extreme: null,
        pasar: true,
        decisionMeta: {
          nivel,
          origen: 'sin_jugadas',
          motivo: 'Sin jugadas legales disponibles.',
          tiempoMs: Date.now() - inicio,
          rankingMC: [],
          respuestaGemini: null,
          vetadasTranca: 0,
          usoGemini: false,
          ...telemetriaContexto
        }
      };
    }

    // ---------------------------------------------------------
    // RAMA A: SALIDA (board.length === 0)
    // ---------------------------------------------------------
    if (contexto.esTableroVacio) {
      const evalSalida = evaluarSalidaLibre(contexto.mano, {
        requireDoubleSix: contexto.requireDoubleSix,
        marcadorRival: contexto.marcador.rivales
      });

      const debeRefinarSalidaConMC =
        nivel >= 2 &&
        Boolean(config.monteCarlo.simularSalidasAbiertas) &&
        evalSalida.esAbierta &&
        evalSalida.candidatasTop.length >= 2;

      if (!debeRefinarSalidaConMC) {
        const origen = contexto.requireDoubleSix ? 'obligada' : 'doctrina_salida';
        return {
          tile: evalSalida.jugadaRecomendada.tile,
          extreme: 'CENTER',
          pasar: false,
          decisionMeta: {
            nivel,
            origen,
            reglaId: evalSalida.reglaId,
            motivo: evalSalida.descripcion,
            tiempoMs: Date.now() - inicio,
            rankingMC: [],
            respuestaGemini: null,
            vetadasTranca: 0,
            usoGemini: false,
            ...telemetriaContexto
          }
        };
      }

      // Salida abierta en N4: orquestador multi-estrategia sobre Top candidatas
      if (nivel === 4) {
        return decidirNivel4({
          contexto,
          candidatas: evalSalida.candidatasTop,
          config,
          perfil: perfilObj,
          inicio,
          reglaSalidaId: evalSalida.reglaId,
          evaluarMCFn: evaluarMCN4Fn,
          consultarGeminiNivel4Fn
        });
      }

      // Salida abierta en N2/N3: evaluar Top 2-3 candidatas con Monte Carlo (+ Gemini en N3 si empate)
      return resolverConMonteCarloYGemini({
        contexto,
        candidatas: evalSalida.candidatasTop,
        nivel,
        cfgNivel,
        perfil: perfilObj,
        inicio,
        reglaSalidaId: evalSalida.reglaId,
        fallbackSalida: evalSalida
      });
    }

    // ---------------------------------------------------------
    // RAMA B: 2da FICHA EN ADELANTE (board.length >= 1)
    // ---------------------------------------------------------

    // B1. Una sola candidata tras deduplicar espejo y aplicar veto de tranca 100%
    if (contexto.candidatas.length === 1) {
      const unica = contexto.candidatas[0];
      const motivo = contexto.vetadasTranca.length > 0
        ? 'Única jugada segura tras vetar cierre de mesa sin certeza 100%.'
        : 'Jugada obligada (única opción tácticamente distinta).';
      return {
        tile: unica.tile,
        extreme: unica.extreme,
        pasar: false,
        decisionMeta: {
          nivel,
          origen: 'obligada',
          motivo,
          tiempoMs: Date.now() - inicio,
          rankingMC: [],
          respuestaGemini: null,
          vetadasTranca: contexto.vetadasTranca.length,
          usoGemini: false,
          ...telemetriaContexto
        }
      };
    }

    // B2. Dominó inmediato, Tranca 100% segura o Auto-dominó forzado en 2 fichas -> ejecutar en 0 ms
    const dominoInmediato = contexto.candidatas.find(
      (c) => c.evaluacionTranca && c.evaluacionTranca.esDominoInmediato
    );
    if (dominoInmediato) {
      return {
        tile: dominoInmediato.tile,
        extreme: dominoInmediato.extreme,
        pasar: false,
        decisionMeta: {
          nivel,
          origen: 'obligada',
          motivo: 'Última ficha en mano: victoria inmediata por dominó.',
          tiempoMs: Date.now() - inicio,
          rankingMC: [],
          respuestaGemini: null,
          vetadasTranca: contexto.vetadasTranca.length,
          usoGemini: false,
          ...telemetriaContexto
        }
      };
    }

    const trancaSegura = contexto.candidatas.find(
      (c) => c.evaluacionTranca && c.evaluacionTranca.cierraMesa && c.evaluacionTranca.tranca100Segura
    );
    if (trancaSegura) {
      const t = trancaSegura.evaluacionTranca;
      return {
        tile: trancaSegura.tile,
        extreme: trancaSegura.extreme,
        pasar: false,
        decisionMeta: {
          nivel,
          origen: 'tranca_100_segura',
          motivo: `Tranca 100% ganadora (peor caso ${t.peorCasoNosotros} vs ${t.peorCasoRivales} pts).`,
          tiempoMs: Date.now() - inicio,
          rankingMC: [],
          respuestaGemini: null,
          vetadasTranca: contexto.vetadasTranca.length,
          usoGemini: false,
          ...telemetriaContexto
        }
      };
    }

    const evalDosFichas = evaluarFinalDosFichas(contexto);
    if (evalDosFichas.encontrada && evalDosFichas.mejorCandidata) {
      const ganadora2 = evalDosFichas.mejorCandidata;
      return {
        tile: ganadora2.tile,
        extreme: ganadora2.extreme,
        pasar: false,
        decisionMeta: {
          nivel,
          origen: 'auto_domino_2_fichas',
          motivo: `Auto-dominó garantizado en 2 turnos: ${evalDosFichas.razon}.`,
          tiempoMs: Date.now() - inicio,
          rankingMC: [],
          respuestaGemini: null,
          vetadasTranca: contexto.vetadasTranca.length,
          usoGemini: false,
          autoDomino2Fichas: {
            aplica: true,
            encontrada: true,
            razon: evalDosFichas.razon,
            candidatasGanadoras: evalDosFichas.candidatasGanadoras.map((g) => ({
              tile: { left: g.candidata.tile.left, right: g.candidata.tile.right },
              extreme: g.candidata.extreme,
              segundaFicha: { left: g.segundaFicha.left, right: g.segundaFicha.right },
              esCuadreSellado: g.esCuadreSellado
            }))
          },
          ...telemetriaContexto
        }
      };
    }

    // B3. Nivel 1 -> Heurística rápida backend (< 5 ms, sin MC ni Gemini)
    if (nivel === 1 || !cfgNivel.usaMonteCarlo) {
      const resN1 = decidirNivel1(contexto);
      return {
        tile: resN1.jugada.tile,
        extreme: resN1.jugada.extreme,
        pasar: false,
        decisionMeta: {
          nivel: 1,
          origen: resN1.origen,
          motivo: resN1.motivo,
          tiempoMs: Date.now() - inicio,
          rankingMC: [],
          rankingN1: resN1.ranking,
          respuestaGemini: null,
          vetadasTranca: contexto.vetadasTranca.length,
          usoGemini: false,
          ...telemetriaContexto
        }
      };
    }

    // B3b. Nivel 4 -> Orquestador multi-estrategia aislado (Pasos 1, 2, 4 -> Gemini en ambigüedad -> Matriz)
    if (nivel === 4) {
      return decidirNivel4({
        contexto,
        candidatas: contexto.candidatas,
        config,
        perfil: perfilObj,
        inicio,
        reglaSalidaId: null,
        evaluarMCFn: evaluarMCN4Fn,
        consultarGeminiNivel4Fn
      });
    }

    // B4. Nivel 2 y Nivel 3 -> Monte Carlo (+ Gemini selectivo en N3)
    return resolverConMonteCarloYGemini({
      contexto,
      candidatas: contexto.candidatas,
      nivel,
      cfgNivel,
      perfil: perfilObj,
      inicio,
      reglaSalidaId: null,
      fallbackSalida: null
    });
  }

  async function resolverConMonteCarloYGemini({
    contexto,
    candidatas,
    nivel,
    cfgNivel,
    perfil,
    inicio,
    reglaSalidaId,
    fallbackSalida
  }) {
    const telemetriaContexto = construirTelemetriaContexto(contexto);
    const playoutsPorOpcion = typeof perfil.playoutsPorOpcion === 'number'
      ? perfil.playoutsPorOpcion
      : cfgNivel.playoutsPorOpcion;
    const timeoutMcMs = typeof perfil.timeoutMcMs === 'number'
      ? perfil.timeoutMcMs
      : cfgNivel.timeoutMs;

    const cfgSolver = config.solverFinales || {};
    const nivelesSolver = Array.isArray(cfgSolver.habilitadoEnNiveles)
      ? cfgSolver.habilitadoEnNiveles
      : [2, 3, 4];
    const maxOcultasSolver = typeof cfgSolver.maxFichasOcultas === 'number'
      ? cfgSolver.maxFichasOcultas
      : SOLVER_DEFECTO.maxFichasOcultas;
    const totalOcultas = Array.isArray(contexto.fichasOcultas) ? contexto.fichasOcultas.length : 99;
    const intentarSolver =
      perfil.usarSolverFinales !== false &&
      !contexto.esTableroVacio &&
      nivelesSolver.includes(nivel) &&
      totalOcultas <= maxOcultasSolver;

    let resultadoMC = null;
    let fuenteSimulacion = 'monte_carlo';
    let resumenSolverFinales = null;

    if (intentarSolver) {
      const resSolver = evaluarSolverFinales(contexto, candidatas, {
        ...cfgSolver,
        rng: perfil.rng
      });
      if (resSolver && resSolver.ok && Array.isArray(resSolver.ranking) && resSolver.ranking.length > 0) {
        resultadoMC = resSolver;
        fuenteSimulacion = 'solver_exacto';
        resumenSolverFinales = {
          esExacto: Boolean(resSolver.esExacto),
          mundosEvaluados: resSolver.mundosEvaluados || 0,
          totalMundosEnumerados: resSolver.totalMundosEnumerados || resSolver.mundosEvaluados || 0,
          totalFichasOcultas: resSolver.totalFichasOcultas || totalOcultas,
          probCierre100Pct: resSolver.probCierre100Pct || 0,
          nodosEvaluados: resSolver.nodosEvaluados || 0,
          tiempoMs: resSolver.tiempoMs || 0,
          timeoutAlcanzado: Boolean(resSolver.timeoutAlcanzado)
        };
      }
    }

    if (!resultadoMC) {
      resultadoMC = await evaluarOpcionesMonteCarlo(contexto, candidatas, {
        playoutsPorOpcion,
        timeoutMs: timeoutMcMs,
        maxReintentosDeterminizacion: config.monteCarlo.maxReintentosDeterminizacion,
        maxTurnosPlayout: config.monteCarlo.maxTurnosPlayout,
        loteSetImmediate: config.monteCarlo.loteSetImmediate,
        rng: perfil.rng
      });
      fuenteSimulacion = 'monte_carlo';
    }

    // Si Monte Carlo falla o no logra ninguna muestra antes del timeout -> fallback a Nivel 1
    if (!resultadoMC.ok || resultadoMC.ranking.length === 0) {
      if (fallbackSalida) {
        return {
          tile: fallbackSalida.jugadaRecomendada.tile,
          extreme: 'CENTER',
          pasar: false,
          decisionMeta: {
            nivel,
            origen: 'fallback_n1',
            fuenteSimulacion,
            reglaId: reglaSalidaId,
            motivo: `Fallback a doctrina de salida (${resultadoMC.motivoFallo || 'sin muestras MC'}).`,
            tiempoMs: Date.now() - inicio,
            rankingMC: [],
            respuestaGemini: null,
            vetadasTranca: contexto.vetadasTranca.length,
            usoGemini: false,
            solverFinales: null,
            ...telemetriaContexto
          }
        };
      }

      const resN1 = decidirNivel1(contexto);
      return {
        tile: resN1.jugada.tile,
        extreme: resN1.jugada.extreme,
        pasar: false,
        decisionMeta: {
          nivel,
          origen: 'fallback_n1',
          fuenteSimulacion,
          motivo: `Fallback a Nivel 1 (${resultadoMC.motivoFallo || 'timeout MC'}). ${resN1.motivo}`,
          tiempoMs: Date.now() - inicio,
          rankingMC: [],
          respuestaGemini: null,
          vetadasTranca: contexto.vetadasTranca.length,
          usoGemini: false,
          solverFinales: null,
          ...telemetriaContexto
        }
      };
    }

    const rankingFormateado = formatearRankingParaTelemetria(resultadoMC.ranking);
    const mejorMC = resultadoMC.ranking[0];
    const segundoMC = resultadoMC.ranking[1] || null;
    const brechaPct = segundoMC
      ? Number((mejorMC.winRatePct - segundoMC.winRatePct).toFixed(1))
      : 100;

    // Evaluar si Nivel 3 debe consultar a Gemini (mezcla: empate técnico < 8% + tope por mano)
    const permitirGemini = perfil.permitirGemini !== false;
    const umbralEmpatePct = typeof perfil.umbralEmpatePct === 'number'
      ? perfil.umbralEmpatePct
      : config.gemini.umbralEmpatePct;
    const limiteMano = typeof perfil.maxLlamadasPorMano === 'number'
      ? perfil.maxLlamadasPorMano
      : config.gemini.maxLlamadasPorMano;
    const usadasMano = Number(perfil.llamadasGeminiUsadas) || 0;

    const solverExactoResolvioPuntos =
      fuenteSimulacion === 'solver_exacto' &&
      resumenSolverFinales &&
      resumenSolverFinales.esExacto &&
      Boolean(segundoMC) &&
      brechaPct <= 1.5 &&
      (mejorMC.difPuntosProm - segundoMC.difPuntosProm) >= 2.0;

    const hayEmpateTecnico = Boolean(segundoMC) && brechaPct < umbralEmpatePct && !solverExactoResolvioPuntos;
    const hayCupoGemini = usadasMano < limiteMano;

    const debeConsultarGemini =
      nivel === 3 &&
      cfgNivel.usaGemini &&
      permitirGemini &&
      Boolean(consultarGeminiBotFn) &&
      hayEmpateTecnico &&
      hayCupoGemini;

    if (debeConsultarGemini) {
      const resGemini = await consultarGeminiBotFn(contexto, rankingFormateado, {
        timeoutMs: config.gemini.timeoutMs,
        temperatura: config.gemini.temperaturaBot,
        maxTokens: config.gemini.maxTokensBot,
        playoutsPorOpcion
      });

      if (resGemini && resGemini.ok && resGemini.jugadaValida) {
        return {
          tile: resGemini.jugadaValida.tile,
          extreme: resGemini.jugadaValida.extreme,
          pasar: false,
          decisionMeta: {
            nivel,
            origen: 'gemini',
            fuenteSimulacion,
            reglaId: reglaSalidaId,
            motivo: resGemini.respuesta.motivoPrincipal || 'Decisión táctica de Gemini ante empate técnico.',
            tiempoMs: Date.now() - inicio,
            tiempoMcMs: resultadoMC.tiempoMs,
            tiempoGeminiMs: resGemini.tiempoMs,
            playoutsTotales: resultadoMC.playoutsTotales,
            brechaMcPct: brechaPct,
            rankingMC: rankingFormateado,
            respuestaGemini: resGemini.respuesta,
            vetadasTranca: contexto.vetadasTranca.length,
            usoGemini: true,
            solverFinales: resumenSolverFinales,
            ...telemetriaContexto
          }
        };
      }

      // Fallback automático al #1 de Monte Carlo / Solver cuando Gemini falla, vence timeout o responde ilegal
      return {
        tile: mejorMC.tile,
        extreme: mejorMC.extreme,
        pasar: false,
        decisionMeta: {
          nivel,
          origen: 'fallback_mc',
          fuenteSimulacion,
          reglaId: reglaSalidaId,
          motivo: `Fallback automático a ${fuenteSimulacion === 'solver_exacto' ? 'Solver' : 'MC'} #1 (${mejorMC.winRatePct}% victoria): ${resGemini ? resGemini.error : 'sin respuesta Gemini'}.`,
          tiempoMs: Date.now() - inicio,
          tiempoMcMs: resultadoMC.tiempoMs,
          playoutsTotales: resultadoMC.playoutsTotales,
          brechaMcPct: brechaPct,
          rankingMC: rankingFormateado,
          respuestaGemini: null,
          vetadasTranca: contexto.vetadasTranca.length,
          usoGemini: Boolean(resGemini && resGemini.consumioLlamada),
          solverFinales: resumenSolverFinales,
          ...telemetriaContexto
        }
      };
    }

    // Nivel 2 o Nivel 3 sin necesidad de Gemini (ganador claro, solver exacto o sin cupo)
    const notaNoGemini = nivel === 3 && solverExactoResolvioPuntos
      ? ' (resuelto exactamente por Solver α-β en diferencial de puntos, sin llamar a Gemini)'
      : nivel === 3 && !hayEmpateTecnico
        ? ` (ganador claro: brecha ${brechaPct}% >= ${umbralEmpatePct}%, sin llamar a Gemini)`
        : nivel === 3 && !hayCupoGemini
          ? ` (tope Gemini por mano alcanzado: ${usadasMano}/${limiteMano})`
          : '';

    const origenFinal = fuenteSimulacion === 'solver_exacto' ? 'solver_exacto' : 'monte_carlo';
    const etiquetaMotor = fuenteSimulacion === 'solver_exacto'
      ? (resumenSolverFinales && resumenSolverFinales.esExacto ? 'Solver Exacto α-β' : 'Solver Finales α-β')
      : 'Monte Carlo';
    const unidad = fuenteSimulacion === 'solver_exacto' ? 'mundos' : 'muestras';

    return {
      tile: mejorMC.tile,
      extreme: mejorMC.extreme,
      pasar: false,
      decisionMeta: {
        nivel,
        origen: origenFinal,
        fuenteSimulacion,
        reglaId: reglaSalidaId,
        motivo: `${etiquetaMotor} (${mejorMC.playouts} ${unidad}): [${mejorMC.tile.left}|${mejorMC.tile.right}] con ${mejorMC.winRatePct}% victoria y ${mejorMC.difPuntosProm >= 0 ? '+' : ''}${mejorMC.difPuntosProm} pts promedio${notaNoGemini}.`,
        tiempoMs: Date.now() - inicio,
        tiempoMcMs: resultadoMC.tiempoMs,
        playoutsTotales: resultadoMC.playoutsTotales,
        brechaMcPct: brechaPct,
        rankingMC: rankingFormateado,
        respuestaGemini: null,
        vetadasTranca: contexto.vetadasTranca.length,
        usoGemini: false,
        solverFinales: resumenSolverFinales,
        ...telemetriaContexto
      }
    };
  }

  /**
   * Evalúa el turno del humano bajo demanda usando estrictamente MemoriaPublica + mano humana.
   * Nunca inspecciona las manos ocultas de los bots.
   */
  async function evaluarTurnoHumanoMC(memoria, humanoId, manoHumano, opciones = {}) {
    const inicio = Date.now();
    const contexto = construirContextoBot(memoria, humanoId, manoHumano, {
      requireDoubleSix: opciones.requireDoubleSix,
      creencias: config.creencias
    });

    if (contexto.candidatas.length === 0) {
      return {
        ok: true,
        sinJugadas: true,
        rankingMC: [],
        vetadasTranca: [],
        doctrinaSalida: null,
        tiempoMs: Date.now() - inicio,
        contexto
      };
    }

    let doctrinaSalida = null;
    let candidatasAEvaluar = contexto.candidatas;

    if (contexto.esTableroVacio) {
      doctrinaSalida = evaluarSalidaLibre(contexto.mano, {
        requireDoubleSix: contexto.requireDoubleSix,
        marcadorRival: contexto.marcador.rivales
      });
      // En Coach humano evaluamos todas las legales (salvo salida obligada [6|6]) para que pueda comparar su idea
      candidatasAEvaluar = contexto.requireDoubleSix
        ? [doctrinaSalida.jugadaRecomendada]
        : contexto.candidatas;
    }

    const playouts = Number(opciones.playoutsPorOpcion)
      || Number(config.monteCarlo.coachPlayoutsPorOpcion)
      || 600;
    const timeoutMs = Number(opciones.timeoutMs)
      || Number(config.monteCarlo.coachTimeoutMs)
      || 1200;

    const cfgSolver = config.solverFinales || {};
    const maxOcultasSolver = typeof cfgSolver.maxFichasOcultas === 'number'
      ? cfgSolver.maxFichasOcultas
      : SOLVER_DEFECTO.maxFichasOcultas;
    const totalOcultas = Array.isArray(contexto.fichasOcultas) ? contexto.fichasOcultas.length : 99;

    let resultadoMC = null;
    let fuenteSimulacion = 'monte_carlo';
    let resumenSolverFinales = null;

    if (
      opciones.usarSolverFinales !== false &&
      !contexto.esTableroVacio &&
      totalOcultas <= maxOcultasSolver
    ) {
      const resSolver = evaluarSolverFinales(contexto, candidatasAEvaluar, {
        ...cfgSolver,
        rng: opciones.rng
      });
      if (resSolver && resSolver.ok && Array.isArray(resSolver.ranking) && resSolver.ranking.length > 0) {
        resultadoMC = resSolver;
        fuenteSimulacion = 'solver_exacto';
        resumenSolverFinales = {
          esExacto: Boolean(resSolver.esExacto),
          mundosEvaluados: resSolver.mundosEvaluados || 0,
          totalMundosEnumerados: resSolver.totalMundosEnumerados || resSolver.mundosEvaluados || 0,
          totalFichasOcultas: resSolver.totalFichasOcultas || totalOcultas,
          probCierre100Pct: resSolver.probCierre100Pct || 0,
          nodosEvaluados: resSolver.nodosEvaluados || 0,
          tiempoMs: resSolver.tiempoMs || 0,
          timeoutAlcanzado: Boolean(resSolver.timeoutAlcanzado)
        };
      }
    }

    if (!resultadoMC) {
      resultadoMC = await evaluarOpcionesMonteCarlo(contexto, candidatasAEvaluar, {
        playoutsPorOpcion: playouts,
        timeoutMs,
        maxReintentosDeterminizacion: config.monteCarlo.maxReintentosDeterminizacion,
        maxTurnosPlayout: config.monteCarlo.maxTurnosPlayout,
        loteSetImmediate: config.monteCarlo.loteSetImmediate,
        rng: opciones.rng
      });
      fuenteSimulacion = 'monte_carlo';
    }

    const rankingFormateado = resultadoMC.ok
      ? enriquecerRankingParaCoach(formatearRankingParaTelemetria(resultadoMC.ranking), contexto)
      : [];

    const evalDos = evaluarFinalDosFichas(contexto);

    return {
      ok: resultadoMC.ok,
      sinJugadas: false,
      fuenteSimulacion,
      solverFinales: resumenSolverFinales,
      autoDomino2Fichas: evalDos.encontrada
        ? { aplica: true, encontrada: true, razon: evalDos.razon }
        : null,
      rankingMC: rankingFormateado,
      resumenMesa: construirResumenMesaCoach(contexto),
      vetadasTranca: contexto.vetadasTranca.map((v) => ({
        tile: v.tile,
        extreme: v.extreme,
        peorCasoNosotros: v.evaluacionTranca.peorCasoNosotros,
        peorCasoRivales: v.evaluacionTranca.peorCasoRivales
      })),
      doctrinaSalida: doctrinaSalida
        ? {
            reglaId: doctrinaSalida.reglaId,
            descripcion: doctrinaSalida.descripcion,
            tile: doctrinaSalida.jugadaRecomendada.tile
          }
        : null,
      playoutsTotales: resultadoMC.playoutsTotales || 0,
      tiempoMs: Date.now() - inicio,
      motivoFallo: resultadoMC.motivoFallo,
      contexto
    };
  }

  return {
    config,
    getMove,
    evaluarTurnoHumanoMC
  };
}

module.exports = {
  cargarConfigDefecto,
  crearBotDecisionService,
  formatearRankingParaTelemetria
};
