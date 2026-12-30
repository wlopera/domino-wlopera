import React, { useState } from 'react';
import { useRed } from '../../context/NetworkContext';
import { BACKEND_URL } from '../../utils/backendUrl';
import { normalizarNombre, MAX_NOMBRE } from '../../utils/nombre';
import {
  CANALES_BOTS,
  CATALOGO_VELOCIDADES_BOT,
  VELOCIDAD_BOTS_DEFECTO,
  USAR_SENAL_RAPIDA_DEFECTO,
  esNivelElegibleSenalRapida,
  obtenerCatalogoParaCanal,
  obtenerMetaNivelBot,
  AVISO_RAYOS_X_N7
} from '../../utils/catalogoNivelesBot';

const MenuAcceso = ({ onVolver, esInvitadoPublico = false }) => {
  const {
    miSesion, socketRef, obtenerToken, crearPartida, listarPartidas, irAlPanel,
    notificar, conectando, salirSesion,
    invitacion, setInvitacion, validarTicketInvitacion,
    menuModo, setMenuModo,
  } = useRed();

  const [nombre, setNombre] = useState(miSesion ? miSesion.nombre : '');
  const [nombrePartida, setNombrePartida] = useState('');
  const [claveAdmin, setClaveAdmin] = useState('12345');
  const [mostrarGuiaJugada, setMostrarGuiaJugada] = useState(true);
  const [nivelBots, setNivelBots] = useState(5);
  const [velocidadBots, setVelocidadBots] = useState(VELOCIDAD_BOTS_DEFECTO);
  const [usarSenalRapida, setUsarSenalRapida] = useState(USAR_SENAL_RAPIDA_DEFECTO);
  const admiteSenalRapida = esNivelElegibleSenalRapida(nivelBots);
  const usarSenalRapidaEfectivo = admiteSenalRapida && usarSenalRapida;
  const [infoInvitacion, setInfoInvitacion] = useState(null);
  const [modo, setModo] = useState(menuModo || null); // 'crear' | 'conectar'
  const [cargando, setCargando] = useState(false);
  const catalogoHumano = obtenerCatalogoParaCanal(CANALES_BOTS.HUMANO);

  // Los cuatro campos de "Nombre del usuario" de este modal (invitación, crear,
  // conectar e inicio) comparten el mismo estado `nombre`, así que comparten
  // también el mismo normalizador: Camel Case en vivo y tope de 25.
  const escribirNombre = (e) => setNombre(normalizarNombre(e.target.value));

  React.useEffect(() => {
    if (invitacion && (!nombre || !nombre.trim()) && miSesion && miSesion.nombre) {
      setNombre(miSesion.nombre);
    }
  }, [invitacion, miSesion]);

  React.useEffect(() => {
    if (!invitacion || !invitacion.salaId || !invitacion.ticket) {
      setInfoInvitacion(null);
      return undefined;
    }
    let cancelado = false;
    async function cargarPreviewInvitacion() {
      try {
        const url = `${BACKEND_URL}/api/sala-invitacion-info?salaId=${encodeURIComponent(invitacion.salaId)}&ticket=${encodeURIComponent(invitacion.ticket)}`;
        const resp = await fetch(url);
        if (!resp.ok) return;
        const data = await resp.json();
        if (!cancelado && data && data.ok && data.sala) {
          setInfoInvitacion(data.sala);
        }
      } catch {
        // Silencioso: el flujo de validación al unirse manejará cualquier error de red.
      }
    }
    cargarPreviewInvitacion();
    return () => {
      cancelado = true;
    };
  }, [invitacion]);

  React.useEffect(() => {
    if (menuModo) {
      setModo(menuModo);
      if (setMenuModo) setMenuModo(null);
    }
  }, [menuModo, setMenuModo]);

  const esperarConexion = async () => {
    // Se sondea la REF del socket (siempre actualizada), no una closure vieja.
    for (let i = 0; i < 60; i++) {
      const s = socketRef.current;
      if (s && s.connected) return;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error('No se pudo conectar al servidor');
  };

  const prepararSesion = async () => {
    const nom = nombre.trim();
    if (!nom) throw new Error('Escribe tu nombre para jugar');

    if (!miSesion || !miSesion.token || miSesion.nombre !== nom) {
      await obtenerToken(nom);
    }

    await esperarConexion();
  };

  const alCrear = async () => {
    // 🖥️ LOG NAVEGADOR: Verificamos qué datos está leyendo el formulario antes de tocar la red
    setCargando(true);
    try {
      // 🚀 VALIDACIÓN DE SEGURIDAD: Si el estado local del nombre está vacío, evitamos mandar basura al server
      if (!nombre || !nombre.trim()) {
        throw new Error("El nombre de usuario es obligatorio para conectarse");
      }

      // Si tu función prepararSesion acepta argumentos, le inyectamos el nombre limpio 
      // para forzar la petición HTTP del Token JWT al servidor
      await prepararSesion();

      const fallback = (miSesion && miSesion.nombre ? miSesion.nombre : nombre.trim()) || 'Mi partida';

      await crearPartida(
        nombrePartida.trim() || `Partida de ${fallback}`,
        claveAdmin,
        mostrarGuiaJugada,
        nivelBots,
        velocidadBots,
        usarSenalRapidaEfectivo
      );
    } catch (e) {
      // ❌ LOG DE ERROR: Captura si el fallo vino del fetch o del rechazo del middleware del socket
      console.error("[❌ ERROR CRÍTICO UI] Falló el flujo de alCrear:", e.stack || e.message);
      notificar(e.message || "No se pudo conectar al servidor");
    }
    setCargando(false);
  };


  const alConectar = async () => {
    setCargando(true);
    try {
      await prepararSesion();
      await listarPartidas();
      irAlPanel();
    } catch (e) {
      notificar(e.message);
    }
    setCargando(false);
  };

  const alAceptarInvitacion = async () => {
    setCargando(true);
    try {
      const nom = nombre.trim();
      if (!nom) throw new Error('Escribe tu nombre para unirte');
      await validarTicketInvitacion(nom, invitacion.salaId, invitacion.ticket);
    } catch (e) {
      notificar(e.message);
    }
    setCargando(false);
  };

  const renderBody = () => {
    if (invitacion) {
      const metaInv = infoInvitacion ? obtenerMetaNivelBot(infoInvitacion.nivelBots, 5) : null;
      const esInvRayosX = Boolean(
        infoInvitacion && (infoInvitacion.requiereAvisoRayosX || Number(infoInvitacion.nivelBots) === 7)
      );
      return (
        <div className="access-modal-card">
          <h3 className="access-modal-title">📨 Invitación a partida</h3>
          <p className="form-hint" style={{ marginTop: 0, marginBottom: 12 }}>
            Has recibido una invitación para jugar en la mesa. Ingresa tu nombre para entrar y elegir tu silla:
          </p>
          {infoInvitacion && metaInv && (
            <div className={`red-invitacion-meta-pill${esInvRayosX ? ' rayos-x' : ''}`}>
              <span>{infoInvitacion.nombre_sala}</span>
              <strong>{metaInv.etiqueta}</strong>
            </div>
          )}
          {esInvRayosX && (
            <div className="red-n7-warning-banner" role="alert">
              <strong>⚠️ {AVISO_RAYOS_X_N7.titulo}</strong>
              <p>{AVISO_RAYOS_X_N7.textoSala}</p>
            </div>
          )}
          <form
            className="modal-form"
            onSubmit={(e) => { e.preventDefault(); alAceptarInvitacion(); }}
          >
            <label className="input-label" htmlFor="m-inv-nombre">Nombre del usuario</label>
            <input
              id="m-inv-nombre"
              className="name-text-input"
              autoFocus
              maxLength={MAX_NOMBRE}
              value={nombre}
              onChange={escribirNombre}
              placeholder=""
            />
            {conectando && <p className="form-hint">Conectando al servidor...</p>}
            <button
              type="submit"
              className="btn-create-lobby"
              disabled={cargando}
            >
              {cargando ? 'Validando...' : '🎯 Unirse a la partida'}
            </button>
            <button
              type="button"
              className="btn-connect-lobby"
              disabled={cargando}
              onClick={() => {
                setInvitacion(null);
                try {
                  window.history.replaceState({}, document.title, window.location.pathname);
                } catch (e) { /* noop */ }
                if (esInvitadoPublico && typeof onVolver === 'function') {
                  onVolver();
                }
              }}
            >
              Cancelar invitación
            </button>
          </form>
        </div>
      );
    }

    if (esInvitadoPublico) {
      return (
        <div className="access-modal-card">
          <h3 className="access-modal-title">📨 Invitación finalizada</h3>
          <p className="form-hint" style={{ marginTop: 0, marginBottom: 16 }}>
            Tu sesión en la sala multijugador ha finalizado o el enlace ya no está disponible.
          </p>
          <button
            type="button"
            className="btn-connect-lobby"
            onClick={() => {
              if (typeof onVolver === 'function') onVolver();
            }}
          >
            Salir
          </button>
        </div>
      );
    }

    if (modo === 'crear') {
      return (
        <div className="access-modal-card">
          <h3 className="access-modal-title">➕ Crear partida</h3>
          <form
            className="modal-form"
            onSubmit={(e) => { e.preventDefault(); alCrear(); }}
          >
            <label className="input-label" htmlFor="m-nombre">Nombre del usuario</label>
            <input
              id="m-nombre"
              className="name-text-input"
              maxLength={MAX_NOMBRE}
              // 🛡️ SOLUCIÓN: Si 'nombre' es null o undefined, inyecta "" para mantenerlo controlado
              value={nombre ?? ""}
              onChange={escribirNombre}
              placeholder="Tu nombre"
            />

            <label className="input-label" htmlFor="m-nombre-partida">Nombre de la partida</label>
            <input
              id="m-nombre-partida"
              className="name-text-input"
              autoFocus={!!miSesion}
              // 🛡️ SOLUCIÓN: Hacemos el mismo blindaje aquí para evitar que salte el error en caliente
              value={nombrePartida ?? ""}
              onChange={(e) => setNombrePartida(e.target.value)}
              placeholder="Ej: Mesa de Alta Escuela"
            />

            <label className="input-label" htmlFor="m-clave-admin">Clave de administrador</label>
            <input
              id="m-clave-admin"
              type="password"
              className="name-text-input"
              value={claveAdmin}
              onChange={(e) => setClaveAdmin(e.target.value)}
              placeholder="Clave de administrador (12345)"
            />

            <label
              htmlFor="m-mostrar-guia"
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 10,
                margin: '10px 0 6px',
                cursor: 'pointer',
                fontSize: 14,
                color: '#d8e6ee',
                userSelect: 'none',
              }}
            >
              <input
                id="m-mostrar-guia"
                type="checkbox"
                checked={mostrarGuiaJugada}
                onChange={(e) => setMostrarGuiaJugada(e.target.checked)}
                style={{ width: 17, height: 17, accentColor: '#22c55e', cursor: 'pointer' }}
              />
              <span>Mostrar guía al seleccionar ficha</span>
            </label>

            <div className="red-bot-level-group">
              <span className="input-label">Nivel uniforme de bots (sillas robot y reemplazos)</span>
              <div className="red-bot-level-selector">
                {catalogoHumano.map((item) => (
                  <button
                    key={item.nivel}
                    type="button"
                    className={`red-bot-level-btn ${item.nivel === 5 ? 'n5' : ''} ${item.nivel === 6 ? 'n6' : ''} ${item.nivel === 7 ? 'n7' : ''} ${nivelBots === item.nivel ? 'active' : ''}`}
                    onClick={() => setNivelBots(item.nivel)}
                    title={item.tooltip || item.etiqueta}
                  >
                    {item.etiqueta}
                  </button>
                ))}
              </div>
              {nivelBots === 7 && (
                <div className="red-n7-warning-banner" role="alert">
                  <strong>⚠️ {AVISO_RAYOS_X_N7.titulo}</strong>
                  <p>
                    {AVISO_RAYOS_X_N7.textoSala} Este aviso será visible para todos los invitados en el enlace de invitación, en la sala de espera y en la cabecera de la partida.
                  </p>
                </div>
              )}
              <p className="red-bot-level-hint">
                Todos los bots de la sala jugarán en el mismo nivel ({obtenerMetaNivelBot(nivelBots, 5).etiqueta}), sin consumir cupo Gemini VIP.
              </p>
            </div>

            <div className="red-bot-level-group">
              <span className="input-label">Velocidad de respuesta de los bots</span>
              <div className="red-bot-level-selector">
                {CATALOGO_VELOCIDADES_BOT.map((vel) => (
                  <button
                    key={vel.id}
                    type="button"
                    className={`red-bot-level-btn ${velocidadBots === vel.id ? 'active' : ''}`}
                    onClick={() => setVelocidadBots(vel.id)}
                    title={vel.descripcion}
                  >
                    {vel.etiqueta}
                  </button>
                ))}
              </div>
            </div>

            <div className="red-bot-level-group">
              <label
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 8,
                  cursor: admiteSenalRapida ? 'pointer' : 'not-allowed',
                  opacity: admiteSenalRapida ? 1 : 0.55
                }}
              >
                <input
                  type="checkbox"
                  checked={usarSenalRapidaEfectivo}
                  disabled={!admiteSenalRapida}
                  onChange={(e) => setUsarSenalRapida(e.target.checked)}
                />
                <span className="input-label" style={{ margin: 0 }}>
                  Pensada rápida (+) y destello violeta {admiteSenalRapida ? '(N4–N7)' : '(solo N4–N7)'}
                </span>
              </label>
            </div>

            {conectando && <p className="form-hint">Conectando al servidor...</p>}
            <button
              type="submit"
              className="btn-create-lobby"
              disabled={cargando}
            >
              {cargando ? 'Creando...' : '🎯 Crear partida'}
            </button>
            <button
              type="button"
              className="btn-connect-lobby"
              disabled={cargando}
              onClick={() => setModo(null)}
            >
              ← Cancelar
            </button>
          </form>
        </div>
      );
    }

    if (modo === 'conectar') {
      return (
        <div className="access-modal-card">
          <h3 className="access-modal-title">🚪 Conectarse a una partida</h3>
          <form
            className="modal-form"
            onSubmit={(e) => { e.preventDefault(); alConectar(); }}
          >
            <label className="input-label" htmlFor="m-nombre2">Nombre del usuario</label>
            <input
              id="m-nombre2"
              className="name-text-input"
              maxLength={MAX_NOMBRE}
              value={nombre}
              onChange={escribirNombre}
              placeholder="Tu nombre"
            />
            <p className="form-hint">Verás las partidas en espera del vecindario local y elegirás una silla.</p>
            {conectando && <p className="form-hint">Conectando al servidor...</p>}
            <button
              type="submit"
              className="btn-create-lobby"
              disabled={cargando}
            >
              {cargando ? 'Buscando...' : '🔎 Buscar partidas'}
            </button>
            <button
              type="button"
              className="btn-connect-lobby"
              disabled={cargando}
              onClick={() => setModo(null)}
            >
              ← Cancelar
            </button>
          </form>
        </div>
      );
    }
    return (
      <div className="access-modal-card">
        <h2 className="access-modal-title">🀄 Multijugador</h2>
        {!miSesion && (
          <label className="input-label" htmlFor="m-ini">Tu nombre</label>
        )}
        {!miSesion && (
          <input
            id="m-ini"
            className="name-text-input"
            autoFocus
            maxLength={MAX_NOMBRE}
            value={nombre}
            onChange={escribirNombre}
            placeholder="Tu nombre"
          />
        )}
        {conectando && <p className="form-hint">Conectando al servidor...</p>}
        <button className="btn-create-lobby" disabled={cargando} onClick={() => setModo('crear')}>
          ➕ Crear partida
        </button>
        <button className="btn-connect-lobby" disabled={cargando} onClick={() => setModo('conectar')}>
          🚪 Conectarse a una partida
        </button>
      </div>
    );
  };

  return (
    <div className="red-view">
      <HeaderBanner nombre={miSesion && miSesion.nombre} onVolver={onVolver} />
      <div className="red-body">{renderBody()}</div>
    </div>
  );
};

export function HeaderBanner({ nombre, onVolver }) {
  return (
    <div className="red-header">
      <button className="red-btn mini" onClick={onVolver} title="Volver al inicio">🏠 Inicio</button>
      <span className="red-header-title">🌐 Multijugador</span>
      {nombre ? (
        <span className="red-header-player">👤 {nombre}</span>
      ) : (
        <span className="red-header-placeholder">Sin sesión</span>
      )}
    </div>
  );
}

export default MenuAcceso;