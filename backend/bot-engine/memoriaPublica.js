'use strict';

/**
 * MemoriaPublica — Notario autocontenido por sesión para Bots Avanzados.
 *
 * Invariantes:
 * - Usa formato nativo del repositorio: fichas { left, right }, extremos 'CENTER'|'LEFT'|'RIGHT'.
 * - Dobles cuentan UNA sola vez en pintasEnMesa e inventarioPintas.
 * - Registra únicamente fallas 100% confirmadas (pases oficiales). Nunca asume pintasEvitadas.
 * - Cero dependencias de statistics-engine, knowledge-engine, morf.js o Express/Socket.IO.
 */

const { resolverUsoSenalRapida } = require('./protocoloSenalRapida');

const TOTAL_FICHAS_POR_PINTA = 7;
const PINTAS = [0, 1, 2, 3, 4, 5, 6];

/**
 * Genera el mazo completo de 28 fichas del dominó doble-6 (inmutable).
 */
function construirMazoCompleto() {
  const mazo = [];
  for (let a = 0; a <= 6; a++) {
    for (let b = a; b <= 6; b++) {
      mazo.push(Object.freeze({ left: b, right: a }));
    }
  }
  return Object.freeze(mazo);
}

const MAZO_COMPLETO = construirMazoCompleto();

function esDoble(ficha) {
  return Boolean(ficha) && ficha.left === ficha.right;
}

function sumarPips(ficha) {
  if (!ficha) return 0;
  return ficha.left + ficha.right;
}

function normalizarFicha(ficha) {
  if (!ficha || typeof ficha.left !== 'number' || typeof ficha.right !== 'number') {
    throw new Error('Ficha inválida: se requiere { left: number, right: number }.');
  }
  return { left: ficha.left, right: ficha.right };
}

/**
 * Clave canónica simétrica para comparar fichas sin importar su orientación visual.
 * Ejemplo: { left: 2, right: 5 } y { left: 5, right: 2 } -> "5-2".
 */
function claveFicha(ficha) {
  const mayor = Math.max(ficha.left, ficha.right);
  const menor = Math.min(ficha.left, ficha.right);
  return `${mayor}-${menor}`;
}

function crearMapaPintas(valorInicial) {
  const mapa = {};
  for (let i = 0; i < PINTAS.length; i++) {
    mapa[PINTAS[i]] = valorInicial;
  }
  return mapa;
}

function agregarUnico(lista, valor) {
  if (valor === null || valor === undefined) return;
  if (!lista.includes(valor)) {
    lista.push(valor);
  }
}

/**
 * Crea una instancia aislada de MemoriaPublica para una partida/sesión.
 */
function crearMemoriaPublica(opciones = {}) {
  const partidaId = opciones.partidaId || `bots_ia_${Date.now()}`;
  const jugadoresBase = Array.isArray(opciones.jugadores) ? opciones.jugadores : [];

  const memoria = {
    meta: {
      partidaId,
      manoNumero: 0,
      turnoActual: 0,
      fase: 'SALIDA',
      salidorId: null,
      requireDoubleSix: false,
      pasesConsecutivos: 0,
      turnoDe: null,
      nivelBotsMesa: typeof opciones.nivelBotsMesa === 'number' ? opciones.nivelBotsMesa : null,
      usarSenalRapida: resolverUsoSenalRapida(
        typeof opciones.nivelBotsMesa === 'number' ? opciones.nivelBotsMesa : null,
        opciones.usarSenalRapida === true
      ),
      marcador: { A: 0, B: 0 },
      metaPuntos: opciones.metaPuntos || 100
    },
    tablero: {
      extremos: { leftValue: null, rightValue: null },
      ultimoEnExtremo: { LEFT: null, RIGHT: null },
      duenoEnExtremo: { LEFT: null, RIGHT: null },
      conteoLados: { LEFT: 0, RIGHT: 0 },
      totalFichasEnMesa: 0,
      fichasJugadas: [],
      clavesJugadas: [],
      historialCompleto: []
    },
    inventarioPintas: crearMapaPintas(TOTAL_FICHAS_POR_PINTA),
    pintasEnMesa: crearMapaPintas(0),
    pintasMuertas: [],
    ordenTurnos: [],
    equipos: { A: [], B: [] },
    jugadores: {}
  };

  if (jugadoresBase.length === 4) {
    inicializarJugadores(memoria, jugadoresBase);
  }

  return memoria;
}

