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
  evaluarPimcSolverAsync,
  SOLVER_DEFECTO
} = require('./solverFinales');
const {
  consultarGeminiBot,
  consultarGeminiNivel4,
  consultarGeminiNivel5,
  consultarGeminiNivel6,
  estaGeminiDisponible
} = require('./geminiStrategist');
const { decidirNivel4 } = require('./orquestadorNivel4');
const { decidirNivel5 } = require('./orquestadorNivel5');
const { decidirNivel6 } = require('./orquestadorNivel6');
const { decidirNivel7 } = require('./evaluadorNivel7');
const {
  CANALES_BOTS,
  parsearNivelBot
} = require('./catalogoNivelesBot');
const {
  esBotElegibleSenalRapida,
  evaluarSenalRapida,
  resolverUsoSenalRapida
} = require('./protocoloSenalRapida');

const CLAVE_CONTEXTO_SERVIDOR_N7 = Symbol('DOMINO_SERVIDOR_REPARTO_REAL_N7');
const CLAVE_TT_SERVIDOR_N7 = Symbol('DOMINO_SERVIDOR_TT_N7');
const CANALES_SERVIDOR_N7 = Object.freeze([CANALES_BOTS.BOTS_IA, CANALES_BOTS.HUMANO]);

const RUTA_CONFIG_DEFECTO = path.join(__dirname, 'config', 'bots_avanzados_config.json');

function cargarConfigDefecto() {
  return JSON.parse(fs.readFileSync(RUTA_CONFIG_DEFECTO, 'utf8'));
}

function normalizarNivel(nivel) {
  const parsed = parsearNivelBot(nivel);
  return parsed !== null ? parsed : 2;
}

/**
 * Construye un contenedor interno solo-servidor con el reparto real para N7 (Dios — Rayos X).
 * Rechaza canales no autorizados (TORNEO_IA / GUEST) retornando null.
 */
function crearContextoServidorNivel7({ manosReales, canal, ttPorEquipo = null } = {}) {
  const canalNorm = typeof canal === 'string' ? canal.trim().toUpperCase() : '';
  if (!CANALES_SERVIDOR_N7.includes(canalNorm)) {
    return null;
  }
  if (!manosReales || typeof manosReales !== 'object' || Array.isArray(manosReales)) {
    return null;
  }

  const copiaManos = {};
  const ids = Object.keys(manosReales);
  if (ids.length === 0) {
    return null;
  }

  for (let i = 0; i < ids.length; i++) {
    const pid = ids[i];
    const mano = manosReales[pid];
    if (!Array.isArray(mano)) {
      return null;
    }
    copiaManos[pid] = Object.freeze(
      mano.map((f) => {
        if (!f || typeof f.left !== 'number' || typeof f.right !== 'number') {
          return null;
        }
        return Object.freeze({ left: f.left, right: f.right });
      }).filter(Boolean)
    );
  }

  const contenedor = {
    canal: canalNorm,
    manosReales: Object.freeze(copiaManos)
  };
  Object.defineProperty(contenedor, CLAVE_CONTEXTO_SERVIDOR_N7, {
    value: true,
    enumerable: false,
    writable: false,
    configurable: false
  });
  if (
    ttPorEquipo &&
    typeof ttPorEquipo === 'object' &&
    ttPorEquipo.A instanceof Map &&
    ttPorEquipo.B instanceof Map
  ) {
    Object.defineProperty(contenedor, CLAVE_TT_SERVIDOR_N7, {
      value: ttPorEquipo,
      enumerable: false,
      writable: false,
      configurable: false
    });
  }
  return Object.freeze(contenedor);
}

/**
 * Verifica si un objeto corresponde a un contexto interno solo-servidor válido para N7.
 */
function esContextoServidorNivel7Valido(ctxInterno) {
  return Boolean(
    ctxInterno &&
    typeof ctxInterno === 'object' &&
    ctxInterno[CLAVE_CONTEXTO_SERVIDOR_N7] === true &&
    CANALES_SERVIDOR_N7.includes(ctxInterno.canal) &&
    ctxInterno.manosReales &&
    typeof ctxInterno.manosReales === 'object'
  );
}

/**
 * Extrae el contexto interno solo-servidor únicamente cuando el nivel solicitado es 7
 * y el contenedor es válido. Para N1–N6 siempre devuelve null (100% juego limpio).
 */
