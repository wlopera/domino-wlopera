import React, { useState } from 'react';
import { useRed } from '../../context/NetworkContext';
import { HeaderBanner } from './MenuAcceso';
import { obtenerMetaNivelBot, AVISO_RAYOS_X_N7 } from '../../utils/catalogoNivelesBot';

// El usuario (creador) se ve SIEMPRE abajo: silla 0 -> ABAJO.
// En sentido antihorario visual: 0 abajo, 1 derecha, 2 arriba, 3 izquierda.
const POSICIONES = [
  { silla: 0, css: 'silla-bottom' },
  { silla: 1, css: 'silla-right' },
  { silla: 2, css: 'silla-top' },
  { silla: 3, css: 'silla-left' },
];

const MapaDesalojo = ({ onVolver, onIrAtras }) => {
  const { mapaSala, miSesion, desalojarYOcupar, sala, notificar } = useRed();
  const [cargandoSilla, setCargandoSilla] = useState(null);

  const salaReal = sala || mapaSala;
  const jugadores = (salaReal && salaReal.jugadores) || [];
  const metaNivelSala = salaReal ? obtenerMetaNivelBot(salaReal.nivelBots ?? salaReal.botLevel, 5) : null;
  const esSalaRayosX = Boolean(salaReal && (salaReal.requiereAvisoRayosX || (metaNivelSala && metaNivelSala.esRayosX)));
  const miId = miSesion && miSesion.id;
  const miJugador = jugadores.find((j) => j.id === miId && j.tipo === 'HUMANO');
  const miSilla = miJugador && miJugador.silla;

  const jugadorEn = (silla) => jugadores.find((j) => j.silla === silla);
  const esHumano = (jug) => jug && jug.tipo === 'HUMANO';

  const alOcupar = async (silla) => {
    if (silla === 0) {
      notificar('La Silla 0 pertenece al anfitrión.');
      return;
    }
    const ocupante = jugadorEn(silla);
    if (ocupante && esHumano(ocupante)) {
      if (ocupante.id === miId) {
        notificar(`Ya estás en la Silla ${silla}.`);
      } else {
        notificar(`La Silla ${silla} la ocupa ${ocupante.nombre}: no se puede desplazar.`);
      }
      return;
    }

    setCargandoSilla(silla);
    try {
      await desalojarYOcupar(silla);
      notificar(`✅ Tomaste asiento en la Silla ${silla}`);
    } catch (e) {
      notificar(e.message || 'No se pudo ocupar la silla');
    }
    setCargandoSilla(null);
  };

  return (
    <div className="red-view">
      <HeaderBanner nombre={miSesion && miSesion.nombre} onVolver={onVolver} />
      <div className="lobby-screen-layout">
        <div className="green-game-mat">
          <div className="central-mesh-badge">
            <h3>🪑 {salaReal ? salaReal.nombre_sala : 'Sala'}</h3>
            <p>
              {metaNivelSala ? `${metaNivelSala.etiqueta} · ` : ''}
              Haz clic sobre una silla disponible 🤖 (robot) para tomar asiento.
            </p>
          </div>
          {salaReal && POSICIONES.map(({ silla, css }) => {
            const jug = jugadorEn(silla);
            const ocupadoHumano = esHumano(jug);
            const soyYo = ocupadoHumano && miSilla === silla;
            const extra = soyYo
              ? 'local-human-host'
              : ocupadoHumano
                ? 'human-guest'
                : 'bot-placeholder';

            const esClickable = !ocupadoHumano && silla !== 0;

            return (
              <div
                key={silla}
                className={`chair-card ${css} ${extra}`}
                onClick={esClickable ? () => alOcupar(silla) : undefined}
                style={{ cursor: esClickable ? 'pointer' : 'default' }}
                title={esClickable ? `Haz clic para tomar la Silla ${silla}` : undefined}
              >
                <div className="chair-silla">
                  Silla {silla}
                  {silla === 0 ? ' · Anfitrión' : ''}
                </div>
                <div className="chair-nombre">
                  {ocupadoHumano ? (
                    <>
                      <span>{silla === 0 ? '👑' : '🟢'} {jug.nombre}</span>
                      {soyYo && ' · TÚ'}
                    </>
                  ) : (
                    <span>🤖 (robot)</span>
                  )}
                </div>
                <div style={{ marginTop: 4, fontSize: 12, color: ocupadoHumano ? '#94a3b8' : '#38bdf8' }}>
                  {ocupadoHumano
                    ? (soyYo ? '🟢 Tú' : '🟢 Jugador')
                    : cargandoSilla === silla
                      ? 'Ocupando...'
                      : 'Libre · Clic para sentarse'}
                </div>
              </div>
            );
          })}
        </div>
        <div className="right-actions-panel">
          {esSalaRayosX && (
            <div className="red-n7-warning-banner" role="alert">
              <strong>⚠️ {AVISO_RAYOS_X_N7.titulo}</strong>
              <p>{AVISO_RAYOS_X_N7.textoSala}</p>
            </div>
          )}
          <p className="panel-hint">
            Haz clic en cualquiera de las sillas libres con (robot) para sentarte.
            Las posiciones vacías se convertirán en bots automáticos al iniciar.
          </p>
          <button className="btn-secondary-action" onClick={onIrAtras}>← Volver al listado</button>
        </div>
      </div>
    </div>
  );
};

export default MapaDesalojo;