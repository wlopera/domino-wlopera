import React, { useState, useEffect, useCallback } from 'react';
import { BACKEND_URL } from '../../utils/backendUrl';
import { useAuth } from '../../context/AuthContext';
import {
  CANALES_BOTS,
  CATALOGO_VELOCIDADES_BOT,
  VELOCIDAD_BOTS_DEFECTO,
  USAR_SENAL_RAPIDA_DEFECTO,
  esNivelElegibleSenalRapida,
  obtenerCatalogoParaCanal,
  obtenerMetaNivelBot,
  normalizarNivelUniforme,
} from '../../utils/catalogoNivelesBot';

const MAX_APODO = 20;
const DESCRIPCION_NIVEL_GUEST = {
  1: 'Heurístico rápido.',
  2: 'Monte Carlo y Solver exacto.',
  3: 'Monte Carlo + Gemini selectivo.',
  4: 'Orquestador Multi-Estrategia.',
  5: 'Gran Maestro (+) con evaluación 2-ply.',
  6: 'Leyenda (100% limpio): Sudoku Capa A, aperturas Capa B y PIMC-Solver.',
};

function sanitizarApodoInput(valor) {
  return String(valor || '')
    .replace(/[^a-zA-Z0-9áéíóúÁÉÍÓÚñÑüÜ _-]/g, '')
    .slice(0, MAX_APODO);
}

