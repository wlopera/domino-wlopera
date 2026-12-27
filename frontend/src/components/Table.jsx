import React, { useEffect, useRef, useState } from 'react';
import Tile from './Tile';
import { calculateLayout } from '../utils/geometryUtils';
import { devColorKey } from '../utils/devColors';
import { useMovil } from '../hooks/useMovil';
import { useGlobalScale } from './ResponsiveStage';
import BarraColocar from './BarraColocar';
import './Table.css';

const Table = ({ game, onToggleInspection, isInspectionMode = false }) => {
  const ctx = game || {};
  const { gameState, selectedTile, playTile, setSelectedTile, setTableWidth, adjustMode, paused, togglePause, passTurn } = ctx;
  const tableRef = useRef(null);
  const containerRef = useRef(null);
  const [layout, setLayout] = useState({ renderedTiles: [], interactiveRectangles: [] });
  const [cardPos, setCardPos] = useState({ x: 20, y: 20 });
  const dragRef = useRef(null);

  // Escala y rotación del stage para cálculos precisos de arrastre
  const { k, rotacionDeg = 0 } = useGlobalScale();
  const [zoomOffset, setZoomOffset] = useState({ x: 0, y: 0 });
  const isDraggingBadgeRef = useRef(false);
  const dragBadgeStartRef = useRef({ startX: 0, startY: 0, initialX: 0, initialY: 0 });

  // Arrastre libre de los controles de zoom al tocar o hacer clic en la lupa/número
  const handleBadgePointerDown = (e) => {
    if (e.button !== undefined && e.button !== 0) return;
    e.stopPropagation();
    isDraggingBadgeRef.current = true;
    dragBadgeStartRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      initialX: zoomOffset.x,
      initialY: zoomOffset.y,
    };
    if (e.currentTarget && e.currentTarget.setPointerCapture) {
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch (_) {}
    }
  };

  const handleBadgePointerMove = (e) => {
    if (!isDraggingBadgeRef.current) return;
    e.stopPropagation();
    const dxReal = e.clientX - dragBadgeStartRef.current.startX;
    const dyReal = e.clientY - dragBadgeStartRef.current.startY;

    // Convertir desplazamiento de pantalla al sistema de coordenadas del stage
    // teniendo en cuenta la rotación de 90° o -90° si el móvil está en vertical
    const rad = -((rotacionDeg || 0) * Math.PI) / 180;
    const factorK = k || 1;
    const logicalDx = (dxReal * Math.cos(rad) - dyReal * Math.sin(rad)) / factorK;
    const logicalDy = (dxReal * Math.sin(rad) + dyReal * Math.cos(rad)) / factorK;

    setZoomOffset({
      x: dragBadgeStartRef.current.initialX + logicalDx,
      y: dragBadgeStartRef.current.initialY + logicalDy,
    });
  };

  const handleBadgePointerUp = (e) => {
    if (isDraggingBadgeRef.current) {
      isDraggingBadgeRef.current = false;
      if (e.currentTarget && e.currentTarget.releasePointerCapture) {
        try {
          e.currentTarget.releasePointerCapture(e.pointerId);
        } catch (_) {}
      }
    }
  };

  // Estados y referencias para Pan/Drag y navegación libre
  const isDraggingRef = useRef(false);
  const dragStartRef = useRef({ startX: 0, startY: 0, scrollLeft: 0, scrollTop: 0 });
  const [isPanning, setIsPanning] = useState(false);

  // En tactil las zonas del tablero son de 40x20 px reales y separadas por 0.7,
  // asi que se sustituyen por la BarraColocar (ver BarraColocar.jsx). El
  // escritorio sigue tocando la zona del tablero como siempre.
  const { esTactil, esPantallaCorta } = useMovil();
  const esModoMovil = esTactil || esPantallaCorta;

  // Nivel de zoom dinámico en Modo Inspección (1.10x a 3.60x, default en 1.40x)
  const [zoomLevel, setZoomLevel] = useState(1.40);

  // Restablecer zoom inicial al activar la inspección en escala óptima (1.40x)
  useEffect(() => {
    if (isInspectionMode) {
      setZoomLevel(1.40);
    }
  }, [isInspectionMode]);

  // Zoom In / Zoom Out con la rueda del mouse en modo inspección (límites 1.10x - 2.10x)
  useEffect(() => {
    if (!isInspectionMode) return;
    const container = containerRef.current;
    if (!container) return;

    const handleWheel = (e) => {
      e.preventDefault();
      const ZOOM_STEP = 0.12;
      const MIN_ZOOM = 1.10;
      const MAX_ZOOM = 3.60;

      setZoomLevel((prev) => {
        const delta = e.deltaY < 0 ? ZOOM_STEP : -ZOOM_STEP;
        const next = prev + delta;
        return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, parseFloat(next.toFixed(2))));
      });
    };

    container.addEventListener('wheel', handleWheel, { passive: false });
    return () => container.removeEventListener('wheel', handleWheel);
  }, [isInspectionMode]);

  // Gesto de pellizco (Pinch to Zoom) táctil en celulares (2 dedos)
  useEffect(() => {
    if (!isInspectionMode) return undefined;
    const container = containerRef.current;
    if (!container) return undefined;

    let initialDist = 0;
    let initialZoom = 1.40;

    const onTouchStart = (e) => {
      if (e.touches && e.touches.length === 2) {
        const dx = e.touches[0].clientX - e.touches[1].clientX;
        const dy = e.touches[0].clientY - e.touches[1].clientY;
        initialDist = Math.hypot(dx, dy);
        initialZoom = zoomLevel;
      }
    };

    const onTouchMove = (e) => {
      if (e.touches && e.touches.length === 2 && initialDist > 0) {
        if (e.cancelable) e.preventDefault();
        const dx = e.touches[0].clientX - e.touches[1].clientX;
        const dy = e.touches[0].clientY - e.touches[1].clientY;
        const currentDist = Math.hypot(dx, dy);
        const factor = currentDist / initialDist;
        const next = Math.min(3.60, Math.max(1.10, parseFloat((initialZoom * factor).toFixed(2))));
        setZoomLevel(next);
      }
    };

    const onTouchEnd = (e) => {
      if (!e.touches || e.touches.length < 2) {
        initialDist = 0;
      }
    };

    container.addEventListener('touchstart', onTouchStart, { passive: true });
    container.addEventListener('touchmove', onTouchMove, { passive: false });
    container.addEventListener('touchend', onTouchEnd, { passive: true });

    return () => {
      container.removeEventListener('touchstart', onTouchStart);
      container.removeEventListener('touchmove', onTouchMove);
      container.removeEventListener('touchend', onTouchEnd);
    };
  }, [isInspectionMode, zoomLevel]);

  // Auto-centrar la mesa en el viewport al activar el modo inspección
  useEffect(() => {
    if (!isInspectionMode) return;
    const container = containerRef.current;
    if (!container) return;

    // Timeout breve para permitir que el DOM procese las dimensiones del lienzo expandido
    const timer = setTimeout(() => {
      const targetLeft = Math.max(0, (container.scrollWidth - container.clientWidth) / 2);
      const targetTop = Math.max(0, (container.scrollHeight - container.clientHeight) / 2);
      container.scrollLeft = targetLeft;
      container.scrollTop = targetTop;
    }, 50);

    return () => clearTimeout(timer);
  }, [isInspectionMode]);

  // Navegación con flechas del teclado en modo inspección
  useEffect(() => {
    if (!isInspectionMode) return;
    const handleKeyDown = (e) => {
      const container = containerRef.current;
      if (!container) return;
      const STEP = 80;

      switch (e.key) {
        case 'ArrowUp':
          e.preventDefault();
          container.scrollTop -= STEP;
          break;
        case 'ArrowDown':
          e.preventDefault();
          container.scrollTop += STEP;
          break;
        case 'ArrowLeft':
          e.preventDefault();
          container.scrollLeft -= STEP;
          break;
        case 'ArrowRight':
          e.preventDefault();
          container.scrollLeft += STEP;
          break;
        default:
          break;
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isInspectionMode]);

  // Desplazamiento libre (Pan/Drag) con click sostenido o toque táctil
  const handlePointerDown = (e) => {
    if (!isInspectionMode) return;
    if (e.button !== undefined && e.button !== 0) return;
    if (
      e.target.closest('.interactive-rect') ||
      e.target.closest('.barra-colocar') ||
      e.target.closest('button') ||
      e.target.closest('.ultima-jugada-container')
    ) {
      return;
    }

    const container = containerRef.current;
    if (!container) return;

    isDraggingRef.current = true;
    setIsPanning(true);
    dragStartRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      scrollLeft: container.scrollLeft,
      scrollTop: container.scrollTop,
      pointerId: e.pointerId
    };

    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch (_) {}
  };

  const handlePointerMove = (e) => {
    if (!isDraggingRef.current) return;
    const container = containerRef.current;
    if (!container) return;

    const dxReal = e.clientX - dragStartRef.current.startX;
    const dyReal = e.clientY - dragStartRef.current.startY;

    // Compensar la rotación del lienzo (90° / -90° en móviles) y la escala global k
    // para mantener el bloqueo 1:1 bajo la yema del dedo
    const rad = -((rotacionDeg || 0) * Math.PI) / 180;
    const factorK = k || 1;
    const logicalDx = (dxReal * Math.cos(rad) - dyReal * Math.sin(rad)) / factorK;
    const logicalDy = (dxReal * Math.sin(rad) + dyReal * Math.cos(rad)) / factorK;

    container.scrollLeft = dragStartRef.current.scrollLeft - logicalDx;
    container.scrollTop = dragStartRef.current.scrollTop - logicalDy;
  };

  const handlePointerUp = (e) => {
    if (!isDraggingRef.current) return;
    isDraggingRef.current = false;
    setIsPanning(false);
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch (_) {}
  };

  // Arrastre libre de la tarjeta "Última Jugada Analizada".
  // Pointer Events (no onMouseDown + mousemove): con el dedo `mousemove` nunca se
  // dispara, asi que en tactíl la tarjeta no se podia mover. `setPointerCapture`
  // mantiene el puntero capturado aunque el dedo se salga de la cabecera, y en
  // raton se comporta exactamente igual que antes.
  const onHeaderDown = (e) => {
    if (e.button !== undefined && e.button !== 0) return;
    e.preventDefault();
    dragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      origX: cardPos.x,
      origY: cardPos.y,
      pointerId: e.pointerId,
    };
    e.currentTarget.setPointerCapture?.(e.pointerId);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const onMove = (e) => {
    if (!dragRef.current) return;
    setCardPos({
      x: Math.max(0, dragRef.current.origX + (e.clientX - dragRef.current.startX)),
      y: Math.max(0, dragRef.current.origY + (e.clientY - dragRef.current.startY)),
    });
  };

  const onUp = () => {
    dragRef.current = null;
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onUp);
  };

  // Limpia los listeners globales si el componente se desmonta con un arrastre vivo.
  useEffect(() => () => {
    dragRef.current = null;
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onUp);
  }, []);

  // Manejador de click derecho para limpiar selección
  useEffect(() => {
    const handleContextMenu = (e) => {
      if (selectedTile) {
        e.preventDefault();
        setSelectedTile(null);
      }
    };
    
    document.addEventListener('contextmenu', handleContextMenu);
    return () => document.removeEventListener('contextmenu', handleContextMenu);
  }, [selectedTile, setSelectedTile]);

  // Actualizar dimensiones de la mesa y recalcular layout.
  // El ancho del stage es FLUIDO (stageW = vw / k, ver ResponsiveStage.jsx), así que
  // al redimensionar la ventana cambia `tableWidth`/`tableHeight`. Sin el ResizeObserver
  // el layout quedaba congelado con las medidas viejas y la serpiente se salía del
  // tapete, dejando las zonas interactivas fuera de la mesa (.table-container es
  // overflow:hidden) -> "no deja colocar la ficha" en los giros de esquina.
  useEffect(() => {
    const medir = () => {
      const el = tableRef.current;
      if (!el || !gameState) return;
      const { clientWidth, clientHeight } = el;
      if (!clientWidth || !clientHeight) return;
      setTableWidth(clientWidth);
      const isBotsGame = !game;
      const limitsOverride = isBotsGame ? { LEFT: 190, RIGHT: 1250 } : null;
      try {
        setLayout(calculateLayout(gameState?.board || [], clientWidth, clientHeight, selectedTile, limitsOverride));
      } catch (err) {
        // eslint-disable-next-line no-console
        console.error('Error calculando layout de mesa:', err);
      }
    };

    medir();

    const el = tableRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(medir);
    ro.observe(el);
    return () => ro.disconnect();
  }, [gameState, selectedTile, game]);

  // Información de la última jugada inyectada por el motor dinámico.
  // La tarjeta solo se muestra mientras el juego está PAUSADO (botón detener).
  const ultimaJugada = paused && gameState && gameState.ia && gameState.ia.ultima_jugada_info;

  const handleTableDoubleClick = (e) => {
    // Evitar que el doble clic se dispare si se toca una ficha interactiva, botón o tarjeta de jugada
    if (e.target.closest('.interactive-rect') || e.target.closest('.barra-colocar') || e.target.closest('button') || e.target.closest('.ultima-jugada-container')) {
      return;
    }
    if (onToggleInspection) {
      onToggleInspection();
    }
  };

  return (
    <div
      ref={containerRef}
      className={`table-container${isPanning ? ' is-panning' : ''}`}
      onDoubleClick={handleTableDoubleClick}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
    >
      {ultimaJugada && (
        <div className="ultima-jugada-container" style={{ top: cardPos.y, left: cardPos.x }}>
          <div className="ultima-jugada-header" onPointerDown={onHeaderDown} title="Arrastrar para mover">
            <span className="drag-grip">⠿</span> Última Jugada Analizada
          </div>
          <div className="ultima-jugada-body">
            <p><strong>Jugador:</strong> {ultimaJugada.jugadorName || 'Jugador'}</p>
            <p><strong>Ficha:</strong> {ultimaJugada.fichaText || '6-6'}</p>
            <p><strong>Regla ID:</strong> {ultimaJugada.rule_id}</p>
            <p><strong>Prioridad:</strong> #{ultimaJugada.priority}</p>
            <p className="interpretacion-text">
              <strong>Interpretación:</strong> {ultimaJugada.description}
            </p>
          </div>
          <div className="ultima-jugada-footer">
            <button className="ultima-jugada-accept" onClick={togglePause}>
              Aceptar y continuar
            </button>
          </div>
        </div>
      )}
      {(isInspectionMode || esModoMovil) && (
        <div 
          className="zoom-controls-floating" 
          style={zoomOffset.x !== 0 || zoomOffset.y !== 0 ? { transform: `translate(${zoomOffset.x}px, ${zoomOffset.y}px)` } : undefined}
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            className="zoom-control-btn zoom-btn-in"
            onClick={(e) => {
              e.stopPropagation();
              if (!isInspectionMode && onToggleInspection) {
                onToggleInspection();
                setZoomLevel(1.40);
                return;
              }
              setZoomLevel((prev) => Math.min(3.60, parseFloat((prev + 0.30).toFixed(2))));
            }}
            title="Acercar (Zoom In)"
            aria-label="Acercar zoom"
          >
            ＋
          </button>
          <div 
            className="zoom-level-badge"
            onPointerDown={handleBadgePointerDown}
            onPointerMove={handleBadgePointerMove}
            onPointerUp={handleBadgePointerUp}
            onPointerCancel={handleBadgePointerUp}
            title="Mantén presionado y arrastra para mover de posición"
            aria-label="Nivel de zoom y control de arrastre"
          >
            🔍 {Math.round(zoomLevel * 100)}%
          </div>
          <button
            type="button"
            className="zoom-control-btn zoom-btn-out"
            onClick={(e) => {
              e.stopPropagation();
              const next = Math.max(1.10, parseFloat((zoomLevel - 0.30).toFixed(2)));
              setZoomLevel(next);
            }}
            title="Alejar (Zoom Out)"
            aria-label="Alejar zoom"
          >
            －
          </button>
          <button
            type="button"
            className="zoom-control-btn zoom-btn-reset"
            onClick={(e) => {
              e.stopPropagation();
              setZoomLevel(1.40);
              const container = containerRef.current;
              if (container) {
                container.scrollLeft = Math.max(0, (container.scrollWidth - container.clientWidth) / 2);
                container.scrollTop = Math.max(0, (container.scrollHeight - container.clientHeight) / 2);
              }
            }}
            title="Centrar mesa (1.40x)"
            aria-label="Centrar mesa"
          >
            ⊙
          </button>
          {isInspectionMode && (
            <button
              type="button"
              className="zoom-control-btn zoom-btn-close"
              onClick={(e) => {
                e.stopPropagation();
                if (onToggleInspection) onToggleInspection();
                setZoomLevel(1.40);
              }}
              title="Salir de zoom / Volver a vista normal"
              aria-label="Salir de zoom"
            >
              ✕
            </button>
          )}
        </div>
      )}
      <div className="table-scroll-canvas" style={isInspectionMode ? { '--zoom-mesa': zoomLevel } : undefined}>
        <div 
          className="mesa-fichas" 
          ref={tableRef}
        >
          {adjustMode && (
            <div className="adjust-mode-badge">MODO LIBRE (tecla A)</div>
          )}
{layout.renderedTiles.map((play, i) => {
          const dueño = (gameState.players || []).find((p) => p.id === play.playedBy);
          const colorJugadorCls = play.playedBy ? devColorKey(dueño || play.playedBy) : '';
          const modoColorActivo = !!(ctx.marcarDev || ctx.colorPips);
          const conColor = modoColorActivo && colorJugadorCls ? ` dev-marcado ${colorJugadorCls}` : '';
          // Evita la superposición visual de bordes (plan/ajuste_posicion_fichas.md):
          // las fichas calzan exacto borde-a-borde, y su borde negro de 1px más la
          // drop-shadow del slot se tocan haciendo parecer que se montan. Se encogen
          // 1.5px por lado dentro del slot (gap uniforme) y se eleva el orden de capas
          // del resaltado (última jugada / dobles) para que su brillo no se recorte.
          const slotZ = i === layout.renderedTiles.length - 1 ? 6 : play.tile.left === play.tile.right ? 2 : 1;
          return (
          <div
            key={`tile-slot-${play.tile.left}-${play.tile.right}-${play.extreme || 'C'}-${i}`}
            className={`tile-slot${i === layout.renderedTiles.length - 1 ? ' last-played' : ''}${conColor}`}
            style={{...play.style, position: 'absolute', zIndex: slotZ}}
          >
            <Tile 
              left={play.tile.left} 
              right={play.tile.right} 
              style={{width: '100%', height: '100%'}}
              isFaceUp={true}
              colorPips={modoColorActivo}
              playerColorClass={modoColorActivo ? colorJugadorCls : ''}
            />
          </div>
          );
        })}

        {/* Renderizar Rectángulos Interactivos para el jugador de turno (en web y móvil).
            Permite jugar la ficha tocando directamente la punta del tablero además de BarraColocar. */}
        {selectedTile && !gameState.turnLocked && (!ctx.egoId || gameState.currentTurn === ctx.egoId) && layout.interactiveRectangles.map((rect, i) => (
          <div 
            key={`interactive-rect-${rect.extreme}-${i}`}
            className="interactive-rect"
            style={{...rect.style, position: 'absolute'}}
            onClick={() => playTile(selectedTile, rect.extreme)}
          />
        ))}
        </div>
      </div>
      {/* Botón táctil para pasar turno cuando no hay jugadas válidas disponibles (solo tras abrirse la mesa) */}
      {esModoMovil && !selectedTile && !gameState.turnLocked && (!ctx.egoId || gameState.currentTurn === ctx.egoId) && !gameState.hasValidMoves && (gameState.board || []).length > 0 && !ctx.barajandoActivo && !gameState.barajando && (
        <BarraColocar
          extremos={[]}
          ficha={null}
          puedePasar
          onPasar={() => passTurn()}
        />
      )}
    </div>
  );
};

export default Table;
