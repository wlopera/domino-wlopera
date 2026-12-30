import { useState, useRef, useEffect, useCallback } from 'react';

const MARGIN = 6;

function clampRect(rect, minWidth, minHeight) {
  if (typeof window === 'undefined') return rect;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const maxW = Math.max(minWidth, vw - MARGIN * 2);
  const maxH = Math.max(minHeight, vh - MARGIN * 2);
  const width = Math.max(minWidth, Math.min(maxW, Math.round(rect.width)));
  const height = Math.max(minHeight, Math.min(maxH, Math.round(rect.height)));
  const minX = MARGIN - Math.max(0, width - 160);
  const maxX = Math.max(MARGIN, vw - Math.min(width, 160) - MARGIN);
  const maxY = Math.max(MARGIN, vh - 52);
  const x = Math.max(minX, Math.min(maxX, Math.round(rect.x)));
  const y = Math.max(MARGIN, Math.min(maxY, Math.round(rect.y)));
  return { x, y, width, height };
}

function calcInitialRect({ initialWidth, initialHeight, minWidth, minHeight, initialX, initialY }) {
  if (typeof window === 'undefined') {
    return {
      x: initialX ?? 40,
      y: initialY ?? 36,
      width: initialWidth,
      height: initialHeight
    };
  }
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const width = Math.min(initialWidth, Math.max(minWidth, vw - 24));
  const height = Math.min(initialHeight, Math.max(minHeight, vh - 24));
  const x = typeof initialX === 'number' ? initialX : Math.max(MARGIN, Math.round((vw - width) / 2));
  const y = typeof initialY === 'number' ? initialY : Math.max(MARGIN, Math.round((vh - height) / 2));
  return clampRect({ x, y, width, height }, minWidth, minHeight);
}

/**
 * Hook reutilizable para hacer cualquier modal movible (desde su cabecera)
 * y redimensionable desde los 8 extremos (n, s, e, w, ne, nw, se, sw).
 */
export function useVentanaModal({
  initialWidth = 720,
  initialHeight = 560,
  minWidth = 320,
  minHeight = 220,
  initialX = null,
  initialY = null
} = {}) {
  const [rect, setRect] = useState(() =>
    calcInitialRect({ initialWidth, initialHeight, minWidth, minHeight, initialX, initialY })
  );
  const [interactuando, setInteractuando] = useState(false);

  const modalRef = useRef(null);
  const rectRef = useRef(rect);
  const dragRef = useRef(null);
  const resizeRef = useRef(null);

  useEffect(() => {
    rectRef.current = rect;
  }, [rect]);

  useEffect(() => {
    const onResizeWindow = () => {
      setRect((prev) => clampRect(prev, minWidth, minHeight));
    };
    window.addEventListener('resize', onResizeWindow);
    return () => window.removeEventListener('resize', onResizeWindow);
  }, [minWidth, minHeight]);

  useEffect(() => {
    const onPointerMove = (e) => {
      if (dragRef.current) {
        const { startX, startY, origX, origY, width, height } = dragRef.current;
        const dx = e.clientX - startX;
        const dy = e.clientY - startY;
        const vw = window.innerWidth;
        const vh = window.innerHeight;
        const minX = MARGIN - Math.max(0, width - 160);
        const maxX = Math.max(MARGIN, vw - Math.min(width, 160) - MARGIN);
        const maxY = Math.max(MARGIN, vh - 52);
        const nextX = Math.max(minX, Math.min(maxX, origX + dx));
        const nextY = Math.max(MARGIN, Math.min(maxY, origY + dy));
        setRect({
          x: Math.round(nextX),
          y: Math.round(nextY),
          width,
          height
        });
      } else if (resizeRef.current) {
        const { dir, startX, startY, origX, origY, origW, origH } = resizeRef.current;
        const dx = e.clientX - startX;
        const dy = e.clientY - startY;
        const vw = window.innerWidth;
        const vh = window.innerHeight;

        let nextX = origX;
        let nextY = origY;
        let nextW = origW;
        let nextH = origH;

        if (dir.includes('e')) {
          const maxW = Math.max(minWidth, vw - origX - MARGIN);
          nextW = Math.max(minWidth, Math.min(maxW, origW + dx));
        }
        if (dir.includes('s')) {
          const maxH = Math.max(minHeight, vh - origY - MARGIN);
          nextH = Math.max(minHeight, Math.min(maxH, origH + dy));
        }
        if (dir.includes('w')) {
          const rightEdge = origX + origW;
          const clampedX = Math.max(MARGIN, Math.min(rightEdge - minWidth, origX + dx));
          nextX = clampedX;
          nextW = rightEdge - clampedX;
        }
        if (dir.includes('n')) {
          const bottomEdge = origY + origH;
          const clampedY = Math.max(MARGIN, Math.min(bottomEdge - minHeight, origY + dy));
          nextY = clampedY;
          nextH = bottomEdge - clampedY;
        }

        setRect({
          x: Math.round(nextX),
          y: Math.round(nextY),
          width: Math.round(nextW),
          height: Math.round(nextH)
        });
      }
    };

    const onPointerUp = () => {
      if (dragRef.current || resizeRef.current) {
        dragRef.current = null;
        resizeRef.current = null;
        setInteractuando(false);
      }
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
    };
  }, [minWidth, minHeight]);

  const iniciarArrastre = useCallback((e) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    if (
      e.target &&
      e.target.closest &&
      e.target.closest('button, a, input, select, textarea, [data-no-drag]')
    ) {
      return;
    }
    e.preventDefault();
    const actual = rectRef.current;
    const domRect = modalRef.current ? modalRef.current.getBoundingClientRect() : null;
    dragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      origX: actual.x,
      origY: actual.y,
      width: domRect ? Math.round(domRect.width) : actual.width,
      height: domRect ? Math.round(domRect.height) : actual.height
    };
    setInteractuando(true);
  }, []);

  const iniciarRedimension = useCallback((dir, e) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.preventDefault();
    e.stopPropagation();
    const actual = rectRef.current;
    const domRect = modalRef.current ? modalRef.current.getBoundingClientRect() : null;
    resizeRef.current = {
      dir,
      startX: e.clientX,
      startY: e.clientY,
      origX: actual.x,
      origY: actual.y,
      origW: domRect ? Math.round(domRect.width) : actual.width,
      origH: domRect ? Math.round(domRect.height) : actual.height
    };
    setInteractuando(true);
  }, []);

  const setVentanaRect = useCallback(
    (nextRect) => {
      setRect((prev) => {
        const merged = typeof nextRect === 'function' ? nextRect(prev) : { ...prev, ...nextRect };
        return clampRect(merged, minWidth, minHeight);
      });
    },
    [minWidth, minHeight]
  );

  return {
    modalRef,
    rect,
    setVentanaRect,
    interactuando,
    iniciarArrastre,
    iniciarRedimension,
    ventanaStyle: {
      position: 'fixed',
      left: `${rect.x}px`,
      top: `${rect.y}px`,
      width: `${rect.width}px`,
      height: `${rect.height}px`,
      maxWidth: 'none',
      maxHeight: 'none',
      margin: 0
    }
  };
}

export default useVentanaModal;