function inicializarJugadores(memoria, listaJugadores) {
  memoria.ordenTurnos = [];
  memoria.equipos = { A: [], B: [] };
  memoria.jugadores = {};

  for (let i = 0; i < listaJugadores.length; i++) {
    const j = listaJugadores[i];
    const equipo = j.equipo || (i % 2 === 0 ? 'A' : 'B');
    memoria.ordenTurnos.push(j.id);
    memoria.equipos[equipo].push(j.id);
    memoria.jugadores[j.id] = {
      id: j.id,
      nombre: j.nombre || j.id,
      equipo,
      asiento: typeof j.asiento === 'number' ? j.asiento : i,
      esBot: typeof j.esBot === 'boolean' ? j.esBot : null,
      nivelBot: typeof j.nivelBot === 'number' ? j.nivelBot : null,
      fichasEnMano: typeof j.fichasEnMano === 'number' ? j.fichasEnMano : 7,
      fallasConfirmadas: [],
      fallasSenalRapida: [],
      pintasAbiertas: []
    };
  }
}

/**
 * Evento 1 del Notario: INICIO_DE_MANO.
 * Reinicia el tablero, el inventario de pintas y las fallas confirmadas para la nueva ronda.
 */
function registrarInicioMano(memoria, datos = {}) {
  if (Array.isArray(datos.jugadores) && datos.jugadores.length === 4) {
    inicializarJugadores(memoria, datos.jugadores);
  } else {
    for (let i = 0; i < memoria.ordenTurnos.length; i++) {
      const id = memoria.ordenTurnos[i];
      const reg = memoria.jugadores[id];
      reg.fichasEnMano = 7;
      reg.fallasConfirmadas = [];
      reg.fallasSenalRapida = [];
      reg.pintasAbiertas = [];
    }
  }

  memoria.meta.manoNumero = typeof datos.manoNumero === 'number'
    ? datos.manoNumero
    : memoria.meta.manoNumero + 1;
  memoria.meta.turnoActual = 0;
  memoria.meta.fase = 'SALIDA';
  memoria.meta.salidorId = datos.salidorId || memoria.ordenTurnos[0] || null;
  memoria.meta.requireDoubleSix = Boolean(datos.requireDoubleSix);
  memoria.meta.pasesConsecutivos = 0;
  memoria.meta.turnoDe = memoria.meta.salidorId;
  if (typeof datos.nivelBotsMesa === 'number') {
    memoria.meta.nivelBotsMesa = datos.nivelBotsMesa;
  }
  if (typeof datos.usarSenalRapida === 'boolean') {
    memoria.meta.usarSenalRapida = resolverUsoSenalRapida(
      memoria.meta.nivelBotsMesa,
      datos.usarSenalRapida
    );
  } else {
    memoria.meta.usarSenalRapida = resolverUsoSenalRapida(
      memoria.meta.nivelBotsMesa,
      Boolean(memoria.meta.usarSenalRapida)
    );
  }

  if (datos.marcador) {
    memoria.meta.marcador = {
      A: Number(datos.marcador.A) || 0,
      B: Number(datos.marcador.B) || 0
    };
  }

  memoria.tablero = {
    extremos: { leftValue: null, rightValue: null },
    ultimoEnExtremo: { LEFT: null, RIGHT: null },
    duenoEnExtremo: { LEFT: null, RIGHT: null },
    conteoLados: { LEFT: 0, RIGHT: 0 },
    totalFichasEnMesa: 0,
    fichasJugadas: [],
    clavesJugadas: [],
    historialCompleto: []
  };

  memoria.inventarioPintas = crearMapaPintas(TOTAL_FICHAS_POR_PINTA);
  memoria.pintasEnMesa = crearMapaPintas(0);
  memoria.pintasMuertas = [];

  return memoria;
}

