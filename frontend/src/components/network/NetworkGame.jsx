import React, { useMemo, useRef, useState, useEffect, useCallback } from 'react';
import { BarChart3, LogOut, Play, Trophy, Volume2, VolumeX, Maximize, Minimize } from 'lucide-react';
import { useRed } from '../../context/NetworkContext';
import useSonidosJuego from '../../hooks/useSonidosJuego';
import { toggleSonido, setSonidoActivado } from '../../utils/audioEngine';
import { togglePantallaCompleta, isFullscreenActive } from '../../utils/pantallaCompleta';
import { obtenerNombreSalidor } from '../../utils/nombre';
import PlayerHand from '../PlayerHand';
import Table from '../Table';
import RoundResultsModal from '../RoundResultsModal';
import ChampionModal from '../ChampionModal';
import ConfettiOverlay from '../ConfettiOverlay';
import BarajandoOverlay from '../BarajandoOverlay';
import useBarajando from '../../hooks/useBarajando';
import PanelAyudaEstrategica from './PanelAyudaEstrategica';

const POS = ['bottom', 'right', 'top', 'left'];
const posDe = (silla, sillaHumano) => POS[((silla - sillaHumano) % 4 + 4) % 4];

const NOOP = () => {};

const NetworkGame = ({ onVolver }) => {
  const { salaState, finPartida, sala, miSesion, jugar, pasar, nuevaRonda, cerrarPartida, irAlPanel, notificar } = useRed();
  const [selectedTile, setSelectedTile] = useState(null);
  const [showResults, setShowResults] = useState(false);
  const [showConfetti, setShowConfetti] = useState(false);
  const [showChampion, setShowChampion] = useState(false);
  // Ayuda estratégica de novatos (plan/Ayuda Flotante.md + plan/Cierre
  // Inteligente.md). Solo existe en el multijugador local y la abre el botón
  // que PlayerHand pinta en la mano del humano durante su propio turno.
  const [ayudaAbierta, setAyudaAbierta] = useState(false);
  const abrirAyuda = useCallback(() => setAyudaAbierta(true), []);
  const cerrarAyuda = useCallback(() => setAyudaAbierta(false), []);
  // Sonido maestro (efectos + mp3 de eventos). Activado por defecto.
  const [sonidoOn, setSonidoOn] = useState(true);
  useEffect(() => {
    setSonidoActivado(true);
  }, []);
  const handleToggleSonido = () => setSonidoOn(toggleSonido());

  // Sonidos del juego vinculados al estado de la sala (red):
  // golpe/pase sintetizados + mp3 de inicio/partida/torneo.
  useSonidosJuego(salaState);

  // Animación visual de barajado sobre la mesa con audio (5 a 8s) antes de cada partida
  const { activo: barajandoActivo, fase: barajandoFase } = useBarajando(salaState);

  const prevTurn = useRef(salaState && salaState.currentTurn);
  useEffect(() => {
    if (salaState && salaState.currentTurn !== prevTurn.current) {
      prevTurn.current = salaState.currentTurn;
      setSelectedTile(null);
      // Cierre 3 de la ayuda (los otros dos son X y clic fuera, dentro del
      // propio panel): la tabla se cierra al cambiar el turno para no
      // dejarla abierta leyendo el turno de otro.
      setAyudaAbierta(false);
    }
  }, [salaState && salaState.currentTurn]);

  // Al finalizar una ronda: mostrar confetti, revelar manos (backend ya lo hace)
  // y abrir AUTOMÁTICAMENTE la modal de resultados para que NADIE se quede colgado.
  const prevGameOver = useRef(salaState && !!salaState.gameOver);
  useEffect(() => {
    if (salaState && salaState.gameOver && !prevGameOver.current) {
      prevGameOver.current = true;
      setShowConfetti(true);
      const hayCampeon = finPartida && finPartida.matchWinnerTeamId;
      if (!hayCampeon) setShowResults(true);
    }
  }, [salaState && salaState.gameOver, finPartida]);

  // Cuando se inicia la siguiente ronda (gameOver pasa a false), apagar confetti.
  useEffect(() => {
    if (salaState && !salaState.gameOver) {
      prevGameOver.current = false;
      setShowConfetti(false);
    }
  }, [salaState && salaState.gameOver]);

  // Cuando alguien llega a 100: mostrar la modal del campeón (sobre los resultados).
  useEffect(() => {
    if (finPartida && finPartida.matchWinnerTeamId) {
      setShowChampion(true);
      setShowResults(false);
    }
  }, [finPartida]);

  // Cerrar modales con la tecla Escape.
  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== 'Escape' || e.repeat) return;
      setIsInspectionMode(false);
      setShowResults(false);
      setShowDebug(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const [colorPipsActivo, setColorPipsActivo] = useState(false);
  // Modo Inspección Táctico (Zoom de Mesa): estado puramente local frontend
  const [isInspectionMode, setIsInspectionMode] = useState(false);
  const toggleInspectionMode = useCallback(() => {
    setIsInspectionMode((prev) => !prev);
  }, []);

  // Estado y sincronización de pantalla completa
  const [esFullscreen, setEsFullscreen] = useState(isFullscreenActive());
  useEffect(() => {
    const handleFS = () => setEsFullscreen(isFullscreenActive());
    document.addEventListener('fullscreenchange', handleFS);
    document.addEventListener('webkitfullscreenchange', handleFS);
    return () => {
      document.removeEventListener('fullscreenchange', handleFS);
      document.removeEventListener('webkitfullscreenchange', handleFS);
    };
  }, []);


  const terminada = !!(sala && sala.estado === 'FINALIZADA');
  const partidaFinalizada = !!(salaState && salaState.gameOver) || terminada;

  const facade = useMemo(() => {
    if (!salaState) return null;
    return {
      gameState: salaState,
      selectedTile,
      setSelectedTile,
      playTile: (tile, extreme) => jugar(tile, extreme),
      passTurn: () => pasar(),
      adjustMode: false,
      paused: false,
      togglePause: NOOP,
      setTableWidth: NOOP,
      tableWidth: 800,
      marcarDev: false,
      colorPips: partidaFinalizada && colorPipsActivo,
      startGame: NOOP,
      restartRound: NOOP,
      roundResult: finPartida,
      egoId: (miSesion && miSesion.id) || null,
      barajandoActivo,
      barajandoFase,
    };
  }, [salaState, selectedTile, jugar, pasar, finPartida, miSesion, partidaFinalizada, colorPipsActivo, barajandoActivo, barajandoFase]);

  const handleNextGame = useCallback(() => {
    setShowResults(false);
    setColorPipsActivo(false);
    nuevaRonda();
  }, [nuevaRonda]);

  if (!salaState || !salaState.players || !facade) {
    return (
      <div className="red-view">
        <div className="red-body">
          <p className="red-hint">Cargando partida...</p>
        </div>
      </div>
    );
  }

  const miId = (miSesion && miSesion.id) || null;
  const jugadores = salaState.players || [];
  const miSilla = jugadores.find((j) => j.id === miId);
  const sillaHumano = (miSilla && miSilla.silla) ?? 0;
  const porPos = { bottom: null, right: null, top: null, left: null };
  jugadores.forEach((j) => {
    porPos[posDe(j.silla, sillaHumano)] = j;
  });

  const marcador = (salaState.teamScores) || {};
  const equiposNombre = (salaState.teams) || { team1: { name: 'team1' }, team2: { name: 'team2' } };
  // id -> nombre del jugador (para mostrar quién ganó cada ronda en el modal).
  const nombresJugador = Object.fromEntries(jugadores.map((j) => [j.id, j.name]));

  const esCreador = !!(sala && sala.creador_id === miId);
  const gameWinner = finPartida && finPartida.matchWinnerTeamId;
  const jugarAcabo = !!gameWinner;
  const puedeSiguiente = esCreador && !jugarAcabo && !!salaState.gameOver;

  return (
    <div className={`red-view ${isInspectionMode ? 'modo-inspeccion' : ''}`}>
      {/* Botón flotante: Zoom Mesa (al activarse, el zoom se controla y cierra con la botonera [✕]) */}
      {!isInspectionMode && (
        <button
          type="button"
          className="btn-lupa-zoom"
          onClick={toggleInspectionMode}
          title="Modo Inspección: Zoom de Mesa"
          aria-label="Zoom de mesa"
        >
          🔍 Zoom Mesa
        </button>
      )}

      {/* Botón flotante de Pantalla Completa para ganar espacio ocultando la barra de URL */}
      <button
        type="button"
        className="btn-pantalla-completa-superior red-fs-btn"
        onClick={togglePantallaCompleta}
        title={esFullscreen ? 'Salir de pantalla completa' : 'Pantalla Completa (Ocultar barra de URL)'}
        aria-label="Alternar pantalla completa"
      >
        {esFullscreen ? <Minimize size={18} /> : <Maximize size={18} />}
      </button>


      {/* Panel informativo */}
      <div className="red-equipos-panel">
        <div className="red-equipos-titulo">🀄 {sala ? sala.nombre_sala : 'Partida'}</div>
        <div className="red-equipo-linea"><span className="red-pto-dot r1" />{equiposNombre.team1.name} — <b>{marcador.team1 ?? 0}</b></div>
        <div className="red-equipo-linea"><span className="red-pto-dot r2" />{equiposNombre.team2.name} — <b>{marcador.team2 ?? 0}</b></div>
      </div>

      {/* Iconos de mesa (lucide, mismo orden pedido y colores de los bots):
          1º Sonido (azul Halcón) · 2º Resultados (amarillo Tigre)
          3º Análisis (solo con la partida finalizada) · 4º Siguiente
          (verde humano, solo admin, entre rondas)
          5º Cerrar partida (rojo Huracán, solo admin). */}
      <div className="red-mesa-icons">
        <button
          className={`red-mesa-icon-btn music-toggle ${sonidoOn ? 'on' : 'off'}`}
          onClick={handleToggleSonido}
          title={sonidoOn ? 'Apagar sonido' : 'Encender sonido'}
          aria-label={sonidoOn ? 'Apagar sonido' : 'Encender sonido'}
        >
          {sonidoOn ? <Volume2 size={20} /> : <VolumeX size={20} />}
        </button>
        <button className="red-mesa-icon-btn trophy-ico" onClick={() => setShowResults(true)} title="Ver resultados del torneo" aria-label="Ver resultados del torneo"><Trophy size={20} /></button>
        {/* 3º Análisis (público, solo al terminar la partida): lo usa todo el
            mundo, no aplica la restricción de turno del HUD. */}
        {partidaFinalizada && (
          <button
            className="red-mesa-icon-btn analysis-ico"
            onClick={abrirAyuda}
            title="Ver el análisis de la partida"
            aria-label="Ver el análisis de la partida"
          >
            <BarChart3 size={20} />
          </button>
        )}
        {puedeSiguiente && (
          <button className="red-mesa-icon-btn next-game" onClick={handleNextGame} title="Siguiente partida" aria-label="Siguiente partida"><Play size={20} /></button>
        )}
        {esCreador && (
          <button
            className="red-mesa-icon-btn exit"
            onClick={() => { if (window.confirm('¿Cerrar la partida y liberar la sala?')) cerrarPartida(); }}
            title="Cerrar partida y liberar la sala"
            aria-label="Cerrar partida y liberar la sala"
          ><LogOut size={20} /></button>
        )}
      </div>

      {/* Última jugada (o quién inicia antes de jugarse la primera ficha) */}
      {salaState.ultimaJugada ? (
        <div className={`red-ultima-jugada ${salaState.ultimaJugada.accion === 'PASO' ? 'pase' : 'jugada'}`}>
          🀄 {salaState.ultimaJugada.nombre}
          {salaState.ultimaJugada.accion === 'PASO' ? ' pasó' : ` jugó ${salaState.ultimaJugada.ficha}`}
        </div>
      ) : (!barajandoActivo && !salaState.barajando && (salaState.board || []).length === 0 && obtenerNombreSalidor(salaState)) ? (
        <div className="red-ultima-jugada inicio">
          🀄 Inicia: {obtenerNombreSalidor(salaState)}
        </div>
      ) : null}

      {/* Tabla de análisis para novatos: se renderiza antes del tapete para que
          quede por encima en el orden de apilado. Se alimenta solo de salaState
          (morf del observador + board + dealtHands), sin pedir nada al backend. */}
      {ayudaAbierta && (
        <PanelAyudaEstrategica
          salaState={salaState}
          egoId={miId}
          onClose={cerrarAyuda}
          colorPipsActivo={colorPipsActivo}
          onToggleColorPips={() => setColorPipsActivo((prev) => !prev)}
          partidaFinalizada={partidaFinalizada}
        />
      )}

      <div className="green-game-mat red-game-mat">
        <div className="red-game-board">
          <div className="area-top">
            {porPos.top && <PlayerHand player={porPos.top} position="top" lastPassedId={salaState.lastPassedId} jugarBots={false} adjustMode={false} game={facade} egoId={miId} onAbrirAyuda={partidaFinalizada ? null : abrirAyuda} isInspectionMode={isInspectionMode} barajandoActivo={barajandoActivo} barajandoFase={barajandoFase} />}
          </div>
          <div className="area-middle">
            <div className="area-left">
              {porPos.left && <PlayerHand player={porPos.left} position="left" lastPassedId={salaState.lastPassedId} jugarBots={false} adjustMode={false} game={facade} egoId={miId} onAbrirAyuda={partidaFinalizada ? null : abrirAyuda} isInspectionMode={isInspectionMode} barajandoActivo={barajandoActivo} barajandoFase={barajandoFase} />}
            </div>
            <Table game={facade} onToggleInspection={toggleInspectionMode} isInspectionMode={isInspectionMode} />
            <div className="area-right">
              {porPos.right && <PlayerHand player={porPos.right} position="right" lastPassedId={salaState.lastPassedId} jugarBots={false} adjustMode={false} game={facade} egoId={miId} onAbrirAyuda={partidaFinalizada ? null : abrirAyuda} isInspectionMode={isInspectionMode} barajandoActivo={barajandoActivo} barajandoFase={barajandoFase} />}
            </div>
          </div>
          <div className="area-bottom">
            {porPos.bottom && <PlayerHand player={porPos.bottom} position="bottom" lastPassedId={salaState.lastPassedId} jugarBots={false} adjustMode={false} game={facade} egoId={miId} onAbrirAyuda={partidaFinalizada ? null : abrirAyuda} isInspectionMode={isInspectionMode} barajandoActivo={barajandoActivo} barajandoFase={barajandoFase} />}
          </div>
        </div>
      </div>

      {/* Overlay de sala realmente cerrada */}
      {terminada && (
        <div className="red-overlay">
          <div className="red-overlay-card">
            <h2>{jugarAcabo ? '🏆 Torneo finalizado' : '🏁 Partida finalizada'}</h2>
            <p>
              {jugarAcabo
                ? `${finPartida.matchWinnerTeamName || 'Un equipo'} alcanzó ${finPartida.winScore || 100} puntos y es el campeón del torneo.`
                : (finPartida && finPartida.mensaje ? finPartida.mensaje
                  : (sala && sala.motivo_fin ? `Motivo: ${sala.motivo_fin}.` : 'Se cerró la partida de la red local.'))}
            </p>
            <div className="red-actions">
              <button className="red-btn" onClick={irAlPanel}>Volver al panel</button>
            </div>
          </div>
        </div>
      )}

      {/* Confetti al finalizar ronda (o celebración ampliada si hubo campeón) */}
      {showConfetti && (
        <ConfettiOverlay
          magnitud={jugarAcabo ? 'partida' : 'ronda'}
          durMs={jugarAcabo ? 16000 : null}
        />
      )}

      {/* Animación sobre la mesa con audio de barajado antes de cada partida */}
      {barajandoActivo && (
        <BarajandoOverlay fase={barajandoFase} />
      )}

      {/* Modal de resultados del torneo */}
      {showResults && (
        <RoundResultsModal
          matchHistory={salaState.matchHistory || []}
          teamScores={marcador}
          teamNames={equiposNombre}
          playerNames={nombresJugador}
          onClose={() => setShowResults(false)}
          onNextGame={handleNextGame}
          esCreador={esCreador}
          hayCampeon={jugarAcabo}
        />
      )}

      {/* Modal de campeonato */}
      {showChampion && finPartida && finPartida.matchWinnerTeamId && (
        <ChampionModal
          championTeamName={finPartida.matchWinnerTeamName || (finPartida.matchWinnerTeamId === 'team1' ? equiposNombre.team1.name : equiposNombre.team2.name)}
          loserTeamName={finPartida.matchWinnerTeamId === 'team1' ? equiposNombre.team2.name : equiposNombre.team1.name}
          loserScore={finPartida.teamScores ? finPartida.teamScores[finPartida.matchWinnerTeamId === 'team1' ? 'team2' : 'team1'] : 0}
          onClose={() => setShowChampion(false)}
          persistFireworks={true}
        />
      )}

    </div>
  );
};

export default NetworkGame;