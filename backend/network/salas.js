'use strict';

// ============================================================
// SALAS (network/salas.js)
//
// Gestión en memoria de las salas de la red local:
//   - 4 sillas fijas en orden antihorario (0 = creador).
//   - Sillas 1..3 con bots por defecto: Huracán del Caribe,
//     Tigre de Carayaca (pareja del creador, silla 2) y
//     Halcón Milenario.
//   - Equipos fijos por sillas: team1 = {0,2}, team2 = {1,3}.
//   - Ciclo EN_ESPERA -> INICIADA -> FINALIZADA.
//   - Desalojo del bot cuando entra un 2º humano.
//   - Tolerancia cero: desconexión de un humano en INICIADA
//     finaliza la partida de inmediato.
// ============================================================

const crypto = require('crypto');
const { crearSesionJuego } = require('./sesionJuego');
const {
  CANALES_BOTS,
  VELOCIDAD_BOTS_DEFECTO,
  USAR_SENAL_RAPIDA_DEFECTO,
  normalizarNivelUniforme,
  normalizarVelocidadBots,
  formatearEtiquetaNivel,
  formatearNombreOficialNivel,
} = require('../bot-engine/catalogoNivelesBot');
const { resolverUsoSenalRapida } = require('../bot-engine/protocoloSenalRapida');

const NIVEL_BOTS_DEFECTO_SALA = 5;

const BOT_ROSTER = [
  { id: 'BOT_HURACAN', name: 'Huracán del Caribe' },
  { id: 'BOT_TIGRE', name: 'Tigre de Carayaca' },
  { id: 'BOT_HALCON', name: 'Halcón Milenario' },
];

const salas = new Map();
// Ventana de gracia (15 min) para reconexiones o pausas en celular
// (pantalla bloqueada, cambio de pestaña u orientación) antes de reemplazar al humano por un bot.
const GRACIA_DESCONEXION_MS = 15 * 60 * 1000;
const desconexionesPendientes = new Map();

function cancelarGraciaDesconexion(idUsuario) {
  if (!idUsuario) return false;
  const entry = desconexionesPendientes.get(idUsuario);
  if (!entry) return false;
  clearTimeout(entry.timer);
  desconexionesPendientes.delete(idUsuario);
  return true;
}

function limpiarGraciasDeSala(salaId) {
  if (!salaId) return;
  for (const [idUsuario, entry] of desconexionesPendientes.entries()) {
    if (entry.salaId === salaId) {
      clearTimeout(entry.timer);
      desconexionesPendientes.delete(idUsuario);
    }
  }
}

function generarIdSala() {
  let id;
  do {
    id = `sala_${Math.random().toString(36).slice(2, 10)}`;
  } while (salas.has(id));
  return id;
}

// Recalcula jugadores (ordenados por silla), orden de turno y equipos.
function recomputarJugadores(sala) {
  const jugadores = sala.sillas.map((s, idx) => {
    const sillaNum = s.silla !== undefined ? s.silla : idx;
    const esHumano = s.tipo === 'humano' || s.tipo === 'HUMANO' || (s.jugador && (s.jugador.tipo === 'HUMANO' || s.jugador.tipo === 'humano'));
    const id = esHumano ? (s.id || (s.jugador && s.jugador.id)) : (s.id || (s.jugador && s.jugador.id) || `BOT_${sillaNum}`);
    const nombre = s.nombre || (s.jugador && s.jugador.nombre) || (esHumano ? 'Humano' : '(robot)');
    const tipo = esHumano ? 'HUMANO' : 'BOT';
    const avatar = s.avatar || (s.jugador && s.jugador.avatar) || (esHumano ? 'human_icon' : 'bot_icon');
    return {
      id,
      nombre,
      tipo,
      silla: sillaNum,
      avatar,
    };
  });
  sala.jugadores = jugadores;
  sala.turnOrder = jugadores.map((j) => j.id);

  const g = (i) => jugadores[i];
  const nom = (i) => (g(i) ? g(i).nombre : '???');
  sala.teams = {
    team1: { id: 'team1', name: `${nom(0)}-${nom(2)}`, players: [g(0).id, g(2).id], sillas: [0, 2] },
    team2: { id: 'team2', name: `${nom(1)}-${nom(3)}`, players: [g(1).id, g(3).id], sillas: [1, 3] },
  };
}

