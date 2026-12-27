export function isFullscreenActive() {
  return typeof document !== 'undefined' && !!(
    document.fullscreenElement ||
    document.webkitFullscreenElement ||
    document.mozFullScreenElement ||
    document.msFullscreenElement
  );
}

export function togglePantallaCompleta() {
  if (typeof document === 'undefined') return;
  if (!isFullscreenActive()) {
    const el = document.documentElement;
    if (el.requestFullscreen) {
      el.requestFullscreen().catch(() => {});
    } else if (el.webkitRequestFullscreen) {
      el.webkitRequestFullscreen().catch(() => {});
    } else if (el.mozRequestFullScreen) {
      el.mozRequestFullScreen().catch(() => {});
    } else if (el.msRequestFullscreen) {
      el.msRequestFullscreen().catch(() => {});
    }
  } else {
    if (document.exitFullscreen) {
      document.exitFullscreen().catch(() => {});
    } else if (document.webkitExitFullscreen) {
      document.webkitExitFullscreen().catch(() => {});
    } else if (document.mozCancelFullScreen) {
      document.mozCancelFullScreen().catch(() => {});
    } else if (document.msExitFullscreen) {
      document.msExitFullscreen().catch(() => {});
    }
  }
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
