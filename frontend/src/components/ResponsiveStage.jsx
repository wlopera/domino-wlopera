import React, { useEffect, useState } from 'react';

// Resolución lógica base del juego. Altura lógica de seguridad fija (820).
//
// El ancho lógico tiene DOS modos, según `designW`:
//   - `null` (POR DEFECTO, modo ESTUDIO/BOTS): sigue siendo fluido
//     (stageW = vw / k) para devorar las franjas muertas laterales.
//   - `DESIGN_W` (modo MULTIJUGADOR): ancho FIJO. Todos los clientes del mismo
//     torneo tienen que calcular la MISMA `tableWidth` porque de ella salen los
//     topes de la mesa (LIMITS en geometryUtils.js) y por tanto el punto exacto
//     en el que la cadena de fichas gira. Con el ancho fluido, `stageW` depende
//     SOLO de la proporción de la ventana (stageW = vw·820/vh), de modo que un
//     cliente 16:9 giraba a las 7 fichas por tramo y uno 21:9 a las 9: mismo
//     `board` del backend, dos mesas distintas en pantalla.
//     El ancho fijo se centra con `offsetX` y escala con un `k` tipo "contain":
//     en una ventana más estrecha que 1440/820 (≈16:9.1) el alto también baja en
//     lugar de recortar los extremos del tablero, que es lo que dejaría las
//     zonas interactivas fuera del contenedor (overflow:hidden en Table.css:7).
export const DESIGN_W = 1440;
export const DESIGN_H = 820;

// Alturas lógicas alternativas SOLO para el modo estudio. En estudio `designW`
// es null (ancho fluido), así que no hay invariante de sincronía entre clientes
// que preservar y se puede agrandar el tablero antes de renderizar.
// En un teléfono apaisado (390px reales) k = 390/820 = 0.476 deja las fichas de
// la mano en 42x22px reales. Con DISENO_MOVIL_H = 620 la k sube a 0.63 y todo
// crece un 32%. NO se usa en multijugador: ahí el ancho fijo es obligatorio
// (ver el bloque de comentario de arriba y App.jsx, caso 'juego').
export const DISENO_MOVIL_H = 620;

// Umbral por debajo del cual se considera "móvil". No es una detección de
// dispositivo: es una consecuencia de la escala. k >= 0.62 significa que el
// stage entra casi a 1:1 y los controles ya son grandes sin contra-escalar.
// Umbral por debajo del cual se considera "móvil". No es una detección de
// dispositivo: es una consecuencia de la escala. k >= 0.62 significa que el
// stage entra casi a 1:1 y los controles ya son grandes sin contra-escalar.
const K_PICO = 0.62;

function esDispositivoTactil() {
  if (typeof window === 'undefined') return false;
  return Boolean(
    window.matchMedia?.('(pointer: coarse)').matches ||
    'ontouchstart' in window ||
    (navigator.maxTouchPoints && navigator.maxTouchPoints > 0)
  );
}

// Calcula {k, offsetX, offsetY, stageW, rotarHorizontal, rotacionDeg, esVertical}
// a partir del viewport y del modo de ancho.
function medir(designH, designW, rotacionInvertida = false) {
  const vw = typeof window !== 'undefined' ? window.innerWidth : DESIGN_W;
  const vh = typeof window !== 'undefined' ? window.innerHeight : DESIGN_H;
  const targetW = designW || DESIGN_W;

  const esTactil = esDispositivoTactil();
  const esVertical = vh > vw;

  // En celulares o pantallas táctiles cuando el dispositivo se abre o sostiene en vertical,
  // FORZAMOS la orientación horizontal rotando el lienzo 90 grados.
  // De esta manera el juego SIEMPRE corre en horizontal aprovechando todo el ancho de pantalla.
  const rotarHorizontal = esTactil && esVertical;

  const vwEfectivo = rotarHorizontal ? vh : vw;
  const vhEfectivo = rotarHorizontal ? vw : vh;

  const k = Math.min(vhEfectivo / designH, vwEfectivo / targetW);
  const stageW = targetW;
  const offsetX = (vwEfectivo - stageW * k) / 2;
  const offsetY = (vhEfectivo - designH * k) / 2;

  // 90deg por defecto para girar hacia la izquierda; -90deg si se pulsa invertir giro
  const rotacionDeg = rotarHorizontal ? (rotacionInvertida ? -90 : 90) : 0;

  return { k, offsetX, offsetY, stageW, rotarHorizontal, rotacionDeg, esVertical };
}