function construirSala({
  id_usuario,
  nombre_usuario,
  nombre_sala,
  mostrarGuiaJugada = true,
  nivelBots = NIVEL_BOTS_DEFECTO_SALA,
  velocidadBots = VELOCIDAD_BOTS_DEFECTO,
  usarSenalRapida = USAR_SENAL_RAPIDA_DEFECTO,
}) {
  const nivelBotsNorm = normalizarNivelUniforme(nivelBots, NIVEL_BOTS_DEFECTO_SALA, { canal: CANALES_BOTS.HUMANO });
  const velocidadBotsNorm = normalizarVelocidadBots(velocidadBots, VELOCIDAD_BOTS_DEFECTO);
  const usarSenalRapidaNorm = resolverUsoSenalRapida(nivelBotsNorm, usarSenalRapida === true);
  const sala = {
    id_sala: generarIdSala(),
    nombre_sala,
    creador_id: id_usuario,
    estado: 'EN_ESPERA',
    mostrarGuiaJugada: mostrarGuiaJugada !== false,
    nivelBots: nivelBotsNorm,
    botLevel: formatearEtiquetaNivel(nivelBotsNorm),
    nivelBotsEtiqueta: formatearNombreOficialNivel(nivelBotsNorm),
    velocidadBots: velocidadBotsNorm,
    usarSenalRapida: usarSenalRapidaNorm,
    requiereAvisoRayosX: nivelBotsNorm === 7,
    sillas: [],
    jugadores: [],
    turnOrder: [],
    teams: null,
    marcadorGlobal: { team1: 0, team2: 0 },
    sesion: null,
    historial: [],
    motivo_fin: null,
    finalizadaEn: null,
    ticketsValidos: [],
    creadoEn: Date.now(),
  };
  sala.sillas.push({
    silla: 0,
    tipo: 'humano',
    nombre: nombre_usuario,
    avatar: 'human_icon',
    id: id_usuario,
    jugador: { id: id_usuario, nombre: nombre_usuario, tipo: 'HUMANO', avatar: 'human_icon' }
  });
  for (let i = 1; i <= 3; i++) {
    sala.sillas.push({
      silla: i,
      tipo: 'bot',
      nombre: `(robot ${i})`,
      avatar: 'bot_icon',
      id: `BOT_${i}`,
      jugador: { id: `BOT_${i}`, nombre: `(robot ${i})`, tipo: 'BOT', avatar: 'bot_icon' },
      hand: [],
    });
  }
  recomputarJugadores(sala);
  salas.set(sala.id_sala, sala);
  return sala;
}

function obtenerSala(id) {
  const s = salas.get(id);
  return s || null;
}

function obtenerSalaPorHumano(id_usuario) {
  for (const sala of salas.values()) {
    // Ignorar salas FINALIZADAS para que el creador pueda liberarse y crear otra.
    if (sala.estado === 'FINALIZADA') continue;
    if (sala.jugadores.some((j) => j.tipo === 'HUMANO' && j.id === id_usuario)) return sala;
  }
  return null;
}

