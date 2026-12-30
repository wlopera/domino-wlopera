import React, { useMemo, useState, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowLeft,
  Play,
  Trophy,
  Volume2,
  VolumeX,
  Maximize,
  Minimize,
  Sparkles,
} from 'lucide-react';
import { useTorneoIA } from '../../context/TorneoIAContext';
import useSonidosJuego from '../../hooks/useSonidosJuego';
import { toggleSonido, setSonidoActivado } from '../../utils/audioEngine';
import { togglePantallaCompleta, isFullscreenActive } from '../../utils/pantallaCompleta';
import { obtenerNombreSalidor } from '../../utils/nombre';
import { obtenerMetaNivelBot } from '../../utils/catalogoNivelesBot';
import PlayerHand from '../PlayerHand';
import Table from '../Table';
import RoundResultsModal from '../RoundResultsModal';
import ConfettiOverlay from '../ConfettiOverlay';
import BarajandoOverlay from '../BarajandoOverlay';
import useBarajando from '../../hooks/useBarajando';

const POS = ['bottom', 'right', 'top', 'left'];
const posDe = (silla, sillaBase) => POS[((silla - sillaBase) % 4 + 4) % 4];
const NOOP = () => {};
const CONFETTI_MATCH_DUR_MS = 30000;
const CONFETTI_FADE_MS = 700;

