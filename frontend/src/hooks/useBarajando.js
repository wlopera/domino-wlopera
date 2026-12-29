import { useEffect, useRef, useState } from 'react';
import { playMp3, detenerMp3, suscribirCambioSonido } from '../utils/audioEngine';

// ============================================================
// INTRO DE BARAJADO ANTES DE CADA PARTIDA
// Detecta el arranque de una partida/ronda y muestra la secuencia:
//   shuffle (10 s)  -> las fichas se barajan (con sonido)
//   deal   ( 2 s)   -> se reparten a los 4 jugadores (un poco más lento)
//   ocultar(0.6 s)  -> fundido y desmontaje de la intro
// Se dispara con: primera carga, ronda que sube, tablero que se
// limpia a 0 (♻️ / JSON de reparto) o juego que revive (gameOver
// true->false). Con `control.pausar`/`control.reanudar` se puede
// congelar la partida mientras dura la intro (solo modo estudio).
// ============================================================

const DEAL_MS = 1600;
const FADE_MS = 500;

export default function useBarajando(state, control = {}) {
  const { pausar, reanudar } = control;
  const [activo, setActivo] = useState(false);
  const [fase, setFase] = useState('shuffle'); // shuffle | deal | ocultar
  const prev = useRef(null);
  const activoRef = useRef(false);
  const faseRef = useRef('shuffle');
  const timersRef = useRef([]);
  const audioRef = useRef(null);
  // El control (pausar/reanudar) se guarda en un ref: el effect de detección
  // solo debe depender del estado, no de callbacks que cambian por render.
  const controlRef = useRef(control);
  controlRef.current = control;

  // Si el usuario activa el sonido mientras está barajando y no había pista
  // activa (o ya terminó), iniciamos el audio de barajado de inmediato.
  useEffect(() => {
    return suscribirCambioSonido((on) => {
      if (!on || !activoRef.current || faseRef.current !== 'shuffle') return;
      if (!audioRef.current || audioRef.current.ended) {
        audioRef.current = playMp3('barajar', 0.95, { permitirSilenciado: true });
      }
    });
  }, []);

  // Limpiar temporizadores y audio si el componente se desmonta o el estado
  // cambia de ambiente a mitad de la intro.
  useEffect(() => {
    const activoLocal = activo;
    return () => {
      if (!activoLocal) return;
      timersRef.current.forEach(clearTimeout);
      if (audioRef.current) {
        detenerMp3(audioRef.current);
        audioRef.current = null;
      }
    };
  }, [activo]);

  useEffect(() => {
    if (!state) {
      prev.current = null;
      return;
    }
    const prevS = prev.current;
    prev.current = state;

    const tableroConFichas = (state.board || []).length > 0;
    const manoFinalizada = Boolean(state.gameOver);
    const backendNoBaraja = state.barajando === false;

    // Si el backend ya terminó de barajar o ya hay fichas en mesa (ej. el celular
    // volvió de segundo plano con timers pausados), abortar la intro de inmediato
    // para que no congele ni tape la partida en curso.
    if (activoRef.current) {
      if (tableroConFichas || manoFinalizada || backendNoBaraja) {
        timersRef.current.forEach(clearTimeout);
        timersRef.current = [];
        if (audioRef.current) {
          detenerMp3(audioRef.current);
          audioRef.current = null;
        }
        activoRef.current = false;
        setActivo(false);
      }
      return;
    }

    // Nunca disparar el barajo si la mano ya tiene fichas en mesa, ya terminó,
    // o el backend indica explícitamente que NO está barajando (evita disparos
    // falsos en medio de un partido tras reconexiones o remontajes).
    if (tableroConFichas || manoFinalizada || backendNoBaraja) return;

    const esPrimera = !prevS;
    const rondaCambio = prevS && (state.roundNumber || 0) !== (prevS.roundNumber || 0);
    const tableroLimpiado = prevS && (prevS.board || []).length > 0 && (state.board || []).length === 0;
    const revivio = prevS && !!prevS.gameOver && !state.gameOver;
    if (!(esPrimera || rondaCambio || tableroLimpiado || revivio)) return;

    activoRef.current = true;
    audioRef.current = null;
    timersRef.current = [];
    faseRef.current = 'shuffle';
    setFase('shuffle');
    setActivo(true);

    const { pausar: fnPausar, reanudar: fnReanudar } = controlRef.current;

    // Congelar la partida durante la intro si el llamador lo permite.
    if (typeof fnPausar === 'function' && !state.paused) {
      try { fnPausar(); } catch (e) { /* noop */ }
    }

    // Tiempos coordinados (del backend si existen o calculados localmente):
    // 1. shuffle: 7 a 10 segundos aleatorios de barajado con audio
    // 2. deal: 2.4 segundos de animación visual de reparto a las 4 manos
    // 3. espera: 1.0 segundo de espera con las fichas ya en mano antes de iniciar partida
    const shuffleMs = (state && state.barajandoMs) || (Math.floor(Math.random() * (10000 - 7000 + 1)) + 7000);
    const dealMs = (state && state.repartoMs) || 2400;
    const esperaMs = (state && state.esperaMs) || 1000;
    const fadeMs = 200;

    // Sonido del barajado ('DOMINO Sonido Barajando.mp3')
    audioRef.current = playMp3('barajar', 0.95, { permitirSilenciado: true });

    // 1) Fin de barajado (5-8s) -> detiene audio e inicia simulación de reparto hacia las manos
    const t1 = setTimeout(() => {
      faseRef.current = 'deal';
      setFase('deal');
      if (audioRef.current) {
        detenerMp3(audioRef.current);
        audioRef.current = null;
      }
    }, shuffleMs);

    // 2) Fin de reparto (2.4s) -> fichas en mano, espera 1 segundo antes de iniciar
    const t2 = setTimeout(() => {
      faseRef.current = 'espera';
      setFase('espera');
    }, shuffleMs + dealMs);

    // 3) Fin del 1s de espera -> fundido de salida
    const t3 = setTimeout(() => {
      faseRef.current = 'ocultar';
      setFase('ocultar');
    }, shuffleMs + dealMs + esperaMs);

    // 4) Desmontaje total e inicio real de la partida (no mutar a 'shuffle' para evitar parpadeos visuales)
    const t4 = setTimeout(() => {
      if (typeof fnReanudar === 'function') {
        try { fnReanudar(); } catch (e) { /* noop */ }
      }
      activoRef.current = false;
      setActivo(false);
    }, shuffleMs + dealMs + esperaMs + fadeMs);

    timersRef.current = [t1, t2, t3, t4];
  }, [state]);

  return { activo, fase };
}