function resumenSala(sala) {
  return {
    id_sala: sala.id_sala,
    nombre_sala: sala.nombre_sala,
    creador_id: sala.creador_id,
    creador: sala.sillas[0] ? (sala.sillas[0].nombre || (sala.sillas[0].jugador && sala.sillas[0].jugador.nombre) || '') : '',
    creador_nombre: sala.sillas[0] ? (sala.sillas[0].nombre || (sala.sillas[0].jugador && sala.sillas[0].jugador.nombre) || '') : '',
    estado: sala.estado,
    sillas: sala.sillas.map((s, idx) => {
      const sillaNum = s.silla !== undefined ? s.silla : idx;
      const esHumano = s.tipo === 'humano' || s.tipo === 'HUMANO' || (s.jugador && s.jugador.tipo === 'HUMANO');
      return {
        silla: sillaNum,
        tipo: esHumano ? 'humano' : 'bot',
        nombre: s.nombre || (s.jugador && s.jugador.nombre) || (esHumano ? 'Humano' : '(robot)'),
        avatar: s.avatar || (esHumano ? 'human_icon' : 'bot_icon'),
        id: esHumano ? (s.id || (s.jugador && s.jugador.id)) : `BOT_${sillaNum}`,
      };
    }),
    jugadores: sala.jugadores.map((j) => ({ id: j.id, nombre: j.nombre, tipo: j.tipo, silla: j.silla, avatar: j.avatar })),
    marcadorGlobal: { ...sala.marcadorGlobal },
    rounds: (sala.historial || []).length,
    motivo_fin: sala.motivo_fin,
    mostrarGuiaJugada: sala.mostrarGuiaJugada !== false,
    nivelBots: normalizarNivelUniforme(sala.nivelBots, NIVEL_BOTS_DEFECTO_SALA, { canal: CANALES_BOTS.HUMANO }),
    botLevel: formatearEtiquetaNivel(sala.nivelBots, NIVEL_BOTS_DEFECTO_SALA),
    nivelBotsEtiqueta: formatearNombreOficialNivel(sala.nivelBots, NIVEL_BOTS_DEFECTO_SALA),
    velocidadBots: normalizarVelocidadBots(sala.velocidadBots, VELOCIDAD_BOTS_DEFECTO),
    usarSenalRapida: resolverUsoSenalRapida(
      normalizarNivelUniforme(sala.nivelBots, NIVEL_BOTS_DEFECTO_SALA, { canal: CANALES_BOTS.HUMANO }),
      Boolean(sala.usarSenalRapida === true)
    ),
    requiereAvisoRayosX: normalizarNivelUniforme(sala.nivelBots, NIVEL_BOTS_DEFECTO_SALA, { canal: CANALES_BOTS.HUMANO }) === 7,
  };
}

function listarPorEstado(estado) {
  return Array.from(salas.values())
    .filter((s) => s.estado === estado)
    .map(resumenSala);
}

function listarAgrupadas() {
  return {
    en_espera: listarPorEstado('EN_ESPERA'),
    iniciadas: listarPorEstado('INICIADA'),
    terminadas: listarPorEstado('FINALIZADA'),
  };
}

// ---- Sincronización de sockets ----

function vincularSocketASala(socket, salaId) {
  if (socket.sala_id && socket.sala_id !== salaId) {
    try { socket.leave(socket.sala_id); } catch (e) { /* noop */ }
  }
  socket.join(salaId);
  socket.sala_id = salaId;
}

function desvincularSocket(socket) {
  if (socket.sala_id) {
    try { socket.leave(socket.sala_id); } catch (e) { /* noop */ }
  }
  socket.sala_id = null;
}

function broadcastResumen(sala, io) {
  const resumen = resumenSala(sala);
  io.to(sala.id_sala).emit('sala_estado', resumen);
}

function emitirListas(io) {
  io.emit('sala_partidas', listarAgrupadas());
}

// ---- Ciclo de vida ----

function desalojarYOcuparSilla(sala, humano, sillaDestino) {
  if (sala.estado !== 'EN_ESPERA') return { ok: false, error: 'La partida ya está iniciada o terminada' };
  if (![1, 2, 3].includes(sillaDestino)) return { ok: false, error: 'Silla inválida' };
  if (sillaDestino === 0) return { ok: false, error: 'La silla 0 es del creador de la partida' };

  const target = sala.sillas[sillaDestino];
  if (!target) return { ok: false, error: 'Silla inexistente' };
  const targetEsHumano = target.tipo === 'humano' || target.tipo === 'HUMANO' || (target.jugador && target.jugador.tipo === 'HUMANO');
  if (targetEsHumano) return { ok: false, error: 'La silla ya está ocupada por un humano' };

  // Liberar la silla que el humano ya ocupaba (si estaba sentado) y volverla a robot por defecto.
  const sillaActual = sala.sillas.findIndex((s) => {
    const sId = (s.jugador && s.jugador.id) || s.id;
    return sId === humano.id_usuario;
  });
  if (sillaActual !== -1 && sillaActual !== sillaDestino && sillaActual !== 0) {
    sala.sillas[sillaActual] = {
      silla: sillaActual,
      tipo: 'bot',
      nombre: `(robot ${sillaActual})`,
      avatar: 'bot_icon',
      id: `BOT_${sillaActual}`,
      jugador: { id: `BOT_${sillaActual}`, nombre: `(robot ${sillaActual})`, tipo: 'BOT', avatar: 'bot_icon' },
      hand: [],
    };
  }

  sala.sillas[sillaDestino] = {
    silla: sillaDestino,
    tipo: 'humano',
    nombre: humano.nombre_usuario,
    id: humano.id_usuario,
    avatar: 'human_icon',
    jugador: { id: humano.id_usuario, nombre: humano.nombre_usuario, tipo: 'HUMANO', avatar: 'human_icon' },
  };

  // Vincular la silla al ticket de invitación correspondiente
  if (sala.tickets) {
    for (const tInfo of sala.tickets.values()) {
      if (tInfo.id_usuario === humano.id_usuario) {
        tInfo.silla = sillaDestino;
      }
    }
  }

  recomputarJugadores(sala);
  return { ok: true };
}

