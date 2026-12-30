import React, { useEffect, useState } from 'react';
import { useRed } from '../../context/NetworkContext';
import { HeaderBanner } from './MenuAcceso';
import { obtenerMetaNivelBot } from '../../utils/catalogoNivelesBot';

const TAB_EN_ESPERA = 'en_espera';
const TAB_INICIADAS = 'iniciadas';
const TAB_TERMINADAS = 'terminadas';

const ETIQUETAS = [
  { id: TAB_EN_ESPERA, texto: '🟢 En Espera' },
  { id: TAB_INICIADAS, texto: '🟡 Iniciadas' },
  { id: TAB_TERMINADAS, texto: '🔴 Terminadas' },
];

const PanelPartidas = ({ onVolver }) => {
  const { partidas, listarPartidas, irAlMapa, continuarPartida, miSesion, notificar } = useRed();
  const [tab, setTab] = useState(TAB_EN_ESPERA);
  const [cargando, setCargando] = useState(false);

  useEffect(() => {
    const cargar = async () => {
      setCargando(true);
      try { await listarPartidas(); } catch (e) { notificar(e.message); }
      setCargando(false);
    };
    cargar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleContinuar = async (s) => {
    try {
      await continuarPartida(s.id_sala);
      notificar('Torneo reabierto. Inícialo de nuevo desde la mesa.');
    } catch (e) {
      notificar(e.message);
    }
  };

  const lista = partidas[tab] || [];

  return (
    <div className="red-view">
      <HeaderBanner nombre={miSesion && miSesion.nombre} onVolver={onVolver} />
      <div className="lobby-screen-layout">
        <div className="green-game-mat panel-mat">
          <div className="central-mesh-badge">
            <h3>Partidas Suspendidas</h3>
            <p>Espere una nueva invitación.</p>
          </div>
        </div>
        <div className="right-actions-panel panel-acciones">
          <div className="segment-tabs">
            {ETIQUETAS.map(({ id, texto }) => (
              <button
                key={id}
                className={`segment-tab ${tab === id ? 'active' : ''}`}
                onClick={() => setTab(id)}
              >
                {texto} <span className="red-tab-count">{(partidas[id] || []).length}</span>
              </button>
            ))}
          </div>
          <div className="partida-list">
            {lista.length === 0 ? (
              <p className="panel-hint">No hay partidas en esta sección.</p>
            ) : (
              lista.map((s) => (
                <PartidaCard key={s.id_sala} sala={s} tab={tab} onEntrar={() => irAlMapa(s)} onContinuar={() => handleContinuar(s)} miId={miSesion && miSesion.id} />
              ))
            )}
          </div>
          <button className="btn-secondary-action" disabled={cargando} onClick={() => listarPartidas()}>
            {cargando ? 'Refrescando...' : 'Actualizar lista'}
          </button>
        </div>
      </div>
    </div>
  );
};

const PartidaCard = ({ sala, tab, onEntrar, onContinuar, miId }) => {
  const esCreador = sala.creador_id === miId;
  const humanos = (sala.jugadores || []).filter((j) => j.tipo === 'HUMANO').length;
  const total = (sala.jugadores || []).length;
  const esEspera = tab === TAB_EN_ESPERA;

  // Marco de cada equipo reconstruido desde las sillas (team1 = sillas 0,2; team2 = 1,3).
  const eq = (a, b) => {
    const n = (silla) => {
      const j = (sala.jugadores || []).find((x) => x.silla === silla);
      return j ? j.nombre : '???';
    };
    return { team1: `${n(a)}-${n(b)}`, team2: `${n(1)}-${n(3)}` };
  };
  const teams = esEspera ? null : eq(0, 2);
  const marcador = sala.marcadorGlobal || { team1: 0, team2: 0 };
  const esIniciada = tab === TAB_INICIADAS;
  const esTerminada = tab === TAB_TERMINADAS;
  const metaNivelBots = obtenerMetaNivelBot(sala.nivelBots ?? sala.botLevel, 5);
  const esSalaRayosX = Boolean(sala.requiereAvisoRayosX || metaNivelBots.esRayosX);

  return (
    <div className="partida-card">
      <div>
        <div className="partida-nombre">{sala.nombre_sala}</div>
        <div className="partida-meta">
          Creador: {sala.creador_nombre} · {humanos} humano{humanos !== 1 ? 's' : ''} / {total} silla{total !== 1 ? 's' : ''} · {metaNivelBots.etiqueta}
          {esSalaRayosX && <span className="red-partida-rayos-x-tag">⚠️ Rayos X</span>}
          {esCreador && ' · (soy el creador)'}
        </div>
      </div>
      {!esEspera && teams && (
        <div className={`partida-marcador ${esIniciada ? 'en-curso' : ''}`}>
          <span className="partida-team t1">{teams.team1}: <b>{marcador.team1 ?? 0}</b></span>
          <span className="partida-vs">VS</span>
          <span className="partida-team t2">{teams.team2}: <b>{marcador.team2 ?? 0}</b></span>
        </div>
      )}
      {esEspera && (
        <button className="partida-unirse" onClick={onEntrar}>Unirse y Elegir Silla</button>
      )}
      {esTerminada && esCreador && (
        <button className="partida-unirse partida-continuar" onClick={onContinuar} title="Reabre la partida conservando el marcador del torneo para jugar la siguiente ronda.">
          ▶ Continuar torneo
        </button>
      )}
    </div>
  );
};

export default PanelPartidas;