// Hook que calcula el factor de escala uniforme k y el ancho lógico del stage.
// `designW` = 1440 por defecto, asegurando coincidencia de medidas en bots y multijugador.
//
// Además escucha `visualViewport` (no solo `window.resize`): en iOS/Android la
// barra de URL y el teclado no siempre disparan `resize`, y sin esto el stage se
// quedaba con el alto viejo, con la mesa cortada abajo.
export function useGlobalScale(designH = DESIGN_H, designW = DESIGN_W, rotacionInvertida = false) {
  const [scale, setScale] = useState(() => medir(designH, designW, rotacionInvertida));
  // Solo se usa para forzar un re-render cuando cambia el visual viewport; el
  // valor de `k` sale siempre de `medir()`, igual que antes.
  const [, setVvTick] = useState(0);

  useEffect(() => {
    const recalcular = () => setScale(medir(designH, designW, rotacionInvertida));
    const onViewport = () => setVvTick((t) => t + 1);

    recalcular();
    window.addEventListener('resize', recalcular);
    window.addEventListener('orientationchange', recalcular);
    document.addEventListener('fullscreenchange', recalcular);
    document.addEventListener('webkitfullscreenchange', recalcular);

    const vv = window.visualViewport;
    if (vv) {
      vv.addEventListener('resize', onViewport);
      vv.addEventListener('scroll', onViewport);
    }
    return () => {
      window.removeEventListener('resize', recalcular);
      window.removeEventListener('orientationchange', recalcular);
      document.removeEventListener('fullscreenchange', recalcular);
      document.removeEventListener('webkitfullscreenchange', recalcular);
      if (vv) {
        vv.removeEventListener('resize', onViewport);
        vv.removeEventListener('scroll', onViewport);
      }
    };
  }, [designH, designW, rotacionInvertida]);

  return scale;
}

// Envuelve cualquier vista de juego para escalarla proporcionalmente.
// Mantiene el lienzo de 1440x820 matemáticamente centrado sin sesgo lateral ni vertical.
//
// Publica `--k` en el stage: los carriles que deben conservar un tamaño REAL
// en píxeles (el riel de botones derecho, los chats docking) lo usan para
// contra-escalar con `scale(1 / var(--k))` y compensar el stage.
const ResponsiveStage = ({ children, designH = DESIGN_H, designW = DESIGN_W }) => {
  const [rotacionInvertida, setRotacionInvertida] = useState(false);
  const scale = useGlobalScale(designH, designW, rotacionInvertida);
  const { k, stageW, rotarHorizontal, rotacionDeg } = scale;
  const esMovil = k < K_PICO;

  // Intenta bloquear la pantalla en horizontal de forma nativa al interactuar con el juego
  useEffect(() => {
    const intentarLock = async () => {
      try {
        if (window.screen?.orientation?.lock) {
          await window.screen.orientation.lock('landscape');
        }
      } catch (_) {}
    };

    window.addEventListener('touchstart', intentarLock, { once: true });
    window.addEventListener('click', intentarLock, { once: true });
    return () => {
      window.removeEventListener('touchstart', intentarLock);
      window.removeEventListener('click', intentarLock);
    };
  }, []);

  return (
    <div className={`responsive-app stage-root-contenedor${esMovil ? ' es-movil' : ''}${rotarHorizontal ? ' vista-rotada-horizontal' : ''}`}>
      <div
        className={`responsive-stage responsive-stage-canvas${rotarHorizontal ? ' stage-rotado-horizontal' : ''}`}
        style={{
          width: `${stageW}px`,
          height: `${designH}px`,
          transform: `translate(-50%, -50%) ${rotacionDeg ? `rotate(${rotacionDeg}deg) ` : ''}scale(${k})`,
          transformOrigin: 'center center',
          willChange: 'transform',
          '--k': k,
        }}
      >
        {children}
      </div>
    </div>
  );
};

export default ResponsiveStage;