function iniciarSala(sala, io) {
  if (sala.estado === 'INICIADA') return { ok: false, error: 'La partida ya está iniciada' };
  const humanos = sala.jugadores.filter((j) => j.tipo === 'HUMANO').length;
  if (humanos < 1) return { ok: false, error: 'La partida necesita al menos un humano' };

  // Aquellas sillas que permanezcan con la etiqueta (robot) al momento del click de inicio,
  // se transformarán en los bots competidores reales del motor matemático del juego.
  for (let i = 1; i <= 3; i++) {
    const s = sala.sillas[i];
    const esHumano = s && (s.tipo === 'humano' || s.tipo === 'HUMANO' || (s.jugador && s.jugador.tipo === 'HUMANO'));
    if (!esHumano) {
      const bot = BOT_ROSTER[i - 1] || { id: `BOT_${i}`, name: `Bot ${i}` };
      sala.sillas[i] = {
        silla: i,
        tipo: 'bot',
        nombre: bot.name,
        avatar: 'bot_icon',
        id: bot.id,
        jugador: { id: bot.id, nombre: bot.name, tipo: 'BOT', avatar: 'bot_icon' },
      };
    }
  }
  recomputarJugadores(sala);

  if (sala.sesion) {
    try { sala.sesion.stop(); } catch (e) { /* noop */ }
    sala.sesion = null;
  }
  sala.estado = 'INICIADA';
  sala.ticketsValidos = [];
  sala.motivo_fin = null;
  sala.finalizadaEn = null;
  sala.sesion = crearSesionJuego({
    sala,
    io,
    onFinalizar: (motivo) => finalizarSala(sala, io, motivo),
  });
  broadcastResumen(sala, io);
  emitirListas(io);
  return { ok: true };
}

function finalizarSala(sala, io, motivo) {
  limpiarGraciasDeSala(sala.id_sala);
  if (sala.sesion) {
    try { sala.sesion.stop(); } catch (e) { /* noop */ }
    sala.sesion = null;
  }
  sala.estado = 'FINALIZADA';
  sala.motivo_fin = motivo || 'finalizada';
  sala.finalizadaEn = Date.now();
  broadcastResumen(sala, io);
  emitirListas(io);
}

// Reabre una partida FINALIZADA para continuar el torneo: vuelve a EN_ESPERA
// CONSERVANDO el marcadorGlobal y el historial (la próxima sesión arranca con
// esos puntajes de torneo). Solo el creador lo invoca desde "Terminadas".
function continuarSala(sala, io) {
  if (sala.estado !== 'FINALIZADA') return { ok: false, error: 'Solo se puede continuar una partida finalizada' };
  sala.estado = 'EN_ESPERA';
  sala.motivo_fin = null;
  sala.finalizadaEn = null;
  for (let i = 1; i <= 3; i++) {
    const s = sala.sillas[i];
    const esHumano = s && (s.tipo === 'humano' || s.tipo === 'HUMANO' || (s.jugador && s.jugador.tipo === 'HUMANO'));
    if (!esHumano) {
      sala.sillas[i] = {
        silla: i,
        tipo: 'bot',
        nombre: '(robot)',
        avatar: 'bot_icon',
        id: `BOT_${i}`,
        jugador: { id: `BOT_${i}`, nombre: '(robot)', tipo: 'BOT', avatar: 'bot_icon' },
      };
    }
  }
  recomputarJugadores(sala);
  broadcastResumen(sala, io);
  emitirListas(io);
  return { ok: true, sala: resumenSala(sala) };
}