function extraerContextoServidorNivel7Seguro(ctxInterno, nivel) {
  if (nivel !== 7) {
    return null;
  }
  if (!esContextoServidorNivel7Valido(ctxInterno)) {
    return null;
  }
  return {
    canal: ctxInterno.canal,
    manosReales: ctxInterno.manosReales,
    ttPorEquipo: ctxInterno[CLAVE_TT_SERVIDOR_N7] || null
  };
}

function completarDecisionConSenal(decision, contexto, nivel, config = {}) {
  if (!decision) return decision;
  const usarSenalRapida = Boolean(contexto && contexto.usarSenalRapida === true);
  if (!esBotElegibleSenalRapida(nivel, false, usarSenalRapida) || decision.pasar || !decision.tile) {
    decision.senalRapida = false;
    return decision;
  }

  const esSalida = Boolean(contexto && contexto.esTableroVacio);
  let pintaGolpeada = null;
  if (!esSalida && contexto && contexto.memoria && contexto.memoria.tablero && contexto.memoria.tablero.extremos) {
    const ext = contexto.memoria.tablero.extremos;
    if (decision.extreme === 'LEFT') pintaGolpeada = ext.leftValue;
    else if (decision.extreme === 'RIGHT') pintaGolpeada = ext.rightValue;
  }

  const umbralSalidaLibre =
    config && config.nivel5 && typeof config.nivel5.umbralSalidaLibreFuerte === 'number'
      ? config.nivel5.umbralSalidaLibreFuerte
      : 3;

  const evalSenal = evaluarSenalRapida({
    nivelBot: nivel,
    usarSenalRapida,
    esHumano: false,
    manoAntes: contexto ? contexto.mano : [],
    ficha: decision.tile,
    extremo: decision.extreme,
    esSalida,
    esSalidaObligada: Boolean(esSalida && contexto && contexto.requireDoubleSix),
    pintaGolpeada,
    umbralSalidaLibre
  });

  decision.senalRapida = Boolean(evalSenal.senalRapida);
  return decision;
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
      creenciasResumen: null,
      presionPuntos: null
    };
  }
  const c = contexto.creencias || null;
  return {
    rolMano: contexto.rolMano || null,
    alertaRivalUnaFicha: contexto.alertaRivalUnaFicha || null,
    presionPuntos: contexto.presionPuntos || null,
    creenciasResumen: c
      ? {
          consistente: Boolean(c.consistente),
          totalDetectadas100: c.totalDetectadas100 || 0,
          fichasDetectadas100: c.fichasDetectadas100 || {},
          fallasExtendidas100: c.fallasExtendidas100 || {},
          pintasExclusivas100: c.pintasExclusivas100 || {},
          resumenSudoku: c.resumenSudoku || null,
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
  const consultarGeminiNivel5Fn = opciones.consultarGeminiNivel5 !== undefined
    ? opciones.consultarGeminiNivel5
    : (estaGeminiDisponible() ? consultarGeminiNivel5 : null);
  const consultarGeminiNivel6Fn = opciones.consultarGeminiNivel6 !== undefined
    ? opciones.consultarGeminiNivel6
    : (estaGeminiDisponible() ? consultarGeminiNivel6 : null);
  const evaluarMCN4Fn = typeof opciones.evaluarMCN4 === 'function'
    ? opciones.evaluarMCN4
    : evaluarOpcionesMonteCarlo;
  const evaluarMCN5Fn = typeof opciones.evaluarMCN5 === 'function'
    ? opciones.evaluarMCN5
    : evaluarMCN4Fn;
  const evaluarMCN6Fn = typeof opciones.evaluarMCN6 === 'function'
    ? opciones.evaluarMCN6
    : evaluarMCN5Fn;
  const evaluarPimcSolverN6Fn = typeof opciones.evaluarPimcSolverN6 === 'function'
    ? opciones.evaluarPimcSolverN6
    : evaluarPimcSolverAsync;

  /**
   * Resuelve la jugada óptima para un bot según su perfil ({ nivel, permitirGemini, llamadasGeminiUsadas }).
   * `contextoServidorInterno` es un canal solo-servidor exclusivo para N7 (nunca se copia a memoria ni telemetría).
   */
  async function getMove(memoria, botId, manoBot, perfil = {}, contextoServidorInterno = null) {
    const inicio = Date.now();
    const perfilObj = typeof perfil === 'string' ? { nivel: perfil } : (perfil || {});
    const nivel = normalizarNivel(
      perfilObj.nivel !== undefined ? perfilObj.nivel : perfilObj.perfil
    );
    const contextoServidorN7 = extraerContextoServidorNivel7Seguro(contextoServidorInterno, nivel);
    const cfgNivel = config.niveles[String(nivel)] || config.niveles['2'];
    const opcionesCreencias = nivel === 6
      ? {
          ...(config.creencias || {}),
          modoSudoku: true,
          maxIteracionesSudoku: (config.nivel6 && config.nivel6.maxIteracionesSudoku) || 24,
          usarLibroAperturas: true,
          turnosLibroAperturas: (config.nivel6 && config.nivel6.turnosLibroAperturas) || 4
        }
      : {
          ...(config.creencias || {}),
          modoSudoku: false,
          usarLibroAperturas: false
        };
    const usarSenalRapida = resolverUsoSenalRapida(
      nivel,
      typeof perfilObj.usarSenalRapida === 'boolean'
        ? perfilObj.usarSenalRapida
        : Boolean(memoria && memoria.meta && memoria.meta.usarSenalRapida === true)
    );
    const contexto = construirContextoBot(memoria, botId, manoBot, {
      requireDoubleSix: perfilObj.requireDoubleSix,
      nivelBot: nivel,
      esHumano: false,
      usarSenalRapida,
      creencias: opcionesCreencias
    });
    const telemetriaContexto = construirTelemetriaContexto(contexto);

    // ---------------------------------------------------------
    // RUTA DEDICADA N7 (Dios — Rayos X, solo servidor, 0 MC, 0 Gemini, sin `+`)
    // ---------------------------------------------------------
    if (nivel === 7) {
      const telemetriaN7 = {
        rolMano: contexto.rolMano || null,
        alertaRivalUnaFicha: contexto.alertaRivalUnaFicha || null,
        presionPuntos: null,
        creenciasResumen: null
      };
      const candidatasN7 = Array.isArray(contexto.jugadasUnicas) ? contexto.jugadasUnicas : [];

      if (candidatasN7.length === 0) {
        return completarDecisionConSenal({
          tile: null,
          extreme: null,
          pasar: true,
          decisionMeta: {
            nivel: 7,
            origen: 'sin_jugadas',
            motivo: 'Sin jugadas legales disponibles.',
            tiempoMs: Date.now() - inicio,
            rankingMC: [],
            respuestaGemini: null,
            vetadasTranca: 0,
            usoGemini: false,
            repartoRealDisponible: Boolean(contextoServidorN7),
            ...telemetriaN7
          }
        }, contexto, 7, config);
      }

      if (contexto.esTableroVacio && contexto.requireDoubleSix) {
        const evalSalida66 = evaluarSalidaLibre(contexto.mano, {
          requireDoubleSix: true,
          marcadorRival: contexto.marcador.rivales
        });
        return completarDecisionConSenal({
          tile: evalSalida66.jugadaRecomendada.tile,
          extreme: 'CENTER',
          pasar: false,
          decisionMeta: {
            nivel: 7,
            origen: 'obligada',
            reglaId: evalSalida66.reglaId,
            motivo: evalSalida66.descripcion,
            tiempoMs: Date.now() - inicio,
            rankingMC: [],
            respuestaGemini: null,
            vetadasTranca: 0,
            usoGemini: false,
            repartoRealDisponible: Boolean(contextoServidorN7),
            ...telemetriaN7
          }
        }, contexto, 7, config);
      }

      if (candidatasN7.length === 1) {
        const unicaN7 = candidatasN7[0];
        return completarDecisionConSenal({
          tile: unicaN7.tile,
          extreme: unicaN7.extreme,
          pasar: false,
          decisionMeta: {
            nivel: 7,
            origen: 'obligada',
            motivo: 'Jugada obligada (única opción tácticamente distinta).',
            tiempoMs: Date.now() - inicio,
            rankingMC: [],
            respuestaGemini: null,
            vetadasTranca: 0,
            usoGemini: false,
            repartoRealDisponible: Boolean(contextoServidorN7),
            ...telemetriaN7
          }
        }, contexto, 7, config);
      }

      if (!contexto.esTableroVacio && contexto.mano.length === 1) {
        const dominoN7 = candidatasN7[0];
        return completarDecisionConSenal({
          tile: dominoN7.tile,
          extreme: dominoN7.extreme,
          pasar: false,
          decisionMeta: {
            nivel: 7,
            origen: 'obligada',
            motivo: 'Última ficha en mano: victoria inmediata por dominó.',
            tiempoMs: Date.now() - inicio,
            rankingMC: [],
            respuestaGemini: null,
            vetadasTranca: 0,
            usoGemini: false,
            repartoRealDisponible: Boolean(contextoServidorN7),
            ...telemetriaN7
          }
        }, contexto, 7, config);
      }

      if (!contexto.esTableroVacio) {
        const evalDosN7 = evaluarFinalDosFichas(contexto);
        if (evalDosN7.encontrada && evalDosN7.mejorCandidata) {
          const ganadora2N7 = evalDosN7.mejorCandidata;
          return completarDecisionConSenal({
            tile: ganadora2N7.tile,
            extreme: ganadora2N7.extreme,
            pasar: false,
            decisionMeta: {
              nivel: 7,
              origen: 'auto_domino_2_fichas',
              motivo: 'Auto-dominó garantizado en 2 turnos.',
              tiempoMs: Date.now() - inicio,
              rankingMC: [],
              respuestaGemini: null,
              vetadasTranca: 0,
              usoGemini: false,
              repartoRealDisponible: Boolean(contextoServidorN7),
              ...telemetriaN7
            }
          }, contexto, 7, config);
        }
      }

      const resN7 = await decidirNivel7({
        contexto,
        candidatas: candidatasN7,
        contextoServidor: contextoServidorN7,
        config,
        perfil: perfilObj,
        inicio
      });
      return completarDecisionConSenal(resN7, contexto, 7, config);
    }

    // Sin jugadas legales -> pasar
    if (contexto.candidatas.length === 0) {
      return completarDecisionConSenal({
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
      }, contexto, nivel, config);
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
        nivel <= 6 &&
        Boolean(config.monteCarlo.simularSalidasAbiertas) &&
        evalSalida.esAbierta &&
        evalSalida.candidatasTop.length >= 2;

      if (!debeRefinarSalidaConMC) {
        const origen = contexto.requireDoubleSix ? 'obligada' : 'doctrina_salida';
        return completarDecisionConSenal({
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
        }, contexto, nivel, config);
      }

      // Salida abierta en N6 (Leyenda — ruta limpia acumulativa sobre N5)
      if (nivel === 6) {
        const resN6 = await decidirNivel6({
          contexto,
          candidatas: evalSalida.candidatasTop,
          config,
          perfil: perfilObj,
          inicio,
          reglaSalidaId: evalSalida.reglaId,
          evaluarMCFn: evaluarMCN6Fn,
          evaluarPimcSolverFn: evaluarPimcSolverN6Fn,
          consultarGeminiNivel6Fn
        });
        return completarDecisionConSenal(resN6, contexto, nivel, config);
      }

      // Salida abierta en N5
      if (nivel === 5) {
        const resN5 = await decidirNivel5({
          contexto,
          candidatas: evalSalida.candidatasTop,
          config,
          perfil: perfilObj,
          inicio,
          reglaSalidaId: evalSalida.reglaId,
          evaluarMCFn: evaluarMCN5Fn,
          consultarGeminiNivel5Fn
        });
        return completarDecisionConSenal(resN5, contexto, nivel, config);
      }

      // Salida abierta en N4: orquestador multi-estrategia sobre Top candidatas
      if (nivel === 4) {
        const resN4 = await decidirNivel4({
          contexto,
          candidatas: evalSalida.candidatasTop,
          config,
          perfil: perfilObj,
          inicio,
          reglaSalidaId: evalSalida.reglaId,
          evaluarMCFn: evaluarMCN4Fn,
          consultarGeminiNivel4Fn
        });
        return completarDecisionConSenal(resN4, contexto, nivel, config);
      }

      // Salida abierta en N2/N3: evaluar Top 2-3 candidatas con Monte Carlo (+ Gemini en N3 si empate)
      const resN23 = await resolverConMonteCarloYGemini({
        contexto,
        candidatas: evalSalida.candidatasTop,
        nivel,
        cfgNivel,
        perfil: perfilObj,
        inicio,
        reglaSalidaId: evalSalida.reglaId,
        fallbackSalida: evalSalida
      });
      return completarDecisionConSenal(resN23, contexto, nivel, config);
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
      return completarDecisionConSenal({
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
      }, contexto, nivel, config);
    }

    // B2. Dominó inmediato, Tranca 100% segura o Auto-dominó forzado en 2 fichas -> ejecutar en 0 ms
    const dominoInmediato = contexto.candidatas.find(
      (c) => c.evaluacionTranca && c.evaluacionTranca.esDominoInmediato
    );
    if (dominoInmediato) {
      return completarDecisionConSenal({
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
      }, contexto, nivel, config);
    }

    const trancaSegura = contexto.candidatas.find(
      (c) => c.evaluacionTranca && c.evaluacionTranca.cierraMesa && c.evaluacionTranca.tranca100Segura
    );
    if (trancaSegura) {
      const t = trancaSegura.evaluacionTranca;
      return completarDecisionConSenal({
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
      }, contexto, nivel, config);
    }

    const evalDosFichas = evaluarFinalDosFichas(contexto);
    if (evalDosFichas.encontrada && evalDosFichas.mejorCandidata) {
      const ganadora2 = evalDosFichas.mejorCandidata;
      return completarDecisionConSenal({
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
      }, contexto, nivel, config);
    }

    // B3. Nivel 1 -> Heurística rápida backend (< 5 ms, sin MC ni Gemini)
    if (nivel === 1 || !cfgNivel.usaMonteCarlo) {
      const resN1 = decidirNivel1(contexto);
      return completarDecisionConSenal({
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
      }, contexto, nivel, config);
    }

    // B3b. Nivel 4 -> Orquestador multi-estrategia aislado (Pasos 1, 2, 4 -> Gemini en ambigüedad -> Matriz)
    if (nivel === 4) {
      const resN4 = await decidirNivel4({
        contexto,
        candidatas: contexto.candidatas,
        config,
        perfil: perfilObj,
        inicio,
        reglaSalidaId: null,
        evaluarMCFn: evaluarMCN4Fn,
        consultarGeminiNivel4Fn
      });
      return completarDecisionConSenal(resN4, contexto, nivel, config);
    }

    // B3c. Nivel 6 -> Orquestador limpio y acumulativo (N6 ⊃ N5, 4-ply, PIMC-Solver <= 14, Gemini N6)
    if (nivel === 6) {
      const resN6 = await decidirNivel6({
        contexto,
        candidatas: contexto.candidatas,
        config,
        perfil: perfilObj,
        inicio,
        reglaSalidaId: null,
        evaluarMCFn: evaluarMCN6Fn,
        evaluarPimcSolverFn: evaluarPimcSolverN6Fn,
        consultarGeminiNivel6Fn
      });
      return completarDecisionConSenal(resN6, contexto, nivel, config);
    }

    // B3e. Nivel 5 -> Orquestador acumulativo N5 ⊃ N4
    if (nivel === 5) {
      const resN5 = await decidirNivel5({
        contexto,
        candidatas: contexto.candidatas,
        config,
        perfil: perfilObj,
        inicio,
        reglaSalidaId: null,
        evaluarMCFn: evaluarMCN5Fn,
        consultarGeminiNivel5Fn
      });
      return completarDecisionConSenal(resN5, contexto, nivel, config);
    }

    // B4. Nivel 2 y Nivel 3 -> Monte Carlo (+ Gemini selectivo en N3)
    const resN23 = await resolverConMonteCarloYGemini({
      contexto,
      candidatas: contexto.candidatas,
      nivel,
      cfgNivel,
      perfil: perfilObj,
      inicio,
      reglaSalidaId: null,
      fallbackSalida: null
    });
    return completarDecisionConSenal(resN23, contexto, nivel, config);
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

    // ---------------------------------------------------------
    // RUTA DEDICADA N7 (Dios — Rayos X, solo servidor, 0 MC, 0 Gemini, sin `+`)
    // ---------------------------------------------------------
    if (nivel === 7) {
      const telemetriaN7 = {
        rolMano: contexto.rolMano || null,
        alertaRivalUnaFicha: contexto.alertaRivalUnaFicha || null,
        presionPuntos: null,
        creenciasResumen: null
      };
      const candidatasN7 = Array.isArray(contexto.jugadasUnicas) ? contexto.jugadasUnicas : [];

      if (candidatasN7.length === 0) {
        return completarDecisionConSenal({
          tile: null,
          extreme: null,
          pasar: true,
          decisionMeta: {
            nivel: 7,
            origen: 'sin_jugadas',
            motivo: 'Sin jugadas legales disponibles.',
            tiempoMs: Date.now() - inicio,
            rankingMC: [],
            respuestaGemini: null,
            vetadasTranca: 0,
            usoGemini: false,
            repartoRealDisponible: Boolean(contextoServidorN7),
            ...telemetriaN7
          }
        }, contexto, 7, config);
      }

      if (contexto.esTableroVacio && contexto.requireDoubleSix) {
        const evalSalida66 = evaluarSalidaLibre(contexto.mano, {
          requireDoubleSix: true,
          marcadorRival: contexto.marcador.rivales
        });
        return completarDecisionConSenal({
          tile: evalSalida66.jugadaRecomendada.tile,
          extreme: 'CENTER',
          pasar: false,
          decisionMeta: {
            nivel: 7,
            origen: 'obligada',
            reglaId: evalSalida66.reglaId,
            motivo: evalSalida66.descripcion,
            tiempoMs: Date.now() - inicio,
            rankingMC: [],
            respuestaGemini: null,
            vetadasTranca: 0,
            usoGemini: false,
            repartoRealDisponible: Boolean(contextoServidorN7),
            ...telemetriaN7
          }
        }, contexto, 7, config);
      }

      if (candidatasN7.length === 1) {
        const unicaN7 = candidatasN7[0];
        return completarDecisionConSenal({
          tile: unicaN7.tile,
          extreme: unicaN7.extreme,
          pasar: false,
          decisionMeta: {
            nivel: 7,
            origen: 'obligada',
            motivo: 'Jugada obligada (única opción tácticamente distinta).',
            tiempoMs: Date.now() - inicio,
            rankingMC: [],
            respuestaGemini: null,
            vetadasTranca: 0,
            usoGemini: false,
            repartoRealDisponible: Boolean(contextoServidorN7),
            ...telemetriaN7
          }
        }, contexto, 7, config);
      }

      if (!contexto.esTableroVacio && contexto.mano.length === 1) {
        const dominoN7 = candidatasN7[0];
        return completarDecisionConSenal({
          tile: dominoN7.tile,
          extreme: dominoN7.extreme,
          pasar: false,
          decisionMeta: {
            nivel: 7,
            origen: 'obligada',
            motivo: 'Última ficha en mano: victoria inmediata por dominó.',
            tiempoMs: Date.now() - inicio,
            rankingMC: [],
            respuestaGemini: null,
            vetadasTranca: 0,
            usoGemini: false,
            repartoRealDisponible: Boolean(contextoServidorN7),
            ...telemetriaN7
          }
        }, contexto, 7, config);
      }

      if (!contexto.esTableroVacio) {
        const evalDosN7 = evaluarFinalDosFichas(contexto);
        if (evalDosN7.encontrada && evalDosN7.mejorCandidata) {
          const ganadora2N7 = evalDosN7.mejorCandidata;
          return completarDecisionConSenal({
            tile: ganadora2N7.tile,
            extreme: ganadora2N7.extreme,
            pasar: false,
            decisionMeta: {
              nivel: 7,
              origen: 'auto_domino_2_fichas',
              motivo: 'Auto-dominó garantizado en 2 turnos.',
              tiempoMs: Date.now() - inicio,
              rankingMC: [],
              respuestaGemini: null,
              vetadasTranca: 0,
              usoGemini: false,
              repartoRealDisponible: Boolean(contextoServidorN7),
              ...telemetriaN7
            }
          }, contexto, 7, config);
        }
      }

      const resN7 = await decidirNivel7({
        contexto,
        candidatas: candidatasN7,
        contextoServidor: contextoServidorN7,
        config,
        perfil: perfilObj,
        inicio
      });
      return completarDecisionConSenal(resN7, contexto, 7, config);
    }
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
      esHumano: true,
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
  normalizarNivel,
  crearContextoServidorNivel7,
  esContextoServidorNivel7Valido,
  crearBotDecisionService,
  formatearRankingParaTelemetria
};
