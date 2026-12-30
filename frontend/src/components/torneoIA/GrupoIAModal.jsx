import React, { useMemo } from 'react';
import { createPortal } from 'react-dom';
import { X, Film } from 'lucide-react';
import { useEsc } from '../../hooks/useEsc';
import useVentanaModal from '../../hooks/useVentanaModal';
import ResizeHandles8 from '../ResizeHandles8';

const MAX_RONDAS_GRUPO = 12;

const GrupoIAModal = ({ torneo, phaseNum, groupId, onClose, onSelectTeam, onAbrirReplay }) => {
  useEsc(onClose);
  const {
    modalRef,
    interactuando,
    iniciarArrastre,
    iniciarRedimension,
    ventanaStyle
  } = useVentanaModal({
    initialWidth: 720,
    initialHeight: 600,
    minWidth: 380,
    minHeight: 320
  });

  const info = useMemo(() => {
    const fase = torneo && torneo.phases && torneo.phases[phaseNum];
    if (!fase || !Array.isArray(fase.groups)) return null;
    const grupo = fase.groups.find((g) => g.id === groupId);
    if (!grupo) return null;

    const equiposMap = new Map((torneo.teams || []).map((t) => [t.id, t]));
    const roundsPerGroup = Math.min(
      Math.max(1, Number((torneo.meta && torneo.meta.roundsPerGroup) || 6)),
      MAX_RONDAS_GRUPO
    );
    const numerosRonda = Array.from({ length: roundsPerGroup }, (_, idx) => idx + 1);
    const rondas = numerosRonda.map((r) => ({
      round: r,
      vuelta: roundsPerGroup === 6 ? (r <= 3 ? 'Ida' : 'Vuelta') : null,
      matches: (grupo.matches || []).filter((m) => m.round === r),
    }));

    return {
      fase,
      grupo,
      equiposMap,
      roundsPerGroup,
      rondas,
      desempates: grupo.tiebreakMatches || [],
    };
  }, [torneo, phaseNum, groupId]);

  if (!info) return null;

  const { fase, grupo, equiposMap, roundsPerGroup, rondas, desempates } = info;

  const renderMatch = (m) => {
    const tA = equiposMap.get(m.teamAId);
    const tB = equiposMap.get(m.teamBId);
    const hasReplay = Boolean(m.gameLog && Array.isArray(m.gameLog.rounds) && m.gameLog.rounds.length > 0);

    return (
      <div key={m.matchId} className="torneo-ia-match-row">
        <div className="torneo-ia-match-top">
          <span>{m.isTiebreak ? m.tiebreakLabel || 'Partido de Desempate' : `Partido ${m.matchId}`}</span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            {m.botLevel && <span className="torneo-ia-status-pill info">{m.botLevel}</span>}
            <span className={`torneo-ia-status-pill ${m.status === 'FINALIZADO' ? 'ok' : ''}`}>
              {m.status}
            </span>
          </div>
        </div>
        <div className="torneo-ia-match-vs">
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="torneo-ia-team-link"
              onClick={() => onSelectTeam(m.teamAId)}
            >
              {tA ? `${tA.flag} ${tA.country}` : m.teamAId}
            </button>
            <span style={{ color: '#9fb4be' }}>vs</span>
            <button
              type="button"
              className="torneo-ia-team-link"
              onClick={() => onSelectTeam(m.teamBId)}
            >
              {tB ? `${tB.flag} ${tB.country}` : m.teamBId}
            </button>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span className="torneo-ia-match-score">
              {m.status === 'FINALIZADO' ? `${m.scoreA} - ${m.scoreB}` : '—'}
            </span>
            {hasReplay && onAbrirReplay && (
              <button
                type="button"
                className="torneo-ia-btn outline mini"
                onClick={() => onAbrirReplay(m)}
              >
                <Film size={13} /> Repetición ({m.gameLog.rounds.length})
              </button>
            )}
          </div>
        </div>
      </div>
    );
  };

  const contenido = (
    <div className="torneo-ia-modal-overlay" onClick={onClose}>
      <div
        ref={modalRef}
        className={`torneo-ia-modal-card wm-movable-modal ${interactuando ? 'wm-interacting' : ''}`}
        style={ventanaStyle}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="torneo-ia-modal-head wm-drag-header"
          onPointerDown={iniciarArrastre}
          title="Arrastra para mover la ventana"
        >
          <div>
            <h3 style={{ margin: 0, fontSize: 18 }}>
              {grupo.name} — {fase.name}
            </h3>
            <span style={{ fontSize: 12, color: '#9fb4be' }}>
              Calendario Round Robin ({roundsPerGroup} rondas
              {roundsPerGroup === 6 ? ' — Ida y Vuelta' : ''}) y desempates · Replays en Laboratorio
            </span>
          </div>
          <button
            type="button"
            className="torneo-ia-btn outline mini"
            onClick={onClose}
            aria-label="Cerrar"
          >
            <X size={16} />
          </button>
        </div>

        <div className="torneo-ia-modal-body">
          {rondas.map((r) => (
            <div key={r.round} style={{ marginBottom: 14 }}>
              <h4 style={{ margin: '0 0 8px', fontSize: 13, color: '#38bdf8' }}>
                RONDA {r.round}
                {r.vuelta ? ` — ${r.vuelta.toUpperCase()}` : ''}
              </h4>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {r.matches.map(renderMatch)}
              </div>
            </div>
          ))}

          {desempates.length > 0 && (
            <div style={{ marginTop: 16 }}>
              <h4 style={{ margin: '0 0 8px', fontSize: 13, color: '#fde047' }}>
                PARTIDOS DE DESEMPATE (RONDA 7)
              </h4>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {desempates.map(renderMatch)}
              </div>
            </div>
          )}
        </div>
        <ResizeHandles8 onStartResize={iniciarRedimension} />
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(contenido, document.body) : contenido;
};

export default GrupoIAModal;