// Destruye una sala de forma limpia y ordenada:
// 1. Detiene la sesión de juego si existe.
// 2. Notifica 'sala_eliminada' a todos los sockets conectados en el room de la sala (mientras siguen suscritos).
// 3. Purga en la RAM de Socket.IO los punteros de los invitados (sala_id, ticket) y los desuscribe del canal (leave).
// 4. Elimina la sala del Map en memoria.
// 5. Emite la lista actualizada de salas al lobby general.
function destruirSalaCompleta(salaId, io, motivo = 'cerrada') {
  limpiarGraciasDeSala(salaId);
  const sala = salas.get(salaId);
  if (!sala) return;

  if (sala.sesion) {
    try { sala.sesion.stop(); } catch (e) { /* noop */ }
    sala.sesion = null;
  }

  // 1. Notificar a todos los miembros de la sala antes de desalojarlos
  if (io) {
    io.to(salaId).emit('sala_eliminada', { id_sala: salaId, motivo });
  }

  // 2. Desalojo y purga de punteros en la RAM de los sockets del room
  if (io && io.sockets && io.sockets.adapter && io.sockets.adapter.rooms) {
    const roomSockets = io.sockets.adapter.rooms.get(salaId);
    if (roomSockets) {
      const socketsIds = Array.from(roomSockets);
      socketsIds.forEach((socketId) => {
        const socketInvitado = io.sockets.sockets.get(socketId);
        if (socketInvitado) {
          socketInvitado.sala_id = null;
          socketInvitado.ticket = null;
          try { socketInvitado.leave(salaId); } catch (e) { /* noop */ }
        }
      });
    }
  }

  // 3. Borrado formal de la colección
  salas.delete(salaId);

  // 4. Actualizar listas del lobby
  if (io) {
    emitirListas(io);
  }
}

// Ejecuta la expulsión definitiva al vencer la ventana de gracia de desconexión:
//   - Si es el creador  -> se cierra y elimina la sala por completo, borrando la partida.
//   - Si es un invitado -> se cancela su invitación permanentemente y se coloca un bot en su lugar.
function ejecutarDesconexionDefinitiva(salaId, idUsuario, socketId, io) {
  const sala = salas.get(salaId);
  if (!sala || sala.estado === 'FINALIZADA') return;

  if (idUsuario === sala.creador_id) {
    destruirSalaCompleta(salaId, io, 'creador_desconectado');
    return;
  }

  // Invitado: cancelar su ticket de invitación definitivamente
  if (sala.tickets) {
    for (const [code, tInfo] of sala.tickets.entries()) {
      if (tInfo.socketId === socketId || tInfo.id_usuario === idUsuario) {
        tInfo.estado = 'CANCELADO';
        sala.tickets.delete(code);
      }
    }
  }

  const sillaIdx = sala.sillas.findIndex((s) => {
    const sId = (s.jugador && s.jugador.id) || s.id;
    return sId === idUsuario;
  });

  if (sillaIdx !== -1 && sillaIdx !== 0) {
    if (sala.estado === 'EN_ESPERA') {
      sala.sillas[sillaIdx] = {
        silla: sillaIdx,
        tipo: 'bot',
        nombre: `(robot ${sillaIdx})`,
        avatar: 'bot_icon',
        id: `BOT_${sillaIdx}`,
        jugador: { id: `BOT_${sillaIdx}`, nombre: `(robot ${sillaIdx})`, tipo: 'BOT', avatar: 'bot_icon' },
        hand: [],
      };
    } else {
      const defaultBot = (BOT_ROSTER[sillaIdx - 1]) ? BOT_ROSTER[sillaIdx - 1].name : `Bot ${sillaIdx}`;
      sala.sillas[sillaIdx] = {
        silla: sillaIdx,
        tipo: 'bot',
        nombre: defaultBot,
        avatar: 'bot_icon',
        id: `BOT_${sillaIdx}`,
        jugador: { id: `BOT_${sillaIdx}`, nombre: defaultBot, tipo: 'BOT', avatar: 'bot_icon' },
      };
    }
    recomputarJugadores(sala);
  }

  if (sala.estado === 'INICIADA' && sala.sesion && typeof sala.sesion.reemplazarPorBot === 'function') {
    const defaultBot = (sillaIdx !== -1 && sillaIdx !== 0 && BOT_ROSTER[sillaIdx - 1]) ? BOT_ROSTER[sillaIdx - 1].name : undefined;
    sala.sesion.reemplazarPorBot(idUsuario, defaultBot);
  }

  broadcastResumen(sala, io);
  emitirListas(io);
}

