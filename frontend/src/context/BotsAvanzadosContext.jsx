import React, { createContext, useContext, useEffect, useState, useRef, useCallback } from 'react';
import { io } from 'socket.io-client';
import { BACKEND_URL } from '../utils/backendUrl';
import { CANALES_BOTS, normalizarNivelUniforme } from '../utils/catalogoNivelesBot';

const BotsAvanzadosContext = createContext(null);

function obtenerSessionId() {
  if (typeof sessionStorage === 'undefined') {
    return `bots_ia_${Date.now()}`;
  }
  let sid = sessionStorage.getItem('wlopera_bots_ia_session');
  if (!sid) {
    sid = `bots_ia_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    sessionStorage.setItem('wlopera_bots_ia_session', sid);
  }
  return sid;
}

function obtenerClaveBots() {
  if (typeof sessionStorage === 'undefined') return '';
  return sessionStorage.getItem('domino_clave_bots') || '';
}

function obtenerNombreJugador() {
  if (typeof sessionStorage === 'undefined') return 'Jugador';
  return sessionStorage.getItem('domino_nombre_bots') || 'Jugador';
}

export const BotsAvanzadosProvider = ({ children }) => {
  const [sessionId] = useState(obtenerSessionId);
  const socketRef = useRef(null);

  const [vista, setVista] = useState('config'); // 'config' | 'mesa' | 'replay'
  const [replayConfig, setReplayConfig] = useState(null); // { partidaId, abrirTutor, vistaAnterior }
  const [conectado, setConectado] = useState(false);
  const [configDefaults, setConfigDefaults] = useState(null);
  const [geminiDisponible, setGeminiDisponible] = useState(false);
  const [gameState, setGameState] = useState(null);
  const [roundResult, setRoundResult] = useState(null);
  const [mensaje, setMensaje] = useState('');

  const mostrarMensaje = useCallback((texto) => {
    setMensaje(texto);
    setTimeout(() => {
      setMensaje((actual) => (actual === texto ? '' : actual));
    }, 3500);
  }, []);

  // Cargar defaults del JSON del servidor
  useEffect(() => {
    let cancelado = false;
    async function cargarConfig() {
      try {
        const resp = await fetch(`${BACKEND_URL}/api/bots-ia/config`, {
          headers: { 'x-clave-bots': obtenerClaveBots() }
        });
        const data = await resp.json();
        if (!cancelado && resp.ok && data.ok) {
          setConfigDefaults(data.config);
          setGeminiDisponible(Boolean(data.geminiDisponible));
        }
      } catch {
        // El modal usa fallback local si aún no responde
      }
    }
    cargarConfig();
    return () => {
      cancelado = true;
    };
  }, []);

  // Conexión Socket.IO aislada (auth.modo === 'BOTS_IA')
  useEffect(() => {
    let authToken = '';
    try {
      authToken = localStorage.getItem('domino_v2_auth_token') || '';
    } catch {
      authToken = '';
    }
    const socket = io(BACKEND_URL, {
      transports: ['websocket', 'polling'],
      auth: {
        modo: 'BOTS_IA',
        sessionId,
        claveBots: obtenerClaveBots(),
        authToken,
      }
    });
    socketRef.current = socket;

    socket.on('connect', () => setConectado(true));
    socket.on('disconnect', () => setConectado(false));
    socket.on('connect_error', (err) => {
      mostrarMensaje(err.message || 'Error de conexión con Bots Avanzados');
    });

    socket.on('bots_ia_gameState', (estado) => {
      setGameState(estado);
    });

    socket.on('bots_ia_gameOver', (res) => {
      setRoundResult(res);
    });

    socket.on('bots_ia_error', (payload) => {
      if (payload && payload.error) {
        mostrarMensaje(payload.error);
      }
    });

    return () => {
      socket.disconnect();
      socketRef.current = null;
    };
  }, [mostrarMensaje, sessionId]);

  const iniciarPartida = useCallback((nivelONiveles) => {
    const socket = socketRef.current;
    if (!socket) return;

    const rawNivel =
      typeof nivelONiveles === 'object' && nivelONiveles !== null
        ? (nivelONiveles.nivelBots ?? nivelONiveles.uniforme ?? nivelONiveles.asiento1)
        : nivelONiveles;
    const nivelBots = normalizarNivelUniforme(rawNivel, 5, { canal: CANALES_BOTS.BOTS_IA });
    const velocidadBots =
      typeof nivelONiveles === 'object' && nivelONiveles !== null && nivelONiveles.velocidadBots
        ? nivelONiveles.velocidadBots
        : 'normal';
    const usarSenalRapida = Boolean(
      typeof nivelONiveles === 'object' &&
      nivelONiveles !== null &&
      nivelONiveles.usarSenalRapida === true &&
      nivelBots >= 4 &&
      nivelBots <= 7
    );

    setRoundResult(null);
    socket.emit(
      'bots_ia_iniciar',
      {
        nombreJugador: obtenerNombreJugador(),
        nivelBots,
        velocidadBots,
        usarSenalRapida,
        nivelesPorBot: {
          asiento1: nivelBots,
          asiento2: nivelBots,
          asiento3: nivelBots
        }
      },
      (res) => {
        if (res && res.ok) {
          setVista('mesa');
        } else {
          mostrarMensaje((res && res.error) || 'No se pudo iniciar la partida');
        }
      }
    );
  }, [mostrarMensaje]);

  const jugarFicha = useCallback((tile, extreme) => {
    const socket = socketRef.current;
    if (!socket) return;
    socket.emit('bots_ia_jugar', { tile, extreme });
  }, []);

  const pasarTurno = useCallback(() => {
    const socket = socketRef.current;
    if (!socket) return;
    socket.emit('bots_ia_pasar', {});
  }, []);

  const siguienteRonda = useCallback(() => {
    const socket = socketRef.current;
    if (!socket) return;
    setRoundResult(null);
    socket.emit('bots_ia_nueva_ronda', {});
  }, []);

  const setPausado = useCallback((pausado) => {
    const socket = socketRef.current;
    if (!socket) return;
    socket.emit('bots_ia_pausar', { pausado: Boolean(pausado) });
  }, []);

  const setModoEntrenamiento = useCallback((activo) => {
    const socket = socketRef.current;
    if (!socket) return;
    socket.emit('bots_ia_set_entrenamiento', { activo: Boolean(activo) });
  }, []);

  const setVerFichasBots = useCallback((activo) => {
    const socket = socketRef.current;
    if (!socket) return;
    socket.emit('bots_ia_set_ver_fichas', { activo: Boolean(activo) });
  }, []);

  const abrirReplay = useCallback((partidaId = null, opciones = {}) => {
    setVista((actual) => {
      const vistaAnterior = opciones.vistaAnterior || (actual === 'replay' ? 'config' : actual);
      setReplayConfig({
        partidaId: partidaId || null,
        abrirTutor: opciones.abrirTutor !== false,
        vistaAnterior
      });
      return 'replay';
    });
  }, []);

  const cerrarReplay = useCallback(() => {
    setReplayConfig((prev) => {
      const destino = (prev && prev.vistaAnterior) || 'config';
      setVista(destino);
      return null;
    });
  }, []);

  const salirPartida = useCallback(() => {
    const socket = socketRef.current;
    if (socket) {
      socket.emit('bots_ia_salir', {});
    }
    setGameState(null);
    setRoundResult(null);
    setReplayConfig(null);
    setVista('config');
  }, []);

  const consultarCoachMC = useCallback(async () => {
    const resp = await fetch(`${BACKEND_URL}/api/bots-ia/coach-mc`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-clave-bots': obtenerClaveBots()
      },
      body: JSON.stringify({ sessionId })
    });
    return resp.json();
  }, [sessionId]);

  const consultarCoachGemini = useCallback(async (miIdea = null) => {
    const resp = await fetch(`${BACKEND_URL}/api/bots-ia/coach-gemini`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-clave-bots': obtenerClaveBots()
      },
      body: JSON.stringify({ sessionId, miIdea })
    });
    return resp.json();
  }, [sessionId]);

  const solicitarResumenMano = useCallback(async () => {
    const resp = await fetch(`${BACKEND_URL}/api/bots-ia/resumen-mano`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-clave-bots': obtenerClaveBots()
      },
      body: JSON.stringify({ sessionId })
    });
    return resp.json();
  }, [sessionId]);

  const listarPartidasGuardadas = useCallback(async () => {
    const resp = await fetch(`${BACKEND_URL}/api/bots-ia/partidas`, {
      headers: { 'x-clave-bots': obtenerClaveBots() }
    });
    return resp.json();
  }, []);

  const cargarPartidaGuardada = useCallback(async (partidaId) => {
    const resp = await fetch(`${BACKEND_URL}/api/bots-ia/partidas/${encodeURIComponent(partidaId)}`, {
      headers: { 'x-clave-bots': obtenerClaveBots() }
    });
    return resp.json();
  }, []);

  const eliminarPartidaGuardada = useCallback(async (partidaId) => {
    const resp = await fetch(`${BACKEND_URL}/api/bots-ia/partidas/${encodeURIComponent(partidaId)}`, {
      method: 'DELETE',
      headers: { 'x-clave-bots': obtenerClaveBots() }
    });
    return resp.json();
  }, []);

  const limpiarPartidasGuardadas = useCallback(async () => {
    const resp = await fetch(`${BACKEND_URL}/api/bots-ia/partidas`, {
      method: 'DELETE',
      headers: { 'x-clave-bots': obtenerClaveBots() }
    });
    return resp.json();
  }, []);

  const obtenerReplayActual = useCallback(async (roundNumber = null) => {
    const resp = await fetch(`${BACKEND_URL}/api/bots-ia/replay-actual`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-clave-bots': obtenerClaveBots()
      },
      body: JSON.stringify({ sessionId, roundNumber })
    });
    return resp.json();
  }, [sessionId]);

  const auditarPartidaMC = useCallback(async ({
    partidaId = null,
    roundNumber = null,
    ronda = null,
    playoutsPorOpcion = 120,
    enVivo = false
  } = {}) => {
    const resp = await fetch(`${BACKEND_URL}/api/bots-ia/auditar-partida`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-clave-bots': obtenerClaveBots()
      },
      body: JSON.stringify({
        sessionId,
        partidaId,
        roundNumber,
        ronda,
        playoutsPorOpcion,
        enVivo
      })
    });
    return resp.json();
  }, [sessionId]);

  const auditarPartidaCompletaTutor = useCallback(async ({
    partidaId = null,
    playoutsPorOpcion = 90,
    forzarRecalculo = false
  } = {}) => {
    const resp = await fetch(`${BACKEND_URL}/api/bots-ia/auditar-partida`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-clave-bots': obtenerClaveBots()
      },
      body: JSON.stringify({
        completa: true,
        sessionId: partidaId ? null : sessionId,
        partidaId,
        playoutsPorOpcion,
        forzarRecalculo
      })
    });
    return resp.json();
  }, [sessionId]);

  const solicitarExplicacionTutorGemini = useCallback(async ({
    partidaId = null,
    momento = null,
    contextoPartida = null
  } = {}) => {
    const resp = await fetch(`${BACKEND_URL}/api/bots-ia/tutor-explicacion`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-clave-bots': obtenerClaveBots()
      },
      body: JSON.stringify({
        partidaId,
        momento,
        contextoPartida
      })
    });
    return resp.json();
  }, []);

  const preguntarJugadaGemini = useCallback(async ({
    modo = 'vivo',
    pasoTurno = null,
    pregunta = '',
    partidaId = null,
    roundNumber = null,
    ronda = null
  } = {}) => {
    const resp = await fetch(`${BACKEND_URL}/api/bots-ia/preguntar-jugada`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-clave-bots': obtenerClaveBots()
      },
      body: JSON.stringify({
        modo,
        sessionId,
        pasoTurno,
        pregunta,
        partidaId,
        roundNumber,
        ronda
      })
    });
    return resp.json();
  }, [sessionId]);

  const value = {
    sessionId,
    vista,
    setVista,
    replayConfig,
    abrirReplay,
    cerrarReplay,
    conectado,
    configDefaults,
    geminiDisponible,
    gameState,
    roundResult,
    mensaje,
    iniciarPartida,
    jugarFicha,
    pasarTurno,
    siguienteRonda,
    setPausado,
    setModoEntrenamiento,
    setVerFichasBots,
    salirPartida,
    consultarCoachMC,
    consultarCoachGemini,
    solicitarResumenMano,
    listarPartidasGuardadas,
    cargarPartidaGuardada,
    eliminarPartidaGuardada,
    limpiarPartidasGuardadas,
    obtenerReplayActual,
    auditarPartidaMC,
    auditarPartidaCompletaTutor,
    solicitarExplicacionTutorGemini,
    preguntarJugadaGemini
  };

  return (
    <BotsAvanzadosContext.Provider value={value}>
      {children}
    </BotsAvanzadosContext.Provider>
  );
};

export const useBotsAvanzados = () => {
  const ctx = useContext(BotsAvanzadosContext);
  if (!ctx) {
    throw new Error('useBotsAvanzados debe usarse dentro de BotsAvanzadosProvider');
  }
  return ctx;
};
