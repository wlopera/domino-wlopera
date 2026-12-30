import React, { useEffect, useRef, useState } from 'react';
import { Check, Send } from 'lucide-react';
import { useRed } from '../../context/NetworkContext';
import { HeaderBanner } from './MenuAcceso';
import { normalizarNombre, MAX_NOMBRE } from '../../utils/nombre';
import { obtenerMetaNivelBot, AVISO_RAYOS_X_N7 } from '../../utils/catalogoNivelesBot';

// El asiento del humano se dibuja abajo: 0 -> ABAJO (silla-pos-0), antihorario 0..3.
const POS = ['silla-pos-0', 'silla-pos-1', 'silla-pos-2', 'silla-pos-3'];
const posDe = (silla, sillaHumano) => POS[((silla - sillaHumano) % 4 + 4) % 4];

const MesaEspera = ({ onVolver }) => {
  const {
    sala,
    miSesion,
    iniciarJuego,
    abandonarPartida,
    notificar,
    solicitarTicketInvitacion,
    desalojarYOcupar,
  } = useRed();

  const [cargando, setCargando] = useState(false);
  const [ocupandoSilla, setOcupandoSilla] = useState(null);
  const [generandoTicket, setGenerandoTicket] = useState(false);
  const [modalSilla, setModalSilla] = useState(null);
  const [nombreInput, setNombreInput] = useState('');
  // Confirmación EN EL PROPIO BOTÓN tras copiar el enlace: el toast se va a los
  // 4s y puede perderse si el creador cambia de vista, así que el botón
  // también confirma el estado "¡Enlace copiado!" durante 2.5s.
  const [copiado, setCopiado] = useState(false);
  const timerCopiado = useRef(null);

  useEffect(() => () => clearTimeout(timerCopiado.current), []);

  if (!sala) {
    return (
      <div className="red-view">
        <HeaderBanner nombre={miSesion && miSesion.nombre} onVolver={onVolver} />
        <div className="red-body"><p className="red-hint">Cargando sala...</p></div>
      </div>
    );
  }

  const jugadores = sala.jugadores || [];
  const miId = miSesion && miSesion.id;
  const miSilla = jugadores.find((j) => j.id === miId && j.tipo === 'HUMANO');
  const sillaHumano = (miSilla && miSilla.silla) ?? 0;
  const esCreador = sala.creador_id === miId;
  const humanos = jugadores.filter((j) => j.tipo === 'HUMANO').length;
  const bots = Math.max(0, 4 - humanos);
  const hayPuestosLibres = humanos < 4;
  const metaNivelBots = obtenerMetaNivelBot(sala.nivelBots ?? sala.botLevel, 5);
  const esSalaRayosX = Boolean(sala.requiereAvisoRayosX || metaNivelBots.esRayosX);

  const alIniciar = async () => {
    if (!esCreador) return;
    setCargando(true);
    try {
      await iniciarJuego();
    } catch (e) {
      notificar(e.message);
    }
    setCargando(false);
  };

  const alGenerarInvitacion = async () => {
    if (!esCreador || !sala) return;
    if (!hayPuestosLibres) {
      notificar('La mesa ya está completa con 4 jugadores humanos.');
      return;
    }
    setGenerandoTicket(true);
    try {
      const res = await solicitarTicketInvitacion(sala.id_sala);
      if (res && res.ok && res.ticket) {
        const url = `${window.location.origin}${window.location.pathname}?salaId=${sala.id_sala}&ticket=${res.ticket}`;
        try {
          await navigator.clipboard.writeText(url);
        } catch (err) {
          const textArea = document.createElement('textarea');
          textArea.value = url;
          document.body.appendChild(textArea);
          textArea.select();
          document.execCommand('copy');
          document.body.removeChild(textArea);
        }
        notificar(
          esSalaRayosX
            ? '📋 ¡Enlace copiado! Incluye aviso obligatorio de N7: Dios (Rayos X).'
            : '📋 ¡Enlace copiado al portapapeles! Compártelo con tu invitado.'
        );
        setCopiado(true);
        clearTimeout(timerCopiado.current);
        timerCopiado.current = setTimeout(() => setCopiado(false), 2500);
      } else {
        notificar((res && res.error) || 'No se pudo generar el enlace de invitación');
      }
    } catch (e) {
      notificar(e.message);
    }
    setGenerandoTicket(false);
  };

  const alClickSilla = (sillaNum) => {
    if (sillaNum === 0) {
      if (!esCreador) notificar('La Silla 0 está reservada para el anfitrión.');
      return;
    }
    const ocupante = jugadores.find((j) => j.silla === sillaNum);
    if (ocupante && ocupante.tipo === 'HUMANO') {
      if (ocupante.id === miId) {
        notificar(`Ya estás sentado en la Silla ${sillaNum}.`);
      } else {
        notificar(`La Silla ${sillaNum} ya está ocupada por ${ocupante.nombre}.`);
      }
      return;
    }
    setModalSilla(sillaNum);
    setNombreInput(normalizarNombre((miSesion && miSesion.nombre) || ''));
  };

  const confirmarSilla = async () => {
    if (modalSilla === null) return;
    // Se normaliza OTRA VEZ aquí, y no solo en el input: el nombre también
    // puede venir precargado de la sesión (línea anterior) y el `trim()` por sí
    // solo no aplica el Camel Case.
    const nom = normalizarNombre(nombreInput);
    if (!nom) {
      notificar('Escribe tu nombre para sentarte en la silla');
      return;
    }
    const targetSilla = modalSilla;
    setModalSilla(null);
    setOcupandoSilla(targetSilla);
    try {
      await desalojarYOcupar(targetSilla, nom);
      notificar(`✅ Tomaste asiento en la Silla ${targetSilla} como ${nom}`);
    } catch (e) {
      notificar(e.message || 'No se pudo ocupar la silla');
    }
    setOcupandoSilla(null);
  };

  const ocupantes = [0, 1, 2, 3].map((silla) => {
    const jugador = jugadores.find((j) => j.silla === silla);
    const esHumano = jugador && jugador.tipo === 'HUMANO';
    return {
      silla,
      esHumano,
      jugador,
      nombre: esHumano ? jugador.nombre : `(robot ${silla})`,
    };
  });

  return (
    <div className="red-view">
      <HeaderBanner nombre={miSesion && miSesion.nombre} onVolver={onVolver} />
      <div className="lobby-screen-layout">
        <div className="green-game-mat mesa-espera-mat">
          <div className="lobby-core">
            {ocupantes.map(({ silla, esHumano, jugador, nombre }) => {
              const soyYo = esHumano && jugador.id === miId;
              const esHost = silla === 0;
              const teamClass = (silla === 0 || silla === 2) ? 'team-1' : 'team-2';
              const posClass = posDe(silla, sillaHumano);
              const esClickable = !esHumano && silla !== 0;

              return (
                <div
                  key={silla}
                  className={`chair-bubble ${posClass} ${teamClass} ${!esHumano ? 'is-empty' : ''}`}
                  onClick={esClickable ? () => alClickSilla(silla) : undefined}
                  title={
                    esClickable
                      ? `Haz clic para sentarte en la Silla ${silla}`
                      : soyYo
                        ? 'Tu silla actual'
                        : undefined
                  }
                >
                  <div className="chair-avatar">{esHost ? '👑' : (esHumano ? '👤' : '🤖')}</div>
                  <div className="chair-label" title={nombre}>{nombre}</div>
                  <div className="chair-sub">
                    {esHost
                      ? 'Anfitrión'
                      : (soyYo
                          ? 'Tú'
                          : (esHumano
                              ? 'Jugador'
                              : (ocupandoSilla === silla ? '...' : 'Libre')))}
                  </div>
                </div>
              );
            })}
          </div>

          <div className="info-mesa-central central-mesh-badge">
            <h3>🀄 {sala.nombre_sala}</h3>
            <p>
              {humanos} humano{humanos !== 1 ? 's' : ''} · {bots} bot{bots !== 1 ? 's' : ''} ({metaNivelBots.etiqueta})
              {esCreador
                ? ' — esperando que inicies la partida'
                : !miSilla
                  ? ' — haz clic en una silla (🤖) para sentarte'
                  : ' — esperando que el creador inicie'}
            </p>
            {esSalaRayosX && (
              <div className="red-n7-warning-banner compact" role="alert">
                <strong>⚠️ {AVISO_RAYOS_X_N7.titulo}</strong>
                <p>{AVISO_RAYOS_X_N7.textoSala}</p>
              </div>
            )}
          </div>
        </div>

        {modalSilla !== null && (
          <div className="modal-overlay-silla" onClick={() => setModalSilla(null)}>
            <div className="modal-silla-card" onClick={(e) => e.stopPropagation()}>
              <h4>🪑 Ocupar Silla {modalSilla}</h4>
              <p style={{ fontSize: 13, color: '#94a3b8', margin: '0 0 12px' }}>
                Ingresa el nombre con el que deseas jugar en esta partida:
              </p>
              <form onSubmit={(e) => { e.preventDefault(); confirmarSilla(); }}>
                <input
                  autoFocus
                  value={nombreInput}
                  onChange={(e) => setNombreInput(normalizarNombre(e.target.value))}
                  placeholder="Tu nombre de jugador"
                  maxLength={MAX_NOMBRE}
                />
                <div className="modal-silla-actions">
                  <button type="submit" className="red-btn mini">✓ Sentarme</button>
                  <button type="button" className="red-btn mini outline" onClick={() => setModalSilla(null)}>Cancelar</button>
                </div>
              </form>
            </div>
          </div>
        )}

        <div className="right-actions-panel">
          {esSalaRayosX && (
            <div className="red-n7-warning-banner" role="alert">
              <strong>⚠️ {AVISO_RAYOS_X_N7.textoCorto}</strong>
              <p>Todos los jugadores fueron avisados del modo Rayos X en servidor.</p>
            </div>
          )}
          <button
            className="btn-primary-action"
            disabled={!esCreador || cargando}
            onClick={alIniciar}
          >
            {cargando ? 'Iniciando...' : (esCreador ? '▶ Iniciar partida' : 'Solo el creador inicia')}
          </button>

          {esCreador && (
            <button
              className={`btn-invite-action${copiado ? ' copiado' : ''}`}
              disabled={generandoTicket || cargando || !hayPuestosLibres}
              onClick={alGenerarInvitacion}
              title={
                copiado
                  ? 'Enlace copiado al portapapeles'
                  : hayPuestosLibres
                    ? 'Crear invitación y copiar enlace al portapapeles'
                    : 'Mesa completa con 4 jugadores humanos'
              }
            >
              {!hayPuestosLibres
                ? 'Mesa llena (4 humanos)'
                : copiado
                  ? <><Check size={18} /> ¡Enlace copiado!</>
                  : generandoTicket
                    ? 'Generando y copiando...'
                    : <><Send size={18} /> Crear invitación</>}
            </button>
          )}

          <button className="btn-secondary-action" onClick={abandonarPartida}>Abandonar sala</button>
          <p className="panel-hint">
            Hasta 4 humanos por mesa. Las sillas con (robot) se transformarán en bots competidores al iniciar la partida.
          </p>
        </div>
      </div>
    </div>
  );
};

export default MesaEspera;