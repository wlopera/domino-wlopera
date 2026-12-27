export function isApiFullscreenActive() {
  return typeof document !== 'undefined' && !!(
    document.fullscreenElement ||
    document.webkitFullscreenElement ||
    document.mozFullScreenElement ||
    document.msFullscreenElement
  );
}

export function isBrowserFullscreenActive() {
  if (typeof window === 'undefined') return false;
  try {
    if (typeof window.matchMedia === 'function' && window.matchMedia('(display-mode: fullscreen)').matches) {
      return true;
    }
  } catch {
    // Algunos navegadores antiguos no soportan display-mode
  }
  return false;
}

export function isFullscreenActive() {
  return isApiFullscreenActive() || isBrowserFullscreenActive();
}

function invocarFullscreenSeguro(fn, contexto) {
  if (typeof fn !== 'function') return Promise.resolve(false);
  try {
    const resultado = fn.call(contexto);
    if (resultado && typeof resultado.then === 'function') {
      return resultado.then(() => true).catch(() => false);
    }
    return Promise.resolve(true);
  } catch {
    return Promise.resolve(false);
  }
}

export function togglePantallaCompleta() {
  if (typeof document === 'undefined') return Promise.resolve(false);

  if (isApiFullscreenActive()) {
    const exitFn =
      document.exitFullscreen ||
      document.webkitExitFullscreen ||
      document.mozCancelFullScreen ||
      document.msExitFullscreen;
    return invocarFullscreenSeguro(exitFn, document);
  }

  // Si la pantalla completa fue activada con F11 del navegador, la API JS
  // no tiene permiso para cerrarla; evitamos apilar requestFullscreen encima.
  if (isBrowserFullscreenActive()) {
    return Promise.resolve('f11');
  }

  const el = document.documentElement || document.body;
  if (!el) return Promise.resolve(false);
  const reqFn =
    el.requestFullscreen ||
    el.webkitRequestFullscreen ||
    el.mozRequestFullScreen ||
    el.msRequestFullscreen;
  return invocarFullscreenSeguro(reqFn, el);
}

export function suscribirCambioFullscreen(callback) {
  if (typeof document === 'undefined' || typeof window === 'undefined') {
    return () => {};
  }
  const notificar = () => callback(isFullscreenActive());
  document.addEventListener('fullscreenchange', notificar);
  document.addEventListener('webkitfullscreenchange', notificar);
  document.addEventListener('mozfullscreenchange', notificar);
  document.addEventListener('MSFullscreenChange', notificar);
  window.addEventListener('resize', notificar);

  let mediaQuery = null;
  if (typeof window.matchMedia === 'function') {
    mediaQuery = window.matchMedia('(display-mode: fullscreen)');
    if (typeof mediaQuery.addEventListener === 'function') {
      mediaQuery.addEventListener('change', notificar);
    }
  }

  return () => {
    document.removeEventListener('fullscreenchange', notificar);
    document.removeEventListener('webkitfullscreenchange', notificar);
    document.removeEventListener('mozfullscreenchange', notificar);
    document.removeEventListener('MSFullscreenChange', notificar);
    window.removeEventListener('resize', notificar);
    if (mediaQuery && typeof mediaQuery.removeEventListener === 'function') {
      mediaQuery.removeEventListener('change', notificar);
    }
  };
}

export function isLandscape() {
  if (typeof window === 'undefined') return true;
  if (window.screen && window.screen.orientation && window.screen.orientation.type) {
    return window.screen.orientation.type.startsWith('landscape');
  }
  return window.innerWidth > window.innerHeight;
}

export async function toggleOrientacionHorizontal(onAvisoManual) {
  if (typeof window === 'undefined') return;

  // 1. Asegurar pantalla completa primero (obligatorio para screen.orientation.lock)
  if (!isFullscreenActive()) {
    try {
      const el = document.documentElement;
      if (el.requestFullscreen) {
        await el.requestFullscreen();
      } else if (el.webkitRequestFullscreen) {
        await el.webkitRequestFullscreen();
      }
    } catch (_) {}
  }

  // 2. Intentar bloqueo con Screen Orientation API
  if (window.screen && window.screen.orientation && typeof window.screen.orientation.lock === 'function') {
    try {
      const landscape = isLandscape();
      if (!landscape) {
        await window.screen.orientation.lock('landscape');
      } else {
        await window.screen.orientation.lock('portrait').catch(() => {
          if (window.screen.orientation.unlock) window.screen.orientation.unlock();
        });
      }
      return;
    } catch (_) {}
  }

  // 3. Fallback: avisar al usuario para giro físico si el navegador no soporta lock (iOS/Safari)
  if (typeof onAvisoManual === 'function') {
    onAvisoManual();
  }
}
