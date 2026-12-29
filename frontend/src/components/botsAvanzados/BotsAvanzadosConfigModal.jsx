import React, { useState } from 'react';
import { ArrowLeft, Brain, Play, Cpu, Sparkles, Shield } from 'lucide-react';
import { useBotsAvanzados } from '../../context/BotsAvanzadosContext';

const DESCRIPCION_NIVELES = [
  {
    nivel: 1,
    titulo: 'Nivel 1 — Heurístico',
    detalle: 'Doctrina de salida mejorada + reglas tácticas rápidas en backend. Sin Monte Carlo ni Gemini.'
  },
  {
    nivel: 2,
    titulo: 'Nivel 2 — Monte Carlo',
    detalle: 'Simulación Monte Carlo en backend (40 playouts) con fallas 100% confirmadas y veto de tranca.'
  },
  {
    nivel: 3,
    titulo: 'Nivel 3 — MC + Gemini',
    detalle: 'Monte Carlo profundo (80 playouts) + Gemini API solo en empates técnicos (< 8%) con tope por mano.'
  },
  {
    nivel: 4,
    titulo: 'Nivel 4 — Orquestador Multi-Estrategia',
    detalle: 'Combina 4 pasos (Estadística, MC 150 playouts, Gemini solo en ambigüedad y Heurística Cooperativa). Decide por consenso >= 3 votos o desempate MC% + Bloqueo.'
  }
];

const NIVELES_DISPONIBLES = [1, 2, 3, 4];

const BotsAvanzadosConfigModal = ({ onVolverInicio }) => {
  const {
    conectado,
    configDefaults,
    geminiDisponible,
    iniciarPartida
  } = useBotsAvanzados();

  const [seleccionManual, setSeleccionManual] = useState(null);

  const cfgN4 = (configDefaults && configDefaults.nivel4) || {
    playouts: 150,
    timeoutMcMs: 1500,
    umbralAmbiguedadMcPct: 10,
    maxLlamadasGeminiMano: 21,
    bonoBloqueoMax: 15
  };
  const ritmoTurno = (configDefaults && configDefaults.ritmoTurnoMs) || { min: 4000, max: 5000 };

  const def = (configDefaults && configDefaults.nivelesPorDefecto) || {
    asiento1: 2,
    asiento2: 2,
    asiento3: 3
  };
  const asiento1 = (seleccionManual && seleccionManual.asiento1) || def.asiento1 || 2;
  const asiento2 = (seleccionManual && seleccionManual.asiento2) || def.asiento2 || 2;
  const asiento3 = (seleccionManual && seleccionManual.asiento3) || def.asiento3 || 3;

  const setAsiento1 = (n) => setSeleccionManual({ asiento1: n, asiento2, asiento3 });
  const setAsiento2 = (n) => setSeleccionManual({ asiento1, asiento2: n, asiento3 });
  const setAsiento3 = (n) => setSeleccionManual({ asiento1, asiento2, asiento3: n });

  const aplicarPreset = (n1, n2, n3) => {
    setSeleccionManual({ asiento1: n1, asiento2: n2, asiento3: n3 });
  };

  const handleComenzar = (e) => {
    e.preventDefault();
    iniciarPartida({ asiento1, asiento2, asiento3 });
  };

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
              Motor independiente con Monte Carlo, Gemini selectivo y Modal Analizador / Coach con pausa automática.
            </p>
          </div>
          <div className="bots-ia-config-header-actions">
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
          <span className={`bots-ia-pill ${geminiDisponible ? 'ok' : 'neutral'}`}>
            <Sparkles size={13} />
            {geminiDisponible
              ? 'Gemini API activa'
              : 'Gemini sin API key (N3/N4 degradan limpio a cálculo local)'}
          </span>
          <span className="bots-ia-pill neutral">
            Ritmo visual: {Math.round(ritmoTurno.min / 1000)}–{Math.round(ritmoTurno.max / 1000)} s/jugada
          </span>
        </div>

        <div className="bots-ia-levels-guide">
          {DESCRIPCION_NIVELES.map((item) => (
            <div key={item.nivel} className={`bots-ia-level-info ${item.nivel === 4 ? 'n4-highlight' : ''}`}>
              <strong>{item.titulo}</strong>
              <p>{item.detalle}</p>
              {item.nivel === 4 && (
                <div className="bots-ia-n4-params-line">
                  MC {cfgN4.playouts} sims · Umbral {cfgN4.umbralAmbiguedadMcPct}% · Cupo Gemini {cfgN4.maxLlamadasGeminiMano}/mano · Bono bloqueo +{cfgN4.bonoBloqueoMax}
                </div>
              )}
            </div>
          ))}
        </div>

        <form onSubmit={handleComenzar} className="bots-ia-form">
          <div className="bots-ia-presets">
            <span className="bots-ia-presets-label">Ajuste rápido:</span>
            <button type="button" className="bots-ia-chip" onClick={() => aplicarPreset(1, 1, 1)}>Todos N1</button>
            <button type="button" className="bots-ia-chip" onClick={() => aplicarPreset(2, 2, 2)}>Todos N2</button>
            <button type="button" className="bots-ia-chip" onClick={() => aplicarPreset(3, 3, 3)}>Todos N3</button>
            <button type="button" className="bots-ia-chip n4-chip" onClick={() => aplicarPreset(4, 4, 4)}>Todos N4</button>
            <button type="button" className="bots-ia-chip" onClick={() => aplicarPreset(2, 2, 3)}>Por defecto (2-2-3)</button>
          </div>

          <div className="bots-ia-seats-grid">
            <div className="bots-ia-seat-box partner">
              <div className="bots-ia-seat-head">
                <Shield size={16} />
                <span>Tigre de Carayaca (Tu Compañero — Arriba)</span>
              </div>
              <div className="bots-ia-level-selector">
                {NIVELES_DISPONIBLES.map((n) => (
                  <button
                    key={n}
                    type="button"
                    className={`bots-ia-lvl-btn ${n === 4 ? 'n4' : ''} ${asiento2 === n ? 'active' : ''}`}
                    onClick={() => setAsiento2(n)}
                  >
                    N{n}
                  </button>
                ))}
              </div>
            </div>

            <div className="bots-ia-seat-box rival">
              <div className="bots-ia-seat-head">
                <Cpu size={16} />
                <span>Huracán del Caribe (Rival Derecho — Este)</span>
              </div>
              <div className="bots-ia-level-selector">
                {NIVELES_DISPONIBLES.map((n) => (
                  <button
                    key={n}
                    type="button"
                    className={`bots-ia-lvl-btn ${n === 4 ? 'n4' : ''} ${asiento1 === n ? 'active' : ''}`}
                    onClick={() => setAsiento1(n)}
                  >
                    N{n}
                  </button>
                ))}
              </div>
            </div>

            <div className="bots-ia-seat-box rival">
              <div className="bots-ia-seat-head">
                <Cpu size={16} />
                <span>Halcón Milenario (Rival Izquierdo — Oeste)</span>
              </div>
              <div className="bots-ia-level-selector">
                {NIVELES_DISPONIBLES.map((n) => (
                  <button
                    key={n}
                    type="button"
                    className={`bots-ia-lvl-btn ${n === 4 ? 'n4' : ''} ${asiento3 === n ? 'active' : ''}`}
                    onClick={() => setAsiento3(n)}
                  >
                    N{n}
                  </button>
                ))}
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
      </div>
    </div>
  );
};

export default BotsAvanzadosConfigModal;