function formatearTiempoRestante(ms) {
  const totalSeg = Math.max(0, Math.floor(ms / 1000));
  const horas = Math.floor(totalSeg / 3600);
  const mins = Math.floor((totalSeg % 3600) / 60);
  const segs = totalSeg % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(horas)}:${pad(mins)}:${pad(segs)}`;
}

const InvitacionGuestView = ({ onPartidaIniciada }) => {
  const { inviteToken, token, role, ingresarGuest, iniciarPartidaGuest, limpiarInviteUrl } = useAuth();
  const [cargando, setCargando] = useState(true);
  const [estadoCodigo, setEstadoCodigo] = useState('LOADING'); // ACTIVE | EXHAUSTED | EXPIRED | REVOKED | INVALID
  const [invite, setInvite] = useState(null);
  const [hasActiveSession, setHasActiveSession] = useState(false);
  const [activeNickname, setActiveNickname] = useState('');
  const [activeBotLevel, setActiveBotLevel] = useState(5);
  const [nivelBots, setNivelBots] = useState(5);
  const [velocidadBots, setVelocidadBots] = useState(VELOCIDAD_BOTS_DEFECTO);
  const [usarSenalRapida, setUsarSenalRapida] = useState(USAR_SENAL_RAPIDA_DEFECTO);
  const admiteSenalRapidaGuest = esNivelElegibleSenalRapida(nivelBots);
  const usarSenalRapidaGuestEfectivo = admiteSenalRapidaGuest && usarSenalRapida;
  const [remainingMs, setRemainingMs] = useState(0);
  const [error, setError] = useState('');
  const [nickname, setNickname] = useState('');
  const [procesando, setProcesando] = useState(false);
  const catalogoGuest = obtenerCatalogoParaCanal(CANALES_BOTS.GUEST);
  const metaNivelGuest = obtenerMetaNivelBot(nivelBots, 5);
  const metaNivelActivo = obtenerMetaNivelBot(activeBotLevel, 5);

  const cargarInvitacion = useCallback(async () => {
    if (!inviteToken) {
      setEstadoCodigo('INVALID');
      setError('No se encontró un token de invitación en el enlace');
      setCargando(false);
      return;
    }

    setCargando(true);
    setError('');
    try {
      const resp = await fetch(`${BACKEND_URL}/api/invite/validar/${encodeURIComponent(inviteToken)}`);
      const data = await resp.json();
      setEstadoCodigo(data.code || (resp.ok ? 'ACTIVE' : 'INVALID'));
      setInvite(data.invite || null);
      setHasActiveSession(Boolean(data.hasActiveSession));
      setActiveNickname(data.activeNickname || '');
      if (data.activeBotLevel) {
        setActiveBotLevel(
          normalizarNivelUniforme(data.activeBotLevel, 5, { canal: CANALES_BOTS.GUEST })
        );
      }
      if (data.activeNickname) {
        setNickname((prev) => prev || data.activeNickname);
      }
      setRemainingMs(data.invite ? Number(data.invite.remainingMs || 0) : 0);

      // Reconexión automática tras F5 si ya tenemos JWT GUEST y la partida sigue viva (< 5 min)
      if (data.hasActiveSession && role === 'GUEST' && token && typeof onPartidaIniciada === 'function') {
        onPartidaIniciada({
          resumedOnly: true,
          nickname: data.activeNickname || '',
          nivelBots: normalizarNivelUniforme(data.activeBotLevel, 5, { canal: CANALES_BOTS.GUEST }),
          invite: data.invite || null,
        });
        return;
      }

      if (!resp.ok || !data.ok) {
        setError(data.error || 'Invitación no disponible');
      }
    } catch {
      setEstadoCodigo('INVALID');
      setError('No se pudo conectar con el servidor para validar tu invitación');
    } finally {
      setCargando(false);
    }
  }, [inviteToken, role, token, onPartidaIniciada]);

  useEffect(() => {
    cargarInvitacion();
  }, [cargarInvitacion]);

  // Cuenta regresiva cada segundo mientras la invitación esté activa
  useEffect(() => {
    if (estadoCodigo !== 'ACTIVE' || remainingMs <= 0) return undefined;
    const timer = setInterval(() => {
      setRemainingMs((prev) => {
        if (prev <= 1000) {
          setEstadoCodigo('EXPIRED');
          setError('Esta invitación ha expirado');
          return 0;
        }
        return prev - 1000;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [estadoCodigo, remainingMs]);

  const handleReanudarPartida = async () => {
    setError('');
    setProcesando(true);
    try {
      const apodo = sanitizarApodoInput(activeNickname || nickname || 'Invitado').trim() || 'Invitado';
      await ingresarGuest(inviteToken, apodo);
      if (typeof onPartidaIniciada === 'function') {
        onPartidaIniciada({
          resumedOnly: true,
          nickname: apodo,
          nivelBots: activeBotLevel || 5,
          invite,
        });
      }
    } catch (err) {
      setError(err.message || 'No se pudo reanudar la partida');
    } finally {
      setProcesando(false);
    }
  };

  const handleIniciarPartida = async (e) => {
    e.preventDefault();
    setError('');

    const apodoLimpio = sanitizarApodoInput(nickname).replace(/\s+/g, ' ').trim();
    if (!apodoLimpio) {
      setError('Escribe tu apodo para ingresar a la mesa');
      return;
    }

    setProcesando(true);
    try {
      const { token: guestToken } = await ingresarGuest(inviteToken, apodoLimpio);
      const inicio = await iniciarPartidaGuest(guestToken, apodoLimpio);

      setInvite(inicio.invite);

      if (typeof onPartidaIniciada === 'function') {
        onPartidaIniciada({
          attemptId: inicio.attemptId,
          attemptNumber: inicio.attemptNumber,
          nickname: inicio.nickname,
          nivelBots,
          velocidadBots,
          usarSenalRapida: usarSenalRapidaGuestEfectivo,
          invite: inicio.invite,
          resumedOnly: Boolean(inicio.resumed),
        });
      }
    } catch (err) {
      if (err.code) setEstadoCodigo(err.code);
      if (err.invite) setInvite(err.invite);
      setError(err.message || 'No se pudo iniciar la partida');
    } finally {
      setProcesando(false);
    }
  };

  if (cargando) {
    return (
      <div className="v2-screen">
        <div className="v2-card">
          <div className="v2-badge-vip">🀄 INVITACIÓN VIP</div>
          <h1 className="v2-title">Validando invitación...</h1>
          <p className="v2-subtitle">Verificando saldo de partidas y vigencia del enlace.</p>
        </div>
      </div>
    );
  }

  if (hasActiveSession) {
    return (
      <div className="v2-screen">
        <div className="v2-card">
          <div className="v2-badge-done">🔄 PARTIDA EN CURSO</div>
          <h1 className="v2-title">¡Bienvenido de vuelta{activeNickname ? `, ${activeNickname}` : ''}!</h1>
          <p className="v2-subtitle">
            Tu partida contra 3 Bots ({metaNivelActivo.etiqueta}) sigue activa en la mesa. Puedes reanudarla sin gastar otro uso.
          </p>
          {error && <div className="v2-error">⚠️ {error}</div>}
          <button
            type="button"
            className="v2-btn-primary"
            onClick={handleReanudarPartida}
            disabled={procesando}
          >
            {procesando ? 'Reconectando...' : '🔄 Reanudar Partida en Curso'}
          </button>
        </div>
      </div>
    );
  }

  if (estadoCodigo === 'EXHAUSTED') {
    return (
      <div className="v2-screen">
        <div className="v2-card">
          <div className="v2-badge-done">🎉 CUPOS COMPLETADOS</div>
          <h1 className="v2-title">¡Gracias por jugar!</h1>
          <p className="v2-subtitle">
            Ya completaste las {invite ? `${invite.usedCount}/${invite.maxUses}` : '5/5'} partidas incluidas en tu invitación VIP.
          </p>
          <button type="button" className="v2-btn-ghost" onClick={limpiarInviteUrl}>
            Salir
          </button>
        </div>
      </div>
    );
  }

  if (estadoCodigo !== 'ACTIVE') {
    const titulos = {
      EXPIRED: '⏰ Invitación Expirada',
      REVOKED: '🚫 Invitación Revocada',
      INVALID: '🔒 Enlace Inválido',
    };
    return (
      <div className="v2-screen">
        <div className="v2-card">
          <div className="v2-badge-lock">{titulos[estadoCodigo] || '🔒 Acceso no disponible'}</div>
          <h1 className="v2-title">Dominó WLOPERA</h1>
          <p className="v2-subtitle">{error || 'Este enlace de invitación ya no está disponible.'}</p>
          <button type="button" className="v2-btn-ghost" onClick={limpiarInviteUrl}>
            Ir al inicio
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="v2-screen">
      <div className="v2-card">
        <div className="v2-badge-vip">✨ INVITACIÓN VIP — {metaNivelGuest.badge}</div>
        <h1 className="v2-title">🀄 Dominó WLOPERA</h1>
        {invite && invite.label && <p className="v2-invite-label">{invite.label}</p>}

        <div className="v2-stats-grid">
          <div className="v2-stat-pill">
            <span className="v2-stat-label">Partidas disponibles</span>
            <span className="v2-stat-value">
              {invite ? `${invite.remainingUses}/${invite.maxUses}` : '5/5'}
            </span>
          </div>
          <div className="v2-stat-pill">
            <span className="v2-stat-label">Tiempo restante</span>
            <span className="v2-stat-value v2-mono">{formatearTiempoRestante(remainingMs)}</span>
          </div>
        </div>

        <form className="v2-form" onSubmit={handleIniciarPartida}>
          <label className="v2-label" htmlFor="v2-guest-nickname">
            Tu apodo en la mesa (máx. {MAX_APODO} caracteres)
          </label>
          <input
            id="v2-guest-nickname"
            type="text"
            className="v2-input"
            maxLength={MAX_APODO}
            value={nickname}
            onChange={(e) => setNickname(sanitizarApodoInput(e.target.value))}
            placeholder="Ej. Carlos"
            autoComplete="nickname"
            autoFocus
          />

          <div className="v2-level-group">
            <span className="v2-label">Nivel uniforme de los 3 bots</span>
            <div className="v2-level-selector">
              {catalogoGuest.map((item) => (
                <button
                  key={item.nivel}
                  type="button"
                  className={`v2-level-btn ${item.nivel === 5 ? 'n5' : ''} ${item.nivel === 6 ? 'n6' : ''} ${nivelBots === item.nivel ? 'active' : ''}`}
                  onClick={() => setNivelBots(item.nivel)}
                >
                  {item.etiqueta}
                </button>
              ))}
            </div>
            <p className="v2-level-hint">
              {metaNivelGuest.etiqueta}: {DESCRIPCION_NIVEL_GUEST[nivelBots]}
            </p>
          </div>

          <div className="v2-level-group">
            <span className="v2-label">Velocidad de respuesta de los bots</span>
            <div className="v2-level-selector">
              {CATALOGO_VELOCIDADES_BOT.map((vel) => (
                <button
                  key={vel.id}
                  type="button"
                  className={`v2-level-btn ${velocidadBots === vel.id ? 'active' : ''}`}
                  onClick={() => setVelocidadBots(vel.id)}
                  title={vel.descripcion}
                >
                  {vel.etiqueta}
                </button>
              ))}
            </div>
          </div>

          <div className="v2-level-group">
            <label
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 8,
                cursor: admiteSenalRapidaGuest ? 'pointer' : 'not-allowed',
                opacity: admiteSenalRapidaGuest ? 1 : 0.55,
              }}
            >
              <input
                type="checkbox"
                checked={usarSenalRapidaGuestEfectivo}
                disabled={!admiteSenalRapidaGuest}
                onChange={(e) => setUsarSenalRapida(e.target.checked)}
              />
              <span className="v2-label" style={{ margin: 0 }}>
                Pensada rápida (+) y destello violeta {admiteSenalRapidaGuest ? '(N4–N6)' : '(solo N4–N6)'}
              </span>
            </label>
          </div>

          {error && <div className="v2-error">⚠️ {error}</div>}

          <button type="submit" className="v2-btn-primary" disabled={procesando}>
            {procesando ? 'Iniciando partida...' : '🎮 Iniciar Nueva Partida'}
          </button>
        </form>

        <p className="v2-footnote">
          Cada partida a 100 puntos descuenta 1 uso al pulsar &ldquo;Iniciar Nueva Partida&rdquo;.
        </p>
      </div>
    </div>
  );
};

export default InvitacionGuestView;
