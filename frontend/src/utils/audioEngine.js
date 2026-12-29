// ============================================================
// MOTOR DE AUDIO EN TIEMPO REAL (Web Audio API)
// Sintetiza los efectos sin depender de archivos mp3, por lo que
// funciona idéntico en Chrome, Firefox y Edge. El contexto se
// crea/desbloquea con la primera interacción del usuario (regla de
// autoplay de los navegadores), que ya ocurre al escribir nombre y
// presionar "Crear"/"Conectarse".
// ============================================================

let ctx = null;
const mp3Activos = new Set();

// Sonido MAESTRO global (efectos + mp3 de eventos). DESACTIVADO por
// defecto al arrancar el juego; se enciende con el botón 🔊 del frontend.
let sonidoActivado = false;

export function getSonidoActivado() {
  return sonidoActivado;
}

export function setSonidoActivado(on) {
  sonidoActivado = !!on;
  if (sonidoActivado) {
    desbloquear();
    return;
  }
  mp3Activos.forEach((audio) => {
    try {
      audio.pause();
    } catch {
      /* noop */
    }
  });
  mp3Activos.clear();
}

// Alterna el sonido maestro y devuelve el nuevo estado (true = encendido).
export function toggleSonido() {
  setSonidoActivado(!sonidoActivado);
  return sonidoActivado;
}

function asegurarCtx() {
  if (!ctx || ctx.state === 'closed') {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      ctx = new AC();
    } catch {
      return null;
    }
  }
  if (ctx.state !== 'running') {
    ctx.resume().catch(() => {});
  }
  return ctx;
}

// Habilita el contexto tras gestos del usuario y al volver a la pestaña.
function desbloquear() {
  const c = asegurarCtx();
  if (!c) return;
  if (c.state !== 'running') {
    c.resume().catch(() => {});
    try {
      const silencio = c.createBuffer(1, 1, 22050);
      const src = c.createBufferSource();
      src.buffer = silencio;
      src.connect(c.destination);
      src.start(0);
    } catch {
      /* noop */
    }
  }
}

function alInteractuar() {
  if (ctx && ctx.state === 'running') return;
  desbloquear();
}

if (typeof window !== 'undefined') {
  window.addEventListener('pointerdown', alInteractuar, { passive: true });
  window.addEventListener('click', alInteractuar, { passive: true });
  window.addEventListener('touchend', alInteractuar, { passive: true });
  window.addEventListener('keydown', alInteractuar, { passive: true });
}

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && sonidoActivado && ctx && ctx.state !== 'running') {
      desbloquear();
    }
  });
}

function tono(freq, start, dur, type = 'sine', gain = 0.35, attack = 0.01, release = 0.15, dest = null) {
  const c = ctx;
  const base = c.currentTime + 0.005;
  const osc = c.createOscillator();
  const g = c.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, base + start);
  g.gain.setValueAtTime(0.0001, base + start);
  g.gain.exponentialRampToValueAtTime(gain, base + start + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, base + start + dur);
  osc.connect(g);
  g.connect(dest || c.destination);
  osc.start(base + start);
  osc.stop(base + start + dur + release);
}

function ruido(start, dur = 0.2, gain = 0.15, filterFreq = 4000, dest = null) {
  const c = ctx;
  const base = c.currentTime + 0.005;
  const bufLen = Math.max(1, Math.floor(c.sampleRate * dur));
  const buf = c.createBuffer(1, bufLen, c.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < bufLen; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / bufLen);
  const src = c.createBufferSource();
  src.buffer = buf;
  const filter = c.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = filterFreq;
  const g = c.createGain();
  g.gain.setValueAtTime(gain, base + start);
  g.gain.exponentialRampToValueAtTime(0.0001, base + start + dur);
  src.connect(filter);
  filter.connect(g);
  g.connect(dest || c.destination);
  src.start(base + start);
}

// Efectos sintetizados. Cada función recibe un multiplicador de volumen.
// SOLO se conservan los sonidos de las fichas al golpear la mesa (golpe)
// y al pasar el turno (pase).
const SYNTHESIS = {
  // Golpe seco de la ficha contra el fieltro verde.
  golpe(v) {
    tono(120, 0, 0.12, 'sine', 0.5 * v, 0.005, 0.1);
    tono(85, 0, 0.16, 'triangle', 0.35 * v, 0.005, 0.12);
    ruido(0, 0.07, 0.2 * v, 1200);
  },

  // 'Plop' de pasar el turno.
  pase(v) {
    tono(300, 0, 0.09, 'sine', 0.28 * v, 0.01, 0.08);
    tono(220, 0.09, 0.14, 'sine', 0.22 * v, 0.01, 0.12);
    tono(160, 0.22, 0.2, 'sine', 0.16 * v, 0.01, 0.18);
  },
};

// API pública: tocarAudio('golpe') o tocarAudio('pase', volumen).
export default function tocarAudio(nombre, volumen = 1) {
  if (!sonidoActivado) return false;
  const c = asegurarCtx();
  if (!c) return false;
  const fn = SYNTHESIS[nombre];
  if (!fn) return false;
  const vol = volumen || 1;
  const ejecutar = () => {
    try {
      fn(vol);
    } catch {
      /* noop */
    }
  };

  if (c.state === 'running') {
    ejecutar();
    return true;
  }

  c.resume()
    .then(() => {
      if (sonidoActivado && ctx === c && c.state === 'running') {
        ejecutar();
      }
    })
    .catch(() => {});
  return true;
}

// ====================================================================
// EFECTOS MP3 DE EVENTOS (duración máx ~10s)
// Los archivos se agregan MANUALMENTE en frontend/public/sounds/:
//   - inicio_juego.mp3   → al iniciar una partida o el torneo
//   - ganar_partida.mp3  → al ganar una partida (ronda)
//   - ganar_torneo.mp3   → al ganar el torneo completo
// Solamente suenan si el sonido maestro está activado.
// ====================================================================

const SONIDOS_MP3 = {
  inicio_juego: '/sounds/inicio_juego.mp3',
  ganar_partida: '/sounds/ganar_partida.mp3',
  ganar_torneo: '/sounds/ganar_torneo.mp3',
  barajar: '/sounds/effect/DOMINO%20Sonido%20Barajando.mp3',
};

export function playMp3(nombre, volumen = 0.8) {
  if (!sonidoActivado) return null;
  const src = SONIDOS_MP3[nombre];
  if (!src) return null;
  try {
    const audio = new Audio(src);
    const limpiar = () => {
      mp3Activos.delete(audio);
    };
    audio.volume = volumen;
    audio.addEventListener('ended', limpiar, { once: true });
    audio.addEventListener('pause', limpiar, { once: true });
    audio.addEventListener('error', limpiar, { once: true });
    mp3Activos.add(audio);
    audio.play().catch(limpiar);
    return audio;
  } catch {
    return null;
  }
}

export { desbloquear };