import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { X, Settings, Play, AlertTriangle, GripHorizontal } from 'lucide-react';
import { useBotsAvanzados } from '../../context/BotsAvanzadosContext';
import {
  CANALES_BOTS,
  CATALOGO_VELOCIDADES_BOT,
  VELOCIDAD_BOTS_DEFECTO,
  USAR_SENAL_RAPIDA_DEFECTO,
  esNivelElegibleSenalRapida,
  obtenerCatalogoParaCanal,
  obtenerMetaNivelBot,
  normalizarNivelUniforme,
  AVISO_RAYOS_X_N7
} from '../../utils/catalogoNivelesBot';
import useVentanaModal from '../../hooks/useVentanaModal';
import ResizeHandles8 from '../ResizeHandles8';

/**
 * Modal compacta, cerrable, movible y redimensionable para cambiar la configuración
 * de bots sin destruir la partida en curso (salvo que el usuario confirme iniciar una nueva).
 */
const CambiarBotsModal = ({
  nivelActual = 5,
  velocidadActual = VELOCIDAD_BOTS_DEFECTO,
  usarSenalRapidaActual = USAR_SENAL_RAPIDA_DEFECTO,
  onClose
}) => {
  const { conectado, iniciarPartida, setPausado } = useBotsAvanzados();

  const [nivelSeleccionado, setNivelSeleccionado] = useState(() =>
    normalizarNivelUniforme(nivelActual, 5, { canal: CANALES_BOTS.BOTS_IA })
  );
  const [velocidadBots, setVelocidadBots] = useState(velocidadActual || VELOCIDAD_BOTS_DEFECTO);
  const [usarSenalRapida, setUsarSenalRapida] = useState(Boolean(usarSenalRapidaActual));

  const {
    modalRef,
    interactuando,
    iniciarArrastre,
    iniciarRedimension,
    ventanaStyle
  } = useVentanaModal({
    initialWidth: 640,
    initialHeight: 500,
    minWidth: 380,
    minHeight: 340
  });

  // Pausa automática mientras la modal está abierta; reanuda al cerrar sin cambios
  useEffect(() => {
    setPausado(true);
    return () => {
      setPausado(false);
    };
  }, [setPausado]);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape' && onClose) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const catalogo = obtenerCatalogoParaCanal(CANALES_BOTS.BOTS_IA);
  const metaSeleccionado = obtenerMetaNivelBot(nivelSeleccionado, 5);
  const admiteSenalRapida = esNivelElegibleSenalRapida(nivelSeleccionado);
  const usarSenalRapidaEfectivo = admiteSenalRapida && usarSenalRapida;
  const perfilVelocidad =
    CATALOGO_VELOCIDADES_BOT.find((v) => v.id === velocidadBots) || CATALOGO_VELOCIDADES_BOT[1];

  const handleAplicarYNuevaPartida = (e) => {
    e.preventDefault();
    iniciarPartida({
      nivelBots: nivelSeleccionado,
      velocidadBots,
      usarSenalRapida: usarSenalRapidaEfectivo
    });
    if (onClose) onClose();
  };

  const contenido = (
    <div className="bots-ia-modal-backdrop" onClick={onClose}>
      <div
        ref={modalRef}
        className={`bots-ia-modal bots-ia-cambiar-modal wm-movable-modal ${interactuando ? 'wm-interacting' : ''}`}
        style={ventanaStyle}
        role="dialog"
        aria-modal="true"
        aria-label="Cambiar configuración de bots"
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="bots-ia-modal-head wm-drag-header"
          onPointerDown={iniciarArrastre}
          title="Arrastra para mover la ventana"
        >
          <div className="bots-ia-modal-title">
            <GripHorizontal size={16} className="bots-ia-drag-icon" />
            <Settings size={18} />
            <span>Cambiar Bots (Nivel y Velocidad)</span>
          </div>
          <button
            type="button"
            className="bots-ia-close-btn"
            onClick={onClose}
            aria-label="Cerrar configuración de bots"
            title="Cerrar y volver a la partida (Esc)"
          >
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleAplicarYNuevaPartida} className="bots-ia-cambiar-body">
          <p className="bots-ia-hint" style={{ marginTop: 0 }}>
            Tu partida actual está en pausa y no se perderá si cierras esta ventana. Solo se iniciará una nueva partida si confirmas abajo.
          </p>

          <div className="bots-ia-uniform-box">
            <div className="bots-ia-uniform-head">
              <strong>Nivel uniforme de la mesa</strong>
              <span className={`bots-ia-uniform-current ${nivelSeleccionado === 6 ? 'n6' : ''} ${nivelSeleccionado === 7 ? 'n7' : ''}`}>
                {metaSeleccionado.etiqueta}
              </span>
            </div>
            <div className="bots-ia-level-selector">
              {catalogo.map((item) => (
                <button
                  key={item.nivel}
                  type="button"
                  className={`bots-ia-lvl-btn ${item.nivel === 4 ? 'n4' : ''} ${item.nivel === 5 ? 'n5' : ''} ${item.nivel === 6 ? 'n6' : ''} ${item.nivel === 7 ? 'n7' : ''} ${nivelSeleccionado === item.nivel ? 'active' : ''}`}
                  onClick={() => setNivelSeleccionado(item.nivel)}
                  title={item.tooltip || item.etiqueta}
                >
                  {item.etiqueta}
                </button>
              ))}
            </div>

            <div className="bots-ia-uniform-head" style={{ marginTop: 12 }}>
              <strong>Velocidad de respuesta</strong>
              <span className="bots-ia-uniform-current">{perfilVelocidad.etiqueta}</span>
            </div>
            <div className="bots-ia-level-selector">
              {CATALOGO_VELOCIDADES_BOT.map((vel) => (
                <button
                  key={vel.id}
                  type="button"
                  className={`bots-ia-lvl-btn ${velocidadBots === vel.id ? 'active' : ''}`}
                  onClick={() => setVelocidadBots(vel.id)}
                  title={vel.descripcion}
                >
                  {vel.etiqueta}
                </button>
              ))}
            </div>

            <div className="bots-ia-uniform-head" style={{ marginTop: 12 }}>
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
                <strong>Pensada rápida (+) y destello violeta</strong>
              </label>
              <span className="bots-ia-uniform-current">
                {!admiteSenalRapida ? 'Solo N4–N7' : usarSenalRapidaEfectivo ? 'Activada' : 'Desactivada'}
              </span>
            </div>

            {nivelSeleccionado === 7 && (
              <div className="bots-ia-n7-notice" role="alert" style={{ marginTop: 10 }}>
                <AlertTriangle size={16} />
                <div>
                  <strong>{AVISO_RAYOS_X_N7.titulo}</strong>
                  <p>
                    Los 3 bots conocen el reparto real únicamente en servidor. El Analizador permanece en Juego Limpio hasta cerrar la ronda.
                  </p>
                </div>
              </div>
            )}
          </div>

          <div className="bots-ia-cambiar-footer">
            <button type="button" className="bots-ia-btn outline" onClick={onClose}>
              Cancelar y volver a la mesa
            </button>
            <button type="submit" className="bots-ia-btn primary" disabled={!conectado}>
              <Play size={16} />
              <span>Iniciar nueva partida</span>
            </button>
          </div>
        </form>

        <ResizeHandles8 onStartResize={iniciarRedimension} />
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(contenido, document.body) : contenido;
};

export default CambiarBotsModal;