const TorneoIAGame = () => {
  const {
    gameState,
    roundResult,
    ultimoPartidoFinalizado,
    jugarFichaVivo,
    pasarTurnoVivo,
    siguienteManoVivo,
    salirMesaVivo,
  } = useTorneoIA();

  const [selectionState, setSelectionState] = useState({ key: null, tile: null });
  const [resultsState, setResultsState] = useState({ key: null, open: false });
  const [confettiDismissedKey, setConfettiDismissedKey] = useState(null);
  const [isInspectionMode, setIsInspectionMode] = useState(false);
  const [mostrarDockBots, setMostrarDockBots] = useState(true);
  const [sonidoOn, setSonidoOn] = useState(false);
  const [esFullscreen, setEsFullscreen] = useState(isFullscreenActive);

  useEffect(() => {
    setSonidoActivado(false);
  }, []);

  useEffect(() => {
    const onFs = () => setEsFullscreen(isFullscreenActive());
    document.addEventListener('fullscreenchange', onFs);
    document.addEventListener('webkitfullscreenchange', onFs);
    return () => {
      document.removeEventListener('fullscreenchange', onFs);
      document.removeEventListener('webkitfullscreenchange', onFs);
    };
  }, []);

  useSonidosJuego(gameState);
  const { activo: barajandoActivo, fase: barajandoFase } = useBarajando(gameState);

  const meta = (gameState && gameState.torneoIaMeta) || {};
  const gameOver = Boolean(gameState && gameState.gameOver);
  const humanPlayerId = meta.humanPlayerId || null;

  // Clave única por instancia de turno (nunca se repite al volver tu turno 4 jugadas después)
  const selectionTurnKey = gameState
    ? `${meta.matchId || 'm'}_${gameState.roundNumber || 0}_${(gameState.board || []).length}_${gameState.consecutivePasses || 0}_${gameState.currentTurn || ''}`
    : null;

  const rawSelectedTile =
    selectionState && selectionTurnKey && selectionState.key === selectionTurnKey
      ? selectionState.tile
      : null;

  const humanHand = (gameState && gameState.hands && humanPlayerId && gameState.hands[humanPlayerId]) || [];
  const selectedTile =
    !gameOver &&
    !barajandoActivo &&
    !(gameState && gameState.barajando) &&
    rawSelectedTile &&
    humanHand.some(
      (t) =>
        (t.left === rawSelectedTile.left && t.right === rawSelectedTile.right) ||
        (t.left === rawSelectedTile.right && t.right === rawSelectedTile.left)
    )
      ? rawSelectedTile
      : null;

  const setSelectedTile = useCallback(
    (tileOrUpdater) => {
      setSelectionState((prev) => {
        const prevTile = prev && selectionTurnKey && prev.key === selectionTurnKey ? prev.tile : null;
        const nextTile =
          typeof tileOrUpdater === 'function' ? tileOrUpdater(prevTile) : tileOrUpdater;
        return { key: nextTile ? selectionTurnKey : null, tile: nextTile };
      });
    },
    [selectionTurnKey]
  );

  const matchWinnerTeamId =
    (roundResult && roundResult.matchWinnerTeamId) ||
    (gameState && gameState.matchWinnerTeamId) ||
    null;
  const executionMode = meta.executionMode || 'HUMAN_VS_BOTS';
  const esEspectador = executionMode === 'BOTS_VISIBLE';
  const botLevel = meta.botLevel || (meta.nivelBots ? `N${meta.nivelBots}` : 'N5');
  const metaNivelTorneo = obtenerMetaNivelBot(meta.nivelBots ?? botLevel, 5);

  const roundEndKey = gameOver
    ? `${meta.matchId || 'm'}_${gameState.roundNumber || 0}_${matchWinnerTeamId || 'r'}`
    : null;

  // Papelillos únicamente cuando alguien gana el partido llegando a 100 puntos (nunca en manos intermedias ni cohetes)
  const showConfetti =
    Boolean(roundEndKey && matchWinnerTeamId) && confettiDismissedKey !== roundEndKey;
  const showResults =
    resultsState.key === roundEndKey
      ? resultsState.open
      : Boolean(roundEndKey && !matchWinnerTeamId && !esEspectador);

  // Al completar la animación de fiesta de fin de partido, ocultamos el control de papelillos
  useEffect(() => {
    if (!roundEndKey || !matchWinnerTeamId || confettiDismissedKey === roundEndKey) {
      return undefined;
    }
    const timer = setTimeout(() => {
      setConfettiDismissedKey(roundEndKey);
    }, CONFETTI_MATCH_DUR_MS + CONFETTI_FADE_MS);
    return () => clearTimeout(timer);
  }, [roundEndKey, matchWinnerTeamId, confettiDismissedKey]);

  const ocultarPapelillos = useCallback(() => {
    if (roundEndKey) {
      setConfettiDismissedKey(roundEndKey);
    }
  }, [roundEndKey]);

  const abrirResultados = useCallback(() => {
    setResultsState({ key: roundEndKey, open: true });
  }, [roundEndKey]);

  const cerrarResultados = useCallback(() => {
    setResultsState({ key: roundEndKey, open: false });
  }, [roundEndKey]);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== 'Escape' || e.repeat) return;
      setIsInspectionMode(false);
      setResultsState({ key: roundEndKey, open: false });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [roundEndKey]);

  const toggleInspectionMode = useCallback(() => {
    setIsInspectionMode((prev) => !prev);
  }, []);

  const handleToggleSonido = () => setSonidoOn(toggleSonido());

  const handleNextHand = useCallback(() => {
    if (roundEndKey) setConfettiDismissedKey(roundEndKey);
    setResultsState({ key: roundEndKey, open: false });
    siguienteManoVivo();
  }, [roundEndKey, siguienteManoVivo]);

  const handleSalirConfirmado = useCallback(() => {
    if (roundEndKey) {
      setConfettiDismissedKey(roundEndKey);
    }
    setResultsState({ key: null, open: false });
    salirMesaVivo();
  }, [roundEndKey, salirMesaVivo]);

  const handleVolverDashboard = useCallback(() => {
    if (!matchWinnerTeamId && !ultimoPartidoFinalizado) {
      const ok = window.confirm(
        '¿Salir de la mesa y volver al Dashboard del Torneo Bots IA? Este partido volverá a estado PENDIENTE.'
      );
      if (!ok) return;
    }
    handleSalirConfirmado();
  }, [matchWinnerTeamId, ultimoPartidoFinalizado, handleSalirConfirmado]);

  const egoId = esEspectador
    ? '__ESPECTADOR_TORNEO_IA__'
    : humanPlayerId || '__ESPECTADOR_TORNEO_IA__';

  // Objeto fachada con el mismo contrato que GameContext / NetworkGame / TorneoGame
  const facade = useMemo(() => {
    if (!gameState) return null;
    return {
      gameState,
      selectedTile,
      setSelectedTile,
      playTile: (tile, extreme) => {
        setSelectionState({ key: null, tile: null });
        jugarFichaVivo(tile, extreme);
      },
      passTurn: () => {
        setSelectionState({ key: null, tile: null });
        pasarTurnoVivo();
      },
      adjustMode: false,
      paused: false,
      togglePause: NOOP,
      setTableWidth: NOOP,
      tableWidth: 800,
      marcarDev: false,
      colorPips: false,
      showBots: esEspectador,
      startGame: NOOP,
      restartRound: NOOP,
      roundResult,
      egoId,
      barajandoActivo,
      barajandoFase,
      senalRapidaEvento: gameState.senalRapidaEvento || null,
    };
  }, [
    gameState,
    selectedTile,
    setSelectedTile,
    jugarFichaVivo,
    pasarTurnoVivo,
    esEspectador,
    roundResult,
    egoId,
    barajandoActivo,
    barajandoFase,
  ]);

  if (!gameState || !gameState.players || !facade) {
    return (
      <div className="red-view">
        <div className="red-body">
          <div className="torneo-ia-card" style={{ textAlign: 'center' }}>
            <h3>Preparando mesa de Torneo Bots IA...</h3>
            <p className="torneo-ia-hint">Conectando con la mesa del partido.</p>
            <button type="button" className="torneo-ia-btn outline" onClick={handleSalirConfirmado}>
              ← Volver al Dashboard
            </button>
          </div>
        </div>
      </div>
    );
  }

  const jugadores = gameState.players || [];
  const jugadorHumano = humanPlayerId ? jugadores.find((j) => j.id === humanPlayerId) : null;
  const sillaBase = (jugadorHumano && jugadorHumano.silla) ?? 0;
  const porPos = { bottom: null, right: null, top: null, left: null };
  for (let i = 0; i < jugadores.length && i < 4; i += 1) {
    const jugador = jugadores[i];
    if (jugador) {
      porPos[posDe(jugador.silla, sillaBase)] = jugador;
    }
  }

  const marcador = gameState.teamScores || { team1: 0, team2: 0 };
  const equiposNombre = gameState.teams || {
    team1: { name: 'Equipo A' },
    team2: { name: 'Equipo B' },
  };
  const nombresJugador = Object.fromEntries(jugadores.map((j) => [j.id, j.name]));
  const puedeSiguienteMano = !matchWinnerTeamId && gameOver;

  const ganadorNombre = matchWinnerTeamId
    ? equiposNombre[matchWinnerTeamId]
      ? equiposNombre[matchWinnerTeamId].name
      : matchWinnerTeamId
    : '';

  const metricasBots = meta.metricasBots || {};
  const porBotMetricas = metricasBots.porBot || {};
  const resumenN4Ronda = metricasBots.resumenN4 || { total: 0, consensos: 0, desempates: 0 };

  const botsResumen = jugadores
    .filter((j) => j.type === 'bot')
    .map((bot) => {
      const mBot = porBotMetricas[bot.id] || {};
      const totalInicial =
        (gameState.dealtHands && gameState.dealtHands[bot.id] && gameState.dealtHands[bot.id].length) || 7;
      const restantes = gameState.hands && gameState.hands[bot.id] ? gameState.hands[bot.id].length : 0;
      const jugadasFallback = Math.max(0, totalInicial - restantes);
      return {
        id: bot.id,
        name: bot.name,
        nivel: bot.botLevel || botLevel,
        jugadas: typeof mBot.jugadas === 'number' ? mBot.jugadas : jugadasFallback,
        consultasGemini: Number(mBot.consultasGemini) || 0,
        consultasMC: Number(mBot.consultasMC) || 0,
        consultasHeur: Number(mBot.consultasHeur) || 0,
        enTurno: !gameOver && gameState.currentTurn === bot.id,
      };
    });

  const esNivelAvanzado = metaNivelTorneo.nivel >= 4;
  const limiteGeminiMano = Number(meta.geminiMaxLlamadasPorMano) || 0;
  const usadasGeminiMano = Number(meta.llamadasGeminiUsadas) || 0;

  // Botón local en portal (viewport-native) para quitar papelillos incluso con modales abiertas
  const botonQuitarPapelillos = showConfetti ? (
    <button
      type="button"
      className="torneo-ia-btn warn mini torneo-ia-confetti-dismiss"
      onClick={ocultarPapelillos}
      title="Quitar los papelillos de celebración inmediatamente"
      aria-label="Quitar papelillos"
    >
      <Sparkles size={14} /> Quitar papelillos
    </button>
  ) : null;

  return (
    <div className={`red-view ${isInspectionMode ? 'modo-inspeccion' : ''}`}>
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

      {/* Panel de marcador idéntico al Torneo Clásico / Red Local */}
      <div className="red-equipos-panel">
        <div className="red-equipos-titulo torneo-ia-titulo-flex">
          <span>
            🏆 F{meta.fase || 1} · {meta.isTiebreak ? 'Desempate' : `R${meta.ronda || 1}`} ·{' '}
            {esEspectador ? 'Espectador' : 'En Vivo'}
          </span>
          <span
            className={`torneo-ia-level-badge nivel-${metaNivelTorneo.nivel}`}
            title={metaNivelTorneo.etiqueta}
          >
            {metaNivelTorneo.badge}
          </span>
        </div>
        <div className="red-equipo-linea">
          <span className="red-pto-dot r1" />
          {equiposNombre.team1.name} — <b>{marcador.team1 ?? 0}</b>
        </div>
        <div className="red-equipo-linea">
          <span className="red-pto-dot r2" />
          {equiposNombre.team2.name} — <b>{marcador.team2 ?? 0}</b>
        </div>
      </div>

      {/* Controles de mesa idénticos al Torneo Clásico (sin Analizador/Coach) */}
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
        <button
          type="button"
          className="red-mesa-icon-btn trophy-ico"
          onClick={abrirResultados}
          title="Ver marcador de manos"
          aria-label="Ver marcador de manos"
        >
          <Trophy size={20} />
        </button>
        {puedeSiguienteMano && (
          <button
            type="button"
            className="red-mesa-icon-btn next-game"
            onClick={handleNextHand}
            title="Siguiente mano"
            aria-label="Siguiente mano"
          >
            <Play size={20} />
          </button>
        )}
        <button
          type="button"
          className="red-mesa-icon-btn exit"
          onClick={handleVolverDashboard}
          title="Volver al Dashboard del Torneo Bots IA"
          aria-label="Volver al Dashboard del Torneo Bots IA"
        >
          <ArrowLeft size={20} />
        </button>
      </div>

      {gameState.ultimaJugada ? (
        <div
          className={`red-ultima-jugada ${
            gameState.ultimaJugada.accion === 'PASO' ? 'pase' : 'jugada'
          }`}
        >
          🀄 {gameState.ultimaJugada.nombre}
          {gameState.ultimaJugada.accion === 'PASO'
            ? ' pasó'
            : ` jugó ${gameState.ultimaJugada.ficha}`}
        </div>
      ) : (!barajandoActivo && !gameState.barajando && (gameState.board || []).length === 0 && obtenerNombreSalidor(gameState)) ? (
        <div className="red-ultima-jugada inicio">
          🀄 Inicia: {obtenerNombreSalidor(gameState)}
        </div>
      ) : null}

      {/* Panel compacto de métricas por bot en esquina inferior derecha (Jugadas, Gemini, MC y Heurística) */}
      {botsResumen.length > 0 && (
        <div
          className={`torneo-ia-bots-dock ${mostrarDockBots ? '' : 'colapsado'}`}
          aria-label="Jugadas, Gemini, Monte Carlo y Heurística por bot"
        >
          <div className="torneo-ia-bots-dock-head">
            <div className="torneo-ia-bots-dock-meta">
              <span className="torneo-ia-bots-dock-tag">{botLevel}</span>
              {esNivelAvanzado && resumenN4Ronda.total > 0 && (
                <span className="torneo-ia-n4-hud-line" title={`Decisiones del orquestador ${botLevel} en esta mano`}>
                  {resumenN4Ronda.consensos} cons · {resumenN4Ronda.desempates} desemp
                </span>
              )}
              {limiteGeminiMano > 0 && (
                <span
                  className={`torneo-ia-gemini-chip ${
                    meta.botPensando ? 'pensando' : usadasGeminiMano >= limiteGeminiMano ? 'agotado' : 'ok'
                  }`}
                  title="Consultas automáticas de los bots a Gemini en esta mano"
                >
                  <span className="torneo-ia-gemini-dot" aria-hidden="true" />
                  Gem {usadasGeminiMano}/{limiteGeminiMano}
                  {meta.botPensando ? '…' : ''}
                </span>
              )}
            </div>
            <button
              type="button"
              className="torneo-ia-dock-toggle"
              onClick={() => setMostrarDockBots((prev) => !prev)}
              title={mostrarDockBots ? 'Ocultar métricas de bots' : 'Mostrar métricas de bots'}
              aria-label={mostrarDockBots ? 'Ocultar métricas de bots' : 'Mostrar métricas de bots'}
            >
              {mostrarDockBots ? '▾' : '▴ IA'}
            </button>
          </div>
          {mostrarDockBots && (
            <div
              className={`torneo-ia-tile-tracker ${botsResumen.length >= 4 ? 'cuatro-bots' : ''}`}
            >
              {botsResumen.map((bot) => (
                <div
                  key={bot.id}
                  className={`torneo-ia-tile-stat ${bot.enTurno ? 'activo' : ''} ${
                    bot.nivel === 'N4' || bot.nivel === 'N5' || bot.nivel === 'N6' ? 'n4-bot' : ''
                  }`}
                  title={`${bot.name} — Jugadas: ${bot.jugadas}, Gemini: ${bot.consultasGemini}, Monte Carlo: ${bot.consultasMC}, Heurística: ${bot.consultasHeur}`}
                >
                  <span className="torneo-ia-tile-stat-name">{bot.name}</span>
                  <span className="torneo-ia-tile-stat-top">
                    <span className="m-jug" title="Jugadas en esta mano">
                      Jug: <b>{bot.jugadas}</b>
                    </span>
                    <span className="m-sep">·</span>
                    <span className="m-gem" title="Consultas a Gemini">
                      Gem: <b>{bot.consultasGemini}</b>
                    </span>
                  </span>
                  <span className="torneo-ia-tile-stat-metrics">
                    <span className="m-mc" title="Evaluaciones Monte Carlo">
                      MC: <b>{bot.consultasMC}</b>
                    </span>
                    <span className="m-sep">·</span>
                    <span className="m-heur" title="Evaluaciones Heurísticas">
                      Heur: <b>{bot.consultasHeur}</b>
                    </span>
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="green-game-mat red-game-mat">
        <div className="red-game-board">
          <div className="area-top">
            {porPos.top && (
              <PlayerHand
                player={porPos.top}
                position="top"
                lastPassedId={gameState.lastPassedId}
                jugarBots={false}
                adjustMode={false}
                game={facade}
                egoId={egoId}
                isInspectionMode={isInspectionMode}
                barajandoActivo={barajandoActivo}
                barajandoFase={barajandoFase}
              />
            )}
          </div>
          <div className="area-middle">
            <div className="area-left">
              {porPos.left && (
                <PlayerHand
                  player={porPos.left}
                  position="left"
                  lastPassedId={gameState.lastPassedId}
                  jugarBots={false}
                  adjustMode={false}
                  game={facade}
                  egoId={egoId}
                  isInspectionMode={isInspectionMode}
                  barajandoActivo={barajandoActivo}
                  barajandoFase={barajandoFase}
                />
              )}
            </div>
            <Table
              game={facade}
              onToggleInspection={toggleInspectionMode}
              isInspectionMode={isInspectionMode}
            />
            <div className="area-right">
              {porPos.right && (
                <PlayerHand
                  player={porPos.right}
                  position="right"
                  lastPassedId={gameState.lastPassedId}
                  jugarBots={false}
                  adjustMode={false}
                  game={facade}
                  egoId={egoId}
                  isInspectionMode={isInspectionMode}
                  barajandoActivo={barajandoActivo}
                  barajandoFase={barajandoFase}
                />
              )}
            </div>
          </div>
          <div className="area-bottom">
            {porPos.bottom && (
              <PlayerHand
                player={porPos.bottom}
                position="bottom"
                lastPassedId={gameState.lastPassedId}
                jugarBots={false}
                adjustMode={false}
                game={facade}
                egoId={egoId}
                isInspectionMode={isInspectionMode}
                barajandoActivo={barajandoActivo}
                barajandoFase={barajandoFase}
              />
            )}
          </div>
        </div>
      </div>

      {showConfetti && (
        <ConfettiOverlay
          magnitud="partida"
          durMs={CONFETTI_MATCH_DUR_MS}
        />
      )}

      {botonQuitarPapelillos &&
        (typeof document !== 'undefined'
          ? createPortal(botonQuitarPapelillos, document.body)
          : botonQuitarPapelillos)}

      {barajandoActivo && <BarajandoOverlay fase={barajandoFase} />}

      {showResults && (
        <RoundResultsModal
          matchHistory={gameState.matchHistory || []}
          teamScores={marcador}
          teamNames={equiposNombre}
          playerNames={nombresJugador}
          onClose={cerrarResultados}
          onNextGame={
            gameOver
              ? (matchWinnerTeamId ? handleSalirConfirmado : handleNextHand)
              : null
          }
          esCreador={true}
          hayCampeon={Boolean(matchWinnerTeamId)}
          laboratorioAbierto={false}
          draggable={true}
        />
      )}

      {/* Aviso de retorno rápido al finalizar el partido de 100 pts (sin cohetes; los cohetes solo aplican al campeón del torneo) */}
      {(matchWinnerTeamId || ultimoPartidoFinalizado) && !showResults && (
        <div className="red-overlay">
          <div className="red-overlay-card">
            <h2>🏆 Partido de Torneo Bots IA Finalizado</h2>
            <p>
              <strong>{ganadorNombre}</strong> ganó el enfrentamiento ({marcador.team1} -{' '}
              {marcador.team2}). El resultado ya fue registrado en la tabla del torneo.
            </p>
            <div className="red-actions">
              <button type="button" className="red-btn" onClick={handleSalirConfirmado}>
                Volver al Dashboard del Torneo Bots IA
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default TorneoIAGame;
