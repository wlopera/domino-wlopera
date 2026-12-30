import React, { createContext, useContext, useState, useEffect, useRef, useCallback } from 'react';
import { io } from 'socket.io-client';
import { BACKEND_URL } from '../utils/backendUrl';

const TorneoIAContext = createContext(null);
const SESSION_TORNEO_IA_KEY = 'wlopera_torneo_ia_id';

function obtenerClaveBots() {
  if (typeof sessionStorage === 'undefined') return '';
  return sessionStorage.getItem('domino_clave_bots') || '';
}

export const TorneoIAProvider = ({ children }) => {
  const [torneo, setTorneo] = useState(null);
  const [vista, setVista] = useState('dashboard'); // 'dashboard' | 'mesa'
  const [gameState, setGameState] = useState(null);
  const [roundResult, setRoundResult] = useState(null);
  const [ultimoPartidoFinalizado, setUltimoPartidoFinalizado] = useState(null);
  const [progresoSimulacion, setProgresoSimulacion] = useState(null);
  const [cargando, setCargando] = useState(false);
  const [mensaje, setMensaje] = useState('');
  const [error, setError] = useState('');
  const [savesInfo, setSavesInfo] = useState({ count: 0, files: [] });
  const [conectado, setConectado] = useState(false);

  const socketRef = useRef(null);
  const toastTimerRef = useRef(null);
  const progresoTimerRef = useRef(null);

  const notificar = useCallback((texto) => {
    setMensaje(texto);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setMensaje(''), 4200);
  }, []);

  const headersTorneoIA = useCallback((conJson = true) => {
    const headers = {};
    if (conJson) headers['Content-Type'] = 'application/json';
    const clave = obtenerClaveBots();
    if (clave) headers['x-clave-bots'] = clave;
    return headers;
  }, []);

  const consultarSavesServidor = useCallback(async () => {
    try {
      const resp = await fetch(`${BACKEND_URL}/api/torneo-ia/saves`, {
        headers: headersTorneoIA(false),
      });
      const data = await resp.json();
      if (resp.ok && data.ok) {
        setSavesInfo({ count: data.count || 0, files: data.files || [] });
      }
    } catch {
      // Silencioso: no bloquea la vista del dashboard
    }
  }, [headersTorneoIA]);

  const limpiarSavesServidor = useCallback(async () => {
    setError('');
    try {
      const resp = await fetch(`${BACKEND_URL}/api/torneo-ia/saves`, {
        method: 'DELETE',
        headers: headersTorneoIA(false),
      });
      const data = await resp.json();
      if (!resp.ok || !data.ok) {
        throw new Error((data && data.error) || 'No se pudieron borrar los archivos del servidor');
      }
      setSavesInfo({ count: 0, files: [] });
      notificar(`Se eliminaron ${data.deletedCount} archivo(s) JSON de Torneo Bots IA en el servidor.`);
      return data;
    } catch (err) {
      setError(err.message || 'Error al limpiar respaldos del servidor');
      return { ok: false, error: err.message };
    }
  }, [headersTorneoIA, notificar]);

  // Conexión Socket.IO dedicada EXCLUSIVAMENTE al Modo Torneo Bots IA (auth.modo = 'TORNEO_IA')
  useEffect(() => {
    let authToken = '';
    try {
      authToken = localStorage.getItem('domino_v2_auth_token') || '';
    } catch {
      authToken = '';
    }
    const socket = io(BACKEND_URL, {
      auth: {
        modo: 'TORNEO_IA',
        claveBots: obtenerClaveBots(),
        authToken,
      },
      transports: ['websocket', 'polling'],
    });
    socketRef.current = socket;

    socket.on('connect', () => {
      setConectado(true);
      const savedId =
        typeof sessionStorage !== 'undefined' ? sessionStorage.getItem(SESSION_TORNEO_IA_KEY) : null;
      if (savedId) {
        socket.emit('torneo_ia_unirse', { torneoId: savedId }, (res) => {
          if (res && res.ok && res.torneo) {
            setTorneo(res.torneo);
          }
        });
      }
    });

    socket.on('disconnect', () => {
      setConectado(false);
    });

    socket.on('torneo_ia_estado', (payload) => {
      if (payload && payload.torneo) {
        setTorneo(payload.torneo);
        consultarSavesServidor();
      }
    });

    socket.on('torneo_ia_gameState', (st) => {
      setGameState(st);
    });

    socket.on('torneo_ia_gameOver', (res) => {
      setRoundResult(res);
    });

    socket.on('torneo_ia_partido_finalizado', (payload) => {
      if (payload && payload.torneo) {
        setTorneo(payload.torneo);
      }
      setUltimoPartidoFinalizado(payload || null);
      consultarSavesServidor();
    });

    socket.on('torneo_ia_simulacion_progreso', (prog) => {
      setProgresoSimulacion(prog);
      if (progresoTimerRef.current) clearTimeout(progresoTimerRef.current);
      if (prog && prog.completed >= prog.total) {
        progresoTimerRef.current = setTimeout(() => setProgresoSimulacion(null), 1200);
      }
    });

    socket.on('torneo_ia_error', (payload) => {
      setError((payload && payload.error) || 'Error en el Torneo Bots IA');
    });

    let cancelado = false;
    Promise.resolve().then(() => {
      if (!cancelado) consultarSavesServidor();
    });

    return () => {
      cancelado = true;
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      if (progresoTimerRef.current) clearTimeout(progresoTimerRef.current);
      socket.disconnect();
      socketRef.current = null;
    };
  }, [consultarSavesServidor]);

  const unirseASalaTorneoIA = useCallback((torneoId) => {
    if (!torneoId) return;
    try {
      sessionStorage.setItem(SESSION_TORNEO_IA_KEY, torneoId);
    } catch {
      // noop
    }
    if (socketRef.current) {
      socketRef.current.emit('torneo_ia_unirse', { torneoId });
    }
  }, []);

  const crearNuevoTorneo = useCallback(
    async ({ nombreTorneo, nombreHumano, usarGemini = true, nivelBots = 5, velocidadBots = 'normal', usarSenalRapida = false }) => {
      setError('');
      setCargando(true);
      try {
        const resp = await fetch(`${BACKEND_URL}/api/torneo-ia/crear`, {
          method: 'POST',
          headers: headersTorneoIA(true),
          body: JSON.stringify({
            nombreTorneo,
            nombreHumano,
            usarGemini,
            nivelBots: Number(nivelBots) || 5,
            velocidadBots: velocidadBots || 'normal',
            usarSenalRapida: Boolean(usarSenalRapida === true && (Number(nivelBots) || 5) >= 4),
          }),
        });
        const data = await resp.json();
        if (!resp.ok || !data.ok) {
          throw new Error((data && data.error) || 'No se pudo crear el Torneo Bots IA');
        }
        setTorneo(data.torneo);
        setVista('dashboard');
        setGameState(null);
        setRoundResult(null);
        setUltimoPartidoFinalizado(null);
        unirseASalaTorneoIA(data.torneo.id);
        consultarSavesServidor();

        const origen =
          data.equiposMeta && data.equiposMeta.source === 'gemini'
            ? 'Selecciones generadas con Gemini API.'
            : (data.equiposMeta && data.equiposMeta.warning) ||
              'Torneo Bots IA creado con respaldo local de 16 selecciones.';
        notificar(origen);
        return { ok: true, torneo: data.torneo };
      } catch (err) {
        setError(err.message || 'Error al crear Torneo Bots IA');
        return { ok: false, error: err.message };
      } finally {
        setCargando(false);
      }
    },
    [headersTorneoIA, unirseASalaTorneoIA, consultarSavesServidor, notificar]
  );

  const importarTorneoJson = useCallback(
    async (snapshot) => {
      setError('');
      setCargando(true);
      try {
        const resp = await fetch(`${BACKEND_URL}/api/torneo-ia/importar`, {
          method: 'POST',
          headers: headersTorneoIA(true),
          body: JSON.stringify({ snapshot }),
        });
        const data = await resp.json();
        if (!resp.ok || !data.ok) {
          const detalle = Array.isArray(data && data.details)
            ? ` (${data.details.slice(0, 2).join(' ')})`
            : '';
          throw new Error(`${(data && data.error) || 'Archivo JSON de Torneo Bots IA inválido'}${detalle}`);
        }
        setTorneo(data.torneo);
        setVista('dashboard');
        setGameState(null);
        setRoundResult(null);
        setUltimoPartidoFinalizado(null);
        unirseASalaTorneoIA(data.torneo.id);
        consultarSavesServidor();
        notificar(
          `Torneo Bots IA "${data.torneo.name}" reanudado en Fase ${data.torneo.currentPhase}, Ronda ${data.torneo.currentRound}.`
        );
        return { ok: true, torneo: data.torneo };
      } catch (err) {
        setError(err.message || 'Error al importar JSON del Torneo Bots IA');
        return { ok: false, error: err.message };
      } finally {
        setCargando(false);
      }
    },
    [headersTorneoIA, unirseASalaTorneoIA, consultarSavesServidor, notificar]
  );

  const descargarTorneoJson = useCallback(async () => {
    if (!torneo) return;
    setError('');
    try {
      const resp = await fetch(
        `${BACKEND_URL}/api/torneo-ia/${encodeURIComponent(torneo.id)}/exportar`,
        {
          headers: headersTorneoIA(false),
        }
      );
      if (!resp.ok) {
        const errData = await resp.json().catch(() => ({}));
        throw new Error((errData && errData.error) || 'No se pudo exportar el JSON del Torneo Bots IA');
      }
      const blob = await resp.blob();
      const dispo = resp.headers.get('content-disposition') || '';
      const matchName = dispo.match(/filename="([^"]+)"/i);
      const fileName = matchName ? matchName[1] : `torneo_ia_${torneo.id}.json`;

      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      notificar(`Snapshot descargado: ${fileName}`);
    } catch (err) {
      setError(err.message || 'Error al descargar JSON');
    }
  }, [torneo, headersTorneoIA, notificar]);

  const simular = useCallback(
    async ({ scope, matchId, groupId }) => {
      if (!torneo) return { ok: false };
      setError('');
      setCargando(true);
      try {
        const resp = await fetch(
          `${BACKEND_URL}/api/torneo-ia/${encodeURIComponent(torneo.id)}/simular`,
          {
            method: 'POST',
            headers: headersTorneoIA(true),
            body: JSON.stringify({ scope, matchId, groupId }),
          }
        );
        const data = await resp.json();
        if (!resp.ok || !data.ok) {
          throw new Error((data && data.error) || 'No se pudo completar la simulación N1');
        }
        setTorneo(data.torneo);
        consultarSavesServidor();
        notificar(
          `Simulación N1 completada (${data.simulatedCount} partido${data.simulatedCount === 1 ? '' : 's'}).`
        );
        return data;
      } catch (err) {
        setError(err.message || 'Error durante la simulación');
        return { ok: false, error: err.message };
      } finally {
        setCargando(false);
        setProgresoSimulacion(null);
      }
    },
    [torneo, headersTorneoIA, consultarSavesServidor, notificar]
  );

  const iniciarPartidoVivo = useCallback(
    ({ matchId, executionMode, nivelBots, velocidadBots, usarSenalRapida }) => {
      if (!torneo || !socketRef.current) return;
      setError('');
      setRoundResult(null);
      setUltimoPartidoFinalizado(null);
      socketRef.current.emit(
        'torneo_ia_iniciar_partido',
        {
          torneoId: torneo.id,
          matchId,
          executionMode,
          ...(nivelBots !== undefined && nivelBots !== null
            ? { nivelBots: Number(nivelBots) || 5 }
            : {}),
          ...(velocidadBots ? { velocidadBots } : {}),
          ...(typeof usarSenalRapida === 'boolean' ? { usarSenalRapida } : {}),
        },
        (res) => {
          if (!res || !res.ok) {
            setError((res && res.error) || 'No se pudo iniciar el partido en vivo');
            return;
          }
          if (res.state) setGameState(res.state);
          setVista('mesa');
        }
      );
    },
    [torneo]
  );

  const jugarFichaVivo = useCallback((tile, extreme) => {
    if (!socketRef.current) return;
    socketRef.current.emit('torneo_ia_jugar', { tile, extreme });
  }, []);

  const pasarTurnoVivo = useCallback(() => {
    if (!socketRef.current) return;
    socketRef.current.emit('torneo_ia_pasar');
  }, []);

  const siguienteManoVivo = useCallback(() => {
    if (!socketRef.current) return;
    setRoundResult(null);
    socketRef.current.emit('torneo_ia_nueva_ronda');
  }, []);

  const salirMesaVivo = useCallback(() => {
    if (socketRef.current && torneo) {
      socketRef.current.emit('torneo_ia_salir_mesa', { torneoId: torneo.id }, (res) => {
        if (res && res.torneo) setTorneo(res.torneo);
      });
    }
    setGameState(null);
    setRoundResult(null);
    setUltimoPartidoFinalizado(null);
    setVista('dashboard');
  }, [torneo]);

  const cerrarTorneoActual = useCallback(() => {
    if (socketRef.current && torneo) {
      socketRef.current.emit('torneo_ia_salir_mesa', { torneoId: torneo.id });
    }
    try {
      sessionStorage.removeItem(SESSION_TORNEO_IA_KEY);
    } catch {
      // noop
    }
    setTorneo(null);
    setGameState(null);
    setRoundResult(null);
    setUltimoPartidoFinalizado(null);
    setVista('dashboard');
    setError('');
  }, [torneo]);

  const valor = {
    torneo,
    vista,
    setVista,
    gameState,
    roundResult,
    setRoundResult,
    ultimoPartidoFinalizado,
    progresoSimulacion,
    cargando,
    mensaje,
    error,
    setError,
    savesInfo,
    conectado,
    crearNuevoTorneo,
    importarTorneoJson,
    descargarTorneoJson,
    simular,
    consultarSavesServidor,
    limpiarSavesServidor,
    iniciarPartidoVivo,
    jugarFichaVivo,
    pasarTurnoVivo,
    siguienteManoVivo,
    salirMesaVivo,
    cerrarTorneoActual,
  };

  return <TorneoIAContext.Provider value={valor}>{children}</TorneoIAContext.Provider>;
};

export const useTorneoIA = () => {
  const ctx = useContext(TorneoIAContext);
  if (!ctx) {
    throw new Error('useTorneoIA debe usarse dentro de un TorneoIAProvider');
  }
  return ctx;
};
