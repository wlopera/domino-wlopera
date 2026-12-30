import React, { useMemo, useState, useEffect, useCallback, useRef } from 'react';
import {
  ArrowLeft,
  Brain,
  Play,
  Pause,
  Trophy,
  Volume2,
  VolumeX,
  Settings,
  Eye,
  EyeOff,
  MessageSquare,
  Sparkles,
  Maximize,
  Minimize,
  GraduationCap,
  Palette,
  Film
} from 'lucide-react';
import { useBotsAvanzados } from '../../context/BotsAvanzadosContext';
import useSonidosJuego from '../../hooks/useSonidosJuego';
import { toggleSonido, setSonidoActivado } from '../../utils/audioEngine';
import { togglePantallaCompleta, isFullscreenActive } from '../../utils/pantallaCompleta';
import { obtenerNombreSalidor, formatearEquipoTotales } from '../../utils/nombre';
import { obtenerMetaNivelBot } from '../../utils/catalogoNivelesBot';
import PlayerHand from '../PlayerHand';
import Table from '../Table';
import RoundResultsModal from '../RoundResultsModal';
import ChampionModal from '../ChampionModal';
import ConfettiOverlay from '../ConfettiOverlay';
import BarajandoOverlay from '../BarajandoOverlay';
import useBarajando from '../../hooks/useBarajando';
import AnalizadorIAModal from './AnalizadorIAModal';
import TutorPartidaModal from './TutorPartidaModal';
import CambiarBotsModal from './CambiarBotsModal';

const POS = ['bottom', 'right', 'top', 'left'];
const posDe = (silla, sillaBase) => POS[((silla - sillaBase) % 4 + 4) % 4];
const NOOP = () => {};

