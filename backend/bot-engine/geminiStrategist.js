'use strict';

/**
 * GeminiStrategist — Adaptador aislado hacia Google Generative Language API (v1beta).
 *
 * Responsabilidades:
 * - Serializar el contexto privado a JSON compacto ("6-4", "J1".."J4", "izq"|"der"|"centro")
 *   únicamente en la frontera con Gemini.
 * - Ejecutar Structured Outputs (responseMimeType: "application/json") con timeout estricto.
 * - Validar que la opción devuelta exista exactamente en las jugadas legales evaluadas por MC.
 * - Atender 3 casos: Bot Nivel 3 (empate técnico), Coach Humano (bajo demanda) y Resumen Post-Mano.
 */

const { claveFicha } = require('./memoriaPublica');

const URL_BASE = 'https://generativelanguage.googleapis.com/v1beta/models/';
const MODELO_PRINCIPAL_DEFECTO = 'gemini-2.5-flash';
const MODELOS_FALLBACK_DEFECTO = ['gemini-2.5-flash', 'gemini-3.5-flash-lite', 'gemini-3.6-flash'];

function obtenerModelo() {
  return process.env.GEMINI_MODEL || MODELO_PRINCIPAL_DEFECTO;
}

/**
 * Construye la cadena ordenada y deduplicada de modelos a intentar (principal + fallbacks).
 * Soporta GEMINI_MODEL y GEMINI_FALLBACK_MODEL (separados por coma) desde el entorno.
 */
