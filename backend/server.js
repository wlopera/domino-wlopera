'use strict';

/**
 * Dominó WLOPERA v2 — Servidor Unificado (:3001)
 * Sirve API REST, Socket.IO v4 y frontend compilado (frontend/dist)
 * para los 3 modos operativos: Bots Avanzados (N1-N4), Multijugador en Red
 * y Torneo Bots IA.
 */
require('dotenv').config();

const express = require('express');
const http = require('http');
const fs = require('fs');
const path = require('path');
const { Server } = require('socket.io');
const cors = require('cors');
const { rutaToken, autenticarSocket, normalizarNombre } = require('./network/identidad');
const salasRed = require('./network/salas');
const { rutasBotsAvanzados, registrarSocketBotsAvanzados } = require('./bot-engine/rutasBotsAvanzados');
const { registrarSocketGuest } = require('./bot-engine/sesionGuest');
const {
  CANALES_BOTS,
  validarNivelParaCanal,
} = require('./bot-engine/catalogoNivelesBot');
const { rutasTorneoIA, registrarSocketTorneoIA } = require('./torneo-ia/rutasTorneoIA');
const { inicializarEsquema, cerrarDB } = require('./db/sqlite');
const { inicializarSuperAdmin } = require('./services/authService');
const { sincronizarDesdeDB, vincularIoGeminiGuard } = require('./services/geminiGuard');
const {
  vincularIoSeguridad,
  sincronizarSeguridadDesdeDB,
  middlewareCabecerasSeguridad,
  crearOpcionesCors,
  middlewareBloqueoIp,
  middlewareErroresSeguridad,
  validarConexionSocketCapas,
  instalarAntiFloodSocket,
  estaAccesoPublicoHabilitado,
} = require('./services/securityService');
const { rutasAuth } = require('./routes/rutasAuth');
const { rutasInvitaciones } = require('./routes/rutasInvitaciones');
const { rutasAdmin } = require('./routes/rutasAdmin');

