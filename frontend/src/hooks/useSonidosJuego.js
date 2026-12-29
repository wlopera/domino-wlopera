import { useEffect, useRef } from 'react';
import tocarAudio, { playMp3 } from '../utils/audioEngine';
import { suscribirEventosVuelo, hayVueloFichaActivo } from './useVueloFicha';

// ============================================================
// HOOK DE SONIDOS DEL JUEGO
// Vincula los efectos de sonido a la evolución del estado de la
// partida (estudio o red). Se llama con el gameState/salaState vivo.
//   golpe          -> se coordina con useVueloFicha (suena al aterrizar
//                     o de inmediato si el vuelo se omite; silencio si delta !== 1)
//   pase           -> un jugador pasó el turno
//   inicio_juego   -> arrancó una partida/torneo (mp3)
//   ganar_partida  -> se ganó una partida/ronda (mp3)
//   ganar_torneo   -> se ganó el torneo completo (mp3)
// Los mp3 se agregan MANUALMENTE en frontend/public/sounds/ y solo
// suenan si el sonido maestro está activado (botón 🔊).
// ============================================================

export default function useSonidosJuego(state) {
  const teniaEstado = useRef(Boolean(state));
  const prevBoardLen = useRef(Array.isArray(state?.board) ? state.board.length : 0);
  const prevRonda = useRef(null);
  const prevPaseKey = useRef(null);
  const prevGameOver = useRef(false);
  const eventoMotorRef = useRef(null);
  const ultimoVueloGolpeRef = useRef(null);

  useEffect(() => {
    const desuscribir = suscribirEventosVuelo((evento) => {
      if (!evento || !evento.tipo) return;

      if (evento.tipo === 'inicio') {
        eventoMotorRef.current = { tipo: 'inicio', boardLength: evento.boardLength };
        return;
      }

      if (evento.tipo === 'aterrizaje') {
        if (evento.motivo === 'jugada-solapada') return;
        if (evento.vueloId !== undefined && evento.vueloId !== null) {
          if (ultimoVueloGolpeRef.current === evento.vueloId) return;
          ultimoVueloGolpeRef.current = evento.vueloId;
        }
        tocarAudio('golpe');
        return;
      }

      if (evento.tipo === 'omitido') {
        eventoMotorRef.current = { tipo: 'omitido', boardLength: evento.boardLength };
        if (evento.motivo !== 'ficha-invalida') {
          tocarAudio('golpe');
        }
        return;
      }

      if (evento.tipo === 'cancelado_silencioso') {
        eventoMotorRef.current = null;
      }
    });

    return desuscribir;
  }, []);

  useEffect(() => {
    if (!state) {
      teniaEstado.current = false;
      prevBoardLen.current = 0;
      prevRonda.current = null;
      prevPaseKey.current = null;
      prevGameOver.current = false;
      eventoMotorRef.current = null;
      return;
    }

    const esEstadoInicial = !teniaEstado.current;
    teniaEstado.current = true;

    const boardLen = Array.isArray(state.board) ? state.board.length : 0;
    const ronda = state.roundNumber || 0;
    const prevLen = prevBoardLen.current;
    const cambioRonda = prevRonda.current !== null && ronda !== 0 && ronda !== prevRonda.current;
    const delta = boardLen - prevLen;

    // Nueva ronda / arranque del juego: suena la entrada (mp3).
    if (ronda && ronda !== prevRonda.current) {
      playMp3('inicio_juego');
      prevRonda.current = ronda;
    }

    const registroMotor = eventoMotorRef.current;
    eventoMotorRef.current = null;

    // Silencio total si es estado inicial/reconexión, cambio de ronda o salto no unitario (Undo, reconexión, carga, barajado).
    if (!esEstadoInicial && !cambioRonda && delta === 1) {
      const gestionadoPorVuelo =
        (registroMotor &&
          registroMotor.boardLength === boardLen &&
          (registroMotor.tipo === 'inicio' || registroMotor.tipo === 'omitido')) ||
        hayVueloFichaActivo();

      // Respaldo inmediato si no hubo motor de vuelo gestionando esta jugada.
      if (!gestionadoPorVuelo) {
        tocarAudio('golpe');
      }
    }
    prevBoardLen.current = boardLen;

    // Alguien pasó el turno: contempla las 3 fuentes entre modos
    // (BotsAvanzados/GuestBots: lastPassedId + consecutivePasses, Red/TorneoIA:
    // ultimaJugada.accion === 'PASO', Estudio: semáforo ROJO). Se limpia cuando
    // deja de haber pase para no silenciar pases simples posteriores.
    const consecutivePasses = state.consecutivePasses || 0;
    let paseKey = null;
    if (consecutivePasses > 0 && state.lastPassedId) {
      paseKey = `${ronda}|${boardLen}|${state.lastPassedId}|${consecutivePasses}`;
    } else if (state.ultimaJugada && state.ultimaJugada.accion === 'PASO') {
      const autorPase = state.ultimaJugada.jugador || state.ultimaJugada.nombre || state.lastPassedId || '';
      paseKey = `${ronda}|${boardLen}|${autorPase}|${consecutivePasses}`;
    } else if (state.semaforo && state.semaforo.color === 'RED') {
      paseKey = `${ronda}|${boardLen}|${state.semaforo.jugador || ''}|${consecutivePasses}`;
    }
    if (!paseKey) {
      prevPaseKey.current = null;
    } else if (paseKey !== prevPaseKey.current) {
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