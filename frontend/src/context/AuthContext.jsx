import React, { createContext, useContext, useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { io } from 'socket.io-client';
import { BACKEND_URL } from '../utils/backendUrl';

const STORAGE_ADMIN_TOKEN = 'domino_v2_auth_token';
const STORAGE_GUEST_TOKEN = 'domino_v2_guest_token';

const AuthContext = createContext(null);

function leerInviteDeUrl() {
  try {
    const params = new URLSearchParams(window.location.search);
    const tok = params.get('invite');
    return tok ? tok.trim() : '';
  } catch {
    return '';
  }
}

export const AuthProvider = ({ children }) => {
  const [inviteToken, setInviteToken] = useState(() => leerInviteDeUrl());
  const [token, setToken] = useState(() => {
    try {
      const adminTok = localStorage.getItem(STORAGE_ADMIN_TOKEN);
      if (adminTok) return adminTok;
      return sessionStorage.getItem(STORAGE_GUEST_TOKEN) || '';
    } catch {
      return '';
    }
  });
  const [user, setUser] = useState(null);
  const [cargandoAuth, setCargandoAuth] = useState(true);
  const [publicAccessEnabled, setPublicAccessEnabled] = useState(true);
  const [alertaSeguridad, setAlertaSeguridad] = useState(null);
  const adminSocketRef = useRef(null);

  const limpiarTokens = useCallback(() => {
    try {
      localStorage.removeItem(STORAGE_ADMIN_TOKEN);
      sessionStorage.removeItem(STORAGE_GUEST_TOKEN);
    } catch {
      // noop
    }
    setToken('');
    setUser(null);
  }, []);

  // Consulta ligera de estado público (sin Socket.IO) para mostrar aviso de Bloqueo Público (503)
  useEffect(() => {
    let cancelado = false;
    fetch(`${BACKEND_URL}/api/auth/public-status`)
      .then((resp) => resp.json())
      .then((data) => {
        if (!cancelado && data && typeof data.publicAccessEnabled === 'boolean') {
          setPublicAccessEnabled(data.publicAccessEnabled);
        }
      })
      .catch(() => {
        // noop
      });
    return () => {
      cancelado = true;
    };
  }, []);

  // Canal ligero Socket.IO exclusivo para SUPER_ADMIN: recibe admin_security_alert y public_access_status
  useEffect(() => {
    if (!user || user.role !== 'SUPER_ADMIN' || !token) {
      if (adminSocketRef.current) {
        adminSocketRef.current.disconnect();
        adminSocketRef.current = null;
      }
      return undefined;
    }

    const socket = io(BACKEND_URL, {
      auth: { modo: 'SUPER_ADMIN_MONITOR', authToken: token },
      transports: ['websocket', 'polling'],
      reconnection: true,
    });
    adminSocketRef.current = socket;

    socket.on('admin_security_alert', (alerta) => {
      if (alerta) {
        setAlertaSeguridad(alerta);
        if (typeof alerta.publicAccessEnabled === 'boolean') {
          setPublicAccessEnabled(alerta.publicAccessEnabled);
        }
      }
    });

    socket.on('public_access_status', (payload) => {
      if (payload && typeof payload.publicAccessEnabled === 'boolean') {
        setPublicAccessEnabled(payload.publicAccessEnabled);
      }
    });

    return () => {
      socket.disconnect();
      adminSocketRef.current = null;
    };
  }, [user, token]);

  const verificarSesion = useCallback(async (tokenAValidar) => {
    if (!tokenAValidar) {
      setUser(null);
      setCargandoAuth(false);
      return;
    }

    setCargandoAuth(true);
    try {
      const resp = await fetch(`${BACKEND_URL}/api/auth/me`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${tokenAValidar}` },
      });
      const data = await resp.json();
      if (!resp.ok || !data.ok || !data.user) {
        limpiarTokens();
        return;
      }
      setUser(data.user);
    } catch {
      limpiarTokens();
    } finally {
      setCargandoAuth(false);
    }
  }, [limpiarTokens]);

  useEffect(() => {
    verificarSesion(token);
  }, [token, verificarSesion]);

  const loginAdmin = useCallback(async (username, password) => {
    const resp = await fetch(`${BACKEND_URL}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });
    const data = await resp.json();
    if (!resp.ok || !data.ok) {
      throw new Error((data && data.error) || 'Credenciales inválidas');
    }

    try {
      localStorage.setItem(STORAGE_ADMIN_TOKEN, data.token);
      sessionStorage.removeItem(STORAGE_GUEST_TOKEN);
    } catch {
      // noop
    }
    setToken(data.token);
    setUser(data.user);
    return data.user;
  }, []);

  const ingresarGuest = useCallback(async (tokInvitacion, nickname) => {
    const resp = await fetch(`${BACKEND_URL}/api/invite/ingresar`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: tokInvitacion, nickname }),
    });
    const data = await resp.json();
    if (!resp.ok || !data.ok) {
      if (resp.status === 503 || (data && data.code === 'PUBLIC_ACCESS_LOCKED')) {
        setPublicAccessEnabled(false);
      }
      const err = new Error((data && data.error) || 'No se pudo validar la invitación');
      err.code = data && data.code;
      err.invite = data && data.invite;
      throw err;
    }

    try {
      sessionStorage.setItem(STORAGE_GUEST_TOKEN, data.token);
    } catch {
      // noop
    }
    setToken(data.token);
    setUser(data.guest);
    return { token: data.token, guest: data.guest };
  }, []);

  const iniciarPartidaGuest = useCallback(async (tokenGuestActual, nickname) => {
    const tokActivo = tokenGuestActual || token;
    const resp = await fetch(`${BACKEND_URL}/api/invite/iniciar-partida`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${tokActivo}`,
      },
      body: JSON.stringify({ nickname }),
    });
    const data = await resp.json();
    if (!resp.ok || !data.ok) {
      if (resp.status === 503 || (data && data.code === 'PUBLIC_ACCESS_LOCKED')) {
        setPublicAccessEnabled(false);
      }
      const err = new Error((data && data.error) || 'No se pudo iniciar la partida');
      err.code = data && data.code;
      err.invite = data && data.invite;
      throw err;
    }
    return data;
  }, [token]);

  const activarKillSwitch = useCallback(async (level, reason = '') => {
    const resp = await fetch(`${BACKEND_URL}/api/admin/kill-switch`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ level, reason }),
    });
    const data = await resp.json();
    if (!resp.ok || !data.ok) {
      throw new Error((data && data.error) || 'No se pudo ejecutar el Kill Switch');
    }
    if (typeof data.publicAccessEnabled === 'boolean') {
      setPublicAccessEnabled(data.publicAccessEnabled);
    }
    return data;
  }, [token]);

  const descartarAlertaSeguridad = useCallback(() => {
    setAlertaSeguridad(null);
  }, []);

  const marcarAccesoPublicoBloqueado = useCallback(() => {
    setPublicAccessEnabled(false);
  }, []);

  const cerrarSesion = useCallback(async () => {
    try {
      await fetch(`${BACKEND_URL}/api/auth/logout`, { method: 'POST' });
    } catch {
      // noop
    }
    setAlertaSeguridad(null);
    limpiarTokens();
  }, [limpiarTokens]);

  const limpiarInviteUrl = useCallback(() => {
    setInviteToken('');
    try {
      const url = new URL(window.location.href);
      url.searchParams.delete('invite');
      window.history.replaceState({}, '', url.pathname + url.search);
    } catch {
      // noop
    }
  }, []);

  const value = useMemo(() => ({
    user,
    token,
    role: user ? user.role : null,
    inviteToken,
    cargandoAuth,
    publicAccessEnabled,
    alertaSeguridad,
    loginAdmin,
    ingresarGuest,
    iniciarPartidaGuest,
    activarKillSwitch,
    descartarAlertaSeguridad,
    marcarAccesoPublicoBloqueado,
    cerrarSesion,
    limpiarInviteUrl,
  }), [
    user,
    token,
    inviteToken,
    cargandoAuth,
    publicAccessEnabled,
    alertaSeguridad,
    loginAdmin,
    ingresarGuest,
    iniciarPartidaGuest,
    activarKillSwitch,
    descartarAlertaSeguridad,
    marcarAccesoPublicoBloqueado,
    cerrarSesion,
    limpiarInviteUrl,
  ]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export const useAuth = () => {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth debe utilizarse dentro de AuthProvider');
  }
  return ctx;
};
