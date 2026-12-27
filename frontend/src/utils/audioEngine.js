// ============================================================
// MOTOR DE AUDIO EN TIEMPO REAL (Web Audio API)
// Sintetiza los efectos sin depender de archivos mp3, por lo que
// funciona idéntico en Chrome, Firefox y Edge. El contexto se
// crea/desbloquea con la primera interacción del usuario (regla de
// autoplay de los navegadores), que ya ocurre al escribir nombre y
// presionar "Crear"/"Conectarse".
// ============================================================

let ctx = null;

// Sonido MAESTRO global (efectos + mp3 de eventos). DESACTIVADO por
// defecto al arrancar el juego; se enciende con el botón 🔊 del frontend.
let sonidoActivado = false;

export function setSonidoActivado(on) {
  sonidoActivado = !!on;
  if (sonidoActivado) desbloquear();
}

// Alterna el sonido maestro y devuelve el nuevo estado (true = encendido).
export function toggleSonido() {
  setSonidoActivado(!sonidoActivado);
  return sonidoActivado;
}

function asegurarCtx() {
  if (!ctx) {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      ctx = new AC();
    } catch (e) {
      return null;
    }
  }
  if (ctx.state === 'suspended') {
    ctx.resume().catch(() => {});
  }
  return ctx;
}

// Habilita el contexto tras la primera interacción del usuario.
function desbloquear() {
  const c = asegurarCtx();
  if (c && c.state === 'suspended') c.resume().catch(() => {});
}
if (typeof window !== 'undefined') {
  window.addEventListener('pointerdown', desbloquear, { once: true });
  window.addEventListener('keydown', desbloquear, { once: true });
}

function tono(freq, start, dur, type = 'sine', gain = 0.35, attack = 0.01, release = 0.15, dest = null) {
  const c = ctx;
  const osc = c.createOscillator();
  const g = c.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, c.currentTime + start);
  g.gain.setValueAtTime(0.0001, c.currentTime + start);
  g.gain.exponentialRampToValueAtTime(gain, c.currentTime + start + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, c.currentTime + start + dur);
  osc.connect(g);
  g.connect(dest || c.destination);
  osc.start(c.currentTime + start);
  osc.stop(c.currentTime + start + dur + release);
}

function ruido(start, dur = 0.2, gain = 0.15, filterFreq = 4000, dest = null) {
  const c = ctx;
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
  g.gain.setValueAtTime(gain, c.currentTime + start);
  g.gain.exponentialRampToValueAtTime(0.0001, c.currentTime + start + dur);
  src.connect(filter);
  filter.connect(g);
  g.connect(dest || c.destination);
  src.start(c.currentTime + start);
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
  c.resume && c.resume().catch(() => {});
  try {
    fn(volumen || 1);
    return true;
  } catch (e) {
    return false;
  }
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
    audio.volume = volumen;
    audio.play().catch(() => {});
    return audio;
  } catch {
    return null;
  }
}

export { desbloquear };