import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { ShieldAlert, Lock, Unlock, Power, X } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import useVentanaModal from '../../hooks/useVentanaModal';
import ResizeHandles8 from '../ResizeHandles8';

/**
 * Modal emergente en vivo para SUPER_ADMIN disparado por `admin_security_alert`.
 * Permite accionar de inmediato el Kill Switch Nivel A (Bloqueo Público) o Nivel B (Apagado Total).
 */
const AlertaSeguridadModal = () => {
  const {
    role,
    alertaSeguridad,
    publicAccessEnabled,
    descartarAlertaSeguridad,
    activarKillSwitch,
  } = useAuth();

  const [procesando, setProcesando] = useState(false);
  const [confirmandoApagado, setConfirmandoApagado] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [errorAccion, setErrorAccion] = useState('');
  const {
    modalRef,
    interactuando,
    iniciarArrastre,
    iniciarRedimension,
    ventanaStyle
  } = useVentanaModal({
    initialWidth: 520,
    initialHeight: 420,
    minWidth: 340,
    minHeight: 280
  });

  if (role !== 'SUPER_ADMIN' || !alertaSeguridad) {
    return null;
  }

  const ejecutarNivelA = async () => {
    setProcesando(true);
    setErrorAccion('');
    setFeedback('');
    try {
      const nivel = publicAccessEnabled ? 'lock_public' : 'unlock_public';
      const res = await activarKillSwitch(
        nivel,
        `Alerta ${alertaSeguridad.eventType || 'SECURITY_ALERT'}`,
      );
      if (nivel === 'lock_public') {
        setFeedback(
          `Bloqueo Público activado (Nivel A). Invitados desconectados: ${res.disconnectedCount || 0}.`,
        );
      } else {
        setFeedback('Acceso público reabierto correctamente.');
      }
    } catch (err) {
      setErrorAccion(err.message || 'No se pudo ejecutar la acción de seguridad');
    } finally {
      setProcesando(false);
    }
  };

  const ejecutarNivelB = async () => {
    setProcesando(true);
    setErrorAccion('');
    setFeedback('');
    try {
      await activarKillSwitch('shutdown', `Apagado desde alerta ${alertaSeguridad.eventType || ''}`);
      setFeedback('Apagado total limpio (Nivel B) iniciado. El servidor se detendrá en instantes.');
      setConfirmandoApagado(false);
    } catch (err) {
      setErrorAccion(err.message || 'No se pudo ejecutar el apagado total');
    } finally {
      setProcesando(false);
    }
  };

  const contenido = (
    <div className="v2-alert-backdrop" role="dialog" aria-modal="true" aria-labelledby="v2-alert-title">
      <div
        ref={modalRef}
        className={`v2-alert-card wm-movable-modal ${interactuando ? 'wm-interacting' : ''}`}
        style={ventanaStyle}
      >
        <div
          className="v2-alert-header wm-drag-header"
          onPointerDown={iniciarArrastre}
          title="Arrastra para mover la ventana"
        >
          <div className="v2-alert-title-wrap">
            <ShieldAlert size={22} />
            <h2 id="v2-alert-title" className="v2-alert-title">
              Alerta de Seguridad Activa
            </h2>
          </div>
          <button
            type="button"
            className="v2-alert-close"
            onClick={descartarAlertaSeguridad}
            title="Cerrar alerta"
            aria-label="Cerrar alerta"
          >
            <X size={18} />
          </button>
        </div>

        <div className="v2-alert-badges">
          <span className="v2-alert-badge-sev">{alertaSeguridad.severity || 'HIGH'}</span>
          <span className="v2-alert-badge-type">{alertaSeguridad.eventType || 'SECURITY_ALERT'}</span>
          <span className={`v2-alert-badge-pub ${publicAccessEnabled ? 'open' : 'locked'}`}>
            {publicAccessEnabled ? 'Acceso Público: ABIERTO' : 'Acceso Público: BLOQUEADO (503)'}
          </span>
        </div>

        <p className="v2-alert-message">
          {alertaSeguridad.message || 'Se detectó una anomalía de seguridad en el servidor.'}
        </p>

        <div className="v2-alert-meta">
          {alertaSeguridad.clientIp && (
            <div>
              <strong>IP detectada:</strong> <span className="v2-mono">{alertaSeguridad.clientIp}</span>
            </div>
          )}
          {typeof alertaSeguridad.attemptsCount === 'number' && (
            <div>
              <strong>Conteo:</strong> <span className="v2-mono">{alertaSeguridad.attemptsCount}</span>
            </div>
          )}
          {alertaSeguridad.timestamp && (
            <div>
              <strong>Hora:</strong>{' '}
              <span className="v2-mono">
                {new Date(alertaSeguridad.timestamp).toLocaleTimeString()}
              </span>
            </div>
          )}
        </div>

        {feedback && <div className="v2-alert-feedback">{feedback}</div>}
        {errorAccion && <div className="v2-error">⚠️ {errorAccion}</div>}

        {!confirmandoApagado ? (
          <div className="v2-alert-actions">
            <button
              type="button"
              className={publicAccessEnabled ? 'v2-btn-danger' : 'v2-btn-primary'}
              disabled={procesando}
              onClick={ejecutarNivelA}
            >
              {publicAccessEnabled ? <Lock size={16} /> : <Unlock size={16} />}
              {publicAccessEnabled
                ? 'Activar Bloqueo Público (Nivel A)'
                : 'Reabrir Acceso Público'}
            </button>

            <button
              type="button"
              className="v2-btn-shutdown"
              disabled={procesando}
              onClick={() => setConfirmandoApagado(true)}
            >
              <Power size={16} />
              Apagado Total del Servidor (Nivel B)
            </button>

            <button
              type="button"
              className="v2-btn-ghost"
              disabled={procesando}
              onClick={descartarAlertaSeguridad}
            >
              Seguir monitoreando
            </button>
          </div>
        ) : (
          <div className="v2-alert-confirm">
            <p className="v2-alert-confirm-text">
              ¿Confirmas el <strong>Apagado Total (Nivel B)</strong>? Se cerrará Express, Socket.IO,
              SQLite y el proceso Node.js finalizará por completo.
            </p>
            <div className="v2-actions-row">
              <button
                type="button"
                className="v2-btn-danger"
                disabled={procesando}
                onClick={ejecutarNivelB}
              >
                {procesando ? 'Apagando...' : 'Sí, apagar ahora'}
              </button>
              <button
                type="button"
                className="v2-btn-ghost"
                disabled={procesando}
                onClick={() => setConfirmandoApagado(false)}
              >
                Cancelar
              </button>
            </div>
          </div>
        )}
        <ResizeHandles8 onStartResize={iniciarRedimension} />
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(contenido, document.body) : contenido;
};

export default AlertaSeguridadModal;
