import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Tile from './Tile';
import { calculateLayout } from '../utils/geometryUtils';
import { devColorKey } from '../utils/devColors';
import { useMovil } from '../hooks/useMovil';
import { useGlobalScale } from './ResponsiveStage';
import BarraColocar from './BarraColocar';
import useVueloFicha from '../hooks/useVueloFicha';
import FichaVoladoraOverlay from './FichaVoladoraOverlay';
import './Table.css';

// Cuenta el total de jugadas legales en la mano del jugador activo
// para distinguir en la guía visual entre jugada única y varias opciones.
function contarJugadasLegalesMano(gameState, playerId) {
  if (!gameState || !playerId) return 0;
  const hand = (gameState.hands && gameState.hands[playerId]) || [];
  if (!Array.isArray(hand) || hand.length === 0) return 0;
  const board = gameState.board || [];

  if (board.length === 0) {
    if (playerId !== gameState.starter) return 0;
    if (gameState.requireDoubleSix) {
      return hand.some((t) => t && !t.masked && t.left === 6 && t.right === 6) ? 1 : 0;
    }
    return hand.filter((t) => t && !t.masked).length;
  }

  const extremes = gameState.extremes || {};
  let lastLeft = null;
  let lastRight = null;
  for (let i = board.length - 1; i >= 0; i -= 1) {
    if (!lastLeft && board[i].extreme === 'LEFT') lastLeft = board[i];
    if (!lastRight && board[i].extreme === 'RIGHT') lastRight = board[i];
    if (lastLeft && lastRight) break;
  }
  const leftEsDoble = !!(lastLeft && lastLeft.tile && lastLeft.tile.left === lastLeft.tile.right);
  const rightEsDoble = !!(lastRight && lastRight.tile && lastRight.tile.left === lastRight.tile.right);

  let total = 0;
  for (let i = 0; i < hand.length; i += 1) {
    const t = hand[i];
    if (!t || t.masked) continue;
    const esDoble = t.left === t.right;
    const leftOk = (t.left === extremes.leftValue || t.right === extremes.leftValue) && !(esDoble && leftEsDoble);
    const rightOk = (t.left === extremes.rightValue || t.right === extremes.rightValue) && !(esDoble && rightEsDoble);
    if (leftOk) total += 1;
    if (rightOk) total += 1;
  }
  return total;
}