/**
 * Actualiza conteo lineal de pintas respetando el invariante: dobles cuentan UNA sola vez.
 */
function descontarPintasDeFicha(memoria, ficha) {
  const a = ficha.left;
  const b = ficha.right;

  memoria.pintasEnMesa[a] += 1;
  memoria.inventarioPintas[a] = Math.max(0, TOTAL_FICHAS_POR_PINTA - memoria.pintasEnMesa[a]);
  if (memoria.inventarioPintas[a] === 0) {
    agregarUnico(memoria.pintasMuertas, a);
  }

  if (b !== a) {
    memoria.pintasEnMesa[b] += 1;
    memoria.inventarioPintas[b] = Math.max(0, TOTAL_FICHAS_POR_PINTA - memoria.pintasEnMesa[b]);
    if (memoria.inventarioPintas[b] === 0) {
      agregarUnico(memoria.pintasMuertas, b);
    }
  }
}

function calcularExtremosTrasJugada(tablero, ficha, extremo) {
  const { leftValue, rightValue } = tablero.extremos;

  if (tablero.totalFichasEnMesa === 0 || extremo === 'CENTER') {
    return {
      leftValue: ficha.left,
      rightValue: ficha.right,
      pintaAbierta: esDoble(ficha) ? ficha.left : null,
      pintaConectada: null
    };
  }

  if (extremo === 'LEFT') {
    const nuevaIzq = ficha.left === leftValue ? ficha.right : ficha.left;
    return {
      leftValue: nuevaIzq,
      rightValue,
      pintaAbierta: nuevaIzq,
      pintaConectada: leftValue
    };
  }

  if (extremo === 'RIGHT') {
    const nuevaDer = ficha.left === rightValue ? ficha.right : ficha.left;
    return {
      leftValue,
      rightValue: nuevaDer,
      pintaAbierta: nuevaDer,
      pintaConectada: rightValue
    };
  }

  throw new Error(`Extremo inválido: ${extremo}. Use 'CENTER', 'LEFT' o 'RIGHT'.`);
}

function resolverFase(totalFichasEnMesa) {
  if (totalFichasEnMesa === 0) return 'SALIDA';
  if (totalFichasEnMesa < 18) return 'DESARROLLO';
  return 'FINAL';
}

function siguienteJugadorEnOrden(ordenTurnos, jugadorId) {
  if (!Array.isArray(ordenTurnos) || ordenTurnos.length === 0) return null;
  const idx = ordenTurnos.indexOf(jugadorId);
  if (idx === -1) return null;
  return ordenTurnos[(idx + 1) % ordenTurnos.length];
}

/**
 * Evento 2 del Notario: ALGUIEN_JUGO.
 */
