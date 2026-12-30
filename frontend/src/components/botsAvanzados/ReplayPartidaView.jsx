import React, { useEffect, useMemo, useState, useCallback } from 'react';
import {
  ArrowLeft,
  SkipBack,
  ChevronLeft,
  ChevronRight,
  SkipForward,
  Play,
  Pause,
  Palette,
  GraduationCap,
  RefreshCw,
  Eye,
  EyeOff
} from 'lucide-react';
import { useBotsAvanzados } from '../../context/BotsAvanzadosContext';
import { obtenerMetaNivelBot } from '../../utils/catalogoNivelesBot';
import { formatearEquipoTotales } from '../../utils/nombre';
import PlayerHand from '../PlayerHand';
import Table from '../Table';
import TutorPartidaModal from './TutorPartidaModal';

const POS = ['bottom', 'right', 'top', 'left'];
const posDe = (silla, sillaBase) => POS[((silla - sillaBase) % 4 + 4) % 4];
const NOOP = () => {};

function quitarFichaDeMano(mano, tile) {
  if (!Array.isArray(mano) || !tile) return mano || [];
  const idx = mano.findIndex(
    (f) =>
      (f.left === tile.left && f.right === tile.right) ||
      (f.left === tile.right && f.right === tile.left)
  );
  if (idx < 0) return mano;
  return [...mano.slice(0, idx), ...mano.slice(idx + 1)];
}

function normalizarRondasReplay(partida, replayActualRes) {
  if (partida && Array.isArray(partida.rondas) && partida.rondas.length > 0) {
    return partida.rondas
      .map((r) => {
        const canon = r.replayCanonico || null;
        if (!canon || !Array.isArray(canon.jugadores)) return null;
        return {
          roundNumber: Number(r.roundNumber || canon.ronda) || 1,
          canon,
          resumen: r.resumen || null,
          marcador: r.marcador || partida.marcador || { team1: 0, team2: 0 }
        };
      })
      .filter(Boolean);
  }
  if (replayActualRes && replayActualRes.replay) {
    const canon = replayActualRes.replay;
    return [
      {
        roundNumber: Number(canon.ronda) || 1,
        canon,
        resumen: null,
        marcador: { team1: 0, team2: 0 }
      }
    ];
  }
  return [];
}

/**
 * Reconstruye un `gameState` compatible con `Table.jsx` y `PlayerHand.jsx`
 * exactamente hasta el paso `pasoActual` (0 = reparto inicial antes de la 1ª jugada).
 */
