import { useEffect } from 'react';

export function useEsc(activo, alCerrar) {
  useEffect(() => {
    if (!activo) return undefined;
    const handler = (e) => {
      if (e.key === 'Escape' && !e.repeat) {
        e.preventDefault();
        if (typeof alCerrar === 'function') alCerrar();
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [activo, alCerrar]);
}

export default useEsc;