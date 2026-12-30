import React, { useMemo, useRef, useState, useEffect, useCallback } from 'react';
import { LogOut, Play, Trophy, Volume2, VolumeX, Maximize, Minimize } from 'lucide-react';
import { useRed } from '../../context/NetworkContext';
import useSonidosJuego from '../../hooks/useSonidosJuego';
import { toggleSonido, setSonidoActivado } from '../../utils/audioEngine';
import { togglePantallaCompleta, isFullscreenActive } from '../../utils/pantallaCompleta';
import { obtenerNombreSalidor, formatearEquipoTotales, nombreCamelCase } from '../../utils/nombre';
import { obtenerMetaNivelBot, AVISO_RAYOS_X_N7 } from '../../utils/catalogoNivelesBot';
import PlayerHand from '../PlayerHand';
import Table from '../Table';
import RoundResultsModal from '../RoundResultsModal';
import ChampionModal from '../ChampionModal';
import ConfettiOverlay from '../ConfettiOverlay';
import BarajandoOverlay from '../BarajandoOverlay';
import useBarajando from '../../hooks/useBarajando';

const POS = ['bottom', 'right', 'top', 'left'];
const posDe = (silla, sillaHumano) => POS[((silla - sillaHumano) % 4 + 4) % 4];

const NOOP = () => {};