function construirEstadoReplay(rondaObj, pasoActual, equiposInfo) {
  if (!rondaObj || !rondaObj.canon) return null;
  const { canon, roundNumber, marcador } = rondaObj;
  const jugadoresRaw = canon.jugadores || [];
  const acciones = canon.acciones || [];
  const pasoClamp = Math.max(0, Math.min(acciones.length, pasoActual));

  const players = jugadoresRaw.map((j, idx) => ({
    id: j.id,
    name: j.nombre || j.name || j.id,
    silla: typeof j.silla === 'number' ? j.silla : idx,
    type: j.esBot ? 'bot' : 'human',
    nivel: j.nivel ?? null
  }));

  const hands = {};
  const dealtHands = {};
  jugadoresRaw.forEach((j) => {
    const iniciales = (j.fichasIniciales || []).map((f) => ({ left: f.left, right: f.right }));
    hands[j.id] = [...iniciales];
    dealtHands[j.id] = [...iniciales];
  });

  const board = [];
  let lastPassedId = null;
  let ultimaJugada = null;
  let accionActual = null;

  for (let i = 0; i < pasoClamp; i += 1) {
    const acc = acciones[i];
    if (!acc) continue;
    accionActual = acc;
    const jugadorObj = players.find((p) => p.id === acc.jugadorId);
    const nombreJug = jugadorObj ? jugadorObj.name : acc.jugadorId;

    if (acc.tipo === 'pasar' || !acc.ficha) {
      lastPassedId = acc.jugadorId;
      ultimaJugada = {
        tipo: 'pasar',
        playerId: acc.jugadorId,
        playerName: nombreJug,
        tile: null,
        extreme: null,
        senalRapida: false
      };
    } else {
      lastPassedId = null;
      const tile = { left: acc.ficha.left, right: acc.ficha.right };
      const extreme = board.length === 0 ? 'CENTER' : (acc.extremo || 'RIGHT');
      board.push({
        tile,
        extreme,
        playedBy: acc.jugadorId
      });
      hands[acc.jugadorId] = quitarFichaDeMano(hands[acc.jugadorId], tile);
      ultimaJugada = {
        tipo: 'jugar',
        playerId: acc.jugadorId,
        playerName: nombreJug,
        tile,
        extreme,
        senalRapida: Boolean(acc.senalRapida)
      };
    }
  }

  const siguienteAccion = pasoClamp < acciones.length ? acciones[pasoClamp] : null;
  const currentTurn = siguienteAccion
    ? siguienteAccion.jugadorId
    : (accionActual ? accionActual.jugadorId : (canon.salidorId || (players[0] && players[0].id)));

  return {
    roundNumber,
    players,
    hands,
    dealtHands,
    board,
    currentTurn,
    lastPassedId,
    ultimaJugada,
    hasValidMoves: true,
    gameOver: pasoClamp >= acciones.length,
    paused: false,
    barajando: false,
    teamScores: marcador || { team1: 0, team2: 0 },
    teams: equiposInfo || { team1: { name: 'Nosotros' }, team2: { name: 'Rivales' } },
    accionActual
  };
}

/**
 * Visor académico paso a paso de Replay ("Repetir Partida") en mesa real,
 * sincronizado bidireccionalmente con `TutorPartidaModal` (movible y redimensionable).
 */