function crearAplicacionV2({ dbPath = null, socketFloodMax = null, socketFloodWindowMs = null } = {}) {
  // Inicializa SQLite WAL (domino_v2.db), siembra SUPER_ADMIN y sincroniza GeminiGuard + Seguridad
  const db = dbPath ? inicializarEsquema(require('./db/sqlite').obtenerDB(dbPath)) : inicializarEsquema();
  inicializarSuperAdmin(db);
  sincronizarDesdeDB(db);
  sincronizarSeguridadDesdeDB(db);

  const app = express();

  // Capa 3: trust proxy para extraer IP real detrás de Cloudflare Tunnel (CF-Connecting-IP / X-Forwarded-For)
  app.set('trust proxy', 1);

  // Capa 4: Cabeceras de endurecimiento HTTP y CORS estricto
  app.use(middlewareCabecerasSeguridad());
  app.use(cors(crearOpcionesCors()));

  // Capa 3: Blacklist automática inmediata (blocked_ips -> 403)
  app.use(middlewareBloqueoIp());

  // Rutas v2 de autenticación Zero Trust e invitaciones VIP (payload acotado <= 32 KB)
  app.use('/api/auth', express.json({ limit: '32kb' }), rutasAuth());
  app.use('/api/invite', express.json({ limit: '32kb' }), rutasInvitaciones());

  // Rutas exclusivas SUPER_ADMIN (Seguridad activa + Kill Switch Niveles A y B)
  app.use('/api/admin', express.json({ limit: '64kb' }), rutasAdmin({ getIo: () => io, getServer: () => server }));

  // Módulo de Bots Avanzados (N1-N4)
  app.use('/api/bots-ia', express.json({ limit: '1mb' }), rutasBotsAvanzados());
  // Módulo de Torneo Bots IA (límite ampliado para importar snapshots JSON)
  app.use('/api/torneo-ia', express.json({ limit: '10mb' }), rutasTorneoIA({ getIo: () => io }));

  // Ruta de acceso del menú: emite el token JWT para el socket humano de la red (<= 32 KB).
  app.post('/api/token', express.json({ limit: '32kb' }), rutaToken);

  // Preview público de solo lectura para mostrar nombre/nivel/aviso N7 antes de unirse por ticket.
  app.get('/api/sala-invitacion-info', (req, res) => {
    if (!estaAccesoPublicoHabilitado()) {
      return res.status(503).json({
        ok: false,
        code: 'PUBLIC_ACCESS_LOCKED',
        error: 'El acceso público está pausado temporalmente por el administrador.',
      });
    }
    const salaId = (req.query && (req.query.salaId || req.query.sala_id)) || '';
    const ticket = (req.query && req.query.ticket) || '';
    const info = salasRed.obtenerInfoPublicaInvitacion(salaId, ticket);
    if (!info.ok) {
      return res.status(404).json(info);
    }
    return res.json(info);
  });

  // Validación de clave para Bots Avanzados y Torneo Bots IA (<= 32 KB)
  app.post('/api/validar-clave-bots', express.json({ limit: '32kb' }), (req, res) => {
    const claveEsperada = process.env.CLAVE_MODO_BOTS;
    if (!claveEsperada) {
      return res.json({ ok: true });
    }
    const claveEnviada = req.body && req.body.clave;
    if (claveEnviada && String(claveEnviada).trim() === String(claveEsperada).trim()) {
      return res.json({ ok: true });
    }
    return res.status(401).json({ ok: false, error: 'Clave de acceso incorrecta' });
  });

  // ---- Servidor unificado de frontend/dist en :3001 -------------------------
  const FRONTEND_DIST_DIR = path.join(__dirname, '..', 'frontend', 'dist');
  const FRONTEND_INDEX_HTML = path.join(FRONTEND_DIST_DIR, 'index.html');

  if (fs.existsSync(FRONTEND_DIST_DIR)) {
    app.use(express.static(FRONTEND_DIST_DIR));
    // Fallback SPA (Express 5: regex para evitar rutas /api y /socket.io)
    app.get(/^(?!\/api\/|\/socket\.io\/).*/, (req, res, next) => {
      if (!fs.existsSync(FRONTEND_INDEX_HTML)) return next();
      return res.sendFile(FRONTEND_INDEX_HTML);
    });
  }

  // Manejo limpio de errores de seguridad (413 Payload Too Large, 403 CORS, 400 JSON)
  app.use(middlewareErroresSeguridad);

  const server = http.createServer(app);

  const io = new Server(server, {
    cors: crearOpcionesCors(),
  });

  vincularIoGeminiGuard(io);
  vincularIoSeguridad(io);

  // Capa 2 & 3 en Socket.IO: blacklist IP + tope global de 16 sockets antes de asignar recursos
  io.use((socket, next) => {
    const check = validarConexionSocketCapas(socket, io);
    if (!check.ok) {
      return next(new Error(check.error));
    }
    return next();
  });

  // Capa 2: Auth JWT obligatoria en Socket.IO
  io.use(autenticarSocket);

  io.on('connection', (socket) => {
    console.log('Cliente conectado:', socket.id, socket.role || socket.tipo || 'ANONIMO');

    // Capa 4: Anti-flood por socket (desconexión + registro ante ráfagas anormales)
    instalarAntiFloodSocket(socket, io, {
      ...(socketFloodMax ? { maxEventos: socketFloodMax } : {}),
      ...(socketFloodWindowMs ? { ventanaMs: socketFloodWindowMs } : {}),
    });

    // Canal ligero de monitoreo en vivo para SUPER_ADMIN (alertas de seguridad + estado Kill Switch)
    const esMonitorSuperAdmin = socket.role === 'SUPER_ADMIN'
      && Boolean(socket.handshake.auth && socket.handshake.auth.modo === 'SUPER_ADMIN_MONITOR');
    if (esMonitorSuperAdmin) {
      socket.emit('public_access_status', {
        publicAccessEnabled: estaAccesoPublicoHabilitado(),
        updatedAt: new Date().toISOString(),
      });
      return;
    }

    // MODO INVITADO VIP (GUEST — aislado, solo 1 humano vs 3 bots N4)
    const esSocketGuest = socket.tipo === 'GUEST' || socket.role === 'GUEST'
      || Boolean(socket.handshake.auth && socket.handshake.auth.modo === 'GUEST');
    if (esSocketGuest) {
      registrarSocketGuest(socket, io);
      return;
    }

    // MODO BOTS AVANZADOS (aislado)
    const esSocketBotsIA = Boolean(socket.handshake.auth && socket.handshake.auth.modo === 'BOTS_IA');
    if (esSocketBotsIA) {
      registrarSocketBotsAvanzados(socket, io);
      return;
    }

    // MODO TORNEO BOTS IA (aislado)
    const esSocketTorneoIA = Boolean(socket.handshake.auth && socket.handshake.auth.modo === 'TORNEO_IA');
    if (esSocketTorneoIA) {
      registrarSocketTorneoIA(socket, io);
      return;
    }

    // ---- RED LOCAL: partidas con humanos (sockets autenticados) ------------
    if (socket.tipo === 'HUMANO' && socket.id_usuario) {
      const salaReincorporada = salasRed.reincorporarHumanoSiExiste(socket, io);
      if (salaReincorporada && salaReincorporada.estado === 'INICIADA' && salaReincorporada.sesion) {
        try {
          socket.emit('sala_estado', salasRed.resumenSala(salaReincorporada));
          socket.emit('sala_gameState', salaReincorporada.sesion.estadoPara(socket));
        } catch { /* noop */ }
      }
    }

    const respond = (cb, data) => {
      if (typeof cb === 'function') cb(data);
    };

    socket.on('crear_partida', (payload, cb) => {
      if (socket.tipo !== 'HUMANO' || !socket.id_usuario) return respond(cb, { ok: false, error: 'Sesión requerida' });

      const claveAdminEsperada = process.env.CLAVE_ADMIN_SALA;
      if (claveAdminEsperada) {
        const claveEnviada = payload && (payload.clave_admin || payload.claveAdmin || payload.clave);
        if (!claveEnviada || String(claveEnviada).trim() !== String(claveAdminEsperada).trim()) {
          return respond(cb, { ok: false, error: 'Clave de administrador incorrecta' });
        }
      }

      const nombre_sala = (payload && payload.nombre_sala ? String(payload.nombre_sala) : '').trim();
      if (!nombre_sala) return respond(cb, { ok: false, error: 'El nombre de la partida es obligatorio' });
      const yaEnPartida = salasRed.obtenerSalaPorHumano(socket.id_usuario);
      if (yaEnPartida) return respond(cb, { ok: false, error: 'Ya estás en una partida', sala_id: yaEnPartida.id_sala });
      const nivelSolicitado = payload && (payload.nivelBots !== undefined ? payload.nivelBots : payload.botLevel);
      const validacionNivel = validarNivelParaCanal(nivelSolicitado, CANALES_BOTS.HUMANO, 5);
      if (!validacionNivel.ok) {
        return respond(cb, { ok: false, code: validacionNivel.code, error: validacionNivel.error });
      }
      const sala = salasRed.crearSala({
        id_usuario: socket.id_usuario,
        nombre_usuario: socket.nombre_usuario,
        nombre_sala,
        mostrarGuiaJugada: payload && payload.mostrarGuiaJugada !== undefined ? Boolean(payload.mostrarGuiaJugada) : true,
        nivelBots: validacionNivel.nivel,
        velocidadBots: payload && payload.velocidadBots,
        usarSenalRapida: Boolean(payload && payload.usarSenalRapida === true),
      });
      salasRed.vincularSocketASala(socket, sala.id_sala);
      salasRed.broadcastResumen(sala, io);
      salasRed.emitirListas(io);
      respond(cb, { ok: true, sala: salasRed.resumenSala(sala) });
    });

    socket.on('obtener_partidas_locales', (payload, cb) => {
      if (socket.tipo !== 'HUMANO' || !socket.id_usuario) {
        return respond(cb, { ok: false, error: 'Sesión requerida' });
      }
      const agrupadas = salasRed.listarAgrupadas();
      if (typeof cb === 'function') return cb({ ok: true, ...agrupadas });
      socket.emit('sala_partidas', agrupadas);
    });

    socket.on('obtener_sala', (payload, cb) => {
      if (socket.tipo !== 'HUMANO' || !socket.id_usuario) {
        return respond(cb, { ok: false, error: 'Sesión requerida' });
      }
      const sala = payload && salasRed.obtenerSala(payload.sala_id);
      if (sala) {
        const esMiembro = sala.jugadores.some((j) => j.id === socket.id_usuario);
        if (esMiembro) {
          salasRed.reincorporarHumanoSiExiste(socket, io);
        }
      }
      respond(cb, { ok: !!sala, sala: sala ? salasRed.resumenSala(sala) : null });
    });

    socket.on('request_invite_ticket', (payload, cb) => {
      if (socket.tipo !== 'HUMANO' || !socket.id_usuario) {
        return respond(cb, { ok: false, error: 'Sesión requerida' });
      }
      const salaId = (payload && payload.sala_id) || socket.sala_id;
      const sala = salaId && salasRed.obtenerSala(salaId);
      if (!sala) return respond(cb, { ok: false, error: 'La partida no existe' });
      if (sala.creador_id !== socket.id_usuario) {
        return respond(cb, { ok: false, error: 'Solo el creador puede generar invitaciones' });
      }
      const res = salasRed.generarTicketInvitacion(sala);
      respond(cb, res);
    });

    socket.on('sala_validar_ticket', (payload, cb) => {
      try {
        if (socket.tipo !== 'HUMANO' || !socket.id_usuario) {
          return respond(cb, { ok: false, error: 'Sesión requerida' });
        }
        const salaId = payload && (payload.sala_id || payload.salaId);
        const ticket = payload && payload.ticket;
        if (!salaId || !ticket) {
          return respond(cb, { ok: false, error: 'Datos de invitación incompletos' });
        }

        if (socket.sala_id && socket.sala_id !== salaId) {
          try { socket.leave(socket.sala_id); } catch { /* noop */ }
          socket.sala_id = null;
        }

        const sala = salasRed.obtenerSala(salaId);
        if (!sala) {
          return respond(cb, { ok: false, error: 'Invitación caducada (la partida ya no existe)' });
        }
        const res = salasRed.validarYConsumirTicket(sala, ticket, socket);
        if (!res.ok) {
          return respond(cb, res);
        }
        salasRed.vincularSocketASala(socket, sala.id_sala);
        salasRed.broadcastResumen(sala, io);

        if (sala.estado === 'INICIADA' && sala.sesion) {
          try {
            const personal = sala.sesion.estadoPara(socket);
            socket.emit('sala_gameState', personal);
          } catch { /* noop */ }
        }

        respond(cb, { ok: true, sala: salasRed.resumenSala(sala), reconexion: !!res.reconexion });
      } catch (err) {
        console.error('[❌ Error en sala_validar_ticket]:', err.stack || err.message);
        respond(cb, { ok: false, error: 'Error al procesar la invitación: ' + err.message });
      }
    });

    socket.on('desalojar_y_ocupar_silla', (payload, cb) => {
      if (socket.tipo !== 'HUMANO' || !socket.id_usuario) return respond(cb, { ok: false, error: 'Sesión requerida' });
      const sala = payload && salasRed.obtenerSala(payload.sala_id);
      if (!sala) return respond(cb, { ok: false, error: 'La partida no existe' });
      const yaEnPartida = salasRed.obtenerSalaPorHumano(socket.id_usuario);
      if (yaEnPartida && yaEnPartida.id_sala !== sala.id_sala) {
        return respond(cb, { ok: false, error: 'Ya estás en otra partida' });
      }
      if (payload.nombre && typeof payload.nombre === 'string' && normalizarNombre(payload.nombre)) {
        socket.nombre_usuario = normalizarNombre(payload.nombre);
      }
      const res = salasRed.desalojarYOcuparSilla(sala, { id_usuario: socket.id_usuario, nombre_usuario: socket.nombre_usuario }, payload.silla);
      if (!res.ok) return respond(cb, res);
      salasRed.vincularSocketASala(socket, sala.id_sala);
      salasRed.broadcastResumen(sala, io);
      salasRed.emitirListas(io);
      respond(cb, { ok: true, sala: salasRed.resumenSala(sala), nombre_usuario: socket.nombre_usuario });
    });

    socket.on('iniciar_juego', (payload, cb) => {
      if (socket.tipo !== 'HUMANO' || !socket.id_usuario) return respond(cb, { ok: false, error: 'Sesión requerida' });
      const sala = payload && salasRed.obtenerSala(payload.sala_id);
      if (!sala) return respond(cb, { ok: false, error: 'La partida no existe' });
      if (sala.creador_id !== socket.id_usuario) return respond(cb, { ok: false, error: 'Solo el creador puede iniciar la partida' });
      const res = salasRed.iniciarSala(sala, io);
      if (!res.ok) return respond(cb, res);
      const personalState = sala.sesion ? sala.sesion.estadoPara(socket) : null;
      respond(cb, { ok: true, sala: salasRed.resumenSala(sala), state: personalState });
    });

    socket.on('sala_jugar', (data) => {
      const sala = socket.sala_id && salasRed.obtenerSala(socket.sala_id);
      if (sala && sala.sesion) sala.sesion.jugar(socket, data);
    });

    socket.on('sala_pasar', () => {
      const sala = socket.sala_id && salasRed.obtenerSala(socket.sala_id);
      if (sala && sala.sesion) sala.sesion.pasar(socket);
    });

    socket.on('sala_continuar', (payload, cb) => {
      if (socket.tipo !== 'HUMANO' || !socket.id_usuario) return respond(cb, { ok: false, error: 'Sesión requerida' });
      const sala = payload && salasRed.obtenerSala(payload.sala_id);
      if (!sala) return respond(cb, { ok: false, error: 'La partida no existe' });
      if (sala.creador_id !== socket.id_usuario) return respond(cb, { ok: false, error: 'Solo el creador puede continuar la partida' });
      const res = salasRed.continuarSala(sala, io);
      return respond(cb, res);
    });

    socket.on('sala_nueva_ronda', (data, cb) => {
      const sala = socket.sala_id && salasRed.obtenerSala(socket.sala_id);
      if (!sala || !sala.sesion) return respond(cb, { ok: false, error: 'Sin partida activa' });
      if (socket.tipo !== 'HUMANO' || sala.creador_id !== socket.id_usuario) {
        return respond(cb, { ok: false, error: 'Solo el creador puede lanzar la siguiente partida' });
      }
      const st = sala.sesion.getState();
      if (!st.gameOver) return respond(cb, { ok: false, error: 'La ronda aún no termina' });
      sala.sesion.nuevaRonda();
      salasRed.broadcastResumen(sala, io);
      respond(cb, { ok: true });
    });

    socket.on('sala_abandonar', (payload, cb) => {
      try {
        const sala = socket.sala_id && salasRed.obtenerSala(socket.sala_id);
        if (sala) {
          salasRed.abandonarEnEspera(socket, io);
        } else {
          salasRed.desvincularSocket(socket);
        }
        if (typeof salasRed.emitirListas === 'function') {
          salasRed.emitirListas(io);
        }
        if (typeof cb === 'function') {
          return cb({ ok: true, msg: 'Sesión purgada exitosamente' });
        }
      } catch (error) {
        console.error('[❌ ERROR CRÍTICO SERVER] Falló sala_abandonar:', error.stack);
        if (typeof cb === 'function') {
          return cb({ ok: false, error: 'Error interno al liberar la sesión en memoria', detalle: error.message });
        }
      }
    });

    socket.on('sala_cerrar_partida', (payload, cb) => {
      if (socket.tipo !== 'HUMANO' || !socket.id_usuario) return respond(cb, { ok: false, error: 'Sesión requerida' });
      const res = salasRed.cerrarSalaPorCreador(socket, io);
      respond(cb, res);
    });

    socket.on('sala_obtener_estado', (payload, cb) => {
      const sala = socket.sala_id && salasRed.obtenerSala(socket.sala_id);
      if (!sala || !sala.sesion) return respond(cb, { ok: false, error: 'Sin partida activa' });
      const personal = sala.sesion.estadoPara(socket);
      if (typeof cb === 'function') return cb({ ok: true, state: personal, resumen: salasRed.resumenSala(sala) });
      socket.emit('sala_gameState', personal);
      socket.emit('sala_estado', salasRed.resumenSala(sala));
    });

    socket.on('disconnect', () => {
      console.log('Cliente desconectado:', socket.id);
      salasRed.manejarDesconexionHumano(socket, io);
    });
  });

  return { app, server, io };
}

if (require.main === module) {
  const { server } = crearAplicacionV2();
  const PORT = process.env.PORT || 3001;
  server.listen(PORT, () => {
    console.log(`Servidor unificado Dominó WLOPERA v2 corriendo en http://localhost:${PORT}`);
  });

  const cierreLimpioProceso = () => {
    cerrarDB();
    server.close(() => process.exit(0));
  };

  process.on('SIGINT', cierreLimpioProceso);
  process.on('SIGTERM', cierreLimpioProceso);
}

module.exports = {
  crearAplicacionV2,
};
