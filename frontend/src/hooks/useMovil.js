import { useEffect, useState } from 'react';

// Deteccion de dispositivo tactil / movil.
//
// `width` y `height` son el LAYOUT viewport (window.inner*) y son los que se
// usan para calcular la escala del stage (ResponsiveStage.jsx). Se mantienen a
// proposito tal cual para no cambiar el comportamiento de escritorio ni el
// punto de giro de la cadena en multijugador (ver ARCHITECTURE.md §3).
//
// `altoVisible` es el VISUAL viewport, que en un telefono encoge cuando la
// barra de URL se expande o cuando se abre el teclado. Sirve para decidir si
// hay que.readaptar (p.ej. no exigir 44px de alto real si el teclado esta
// tapando la pantalla), nunca para el calculo de `k`.
export function useMovil() {
  const [metrics, setMetrics] = useState(() => medir());

  useEffect(() => {
    const onChange = () => setMetrics(medir());
    const vv = typeof window !== 'undefined' ? window.visualViewport : null;

    onChange();
    window.addEventListener('resize', onChange);
    window.addEventListener('orientationchange', onChange);
    if (vv) {
      // El teclado en Android/iOS no dispara `resize` de window de forma fiable,
      // pero si redimensiona el visualViewport.
      vv.addEventListener('resize', onChange);
      vv.addEventListener('scroll', onChange);
    }
    return () => {
      window.removeEventListener('resize', onChange);
      window.removeEventListener('orientationchange', onChange);
      if (vv) {
        vv.removeEventListener('resize', onChange);
        vv.removeEventListener('scroll', onChange);
      }
    };
  }, []);

  // Coarse = dedo. Los hibridos (touchscreen + mouse) cuentan como tactiles a
  // proposito: tienen el dedo disponible y el stage escalado por debajo de 1
  // requiere areas tactiles igual que en el telefono.
  const esTactil =
    typeof window !== 'undefined' &&
    (window.matchMedia?.('(pointer: coarse)').matches ||
      'ontouchstart' in window ||
      (navigator.maxTouchPoints || 0) > 0);

  return {
    width: metrics.width,
    height: metrics.height,
    altoVisible: metrics.altoVisible,
    esTactil,
    esVertical: metrics.height > metrics.width,
    // Pantalla baja: el landscape de un telefono (390 de alto) o una tablet
    // apaisada. Es el corte que usa el CSS para compactar el riel y las manos.
    esPantallaCorta: metrics.height <= 500,
  };
}

export default useMovil;

function medir() {
  if (typeof window === 'undefined') {
    return { width: 0, height: 0, altoVisible: 0 };
  }
  const vv = window.visualViewport;
  return {
    width: window.innerWidth,
    height: window.innerHeight,
    altoVisible: vv ? vv.height : window.innerHeight,
  };
}