const BotsAvanzadosGame = ({ onVolverInicio }) => {
  const {
    gameState,
    roundResult,
    jugarFicha,
    pasarTurno,
    siguienteRonda,
    setPausado,
    setVerFichasBots,
    salirPartida,
    setVista,
    abrirReplay
  } = useBotsAvanzados();

  const [selectedTile, setSelectedTile] = useState(null);
  const [showAnalizador, setShowAnalizador] = useState(false);
  const [analizadorTab, setAnalizadorTab] = useState('coach');
  const [showTutor, setShowTutor] = useState(false);
  const [showCambiarBots, setShowCambiarBots] = useState(false);
  const [coloresJugador, setColoresJugador] = useState(false);
  const [showResults, setShowResults] = useState(false);
  const [showChampion, setShowChampion] = useState(false);
  const [showConfetti, setShowConfetti] = useState(false);
  const [isInspectionMode, setIsInspectionMode] = useState(false);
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

  const currentTurn = gameState ? gameState.currentTurn : null;
  const prevTurn = useRef(currentTurn);
  useEffect(() => {
    if (currentTurn !== prevTurn.current) {
      prevTurn.current = currentTurn;
      setSelectedTile(null);
    }
  }, [currentTurn]);

  const gameOver = Boolean(gameState && gameState.gameOver);
  const matchWinnerTeamId = (roundResult && roundResult.matchWinnerTeamId) || (gameState && gameState.matchWinnerTeamId) || null;

  const prevGameOver = useRef(gameOver);
  useEffect(() => {
    if (gameOver && !prevGameOver.current) {
      prevGameOver.current = true;
      if (matchWinnerTeamId) {
        setShowConfetti(true);
        setShowChampion(true);
        setShowResults(false);
      } else {
        setShowConfetti(false);
        setShowResults(true);
      }
    } else if (!gameOver && prevGameOver.current) {
      prevGameOver.current = false;
      setShowConfetti(false);
      setShowResults(false);
      setShowChampion(false);
    }
  }, [gameOver, matchWinnerTeamId]);

  useEffect(() => {
    if (!showConfetti) return undefined;
    const timer = setTimeout(() => setShowConfetti(false), 30600);
    return () => clearTimeout(timer);
  }, [showConfetti]);

  useEffect(() => {
    const onKey = (e) => {
      if (e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      const k = (e.key || '').toLowerCase();
      if (k === 'i') {
        setAnalizadorTab(gameOver ? 'resumen' : 'coach');
        setShowAnalizador((prev) => !prev);
      } else if (k === 'escape') {
        setIsInspectionMode(false);
        setShowResults(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [gameOver]);

  const toggleInspectionMode = useCallback(() => {
    setIsInspectionMode((prev) => !prev);
  }, []);

  const handleToggleSonido = () => setSonidoOn(toggleSonido());

  const handleSiguienteRonda = useCallback(() => {
    setShowResults(false);
    setShowChampion(false);
    siguienteRonda();
  }, [siguienteRonda]);

  const handleReconfigurar = useCallback(() => {
    setShowCambiarBots(true);
  }, []);

  const handleSalirInicio = useCallback(() => {
    salirPartida();
    if (onVolverInicio) onVolverInicio();
  }, [salirPartida, onVolverInicio]);

  const meta = (gameState && gameState.botsIaMeta) || {};
  const humanPlayerId = meta.humanPlayerId || 'HUMANO_IA';
  const pausado = Boolean(gameState && gameState.paused);
  const verFichasBots = Boolean(meta.verFichasBots);

  // Objeto fachada compatible con Table.jsx y PlayerHand.jsx (cero acoplamiento)
  const facade = useMemo(() => {
    if (!gameState) return null;
    return {
      gameState,
      selectedTile,
      setSelectedTile,
      playTile: (tile, extreme) => jugarFicha(tile, extreme),
      passTurn: () => pasarTurno(),
      adjustMode: false,
      paused: pausado,
      togglePause: () => setPausado(!pausado),
      setTableWidth: NOOP,
      tableWidth: 800,
      marcarDev: coloresJugador,
      colorPips: coloresJugador,
      showBots: verFichasBots,
      startGame: NOOP,
      restartRound: NOOP,
      roundResult,
      egoId: humanPlayerId,
      barajandoActivo,
      barajandoFase,
      senalRapidaEvento: gameState.senalRapidaEvento || null
    };
  }, [
    gameState,
    selectedTile,
    jugarFicha,
    pasarTurno,
    pausado,
    setPausado,
    coloresJugador,
    verFichasBots,
    roundResult,
    humanPlayerId,
    barajandoActivo,
    barajandoFase
  ]);

  if (!gameState || !gameState.players || !facade) {
    return (
      <div className="bots-ia-config-screen">
        <div className="bots-ia-config-card" style={{ textAlign: 'center', maxWidth: 420 }}>
          <h3>Preparando mesa de Bots Avanzados...</h3>
          <button
            type="button"
            className="bots-ia-btn outline"
            onClick={() => {
              salirPartida();
              setVista('config');
            }}
          >
            ← Volver a Configuración
          </button>
        </div>
      </div>
    );
  }

  const jugadores = gameState.players || [];
  const jugadorHumano = jugadores.find((j) => j.id === humanPlayerId) || jugadores[0];
  const sillaBase = (jugadorHumano && jugadorHumano.silla) ?? 0;
  const porPos = { bottom: null, right: null, top: null, left: null };
  jugadores.forEach((j) => {
    porPos[posDe(j.silla, sillaBase)] = j;
  });

  const marcador = gameState.teamScores || { team1: 0, team2: 0 };
  const equiposNombre = gameState.teams || { team1: { name: 'Nosotros' }, team2: { name: 'Rivales' } };
  const nombresJugador = Object.fromEntries(jugadores.map((j) => [j.id, j.name]));

  const historialActual = (gameState && gameState.historialDecisiones) || [];

  const botsResumen = jugadores
    .filter((j) => j.type === 'bot')
    .map((bot) => {
      const totalInicial = (gameState.dealtHands && gameState.dealtHands[bot.id] && gameState.dealtHands[bot.id].length) || 7;
      const restantes = (gameState.hands && gameState.hands[bot.id] ? gameState.hands[bot.id].length : 0);
      const jugadas = Math.max(0, totalInicial - restantes);
      const nivelBot = bot.nivel || (meta.nivelesPorBot && meta.nivelesPorBot[bot.id]) || 2;

      let consultasGemini = 0;
      let consultasMC = 0;
      let consultasHeur = 0;
      for (let i = 0; i < historialActual.length; i++) {
        const h = historialActual[i];
        if (!h || h.jugadorId !== bot.id || h.origen === 'paso') continue;
        if (h.usoGemini) consultasGemini += 1;
        const usoMc =
          h.origen === 'monte_carlo' ||
          h.origen === 'gemini' ||
          h.origen === 'fallback_mc' ||
          h.origen === 'n4_consenso' ||
          h.origen === 'n4_desempate_mc_bloqueo' ||
          h.origen === 'n4_fallback_local' ||
          h.origen === 'n5_consenso' ||
          h.origen === 'n5_desempate_mc_bloqueo' ||
          h.origen === 'n5_plan_tranca' ||
          h.origen === 'n5_fallback_local' ||
          h.origen === 'n6_consenso' ||
          h.origen === 'n6_utilidad_tactica' ||
          h.origen === 'n6_solver_exacto' ||
          h.origen === 'n6_fallback_local' ||
          h.origen === 'pimc_solver' ||
          h.origen === 'solver_puro_sudoku' ||
          (Array.isArray(h.rankingMC) && h.rankingMC.length > 0);
        if (usoMc) consultasMC += 1;
        const usoHeur =
          h.origen === 'heuristica_n1' ||
          h.origen === 'fallback_n1' ||
          h.origen === 'doctrina_salida' ||
          h.origen === 'n4_consenso' ||
          h.origen === 'n4_desempate_mc_bloqueo' ||
          h.origen === 'n4_fallback_local' ||
          h.origen === 'n5_consenso' ||
          h.origen === 'n5_desempate_mc_bloqueo' ||
          h.origen === 'n5_plan_tranca' ||
          h.origen === 'n5_fallback_local' ||
          h.origen === 'n6_consenso' ||
          h.origen === 'n6_utilidad_tactica' ||
          h.origen === 'n6_solver_exacto' ||
          h.origen === 'n6_fallback_local';
        if (usoHeur) consultasHeur += 1;
      }

      return {
        id: bot.id,
        name: bot.name,
        nivel: nivelBot,
        restantes,
        jugadas,
        consultasGemini,
        consultasMC,
        consultasHeur,
        enTurno: !gameOver && gameState.currentTurn === bot.id
      };
    });

  const nivelMesa = Number(meta.nivelBots || (botsResumen[0] && botsResumen[0].nivel) || 5);
  const metaNivelMesa = obtenerMetaNivelBot(nivelMesa, 5);
  const bloqueoJuegoLimpioN7 = Boolean(meta.bloqueoJuegoLimpioN7);
  const hayBotsAvanzados = nivelMesa >= 4 && nivelMesa <= 6;
  const soloDecisionesAvanzadas = historialActual.filter((h) => h && h.nivel >= 4 && h.nivel <= 6 && h.origen !== 'paso');
  const resumenN4Ronda = {
    total: soloDecisionesAvanzadas.length,
    consensos: soloDecisionesAvanzadas.filter(
      (h) => h.origen === 'n4_consenso' || h.origen === 'n5_consenso' || h.origen === 'n6_consenso'
    ).length,
    desempates: soloDecisionesAvanzadas.filter(
      (h) =>
        h.origen === 'n4_desempate_mc_bloqueo' ||
        h.origen === 'n4_fallback_local' ||
        h.origen === 'n5_desempate_mc_bloqueo' ||
        h.origen === 'n5_plan_tranca' ||
        h.origen === 'n5_fallback_local' ||
        h.origen === 'n6_utilidad_tactica' ||
        h.origen === 'n6_solver_exacto' ||
        h.origen === 'n6_fallback_local'
    ).length
  };

  const ganadorNombre = matchWinnerTeamId
    ? (equiposNombre[matchWinnerTeamId] ? equiposNombre[matchWinnerTeamId].name : matchWinnerTeamId)
    : '';
  const perdedorKey = matchWinnerTeamId === 'team1' ? 'team2' : 'team1';
  const perdedorNombre = matchWinnerTeamId
    ? (equiposNombre[perdedorKey] ? equiposNombre[perdedorKey].name : perdedorKey)
    : '';
  const perdedorScore = matchWinnerTeamId ? (marcador[perdedorKey] || 0) : 0;

  const esMiTurno = !barajandoActivo && !gameState.barajando && !gameOver && gameState.currentTurn === humanPlayerId;

  return (
    <div className={`red-view bots-ia-view ${isInspectionMode ? 'modo-inspeccion' : ''} ${esMiTurno ? 'mi-turno-movil' : ''}`}>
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

      {/* Marcador de equipos + estado del motor Bots IA + control de fichas */}
      <div className="red-equipos-panel bots-ia-score-panel">
        <div className="red-equipos-titulo bots-ia-titulo-linea">
          <span>🧠 Bots IA · R{gameState.roundNumber || 1}</span>
          <span
            className={`bots-ia-level-badge nivel-${metaNivelMesa.nivel}${metaNivelMesa.esRayosX ? ' rayos-x' : ''}`}
            title={metaNivelMesa.tooltip || metaNivelMesa.etiqueta}
          >
            {metaNivelMesa.badge}
          </span>
          {pausado ? <span>· PAUSA</span> : null}
        </div>
        <div className="red-equipo-linea">
          <span className="red-pto-dot r1" />
          {formatearEquipoTotales(equiposNombre.team1.name)} — <b>{marcador.team1 ?? 0}</b>
        </div>
        <div className="red-equipo-linea">
          <span className="red-pto-dot r2" />
          {formatearEquipoTotales(equiposNombre.team2.name)} — <b>{marcador.team2 ?? 0}</b>
        </div>
        {(() => {
          if (nivelMesa === 7) {
            return (
              <div
                className="bots-ia-gemini-counter n7-info"
                title="Nivel 7 (Rayos X — Solo servidor): no consume cuota Gemini ni Monte Carlo"
              >
                <span className="bots-ia-gemini-dot" aria-hidden="true" />
                <span>
                  N7 · Rayos X (Solo servidor · 0 Gemini){meta.botPensando ? ' · Pensando...' : ''}
                </span>
              </div>
            );
          }
          const usadasGem = meta.llamadasGeminiUsadas ?? 0;
          const limiteGem = meta.limiteGeminiMano ?? (hayBotsAvanzados ? 21 : 4);
          const estadoGem = meta.botPensando
            ? 'pensando'
            : usadasGem >= limiteGem
              ? 'agotado'
              : 'ok';
          return (
            <div
              className={`bots-ia-gemini-counter ${estadoGem}`}
              title="Consultas automáticas de los bots a Gemini en esta ronda (se reinicia en cada nueva ronda)"
            >
              <span className="bots-ia-gemini-dot" aria-hidden="true" />
              <span>
                Gemini ronda: <b>{usadasGem}/{limiteGem}</b>
                {meta.botPensando ? ' · Pensando...' : ''}
              </span>
            </div>
          );
        })()}
      </div>

      {/* Panel compacto de métricas IA por bot en esquina inferior derecha (libre de rótulos y atriles) */}
      <div className="bots-ia-bots-dock" aria-label="Consultas de Gemini, Monte Carlo y Heurística por bot">
        {hayBotsAvanzados && resumenN4Ronda.total > 0 && (
          <div className="bots-ia-n4-hud-line" title={`Decisiones del orquestador Nivel ${nivelMesa} en esta mano`}>
            N{nivelMesa}: {resumenN4Ronda.consensos} cons · {resumenN4Ronda.desempates} desemp
          </div>
        )}
        <div className="bots-ia-tile-tracker">
          {botsResumen.map((bot) => (
            <div
              key={bot.id}
              className={`bots-ia-tile-stat ${bot.enTurno ? 'activo' : ''} ${bot.nivel === 4 ? 'n4-bot' : ''} ${bot.nivel === 5 ? 'n5-bot' : ''} ${bot.nivel === 6 ? 'n6-bot' : ''} ${bot.nivel === 7 ? 'n7-bot' : ''}`}
              title={`${bot.name} — Gemini: ${bot.consultasGemini}, Monte Carlo: ${bot.consultasMC}, Heurística: ${bot.consultasHeur}`}
            >
              <span className="bots-ia-tile-stat-name">{bot.name}</span>
              <span className="bots-ia-tile-stat-gem" title="Consultas a Gemini">
                Gemini: <b>{bot.consultasGemini}</b>
              </span>
              <span className="bots-ia-tile-stat-metrics">
                <span className="m-mc" title="Evaluaciones Monte Carlo">MC: <b>{bot.consultasMC}</b></span>
                <span className="m-sep">·</span>
                <span className="m-heur" title="Evaluaciones Heurísticas">Heur: <b>{bot.consultasHeur}</b></span>
              </span>
            </div>
          ))}
        </div>
      </div>

      {/* Barra superior derecha en 2 filas compactas (libre del atril superior de Tigre) */}
      <div className="bots-ia-top-controls">
        <div className="bots-ia-top-row">
          <button
            type="button"
            className="bots-ia-top-btn"
            onClick={() => setPausado(!pausado)}
            title={pausado ? 'Reanudar partida' : 'Pausar partida'}
            aria-label={pausado ? 'Reanudar partida' : 'Pausar partida'}
          >
            {pausado ? <Play size={17} /> : <Pause size={17} />}
          </button>
          <button
            type="button"
            className={`bots-ia-top-btn bots-ia-sound-btn ${sonidoOn ? 'on' : 'off'}`}
            onClick={handleToggleSonido}
            title={sonidoOn ? 'Apagar sonido' : 'Encender sonido'}
            aria-label={sonidoOn ? 'Apagar sonido' : 'Encender sonido'}
          >
            {sonidoOn ? <Volume2 size={17} /> : <VolumeX size={17} />}
          </button>
          <button
            type="button"
            className="bots-ia-top-btn bots-ia-trophy-btn"
            onClick={() => setShowResults(true)}
            title="Ver marcador de rondas"
            aria-label="Ver marcador de rondas"
          >
            <Trophy size={17} />
          </button>
          {gameOver && !matchWinnerTeamId && (
            <button
              type="button"
              className="bots-ia-top-btn bots-ia-next-btn"
              onClick={handleSiguienteRonda}
              title="Siguiente mano"
              aria-label="Siguiente mano"
            >
              <Play size={17} />
            </button>
          )}
          <button
            type="button"
            className="bots-ia-top-btn"
            onClick={handleReconfigurar}
            title="Cambiar niveles de bots"
            aria-label="Cambiar niveles de bots"
          >
            <Settings size={17} />
          </button>
          <button
            type="button"
            className="bots-ia-top-btn bots-ia-exit-btn"
            onClick={handleSalirInicio}
            title="Volver al menú principal"
            aria-label="Volver al menú principal"
          >
            <ArrowLeft size={17} />
          </button>
        </div>

        <div className="bots-ia-top-row">
          {showConfetti && (
            <button
              type="button"
              className="bots-ia-top-pill bots-ia-confetti-stop-btn"
              onClick={() => setShowConfetti(false)}
              title="Ocultar y detener los papelillos"
              aria-label="Detener papelillos"
            >
              <Sparkles size={14} />
              <span>Papelillos</span>
            </button>
          )}
          <button
            type="button"
            className={`bots-ia-top-btn ${coloresJugador ? 'bots-ia-color-active' : ''}`}
            onClick={() => setColoresJugador((prev) => !prev)}
            title={
              coloresJugador
                ? 'Desactivar colores por jugador en fichas'
                : 'Mostrar fichas por color de jugador (estudio: Tú negro, Tigre amarillo, Huracán rojo, Halcón verde)'
            }
            aria-label="Alternar colores de fichas por jugador"
          >
            <Palette size={17} />
          </button>
          <button
            type="button"
            className={`bots-ia-top-btn ${verFichasBots && !bloqueoJuegoLimpioN7 ? 'bots-ia-eye-active' : ''}`}
            disabled={bloqueoJuegoLimpioN7}
            onClick={() => setVerFichasBots(!verFichasBots)}
            title={
              bloqueoJuegoLimpioN7
                ? 'Bloqueado en N7 (Juego Limpio hasta finalizar la ronda)'
                : verFichasBots
                  ? 'Ocultar fichas de los bots (volver a Juego Limpio)'
                  : 'Ver fichas de los bots en vivo (modo análisis)'
            }
            aria-label={
              bloqueoJuegoLimpioN7
                ? 'Ver fichas bloqueado en Nivel 7'
                : verFichasBots
                  ? 'Ocultar fichas de los bots'
                  : 'Ver fichas de los bots'
            }
          >
            {verFichasBots && !bloqueoJuegoLimpioN7 ? <EyeOff size={17} /> : <Eye size={17} />}
          </button>
          <button
            type="button"
            className="bots-ia-top-pill bots-ia-qa-top-btn"
            onClick={() => {
              setAnalizadorTab('preguntar');
              setShowAnalizador(true);
            }}
            title="Consultar en caliente a Gemini o auditar jugadas con Monte Carlo durante la partida (pausa automática)"
            aria-label="Consultar jugadas en vivo"
          >
            <MessageSquare size={15} />
            <span>Consultar</span>
          </button>
          <button
            type="button"
            className="bots-ia-top-pill bots-ia-coach-btn"
            onClick={() => {
              setAnalizadorTab(gameOver ? 'resumen' : 'coach');
              setShowAnalizador(true);
            }}
            title="Abrir Analizador IA / Coach (tecla I — pausa automática)"
            aria-label="Analizador IA y Coach"
          >
            <Brain size={16} />
            <span>IA</span>
          </button>
          {gameOver && (
            <>
              <button
                type="button"
                className="bots-ia-top-pill bots-ia-replay-top-btn"
                onClick={() => {
                  setShowChampion(false);
                  setShowResults(false);
                  abrirReplay(meta.partidaGuardadaId || null, { abrirTutor: true, vistaAnterior: 'mesa' });
                }}
                title="Repetir partida paso a paso (Adelante / Atrás) en la mesa sincronizada con el Tutor IA"
                aria-label="Repetir partida paso a paso"
              >
                <Film size={15} />
                <span>Repetir</span>
              </button>
              <button
                type="button"
                className="bots-ia-top-pill bots-ia-tutor-top-btn"
                onClick={() => {
                  setShowChampion(false);
                  setShowResults(false);
                  setShowTutor(true);
                }}
                title="Analizar partida finalizada con Tutor de Partida IA (0 cuota Gemini)"
                aria-label="Abrir Tutor de Partida IA"
              >
                <GraduationCap size={15} />
                <span>Tutor IA</span>
              </button>
            </>
          )}
        </div>
      </div>

      {gameState.ultimaJugada && gameState.ultimaJugada.tile ? (
        <div className="red-ultima-jugada jugada">
          🀄 {gameState.ultimaJugada.playerName} jugó [{gameState.ultimaJugada.tile.left}|{gameState.ultimaJugada.tile.right}]
        </div>
      ) : (!barajandoActivo && !gameState.barajando && (gameState.board || []).length === 0 && obtenerNombreSalidor(gameState)) ? (
        <div className="red-ultima-jugada inicio">
          🀄 Inicia: {obtenerNombreSalidor(gameState)}
        </div>
      ) : null}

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
                egoId={humanPlayerId}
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
                  egoId={humanPlayerId}
                  isInspectionMode={isInspectionMode}
                  barajandoActivo={barajandoActivo}
                  barajandoFase={barajandoFase}
                />
              )}
            </div>
            <Table game={facade} onToggleInspection={toggleInspectionMode} isInspectionMode={isInspectionMode} />
            <div className="area-right">
              {porPos.right && (
                <PlayerHand
                  player={porPos.right}
                  position="right"
                  lastPassedId={gameState.lastPassedId}
                  jugarBots={false}
                  adjustMode={false}
                  game={facade}
                  egoId={humanPlayerId}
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
                egoId={humanPlayerId}
                isInspectionMode={isInspectionMode}
                barajandoActivo={barajandoActivo}
                barajandoFase={barajandoFase}
              />
            )}
          </div>
        </div>
      </div>

      {showConfetti && matchWinnerTeamId && (
        <ConfettiOverlay
          magnitud="partida"
          durMs={30000}
        />
      )}

      {barajandoActivo && <BarajandoOverlay fase={barajandoFase} />}

      {showAnalizador && (
        <AnalizadorIAModal
          tabInicial={analizadorTab}
          onClose={() => setShowAnalizador(false)}
        />
      )}

      {showTutor && (
        <TutorPartidaModal
          partidaId={meta.partidaGuardadaId || null}
          onAbrirReplay={() => {
            setShowTutor(false);
            abrirReplay(meta.partidaGuardadaId || null, { abrirTutor: true, vistaAnterior: 'mesa' });
          }}
          onClose={() => setShowTutor(false)}
        />
      )}

      {showCambiarBots && (
        <CambiarBotsModal
          nivelActual={nivelMesa}
          velocidadActual={meta.velocidadBots || 'normal'}
          usarSenalRapidaActual={Boolean(meta.usarSenalRapida)}
          onClose={() => setShowCambiarBots(false)}
        />
      )}

      {showResults && (
        <RoundResultsModal
          matchHistory={gameState.matchHistory || []}
          teamScores={marcador}
          teamNames={equiposNombre}
          playerNames={nombresJugador}
          onClose={() => setShowResults(false)}
          onNextGame={handleSiguienteRonda}
          esCreador={true}
          hayCampeon={Boolean(matchWinnerTeamId)}
        />
      )}

      {showChampion && matchWinnerTeamId && (
        <ChampionModal
          championTeamName={ganadorNombre}
          loserTeamName={perdedorNombre}
          loserScore={perdedorScore}
          onClose={() => setShowChampion(false)}
          onNewGame={handleSiguienteRonda}
          onAnalyzeTutor={() => {
            setShowChampion(false);
            setShowTutor(true);
          }}
          persistFireworks={false}
        />
      )}
    </div>
  );
};

export default BotsAvanzadosGame;
