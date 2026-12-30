import React, { useState } from 'react';
import { Sparkles, Send, Eye, ShieldAlert, ChevronDown, ChevronUp } from 'lucide-react';

const SUGERENCIAS_DEFECTO = [
  '¿Por qué jugó esta ficha y cuál era la mejor alternativa?',
  '¿Qué señal le dio al compañero con esta jugada?',
  '¿Qué riesgo táctico asumió al dejar esas puntas?'
];

/**
 * ConsultorJugadaGemini — Módulo reutilizable para consultar en caliente a Gemini
 * sobre una jugada específica (tanto en partida en vivo como dentro del replay).
 */
const ConsultorJugadaGemini = ({
  clavePaso,
  etiquetaJugada = '',
  geminiDisponible = false,
  ocultoPorJuegoLimpio = false,
  puedeActivarVerFichas = false,
  onActivarVerFichas = null,
  mensajeJuegoLimpio = '',
  sugerencias = SUGERENCIAS_DEFECTO,
  onConsultar
}) => {
  const [pregunta, setPregunta] = useState('');
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState('');
  const [respuestasPorPaso, setRespuestasPorPaso] = useState({});
  const [minimizadas, setMinimizadas] = useState({});

  const toggleRespuesta = (id) => {
    setMinimizadas((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const historialPaso = respuestasPorPaso[clavePaso] || [];

  const preguntaDefecto = (Array.isArray(sugerencias) && sugerencias[0]) || 'Analiza esta jugada y su mejor alternativa.';

  const enviarPregunta = async (textoDirecto = null) => {
    const crudo = textoDirecto !== null ? textoDirecto : (pregunta.trim() || preguntaDefecto);
    const texto = String(crudo || '').trim();
    if (!texto || cargando || !geminiDisponible || typeof onConsultar !== 'function') return;

    setPregunta(texto);
    setError('');
    setCargando(true);
    try {
      const res = await onConsultar(texto);
      if (!res || !res.ok || !res.respuesta) {
        setError((res && res.error) || 'No se pudo obtener respuesta de Gemini.');
      } else {
        setRespuestasPorPaso((prev) => ({
          ...prev,
          [clavePaso]: [
            {
              id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
              pregunta: texto,
              respuesta: res.respuesta,
              model: res.model || '',
              tiempoMs: res.tiempoMs || 0,
              ocultoPorJuegoLimpio: Boolean(res.ocultoPorJuegoLimpio)
            },
            ...(prev[clavePaso] || [])
          ]
        }));
        setPregunta('');
      }
    } catch (err) {
      setError(err.message || 'Error de conexión consultando a Gemini.');
    } finally {
      setCargando(false);
    }
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    enviarPregunta(null);
  };

  return (
    <div className="bots-ia-qa-panel">
      {etiquetaJugada && (
        <div className="bots-ia-qa-context">
          <strong>Jugada seleccionada:</strong> {etiquetaJugada}
        </div>
      )}

      {ocultoPorJuegoLimpio && (
        <div className="bots-ia-alert warn bots-ia-qa-clean-notice">
          <div className="bots-ia-qa-notice-row">
            <ShieldAlert size={15} />
            <span>
              <strong>Juego Limpio activo:</strong>{' '}
              {mensajeJuegoLimpio || 'Gemini solo verá datos públicos de esa jugada de bot (sin sus demás fichas).'}
            </span>
          </div>
          {puedeActivarVerFichas && typeof onActivarVerFichas === 'function' && (
            <button
              type="button"
              className="bots-ia-btn small outline"
              onClick={onActivarVerFichas}
            >
              <Eye size={13} />
              <span>Activar Ver fichas para análisis completo</span>
            </button>
          )}
        </div>
      )}

      {!geminiDisponible && (
        <div className="bots-ia-alert warn">
          Configura <code>GEMINI_API_KEY</code> en el servidor para habilitar las consultas en caliente.
        </div>
      )}

      <div className="bots-ia-qa-chips">
        <span className="bots-ia-mini-hint">Clic en una pregunta rápida o escribe la tuya:</span>
        {sugerencias.map((sug, idx) => (
          <button
            key={idx}
            type="button"
            className="bots-ia-chip"
            disabled={!geminiDisponible || cargando}
            onClick={() => enviarPregunta(sug)}
            title="Haz clic para consultar esta pregunta a Gemini"
          >
            {sug}
          </button>
        ))}
      </div>

      <form className="bots-ia-qa-form" onSubmit={handleSubmit}>
        <input
          type="text"
          className="bots-ia-qa-input"
          value={pregunta}
          onChange={(e) => setPregunta(e.target.value)}
          placeholder="Escribe tu pregunta (ej: ¿Por qué jugó [4|2] y no [4|4]?) o pulsa Preguntar"
          maxLength={600}
          disabled={!geminiDisponible || cargando}
        />
        <button
          type="submit"
          className="bots-ia-btn secondary small"
          disabled={!geminiDisponible || cargando}
          title={pregunta.trim() ? 'Enviar tu pregunta a Gemini' : `Consultar: ${preguntaDefecto}`}
        >
          <Send size={14} />
          <span>{cargando ? 'Analizando...' : 'Preguntar'}</span>
        </button>
      </form>

      {error && <div className="bots-ia-alert error">{error}</div>}

      {historialPaso.length > 0 && (
        <div className="bots-ia-qa-answers">
          {historialPaso.map((item) => {
            const estaMin = Boolean(minimizadas[item.id]);
            return (
              <div key={item.id} className={`bots-ia-gemini-box bots-ia-qa-answer bots-ia-collapsible-card ${estaMin ? 'is-collapsed' : ''}`}>
                <div className="bots-ia-gemini-head bots-ia-head-between">
                  <div className="bots-ia-collapsible-title">
                    <Sparkles size={15} />
                    <strong>{item.pregunta}</strong>
                    {item.respuesta.veredicto && (
                      <span className="bots-ia-pill ok">{item.respuesta.veredicto}</span>
                    )}
                    {item.tiempoMs > 0 && (
                      <span className="bots-ia-mini-hint">{item.tiempoMs} ms</span>
                    )}
                  </div>
                  <button
                    type="button"
                    className="bots-ia-detail-toggle"
                    onClick={() => toggleRespuesta(item.id)}
                    aria-expanded={!estaMin}
                    title={estaMin ? 'Maximizar respuesta de Gemini' : 'Minimizar respuesta de Gemini'}
                  >
                    <span>{estaMin ? 'Maximizar' : 'Minimizar'}</span>
                    {estaMin ? <ChevronDown size={13} /> : <ChevronUp size={13} />}
                  </button>
                </div>
                {!estaMin && (
                  <>
                    {item.respuesta.respuestaDirecta && (
                      <p className="bots-ia-qa-p">{item.respuesta.respuestaDirecta}</p>
                    )}
                    {item.respuesta.analisisJugadaReal && (
                      <p className="bots-ia-qa-p">
                        <strong>Jugada ejecutada:</strong> {item.respuesta.analisisJugadaReal}
                      </p>
                    )}
                    {item.respuesta.analisisAlternativa && (
                      <p className="bots-ia-qa-p">
                        <strong>Alternativa / comparación:</strong> {item.respuesta.analisisAlternativa}
                      </p>
                    )}
                    {item.respuesta.recomendacionAprendizaje && (
                      <p className="bots-ia-qa-p bots-ia-mi-idea">
                        <strong>Clave para mejorar:</strong> {item.respuesta.recomendacionAprendizaje}
                      </p>
                    )}
                    <div className="bots-ia-collapse-footer">
                      <button
                        type="button"
                        className="bots-ia-detail-toggle"
                        onClick={() => toggleRespuesta(item.id)}
                      >
                        <span>Minimizar Gemini</span>
                        <ChevronUp size={13} />
                      </button>
                    </div>
                  </>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

export default ConsultorJugadaGemini;