// Ventana de gracia (60s): ante una desconexión involuntaria (pantalla completa
// en celular, cambio de orientación o micro-corte de red) conserva la silla y
// el ticket para que el jugador pueda reconectarse sin que entre un bot.
function manejarDesconexionHumano(socket, io) {
  if (!socket || socket.tipo !== 'HUMANO' || !socket.id_usuario) return;
  const salaId = socket.sala_id;
  if (!salaId) return;

  const sala = salas.get(salaId);
  if (!sala || sala.estado === 'FINALIZADA') {
    desvincularSocket(socket);
    return;
  }

  const idUsuario = socket.id_usuario;
  const socketId = socket.id;

  // Liberar el socketId del ticket mientras dure la gracia para permitir reconexión
  if (sala.tickets) {
    for (const tInfo of sala.tickets.values()) {
      if (tInfo.socketId === socketId || tInfo.id_usuario === idUsuario) {
        tInfo.socketId = null;
      }
    }
  }

  cancelarGraciaDesconexion(idUsuario);
  const timer = setTimeout(() => {
    desconexionesPendientes.delete(idUsuario);
    ejecutarDesconexionDefinitiva(salaId, idUsuario, socketId, io);
  }, GRACIA_DESCONEXION_MS);

  desconexionesPendientes.set(idUsuario, { salaId, timer, socketId });
  desvincularSocket(socket);
}

// Reincorpora al humano si reconecta dentro de la ventana de gracia o si ya
// ocupa una silla activa en alguna sala en curso.
function reincorporarHumanoSiExiste(socket, io) {
  if (!socket || socket.tipo !== 'HUMANO' || !socket.id_usuario) return null;
  const idUsuario = socket.id_usuario;
  const pendiente = desconexionesPendientes.get(idUsuario);
  const sala = (pendiente && salas.get(pendiente.salaId)) || obtenerSalaPorHumano(idUsuario);

  cancelarGraciaDesconexion(idUsuario);
  if (!sala || sala.estado === 'FINALIZADA') return null;

  vincularSocketASala(socket, sala.id_sala);

  if (sala.tickets) {
    for (const tInfo of sala.tickets.values()) {
      if (tInfo.id_usuario === idUsuario) {
        tInfo.socketId = socket.id;
        tInfo.estado = 'EN_USO';
        socket.ticket = tInfo.codigo;
      }
    }
  }

  if (io) {
    broadcastResumen(sala, io);
  }
  return sala;
}

function eliminarSalaCerrada(salaId) {
  const sala = salas.get(salaId);
  if (sala && sala.estado === 'FINALIZADA') {
    salas.delete(salaId);
    return true;
  }
  return false;
}

