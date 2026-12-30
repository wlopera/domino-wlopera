import React, { useState, useEffect } from 'react';
import { ArrowLeft, Brain, Play, Cpu, Sparkles, Shield, AlertTriangle, GraduationCap, History, Film } from 'lucide-react';
import { useBotsAvanzados } from '../../context/BotsAvanzadosContext';
import TutorPartidaModal from './TutorPartidaModal';
import {
  CANALES_BOTS,
  CATALOGO_VELOCIDADES_BOT,
  VELOCIDAD_BOTS_DEFECTO,
  USAR_SENAL_RAPIDA_DEFECTO,
  esNivelElegibleSenalRapida,
  obtenerCatalogoParaCanal,
  obtenerMetaNivelBot,
  normalizarNivelUniforme,
  AVISO_RAYOS_X_N7
} from '../../utils/catalogoNivelesBot';

const DESCRIPCION_NIVELES = [
  {
    nivel: 1,
    titulo: 'N1: Básico',
    detalle: 'Doctrina de salida mejorada + reglas tácticas rápidas en backend. Sin Monte Carlo ni Gemini.'
  },
  {
    nivel: 2,
    titulo: 'N2: Táctico',
    detalle: 'Simulación Monte Carlo en backend (40 playouts) + Solver Exacto α-β (<= 7 ocultas) y veto de tranca.'
  },
  {
    nivel: 3,
    titulo: 'N3: Estratega',
    detalle: 'Monte Carlo profundo (80 playouts) + Solver Exacto + Gemini API solo en empates técnicos (< 8%).'
  },
  {
    nivel: 4,
    titulo: 'N4: Experto',
    detalle: 'Orquestador de 4 pasos (Estadística, MC 150 / Solver, Gemini selectivo y Heurística Cooperativa).'
  },
  {
    nivel: 5,
    titulo: 'N5: Gran Maestro',
    detalle: 'Herencia acumulativa N1–N4 + señal pública rápida (+), evaluación 2-ply y planificación de tranca.'
  },
  {
    nivel: 6,
    titulo: 'N6: Leyenda',
    detalle: '100% limpio: Sudoku Capa A, libro de aperturas Capa B, horizonte 4-ply, MC filtrado / PIMC-Solver (<= 14 ocultas), presión 168 pips y señal (+).'
  },
  {
    nivel: 7,
    titulo: 'N7: Dios (Rayos X)',
    detalle: 'Información perfecta solo en servidor. Solver Alpha-Beta cooperativo (<= 700 ms), 0 MC, 0 Gemini y señal rápida (+) activa para lectura del humano.'
  }
];