const ReplayPartidaView = ({ partidaId = null, abrirTutorAlIniciar = true, onCerrar }) => {
  const { cargarPartidaGuardada, obtenerReplayActual } = useBotsAvanzados();

  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState('');
  const [partidaData, setPartidaData] = useState(null);
  const [rondas, setRondas] = useState([]);
  const [indiceRonda, setIndiceRonda] = useState(0);
  const [pasoActual, setPasoActual] = useState(0);
  const [autoPlay, setAutoPlay] = useState(false);
  const [coloresJugador, setColoresJugador] = useState(true);
  const [mostrarManosBots, setMostrarManosBots] = useState(true);
  const [mostrarTutor, setMostrarTutor] = useState(Boolean(abrirTutorAlIniciar));
  const [isInspectionMode, setIsInspectionMode] = useState(false);

  useEffect(() => {
    let cancelado = false;
    async function cargar() {
      setCargando(true);
      setError('');
      try {
        if (partidaId) {
          const res = await cargarPartidaGuardada(partidaId);
          if (!cancelado) {
            if (!res || !res.ok || !res.partida) {
              setError((res && res.error) || 'No se pudo cargar la partida guardada para repetir.');
            } else {
              const lista = normalizarRondasReplay(res.partida, null);
              setPartidaData(res.partida);
              setRondas(lista);
              setIndiceRonda(0);
              setPasoActual(0);
            }
          }
        } else {
          const res = await obtenerReplayActual();
          if (!cancelado) {
            if (!res || !res.ok || !res.replay) {
              setError((res && res.error) || 'No hay rondas disponibles para repetir en esta sesión.');
            } else {
              const lista = normalizarRondasReplay(null, res);
              setPartidaData(null);
              setRondas(lista);
              setIndiceRonda(0);
              setPasoActual(0);
            }
          }
        }
      } catch (err) {
        if (!cancelado) {
          setError(err.message || 'Error cargando repetición de la partida.');
        }
      } finally {
        if (!cancelado) setCargando(false);
      }
    }
    cargar();
    return () => {
      cancelado = true;
    };
  }, [partidaId, cargarPartidaGuardada, obtenerReplayActual]);

  const rondaActiva = rondas[indiceRonda] || null;
  const totalPasos = rondaActiva && rondaActiva.canon && Array.isArray(rondaActiva.canon.acciones)
    ? rondaActiva.canon.acciones.length
    : 0;

  // Auto-reproducción
  useEffect(() => {
    if (!autoPlay) return undefined;
    if (pasoActual >= totalPasos) {
      setAutoPlay(false);
      return undefined;
    }
    const timer = setTimeout(() => {
      setPasoActual((prev) => Math.min(totalPasos, prev + 1));
    }, 1350);
    return () => clearTimeout(timer);
  }, [autoPlay, pasoActual, totalPasos]);

  // Navegación por teclado (Izquierda / Derecha / Espacio)
  useEffect(() => {
    const onKey = (e) => {
      const t = e.target;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setAutoPlay(false);
        setPasoActual((prev) => Math.max(0, prev - 1));
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        setAutoPlay(false);
        setPasoActual((prev) => Math.min(totalPasos, prev + 1));
      } else if (e.key === 'Home') {
        e.preventDefault();
        setAutoPlay(false);
        setPasoActual(0);
      } else if (e.key === 'End') {
        e.preventDefault();
        setAutoPlay(false);
        setPasoActual(totalPasos);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [totalPasos]);

  const handleSeleccionarPasoDesdeTutor = useCallback(
    ({ mano, paso }) => {
      setAutoPlay(false);
      const idx = rondas.findIndex((r) => Number(r.roundNumber) === Number(mano));
      if (idx >= 0) {
        setIndiceRonda(idx);
      }
      if (typeof paso === 'number' && Number.isFinite(paso)) {
        setPasoActual(Math.max(0, paso));
      }
    },
    [rondas]
  );

  const equiposInfo = (partidaData && partidaData.equipos) || {
    team1: { name: 'Nosotros' },
    team2: { name: 'Rivales' }
  };

  const gameStateReplay = useMemo(
    () => construirEstadoReplay(rondaActiva, pasoActual, equiposInfo),
    [rondaActiva, pasoActual, equiposInfo]
  );

  const humanPlayer = useMemo(() => {
    if (!gameStateReplay) return null;
    return gameStateReplay.players.find((p) => p.type === 'human') || gameStateReplay.players[0] || null;
  }, [gameStateReplay]);

  const humanId = humanPlayer ? humanPlayer.id : 'HUMANO_IA';

  const facade = useMemo(() => {
    if (!gameStateReplay) return null;
    return {
      gameState: gameStateReplay,
      selectedTile: null,
      setSelectedTile: NOOP,
      playTile: NOOP,
      passTurn: NOOP,
      adjustMode: false,
      paused: true,
      togglePause: NOOP,
      setTableWidth: NOOP,
      tableWidth: 800,
      marcarDev: coloresJugador,
      colorPips: coloresJugador,
      showBots: mostrarManosBots,
      startGame: NOOP,
      restartRound: NOOP,
      roundResult: null,
      egoId: humanId,
      barajandoActivo: false,
      barajandoFase: null,
      senalRapidaEvento: null
    };
  }, [gameStateReplay, coloresJugador, mostrarManosBots, humanId]);

  if (cargando) {
    return (
      <div className="bots-ia-config-screen">
        <div className="bots-ia-config-card" style={{ textAlign: 'center', maxWidth: 460 }}>
          <RefreshCw size={26} className="bots-ia-spin" />
          <h3>Cargando repetición de la partida...</h3>
          <p className="bots-ia-subtitle">Reconstruyendo manos iniciales y secuencia de jugadas.</p>
        </div>
      </div>
    );
  }

  if (error || !gameStateReplay || !facade) {
    return (
      <div className="bots-ia-config-screen">
        <div className="bots-ia-config-card" style={{ textAlign: 'center', maxWidth: 460 }}>
          <h3>No se pudo abrir la repetición</h3>
          <p className="bots-ia-subtitle">{error || 'No hay jugadas registradas.'}</p>
          <button type="button" className="bots-ia-btn outline" onClick={onCerrar}>
            <ArrowLeft size={16} />
            <span>Volver</span>
          </button>
        </div>
      </div>
    );
  }

  const sillaBase = humanPlayer ? humanPlayer.silla : 0;
  const porPos = { bottom: null, right: null, top: null, left: null };
  gameStateReplay.players.forEach((j) => {
    porPos[posDe(j.silla, sillaBase)] = j;
  });

  const nivelPartida =
    (rondaActiva && rondaActiva.canon && rondaActiva.canon.nivelBots) ??
    (partidaData && partidaData.nivelBots) ??
    5;
  const metaNivel = obtenerMetaNivelBot(nivelPartida, 5);
  const marcador = (partidaData && partidaData.marcador) || gameStateReplay.teamScores || { team1: 0, team2: 0 };
  const accionActual = gameStateReplay.accionActual;
  const ultima = gameStateReplay.ultimaJugada;

  return (
    <div className={`red-view bots-ia-view bots-ia-replay-view ${isInspectionMode ? 'modo-inspeccion' : ''}`}>
      {/* Panel superior izquierdo: estado del Replay + marcador */}
      <div className="red-equipos-panel bots-ia-score-panel">
        <div className="red-equipos-titulo bots-ia-titulo-linea">
          <span>🎬 Repetición · Mano {rondaActiva.roundNumber}</span>
          <span className={`bots-ia-level-badge nivel-${metaNivel.nivel}${metaNivel.esRayosX ? ' rayos-x' : ''}`}>
            {metaNivel.badge}
          </span>
        </div>
        <div className="red-equipo-linea">
          <span className="red-pto-dot r1" />
          {formatearEquipoTotales(equiposInfo.team1?.name || 'Nosotros')} — <b>{marcador.team1 ?? 0}</b>
        </div>
        <div className="red-equipo-linea">
          <span className="red-pto-dot r2" />
          {formatearEquipoTotales(equiposInfo.team2?.name || 'Rivales')} — <b>{marcador.team2 ?? 0}</b>
        </div>
        {coloresJugador && (
          <div className="bots-ia-color-legend" title="Colores asignados por jugador para estudio">
            <span className="bots-ia-color-dot negro" /> Tú
            <span className="bots-ia-color-dot amarillo" /> Tigre
            <span className="bots-ia-color-dot rojo" /> Huracán
            <span className="bots-ia-color-dot verde" /> Halcón
          </div>
        )}
      </div>

      {/* Barra superior derecha: controles de estudio y Tutor IA */}
      <div className="bots-ia-top-controls">
        <div className="bots-ia-top-row">
          <button
            type="button"
            className={`bots-ia-top-pill ${coloresJugador ? 'bots-ia-color-active' : ''}`}
            onClick={() => setColoresJugador((prev) => !prev)}
            title="Activar o desactivar colores por jugador en fichas y atriles"
          >
            <Palette size={15} />
            <span>Colores {coloresJugador ? 'ON' : 'OFF'}</span>
          </button>
          <button
            type="button"
            className={`bots-ia-top-btn ${mostrarManosBots ? 'bots-ia-eye-active' : ''}`}
            onClick={() => setMostrarManosBots((prev) => !prev)}
            title={mostrarManosBots ? 'Ocultar manos de los bots' : 'Mostrar manos de los bots'}
            aria-label="Alternar visibilidad de manos"
          >
            {mostrarManosBots ? <EyeOff size={17} /> : <Eye size={17} />}
          </button>
          <button
            type="button"
            className={`bots-ia-top-pill bots-ia-tutor-top-btn ${mostrarTutor ? 'active' : ''}`}
            onClick={() => setMostrarTutor((prev) => !prev)}
            title="Mostrar u ocultar la modal movible del Tutor IA sincronizada con este turno"
          >
            <GraduationCap size={15} />
            <span>{mostrarTutor ? 'Ocultar Tutor IA' : 'Ver Tutor IA'}</span>
          </button>
          <button
            type="button"
            className="bots-ia-top-pill bots-ia-exit-pill"
            onClick={onCerrar}
            title="Salir de la repetición"
          >
            <ArrowLeft size={15} />
            <span>Volver</span>
          </button>
        </div>

        {/* Selector de manos si la partida tuvo varias */}
        {rondas.length > 1 && (
          <div className="bots-ia-top-row bots-ia-replay-rounds-row">
            {rondas.map((r, idx) => (
              <button
                key={r.roundNumber}
                type="button"
                className={`bots-ia-replay-round-pill ${idx === indiceRonda ? 'active' : ''}`}
                onClick={() => {
                  setAutoPlay(false);
                  setIndiceRonda(idx);
                  setPasoActual(0);
                }}
              >
                M{r.roundNumber}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Banner de jugada actual en el Replay */}
      <div className="red-ultima-jugada jugada bots-ia-replay-banner">
        {pasoActual === 0 ? (
          <>🀄 Reparto inicial — Mano {rondaActiva.roundNumber} (0 / {totalPasos} jugadas)</>
        ) : ultima && ultima.tile ? (
          <>
            🀄 Turno {pasoActual}/{totalPasos}: <b>{ultima.playerName}</b> jugó{' '}
            <b>[{ultima.tile.left}|{ultima.tile.right}]</b>
            {ultima.extreme === 'LEFT' ? ' (Izq)' : ultima.extreme === 'RIGHT' ? ' (Der)' : ' (Centro)'}
            {ultima.senalRapida && <span className="bots-ia-tutor-plus-tag">+</span>}
          </>
        ) : (
          <>
            ⏭️ Turno {pasoActual}/{totalPasos}: <b>{ultima ? ultima.playerName : ''}</b> PASÓ
            {accionActual && accionActual.descripcion ? ` · ${accionActual.descripcion}` : ''}
          </>
        )}
      </div>

      {/* Mesa real reutilizando Table y PlayerHand vía fachada pura */}
      <div className="green-game-mat red-game-mat">
        <div className="red-game-board">
          <div className="area-top">
            {porPos.top && (
              <PlayerHand
                player={porPos.top}
                position="top"
                lastPassedId={gameStateReplay.lastPassedId}
                jugarBots={false}
                adjustMode={false}
                game={facade}
                egoId={humanId}
                isInspectionMode={isInspectionMode}
                barajandoActivo={false}
                barajandoFase={null}
              />
            )}
          </div>
          <div className="area-middle">
            <div className="area-left">
              {porPos.left && (
                <PlayerHand
                  player={porPos.left}
                  position="left"
                  lastPassedId={gameStateReplay.lastPassedId}
                  jugarBots={false}
                  adjustMode={false}
                  game={facade}
                  egoId={humanId}
                  isInspectionMode={isInspectionMode}
                  barajandoActivo={false}
                  barajandoFase={null}
                />
              )}
            </div>
            <Table
              game={facade}
              onToggleInspection={() => setIsInspectionMode((prev) => !prev)}
              isInspectionMode={isInspectionMode}
            />
            <div className="area-right">
              {porPos.right && (
                <PlayerHand
                  player={porPos.right}
                  position="right"
                  lastPassedId={gameStateReplay.lastPassedId}
                  jugarBots={false}
                  adjustMode={false}
                  game={facade}
                  egoId={humanId}
                  isInspectionMode={isInspectionMode}
                  barajandoActivo={false}
                  barajandoFase={null}
                />
              )}
            </div>
          </div>
          <div className="area-bottom">
            {porPos.bottom && (
              <PlayerHand
                player={porPos.bottom}
                position="bottom"
                lastPassedId={gameStateReplay.lastPassedId}
                jugarBots={false}
                adjustMode={false}
                game={facade}
                egoId={humanId}
                isInspectionMode={isInspectionMode}
                barajandoActivo={false}
                barajandoFase={null}
              />
            )}
          </div>
        </div>
      </div>

      {/* Barra inferior flotante de reproducción paso a paso (Adelante / Atrás / Slider) */}
      <div className="bots-ia-replay-dock" role="region" aria-label="Controles de repetición de partida">
        <div className="bots-ia-replay-controls">
          <button
            type="button"
            className="bots-ia-replay-btn"
            onClick={() => {
              setAutoPlay(false);
              setPasoActual(0);
            }}
            disabled={pasoActual === 0}
            title="Ir al reparto inicial (Home)"
            aria-label="Ir al inicio"
          >
            <SkipBack size={16} />
          </button>
          <button
            type="button"
            className="bots-ia-replay-btn"
            onClick={() => {
              setAutoPlay(false);
              setPasoActual((prev) => Math.max(0, prev - 1));
            }}
            disabled={pasoActual === 0}
            title="Jugada anterior (Flecha izquierda)"
            aria-label="Jugada anterior"
          >
            <ChevronLeft size={18} />
            <span>Atrás</span>
          </button>
          <button
            type="button"
            className={`bots-ia-replay-btn play ${autoPlay ? 'active' : ''}`}
            onClick={() => {
              if (pasoActual >= totalPasos) {
                setPasoActual(0);
                setAutoPlay(true);
              } else {
                setAutoPlay((prev) => !prev);
              }
            }}
            title={autoPlay ? 'Pausar reproducción automática' : 'Reproducir jugada a jugada'}
            aria-label={autoPlay ? 'Pausar' : 'Reproducir'}
          >
            {autoPlay ? <Pause size={16} /> : <Play size={16} />}
            <span>{autoPlay ? 'Pausa' : 'Auto'}</span>
          </button>
          <button
            type="button"
            className="bots-ia-replay-btn"
            onClick={() => {
              setAutoPlay(false);
              setPasoActual((prev) => Math.min(totalPasos, prev + 1));
            }}
            disabled={pasoActual >= totalPasos}
            title="Siguiente jugada (Flecha derecha)"
            aria-label="Siguiente jugada"
          >
            <span>Adelante</span>
            <ChevronRight size={18} />
          </button>
          <button
            type="button"
            className="bots-ia-replay-btn"
            onClick={() => {
              setAutoPlay(false);
              setPasoActual(totalPasos);
            }}
            disabled={pasoActual >= totalPasos}
            title="Ir al final de la mano (End)"
            aria-label="Ir al final"
          >
            <SkipForward size={16} />
          </button>
        </div>

        <div className="bots-ia-replay-scrubber">
          <input
            type="range"
            min={0}
            max={totalPasos}
            value={pasoActual}
            onChange={(e) => {
              setAutoPlay(false);
              setPasoActual(Number(e.target.value));
            }}
            aria-label="Progreso de jugadas en la mano"
          />
          <span className="bots-ia-replay-counter">
            {pasoActual} / {totalPasos}
          </span>
        </div>
      </div>

      {/* Modal flotante del Tutor IA sincronizada con el paso actual de la mesa */}
      {mostrarTutor && (
        <TutorPartidaModal
          partidaId={partidaId}
          flotante={true}
          pasoExterno={{ mano: rondaActiva.roundNumber, paso: pasoActual }}
          onSeleccionarPaso={handleSeleccionarPasoDesdeTutor}
          onClose={() => setMostrarTutor(false)}
        />
      )}
    </div>
  );
};

export default ReplayPartidaView;