const Table = ({ game, onToggleInspection, isInspectionMode = false, vistaAmpliadaMovil = false }) => {
  const ctx = game || {};
  const { gameState, selectedTile, playTile, setSelectedTile, setTableWidth, adjustMode, paused, togglePause, passTurn } = ctx;
  const tableRef = useRef(null);
  const containerRef = useRef(null);
  const [layout, setLayout] = useState({ renderedTiles: [], interactiveRectangles: [] });
  const [mesaSize, setMesaSize] = useState({ width: 0, height: 0 });
  const [cardPos, setCardPos] = useState({ x: 20, y: 20 });
  const dragRef = useRef(null);

  // Escala y rotación del stage para cálculos precisos de arrastre
  const { k, rotacionDeg = 0 } = useGlobalScale();

  // Estado local de zoom (fallback si el padre no controla isInspectionMode)
  const [localZoomed, setLocalZoomed] = useState(false);
  const isZoomed = onToggleInspection ? !!isInspectionMode : localZoomed;
  const ZOOM_IN_LEVEL = 1.55;
  const currentZoom = isZoomed ? ZOOM_IN_LEVEL : 1;

  // Pan/Drag libre (disponible siempre, con o sin zoom) mediante transform
  const [panOffset, setPanOffset] = useState({ x: 0, y: 0 });
  const isDraggingRef = useRef(false);
  const dragStartRef = useRef({
    startX: 0,
    startY: 0,
    initialPanX: 0,
    initialPanY: 0,
    moved: false,
    pointerId: null,
  });
  const lastTapRef = useRef({ time: 0, x: 0, y: 0 });
  const [isPanning, setIsPanning] = useState(false);

  // En tactil las zonas del tablero son de 40x20 px reales y separadas por 0.7,
  // asi que se sustituyen por la BarraColocar (ver BarraColocar.jsx). El
  // escritorio sigue tocando la zona del tablero como siempre.
  const { esTactil, esPantallaCorta } = useMovil();
  const esModoMovil = esTactil || esPantallaCorta;

  // Al salir de zoom (por doble clic o tecla Escape), re-centrar siempre la mesa
  const [prevZoomed, setPrevZoomed] = useState(isZoomed);
  if (prevZoomed !== isZoomed) {
    setPrevZoomed(isZoomed);
    if (!isZoomed) {
      setPanOffset({ x: 0, y: 0 });
    }
  }

  // Al iniciar una nueva mano (tablero vacío), centrar la mesa sin desplazamiento
  const boardLen = (gameState && gameState.board) ? gameState.board.length : 0;
  const [prevBoardLen, setPrevBoardLen] = useState(boardLen);
  if (prevBoardLen !== boardLen) {
    setPrevBoardLen(boardLen);
    if (boardLen === 0 && (panOffset.x !== 0 || panOffset.y !== 0)) {
      setPanOffset({ x: 0, y: 0 });
    }
  }

  // Alternar zoom in / zoom out (invocado por doble clic / doble toque)
  const toggleZoom = () => {
    if (isZoomed) {
      setPanOffset({ x: 0, y: 0 });
    }
    if (onToggleInspection) {
      onToggleInspection();
    } else {
      setLocalZoomed((prev) => !prev);
    }
  };

  // Navegación con flechas del teclado para mover la mesa
  useEffect(() => {
    const handleKeyDown = (e) => {
      const t = e.target;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      const STEP = 70;
      const maxX = isZoomed ? 760 : 420;
      const maxY = isZoomed ? 520 : 280;

      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setPanOffset((prev) => ({ ...prev, y: Math.min(maxY, prev.y + STEP) }));
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setPanOffset((prev) => ({ ...prev, y: Math.max(-maxY, prev.y - STEP) }));
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setPanOffset((prev) => ({ ...prev, x: Math.min(maxX, prev.x + STEP) }));
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        setPanOffset((prev) => ({ ...prev, x: Math.max(-maxX, prev.x - STEP) }));
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isZoomed]);

  // Desplazamiento libre (Pan/Drag) y doble clic / doble toque para zoom
  const handlePointerDown = (e) => {
    if (e.button !== undefined && e.button !== 0) return;
    if (
      e.target.closest('.interactive-rect') ||
      e.target.closest('.barra-colocar') ||
      e.target.closest('button') ||
      e.target.closest('.ultima-jugada-container')
    ) {
      return;
    }

    isDraggingRef.current = true;
    dragStartRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      initialPanX: panOffset.x,
      initialPanY: panOffset.y,
      moved: false,
      pointerId: e.pointerId,
    };

    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch (_) {}
  };

  const handlePointerMove = (e) => {
    if (!isDraggingRef.current) return;
    if (dragStartRef.current.pointerId !== null && e.pointerId !== dragStartRef.current.pointerId) return;

    const dxReal = e.clientX - dragStartRef.current.startX;
    const dyReal = e.clientY - dragStartRef.current.startY;

    if (!dragStartRef.current.moved && Math.hypot(dxReal, dyReal) < 6) {
      return;
    }

    if (!dragStartRef.current.moved) {
      dragStartRef.current.moved = true;
      setIsPanning(true);
    }

    // Compensar la rotación del lienzo (90° / -90° en móviles) y la escala global k
    // para mantener el arrastre 1:1 bajo el dedo o el cursor
    const rad = -((rotacionDeg || 0) * Math.PI) / 180;
    const factorK = k || 1;
    const logicalDx = (dxReal * Math.cos(rad) - dyReal * Math.sin(rad)) / factorK;
    const logicalDy = (dxReal * Math.sin(rad) + dyReal * Math.cos(rad)) / factorK;

    const maxX = isZoomed ? 760 : 420;
    const maxY = isZoomed ? 520 : 280;
    const nextX = Math.max(-maxX, Math.min(maxX, dragStartRef.current.initialPanX + logicalDx));
    const nextY = Math.max(-maxY, Math.min(maxY, dragStartRef.current.initialPanY + logicalDy));

    setPanOffset({ x: nextX, y: nextY });
  };

  const handlePointerUp = (e) => {
    if (!isDraggingRef.current) return;
    const wasMoved = dragStartRef.current.moved;
    isDraggingRef.current = false;
    setIsPanning(false);
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch (_) {}

    // Doble toque / doble clic sin arrastre: alterna Zoom In / Zoom Out
    if (!wasMoved) {
      const now = Date.now();
      const dt = now - lastTapRef.current.time;
      const dist = Math.hypot(e.clientX - lastTapRef.current.x, e.clientY - lastTapRef.current.y);
      if (dt > 0 && dt < 320 && dist < 44) {
        lastTapRef.current = { time: 0, x: 0, y: 0 };
        toggleZoom();
      } else {
        lastTapRef.current = { time: now, x: e.clientX, y: e.clientY };
      }
    }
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
      setMesaSize((prev) =>
        prev.width === clientWidth && prev.height === clientHeight
          ? prev
          : { width: clientWidth, height: clientHeight }
      );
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

  // Auto-escalado visual (auto-fit) de la mesa SOLO en celulares cuando no está
  // activo el modo inspección manual: aprovecha el espacio liberado por los
  // atriles rivales compactos sin alterar geometryUtils.js ni la vista web.
  const mobileFitStyle = useMemo(() => {
    if (!esModoMovil || isInspectionMode) return undefined;
    const { width: tableW, height: tableH } = mesaSize;
    if (!tableW || !tableH) return undefined;

    const tiles = layout.renderedTiles || [];
    const rects = selectedTile ? (layout.interactiveRectangles || []) : [];
    const items = [...tiles, ...rects];
    if (items.length === 0) return undefined;

    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;

    for (let i = 0; i < items.length; i += 1) {
      const st = items[i]?.style;
      if (!st) continue;
      const cx = parseFloat(st.left);
      const cy = parseFloat(st.top);
      const w = parseFloat(st.width) || 84;
      const h = parseFloat(st.height) || 42;
      if (!Number.isFinite(cx) || !Number.isFinite(cy)) continue;
      const rotMatch = typeof st.transform === 'string' && st.transform.match(/rotate\(([-\d.]+)deg\)/);
      const deg = rotMatch ? Math.abs(parseFloat(rotMatch[1])) % 180 : 0;
      const vertical = deg > 45 && deg < 135;
      const halfW = (vertical ? h : w) / 2;
      const halfH = (vertical ? w : h) / 2;
      if (cx - halfW < minX) minX = cx - halfW;
      if (cx + halfW > maxX) maxX = cx + halfW;
      if (cy - halfH < minY) minY = cy - halfH;
      if (cy + halfH > maxY) maxY = cy + halfH;
    }

    if (!Number.isFinite(minX) || !Number.isFinite(minY)) return undefined;

    const marginLeft = vistaAmpliadaMovil ? 44 : 58;
    const marginRight = vistaAmpliadaMovil ? 44 : 58;
    const marginTop = vistaAmpliadaMovil ? 44 : 58;
    const marginBottom = vistaAmpliadaMovil ? 104 : 112;
    const safeW = Math.max(240, tableW - marginLeft - marginRight);
    const safeH = Math.max(180, tableH - marginTop - marginBottom);

    const bboxW = Math.max(84, maxX - minX);
    const bboxH = Math.max(84, maxY - minY);
    const maxScale = vistaAmpliadaMovil ? 1.65 : 1.45;
    const fitScale = Math.min(safeW / (bboxW + 48), safeH / (bboxH + 48));
    const scale = Math.max(0.92, Math.min(maxScale, parseFloat(fitScale.toFixed(3))));

    const bboxCX = (minX + maxX) / 2;
    const bboxCY = (minY + maxY) / 2;
    const targetCX = (marginLeft + (tableW - marginRight)) / 2;
    const targetCY = (marginTop + (tableH - marginBottom)) / 2;

    const tx = parseFloat((targetCX - tableW / 2 - (bboxCX - tableW / 2) * scale).toFixed(1));
    const ty = parseFloat((targetCY - tableH / 2 - (bboxCY - tableH / 2) * scale).toFixed(1));

    return {
      transform: `translate(${tx}px, ${ty}px) scale(${scale})`,
      transformOrigin: 'center center',
    };
  }, [esModoMovil, isInspectionMode, vistaAmpliadaMovil, mesaSize, layout, selectedTile]);

  // Información de la última jugada inyectada por el motor dinámico.
  // La tarjeta solo se muestra mientras el juego está PAUSADO (botón detener).
  const ultimaJugada = paused && gameState && gameState.ia && gameState.ia.ultima_jugada_info;

  const modalBloqueanteAbierta = Boolean(
    gameState?.entrenamientoMeta?.preguntaPendienteId ||
    ctx.modalBloqueanteAbierta
  );

  const limpiarSeleccion = useCallback(() => {
    if (typeof setSelectedTile === 'function') {
      setSelectedTile(null);
    }
  }, [setSelectedTile]);

  const {
    vueloActivo,
    indiceOculto,
    completarVuelo,
    registrarOrigenHumano,
  } = useVueloFicha({
    gameState,
    layout,
    containerRef,
    mesaSize,
    panOffset,
    currentZoom,
    isZoomed,
    isPanning,
    mobileFitStyle,
    k,
    rotacionDeg,
    paused: Boolean(paused || ctx.paused),
    barajandoActivo: Boolean(ctx.barajandoActivo),
    modalBloqueanteAbierta,
    showBots: Boolean(ctx.showBots),
    onLimpiarSeleccion: limpiarSeleccion,
  });

  const modoColorActivo = Boolean(ctx.marcarDev || ctx.colorPips);
  const playedByVuelo = vueloActivo?.playedBy || null;
  const jugadoresMesa = gameState?.players;

  const colorJugadorVuelo = useMemo(() => {
    if (!modoColorActivo || !playedByVuelo) return '';
    const dueño = (jugadoresMesa || []).find((p) => p.id === playedByVuelo);
    return devColorKey(dueño || playedByVuelo) || '';
  }, [modoColorActivo, playedByVuelo, jugadoresMesa]);

  const interaccionBloqueada = Boolean(
    !gameState ||
    (!adjustMode && (paused || gameState.paused || ctx.paused || gameState.turnLocked)) ||
    ctx.barajandoActivo ||
    gameState.barajando ||
    gameState.gameOver ||
    modalBloqueanteAbierta
  );

  // Limpia cualquier selección pendiente ante pausa, barajado, fin de ronda o modal bloqueante.
  useEffect(() => {
    if (interaccionBloqueada && selectedTile && typeof setSelectedTile === 'function') {
      setSelectedTile(null);
    }
  }, [interaccionBloqueada, selectedTile, setSelectedTile]);

  const guiaPermitida = ctx.mostrarGuiaJugada !== undefined
    ? Boolean(ctx.mostrarGuiaJugada)
    : ((gameState && gameState.roundNumber) || 1) === 1;

  const puedeColocarAhora = Boolean(
    guiaPermitida &&
    selectedTile &&
    !interaccionBloqueada &&
    (!ctx.egoId || gameState.currentTurn === ctx.egoId) &&
    layout.interactiveRectangles.length > 0
  );

  const guiaJugada = useMemo(() => {
    if (!puedeColocarAhora || !gameState) return null;
    const jugadorActivo = ctx.egoId || gameState.currentTurn;
    const totalJugadas = contarJugadasLegalesMano(gameState, jugadorActivo);
    const esUnica = totalJugadas === 1 && layout.interactiveRectangles.length === 1;

    if (esUnica) {
      return {
        tipo: 'unica',
        titulo: 'Única jugada',
        detalle: esModoMovil
          ? 'Toca el área verde en la mesa para colocarla'
          : 'Clic en el área verde de la mesa para colocarla',
      };
    }

    return {
      tipo: 'multiple',
      titulo: 'Varias opciones',
      detalle: esModoMovil
        ? 'Toca el área verde en la mesa para ubicar la ficha'
        : 'Clic en el área verde de la mesa para ubicar la ficha',
    };
  }, [puedeColocarAhora, gameState, ctx.egoId, layout.interactiveRectangles.length, esModoMovil]);

  const panZoomStyle = {
    transform: `translate(${panOffset.x}px, ${panOffset.y}px) scale(${currentZoom})`,
    transformOrigin: 'center center',
    transition: isPanning ? 'none' : 'transform 0.22s cubic-bezier(0.25, 1, 0.5, 1)',
  };

  return (
    <div
      ref={containerRef}
      className={`table-container${isPanning ? ' is-panning' : ''}${isZoomed ? ' is-zoomed' : ''}`}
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
      <div className="table-scroll-canvas" style={panZoomStyle}>
        <div 
          className="mesa-fichas" 
          ref={tableRef}
          style={mobileFitStyle}
        >
          {adjustMode && (
            <div className="adjust-mode-badge">MODO LIBRE (tecla A)</div>
          )}
{layout.renderedTiles.map((play, i) => {
          const dueño = (gameState.players || []).find((p) => p.id === play.playedBy);
          const colorJugadorCls = play.playedBy ? devColorKey(dueño || play.playedBy) : '';
          const conColor = modoColorActivo && colorJugadorCls ? ` dev-marcado ${colorJugadorCls}` : '';
          const esUltima = i === layout.renderedTiles.length - 1;
          const ocultaPorVuelo = indiceOculto === i;
          const mostrarLastPlayed = esUltima && !ocultaPorVuelo;
          // Evita la superposición visual de bordes (plan/ajuste_posicion_fichas.md):
          // las fichas calzan exacto borde-a-borde, y su borde negro de 1px más la
          // drop-shadow del slot se tocan haciendo parecer que se montan. Se encogen
          // 1.5px por lado dentro del slot (gap uniforme) y se eleva el orden de capas
          // del resaltado (última jugada / dobles) para que su brillo no se recorte.
          const slotZ = esUltima ? 6 : play.tile.left === play.tile.right ? 2 : 1;
          const slotStyle = ocultaPorVuelo
            ? { ...play.style, position: 'absolute', zIndex: slotZ, opacity: 0 }
            : { ...play.style, position: 'absolute', zIndex: slotZ };
          return (
          <div
            key={`tile-slot-${play.tile.left}-${play.tile.right}-${play.extreme || 'C'}-${i}`}
            className={`tile-slot${mostrarLastPlayed ? ' last-played' : ''}${ocultaPorVuelo ? ' tile-slot-en-vuelo' : ''}${conColor}`}
            style={slotStyle}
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
        {selectedTile && !interaccionBloqueada && (!ctx.egoId || gameState.currentTurn === ctx.egoId) && layout.interactiveRectangles.map((rect, i) => (
          <div 
            key={`interactive-rect-${rect.extreme}-${i}`}
            className="interactive-rect"
            style={{...rect.style, position: 'absolute'}}
            onClick={() => {
              registrarOrigenHumano({
                tile: selectedTile,
                playerId: ctx.egoId || gameState.currentTurn || null,
                extreme: rect.extreme,
              });
              playTile(selectedTile, rect.extreme);
            }}
          />
        ))}
        </div>
      </div>
      {/* Mensaje guía minimalista en esquina inferior derecha al seleccionar una ficha */}
      {guiaJugada && (
        <div
          className={`table-play-hint ${guiaJugada.tipo}`}
          role="status"
          aria-live="polite"
        >
          <span className="table-play-hint-dot" aria-hidden="true" />
          <span className="table-play-hint-text">
            <strong>{guiaJugada.titulo}:</strong> {guiaJugada.detalle}
          </span>
        </div>
      )}
      {/* Botón táctil para pasar turno cuando no hay jugadas válidas disponibles (solo tras abrirse la mesa) */}
      {esModoMovil && !selectedTile && !interaccionBloqueada && (!ctx.egoId || gameState.currentTurn === ctx.egoId) && !gameState.hasValidMoves && (gameState.board || []).length > 0 && (
        <BarraColocar
          extremos={[]}
          ficha={null}
          puedePasar
          onPasar={() => passTurn()}
        />
      )}
      <FichaVoladoraOverlay
        vuelo={vueloActivo}
        containerRef={containerRef}
        onCompletar={completarVuelo}
        colorPips={modoColorActivo}
        playerColorClass={colorJugadorVuelo}
      />
    </div>
  );
};

export default Table;
