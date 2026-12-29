import React, { useState, useRef, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { GripHorizontal } from 'lucide-react';
import { nombreCamelCase, formatearEquipoTotales } from '../utils/nombre';
import './RoundResultsModal.css';

const REASON_LABELS = {
  empty_hand: 'Mano vacía',
  deadlock: 'Tranca',
  auto_deadlock: 'Tranca automática',
  draw: 'Empate',
};

// Modal de resultados del torneo: quién ganó la última ronda, totales
// acumulados y lista con scroll de todas las rondas jugadas.
// El icono del análisis táctico NO va aquí: vive en la barra superior de iconos
// de la mesa, y solo aparece cuando la partida ya terminó.
const RoundResultsModal = ({
  matchHistory,
  teamScores,
  teamNames,
  playerNames,
  onClose,
  onNextGame,
  esCreador,
  hayCampeon,
  onAbrirLaboratorio,
  laboratorioAbierto,
  draggable = false,
}) => {
  const [expandido, setExpandido] = useState(false);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [arrastrando, setArrastrando] = useState(false);
  const modalRef = useRef(null);
  const dragRef = useRef(null);

  useEffect(() => {
    if (!draggable) return undefined;

    const onPointerMove = (e) => {
      if (!dragRef.current) return;
      const { startX, startY, origX, origY, baseLeft, baseTop, width } = dragRef.current;
      const rawX = origX + (e.clientX - startX);
      const rawY = origY + (e.clientY - startY);

      const minVisX = 120;
      const minX = 8 - baseLeft - Math.max(0, width - minVisX);
      const maxX = window.innerWidth - 8 - baseLeft - Math.min(width, minVisX);
      const minY = 8 - baseTop;
      const maxY = window.innerHeight - 54 - baseTop;

      const clampedX = Math.max(minX, Math.min(maxX, rawX));
      const clampedY = Math.max(minY, Math.min(maxY, rawY));
      setOffset({ x: Math.round(clampedX), y: Math.round(clampedY) });
    };

    const onPointerUp = () => {
      if (dragRef.current) {
        dragRef.current = null;
        setArrastrando(false);
      }
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
    };
  }, [draggable]);

  const iniciarArrastre = useCallback(
    (e) => {
      if (!draggable) return;
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      if (e.target && e.target.closest && e.target.closest('button')) return;

      const rect = modalRef.current ? modalRef.current.getBoundingClientRect() : null;
      const width = rect ? rect.width : 520;
      const height = rect ? rect.height : 420;
      const baseLeft = rect ? rect.left - offset.x : Math.max(12, (window.innerWidth - width) / 2);
      const baseTop = rect ? rect.top - offset.y : Math.max(12, (window.innerHeight - height) / 2);

      dragRef.current = {
        startX: e.clientX,
        startY: e.clientY,
        origX: offset.x,
        origY: offset.y,
        baseLeft,
        baseTop,
        width,
        height,
      };
      setArrastrando(true);
      e.preventDefault();
    },
    [draggable, offset.x, offset.y]
  );

  if (!matchHistory) return null;

  const team1Raw = (teamNames && teamNames.team1 && teamNames.team1.name) || 'Equipo 1';
  const team2Raw = (teamNames && teamNames.team2 && teamNames.team2.name) || 'Equipo 2';
  const team1 = formatearEquipoTotales(team1Raw) || team1Raw;
  const team2 = formatearEquipoTotales(team2Raw) || team2Raw;
  const t1Score = (teamScores && teamScores.team1) || 0;
  const t2Score = (teamScores && teamScores.team2) || 0;
  const ultima = matchHistory[matchHistory.length - 1];

  // Nombres de jugadores: priorizar el nombre real recibido en `playerNames`
  // (tanto para el humano/admin en red como en bots).
  const NOMBRES_CORTOS = {
    HUMANO_WLOPERA: (playerNames && (playerNames.HUMANO_WLOPERA || playerNames.human)) || 'Jugador',
    BOT_VIOLETA: 'Halcón Milenario',
    BOT_CARLOS: 'Tigre de Carayaca',
    BOT_MARIA: 'Huracán del Caribe',
  };
  const nombreJugador = (id) => nombreCamelCase((playerNames && playerNames[id]) || NOMBRES_CORTOS[id] || id, true);
  // Ganador de una ronda: el jugador que se quedó sin fichas si la ronda se
  // cerró por mano vacía; en tranca, el nombre del equipo ganador.
  const ganadorTexto = (r) => {
    if (!r || r.draw || !r.winnerTeamId) return 'Empate';
    const equipo = r.winnerTeamId === 'team1' ? team1 : team2;
    if (r.reason === 'empty_hand' && r.winnerPlayerId) {
      return `${nombreJugador(r.winnerPlayerId)} (${equipo})`;
    }
    return equipo;
  };

  const titulo = matchHistory.length === 0
    ? 'Resultados del Torneo'
    : `Modo Ronda ${ultima.roundNumber || matchHistory.length}: Finalizada`;

  const winnerName = ultima ? ganadorTexto(ultima) : null;

  const modalContent = (
    <div
      className={`rr-overlay ${draggable ? 'rr-overlay-draggable' : ''}`}
      onClick={draggable ? undefined : onClose}
    >
      <div
        ref={modalRef}
        className={`rr-modal ${draggable ? 'rr-draggable' : ''} ${arrastrando ? 'rr-dragging' : ''}`}
        style={
          draggable
            ? { transform: `translate3d(${offset.x}px, ${offset.y}px, 0)` }
            : undefined
        }
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className={`rr-header ${draggable ? 'rr-drag-handle' : ''}`}
          onPointerDown={draggable ? iniciarArrastre : undefined}
          title={draggable ? 'Arrastra para mover la ventana y ver la mesa' : undefined}
        >
          <h2 className="rr-header-title">
            {draggable && <GripHorizontal size={16} className="rr-drag-grip" aria-hidden="true" />}
            <span>🏆 {titulo}</span>
          </h2>
          <button className="rr-close" onClick={onClose} title="Cerrar">✕</button>
        </div>

        {/* Quién ganó la última ronda */}
        {ultima && (
          <div className={`rr-ultima-round ${ultima.winnerTeamId ? (ultima.winnerTeamId === 'team1' ? 't1' : 't2') : 'draw'}`}>
            {ultima.draw ? (
              <span className="rr-ultima-text">🤝 Ronda empatada</span>
            ) : (
              <span className="rr-ultima-text">🏅 Ganó la ronda: <b>{winnerName}</b></span>
            )}
            <span className="rr-ultima-reason">{REASON_LABELS[ultima.reason] || ultima.reason}</span>
          </div>
        )}

        {/* Totales acumulados */}
        <div className="rr-totales">
          <div className={`rr-team-total ${t1Score >= 100 || t1Score > t2Score ? 'winner' : ''}`}>
            <span className="rr-team-label">{team1}</span>
            <span className="rr-score">{t1Score}</span>
          </div>
          <div className="rr-vs">VS</div>
          <div className={`rr-team-total ${t2Score >= 100 || t2Score > t1Score ? 'winner' : ''}`}>
            <span className="rr-team-label">{team2}</span>
            <span className="rr-score">{t2Score}</span>
          </div>
        </div>
        <p className="rr-meta-limit">Torneo al primer equipo en llegar a <b>100 puntos</b></p>

        {/* Lista de rondas: 2 visibles por defecto, expandir para ver todas */}
        <div className={`rr-rondas-scroll ${expandido ? 'expandido' : ''}`}>
          {matchHistory.length === 0 ? (
            <p className="rr-empty">Aún no se han jugado rondas.</p>
          ) : (
            [...matchHistory].reverse().map((r, i) => (
              <div
                key={i}
                className={`rr-ronda-card ${r.winnerTeamId === 'team1' ? 't1-wins' : r.winnerTeamId === 'team2' ? 't2-wins' : 'draw'} ${!expandido && i >= 2 ? 'rr-ronda-oculta' : ''}`}
              >
                <div className="rr-ronda-head">
                  <span className="rr-ronda-num">Ronda {r.roundNumber || matchHistory.length - i}</span>
                  <span className="rr-ronda-reason">{REASON_LABELS[r.reason] || r.reason}</span>
                </div>
                <div className="rr-ronda-body">
                  <div className="rr-ronda-pips">
                    <span className={`rr-ronda-pip ${r.winnerTeamId === 'team1' ? 'winner' : ''}`}>{team1}: <b>{r.team1Pips}</b></span>
                    <span className="rr-ronda-divider">|</span>
                    <span className={`rr-ronda-pip ${r.winnerTeamId === 'team2' ? 'winner' : ''}`}>{team2}: <b>{r.team2Pips}</b></span>
                  </div>
                  <div className="rr-ronda-acum">
                    Ganador: {ganadorTexto(r)} · Acumulado +{r.team1Scores}/+{r.team2Scores}
                  </div>
                </div>
              </div>
            ))
          )}
          {matchHistory.length > 2 && (
            <button className="rr-expand-btn" onClick={() => setExpandido(!expandido)}>
              {expandido ? '▲ Mostrar menos' : `▼ Ver todas las rondas (${matchHistory.length})`}
            </button>
          )}
        </div>

        <div className="rr-footer">
          {onAbrirLaboratorio && !laboratorioAbierto && (
            <button
              type="button"
              className="rr-btn-lab"
              onClick={() => {
                onClose();
                onAbrirLaboratorio();
              }}
              title="Abrir partida en el Laboratorio de Reproducción y Análisis Táctico"
            >
              🎬 Analizar en Laboratorio
            </button>
          )}
          {onNextGame && esCreador && (
            <button className="rr-btn-next" onClick={onNextGame}>
              {hayCampeon ? '🏆 Jugar Nuevo Torneo' : '▶ Siguiente partida'}
            </button>
          )}
          <button className="rr-btn-close" onClick={onClose}>Cerrar</button>
        </div>
      </div>
    </div>
  );

  if (draggable && typeof document !== 'undefined') {
    return createPortal(modalContent, document.body);
  }
  return modalContent;
};

export default RoundResultsModal;