function obtenerListaModelos(opciones = {}) {
  if (opciones && Array.isArray(opciones.models) && opciones.models.length > 0) {
    return [...new Set(opciones.models.map((m) => String(m || '').trim()).filter(Boolean))];
  }

  const lista = [];
  const agregar = (nombre) => {
    const limpio = String(nombre || '').trim();
    if (limpio && !lista.includes(limpio)) {
      lista.push(limpio);
    }
  };

  agregar((opciones && opciones.model) || obtenerModelo());
  if (opciones && opciones.sinFallback) {
    return lista;
  }

  const envFallbacks = String(process.env.GEMINI_FALLBACK_MODEL || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  for (let i = 0; i < envFallbacks.length; i++) {
    agregar(envFallbacks[i]);
  }
  for (let i = 0; i < MODELOS_FALLBACK_DEFECTO.length; i++) {
    agregar(MODELOS_FALLBACK_DEFECTO[i]);
  }
  return lista;
}

function esErrorReintentableModelo(resultadoIntento) {
  if (!resultadoIntento || resultadoIntento.ok) return false;
  if (resultadoIntento.esTimeout || resultadoIntento.esErrorRed) return true;
  const status = Number(resultadoIntento.httpStatus) || 0;
  return status === 404 || status === 429 || (status >= 500 && status <= 599);
}

function obtenerApiKey(opciones = {}) {
  return opciones.apiKey || process.env.GEMINI_API_KEY || process.env.OPENAI_API_KEY || '';
}

function estaGeminiDisponible(opciones = {}) {
  return Boolean(obtenerApiKey(opciones));
}

function extremoALadoCorto(extreme) {
  if (extreme === 'LEFT') return 'izq';
  if (extreme === 'RIGHT') return 'der';
  return 'centro';
}

function normalizarLadoRespuesta(lado) {
  const txt = String(lado || '').trim().toLowerCase();
  if (txt === 'izq' || txt === 'izquierda' || txt === 'left') return 'LEFT';
  if (txt === 'der' || txt === 'derecha' || txt === 'right') return 'RIGHT';
  if (txt === 'centro' || txt === 'center') return 'CENTER';
  return null;
}

function fichaATexto(tile) {
  if (!tile) return null;
  return `${tile.left}-${tile.right}`;
}

function claveNormalizadaTexto(fichaStr) {
  const m = String(fichaStr || '').trim().match(/^(\d)\s*[-|:]\s*(\d)$/);
  if (!m) return null;
  const a = Number(m[1]);
  const b = Number(m[2]);
  return `${Math.max(a, b)}-${Math.min(a, b)}`;
}

function normalizarConfianza(valor, defecto = 0.6) {
  const n = Number(valor);
  if (!Number.isFinite(n) || n <= 0) return defecto;
  const fraccion = n > 1 ? n / 100 : n;
  return Number(Math.max(0, Math.min(1, fraccion)).toFixed(2));
}

function extraerJsonSeguro(texto) {
  const limpio = String(texto || '')
    .trim()
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  return JSON.parse(limpio);
}

/**
 * Construye el mapa de alias cortos J1..J4 a partir del orden de turnos.
 */
function construirAliasJugadores(ordenTurnos) {
  const aliasPorId = {};
  for (let i = 0; i < ordenTurnos.length; i++) {
    aliasPorId[ordenTurnos[i]] = `J${i + 1}`;
  }
  return aliasPorId;
}

function construirInferenciasTableroParaGemini(contexto, alias) {
  const creencias = contexto && contexto.creencias;
  if (!creencias) return null;
  const mem = contexto.memoria;

  const fichasDetectadas100 = {};
  const detMap = creencias.fichasDetectadas100 || {};
  const idsDet = Object.keys(detMap);
  for (let i = 0; i < idsDet.length; i++) {
    const pid = idsDet[i];
    const lista = detMap[pid];
    if (Array.isArray(lista) && lista.length > 0) {
      const nombre = (mem.jugadores[pid] && mem.jugadores[pid].nombre) || alias[pid] || pid;
      fichasDetectadas100[nombre] = lista.map(fichaATexto);
    }
  }

  const resProb = creencias.resumenProbabilistico || {};
  const pintasProbables = Array.isArray(resProb.pintasProbables)
    ? resProb.pintasProbables.slice(0, 8).map((item) => ({
        jugador: item.nombre || alias[item.jugadorId] || item.jugadorId,
        pinta: item.pinta,
        peso: item.pesoPromedio,
        probabilidad: item.probabilidadEstimada
      }))
    : [];
  const pintasEvitadasProbables = Array.isArray(resProb.pintasEvitadasProbables)
    ? resProb.pintasEvitadasProbables.slice(0, 8).map((item) => ({
        jugador: item.nombre || alias[item.jugadorId] || item.jugadorId,
        pinta: item.pinta,
        vecesEvitada: item.vecesEvitada,
        peso: item.pesoPromedio
      }))
    : [];
  const doblesPocoProbables = Array.isArray(resProb.doblesPocoProbables)
    ? resProb.doblesPocoProbables.slice(0, 8).map((item) => ({
        jugador: item.nombre || alias[item.jugadorId] || item.jugadorId,
        ficha: item.clave || fichaATexto(item.ficha),
        peso: item.peso,
        probabilidad: item.probabilidad
      }))
    : [];

  return {
    fichasDetectadas100,
    pintasProbables,
    pintasEvitadasProbables,
    doblesPocoProbables
  };
}

/**
 * Construye el payload táctico completo con información 100% honesta (estado público + mano privada)
 * e independiente de Monte Carlo para todos los modos (Coach Humano, Bot Nivel 3 y Bot Nivel 4).
 */
function construirPayloadEjecutivo(contexto, rankingMC, opciones = {}) {
  const mem = contexto.memoria;
  const alias = construirAliasJugadores(mem.ordenTurnos);
  const { yo, rivalSiguiente, companero, rivalAnterior } = contexto.roles;

  const historialFuente = Array.isArray(mem.tablero.historialCompleto)
    ? mem.tablero.historialCompleto
    : [];

  const historialCompleto = historialFuente.map((h) => {
    const nombreActor = (mem.jugadores[h.jugadorId] && mem.jugadores[h.jugadorId].nombre) || alias[h.jugadorId] || h.jugadorId;
    if (h.accion === 'PASO') {
      return {
        t: h.turno,
        j: nombreActor,
        accion: 'PASO',
        extremos: h.extremosEnMesa
          ? [h.extremosEnMesa.leftValue, h.extremosEnMesa.rightValue]
          : []
      };
    }
    return {
      t: h.turno,
      j: nombreActor,
      accion: h.accion,
      ficha: fichaATexto(h.ficha),
      lado: extremoALadoCorto(h.extremo)
    };
  });

  const salidorNombre =
    (mem.jugadores[mem.meta.salidorId] && mem.jugadores[mem.meta.salidorId].nombre) ||
    alias[mem.meta.salidorId] ||
    mem.meta.salidorId;

  const pipsEnManoActual = contexto.mano.reduce((acc, t) => acc + t.left + t.right, 0);
  const fichasOcultas = Array.isArray(contexto.fichasOcultas)
    ? contexto.fichasOcultas.map(fichaATexto)
    : [];

  const ctxComp = contexto.contextoCompanero || null;
  const duenoExtremos = (ctxComp && ctxComp.duenoExtremos)
    || (mem.tablero && mem.tablero.duenoEnExtremo)
    || { LEFT: null, RIGHT: null };
  const nombrePorId = (pid) => {
    if (!pid) return null;
    return (mem.jugadores[pid] && mem.jugadores[pid].nombre) || alias[pid] || pid;
  };
  const companeroEsMano = Boolean(
    (ctxComp && ctxComp.companeroEsMano) ||
    (contexto.rolMano && contexto.rolMano.salidorId === companero.id)
  );
  const ultimaPintaCompanero = ctxComp && typeof ctxComp.ultimaPintaCompanero === 'number'
    ? ctxComp.ultimaPintaCompanero
    : (Array.isArray(companero.pintasAbiertas) && companero.pintasAbiertas.length > 0
      ? companero.pintasAbiertas[companero.pintasAbiertas.length - 1]
      : null);

  const opcionesLegales = (rankingMC || []).map((op) => {
    const claveOp = claveFicha(op.tile);
    const manoRestante = contexto.mano.filter((t) => claveFicha(t) !== claveOp);
    const pipsRestantes = manoRestante.reduce((acc, t) => acc + t.left + t.right, 0);
    const nuevaPunta = op.nuevaPunta;
    const respaldoPropio = nuevaPunta === null || nuevaPunta === undefined
      ? 0
      : manoRestante.filter((t) => t.left === nuevaPunta || t.right === nuevaPunta).length;
    const fichasAjenasNuevaPunta = nuevaPunta === null || nuevaPunta === undefined
      ? null
      : (contexto.oxigenoOculto[nuevaPunta] ?? 0);

    const otroExtremo = op.extreme === 'LEFT'
      ? mem.tablero.extremos.rightValue
      : op.extreme === 'RIGHT'
        ? mem.tablero.extremos.leftValue
        : null;

    const pintaCubierta = op.extreme === 'LEFT'
      ? mem.tablero.extremos.leftValue
      : op.extreme === 'RIGHT'
        ? mem.tablero.extremos.rightValue
        : null;

    let fichaCuadreSiguiente = null;
    if (op.extreme !== 'CENTER' && nuevaPunta !== null && otroExtremo !== null && nuevaPunta !== otroExtremo) {
      const clavePuente = `${Math.max(nuevaPunta, otroExtremo)}-${Math.min(nuevaPunta, otroExtremo)}`;
      const puente = manoRestante.find((t) => claveFicha(t) === clavePuente);
      if (puente) {
        fichaCuadreSiguiente = fichaATexto(puente);
      }
    }

    const otroLado = op.extreme === 'LEFT' ? 'RIGHT' : (op.extreme === 'RIGHT' ? 'LEFT' : null);
    const duenoExtremoJugado = op.extreme === 'LEFT' || op.extreme === 'RIGHT'
      ? duenoExtremos[op.extreme]
      : null;
    const duenoOtroExtremo = otroLado ? duenoExtremos[otroLado] : null;
    const esCuadre = op.extreme !== 'CENTER' && nuevaPunta !== null && nuevaPunta === otroExtremo;
    const mataPintaActivaCompanero = Boolean(
      op.extreme !== 'CENTER' &&
      duenoExtremoJugado === companero.id &&
      nuevaPunta !== pintaCubierta
    );
    const cortaPintaActivaRival = Boolean(
      op.extreme !== 'CENTER' &&
      pintaCubierta !== null &&
      nuevaPunta !== pintaCubierta &&
      !mataPintaActivaCompanero &&
      (duenoExtremoJugado === rivalAnterior.id || duenoExtremoJugado === rivalSiguiente.id)
    );

    const tapaPintaCompanero = pintaCubierta !== null
      && (mataPintaActivaCompanero || (companero.pintasAbiertas || []).includes(pintaCubierta))
      && nuevaPunta !== pintaCubierta;
    const cortaPintaRival = !mataPintaActivaCompanero
      && pintaCubierta !== null
      && (cortaPintaActivaRival
        || (rivalAnterior.pintasAbiertas || []).includes(pintaCubierta)
        || (rivalSiguiente.pintasAbiertas || []).includes(pintaCubierta))
      && nuevaPunta !== pintaCubierta;
    const fallasCapaAJugador = (jugador) => {
      if (
        contexto.creencias &&
        contexto.creencias.consistente &&
        contexto.creencias.fallasExtendidas100 &&
        Array.isArray(contexto.creencias.fallasExtendidas100[jugador.id])
      ) {
        return contexto.creencias.fallasExtendidas100[jugador.id];
      }
      return jugador.fallasConfirmadas || [];
    };

    const rivalSiguienteFallaNuevaPunta = nuevaPunta !== null
      && (fallasCapaAJugador(rivalSiguiente).includes(nuevaPunta)
        || (contexto.pintasMuertas || []).includes(nuevaPunta));
    const companeroFallaNuevaPunta = nuevaPunta !== null && fallasCapaAJugador(companero).includes(nuevaPunta);
    const cuadraAPintaCompanero = Boolean(
      esCuadre &&
      !companeroFallaNuevaPunta &&
      !mataPintaActivaCompanero &&
      (duenoOtroExtremo === companero.id || (nuevaPunta !== null && nuevaPunta === ultimaPintaCompanero))
    );
    const cuadraMatandoPintaCompanero = Boolean(esCuadre && mataPintaActivaCompanero);

    return {
      id: op.id,
      ficha: fichaATexto(op.tile),
      lado: extremoALadoCorto(op.extreme),
      esDoble: op.tile.left === op.tile.right,
      pipsDescargados: op.tile.left + op.tile.right,
      nuevaPunta,
      extremosResultantes: op.extreme === 'CENTER'
        ? [op.tile.left, op.tile.right]
        : op.extreme === 'LEFT'
          ? [nuevaPunta, otroExtremo]
          : [otroExtremo, nuevaPunta],
      esCuadre,
      fichaCuadreSiguiente,
      manoRestante: manoRestante.map(fichaATexto),
      pipsRestantesEnMano: pipsRestantes,
      respaldoPropioNuevaPunta: respaldoPropio,
      fichasAjenasNuevaPunta,
      mataLaPinta: fichasAjenasNuevaPunta === 0 && respaldoPropio === 0,
      pinchaRivalSiguiente: Boolean(op.pinchaRivalSiguiente),
      rivalSiguienteFallaNuevaPunta,
      companeroAbrioNuevaPunta: nuevaPunta !== null && (companero.pintasAbiertas || []).includes(nuevaPunta),
      tapaPintaCompanero,
      mataPintaActivaCompanero,
      cuadraAPintaCompanero,
      cuadraMatandoPintaCompanero,
      cortaPintaActivaRival,
      cortaPintaRival,
      companeroFallaNuevaPunta,
      rivalAnteriorFallaNuevaPunta: nuevaPunta !== null && fallasCapaAJugador(rivalAnterior).includes(nuevaPunta),
      cierraMesa: Boolean(op.cierraMesa),
      tranca100Segura: Boolean(op.tranca100Segura)
    };
  });

  const rolMano = contexto.rolMano
    ? {
        salidor: contexto.rolMano.salidorNombre || salidorNombre,
        posicionRespectoSalidor: contexto.rolMano.posicionRespectoSalidor,
        soyMano: Boolean(contexto.rolMano.soyMano),
        soyPie: Boolean(contexto.rolMano.soyPie),
        miEquipoEsMano: Boolean(contexto.rolMano.miEquipoEsMano),
        rivalSiguienteEsMano: Boolean(contexto.rolMano.rivalSiguienteEsMano)
      }
    : null;

  const alertaRivalUnaFicha = contexto.alertaRivalUnaFicha
    ? {
        rivalSiguienteA1Ficha: Boolean(contexto.alertaRivalUnaFicha.rivalSiguienteA1Ficha),
        rivalAnteriorA1Ficha: Boolean(contexto.alertaRivalUnaFicha.rivalAnteriorA1Ficha),
        companeroA1Ficha: Boolean(contexto.alertaRivalUnaFicha.companeroA1Ficha),
        ultimaPintaRivalSiguiente: contexto.alertaRivalUnaFicha.ultimaPintaRivalSiguiente ?? null,
        ultimaPintaCompanero: contexto.alertaRivalUnaFicha.ultimaPintaCompanero ?? null
      }
    : null;

  const inferenciasTablero = construirInferenciasTableroParaGemini(contexto, alias);

  const payload = {
    modo: opciones.modo || 'BOT_NIVEL_3',
    meta: {
      manoNumero: mem.meta.manoNumero,
      turno: mem.meta.turnoActual + 1,
      marcador: contexto.marcador,
      salidor: salidorNombre,
      rolMano,
      requireDoubleSix: Boolean(mem.meta.requireDoubleSix),
      esSalidaLibreRonda: !mem.meta.requireDoubleSix
    },
    mesa: {
      extremos: {
        izq: mem.tablero.extremos.leftValue,
        der: mem.tablero.extremos.rightValue
      },
      duenoExtremos: {
        izq: nombrePorId(duenoExtremos.LEFT),
        der: nombrePorId(duenoExtremos.RIGHT)
      },
      totalFichasEnMesa: mem.tablero.totalFichasEnMesa,
      pintasEnMesa: { ...(mem.pintasEnMesa || {}) },
      oxigenoOculto: contexto.oxigenoOculto,
      pintasMuertas: contexto.pintasMuertas,
      fichasOcultas,
      totalFichasOcultas: fichasOcultas.length,
      balancePuntos: contexto.balancePuntos || null,
      alertaRivalUnaFicha,
      inferenciasTablero,
      historialCompleto
    },
    actores: {
      yo: {
        id: alias[yo.id] || yo.id,
        nombre: yo.nombre || alias[yo.id] || yo.id,
        fichas: contexto.mano.length,
        pipsEnMano: pipsEnManoActual,
        mano: contexto.mano.map(fichaATexto),
        fallasConfirmadas: yo.fallasConfirmadas || [],
        pintasAbiertas: yo.pintasAbiertas || []
      },
      rivalSiguiente: {
        id: alias[rivalSiguiente.id] || rivalSiguiente.id,
        nombre: rivalSiguiente.nombre || alias[rivalSiguiente.id] || rivalSiguiente.id,
        fichas: rivalSiguiente.fichasEnMano,
        fallasConfirmadas: rivalSiguiente.fallasConfirmadas || [],
        pintasAbiertas: rivalSiguiente.pintasAbiertas || []
      },
      companero: {
        id: alias[companero.id] || companero.id,
        nombre: companero.nombre || alias[companero.id] || companero.id,
        fichas: companero.fichasEnMano,
        esMano: companeroEsMano,
        ultimaPintaAbierta: ultimaPintaCompanero,
        fallasConfirmadas: companero.fallasConfirmadas || [],
        pintasAbiertas: companero.pintasAbiertas || []
      },
      rivalAnterior: {
        id: alias[rivalAnterior.id] || rivalAnterior.id,
        nombre: rivalAnterior.nombre || alias[rivalAnterior.id] || rivalAnterior.id,
        fichas: rivalAnterior.fichasEnMano,
        fallasConfirmadas: rivalAnterior.fallasConfirmadas || [],
        pintasAbiertas: rivalAnterior.pintasAbiertas || []
      }
    },
    opcionesLegales
  };

  if (opciones.miIdea && opciones.miIdea.tile) {
    payload.miIdea = {
      ficha: fichaATexto(opciones.miIdea.tile),
      lado: extremoALadoCorto(opciones.miIdea.extreme)
    };
  }

  return payload;
}

async function invocarUnModeloGemini({
  modelo,
  apiKey,
  fetchFn,
  cuerpo,
  timeoutMs
}) {
  const inicioIntento = Date.now();
  const timeoutSeguro = Math.max(250, Number(timeoutMs) || 1500);
  const controlador = new AbortController();
  let temporizador = null;

  const promesaTimeout = new Promise((_, reject) => {
    temporizador = setTimeout(() => {
      try {
        controlador.abort();
      } catch {
        // ignorar errores de abort
      }
      const errTimeout = new Error(`Timeout Gemini (${timeoutSeguro} ms)`);
      errTimeout.name = 'TimeoutError';
      reject(errTimeout);
    }, timeoutSeguro);
  });

  const ejecutarPeticion = async () => {
    const resp = await fetchFn(
      `${URL_BASE}${modelo}:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(cuerpo),
        signal: controlador.signal
      }
    );

    if (!resp.ok) {
      let detalle = resp.statusText || '';
      try {
        const err = await resp.json();
        detalle = (err.error && err.error.message) || detalle;
      } catch {
        // conservar statusText
      }
      return {
        ok: false,
        model: modelo,
        httpStatus: resp.status,
        esTimeout: false,
        esErrorRed: false,
        error: `HTTP ${resp.status} ${detalle}`.trim(),
        tiempoMs: Date.now() - inicioIntento,
        consumioLlamada: true
      };
    }

    const data = await resp.json();
    const texto =
      data.candidates &&
      data.candidates[0] &&
      data.candidates[0].content &&
      data.candidates[0].content.parts &&
      data.candidates[0].content.parts[0] &&
      data.candidates[0].content.parts[0].text;

    if (!texto) {
      return {
        ok: false,
        model: modelo,
        httpStatus: 200,
        esTimeout: false,
        esErrorRed: false,
        error: 'Respuesta vacía de Gemini',
        tiempoMs: Date.now() - inicioIntento,
        consumioLlamada: true
      };
    }

    const json = extraerJsonSeguro(texto);
    return {
      ok: true,
      data: json,
      model: modelo,
      tiempoMs: Date.now() - inicioIntento,
      consumioLlamada: true
    };
  };

  // Evitar rechazo no controlado si la petición abortada rechaza después del Promise.race
  const promesaPeticion = ejecutarPeticion();
  promesaPeticion.catch(() => {});

  try {
    return await Promise.race([promesaPeticion, promesaTimeout]);
  } catch (err) {
    const esAbort = err && (err.name === 'AbortError' || err.name === 'TimeoutError');
    return {
      ok: false,
      model: modelo,
      httpStatus: 0,
      esTimeout: Boolean(esAbort),
      esErrorRed: !esAbort,
      error: esAbort ? `Timeout Gemini (${timeoutSeguro} ms)` : (err.message || 'Error de red Gemini'),
      tiempoMs: Date.now() - inicioIntento,
      consumioLlamada: true
    };
  } finally {
    if (temporizador) {
      clearTimeout(temporizador);
      temporizador = null;
    }
  }
}

async function invocarGeminiJson({
  systemPrompt,
  userPrompt,
  timeoutMs,
  temperatura,
  maxTokens,
  responseSchema,
  thinkingBudget,
  opciones
}) {
  const apiKey = obtenerApiKey(opciones);
  if (!apiKey) {
    return { ok: false, error: 'GEMINI_API_KEY no configurada', consumioLlamada: false };
  }

  const modelos = obtenerListaModelos(opciones);
  const fetchFn = (opciones && opciones.fetchImpl) || fetch;
  const inicioTotal = Date.now();
  const deadline = inicioTotal + timeoutMs;

  const cuerpoBase = {
    systemInstruction: { parts: [{ text: systemPrompt }] },
    contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
    generationConfig: {
      temperature: temperatura,
      maxOutputTokens: maxTokens,
      responseMimeType: 'application/json'
    }
  };

  if (responseSchema) {
    cuerpoBase.generationConfig.responseSchema = responseSchema;
  }

  const intentosFallidos = [];
  let ultimoError = null;

  for (let i = 0; i < modelos.length; i++) {
    const modelo = modelos[i];
    const restanteTotal = deadline - Date.now();
    if (i > 0 && restanteTotal < 350) {
      break;
    }

    // Si hay modelos de respaldo detrás, reservar margen para el fallback ante timeouts
    const esUltimo = i === modelos.length - 1;
    const timeoutIntento = esUltimo
      ? Math.max(350, restanteTotal)
      : Math.min(restanteTotal, Math.max(900, Math.floor(restanteTotal * 0.65)));

    // En modelos 2.5 permitir apagar el pensamiento interno (thinkingBudget: 0) en turnos rápidos
    const cuerpo = typeof thinkingBudget === 'number' && /^gemini-2\.5-/i.test(modelo)
      ? {
          ...cuerpoBase,
          generationConfig: {
            ...cuerpoBase.generationConfig,
            thinkingConfig: { thinkingBudget }
          }
        }
      : cuerpoBase;

    const resIntento = await invocarUnModeloGemini({
      modelo,
      apiKey,
      fetchFn,
      cuerpo,
      timeoutMs: timeoutIntento
    });

    if (resIntento.ok) {
      return {
        ok: true,
        data: resIntento.data,
        model: resIntento.model,
        usoFallbackModelo: i > 0,
        intentosFallidos,
        tiempoMs: Date.now() - inicioTotal,
        consumioLlamada: true
      };
    }

    ultimoError = resIntento;
    intentosFallidos.push({
      model: modelo,
      httpStatus: resIntento.httpStatus || 0,
      error: resIntento.error
    });

    if (!esErrorReintentableModelo(resIntento)) {
      break;
    }
  }

  const httpStatusFinal = ultimoError ? (ultimoError.httpStatus || 0) : 0;
  const errorFinal = ultimoError ? ultimoError.error : 'Sin respuesta de Gemini';
  const cuotaAgotada =
    httpStatusFinal === 429 ||
    /\b429\b|RESOURCE_EXHAUSTED/i.test(String(errorFinal || '')) ||
    intentosFallidos.some(
      (it) => it.httpStatus === 429 || /\b429\b|RESOURCE_EXHAUSTED/i.test(String(it.error || ''))
    );

  return {
    ok: false,
    error: errorFinal,
    model: ultimoError ? ultimoError.model : modelos[0],
    httpStatus: httpStatusFinal,
    cuotaAgotada,
    intentosFallidos,
    tiempoMs: Date.now() - inicioTotal,
    consumioLlamada: true
  };
}

/**
 * Valida estrictamente que la elección de Gemini coincida con una opción legal evaluada por MC.
 */
function validarEleccionContraRanking(respuesta, rankingMC) {
  if (!respuesta || typeof respuesta !== 'object') return null;

  const idElegido = String(respuesta.opcionElegidaId || '').trim();
  const claveResp = claveNormalizadaTexto(respuesta.ficha);
  const ladoResp = normalizarLadoRespuesta(respuesta.lado);

  const encontrada = rankingMC.find((op) => {
    const mismoId = idElegido && op.id === idElegido;
    const mismaFicha = claveResp && claveFicha(op.tile) === claveResp;
    const mismoLado = !ladoResp || op.extreme === ladoResp;
    return mismoId && mismaFicha && mismoLado;
  });

  if (encontrada) return encontrada;

  // Tolerancia controlada: si coincide exactamente ficha + lado dentro del ranking legal
  if (claveResp && ladoResp) {
    return rankingMC.find(
      (op) => claveFicha(op.tile) === claveResp && op.extreme === ladoResp
    ) || null;
  }

  return null;
}

/**
 * 1. Consulta táctica independiente para Bot Nivel 3 ante empate técnico de Monte Carlo.
 */
async function consultarGeminiBot(contexto, rankingMC, opciones = {}) {
  const payload = construirPayloadEjecutivo(contexto, rankingMC, {
    modo: 'BOT_NIVEL_3'
  });

  const systemPrompt = [
    'Eres un Director Técnico experto en dominó venezolano doble-6 por parejas.',
    'Recibes el historial completo de la mano (historialCompleto), las fichas aún ocultas (fichasOcultas), las fallas 100% confirmadas, tu mano privada y opcionesLegales (todas 100% legales; su orden NO es un ranking y no recibes resultados de Monte Carlo).',
    'Debes elegir UNA sola opción existente en opcionesLegales usando criterio propio de dominó.',
    'Deduce posibles manos ocultas cruzando fichasOcultas, fallasConfirmadas, cantidad de fichas restantes, inferenciasTablero (donde fichasDetectadas100 es certeza 100% y pintasProbables/pintasEvitadasProbables/doblesPocoProbables son indicios probabilísticos del tablero) y conducta en historialCompleto.',
    'Considera rolMano (Mano/Pie), alertaRivalUnaFicha (cortar ultimaPintaRivalSiguiente si rivalSiguienteA1Ficha es true), marcador, pinches a fallasConfirmadas, respeto a la pinta activa del compañero/Mano (cuadraAPintaCompanero, evitar mataPintaActivaCompanero salvo pinche seguro o dominio abrumador), corte de puntas rivales (cortaPintaActivaRival), control de oxígeno y pipsRestantesEnMano.',
    'Prohibido escribir códigos internos como OP_1 o OP_2 en los textos; menciona las fichas reales (ej. [6|3]) y los nombres de los jugadores.',
    'Responde exclusivamente JSON válido en español, claro y breve.'
  ].join(' ');

  const responseSchema = {
    type: 'OBJECT',
    properties: {
      opcionElegidaId: { type: 'STRING' },
      ficha: { type: 'STRING' },
      lado: { type: 'STRING' },
      confianza: { type: 'NUMBER' },
      motivoPrincipal: { type: 'STRING' },
      descarteAlternativa: { type: 'STRING' }
    },
    required: ['opcionElegidaId', 'ficha', 'lado', 'confianza', 'motivoPrincipal', 'descarteAlternativa']
  };

  const res = await invocarGeminiJson({
    systemPrompt,
    userPrompt: `Contexto táctico (JSON):\n${JSON.stringify(payload)}`,
    timeoutMs: Number(opciones.timeoutMs) || 1800,
    temperatura: typeof opciones.temperatura === 'number' ? opciones.temperatura : 0.15,
    maxTokens: Number(opciones.maxTokens) || 260,
    responseSchema,
    thinkingBudget: 0,
    opciones
  });

  if (!res.ok) {
    return res;
  }

  const jugadaValida = validarEleccionContraRanking(res.data, rankingMC);
  if (!jugadaValida) {
    return {
      ok: false,
      error: 'Gemini devolvió una jugada fuera de las opciones legales evaluadas',
      tiempoMs: res.tiempoMs,
      consumioLlamada: true
    };
  }

  return {
    ok: true,
    jugadaValida,
    respuesta: {
      opcionElegidaId: jugadaValida.id,
      ficha: fichaATexto(jugadaValida.tile),
      lado: extremoALadoCorto(jugadaValida.extreme),
      confianza: normalizarConfianza(res.data.confianza, 0.5),
      motivoPrincipal: String(res.data.motivoPrincipal || '').trim(),
      descarteAlternativa: String(res.data.descarteAlternativa || '').trim()
    },
    model: res.model,
    usoFallbackModelo: Boolean(res.usoFallbackModelo),
    tiempoMs: res.tiempoMs,
    consumioLlamada: true
  };
}

/**
 * 1B. Consulta táctica independiente para Bot Nivel 4 (Paso 3 — estratega autónomo).
 *     No recibe porcentajes ni votos de Monte Carlo ni de Pasos 1/4 para evitar anclaje;
 *     evalúa el historial completo, fichas ocultas y hechos tácticos puros con criterio propio.
 */
async function consultarGeminiNivel4(contexto, rankingMC, _resumenLocales = null, opciones = {}) {
  const payload = construirPayloadEjecutivo(contexto, rankingMC, {
    modo: 'BOT_NIVEL_4'
  });

  const systemPrompt = [
    'Eres el Paso 3 (estratega independiente) de un bot avanzado de dominó venezolano doble-6 por parejas (Nivel 4).',
    'Evalúas la mesa de forma 100% independiente de Monte Carlo y de otras heurísticas: NO recibes simulaciones ni rankings previos y el orden de opcionesLegales NO indica prioridad.',
    'Recibes el historialCompleto de toda la ronda desde la salida, las fichas exactas aún ocultas (fichasOcultas), pintasEnMesa, oxigenoOculto, fallas 100% confirmadas, tu mano privada y opcionesLegales (todas 100% legales).',
    'Debes elegir UNA sola opción existente en opcionesLegales.',
    'Razona como un maestro de dominó:',
    '1) Deducción de manos ocultas: cruza fichasOcultas con fallasConfirmadas, fichas restantes, inferenciasTablero (separa certeza 100% en fichasDetectadas100 de indicios conductuales en pintasProbables, pintasEvitadasProbables y doblesPocoProbables) y la secuencia completa en historialCompleto. Si esSalidaLibreRonda es true, analiza la ficha de salida (quien sale con doble bajo como [2|2] o mixta casi nunca tiene un doble alto como [6|6] en mano).',
    '2) Rol Mano/Pie y peligro de cierre rival: considera meta.rolMano (ofensiva si miEquipoEsMano, corte/descarga si pie en desventaja) y mesa.alertaRivalUnaFicha (si rivalSiguienteA1Ficha es true, prioriza cortar/sellar ultimaPintaRivalSiguiente y nunca dejarla viva innecesariamente; si companeroA1Ficha es true, facilita ultimaPintaCompanero), además de la asimetría de pipsRestantesEnMano.',
    '3) Cooperación y bloqueo (REGLA DE ORO DE PAREJAS): respeta siempre la pinta activa recién puesta por tu compañero (mesa.duenoExtremos y companero.ultimaPintaAbierta), especialmente si tu compañero es Mano (companero.esMano: true). Cuando tengas ficha puente de cuadre (esCuadre: true) entre la punta de tu compañero y la del rival, cuadra a la pinta de tu compañero (cuadraAPintaCompanero: true) y evita matar su punta activa (mataPintaActivaCompanero: true / cuadraMatandoPintaCompanero: true), SALVO que tengas pinche 100% confirmado al rival siguiente (pinchaRivalSiguiente), alerta de rival a 1 ficha, falla confirmada del compañero, tranca 100% segura o dominio abrumador propio (3+ fichas restantes de tu pinta / cierre inminente). Prioriza además pinche o presión sobre fallasConfirmadas de rivales, corta puntas activas rivales (cortaPintaActivaRival) y aprovecha sellos de pinta (mataLaPinta) o cuadres favorables (fichaCuadreSiguiente).',
    'Prohibido escribir códigos internos como OP_1 o OP_2 en motivoPrincipal o descarteAlternativa; menciona siempre fichas reales (ej. [6|3]) y nombres de jugadores.',
    'Responde exclusivamente JSON válido en español, claro y breve.'
  ].join(' ');

  const responseSchema = {
    type: 'OBJECT',
    properties: {
      opcionElegidaId: { type: 'STRING' },
      ficha: { type: 'STRING' },
      lado: { type: 'STRING' },
      confianza: { type: 'NUMBER' },
      motivoPrincipal: { type: 'STRING' },
      descarteAlternativa: { type: 'STRING' }
    },
    required: ['opcionElegidaId', 'ficha', 'lado', 'confianza', 'motivoPrincipal', 'descarteAlternativa']
  };

  const res = await invocarGeminiJson({
    systemPrompt,
    userPrompt: `Análisis táctico independiente Nivel 4 (JSON):\n${JSON.stringify(payload)}`,
    timeoutMs: Number(opciones.timeoutMs) || 10000,
    temperatura: typeof opciones.temperatura === 'number' ? opciones.temperatura : 0.15,
    maxTokens: Number(opciones.maxTokens) || 1200,
    responseSchema,
    thinkingBudget: typeof opciones.thinkingBudget === 'number' ? opciones.thinkingBudget : 512,
    opciones
  });

  if (!res.ok) {
    return res;
  }

  const jugadaValida = validarEleccionContraRanking(res.data, rankingMC);
  if (!jugadaValida) {
    return {
      ok: false,
      error: 'Gemini N4 devolvió una jugada fuera de las opciones legales evaluadas',
      tiempoMs: res.tiempoMs,
      consumioLlamada: true
    };
  }

  return {
    ok: true,
    jugadaValida,
    respuesta: {
      opcionElegidaId: jugadaValida.id,
      ficha: fichaATexto(jugadaValida.tile),
      lado: extremoALadoCorto(jugadaValida.extreme),
      confianza: normalizarConfianza(res.data.confianza, 0.55),
      motivoPrincipal: String(res.data.motivoPrincipal || '').trim(),
      descarteAlternativa: String(res.data.descarteAlternativa || '').trim()
    },
    model: res.model,
    usoFallbackModelo: Boolean(res.usoFallbackModelo),
    tiempoMs: res.tiempoMs,
    consumioLlamada: true
  };
}

/**
 * 2. Consulta bajo demanda para el Coach Humano (solo contexto legal del humano + MC).
 */
async function consultarCoachGemini(contexto, rankingMC, miIdea = null, opciones = {}) {
  const payload = construirPayloadEjecutivo(contexto, rankingMC, {
    modo: 'COACH_HUMANO',
    miIdea,
    playoutsPorOpcion: opciones.playoutsPorOpcion
  });

  const systemPrompt = [
    'Eres un maestro y entrenador de dominó venezolano doble-6 por parejas asesorando a un jugador humano en su turno.',
    'Recibes únicamente la mano del humano, el historialCompleto público de toda la ronda desde la salida, las fichas exactas aún ocultas (fichasOcultas), pintasEnMesa, fallasConfirmadas y las opcionesLegales con sus efectos tácticos (nunca ves manos ocultas ni simulaciones de Monte Carlo).',
    'Analiza la jugada con criterio propio de dominó: deduce quién puede tener las fichas de fichasOcultas cruzando fallasConfirmadas, cantidad de fichas restantes y conducta desde la salida (si esSalidaLibreRonda es true, considera que quien salió con doble bajo rara vez esconde dobles altos como [6|6]), control de puntas, oxígeno ajeno (si fichasAjenasNuevaPunta es 0 o mataLaPinta es true, nadie más tiene esa pinta y se sella ese extremo), respaldo en manoRestante (violines o mayorías), fichaCuadreSiguiente (mantener la ficha puente para cuadrar en el próximo turno), respetar las pintas del compañero (evitar tapaPintaCompanero y companeroFallaNuevaPunta), cortar la pinta rival (cortaPintaRival), pinches o presión a fallasConfirmadas del rivalSiguiente (pinchaRivalSiguiente, rivalSiguienteFallaNuevaPunta), peligro cuando un rival tiene 1-2 fichas y descarga de pips (pipsRestantesEnMano).',
    'Prohibido escribir códigos internos como OP_1 o OP_2 en los textos; menciona siempre las fichas reales (ej. [3|0]) y los nombres de los jugadores.',
    'Si el humano incluyó miIdea, compárala con rigor táctico en evaluacionMiIdea; si no incluyó miIdea, deja evaluacionMiIdea exactamente como "".',
    'En comparativaOpciones explica brevemente pros y contras de dominó de cada opción legal (una viñeta por opción).',
    'Responde exclusivamente JSON válido en español, claro, concreto y pedagógico.'
  ].join(' ');

  const responseSchema = {
    type: 'OBJECT',
    properties: {
      opcionElegidaId: { type: 'STRING' },
      ficha: { type: 'STRING' },
      lado: { type: 'STRING' },
      confianza: { type: 'NUMBER' },
      motivoPrincipal: { type: 'STRING' },
      evaluacionMiIdea: { type: 'STRING' },
      comparativaOpciones: {
        type: 'ARRAY',
        items: { type: 'STRING' }
      }
    },
    required: ['opcionElegidaId', 'ficha', 'lado', 'confianza', 'motivoPrincipal', 'comparativaOpciones']
  };

  const res = await invocarGeminiJson({
    systemPrompt,
    userPrompt: `Evaluación de turno humano (JSON):\n${JSON.stringify(payload)}`,
    timeoutMs: Number(opciones.timeoutMs) || 10000,
    temperatura: typeof opciones.temperatura === 'number' ? opciones.temperatura : 0.25,
    maxTokens: Number(opciones.maxTokens) || 750,
    responseSchema,
    opciones
  });

  if (!res.ok) {
    return res;
  }

  const jugadaValida = validarEleccionContraRanking(res.data, rankingMC) || rankingMC[0] || null;
  return {
    ok: true,
    jugadaRecomendada: jugadaValida,
    respuesta: {
      opcionElegidaId: jugadaValida ? jugadaValida.id : String(res.data.opcionElegidaId || ''),
      ficha: jugadaValida ? fichaATexto(jugadaValida.tile) : String(res.data.ficha || ''),
      lado: jugadaValida ? extremoALadoCorto(jugadaValida.extreme) : String(res.data.lado || ''),
      confianza: normalizarConfianza(res.data.confianza, 0.6),
      motivoPrincipal: String(res.data.motivoPrincipal || '').trim(),
      evaluacionMiIdea: miIdea ? String(res.data.evaluacionMiIdea || '').trim() : '',
      comparativaOpciones: Array.isArray(res.data.comparativaOpciones)
        ? res.data.comparativaOpciones.map(String)
        : []
    },
    model: res.model,
    usoFallbackModelo: Boolean(res.usoFallbackModelo),
    tiempoMs: res.tiempoMs
  };
}

/**
 * 3. Resumen Post-Mano con Gemini (1 sola llamada al finalizar la ronda).
 */
async function generarResumenPostMano(resumenPublico, historialDecisiones, resultadoRonda, opciones = {}) {
  const alias = construirAliasJugadores(resumenPublico.ordenTurnos || []);

  const decisionesN4 = (historialDecisiones || []).filter((d) => d && d.nivel === 4 && d.matrizNivel4);
  const metricasNivel4 = decisionesN4.length > 0
    ? {
        totalDecisionesN4: decisionesN4.length,
        consensosEstrictos: decisionesN4.filter((d) => d.origen === 'n4_consenso').length,
        desempatesMcBloqueo: decisionesN4.filter((d) => d.origen === 'n4_desempate_mc_bloqueo').length,
        fallbacksLocales: decisionesN4.filter((d) => d.origen === 'n4_fallback_local').length,
        geminiIntervino: decisionesN4.filter((d) => d.matrizNivel4.gemini && d.matrizNivel4.gemini.consultado).length,
        geminiOmitidoPorConsenso: decisionesN4.filter((d) => d.matrizNivel4.gemini && d.matrizNivel4.gemini.omitidoPorConsensoLocal).length
      }
    : null;

  const payload = {
    manoNumero: resumenPublico.meta.manoNumero,
    marcador: resumenPublico.meta.marcador,
    resultadoRonda,
    ...(metricasNivel4 ? { metricasNivel4 } : {}),
    jugadores: Object.values(resumenPublico.jugadores).map((j) => ({
      alias: alias[j.id] || j.id,
      nombre: j.nombre,
      equipo: j.equipo,
      fallasConfirmadas: j.fallasConfirmadas
    })),
    historialCompleto: resumenPublico.tablero.historialCompleto.map((h) => ({
      turno: h.turno,
      jugador: alias[h.jugadorId] || h.jugadorId,
      accion: h.accion,
      ficha: h.ficha ? fichaATexto(h.ficha) : null,
      lado: h.extremo ? extremoALadoCorto(h.extremo) : null
    })),
    decisionesDestacadas: (historialDecisiones || []).slice(0, 35).map((d) => ({
      turno: d.turno,
      jugador: d.jugadorNombre || d.jugadorId,
      nivel: d.nivel,
      origen: d.origen,
      ficha: d.ficha ? fichaATexto(d.ficha) : null,
      motivo: d.motivo,
      ...(d.matrizNivel4
        ? {
            matrizNivel4: {
              tipoResolucion: d.matrizNivel4.tipoResolucion,
              votosGanadora: d.matrizNivel4.votosGanadora,
              totalVotantes: d.matrizNivel4.totalVotantes,
              reglaAplicada: d.matrizNivel4.reglaAplicada,
              geminiConsultado: Boolean(d.matrizNivel4.gemini && d.matrizNivel4.gemini.consultado),
              omitidoPorConsensoLocal: Boolean(d.matrizNivel4.gemini && d.matrizNivel4.gemini.omitidoPorConsensoLocal)
            }
          }
        : {})
    }))
  };

  const systemPrompt = [
    'Eres un analista pedagógico de dominó venezolano por parejas.',
    'Genera un resumen conciso y constructivo de la mano finalizada.',
    'Destaca las 2-4 jugadas clave y hasta 3 oportunidades concretas de mejora para el jugador humano.',
    'Si hay decisiones de bots Nivel 4 (metricasNivel4 / matrizNivel4), menciona brevemente cómo influyeron sus consensos o desempates estratégicos (MC% + Bloqueo).',
    'Responde exclusivamente JSON válido en español.'
  ].join(' ');

  const responseSchema = {
    type: 'OBJECT',
    properties: {
      resumenRonda: { type: 'STRING' },
      jugadasClave: {
        type: 'ARRAY',
        items: { type: 'STRING' }
      },
      oportunidadesMejora: {
        type: 'ARRAY',
        items: { type: 'STRING' }
      }
    },
    required: ['resumenRonda', 'jugadasClave', 'oportunidadesMejora']
  };

  const res = await invocarGeminiJson({
    systemPrompt,
    userPrompt: `Datos completos de la ronda finalizada (JSON):\n${JSON.stringify(payload)}`,
    timeoutMs: Number(opciones.timeoutMs) || 12000,
    temperatura: 0.25,
    maxTokens: Number(opciones.maxTokens) || 800,
    responseSchema,
    opciones
  });

  if (!res.ok) {
    return res;
  }

  return {
    ok: true,
    resumen: {
      resumenRonda: String(res.data.resumenRonda || '').trim(),
      jugadasClave: Array.isArray(res.data.jugadasClave) ? res.data.jugadasClave.map(String) : [],
      oportunidadesMejora: Array.isArray(res.data.oportunidadesMejora)
        ? res.data.oportunidadesMejora.map(String)
        : []
    },
    model: res.model,
    usoFallbackModelo: Boolean(res.usoFallbackModelo),
    tiempoMs: res.tiempoMs
  };
}

/**
 * 4. Consulta libre en caliente sobre una jugada específica (en vivo o durante repetición).
 *    No consume la cuota de bots N3 y separa estrictamente información legal vs post-mortem.
 */
async function consultarPreguntaJugadaGemini(datosPaso, preguntaUsuario, opciones = {}) {
  const preguntaLimpia = String(preguntaUsuario || '').trim().slice(0, 600);
  if (!preguntaLimpia) {
    return { ok: false, error: 'Escribe una pregunta sobre la jugada que deseas analizar.' };
  }

  const mem = datosPaso.memoria;
  const esReplay = Boolean(datosPaso.esReplay);
  const ocultoPorJuegoLimpio = Boolean(datosPaso.ocultoPorJuegoLimpio);
  const actor = (mem.jugadores && mem.jugadores[datosPaso.actorId]) || {
    id: datosPaso.actorId,
    nombre: datosPaso.actorNombre || datosPaso.actorId
  };

  const historialPrevio = (mem.tablero.historialCompleto || []).map((h) => {
    const nombre = (mem.jugadores[h.jugadorId] && mem.jugadores[h.jugadorId].nombre) || h.jugadorId;
    if (h.accion === 'PASO') {
      return {
        t: h.turno,
        jugador: nombre,
        accion: 'PASO',
        extremos: h.extremosEnMesa ? [h.extremosEnMesa.leftValue, h.extremosEnMesa.rightValue] : []
      };
    }
    return {
      t: h.turno,
      jugador: nombre,
      accion: h.accion,
      ficha: fichaATexto(h.ficha),
      lado: extremoALadoCorto(h.extremo)
    };
  });

  const accionReal = datosPaso.accionReal || {};
  const payload = {
    modo: esReplay ? 'REPLAY_POST_PARTIDA' : (ocultoPorJuegoLimpio ? 'VIVO_JUEGO_LIMPIO' : 'VIVO_ANALISIS_COMPLETO'),
    preguntaUsuario: preguntaLimpia,
    turnoConsultado: datosPaso.pasoNumero,
    actor: {
      nombre: actor.nombre || datosPaso.actorNombre || datosPaso.actorId,
      equipo: actor.equipo || null,
      esHumano: Boolean(datosPaso.esActorHumano)
    },
    jugadaEjecutada: {
      tipo: accionReal.tipo || (accionReal.ficha ? 'jugar' : 'pasar'),
      ficha: accionReal.ficha ? fichaATexto(accionReal.ficha) : null,
      lado: accionReal.extremo ? extremoALadoCorto(accionReal.extremo) : null,
      origenMotor: accionReal.origen || null,
      motivoOriginal: accionReal.motivo || null
    },
    informacionLegalDelTurno: {
      marcador: mem.meta.marcador,
      extremosAntes: {
        izq: mem.tablero.extremos.leftValue,
        der: mem.tablero.extremos.rightValue
      },
      totalFichasEnMesa: mem.tablero.totalFichasEnMesa,
      pintasMuertas: [...(mem.pintasMuertas || [])],
      inventarioPintas: { ...(mem.inventarioPintas || {}) },
      jugadoresPublico: Object.values(mem.jugadores || {}).map((j) => ({
        nombre: j.nombre,
        equipo: j.equipo,
        fichasEnMano: j.fichasEnMano,
        fallasConfirmadas: [...(j.fallasConfirmadas || [])],
        pintasAbiertas: [...(j.pintasAbiertas || [])]
      })),
      historialPrevio,
      manoDelActor: !ocultoPorJuegoLimpio && Array.isArray(datosPaso.manoActor)
        ? datosPaso.manoActor.map(fichaATexto)
        : null,
      oxigenoOcultoActor: !ocultoPorJuegoLimpio && datosPaso.oxigenoOculto
        ? datosPaso.oxigenoOculto
        : null,
      evaluacionMonteCarloOpciones: !ocultoPorJuegoLimpio && Array.isArray(datosPaso.rankingMC)
        ? datosPaso.rankingMC.slice(0, 6).map((op) => ({
            ficha: fichaATexto(op.tile),
            lado: extremoALadoCorto(op.extreme),
            winRatePct: op.winRatePct,
            difPuntosProm: op.difPuntosProm,
            pinchaRivalSiguiente: Boolean(op.pinchaRivalSiguiente),
            cierraMesa: Boolean(op.cierraMesa),
            tranca100Segura: Boolean(op.tranca100Segura)
          }))
        : []
    }
  };

  if (!ocultoPorJuegoLimpio && datosPaso.manosRealesPostMortem) {
    payload.contextoRealManosVisibles = datosPaso.manosRealesPostMortem;
  }

  const reglasContexto = ocultoPorJuegoLimpio
    ? 'Juego Limpio está activo en una partida en curso: NO conoces la mano restante del bot; responde estrictamente usando informacionLegalDelTurno y explica con honestidad qué no puede saberse sin activar "Ver fichas".'
    : 'Recibes informacionLegalDelTurno (lo que el jugador SÍ podía saber legalmente en ese turno) y opcionalmente contextoRealManosVisibles (las manos reales de la mesa). Evalúa PRIMERO la calidad de la decisión solo con la información legal de ese momento (sin sesgo retrospectivo) y LUEGO comenta si la alternativa preguntada habría resultado mejor o peor con las manos reales.';

  const systemPrompt = [
    'Eres un maestro y analista experto en dominó venezolano doble-6 por parejas.',
    'Respondes preguntas puntuales del usuario sobre una jugada específica para ayudarle a mejorar su nivel de juego.',
    reglasContexto,
    'Menciona siempre las fichas con formato [a|b] y los nombres reales de los jugadores (nunca códigos internos como OP_1).',
    'Si el usuario pregunta por una alternativa concreta (ej. ¿por qué jugó [4|2] y no [4|4]?), compárala explícitamente en analisisAlternativa (verificando primero si esa ficha estaba en la mano y era legal en ese turno).',
    'Responde exclusivamente JSON válido en español, claro, concreto y pedagógico.'
  ].join(' ');

  const responseSchema = {
    type: 'OBJECT',
    properties: {
      veredicto: { type: 'STRING' },
      respuestaDirecta: { type: 'STRING' },
      analisisJugadaReal: { type: 'STRING' },
      analisisAlternativa: { type: 'STRING' },
      recomendacionAprendizaje: { type: 'STRING' }
    },
    required: [
      'veredicto',
      'respuestaDirecta',
      'analisisJugadaReal',
      'analisisAlternativa',
      'recomendacionAprendizaje'
    ]
  };

  const res = await invocarGeminiJson({
    systemPrompt,
    userPrompt: `Consulta sobre jugada específica (JSON):\n${JSON.stringify(payload)}`,
    timeoutMs: Number(opciones.timeoutMs) || 12000,
    temperatura: typeof opciones.temperatura === 'number' ? opciones.temperatura : 0.25,
    maxTokens: Number(opciones.maxTokens) || 850,
    responseSchema,
    thinkingBudget: 0,
    opciones
  });

  if (!res.ok) {
    return res;
  }

  return {
    ok: true,
    respuesta: {
      veredicto: String(res.data.veredicto || '').trim(),
      respuestaDirecta: String(res.data.respuestaDirecta || '').trim(),
      analisisJugadaReal: String(res.data.analisisJugadaReal || '').trim(),
      analisisAlternativa: String(res.data.analisisAlternativa || '').trim(),
      recomendacionAprendizaje: String(res.data.recomendacionAprendizaje || '').trim()
    },
    ocultoPorJuegoLimpio,
    model: res.model,
    usoFallbackModelo: Boolean(res.usoFallbackModelo),
    tiempoMs: res.tiempoMs
  };
}

module.exports = {
  estaGeminiDisponible,
  obtenerListaModelos,
  construirPayloadEjecutivo,
  validarEleccionContraRanking,
  consultarGeminiBot,
  consultarGeminiNivel4,
  consultarCoachGemini,
  generarResumenPostMano,
  consultarPreguntaJugadaGemini
};
