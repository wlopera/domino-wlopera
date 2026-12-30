import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { io } from 'socket.io-client';
import { Volume2, VolumeX, LogOut, Trophy, Play } from 'lucide-react';
import { BACKEND_URL } from '../../utils/backendUrl';
import { useAuth } from '../../context/AuthContext';
import useSonidosJuego from '../../hooks/useSonidosJuego';
import useBarajando from '../../hooks/useBarajando';
import { toggleSonido, setSonidoActivado } from '../../utils/audioEngine';
import { obtenerNombreSalidor } from '../../utils/nombre';
import { obtenerMetaNivelBot } from '../../utils/catalogoNivelesBot';
import PlayerHand from '../PlayerHand';
import Table from '../Table';
import RoundResultsModal from '../RoundResultsModal';
import ConfettiOverlay from '../ConfettiOverlay';
import BarajandoOverlay from '../BarajandoOverlay';

const POS = ['bottom', 'right', 'top', 'left'];
const posDe = (silla, sillaBase) => POS[((silla - sillaBase) % 4 + 4) % 4];
const NOOP = () => {};

const GuestBotsGame = ({ initialMatch, onSalirMesa }) => {
  const { token, user, limpiarInviteUrl, cerrarSesion, marcarAccesoPublicoBloqueado } = useAuth();
  const socketRef = useRef(null);
  const iniciadoRef = useRef(false);

  const [conectado, setConectado] = useState(false);
  const [reconectando, setReconectando] = useState(false);
  const [gameState, setGameState] = useState(null);
  const [roundResult, setRoundResult] = useState(null);
  const [inviteInfo, setInviteInfo] = useState(
    (initialMatch && initialMatch.invite) || (user && user.invite) || null,
  );
  const [selectedTile, setSelectedTile] = useState(null);
  const [showResults, setShowResults] = useState(false);
  const [showConfetti, setShowConfetti] = useState(false);
  const [isInspectionMode, setIsInspectionMode] = useState(false);
  const [sonidoOn, setSonidoOn] = useState(false);
  const [confirmandoSalida, setConfirmandoSalida] = useState(false);
  const [iniciandoOtra, setIniciandoOtra] = useState(false);
  const [mensajeError, setMensajeError] = useState('');
  const [geminiGuard, setGeminiGuard] = useState(null);
  const [geminiBanner, setGeminiBanner] = useState(null);
  const geminiTimerRef = useRef(null);

  const aplicarEstadoGeminiGuard = useCallback((estado) => {
    if (!estado) return;
    setGeminiGuard(estado);

    if (geminiTimerRef.current) {
      clearTimeout(geminiTimerRef.current);
      geminiTimerRef.current = null;
    }

    if (estado.mode === 'LOCAL') {
      setGeminiBanner({
        tone: estado.reason === 'QUOTA_429' ? 'warn' : 'local',
        text: estado.message || 'Alta demanda: jugando con motor táctico local.',
      });
      return;
    }

    if (estado.mode === 'GEMINI' && estado.promoted) {
      setGeminiBanner({
        tone: 'promoted',
        text: estado.message || 'IA avanzada activada en tu mesa.',
      });
      geminiTimerRef.current = setTimeout(() => {
        setGeminiBanner(null);
        geminiTimerRef.current = null;
      }, 7000);
      return;
    }

    setGeminiBanner(null);
  }, []);

  useEffect(() => () => {
    if (geminiTimerRef.current) {
      clearTimeout(geminiTimerRef.current);
      geminiTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    setSonidoActivado(false);
  }, []);

  // Conexión Socket.IO aislada para GUEST con reconexión automática dentro de los 5 min de gracia
  useEffect(() => {
    if (!token) return undefined;

    const socket = io(BACKEND_URL, {
      auth: { modo: 'GUEST', authToken: token },
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionAttempts: 25,
      reconnectionDelay: 1200,
    });
    socketRef.current = socket;

    socket.on('connect', () => {
      setConectado(true);
      setReconectando(false);
      setMensajeError('');

      socket.emit('guest_obtener_estado', {}, (res) => {
        if (res && res.invite) {
          setInviteInfo(res.invite);
        }

        if (res && res.ok && res.hasActiveSession && res.state) {
          iniciadoRef.current = true;
          setGameState(res.state);
          if (res.geminiGuard) {
            aplicarEstadoGeminiGuard(res.geminiGuard);
          } else if (res.state.guestMeta && res.state.guestMeta.geminiGuard) {
            aplicarEstadoGeminiGuard(res.state.guestMeta.geminiGuard);
          }
          return;
        }

        // Si entramos recién desde InvitacionGuestView, iniciar partida una sola vez
        if (!iniciadoRef.current && initialMatch && !initialMatch.resumedOnly) {
          iniciadoRef.current = true;
          socket.emit(
            'guest_iniciar_partida',
            {
              attemptId: initialMatch.attemptId,
              attemptNumber: initialMatch.attemptNumber,
              nickname: initialMatch.nickname || (user && user.nickname) || 'Invitado',
              nivelBots: Number(initialMatch.nivelBots) || 5,
              velocidadBots: initialMatch.velocidadBots || 'normal',
              usarSenalRapida: Boolean(initialMatch.usarSenalRapida === true),
            },
            (initRes) => {
              if (!initRes || !initRes.ok) {
                setMensajeError((initRes && initRes.error) || 'No se pudo iniciar la partida');
                if (initRes && initRes.invite) setInviteInfo(initRes.invite);
                return;
              }
              if (initRes.geminiGuard) {
                aplicarEstadoGeminiGuard(initRes.geminiGuard);
              }
              if (initRes.state) {
                setGameState(initRes.state);
                if (initRes.state.guestMeta && initRes.state.guestMeta.invite) {
                  setInviteInfo(initRes.state.guestMeta.invite);
                }
                if (!initRes.geminiGuard && initRes.state.guestMeta && initRes.state.guestMeta.geminiGuard) {
                  aplicarEstadoGeminiGuard(initRes.state.guestMeta.geminiGuard);
                }
              }
            },
          );
        } else if (!iniciadoRef.current) {
          // La sesión expiró (> 5 min) o ya no existe en RAM
          if (typeof onSalirMesa === 'function') {
            onSalirMesa();
          }
        }
      });
    });

    socket.on('disconnect', () => {
      setConectado(false);
      setReconectando(true);
    });

    socket.on('connect_error', (err) => {
      setConectado(false);
      setMensajeError(err && err.message ? err.message : 'Error de conexión con la mesa');
    });

    socket.on('guest_gameState', (st) => {
      setGameState(st);
      if (st && st.guestMeta && st.guestMeta.invite) {
        setInviteInfo(st.guestMeta.invite);
      }
      if (st && !st.gameOver) {
        setRoundResult(null);
      }
    });

    socket.on('guest_gameOver', (res) => {
      setRoundResult(res);
      if (res && res.invite) {
        setInviteInfo(res.invite);
      }
    });

    socket.on('gemini_guard_status', (estado) => {
      aplicarEstadoGeminiGuard(estado);
    });

    socket.on('guest_error', (payload) => {
      if (payload && payload.error) {
        setMensajeError(payload.error);
      }
    });

    socket.on('public_access_locked', (payload) => {
      marcarAccesoPublicoBloqueado();
      setReconectando(false);
      setMensajeError(
        (payload && payload.message) || 'El acceso público fue pausado temporalmente por el administrador.',
      );
      socket.disconnect();
      if (typeof onSalirMesa === 'function') {
        onSalirMesa();
      }
    });

    socket.on('security_flood_disconnect', (payload) => {
      setReconectando(false);
      setMensajeError(
        (payload && payload.error) || 'Desconectado por política anti-flood.',
      );
    });

    return () => {
      socket.disconnect();
      socketRef.current = null;
    };
  }, [token, initialMatch, user, onSalirMesa, aplicarEstadoGeminiGuard, marcarAccesoPublicoBloqueado]);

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
  const matchWinnerTeamId =
    (roundResult && roundResult.matchWinnerTeamId) ||
    (gameState && gameState.matchWinnerTeamId) ||
    null;

  const prevGameOver = useRef(gameOver);
  useEffect(() => {
    if (gameOver && !prevGameOver.current) {
      prevGameOver.current = true;
      if (matchWinnerTeamId) {
        setShowConfetti(true);
        setShowResults(false);
      } else {
        setShowConfetti(false);
        setShowResults(true);
      }
    } else if (!gameOver && prevGameOver.current) {
      prevGameOver.current = false;
      setShowConfetti(false);
      setShowResults(false);
    }
  }, [gameOver, matchWinnerTeamId]);

  useEffect(() => {
    if (!showConfetti) return undefined;
    const timer = setTimeout(() => setShowConfetti(false), 30600);
    return () => clearTimeout(timer);
  }, [showConfetti]);

  const jugarFicha = useCallback((tile, extreme) => {
    if (!socketRef.current) return;
    socketRef.current.emit('guest_jugar', { tile, extreme }, (res) => {
      if (res && !res.ok && res.error) {
        setMensajeError(res.error);
      }
    });
  }, []);

  const pasarTurno = useCallback(() => {
    if (!socketRef.current) return;
    socketRef.current.emit('guest_pasar', {}, (res) => {
      if (res && !res.ok && res.error) {
        setMensajeError(res.error);
      }
    });
  }, []);

  const handleSiguienteRonda = useCallback(() => {
    if (!socketRef.current) return;
    setShowResults(false);
    socketRef.current.emit('guest_nueva_ronda', {}, () => {});
  }, []);

  const nivelBotsActual = Number(
    (gameState && gameState.guestMeta && gameState.guestMeta.nivelBots) ||
    (initialMatch && initialMatch.nivelBots) ||
    5
  );
  const metaNivelGuest = obtenerMetaNivelBot(nivelBotsActual, 5);

  const handleJugarOtraPartida = useCallback(() => {
    if (!socketRef.current || iniciandoOtra) return;
    setIniciandoOtra(true);
    setMensajeError('');
    const apodo = (gameState && gameState.guestMeta && gameState.guestMeta.nickname)
      || (user && user.nickname)
      || 'Invitado';

    const velocidadActual = (gameState && gameState.guestMeta && gameState.guestMeta.velocidadBots)
      || (initialMatch && initialMatch.velocidadBots)
      || 'normal';
    const usarSenalActual = Boolean(
      (gameState && gameState.guestMeta && gameState.guestMeta.usarSenalRapida === true) ||
      (initialMatch && initialMatch.usarSenalRapida === true)
    );

    socketRef.current.emit('guest_iniciar_partida', {
      nickname: apodo,
      nivelBots: nivelBotsActual,
      velocidadBots: velocidadActual,
      usarSenalRapida: usarSenalActual,
    }, (res) => {
      setIniciandoOtra(false);
      if (!res || !res.ok) {
        setMensajeError((res && res.error) || 'No se pudo iniciar otra partida');
        if (res && res.invite) setInviteInfo(res.invite);
        return;
      }
      setRoundResult(null);
      setShowConfetti(false);
      setShowResults(false);
      if (res.geminiGuard) {
        aplicarEstadoGeminiGuard(res.geminiGuard);
      }
      if (res.state) {
        setGameState(res.state);
        if (res.state.guestMeta && res.state.guestMeta.invite) {
          setInviteInfo(res.state.guestMeta.invite);
        }
      }
    });
  }, [gameState, user, iniciandoOtra, nivelBotsActual, aplicarEstadoGeminiGuard]);

  const confirmarAbandono = useCallback(() => {
    setConfirmandoSalida(false);
    if (socketRef.current) {
      socketRef.current.emit('guest_abandonar', {}, () => {
        if (typeof onSalirMesa === 'function') {
          onSalirMesa();
        }
      });
    } else if (typeof onSalirMesa === 'function') {
      onSalirMesa();
    }
  }, [onSalirMesa]);

  const handleSalirClick = useCallback(() => {
    if (matchWinnerTeamId) {
      confirmarAbandono();
      return;
    }
    setConfirmandoSalida(true);
  }, [matchWinnerTeamId, confirmarAbandono]);

  const handleSalirDefinitivo = useCallback(async () => {
    if (socketRef.current) {
      socketRef.current.emit('guest_abandonar', {}, () => {});
    }
    await cerrarSesion();
    limpiarInviteUrl();
    if (typeof onSalirMesa === 'function') {
      onSalirMesa();
    }
  }, [cerrarSesion, limpiarInviteUrl, onSalirMesa]);

  const humanPlayerId = (gameState && gameState.guestMeta && gameState.guestMeta.humanPlayerId) || 'HUMANO_GUEST';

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
      paused: false,
      togglePause: NOOP,
      setTableWidth: NOOP,
      tableWidth: 800,
      marcarDev: false,
      colorPips: false,
      showBots: false,
      startGame: NOOP,
      restartRound: NOOP,
      roundResult,
      egoId: humanPlayerId,
      barajandoActivo,
      barajandoFase,
      senalRapidaEvento: gameState.senalRapidaEvento || null,
    };
  }, [
    gameState,
    selectedTile,
    jugarFicha,
    pasarTurno,
    roundResult,
    humanPlayerId,
    barajandoActivo,
    barajandoFase,
  ]);

  if (!gameState || !gameState.players || !facade) {
    return (
      <div className="v2-screen">
        <div className="v2-card">
          <div className="v2-badge-vip">🀄 MESA VIP — {metaNivelGuest.badge}</div>
          <h2 className="v2-title">Preparando tu mesa...</h2>
          <p className="v2-subtitle">
            {mensajeError || (conectado ? 'Repartiendo fichas...' : 'Conectando con el servidor...')}
          </p>
          {mensajeError && (
            <button type="button" className="v2-btn-secondary" onClick={onSalirMesa}>
              Volver
            </button>
          )}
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
  const equiposNombre = gameState.teams || { team1: { name: 'Nosotros' }, team2: { name: 'Ellos' } };
  const nombresJugador = Object.fromEntries(jugadores.map((j) => [j.id, j.name]));

  const usedCount = inviteInfo ? inviteInfo.usedCount : (gameState.guestMeta && gameState.guestMeta.attemptNumber) || 1;
  const maxUses = inviteInfo ? inviteInfo.maxUses : 5;
  const remainingUses = inviteInfo ? inviteInfo.remainingUses : Math.max(0, maxUses - usedCount);
  const puedeOtraPartida = remainingUses > 0 && (!inviteInfo || inviteInfo.status === 'ACTIVE');

  const ganoHumano = matchWinnerTeamId === 'team1';
  const esZapatero = matchWinnerTeamId && (ganoHumano ? marcador.team2 === 0 : marcador.team1 === 0);

  const esMiTurno = !barajandoActivo && !gameState.barajando && !gameOver && gameState.currentTurn === humanPlayerId;

  return (
    <div className={`red-view v2-guest-view ${isInspectionMode ? 'modo-inspeccion' : ''} ${esMiTurno ? 'mi-turno-movil' : ''}`}>
      {/* HUD minimalista superior izquierdo: Nosotros vs Ellos + Partidas X/5 */}
      <div className="red-equipos-panel v2-guest-hud">
        <div className="red-equipos-titulo v2-guest-titulo-flex">
          <span>🀄 Partida {usedCount}/{maxUses} · R{gameState.roundNumber || 1}</span>
          <span
            className={`v2-level-badge nivel-${metaNivelGuest.nivel}`}
            title={metaNivelGuest.etiqueta}
          >
            {metaNivelGuest.badge}
          </span>
        </div>
        <div className="red-equipo-linea">
          <span className="red-pto-dot r1" />
          Nosotros — <b>{marcador.team1 ?? 0}</b>
        </div>
        <div className="red-equipo-linea">
          <span className="red-pto-dot r2" />
          Ellos — <b>{marcador.team2 ?? 0}</b>
        </div>
        {geminiGuard && (
          <div className={`v2-gemini-pill ${geminiGuard.mode === 'GEMINI' ? 'ia' : 'local'}`}>
            {geminiGuard.mode === 'GEMINI' ? '✨ IA Avanzada' : `⚙️ Motor Local (${metaNivelGuest.codigo})`}
          </div>
        )}
      </div>

      {/* Controles minimalistas superiores derechos (sin Analizador IA ni depuración) */}
      <div className="v2-guest-top-controls">
        <button
          type="button"
          className={`v2-guest-icon-btn ${sonidoOn ? 'on' : 'off'}`}
          onClick={() => setSonidoOn(toggleSonido())}
          title={sonidoOn ? 'Apagar sonido' : 'Encender sonido'}
          aria-label="Alternar sonido"
        >
          {sonidoOn ? <Volume2 size={18} /> : <VolumeX size={18} />}
        </button>
        <button
          type="button"
          className="v2-guest-icon-btn"
          onClick={() => setShowResults(true)}
          title="Marcador de rondas"
          aria-label="Ver marcador"
        >
          <Trophy size={18} />
        </button>
        {gameOver && !matchWinnerTeamId && (
          <button
            type="button"
            className="v2-guest-icon-btn v2-guest-next-btn"
            onClick={handleSiguienteRonda}
            title="Siguiente mano"
            aria-label="Siguiente mano"
          >
            <Play size={18} />
          </button>
        )}
        <button
          type="button"
          className="v2-guest-icon-btn v2-guest-exit-btn"
          onClick={handleSalirClick}
          title="Salir de la partida"
          aria-label="Salir de la partida"
        >
          <LogOut size={18} />
        </button>
      </div>

      {reconectando && (
        <div className="v2-guest-reconnect-banner">
          🔄 Reconectando a tu mesa... Tu partida sigue viva durante 5 minutos.
        </div>
      )}

      {mensajeError && !reconectando && (
        <div className="v2-guest-error-toast" onClick={() => setMensajeError('')}>
          ⚠️ {mensajeError}
        </div>
      )}

      {geminiBanner && !reconectando && !mensajeError && (
        <div
          className={`v2-gemini-banner ${geminiBanner.tone}`}
          onClick={() => setGeminiBanner(null)}
          role="status"
        >
          {geminiBanner.tone === 'promoted' ? '✨ ' : '⚙️ '}
          {geminiBanner.text}
        </div>
      )}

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

      {showResults && !matchWinnerTeamId && (
        <RoundResultsModal
          matchHistory={gameState.matchHistory || []}
          teamScores={marcador}
          teamNames={equiposNombre}
          playerNames={nombresJugador}
          onClose={() => setShowResults(false)}
          onNextGame={handleSiguienteRonda}
          esCreador={true}
          hayCampeon={false}
        />
      )}

      {/* Pantalla final de partida (100 puntos) con opción de jugar otra partida */}
      {matchWinnerTeamId && (
        <div className="v2-guest-overlay">
          <div className="v2-card v2-guest-finish-card">
            <div className={ganoHumano ? 'v2-badge-done' : 'v2-badge-vip'}>
              {ganoHumano ? '🏆 ¡VICTORIA!' : '🀄 PARTIDA FINALIZADA'}
            </div>
            <h2 className="v2-title">
              {ganoHumano ? '¡Ganaste la partida!' : `Ganaron los Bots (${metaNivelGuest.badge})`}
            </h2>
            {esZapatero && <p className="v2-invite-label">👞 ¡Zapatero! (0 puntos rival)</p>}

            <div className="v2-stats-grid">
              <div className="v2-stat-pill">
                <span className="v2-stat-label">Nosotros</span>
                <span className="v2-stat-value">{marcador.team1 ?? 0}</span>
              </div>
              <div className="v2-stat-pill">
                <span className="v2-stat-label">Ellos</span>
                <span className="v2-stat-value">{marcador.team2 ?? 0}</span>
              </div>
            </div>

            {puedeOtraPartida ? (
              <div className="v2-guest-finish-actions">
                <button
                  type="button"
                  className="v2-btn-primary"
                  onClick={handleJugarOtraPartida}
                  disabled={iniciandoOtra}
                >
                  {iniciandoOtra
                    ? 'Iniciando...'
                    : `🎮 Jugar otra partida (quedan ${remainingUses}/${maxUses})`}
                </button>
                <button type="button" className="v2-btn-ghost" onClick={confirmarAbandono}>
                  Volver al resumen
                </button>
              </div>
            ) : (
              <div className="v2-guest-finish-actions">
                <p className="v2-subtitle">
                  🎉 ¡Gracias por jugar! Completaste tus {usedCount}/{maxUses} partidas VIP.
                </p>
                <button type="button" className="v2-btn-primary" onClick={handleSalirDefinitivo}>
                  Salir
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Confirmación de abandono voluntario */}
      {confirmandoSalida && (
        <div className="v2-guest-overlay">
          <div className="v2-card v2-guest-confirm-card">
            <div className="v2-badge-lock">⚠️ ABANDONAR PARTIDA</div>
            <h3 className="v2-title">¿Salir de esta partida?</h3>
            <p className="v2-subtitle">
              Si abandonas ahora, esta partida se cerrará y el uso ya fue consumido.
              Si solo deseas volver en unos minutos, cierra o recarga sin abandonar (tienes 5 min de gracia).
            </p>
            <div className="v2-actions-row">
              <button
                type="button"
                className="v2-btn-secondary"
                onClick={() => setConfirmandoSalida(false)}
              >
                Seguir jugando
              </button>
              <button
                type="button"
                className="v2-btn-primary"
                onClick={confirmarAbandono}
              >
                Sí, abandonar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default GuestBotsGame;