function registrarJugada(memoria, evento) {
  const ficha = normalizarFicha(evento.ficha);
  const extremo = evento.extremo || (memoria.tablero.totalFichasEnMesa === 0 ? 'CENTER' : 'LEFT');
  const jugadorId = evento.jugadorId;
  const esSalida = memoria.tablero.totalFichasEnMesa === 0;

  const resultadoExtremos = calcularExtremosTrasJugada(memoria.tablero, ficha, extremo);
  const extremosResultantes = evento.extremosResultantes
    ? {
        leftValue: evento.extremosResultantes.leftValue,
        rightValue: evento.extremosResultantes.rightValue
      }
    : {
        leftValue: resultadoExtremos.leftValue,
        rightValue: resultadoExtremos.rightValue
      };

  memoria.tablero.extremos = extremosResultantes;

  if (!memoria.tablero.duenoEnExtremo) {
    memoria.tablero.duenoEnExtremo = { LEFT: null, RIGHT: null };
  }

  if (esSalida || extremo === 'CENTER') {
    memoria.tablero.ultimoEnExtremo.LEFT = { ...ficha };
    memoria.tablero.ultimoEnExtremo.RIGHT = { ...ficha };
    memoria.tablero.duenoEnExtremo.LEFT = jugadorId;
    memoria.tablero.duenoEnExtremo.RIGHT = jugadorId;
  } else if (extremo === 'LEFT') {
    memoria.tablero.ultimoEnExtremo.LEFT = { ...ficha };
    memoria.tablero.duenoEnExtremo.LEFT = jugadorId;
    memoria.tablero.conteoLados.LEFT += 1;
  } else if (extremo === 'RIGHT') {
    memoria.tablero.ultimoEnExtremo.RIGHT = { ...ficha };
    memoria.tablero.duenoEnExtremo.RIGHT = jugadorId;
    memoria.tablero.conteoLados.RIGHT += 1;
  }

  memoria.tablero.fichasJugadas.push({ ...ficha });
  memoria.tablero.clavesJugadas.push(claveFicha(ficha));
  memoria.tablero.totalFichasEnMesa += 1;

  descontarPintasDeFicha(memoria, ficha);

  const registroJugador = memoria.jugadores[jugadorId];
  const emisorEsHumano = typeof evento.esHumano === 'boolean'
    ? evento.esHumano
    : Boolean(registroJugador && registroJugador.esBot === false);

  let emisorNivelRef = null;
  if (typeof evento.nivelBot === 'number') {
    emisorNivelRef = evento.nivelBot;
  } else if (registroJugador && registroJugador.esBot === true && typeof registroJugador.nivelBot === 'number') {
    emisorNivelRef = registroJugador.nivelBot;
  } else if (typeof memoria.meta.nivelBotsMesa === 'number') {
    emisorNivelRef = memoria.meta.nivelBotsMesa;
  }

  const usarSenalFlag = typeof evento.usarSenalRapida === 'boolean'
    ? evento.usarSenalRapida
    : Boolean(memoria.meta && memoria.meta.usarSenalRapida === true);
  const emisorElegibleN5 = resolverUsoSenalRapida(emisorNivelRef, usarSenalFlag);
  const senalRapidaPublica = Boolean(emisorElegibleN5 && evento.senalRapida === true);

  if (registroJugador) {
    registroJugador.fichasEnMano = Math.max(0, registroJugador.fichasEnMano - 1);
    if (esSalida) {
      agregarUnico(registroJugador.pintasAbiertas, ficha.left);
      if (ficha.right !== ficha.left) {
        agregarUnico(registroJugador.pintasAbiertas, ficha.right);
      }
    } else if (resultadoExtremos.pintaAbierta !== null) {
      agregarUnico(registroJugador.pintasAbiertas, resultadoExtremos.pintaAbierta);
    }

    if (senalRapidaPublica) {
      if (!Array.isArray(registroJugador.fallasSenalRapida)) {
        registroJugador.fallasSenalRapida = [];
      }
      if (!esSalida && typeof resultadoExtremos.pintaConectada === 'number') {
        agregarUnico(registroJugador.fallasSenalRapida, resultadoExtremos.pintaConectada);
      } else if (esSalida && memoria.meta.requireDoubleSix && esDoble(ficha)) {
        agregarUnico(registroJugador.fallasSenalRapida, ficha.left);
      }
    }
  }

  memoria.meta.turnoActual += 1;
  memoria.meta.pasesConsecutivos = 0;
  memoria.meta.fase = resolverFase(memoria.tablero.totalFichasEnMesa);
  memoria.meta.turnoDe = evento.proximoTurno || siguienteJugadorEnOrden(memoria.ordenTurnos, jugadorId);

  memoria.tablero.historialCompleto.push({
    turno: memoria.meta.turnoActual,
    jugadorId,
    accion: esSalida ? 'SALIO' : 'JUGO',
    ficha: { ...ficha },
    extremo,
    pintaConectada: resultadoExtremos.pintaConectada,
    pintaAbierta: resultadoExtremos.pintaAbierta,
    extremosResultantes: { ...extremosResultantes },
    senalRapida: senalRapidaPublica,
    emisorElegibleSenalRapida: emisorElegibleN5,
    tiempoMs: typeof evento.tiempoMs === 'number' ? evento.tiempoMs : null
  });

  return memoria;
}

