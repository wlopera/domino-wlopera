import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Tile from './Tile';
import {
  obtenerElementoStage,
  TILE_BASE_H,
  TILE_BASE_W,
} from '../utils/vueloCoordenadas';
import { DURACION_VUELO_MS, prefiereMovimientoReducido } from '../hooks/useVueloFicha';
import './FichaVoladoraOverlay.css';

const FichaVoladoraOverlay = ({
  vuelo,
  containerRef,
  onCompletar,
  colorPips = false,
  playerColorClass = '',
}) => {
  const [stageInfo, setStageInfo] = useState({ stageEl: null, enGameLayout: false });
  const completadoIdRef = useRef(null);

  // Localiza .responsive-stage y comprueba si la mesa vive dentro de .game-layout
  useEffect(() => {
    const container = containerRef?.current || null;
    const stageEl = obtenerElementoStage(container);
    const enGameLayout = Boolean(container && typeof container.closest === 'function' && container.closest('.game-layout'));

    setStageInfo((prev) => {
      if (prev.stageEl === stageEl && prev.enGameLayout === enGameLayout) {
        return prev;
      }
      return { stageEl, enGameLayout };
    });
  }, [containerRef, vuelo?.id]);

  // Respaldo de accesibilidad si prefers-reduced-motion se activó con un vuelo en curso
  useEffect(() => {
    if (!vuelo) return;
    if (prefiereMovimientoReducido() && completadoIdRef.current !== vuelo.id) {
      completadoIdRef.current = vuelo.id;
      if (typeof onCompletar === 'function') {
        onCompletar(vuelo.id);
      }
    }
  }, [vuelo, onCompletar]);

  if (
    !vuelo ||
    !vuelo.from ||
    !vuelo.to ||
    !vuelo.tile ||
    !stageInfo.stageEl ||
    stageInfo.stageEl.isConnected === false
  ) {
    return null;
  }

  const { from, to, tile } = vuelo;
  const width = Number.isFinite(to.width) && to.width > 0 ? to.width : TILE_BASE_W;
  const height = Number.isFinite(to.height) && to.height > 0 ? to.height : TILE_BASE_H;
  const duracionMs = Number.isFinite(vuelo.duracionMs) && vuelo.duracionMs > 0 ? vuelo.duracionMs : DURACION_VUELO_MS;
  const fromScale = Number.isFinite(from.scale) && from.scale > 0 ? from.scale : 1;
  const toScale = Number.isFinite(to.scale) && to.scale > 0 ? to.scale : 1;
  const fromRot = Number.isFinite(from.rotationDeg) ? from.rotationDeg : 0;
  const toRot = Number.isFinite(to.rotationDeg) ? to.rotationDeg : 0;

  const distancia = Math.hypot(to.x - from.x, to.y - from.y);
  const elevacionPx = Math.max(10, Math.min(18, Math.round(distancia * 0.035)));

  const estiloTrayectoria = {
    width: `${width}px`,
    height: `${height}px`,
    '--fv-duracion': `${duracionMs}ms`,
    '--fv-from-x': `${from.x}px`,
    '--fv-from-y': `${from.y}px`,
    '--fv-to-x': `${to.x}px`,
    '--fv-to-y': `${to.y}px`,
    '--fv-from-rot': `${fromRot}deg`,
    '--fv-to-rot': `${toRot}deg`,
    '--fv-from-scale': `${fromScale}`,
    '--fv-to-scale': `${toScale}`,
    '--fv-elevacion': `${-elevacionPx}px`,
    '--fv-sombra-y': `${Math.max(8, Math.round(elevacionPx * 0.85))}px`,
  };

  const manejarFinAnimacion = (event) => {
    if (event.target !== event.currentTarget || event.animationName !== 'fv-trayectoria') {
      return;
    }
    if (completadoIdRef.current === vuelo.id) return;
    completadoIdRef.current = vuelo.id;
    if (typeof onCompletar === 'function') {
      onCompletar(vuelo.id);
    }
  };

  const overlayClass = `ficha-voladora-overlay${stageInfo.enGameLayout ? ' en-game-layout' : ''}`;

  return createPortal(
    <div className={overlayClass} aria-hidden="true">
      <div
        key={vuelo.id}
        className="ficha-voladora-trayectoria"
        style={estiloTrayectoria}
        onAnimationEnd={manejarFinAnimacion}
      >
        <div className="ficha-voladora-sombra-capa">
          <div className="ficha-voladora-sombra" />
        </div>
        <div className="ficha-voladora-arco">
          <div className="ficha-voladora-pieza">
            <Tile
              left={tile.left}
              right={tile.right}
              isFaceUp={true}
              isPlayable={false}
              style={{ width: '100%', height: '100%' }}
              colorPips={colorPips}
              playerColorClass={playerColorClass}
            />
          </div>
        </div>
      </div>
    </div>,
    stageInfo.stageEl
  );
};

export default FichaVoladoraOverlay;