const NetworkGame = ({ onVolver }) => {
  const { salaState, finPartida, sala, miSesion, jugar, pasar, nuevaRonda, cerrarPartida, irAlPanel } = useRed();
  const [selectedTile, setSelectedTile] = useState(null);
  const [showResults, setShowResults] = useState(false);
  const [showConfetti, setShowConfetti] = useState(false);
  const [showChampion, setShowChampion] = useState(false);
  // Sonido maestro (efectos + mp3 de eventos). Desactivado por defecto.
  const [sonidoOn, setSonidoOn] = useState(false);
  useEffect(() => {
    setSonidoActivado(false);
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
    }
  }, [salaState && salaState.currentTurn]);

  // Al finalizar una ronda: revelar manos (backend ya lo hace) y abrir
  // AUTOMÁTICAMENTE la modal de resultados (sin papelillos durante la partida;
  // los papelillos solo salen al haber campeón por 30 s).
  const prevGameOver = useRef(salaState && !!salaState.gameOver);
  useEffect(() => {
    if (salaState && salaState.gameOver && !prevGameOver.current) {
      prevGameOver.current = true;
      const hayCampeon = finPartida && finPartida.matchWinnerTeamId;
      if (!hayCampeon) setShowResults(true);
    }
  }, [salaState && salaState.gameOver, finPartida]);

  // Cuando se inicia la siguiente ronda (gameOver pasa a false), apagar confetti
  // y cerrar automáticamente los modales de la ronda anterior en TODOS los dispositivos.
  useEffect(() => {
    if (salaState && !salaState.gameOver) {
      prevGameOver.current = false;
      setShowConfetti(false);
      setShowResults(false);
      setShowChampion(false);
    }
  }, [salaState && salaState.gameOver]);

  // Cuando alguien llega a 100 (campeón): mostrar modal de campeón y papelillos por 30 s.
  useEffect(() => {
    if (finPartida && finPartida.matchWinnerTeamId) {
      setShowChampion(true);
      setShowResults(false);
      setShowConfetti(true);
      const timer = setTimeout(() => setShowConfetti(false), 30000);
      return () => clearTimeout(timer);
    }
    return undefined;
  }, [finPartida]);

  // Cerrar modales con la tecla Escape.
  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== 'Escape' || e.repeat) return;
      setIsInspectionMode(false);
      setShowResults(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Modo Inspección Táctico (Zoom de Mesa por doble clic / doble toque): estado puramente local frontend
  const [isInspectionMode, setIsInspectionMode] = useState(false);
  const toggleInspectionMode = useCallback(() => {
    setIsInspectionMode((prev) => !prev);
  }, []);

  const [esFullscreen, setEsFullscreen] = useState(isFullscreenActive);
  useEffect(() => {
    const onFs = () => setEsFullscreen(isFullscreenActive());
    document.addEventListener('fullscreenchange', onFs);
    document.addEventListener('webkitfullscreenchange', onFs);
    return () => {
      document.removeEventListener('fullscreenchange', onFs);
      document.removeEventListener('webkitfullscreenchange', onFs);
    };
  }, []);

  const terminada = !!(sala && sala.estado === 'FINALIZADA');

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
      colorPips: false,
      startGame: NOOP,
      restartRound: NOOP,
      roundResult: finPartida,
      egoId: (miSesion && miSesion.id) || null,
      mostrarGuiaJugada: salaState.mostrarGuiaJugada !== false,
      barajandoActivo,
      barajandoFase,
      senalRapidaEvento: salaState.senalRapidaEvento || null,
    };
  }, [salaState, selectedTile, jugar, pasar, finPartida, miSesion, barajandoActivo, barajandoFase]);

  const handleNextGame = useCallback(() => {
    setShowResults(false);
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
  const esMiTurno = !barajandoActivo && !salaState.barajando && !salaState.gameOver && salaState.currentTurn === miId;

  const nivelSalaNum = salaState.nivelBots ?? (sala && sala.nivelBots) ?? 5;
  const metaNivelSala = obtenerMetaNivelBot(nivelSalaNum, 5);
  const esSalaRayosX = Boolean(
    salaState.requiereAvisoRayosX ||
    (sala && sala.requiereAvisoRayosX) ||
    metaNivelSala.esRayosX
  );

  return (
    <div className={`red-view ${isInspectionMode ? 'modo-inspeccion' : ''} ${esMiTurno ? 'mi-turno-movil' : ''}`}>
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

      <button
        type="button"
        className="btn-pantalla-completa-superior red-fs-btn"
        onClick={togglePantallaCompleta}
        title={esFullscreen ? 'Salir de pantalla completa' : 'Pantalla Completa'}
        aria-label="Alternar pantalla completa"
      >
        {esFullscreen ? <Minimize size={18} /> : <Maximize size={18} />}
      </button>

      {/* Panel informativo */}
      <div className="red-equipos-panel">
        <div className="red-equipos-titulo red-equipos-titulo-flex">
          <span>🀄 {sala ? sala.nombre_sala : 'Partida'}</span>
          <span
            className={`red-level-badge nivel-${metaNivelSala.nivel}${esSalaRayosX ? ' rayos-x' : ''}`}
            title={metaNivelSala.tooltip || metaNivelSala.etiqueta}
          >
            {esSalaRayosX ? `⚠️ ${metaNivelSala.badge}` : metaNivelSala.badge}
          </span>
        </div>
        <div className="red-equipo-linea"><span className="red-pto-dot r1" />{formatearEquipoTotales(equiposNombre.team1.name)} — <b>{marcador.team1 ?? 0}</b></div>
        <div className="red-equipo-linea"><span className="red-pto-dot r2" />{formatearEquipoTotales(equiposNombre.team2.name)} — <b>{marcador.team2 ?? 0}</b></div>
        {esSalaRayosX && (
          <div className="red-rayos-x-hud-note" title={AVISO_RAYOS_X_N7.textoSala}>
            ⚠️ {AVISO_RAYOS_X_N7.textoCorto}
          </div>
        )}
      </div>

      {/* Iconos de mesa (lucide, mismo orden pedido y colores de los bots):
          1º Sonido (azul Halcón) · 2º Resultados (amarillo Tigre)
          3º Siguiente (verde humano, solo admin, entre rondas)
          4º Cerrar partida (rojo Huracán, solo admin). */}
      <div className="red-mesa-icons">
        <button
          type="button"
          className={`red-mesa-icon-btn music-toggle ${sonidoOn ? 'on' : 'off'}`}
          onClick={handleToggleSonido}
          title={sonidoOn ? 'Apagar sonido' : 'Encender sonido'}
          aria-label={sonidoOn ? 'Apagar sonido' : 'Encender sonido'}
        >
          {sonidoOn ? <Volume2 size={20} /> : <VolumeX size={20} />}
        </button>
        <button className="red-mesa-icon-btn trophy-ico" onClick={() => setShowResults(true)} title="Ver resultados del torneo" aria-label="Ver resultados del torneo"><Trophy size={20} /></button>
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
          <span className="red-ulj-dot" aria-hidden="true" />
          <span className="red-ulj-texto">
            <strong>{nombreCamelCase(salaState.ultimaJugada.nombre, true)}</strong>
            {salaState.ultimaJugada.accion === 'PASO' ? ' pasó' : ` jugó ${salaState.ultimaJugada.ficha}`}
          </span>
        </div>
      ) : (!barajandoActivo && !salaState.barajando && (salaState.board || []).length === 0 && obtenerNombreSalidor(salaState)) ? (
        <div className="red-ultima-jugada inicio">
          <span className="red-ulj-dot" aria-hidden="true" />
          <span className="red-ulj-texto">
            Inicia <strong>{obtenerNombreSalidor(salaState)}</strong>
          </span>
        </div>
      ) : null}

      <div className="green-game-mat red-game-mat">
        <div className="red-game-board">
          <div className="area-top">
            {porPos.top && <PlayerHand player={porPos.top} position="top" lastPassedId={salaState.lastPassedId} jugarBots={false} adjustMode={false} game={facade} egoId={miId} isInspectionMode={isInspectionMode} barajandoActivo={barajandoActivo} barajandoFase={barajandoFase} />}
          </div>
          <div className="area-middle">
            <div className="area-left">
              {porPos.left && <PlayerHand player={porPos.left} position="left" lastPassedId={salaState.lastPassedId} jugarBots={false} adjustMode={false} game={facade} egoId={miId} isInspectionMode={isInspectionMode} barajandoActivo={barajandoActivo} barajandoFase={barajandoFase} />}
            </div>
            <Table game={facade} onToggleInspection={toggleInspectionMode} isInspectionMode={isInspectionMode} />
            <div className="area-right">
              {porPos.right && <PlayerHand player={porPos.right} position="right" lastPassedId={salaState.lastPassedId} jugarBots={false} adjustMode={false} game={facade} egoId={miId} isInspectionMode={isInspectionMode} barajandoActivo={barajandoActivo} barajandoFase={barajandoFase} />}
            </div>
          </div>
          <div className="area-bottom">
            {porPos.bottom && <PlayerHand player={porPos.bottom} position="bottom" lastPassedId={salaState.lastPassedId} jugarBots={false} adjustMode={false} game={facade} egoId={miId} isInspectionMode={isInspectionMode} barajandoActivo={barajandoActivo} barajandoFase={barajandoFase} />}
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

      {/* Confetti únicamente al haber un campeón del torneo (30 s) */}
      {showConfetti && jugarAcabo && (
        <ConfettiOverlay
          magnitud="partida"
          durMs={30000}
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