const BotsAvanzadosConfigModal = ({ onVolverInicio }) => {
  const {
    conectado,
    configDefaults,
    geminiDisponible,
    iniciarPartida,
    listarPartidasGuardadas,
    abrirReplay
  } = useBotsAvanzados();

  const [seleccionManual, setSeleccionManual] = useState(null);
  const [velocidadBots, setVelocidadBots] = useState(VELOCIDAD_BOTS_DEFECTO);
  const [usarSenalRapida, setUsarSenalRapida] = useState(USAR_SENAL_RAPIDA_DEFECTO);
  const [partidasGuardadas, setPartidasGuardadas] = useState([]);
  const [mostrarHistorial, setMostrarHistorial] = useState(false);
  const [tutorPartidaId, setTutorPartidaId] = useState(null);

  useEffect(() => {
    let cancelado = false;
    async function cargarHistorial() {
      try {
        const res = await listarPartidasGuardadas();
        if (!cancelado && res && res.ok && Array.isArray(res.partidas)) {
          setPartidasGuardadas(res.partidas);
        }
      } catch {
        // Silencioso si aún no hay historial
      }
    }
    cargarHistorial();
    return () => {
      cancelado = true;
    };
  }, [listarPartidasGuardadas]);

  const catalogo = obtenerCatalogoParaCanal(CANALES_BOTS.BOTS_IA);

  const cfgN4 = (configDefaults && configDefaults.nivel4) || {
    playouts: 150,
    timeoutMcMs: 1500,
    umbralAmbiguedadMcPct: 10,
    maxLlamadasGeminiMano: 21,
    bonoBloqueoMax: 15
  };
  const cfgN5 = (configDefaults && configDefaults.nivel5) || {
    playouts: 150,
    umbralAmbiguedadMcPct: 10,
    maxLlamadasGeminiMano: 21,
    ritmoRapidoMs: { min: 2000, max: 4000 },
    ritmoNormalMs: { min: 5000, max: 7000 }
  };
  const cfgN6 = (configDefaults && configDefaults.nivel6) || {
    timeoutTotalMs: 1500,
    umbralOcultasPimcSolver: 14,
    maxLlamadasGeminiMano: 21
  };
  const cfgN7 = (configDefaults && configDefaults.nivel7) || {
    timeoutTotalMs: 700,
    ritmoConstanteMs: { min: 2500, max: 3500 }
  };
  const ritmoTurno = (configDefaults && configDefaults.ritmoTurnoMs) || { min: 4000, max: 5000 };
  const ritmoRapidoN5 = cfgN5.ritmoRapidoMs || { min: 2000, max: 4000 };
  const ritmoNormalN5 = cfgN5.ritmoNormalMs || { min: 5000, max: 7000 };
  const ritmoN7 = cfgN7.ritmoConstanteMs || { min: 2500, max: 3500 };

  const defUniforme =
    (configDefaults && configDefaults.nivelUniformePorDefecto) ??
    (configDefaults && configDefaults.nivelesPorDefecto && configDefaults.nivelesPorDefecto.asiento1) ??
    5;
  const nivelDefecto = normalizarNivelUniforme(defUniforme, 5, { canal: CANALES_BOTS.BOTS_IA });
  const nivelSeleccionado =
    seleccionManual !== null
      ? normalizarNivelUniforme(seleccionManual, nivelDefecto, { canal: CANALES_BOTS.BOTS_IA })
      : nivelDefecto;
  const metaSeleccionado = obtenerMetaNivelBot(nivelSeleccionado, 5);
  const admiteSenalRapida = esNivelElegibleSenalRapida(nivelSeleccionado);
  const usarSenalRapidaEfectivo = admiteSenalRapida && usarSenalRapida;

  const handleComenzar = (e) => {
    e.preventDefault();
    iniciarPartida({
      nivelBots: nivelSeleccionado,
      velocidadBots,
      usarSenalRapida: usarSenalRapidaEfectivo
    });
  };

  const perfilVelocidad =
    CATALOGO_VELOCIDADES_BOT.find((v) => v.id === velocidadBots) || CATALOGO_VELOCIDADES_BOT[1];
  const textoRitmo = `Velocidad ${perfilVelocidad.etiqueta}: ${perfilVelocidad.descripcion}`;

  return (
    <div className="bots-ia-config-screen">
      <div className="bots-ia-config-card">
        <div className="bots-ia-config-header">
          <div>
            <h2 className="bots-ia-title">
              <Brain size={24} />
              <span>Bots Avanzados IA</span>
            </h2>
            <p className="bots-ia-subtitle">
              Motor independiente con deducción en dos capas, PIMC-Solver, Gemini selectivo y Modal Analizador / Coach con pausa automática.
            </p>
          </div>
          <div className="bots-ia-config-header-actions">
            {partidasGuardadas.length > 0 && (
              <button
                type="button"
                className="bots-ia-btn secondary small"
                onClick={() => setMostrarHistorial((prev) => !prev)}
                title="Abrir historial de partidas guardadas para analizarlas con el Tutor IA"
              >
                <History size={15} />
                <span>Historial ({partidasGuardadas.length})</span>
              </button>
            )}
            <button type="button" className="bots-ia-btn outline" onClick={onVolverInicio}>
              <ArrowLeft size={16} />
              <span>Inicio</span>
            </button>
          </div>
        </div>

        <div className="bots-ia-status-bar">
          <span className={`bots-ia-pill ${conectado ? 'ok' : 'warn'}`}>
            {conectado ? '● Servidor conectado' : '○ Conectando...'}
          </span>
          <span className={`bots-ia-pill ${nivelSeleccionado === 7 ? 'neutral' : (geminiDisponible ? 'ok' : 'neutral')}`}>
            <Sparkles size={13} />
            {nivelSeleccionado === 7
              ? 'N7 usa 0 cuota Gemini (cálculo exacto en servidor)'
              : geminiDisponible
                ? 'Gemini API activa'
                : 'Gemini sin API key (N3–N6 degradan limpio a cálculo local)'}
          </span>
          <span className="bots-ia-pill neutral">
            {textoRitmo}
          </span>
        </div>

        <form onSubmit={handleComenzar} className="bots-ia-form">
          <div className="bots-ia-uniform-box">
            <div className="bots-ia-uniform-head">
              <strong>Nivel uniforme de la mesa (sin mesas mixtas)</strong>
              <span className={`bots-ia-uniform-current ${nivelSeleccionado === 6 ? 'n6' : ''} ${nivelSeleccionado === 7 ? 'n7' : ''}`}>
                Todos en {metaSeleccionado.etiqueta}
              </span>
            </div>
            <div className="bots-ia-level-selector">
              {catalogo.map((item) => (
                <button
                  key={item.nivel}
                  type="button"
                  className={`bots-ia-lvl-btn ${item.nivel === 4 ? 'n4' : ''} ${item.nivel === 5 ? 'n5' : ''} ${item.nivel === 6 ? 'n6' : ''} ${item.nivel === 7 ? 'n7' : ''} ${nivelSeleccionado === item.nivel ? 'active' : ''}`}
                  onClick={() => setSeleccionManual(item.nivel)}
                  title={item.tooltip || item.etiqueta}
                >
                  {item.etiqueta}
                </button>
              ))}
            </div>
            <div className="bots-ia-uniform-head" style={{ marginTop: 12 }}>
              <strong>Velocidad de respuesta de los bots</strong>
              <span className="bots-ia-uniform-current">{perfilVelocidad.etiqueta}</span>
            </div>
            <div className="bots-ia-level-selector">
              {CATALOGO_VELOCIDADES_BOT.map((vel) => (
                <button
                  key={vel.id}
                  type="button"
                  className={`bots-ia-lvl-btn ${velocidadBots === vel.id ? 'active' : ''}`}
                  onClick={() => setVelocidadBots(vel.id)}
                  title={vel.descripcion}
                >
                  {vel.etiqueta}
                </button>
              ))}
            </div>
            <div className="bots-ia-uniform-head" style={{ marginTop: 12 }}>
              <label
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 8,
                  cursor: admiteSenalRapida ? 'pointer' : 'not-allowed',
                  opacity: admiteSenalRapida ? 1 : 0.55
                }}
              >
                <input
                  type="checkbox"
                  checked={usarSenalRapidaEfectivo}
                  disabled={!admiteSenalRapida}
                  onChange={(e) => setUsarSenalRapida(e.target.checked)}
                />
                <strong>Pensada rápida (+) y destello violeta</strong>
              </label>
              <span className="bots-ia-uniform-current">
                {!admiteSenalRapida
                  ? 'Solo N4–N7'
                  : usarSenalRapidaEfectivo
                    ? 'Activada'
                    : 'Desactivada'}
              </span>
            </div>
            <p className="bots-ia-subtitle" style={{ marginTop: 4, marginBottom: 0, fontSize: '0.82rem' }}>
              {!admiteSenalRapida
                ? 'Disponible únicamente al seleccionar niveles N4, N5, N6 o N7.'
                : usarSenalRapidaEfectivo
                  ? 'Los jugadores emiten señal pública (+) y destello violeta de 3 s en jugadas rápidas.'
                  : 'Apagada por defecto: ritmo uniforme sin señal (+) ni destello violeta.'}
            </p>
            {nivelSeleccionado === 7 && (
              <div className="bots-ia-n7-notice" role="alert">
                <AlertTriangle size={16} />
                <div>
                  <strong>{AVISO_RAYOS_X_N7.titulo}</strong>
                  <p>
                    Los 3 bots de la mesa (incluido tu compañero Tigre de Carayaca) conocen el reparto real únicamente en el servidor. El Analizador IA y la visualización de manos permanecen en Juego Limpio hasta terminar la ronda.
                  </p>
                </div>
              </div>
            )}
            <div className="bots-ia-uniform-seats-summary">
              <div className="bots-ia-seat-box partner">
                <div className="bots-ia-seat-head">
                  <Shield size={15} />
                  <span>Tigre de Carayaca (Compañero — Arriba)</span>
                </div>
                <span className="bots-ia-seat-level-tag">{metaSeleccionado.etiqueta}</span>
              </div>
              <div className="bots-ia-seat-box rival">
                <div className="bots-ia-seat-head">
                  <Cpu size={15} />
                  <span>Huracán del Caribe (Rival — Este)</span>
                </div>
                <span className="bots-ia-seat-level-tag">{metaSeleccionado.etiqueta}</span>
              </div>
              <div className="bots-ia-seat-box rival">
                <div className="bots-ia-seat-head">
                  <Cpu size={15} />
                  <span>Halcón Milenario (Rival — Oeste)</span>
                </div>
                <span className="bots-ia-seat-level-tag">{metaSeleccionado.etiqueta}</span>
              </div>
            </div>
          </div>

          <div className="bots-ia-actions">
            <button type="submit" className="bots-ia-btn primary" disabled={!conectado}>
              <Play size={18} />
              <span>Iniciar Partida a 100 pts</span>
            </button>
          </div>
        </form>

        {mostrarHistorial && partidasGuardadas.length > 0 && (
          <div className="bots-ia-tutor-history-box">
            <div className="bots-ia-tutor-history-head">
              <strong>
                <GraduationCap size={16} /> Historial de partidas guardadas — Tutor IA
              </strong>
              <span className="bots-ia-mini-hint">Selecciona una partida para analizar precisión y momentos clave</span>
            </div>
            <div className="bots-ia-tutor-history-list">
              {partidasGuardadas.slice(0, 8).map((p) => {
                const nivelP = typeof p.nivelBots === 'number' ? `N${p.nivelBots}` : 'Bots';
                const marcadorP = p.marcador ? `${p.marcador.team1 ?? 0}–${p.marcador.team2 ?? 0}` : '0–0';
                return (
                  <div key={p.partidaId} className="bots-ia-tutor-history-row">
                    <div className="bots-ia-tutor-history-meta">
                      <strong>{p.nombreHumano || 'Jugador'} · {nivelP}</strong>
                      <span>
                        Marcador {marcadorP} · {p.totalRondas || 0} mano(s) · {p.usarSenalRapida ? 'Pensada (+) ON' : 'Pensada OFF'}
                        {p.finalizada ? ' · Finalizada' : ''}
                      </span>
                    </div>
                    <div className="bots-ia-tutor-history-actions">
                      <button
                        type="button"
                        className="bots-ia-btn primary small"
                        onClick={() => abrirReplay(p.partidaId, { abrirTutor: true, vistaAnterior: 'config' })}
                        title="Repetir partida paso a paso en la mesa (Adelante / Atrás) con colores y Tutor IA sincronizado"
                      >
                        <Film size={14} />
                        <span>Repetir + Tutor</span>
                      </button>
                      <button
                        type="button"
                        className="bots-ia-btn secondary small"
                        onClick={() => setTutorPartidaId(p.partidaId)}
                        title="Abrir solo la modal de análisis Tutor IA"
                      >
                        <GraduationCap size={14} />
                        <span>Solo Tutor</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        <div className="bots-ia-levels-guide">
          {DESCRIPCION_NIVELES.map((item) => (
            <div
              key={item.nivel}
              className={`bots-ia-level-info ${item.nivel === 4 ? 'n4-highlight' : ''} ${item.nivel === 5 ? 'n5-highlight' : ''} ${item.nivel === 6 ? 'n6-highlight' : ''} ${item.nivel === 7 ? 'n7-highlight' : ''}`}
            >
              <strong>{item.titulo}</strong>
              <p>{item.detalle}</p>
              {item.nivel === 4 && (
                <div className="bots-ia-n4-params-line">
                  MC {cfgN4.playouts} sims · Umbral {cfgN4.umbralAmbiguedadMcPct}% · Cupo Gemini {cfgN4.maxLlamadasGeminiMano}/mano · Bono bloqueo +{cfgN4.bonoBloqueoMax}
                </div>
              )}
              {item.nivel === 5 && (
                <div className="bots-ia-n4-params-line bots-ia-n5-params-line">
                  MC {cfgN5.playouts} sims · 2-ply · Señal (+) bots y humano (N5–N7) · Cupo Gemini {cfgN5.maxLlamadasGeminiMano}/mano
                </div>
              )}
              {item.nivel === 6 && (
                <div className="bots-ia-n4-params-line bots-ia-n6-params-line">
                  Sudoku Capa A · 4-ply · PIMC-Solver &le; {cfgN6.umbralOcultasPimcSolver} ocultas · Presupuesto &le; {cfgN6.timeoutTotalMs} ms
                </div>
              )}
              {item.nivel === 7 && (
                <div className="bots-ia-n4-params-line bots-ia-n7-params-line">
                  Solo servidor · 0 MC · 0 Gemini · Señal (+) activa · Presupuesto &le; {cfgN7.timeoutTotalMs} ms
                </div>
              )}
            </div>
          ))}
        </div>
      </div>

      {tutorPartidaId && (
        <TutorPartidaModal
          partidaId={tutorPartidaId}
          onAbrirReplay={() => {
            const id = tutorPartidaId;
            setTutorPartidaId(null);
            abrirReplay(id, { abrirTutor: true, vistaAnterior: 'config' });
          }}
          onClose={() => setTutorPartidaId(null)}
        />
      )}
    </div>
  );
};

export default BotsAvanzadosConfigModal;
