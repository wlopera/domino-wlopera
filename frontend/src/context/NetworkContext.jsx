import React, { createContext, useContext, useEffect, useState, useCallback, useRef } from 'react';
import { io } from 'socket.io-client';

import { BACKEND_URL } from '../utils/backendUrl';

const SOCKET_URL = BACKEND_URL;

// Sesión persistida en localStorage (no sessionStorage) para que, si se cierra
// el navegador, se pueda retomar la partida anterior (el backend conserva la
// sala mientras siga corriendo) o al menos cerrarla para crear una nueva.
const SESSION_KEY = 'domino_red_sesion';

const NetworkContext = createContext();

export const useRed = () => useContext(NetworkContext);

export const NetworkProvider = ({ children }) => {
  const [miSesion, setMiSesion] = useState(() => {
    try {
      const raw = localStorage.getItem(SESSION_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (e) {
      return null;
    }
  });
  const [socket, setSocket] = useState(null);
  const [conectando, setConectando] = useState(false);
  const [ruta, setRuta] = useState(null); // menu | panel | mapa | mesa | juego
  const [partidas, setPartidas] = useState({ en_espera: [], iniciadas: [], terminadas: [] });
  const [sala, setSala] = useState(null);      // resumen de la sala activa
  const [mapaSala, setMapaSala] = useState(null); // sala elegida en el mapa de desalojo
  const [salaState, setSalaState] = useState(null); // gameState en vivo de la red
  const [finPartida, setFinPartida] = useState(null); // payload sala_gameOver
  const [laboratorioSync, setLaboratorioSync] = useState(null); // sincronización del laboratorio
  const [mensaje, setMensaje] = useState('');
  const [menuModo, setMenuModo] = useState(null);
  const [invitacion, setInvitacion] = useState(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const salaId = params.get('salaId') || params.get('sala_id');
      const ticket = params.get('ticket');
      if (salaId && ticket) {
        return { salaId, ticket };
      }
    } catch (e) { /* noop */ }
    return null;
  });

  const sesionRef = useRef(miSesion);
  sesionRef.current = miSesion;
  const rutaRef = useRef(ruta);
  rutaRef.current = ruta;
  // Ref del socket SIEMPRE actualizado: los manejadores async (clic del menú)
  // sondean esta ref, no una closure congelada en el render inicial.
  const socketRef = useRef(socket);
  socketRef.current = socket;

  const guardarSesion = useCallback((s) => {
    localStorage.setItem(SESSION_KEY, JSON.stringify(s));
    setMiSesion(s);
  }, []);

  // Emite un evento pidiendo confirmación del servidor. Si el socket está en
  // transición de conexión (ej: recarga de token o ruta), espera brevemente.
  const emitAck = useCallback((s, ev, payload, timeout = 7000) =>
    new Promise(async (resolve, reject) => {
      // 1. Determinar el socket activo: preferir la referencia actual si ya está conectada
      let destino = (socketRef.current && socketRef.current.connected) ? socketRef.current : s;

      // 2. Si no está conectado aún, dar una ventana de gracia de hasta 2.5s antes de fallar
      if (!destino || !destino.connected) {
        for (let i = 0; i < 25; i++) {
          const act = socketRef.current;
          if (act && act.connected) {
            destino = act;
            break;
          }
          await new Promise((r) => setTimeout(r, 100));
        }
      }

      if (!destino || !destino.connected) {
        return reject(new Error('Sin conexión al servidor'));
      }

      let done = false;

      const limpiar = () => {
        done = true;
        clearTimeout(t);
        destino.off('disconnect', onDisconnect);
        destino.off('connect_error', onConnErr);
      };

      const onDisconnect = (reason) => {
        if (done) return;
        limpiar();
        reject(new Error(`Conexión perdida durante ${ev} (${reason || 'desconectado'})`));
      };

      const onConnErr = (err) => {
        if (done) return;
        limpiar();
        reject(new Error(`Error de transporte durante ${ev}: ${err?.message || err}`));
      };

      const t = setTimeout(() => {
        if (done) return;
        limpiar();
        reject(new Error(`Sin respuesta del servidor (${ev})`));
      }, timeout);

      destino.once('disconnect', onDisconnect);
      destino.once('connect_error', onConnErr);

      destino.emit(ev, payload, (res) => {
        if (done) return;
        limpiar();
        resolve(res);
      });
    }), []);

  const salirSesion = useCallback(() => {
    localStorage.removeItem(SESSION_KEY);
    setMiSesion(null);
    setSala(null);
    setMapaSala(null);
    setSalaState(null);
    setFinPartida(null);
    setRuta('menu');
  }, []);

  // Conexión del socket autenticado (se reconecta si cambia el token).
  useEffect(() => {
    const token = miSesion && miSesion.token;
    if (!token) return undefined;
    let sesionObsoleta = false;
    setConectando(true);


    const s = io(SOCKET_URL, {
      transports: ['websocket', 'polling'],
      secure: SOCKET_URL.startsWith('https'),
      auth: { token }
    });

    // Solución: Solo inyecta esto debajo del 'io()' que ya tienes funcionando:
    window.socketDebug = s; // Reemplaza 'socket' por el nombre de la variable si es diferente

    // 🌌 Monitor de Fuerza: Escucha TODO lo que entra y sale del navegador
    window.socketDebug.onAny((evento, ...args) => {
      // console.log(`%c[📡 FLECHA ENTRANTE] Servidor -> Cliente | Evento: ${evento}`, "color: #00ffff; font-weight: bold;", args);
    });

    window.socketDebug.onAnyOutgoing((evento, ...args) => {
      // console.log(`%c[🚀 FLECHA SALIENTE] Cliente -> Servidor | Evento: ${evento}`, "color: #ffaa00; font-weight: bold;", args);
    });

    setSocket(s);

    s.on('connect', () => setConectando(false));
    s.on('connect_error', (err) => {
      setConectando(false);
      // El secreto JWT es efímero (se regenera en cada arranque del backend);
      // si el token persistido dejó de ser válido, hay que volver a pedir nombre.
      const msg = err && err.message ? err.message : '';
      if (/inválido|invalid|expirado|expired/i.test(msg)) {
        if (!sesionObsoleta) {
          sesionObsoleta = true;
          salirSesion();
        }
      }
    });

    s.on('sala_partidas', (data) => setPartidas(data));
    s.on('sala_estado', (est) => {
      setSala(est);
      const r = rutaRef.current;
      // Transiciones automáticas de sala -> vista.
      if (est.estado === 'INICIADA' && r !== 'juego') {
        setRuta('juego');
        s.emit('sala_obtener_estado', {}, (r2) => {
          if (r2 && r2.ok && r2.state) setSalaState(r2.state);
        });
      }
      if (est.estado === 'FINALIZADA' && (r === 'mesa' || r === 'juego')) {
        setFinPartida((prev) => prev || { terminada_por: est.motivo_fin || 'finalizada' });
      }
    });
    s.on('sala_gameState', (st) => {
      setSalaState(st);
      if (st && !st.gameOver) {
        setFinPartida(null);
      }
    });
    s.on('sala_gameOver', (res) => setFinPartida(res));
    s.on('sala_laboratorio_sync', (info) => setLaboratorioSync(info));
    s.on('sala_eliminada', () => {
      setSala(null);
      setMapaSala(null);
      setSalaState(null);
      setFinPartida(null);
      guardarSesion({ ...sesionRef.current, sala_id: null });
      setRuta('panel');
      notificar('La partida fue cerrada o eliminada.');
    });

    const sincronizarSalaActiva = () => {
      const ses = sesionRef.current;
      if (!ses || !ses.sala_id) {
        if (!rutaRef.current) setRuta('menu');
        return;
      }
      s.emit('obtener_sala', { sala_id: ses.sala_id }, (res) => {
        if (res && res.ok && res.sala) {
          const jugadoresSala = res.sala.jugadores || [];
          const sigoEnMesa = jugadoresSala.some((j) => j.tipo === 'HUMANO' && j.id === ses.id);
          if (!sigoEnMesa && res.sala.estado === 'INICIADA') {
            // Expiró la ventana de gracia y un bot ocupó la silla: evitar pantalla congelada
            setSala(null);
            setSalaState(null);
            setFinPartida(null);
            guardarSesion({ ...sesionRef.current, sala_id: null });
            setRuta('panel');
            notificar('Tu silla fue tomada por un bot por inactividad.');
            return;
          }
          setSala(res.sala);
          if (res.sala.estado === 'INICIADA') {
            setRuta('juego');
            s.emit('sala_obtener_estado', {}, (r2) => {
              if (r2 && r2.ok && r2.state) {
                setSalaState(r2.state);
                if (!r2.state.gameOver) setFinPartida(null);
              }
            });
          } else if (res.sala.estado === 'EN_ESPERA') {
            setRuta('mesa');
          } else {
            setRuta('panel');
          }
        } else {
          setSala(null);
          setSalaState(null);
          setFinPartida(null);
          guardarSesion({ ...sesionRef.current, sala_id: null });
          setRuta('menu');
        }
      });
    };

    s.on('connect', () => {
      // Restaurar y resincronizar la vista tras recarga o reconexión
      sincronizarSalaActiva();
    });

    // En celulares, al volver de pantalla bloqueada o segundo plano el socket
    // puede haber quedado pausado o desincronizado: reconectar/resincronizar.
    const alVolverPrimerPlano = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      if (!s.connected) {
        s.connect();
        return;
      }
      if (rutaRef.current === 'juego' || rutaRef.current === 'mesa') {
        sincronizarSalaActiva();
      }
    };

    document.addEventListener('visibilitychange', alVolverPrimerPlano);
    window.addEventListener('pageshow', alVolverPrimerPlano);
    window.addEventListener('online', alVolverPrimerPlano);

    return () => {
      document.removeEventListener('visibilitychange', alVolverPrimerPlano);
      window.removeEventListener('pageshow', alVolverPrimerPlano);
      window.removeEventListener('online', alVolverPrimerPlano);
      s.close();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [miSesion && miSesion.token, salirSesion]);

  const obtenerToken = useCallback(async (nombre) => {
    const resp = await fetch(`${SOCKET_URL}/api/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nombre_usuario: nombre }),
    });
    const json = await resp.json();
    if (!json || !json.ok) throw new Error((json && json.error) || 'No se pudo obtener la sesión');
    guardarSesion({ token: json.token, id: json.id_usuario, nombre: json.nombre_usuario });
    setRuta('menu');
  }, [guardarSesion]);

  const crearPartida = useCallback((
    nombreSala,
    claveAdmin,
    mostrarGuiaJugada = true,
    nivelBots = 5,
    velocidadBots = 'normal',
    usarSenalRapida = false
  ) => emitAck(socket, 'crear_partida', {
    nombre_sala: nombreSala,
    clave_admin: claveAdmin,
    mostrarGuiaJugada: Boolean(mostrarGuiaJugada),
    nivelBots: Number(nivelBots) || 5,
    velocidadBots: velocidadBots || 'normal',
    usarSenalRapida: Boolean(usarSenalRapida === true && (Number(nivelBots) || 5) >= 4),
  })
    .then((res) => {
      if (!res || !res.ok) throw new Error((res && res.error) || 'No se pudo crear la partida');
      guardarSesion({ ...sesionRef.current, sala_id: res.sala.id_sala });
      setSala(res.sala);
      setRuta('mesa');
      return res;
    }), [socket, emitAck, guardarSesion]);

  const listarPartidas = useCallback(() => emitAck(socket, 'obtener_partidas_locales', {})
    .then((res) => {
      if (res && res.ok) {
        setPartidas({
          en_espera: res.en_espera || [],
          iniciadas: res.iniciadas || [],
          terminadas: res.terminadas || [],
        });
      }
      return res || null;
    }), [socket, emitAck]);

  const irAlMapa = useCallback((resumen) => {
    setMapaSala(resumen);
    setRuta('mapa');
  }, []);

  const desalojarYOcupar = useCallback((silla, nuevoNombre) => {
    const target = sala || mapaSala;
    if (!target) return Promise.reject(new Error('Sin sala seleccionada'));
    return emitAck(socket, 'desalojar_y_ocupar_silla', { sala_id: target.id_sala, silla, nombre: nuevoNombre })
      .then((res) => {
        if (!res || !res.ok) throw new Error((res && res.error) || 'No se pudo ocupar la silla');
        const updatedNombre = (res && res.nombre_usuario) || nuevoNombre || (sesionRef.current && sesionRef.current.nombre);
        guardarSesion({ ...sesionRef.current, sala_id: target.id_sala, nombre: updatedNombre });
        setSala(res.sala);
        setRuta('mesa');
        return res;
      });
  }, [socket, sala, mapaSala, emitAck, guardarSesion]);

  const iniciarJuego = useCallback(() => {
    if (!sala) return Promise.reject(new Error('Sin sala'));
    return emitAck(socket, 'iniciar_juego', { sala_id: sala.id_sala })
      .then((res) => {
        if (!res || !res.ok) throw new Error((res && res.error) || 'No se pudo iniciar');
        setSala(res.sala);
        if (res.state) {
          setSalaState(res.state);
        }
        setRuta('juego');
        return res;
      });
  }, [socket, sala, emitAck]);

  // Reabre una partida FINALIZADA (torneo terminado) conservando el marcador:
  // vuelve a la mesa (EN_ESPERA) para iniciar de nuevo la siguiente ronda.
  const continuarPartida = useCallback((idSala) =>
    emitAck(socket, 'sala_continuar', { sala_id: idSala })
      .then((res) => {
        if (!res || !res.ok) throw new Error((res && res.error) || 'No se pudo continuar la partida');
        guardarSesion({ ...sesionRef.current, sala_id: res.sala.id_sala });
        setSala(res.sala);
        setRuta('mesa');
        return res;
      }), [socket, emitAck, guardarSesion]);

  const notificar = useCallback((msg) => {
    setMensaje(msg);
    setTimeout(() => setMensaje(''), 4000);
  }, []);

  const jugar = useCallback((tile, extreme) => {
    if (socket) {
      socket.emit('sala_jugar', { tile, extreme }, (res) => {
        if (res && !res.ok) notificar(res.error || 'No se pudo jugar esa ficha');
      });
    }
  }, [socket, notificar]);

  const pasar = useCallback(() => {
    if (socket) {
      socket.emit('sala_pasar', {}, (res) => {
        if (res && !res.ok) notificar(res.error || 'No se pudo pasar');
      });
    }
  }, [socket, notificar]);

  const nuevaRonda = useCallback(() => {
    if (socket) {
      socket.emit('sala_nueva_ronda', {}, (res) => {
        if (res && res.ok) {
          setFinPartida(null);
        }
      });
    }
  }, [socket]);

  const abandonarPartida = useCallback(() => {
    const esCreadorActual = !!(
      (sala && miSesion && sala.creador_id === miSesion.id) ||
      (sala && sala.sillas && sala.sillas[0] && miSesion && sala.sillas[0].id === miSesion.id)
    );

    const limpiarEstado = () => {
      setSala(null);
      setMapaSala(null);
      setSalaState(null);
      setFinPartida(null);

      // Conservamos la identidad y token del usuario conectado; solo liberamos sala_id.
      // Esto evita destruir el WebSocket y garantiza que entrar al lobby o a otra partida sea instantáneo.
      const sesionActual = sesionRef.current || miSesion || {};
      const sesionLimpia = {
        token: sesionActual.token || null,
        id: sesionActual.id || "",
        nombre: sesionActual.nombre || "",
        sala_id: null
      };

      sesionRef.current = sesionLimpia;
      guardarSesion(sesionLimpia);

      if (esCreadorActual) {
        setMenuModo('crear');
        setRuta('menu');
      } else {
        setRuta('panel');
      }
    };

    if (socket) {
      socket.emit('sala_abandonar', {}, (res) => {
        limpiarEstado();
      });
    } else {
      limpiarEstado();
    }
  }, [socket, sala, miSesion, guardarSesion]);

  const cerrarPartida = useCallback(() => {
    const limpiarEstado = () => {
      setSala(null);
      setMapaSala(null);
      setSalaState(null);
      setFinPartida(null);

      const sesionActual = sesionRef.current || miSesion || {};
      const sesionLimpia = {
        token: sesionActual.token || null,
        id: sesionActual.id || "",
        nombre: sesionActual.nombre || "",
        sala_id: null
      };

      sesionRef.current = sesionLimpia;
      guardarSesion(sesionLimpia);

      setMenuModo('crear');
      setRuta('menu');
    };

    if (socket) {
      socket.emit('sala_cerrar_partida', {}, (res) => {
        limpiarEstado();
      });
    } else {
      limpiarEstado();
    }
  }, [socket, miSesion, guardarSesion]);

  const limpiarYVolverAlInicio = useCallback((onVolverSelector) => {
    try {
      if (socket && socket.connected) {
        socket.emit('sala_abandonar', {});
        socket.disconnect();
      }
    } catch (e) { /* noop */ }
    localStorage.removeItem(SESSION_KEY);
    setMiSesion(null);
    setSala(null);
    setMapaSala(null);
    setSalaState(null);
    setFinPartida(null);
    setMenuModo(null);
    setRuta('menu');
    if (typeof onVolverSelector === 'function') {
      onVolverSelector();
    }
  }, [socket]);

  const irAlPanel = useCallback(() => {
    setSala(null);
    setMapaSala(null);
    setSalaState(null);
    setFinPartida(null);
    guardarSesion({ ...sesionRef.current, sala_id: null });
    setRuta('panel');
  }, [guardarSesion]);

  const volverPanel = useCallback(() => setRuta('panel'), []);

  const abrirLaboratorio = useCallback((cb) => {
    if (socketRef.current) {
      socketRef.current.emit('sala_abrir_laboratorio', {}, (res) => {
        if (typeof cb === 'function') cb(res);
      });
    }
  }, []);

  const cerrarLaboratorio = useCallback((cb) => {
    if (socketRef.current) {
      socketRef.current.emit('sala_cerrar_laboratorio', {}, (res) => {
        if (typeof cb === 'function') cb(res);
      });
    }
  }, []);

  const accionLaboratorio = useCallback((accion) => {
    if (socketRef.current) {
      socketRef.current.emit('sala_accion_laboratorio', accion);
    }
  }, []);

  const solicitarTicketInvitacion = useCallback((salaId) => {
    return emitAck(socket, 'request_invite_ticket', { sala_id: salaId });
  }, [socket, emitAck]);

  const validarTicketInvitacion = useCallback(async (nombre, salaId, ticket) => {
    const nom = (nombre || (miSesion && miSesion.nombre) || '').trim();
    if (!nom) throw new Error('Escribe tu nombre para unirte');

    // Purgar inmediatamente estados de salas previas para evitar sillas fantasma
    setSala(null);
    setMapaSala(null);
    setSalaState(null);
    setFinPartida(null);

    let token = miSesion && miSesion.token;
    const necesitaNuevoToken = !token || (miSesion && miSesion.nombre !== nom);

    if (necesitaNuevoToken) {
      const resp = await fetch(`${SOCKET_URL}/api/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nombre_usuario: nom }),
      });
      const json = await resp.json();
      if (!json || !json.ok) throw new Error((json && json.error) || 'No se pudo obtener la sesión');
      token = json.token;
      guardarSesion({ token: json.token, id: json.id_usuario, nombre: json.nombre_usuario });

      // Esperar a que el socket autenticado con el nuevo token esté levantado
      for (let i = 0; i < 60; i++) {
        const s = socketRef.current;
        if (s && s.connected && s.auth && s.auth.token === token) break;
        await new Promise((r) => setTimeout(r, 100));
      }
    }

    // Esperar a que haya un socket conectado estable
    for (let i = 0; i < 60; i++) {
      const s = socketRef.current;
      if (s && s.connected) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    const currentSocket = socketRef.current;
    if (!currentSocket || !currentSocket.connected) {
      throw new Error('No se pudo conectar al servidor de juego');
    }

    const res = await emitAck(currentSocket, 'sala_validar_ticket', { sala_id: salaId, ticket });
    if (!res || !res.ok) {
      throw new Error((res && res.error) || 'Invitación inválida o expirada.');
    }

    try {
      window.history.replaceState({}, document.title, window.location.pathname);
    } catch (e) { /* noop */ }

    setInvitacion(null);
    setMapaSala(res.sala);
    setSala(res.sala);
    guardarSesion({ ...sesionRef.current, sala_id: res.sala.id_sala });

    // Si la partida ya está iniciada, ir directo a la mesa de juego para retomar mano
    if (res.sala && res.sala.estado === 'INICIADA') {
      setRuta('juego');
    } else {
      setRuta('mesa');
    }
    return res;
  }, [miSesion, guardarSesion, emitAck]);

  return (
    <NetworkContext.Provider value={{
      miSesion,
      socket,
      socketRef,
      conectando,
      ruta,
      partidas,
      sala,
      mapaSala,
      salaState,
      finPartida,
      mensaje,
      obtenerToken,
      salirSesion,
      crearPartida,
      listarPartidas,
      irAlMapa,
      desalojarYOcupar,
      iniciarJuego,
      continuarPartida,
      jugar,
      pasar,
      nuevaRonda,
      abandonarPartida,
      cerrarPartida,
      irAlPanel,
      volverPanel,
      notificar,
      menuModo,
      setMenuModo,
      limpiarYVolverAlInicio,
      invitacion,
      setInvitacion,
      solicitarTicketInvitacion,
      validarTicketInvitacion,
      laboratorioSync,
      abrirLaboratorio,
      cerrarLaboratorio,
      accionLaboratorio,
    }}>
      {children}
    </NetworkContext.Provider>
  );
};