// Abandono de sala (tanto en espera como en partida):
//   - Creador: borra y cierra la sala por completo.
//   - Invitado: cancela su ticket y coloca un bot en su lugar.
function abandonarSala(socket, io) {
  if (!socket || !socket.id_usuario) return;
  cancelarGraciaDesconexion(socket.id_usuario);
  const sala = salas.get(socket.sala_id);

  if (!sala) {
    desvincularSocket(socket);
    return;
  }

  if (socket.id_usuario === sala.creador_id) {
    destruirSalaCompleta(sala.id_sala, io, 'creador_abandono');
    desvincularSocket(socket);
    return;
  } else {
    // Invitado abandona: cancelar ticket permanentemente
    if (sala.tickets) {
      for (const [code, tInfo] of sala.tickets.entries()) {
        if (tInfo.socketId === socket.id || tInfo.id_usuario === socket.id_usuario) {
          tInfo.estado = 'CANCELADO';
          sala.tickets.delete(code);
        }
      }
    }

    const sillaIdx = sala.sillas.findIndex((s) => {
      const sId = (s.jugador && s.jugador.id) || s.id;
      return sId === socket.id_usuario;
    });

    if (sillaIdx !== -1 && sillaIdx !== 0) {
      if (sala.estado === 'EN_ESPERA') {
        sala.sillas[sillaIdx] = {
          silla: sillaIdx,
          tipo: 'bot',
          nombre: `(robot ${sillaIdx})`,
          avatar: 'bot_icon',
          id: `BOT_${sillaIdx}`,
          jugador: { id: `BOT_${sillaIdx}`, nombre: `(robot ${sillaIdx})`, tipo: 'BOT', avatar: 'bot_icon' },
          hand: [],
        };
      } else {
        const defaultBot = (BOT_ROSTER[sillaIdx - 1]) ? BOT_ROSTER[sillaIdx - 1].name : `Bot ${sillaIdx}`;
        sala.sillas[sillaIdx] = {
          silla: sillaIdx,
          tipo: 'bot',
          nombre: defaultBot,
          avatar: 'bot_icon',
          id: `BOT_${sillaIdx}`,
          jugador: { id: `BOT_${sillaIdx}`, nombre: defaultBot, tipo: 'BOT', avatar: 'bot_icon' },
        };
      }
      recomputarJugadores(sala);
    }

    if (sala.estado === 'INICIADA' && sala.sesion && typeof sala.sesion.reemplazarPorBot === 'function') {
      const defaultBot = (sillaIdx !== -1 && sillaIdx !== 0 && BOT_ROSTER[sillaIdx - 1]) ? BOT_ROSTER[sillaIdx - 1].name : undefined;
      sala.sesion.reemplazarPorBot(socket.id_usuario, defaultBot);
    }

    broadcastResumen(sala, io);
    emitirListas(io);
  }

  // Guardamos las de identidad básicas del JWT, pero borramos el rastro del juego anterior
  socket.sala_id = null;

  // Ejecutamos tu desvincular nativo
  desvincularSocket(socket);
}

// Cierre voluntario del creador: elimina la sala por completo y limpia todo
function cerrarSalaPorCreador(socket, io) {
  if (!socket || !socket.id_usuario) return { ok: false, error: 'Sesión requerida' };
  const sala = salas.get(socket.sala_id);
  if (!sala) return { ok: false, error: 'La partida no existe' };
  if (sala.creador_id !== socket.id_usuario) return { ok: false, error: 'Solo el creador puede cerrar la partida' };

  const salaId = sala.id_sala;
  destruirSalaCompleta(salaId, io, 'cerrada_por_creador');
  desvincularSocket(socket);
  return { ok: true, sala_id: salaId };
}

function generarTicketInvitacion(sala) {
  if (!sala || sala.estado !== 'EN_ESPERA') {
    return { ok: false, error: 'Solo se pueden generar invitaciones para partidas en espera' };
  }
  const hayLibres = sala.sillas.slice(1).some((s) => {
    const esHumano = s.tipo === 'humano' || s.tipo === 'HUMANO' || (s.jugador && s.jugador.tipo === 'HUMANO');
    return !esHumano;
  });
  if (!hayLibres) {
    return { ok: false, error: 'La mesa ya está completa con 4 jugadores humanos' };
  }
  if (!sala.tickets) sala.tickets = new Map();
  const ticket = crypto.randomBytes(4).toString('hex');
  sala.tickets.set(ticket, {
    codigo: ticket,
    estado: 'DISPONIBLE',
    socketId: null,
    id_usuario: null,
    nombre_usuario: null,
    silla: null,
  });
  if (!Array.isArray(sala.ticketsValidos)) {
    sala.ticketsValidos = [];
  }
  sala.ticketsValidos.push(ticket);
  return { ok: true, ticket };
}

