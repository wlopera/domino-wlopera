import React, { useMemo } from 'react';
import { createPortal } from 'react-dom';
import { X, Film } from 'lucide-react';
import { useEsc } from '../../hooks/useEsc';
import useVentanaModal from '../../hooks/useVentanaModal';
import ResizeHandles8 from '../ResizeHandles8';

const MAX_FASES = 6;
const MAX_GRUPOS = 8;
const MAX_PARTIDOS = 64;

function construirHistorialLocalIA(torneo, teamId) {
  if (!torneo || !Array.isArray(torneo.teams)) return null;
  const equipo = torneo.teams.find((t) => t.id === teamId);
  if (!equipo) return null;

  const equiposMap = new Map(torneo.teams.map((t) => [t.id, t]));
  const stats = { PJ: 0, PG: 0, PP: 0, PF: 0, PC: 0, DIF: 0 };
  const historial = [];

  const claves = Object.keys(torneo.phases || {})
    .sort((a, b) => Number(a) - Number(b))
    .slice(0, MAX_FASES);

  for (let f = 0; f < claves.length; f += 1) {
    const fase = torneo.phases[claves[f]];
    if (!fase || !Array.isArray(fase.groups)) continue;

    const limGrupos = Math.min(fase.groups.length, MAX_GRUPOS);
    for (let g = 0; g < limGrupos; g += 1) {
      const grp = fase.groups[g];
      if (!grp) continue;

      const todos = [...(grp.matches || []), ...(grp.tiebreakMatches || [])];
      const limPartidos = Math.min(todos.length, MAX_PARTIDOS);
      for (let m = 0; m < limPartidos; m += 1) {
        const partido = todos[m];
        if (!partido || (partido.teamAId !== teamId && partido.teamBId !== teamId)) continue;

        const esA = partido.teamAId === teamId;
        const rival = equiposMap.get(esA ? partido.teamBId : partido.teamAId);
        const pf = esA ? partido.scoreA : partido.scoreB;
        const pc = esA ? partido.scoreB : partido.scoreA;

        if (partido.status === 'FINALIZADO') {
          stats.PJ += 1;
          stats.PF += Number(pf) || 0;
          stats.PC += Number(pc) || 0;
          if (partido.winnerTeamId === teamId) stats.PG += 1;
          else stats.PP += 1;
        }

        historial.push({
          partido,
          phaseName: fase.name,
          groupName: grp.name,
          rival,
          pf,
          pc,
          gano: partido.status === 'FINALIZADO' ? partido.winnerTeamId === teamId : null,
          hasReplay: Boolean(
            partido.gameLog && Array.isArray(partido.gameLog.rounds) && partido.gameLog.rounds.length > 0
          ),
        });
      }
    }
  }

  stats.DIF = stats.PF - stats.PC;
  return { equipo, stats, historial };
}

