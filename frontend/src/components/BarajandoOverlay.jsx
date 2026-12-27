import React, { useMemo, useRef, useState, useEffect } from 'react';
import Tile from './Tile';
import './BarajandoOverlay.css';

// ============================================================
// INTRO VISUAL DE BARAJADO LIMPIO SOBRE EL PAÑO VERDE
// - Sin tapete marrón artificial ni letreros superpuestos.
// - Mesa y jugadores visibles desde el primer segundo.
// - Atriles limpios (solo nombres) durante el barajo.
// - Reparto por grupos: 7 fichas abajo, 7 a la derecha, 7 arriba y 7 a la izquierda.
// - 1 segundo de espera con fichas ubicadas antes de que inicie la partida.
// ============================================================

const FICHAS_POR_MANO = 7;
const rand = (min, max) => Math.random() * (max - min) + min;

// Orden estricto de reparto solicitado por el usuario:
// 1) Abajo, 2) Derecha, 3) Arriba, 4) Izquierda
const ORDEN_GRUPOS = {
  3: 0, // Mano 3: Abajo (Humano / William)
  2: 1, // Mano 2: Derecha (Huracán / María)
  0: 2, // Mano 0: Arriba (Tigre / Carlos)
  1: 3, // Mano 1: Izquierda (Halcón / Violeta)
};

const BarajandoOverlay = ({ fase }) => {
  const containerRef = useRef(null);
  const [destCoords, setDestCoords] = useState(null);

  // Medición dinámica de los 4 atriles en el DOM real para precisión subpíxel
  useEffect(() => {
    const calcularDestinos = () => {
      if (!containerRef.current) return;
      const overlayRect = containerRef.current.getBoundingClientRect();
      const cx = overlayRect.left + overlayRect.width / 2;
      const cy = overlayRect.top + overlayRect.height / 2;

      const elTop = document.querySelector('.area-top .player-hand') || document.querySelector('.area-top');
      const elLeft = document.querySelector('.area-left .player-hand') || document.querySelector('.area-left');
      const elRight = document.querySelector('.area-right .player-hand') || document.querySelector('.area-right');
      const elBottom = document.querySelector('.area-bottom .player-hand') || document.querySelector('.area-bottom');

      const getRectDelta = (el, fallbackX, fallbackY) => {
        if (!el) return { dx: fallbackX, dy: fallbackY };
        const r = el.getBoundingClientRect();
        return {
          dx: (r.left + r.width / 2) - cx,
          dy: (r.top + r.height / 2) - cy,
        };
      };

      setDestCoords({
        0: getRectDelta(elTop, 0, -overlayRect.height * 0.38),      // Arriba
        1: getRectDelta(elLeft, -overlayRect.width * 0.38, 0),     // Izquierda
        2: getRectDelta(elRight, overlayRect.width * 0.38, 0),     // Derecha
        3: getRectDelta(elBottom, 0, overlayRect.height * 0.38),   // Abajo
      });
    };

    calcularDestinos();
    window.addEventListener('resize', calcularDestinos);
    return () => window.removeEventListener('resize', calcularDestinos);
  }, []);

  const tiles = useMemo(() => {
    const isMobile = typeof window !== 'undefined' ? window.innerWidth < 650 : false;
    const jitterMax = isMobile ? 55 : 105;
    const getJitter = () => `${Math.round(rand(-jitterMax, jitterMax))}px`;

    const stepRow = isMobile ? 22 : 44;
    const stepCol = isMobile ? 20 : 42;

    const out = [];
    for (let hand = 0; hand < 4; hand++) {
      const grupoIndex = ORDEN_GRUPOS[hand] ?? 0;

      for (let i = 0; i < FICHAS_POR_MANO; i++) {
        let baseDx = 0;
        let baseDy = 0;
        let rot = '0deg';

        if (destCoords && destCoords[hand]) {
          baseDx = destCoords[hand].dx;
          baseDy = destCoords[hand].dy;
        }

        let finalDx = baseDx;
        let finalDy = baseDy;

        if (hand === 0 || hand === 3) {
          // Arriba y Abajo: distribución horizontal
          finalDx += (i - 3) * stepRow;
          rot = '0deg';
        } else {
          // Izquierda y Derecha: distribución vertical
          finalDy += (i - 3) * stepCol;
          rot = '90deg';
        }

        // Reparto por grupos: sale cada grupo secuencialmente (abajo -> derecha -> arriba -> izquierda)
        // con un leve escalonado elegante entre las 7 fichas del grupo
        const dealDelay = (grupoIndex * 0.45 + i * 0.035).toFixed(3);

        out.push({
          id: `${hand}-${i}`,
          j1x: getJitter(), j1y: getJitter(), r1: `${Math.round(rand(-35, 35))}deg`,
          j2x: getJitter(), j2y: getJitter(), r2: `${Math.round(rand(-35, 35))}deg`,
          dx: `${Math.round(finalDx)}px`,
          dy: `${Math.round(finalDy)}px`,
          rotDeal: rot,
          delShuffle: `${rand(0, 0.7).toFixed(2)}s`,
          delDeal: `${dealDelay}s`,
        });
      }
    }
    return out;
  }, [destCoords]);

  return (
    <div ref={containerRef} className={`barajando-overlay fase-${fase}`} aria-hidden="true">
      {tiles.map((t) => (
        <div
          key={t.id}
          className="barajando-ficha"
          style={{
            '--j1x': t.j1x, '--j1y': t.j1y, '--r1': t.r1,
            '--j2x': t.j2x, '--j2y': t.j2y, '--r2': t.r2,
            '--dx': t.dx, '--dy': t.dy,
            '--rotDeal': t.rotDeal,
            '--delShuffle': t.delShuffle, '--delDeal': t.delDeal,
          }}
        >
          <Tile
            isFaceUp={false}
            style={{
              width: '100%',
              height: '100%',
              position: 'relative',
              cursor: 'default',
            }}
          />
        </div>
      ))}
    </div>
  );
};

export default BarajandoOverlay;