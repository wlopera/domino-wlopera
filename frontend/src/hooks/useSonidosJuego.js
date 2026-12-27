import { useEffect, useRef } from 'react';
import tocarAudio, { playMp3 } from '../utils/audioEngine';

// ============================================================
// HOOK DE SONIDOS DEL JUEGO
// Vincula los efectos de sonido a la evolución del estado de la
// partida (estudio o red). Se llama con el gameState/salaState vivo.
//   golpe          -> aumentó el nº de fichas del tablero (alguien jugó)
//   pase           -> un jugador pasó el turno
//   inicio_juego   -> arrancó una partida/torneo (mp3)
//   ganar_partida  -> se ganó una partida/ronda (mp3)
//   ganar_torneo   -> se ganó el torneo completo (mp3)
// Los mp3 se agregan MANUALMENTE en frontend/public/sounds/ y solo
// suenan si el sonido maestro está activado (botón 🔊).
// ============================================================

export default function useSonidosJuego(state) {
  const prevBoardLen = useRef(0);
  const prevRonda = useRef(null);
  const prevPaseKey = useRef(null);
  const prevGameOver = useRef(false);

  useEffect(() => {
    if (!state) return;

    const boardLen = (state.board || []).length;
    const ronda = state.roundNumber || 0;

    // Nueva ronda / arranque del juego: suena la entrada (mp3).
    if (ronda && ronda !== prevRonda.current) {
      playMp3('inicio_juego');
      prevRonda.current = ronda;
    }

    // Alguien jugó una ficha (el tablero creció respecto al estado anterior).
    if (boardLen > prevBoardLen.current) tocarAudio('golpe');
    prevBoardLen.current = boardLen;

    // Alguien pasó el turno: en la red llega ultimaJugada; en estudio el
    // semáforo ROJO. La clave incluye consecutivePasses para evitar repetir
    // el efecto cuando el servidor reemite el mismo estado.
    const paseKey = (state.ultimaJugada && state.ultimaJugada.accion === 'PASO')
      ? `${state.ultimaJugada.jugador || ''}|${state.consecutivePasses || 0}`
      : (state.semaforo && state.semaforo.color === 'RED'
        ? `${state.semaforo.jugador || ''}|${state.consecutivePasses || 0}`
        : null);
    if (paseKey && paseKey !== prevPaseKey.current) {
      prevPaseKey.current = paseKey;
      tocarAudio('pase');
    }

    // Fin de la partida: victoria de partida o del torneo (mp3).
    const over = !!state.gameOver;
    if (over && !prevGameOver.current) {
      if (state.matchWinnerTeamId) playMp3('ganar_torneo');
      else playMp3('ganar_partida');
    }
    prevGameOver.current = over;
  }, [state]);
}