const EquipoIAModal = ({ torneo, teamId, onClose, onAbrirReplay }) => {
  useEsc(onClose);
  const {
    modalRef,
    interactuando,
    iniciarArrastre,
    iniciarRedimension,
    ventanaStyle
  } = useVentanaModal({
    initialWidth: 680,
    initialHeight: 560,
    minWidth: 380,
    minHeight: 320
  });

  const detalle = useMemo(() => construirHistorialLocalIA(torneo, teamId), [torneo, teamId]);
  if (!detalle) return null;

  const { equipo, stats, historial } = detalle;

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
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span style={{ fontSize: 26 }}>{equipo.flag}</span>
            <div>
              <h3 style={{ margin: 0, fontSize: 18 }}>
                {equipo.country} ({equipo.code})
              </h3>
              <span style={{ fontSize: 12, color: '#9fb4be' }}>
                {equipo.isHumanTeam
                  ? 'Selección del Usuario · Pareja fija (Humano + Bot IA)'
                  : 'Selección Bots IA · Pareja fija'}
              </span>
            </div>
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
          <h4 style={{ margin: '0 0 8px', fontSize: 13, color: '#9fb4be' }}>
            PLANTILLA DE PAREJA FIJA (2 JUGADORES)
          </h4>
          <div className="torneo-ia-roster-grid">
            {(equipo.players || []).map((p) => (
              <div key={p.id} className="torneo-ia-player-box">
                <div style={{ fontWeight: 700, fontSize: 14 }}>
                  {p.isHuman ? '👤' : '🧠'} {p.name}
                </div>
                <div style={{ fontSize: 11.5, color: '#9fb4be', marginTop: 3 }}>
                  {p.role === 'CAPITAN' ? 'Capitán' : 'Compañero'} ·{' '}
                  {p.isHuman ? 'Jugador Humano' : 'Bot Avanzado IA'}
                </div>
              </div>
            ))}
          </div>

          <h4 style={{ margin: '0 0 8px', fontSize: 13, color: '#9fb4be' }}>
            ESTADÍSTICAS ACUMULADAS DEL TORNEO
          </h4>
          <div className="torneo-ia-stats-strip">
            <div className="torneo-ia-stat-cell">
              <span>PJ</span>
              <strong>{stats.PJ}</strong>
            </div>
            <div className="torneo-ia-stat-cell">
              <span>PG</span>
              <strong>{stats.PG}</strong>
            </div>
            <div className="torneo-ia-stat-cell">
              <span>PP</span>
              <strong>{stats.PP}</strong>
            </div>
            <div className="torneo-ia-stat-cell">
              <span>PF</span>
              <strong>{stats.PF}</strong>
            </div>
            <div className="torneo-ia-stat-cell">
              <span>PC</span>
              <strong>{stats.PC}</strong>
            </div>
            <div className="torneo-ia-stat-cell">
              <span>DIF</span>
              <strong>{stats.DIF >= 0 ? `+${stats.DIF}` : stats.DIF}</strong>
            </div>
          </div>

          <h4 style={{ margin: '0 0 8px', fontSize: 13, color: '#9fb4be' }}>HISTORIAL DE PARTIDOS</h4>
          {historial.length === 0 ? (
            <p className="torneo-ia-hint">Aún no hay partidos programados para este equipo.</p>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {historial.map((item) => (
                <div key={item.partido.matchId} className="torneo-ia-match-row">
                  <div className="torneo-ia-match-top">
                    <span>
                      {item.phaseName} · {item.groupName} ·{' '}
                      {item.partido.isTiebreak
                        ? item.partido.tiebreakLabel || 'Desempate'
                        : `Ronda ${item.partido.round}`}
                    </span>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      {item.partido.botLevel && (
                        <span className="torneo-ia-status-pill info">{item.partido.botLevel}</span>
                      )}
                      <span
                        className={`torneo-ia-status-pill ${
                          item.partido.status === 'FINALIZADO' ? (item.gano ? 'ok' : 'warn') : ''
                        }`}
                      >
                        {item.partido.status === 'FINALIZADO'
                          ? item.gano
                            ? 'VICTORIA'
                            : 'DERROTA'
                          : item.partido.status}
                      </span>
                    </div>
                  </div>
                  <div className="torneo-ia-match-vs">
                    <span>
                      vs. {item.rival ? `${item.rival.flag} ${item.rival.country}` : 'Rival'}
                    </span>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <span className="torneo-ia-match-score">
                        {item.partido.status === 'FINALIZADO' ? `${item.pf} - ${item.pc}` : 'Pendiente'}
                      </span>
                      {item.hasReplay && onAbrirReplay && (
                        <button
                          type="button"
                          className="torneo-ia-btn outline mini"
                          onClick={() => onAbrirReplay(item.partido)}
                        >
                          <Film size={13} /> Replay
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
        <ResizeHandles8 onStartResize={iniciarRedimension} />
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(contenido, document.body) : contenido;
};

export default EquipoIAModal;