/**
 * Evento 3 del Notario: ALGUIEN_PASO.
 * Registra con 100% de certeza que el jugador NO posee ninguna de las dos pintas en los extremos.
 */
function registrarPaso(memoria, evento) {
  const jugadorId = evento.jugadorId;
  const extremosEnMesa = evento.extremosEnMesa
    ? {
        leftValue: evento.extremosEnMesa.leftValue,
        rightValue: evento.extremosEnMesa.rightValue
      }
    : { ...memoria.tablero.extremos };

  const registroJugador = memoria.jugadores[jugadorId];
  if (registroJugador) {
    agregarUnico(registroJugador.fallasConfirmadas, extremosEnMesa.leftValue);
    agregarUnico(registroJugador.fallasConfirmadas, extremosEnMesa.rightValue);
  }

  memoria.meta.turnoActual += 1;
  memoria.meta.pasesConsecutivos += 1;
  memoria.meta.turnoDe = evento.proximoTurno || siguienteJugadorEnOrden(memoria.ordenTurnos, jugadorId);

  memoria.tablero.historialCompleto.push({
    turno: memoria.meta.turnoActual,
    jugadorId,
    accion: 'PASO',
    ficha: null,
    extremo: null,
    pintaAbierta: null,
    extremosEnMesa: { ...extremosEnMesa },
    tiempoMs: typeof evento.tiempoMs === 'number' ? evento.tiempoMs : null
  });

  return memoria;
}

/**
 * Devuelve una copia segura del estado público para telemetría, auditoría o Gemini.
 */
function obtenerResumenPublico(memoria) {
  const jugadoresCopia = {};
  for (let i = 0; i < memoria.ordenTurnos.length; i++) {
    const id = memoria.ordenTurnos[i];
    const j = memoria.jugadores[id];
    jugadoresCopia[id] = {
      id: j.id,
      nombre: j.nombre,
      equipo: j.equipo,
      asiento: j.asiento,
      esBot: typeof j.esBot === 'boolean' ? j.esBot : null,
      nivelBot: typeof j.nivelBot === 'number' ? j.nivelBot : null,
      fichasEnMano: j.fichasEnMano,
      fallasConfirmadas: [...j.fallasConfirmadas],
      fallasSenalRapida: Array.isArray(j.fallasSenalRapida) ? [...j.fallasSenalRapida] : [],
      pintasAbiertas: [...j.pintasAbiertas]
    };
  }

  return {
    meta: {
      ...memoria.meta,
      marcador: { ...memoria.meta.marcador }
    },
    tablero: {
      extremos: { ...memoria.tablero.extremos },
      duenoEnExtremo: memoria.tablero.duenoEnExtremo
        ? { ...memoria.tablero.duenoEnExtremo }
        : { LEFT: null, RIGHT: null },
      conteoLados: { ...memoria.tablero.conteoLados },
      totalFichasEnMesa: memoria.tablero.totalFichasEnMesa,
      fichasJugadas: memoria.tablero.fichasJugadas.map((f) => ({ ...f })),
      historialCompleto: memoria.tablero.historialCompleto.map((h) => ({
        ...h,
        ficha: h.ficha ? { ...h.ficha } : null,
        extremosResultantes: h.extremosResultantes ? { ...h.extremosResultantes } : undefined,
        extremosEnMesa: h.extremosEnMesa ? { ...h.extremosEnMesa } : undefined
      }))
    },
    inventarioPintas: { ...memoria.inventarioPintas },
    pintasEnMesa: { ...memoria.pintasEnMesa },
    pintasMuertas: [...memoria.pintasMuertas],
    ordenTurnos: [...memoria.ordenTurnos],
    equipos: {
      A: [...memoria.equipos.A],
      B: [...memoria.equipos.B]
    },
    jugadores: jugadoresCopia
  };
}

module.exports = {
  TOTAL_FICHAS_POR_PINTA,
  PINTAS,
  MAZO_COMPLETO,
  esDoble,
  sumarPips,
  normalizarFicha,
  claveFicha,
  crearMemoriaPublica,
  registrarInicioMano,
  registrarJugada,
  registrarPaso,
  obtenerResumenPublico
};