function validarYConsumirTicket(sala, ticket, socket) {
  if (!sala || sala.estado === 'FINALIZADA') {
    return { ok: false, error: 'Invitación caducada' };
  }
  if (!sala.tickets || !sala.tickets.has(ticket)) {
    // Si no está en el mapa nuevo pero está en ticketsValidos legado:
    if (Array.isArray(sala.ticketsValidos) && sala.ticketsValidos.includes(ticket)) {
      if (!sala.tickets) sala.tickets = new Map();
      sala.tickets.set(ticket, {
        codigo: ticket,
        estado: 'DISPONIBLE',
        socketId: null,
        id_usuario: null,
        nombre_usuario: null,
        silla: null,
      });
    } else {
      return { ok: false, error: 'Invitación caducada' };
    }
  }

  const tInfo = sala.tickets.get(ticket);

  // 1. Control de concurrencia: si ya está en uso por un socket actualmente conectado
  if (tInfo.estado === 'EN_USO' && tInfo.socketId && socket && tInfo.socketId !== socket.id) {
    return { ok: false, error: 'Invitación ya en uso' };
  }

  // 2. Si la sala está EN_ESPERA:
  if (sala.estado === 'EN_ESPERA') {
    tInfo.estado = 'EN_USO';
    tInfo.socketId = socket ? socket.id : null;
    tInfo.id_usuario = socket ? socket.id_usuario : null;
    tInfo.nombre_usuario = socket ? socket.nombre_usuario : null;
    if (socket) socket.ticket = ticket;
    return { ok: true, reconexion: false, silla: tInfo.silla };
  }

  // 3. Si la sala está INICIADA (reconexión durante el juego):
  if (sala.estado === 'INICIADA') {
    if (tInfo.silla !== null && tInfo.silla !== undefined) {
      tInfo.estado = 'EN_USO';
      tInfo.socketId = socket ? socket.id : null;
      const sillaData = sala.sillas[tInfo.silla];
      if (sillaData && socket) {
        // Enlazar socket al jugador original de la silla
        const originalId = (sillaData.jugador && sillaData.jugador.id) || sillaData.id;
        socket.id_usuario = originalId;
        socket.ticket = ticket;
      }
      return { ok: true, reconexion: true, silla: tInfo.silla };
    }
    return { ok: false, error: 'Invitación caducada' };
  }

  return { ok: false, error: 'Invitación caducada' };
}

function obtenerInfoPublicaInvitacion(salaId, ticket) {
  const idSala = String(salaId || '').trim();
  const codTicket = String(ticket || '').trim();
  if (!idSala || !codTicket) {
    return { ok: false, error: 'Datos de invitación incompletos' };
  }
  const sala = salas.get(idSala);
  if (!sala || sala.estado === 'FINALIZADA') {
    return { ok: false, error: 'Invitación caducada' };
  }

  let ticketValido = false;
  if (sala.tickets && sala.tickets.has(codTicket)) {
    const info = sala.tickets.get(codTicket);
    ticketValido = Boolean(info && info.estado !== 'CANCELADO');
  } else if (Array.isArray(sala.ticketsValidos) && sala.ticketsValidos.includes(codTicket)) {
    ticketValido = true;
  }

  if (!ticketValido) {
    return { ok: false, error: 'Invitación caducada' };
  }

  const nivelBots = normalizarNivelUniforme(sala.nivelBots, NIVEL_BOTS_DEFECTO_SALA, { canal: CANALES_BOTS.HUMANO });
  return {
    ok: true,
    sala: {
      id_sala: sala.id_sala,
      nombre_sala: sala.nombre_sala,
      estado: sala.estado,
      nivelBots,
      botLevel: formatearEtiquetaNivel(nivelBots, NIVEL_BOTS_DEFECTO_SALA),
      nivelBotsEtiqueta: formatearNombreOficialNivel(nivelBots, NIVEL_BOTS_DEFECTO_SALA),
      requiereAvisoRayosX: nivelBots === 7,
    },
  };
}

module.exports = {
  salas,
  BOT_ROSTER,
  crearSala: construirSala,
  obtenerSala,
  obtenerSalaPorHumano,
  resumenSala,
  listarAgrupadas,
  listarPorEstado,
  vincularSocketASala,
  desvincularSocket,
  broadcastResumen,
  emitirListas,
  desalojarYOcuparSilla,
  iniciarSala,
  finalizarSala,
  continuarSala,
  destruirSalaCompleta,
  ejecutarDesconexionDefinitiva,
  manejarDesconexionHumano,
  reincorporarHumanoSiExiste,
  eliminarSalaCerrada,
  abandonarSala,
  abandonarEnEspera: abandonarSala,
  cerrarSalaPorCreador,
  generarTicketInvitacion,
  validarYConsumirTicket,
  obtenerInfoPublicaInvitacion,
};