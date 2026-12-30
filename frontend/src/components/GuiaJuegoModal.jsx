import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import useVentanaModal from '../hooks/useVentanaModal';
import ResizeHandles8 from './ResizeHandles8';
import './GuiaJuegoModal.css';

/**
 * Modal interactiva de Guía de Ayuda para Domino WLOPERA.
 * Documenta exclusivamente los 3 módulos vigentes:
 * - Bots Avanzados IA (N1–N7, Monte Carlo, Solver Exacto α-β, PIMC-Solver, Gemini selectivo y Analizador/Coach).
 * - Multijugador (salas privadas en tiempo real, JWT, relevo por bot N1–N7 y aviso obligatorio en N7).
 * - Torneo Bots IA (16 selecciones, 3 fases ida y vuelta, headless N1 y vivo N1–N6 con respaldos JSON).
 * - Reglas generales del juego y sistema de puntuación oficial.
 * - Glosario de pantallas y modales vigentes con sus atajos.
 */
const GuiaJuegoModal = ({ onClose, initialTab = 'botsAvanzados' }) => {
  const [tabActiva, setTabActiva] = useState(initialTab);
  const {
    modalRef,
    interactuando,
    iniciarArrastre,
    iniciarRedimension,
    ventanaStyle
  } = useVentanaModal({
    initialWidth: 920,
    initialHeight: 680,
    minWidth: 420,
    minHeight: 340
  });

  // Cerrar con tecla Escape
  useEffect(() => {
    const alPulsarTecla = (e) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', alPulsarTecla);
    return () => window.removeEventListener('keydown', alPulsarTecla);
  }, [onClose]);

  const contenido = (
    <div className="guia-overlay" onClick={onClose} role="dialog" aria-modal="true" aria-labelledby="guia-titulo">
      <div
        ref={modalRef}
        className={`guia-modal-container wm-movable-modal ${interactuando ? 'wm-interacting' : ''}`}
        style={ventanaStyle}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Cabecera de la Modal */}
        <header
          className="guia-header wm-drag-header"
          onPointerDown={iniciarArrastre}
          title="Arrastra para mover la guía"
        >
          <div className="guia-header-left">
            <div className="guia-header-icon" aria-hidden="true">📖</div>
            <div>
              <h2 id="guia-titulo" className="guia-title">Guía de Ayuda y Manual de Juego</h2>
              <p className="guia-subtitle">Domino WLOPERA — Reglas, modalidades vigentes, puntuación y pantallas explicadas</p>
            </div>
          </div>
          <button
            className="guia-btn-close"
            onClick={onClose}
            title="Cerrar guía (Esc)"
            aria-label="Cerrar guía"
          >
            ✕
          </button>
        </header>

        {/* Barra de pestañas */}
        <nav className="guia-tabs" aria-label="Secciones de la guía">
          <button
            className={`guia-tab-btn ${tabActiva === 'botsAvanzados' ? 'activa' : ''}`}
            onClick={() => setTabActiva('botsAvanzados')}
          >
            <span className="guia-tab-icon">🧠</span>
            <span>Bots Avanzados IA</span>
          </button>
          <button
            className={`guia-tab-btn ${tabActiva === 'red' ? 'activa' : ''}`}
            onClick={() => setTabActiva('red')}
          >
            <span className="guia-tab-icon">🌐</span>
            <span>Multijugador</span>
          </button>
          <button
            className={`guia-tab-btn ${tabActiva === 'torneoIA' ? 'activa' : ''}`}
            onClick={() => setTabActiva('torneoIA')}
          >
            <span className="guia-tab-icon">🥇</span>
            <span>Torneo Bots IA</span>
          </button>
          <button
            className={`guia-tab-btn ${tabActiva === 'reglas' ? 'activa' : ''}`}
            onClick={() => setTabActiva('reglas')}
          >
            <span className="guia-tab-icon">🎯</span>
            <span>Reglas y Puntuación</span>
          </button>
          <button
            className={`guia-tab-btn ${tabActiva === 'ventanas' ? 'activa' : ''}`}
            onClick={() => setTabActiva('ventanas')}
          >
            <span className="guia-tab-icon">🖼️</span>
            <span>Glosario de Ventanas</span>
          </button>
        </nav>

        {/* Cuerpo con contenido según pestaña */}
        <div className="guia-body">
          {/* ====================================================
              PESTAÑA 1: BOTS AVANZADOS IA
              ==================================================== */}
          {tabActiva === 'botsAvanzados' && (
            <div className="guia-seccion">
              <div className="guia-banner-intro">
                <div className="guia-banner-badge">🧠</div>
                <div className="guia-banner-content">
                  <h3>¿Qué es el Modo Bots Avanzados IA?</h3>
                  <p>
                    Partida de <strong>1 humano vs. 3 bots con nivel uniforme por mesa</strong> (<code>N1–N7</code>,
                    por defecto <strong>N5: Gran Maestro</strong>), memoria pública 100% honesta en dos capas (
                    <strong>Capa A</strong>: certezas confirmadas; <strong>Capa B</strong>: probabilidades del tablero),
                    doctrina mejorada de salida (<code>6-6 &gt; 5-5 &gt; 4-4</code>),{' '}
                    <strong>veto matemático de tranca</strong> (no cierra sin 100% de certeza) y ritmo diferenciado
                    (<code>4–5 s</code> en <code>N1–N4</code>; señal <code>+</code> con <code>2–4 s</code> rápida /{' '}
                    <code>5–7 s</code> normal en <code>N5–N6</code>; <code>2.5–3.5 s</code> constante en{' '}
                    <code>N7</code>).
                  </p>
                </div>
              </div>

              <div className="guia-card-info">
                <div className="guia-card-header">
                  <span className="guia-card-icon">🎚️</span>
                  <h4 className="guia-card-title">Los 7 Niveles de Inteligencia (Nivel Uniforme por Mesa)</h4>
                </div>
                <div className="guia-card-body">
                  <div className="guia-grid-2">
                    <div>
                      <strong>N1: Básico</strong>
                      <p style={{ margin: '4px 0', fontSize: '13px' }}>
                        Doctrina de salida + evaluación táctica rápida local (&lt; 5 ms) con oxígeno, pinches
                        confirmados y descarga de puntos. Sin Monte Carlo ni Gemini.
                      </p>
                    </div>
                    <div>
                      <strong>N2: Táctico</strong>
                      <p style={{ margin: '4px 0', fontSize: '13px' }}>
                        Simula partidas completas en backend (<strong>40 playouts</strong> por opción) o aplica el{' '}
                        <strong>Solver Exacto α-β</strong> en finales de <code>&lt;= 7</code> fichas ocultas,
                        respetando únicamente fallas 100% confirmadas.
                      </p>
                    </div>
                    <div>
                      <strong>N3: Estratega</strong>
                      <p style={{ margin: '4px 0', fontSize: '13px' }}>
                        Monte Carlo profundo (<strong>80 playouts/opción</strong>) o Solver Exacto + desempate táctico
                        con Gemini solo cuando la brecha entre las 2 mejores opciones es <code>&lt; 8%</code> (máx.{' '}
                        <strong>4 llamadas/mano</strong>, fallback automático a MC #1).
                      </p>
                    </div>
                    <div>
                      <strong>N4: Experto</strong>
                      <p style={{ margin: '4px 0', fontSize: '13px' }}>
                        Integra 4 pasos: (1) Estadística básica de frecuencias, (2) Monte Carlo (
                        <strong>150 playouts/opción</strong>) o Solver Exacto α-β, (3) Gemini solo ante ambigüedad real
                        (máx. <strong>21 llamadas/mano</strong>) y (4) Heurística Cooperativa. Decide por consenso{' '}
                        <code>&gt;= 3</code> votos o utilidad ponderada por fase de la mano.
                      </p>
                    </div>
                    <div>
                      <strong>N5: Gran Maestro (Default)</strong>
                      <p style={{ margin: '4px 0', fontSize: '13px' }}>
                        Herencia acumulativa <code>N1–N4</code> más señal pública rápida <code>(+)</code> (solo bots{' '}
                        <code>N5–N6</code>), evaluación 2-ply (rival y pareja), lectura relativa de mano y
                        planificación proactiva de tranca.
                      </p>
                    </div>
                    <div>
                      <strong>N6: Leyenda (100% Limpio)</strong>
                      <p style={{ margin: '4px 0', fontSize: '13px' }}>
                        Deducción cruzada Sudoku en <strong>Capa A</strong>, libro de aperturas venezolano en{' '}
                        <strong>Capa B</strong>, horizonte 4-ply, MC filtrado / <strong>PIMC-Solver</strong> desde{' '}
                        <code>&lt;= 14</code> ocultas, presión de 168 pips, señal <code>(+)</code> y Gemini selectivo.
                      </p>
                    </div>
                    <div>
                      <strong>N7: Dios (Rayos X — Solo Servidor)</strong>
                      <p style={{ margin: '4px 0', fontSize: '13px' }}>
                        Conoce el reparto real únicamente en el servidor con <strong>Alpha-Beta cooperativo</strong> (
                        <code>&lt;= 700 ms</code>), <code>0</code> Monte Carlo, <code>0</code> Gemini y sin señal{' '}
                        <code>(+)</code>. Ritmo constante de <code>2.5–3.5 s</code>; el Analizador permanece en Juego
                        Limpio hasta terminar la ronda.
                      </p>
                    </div>
                  </div>
                </div>
              </div>

              <div className="guia-grid-2">
                <div className="guia-card-info">
                  <div className="guia-card-header">
                    <span className="guia-card-icon">🔍</span>
                    <h4 className="guia-card-title">Herramientas en Mesa y Analizador IA</h4>
                  </div>
                  <div className="guia-card-body">
                    <ul>
                      <li>
                        <strong>👁️ Ver / Ocultar fichas de bots:</strong> Apagado por defecto (<em>Juego Limpio</em>).
                        Al activarlo ves las manos de los bots en vivo durante la ronda.
                      </li>
                      <li>
                        <strong>🧠 Botón IA / Coach (Tecla I):</strong> Abre el Analizador IA con{' '}
                        <strong>auto-pausa</strong> y sus 4 pestañas: <em>Mi Turno (Coach)</em>, <em>Decisiones</em>{' '}
                        (con filtro anti-spoiler), <em>Preguntar Jugada</em> y <em>Resumen Post-Mano</em>.
                      </li>
                      <li>
                        <strong>💬 Botón Consultar:</strong> Pausa la mesa y abre directamente la pestaña{' '}
                        <em>Preguntar Jugada</em> para auditar y consultar con Gemini sobre las jugadas realizadas.
                      </li>
                    </ul>
                  </div>
                </div>

                <div className="guia-card-info">
                  <div className="guia-card-header">
                    <span className="guia-card-icon">🎮</span>
                    <h4 className="guia-card-title">Controles de Partida</h4>
                  </div>
                  <div className="guia-card-body">
                    <ul>
                      <li>
                        <strong>Pausa y reanudación:</strong> Detiene o continúa el reloj de turnos de los bots sin
                        perder la secuencia de la mano.
                      </li>
                      <li>
                        <strong>Inspección (Zoom / Paneo):</strong> Acerca y desplaza la mesa para revisar con detalle
                        cadenas largas.
                      </li>
                      <li>
                        <strong>Sonido y pantalla completa:</strong> Alterna audio de efectos/música y modo pantalla
                        completa en cualquier momento.
                      </li>
                    </ul>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* ====================================================
              PESTAÑA 2: MULTIJUGADOR
              ==================================================== */}
          {tabActiva === 'red' && (
            <div className="guia-seccion">
              <div className="guia-banner-intro">
                <div className="guia-banner-badge">🌐</div>
                <div className="guia-banner-content">
                  <h3>¿Qué es el Modo Multijugador?</h3>
                  <p>
                    Salas privadas en tiempo real para conectar de <strong>1 a 4 jugadores humanos</strong> en una misma
                    mesa mediante sesiones <strong>JWT</strong> y enmascaramiento estricto en servidor. Los puestos
                    vacíos los completan bots con nivel uniforme configurable (<code>N1–N7</code>, por defecto{' '}
                    <strong>N5: Gran Maestro</strong>). Si se elige <strong>N7: Dios (Rayos X)</strong>, se muestra
                    aviso obligatorio al crear la sala, en el enlace invitado, en la sala de espera y en la cabecera de
                    partida.
                  </p>
                </div>
              </div>

              <h4 style={{ margin: '6px 0 0', color: '#ffffff', fontSize: '16px' }}>
                Flujo de Pantallas del Multijugador:
              </h4>

              <div className="guia-pasos-lista">
                <div className="guia-paso-item">
                  <div className="guia-paso-num">1</div>
                  <div className="guia-paso-info">
                    <h5 className="guia-paso-titulo">Menú de Acceso y Panel de Salas</h5>
                    <p className="guia-paso-desc">
                      Identifícate con tu nombre. Puedes <strong>Crear Partida</strong> (con clave de administrador),
                      ingresar mediante un <strong>enlace de invitación</strong> o conectarte al{' '}
                      <strong>Panel de Salas</strong> para ver las mesas activas en espera o en curso.
                    </p>
                  </div>
                </div>

                <div className="guia-paso-item">
                  <div className="guia-paso-num">2</div>
                  <div className="guia-paso-info">
                    <h5 className="guia-paso-titulo">Mapa de Desalojo y Mesa de Espera</h5>
                    <p className="guia-paso-desc">
                      Al entrar a una sala eliges qué silla robot ocupar (Norte, Sur, Este u Oeste). Las parejas se
                      forman por posiciones enfrentadas (<strong>Norte-Sur</strong> vs. <strong>Este-Oeste</strong>).
                      Desde la Mesa de Espera el anfitrión puede copiar el enlace de invitación e iniciar la partida.
                    </p>
                  </div>
                </div>

                <div className="guia-paso-item">
                  <div className="guia-paso-num">3</div>
                  <div className="guia-paso-info">
                    <h5 className="guia-paso-titulo">Mesa en Vivo (Anti-Trampa y Relevo por Bot)</h5>
                    <p className="guia-paso-desc">
                      El servidor jamás envía las fichas ajenas mientras la ronda está activa. Juega con{' '}
                      <strong>selección en 2 clics</strong> y vuelo suave de ficha hacia la mesa, con zoom/inspección
                      disponible. Si un humano se desconecta, un <strong>bot toma su lugar automáticamente</strong>{' '}
                      para que la partida no se detenga.
                    </p>
                  </div>
                </div>

                <div className="guia-paso-item">
                  <div className="guia-paso-num">4</div>
                  <div className="guia-paso-info">
                    <h5 className="guia-paso-titulo">Resultados de Ronda y Campeón (100 pts)</h5>
                    <p className="guia-paso-desc">
                      Al cerrar cada ronda se revelan todas las manos en la pantalla de resultados y se actualizan los
                      marcadores rumbo a <strong>100 puntos</strong>. Al alcanzar la meta se abre la pantalla de{' '}
                      <strong>Campeón</strong> con confeti (y distinción de <em>Zapatero</em> si el rival queda en 0).
                    </p>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* ====================================================
              PESTAÑA 3: TORNEO BOTS IA
              ==================================================== */}
          {tabActiva === 'torneoIA' && (
            <div className="guia-seccion">
              <div className="guia-banner-intro">
                <div className="guia-banner-badge">🥇</div>
                <div className="guia-banner-content">
                  <h3>¿Qué es el Torneo Bots IA?</h3>
                  <p>
                    Campeonato internacional de <strong>16 selecciones</strong> (2 jugadores fijos por país). Tú
                    representas a <strong>Venezuela</strong> junto a tu compañero bot frente a 15 selecciones creadas
                    con <strong>Gemini</strong> (o respaldo local determinista), en partidos oficiales a{' '}
                    <strong>100 puntos</strong> impulsados por el motor Bots IA.
                  </p>
                </div>
              </div>

              <div className="guia-grid-2">
                <div className="guia-card-info">
                  <div className="guia-card-header">
                    <span className="guia-card-icon">📋</span>
                    <h4 className="guia-card-title">Formato en 3 Fases y Desempates</h4>
                  </div>
                  <div className="guia-card-body">
                    <ul>
                      <li>
                        <strong>Fase 1 (Grupos A–D):</strong> 4 grupos de 4 selecciones en sistema ida y vuelta (
                        <strong>6 rondas</strong>). Clasifican los 2 mejores de cada grupo (8 equipos).
                      </li>
                      <li>
                        <strong>Fase 2 (Grupos E–F):</strong> 2 grupos semifinales cruzados en ida y vuelta (
                        <strong>6 rondas</strong>). Clasifican los 2 mejores de cada grupo (4 equipos).
                      </li>
                      <li>
                        <strong>Fase 3 (Gran Mesa Final):</strong> 1 grupo final de 4 selecciones en ida y vuelta (
                        <strong>6 rondas</strong>) para coronar al campeón.
                      </li>
                      <li>
                        <strong>Bloqueo y desempates:</strong> La siguiente ronda se desbloquea solo al completar todos
                        los partidos y guardar el respaldo. Ante empates se aplican criterios deterministas de{' '}
                        <code>PG / DIF</code> e incluso <strong>partido extra</strong> en empate total.
                      </li>
                    </ul>
                  </div>
                </div>

                <div className="guia-card-info">
                  <div className="guia-card-header">
                    <span className="guia-card-icon">⚡</span>
                    <h4 className="guia-card-title">Matriz Diferenciada del Motor Bots IA</h4>
                  </div>
                  <div className="guia-card-body">
                    <ul>
                      <li>
                        <strong>Simular (<code>BOTS_HEADLESS</code> — N1: Básico):</strong> Simulación secuencial rápida
                        a 100 pts en backend (<strong>0 ms</strong>, sin Gemini) para partidos, grupos o rondas
                        completas.
                      </li>
                      <li>
                        <strong>Ver partido en vivo (<code>BOTS_VISIBLE</code> — N1–N6):</strong> Observa cualquier
                        cruce entre bots con nivel uniforme configurable (default <strong>N5: Gran Maestro</strong>) y
                        las <strong>4 manos descubiertas</strong>.
                      </li>
                      <li>
                        <strong>Jugar con Venezuela (<code>HUMAN_VS_BOTS</code> — N1–N6):</strong> Mesa oficial con nivel
                        uniforme configurable (default <strong>N5: Gran Maestro</strong>; <code>N7</code> bloqueado en
                        Torneo), manos ajenas enmascaradas y hasta <strong>21 llamadas Gemini/mano</strong>.
                      </li>
                      <li>
                        <strong>Detalle y confeti:</strong> Consulta el detalle de cada <em>Equipo</em> y{' '}
                        <em>Grupo</em>; incluye botón local para ocultar los papelillos al instante.
                      </li>
                    </ul>
                  </div>
                </div>
              </div>

              <div className="guia-card-info">
                <div className="guia-card-header">
                  <span className="guia-card-icon">💾</span>
                  <h4 className="guia-card-title">Autoguardado y Respaldos JSON</h4>
                </div>
                <div className="guia-card-body">
                  <ul>
                    <li>
                      <strong>Respaldo automático por ronda:</strong> Al completarse cada ronda se guarda un snapshot
                      JSON en <code>backend/torneos_ia_saves/</code>.
                    </li>
                    <li>
                      <strong>Portabilidad:</strong> Desde el Dashboard puedes <strong>Descargar JSON</strong>,{' '}
                      <strong>Cargar JSON</strong> para reanudar tu torneo exactamente donde quedó y{' '}
                      <strong>Limpiar JSONs servidor</strong> para depurar respaldos antiguos.
                    </li>
                  </ul>
                </div>
              </div>
            </div>
          )}

          {/* ====================================================
              PESTAÑA 4: REGLAS Y PUNTUACIÓN
              ==================================================== */}
          {tabActiva === 'reglas' && (
            <div className="guia-seccion">
              <div className="guia-banner-intro">
                <div className="guia-banner-badge">🎯</div>
                <div className="guia-banner-content">
                  <h3>Reglas Oficiales del Dominó Tradicional</h3>
                  <p>
                    Se juega con el juego clásico de <strong>28 fichas (Doble-Seis)</strong>, numeradas del 0 al 6 (7
                    fichas exactas por cada pinta). Participan 4 jugadores organizados en 2 parejas enfrentadas y se
                    reparten 7 fichas por jugador.
                  </p>
                </div>
              </div>

              <div className="guia-grid-2">
                <div className="guia-card-info">
                  <div className="guia-card-header">
                    <span className="guia-card-icon">🚀</span>
                    <h4 className="guia-card-title">La Salida y Re-barajado</h4>
                  </div>
                  <div className="guia-card-body">
                    <ul>
                      <li>
                        <strong>Primera ronda:</strong> Sale obligatoriamente quien tenga el doble más alto:{' '}
                        <strong>[6|6]</strong> (<em>&ldquo;La Cochina&rdquo;</em> o <em>&ldquo;Doble Seis&rdquo;</em>).
                      </li>
                      <li>
                        <strong>Rondas posteriores:</strong> Salida libre rotando el salidor hacia la derecha (siguiente
                        jugador en turno) o según la regla de la mesa.
                      </li>
                      <li>
                        <strong>Re-barajado por 4 dobles:</strong> Si al repartir algún jugador recibe 4 o más dobles,
                        el sistema re-baraja automáticamente como máximo una vez.
                      </li>
                    </ul>
                  </div>
                </div>

                <div className="guia-card-info">
                  <div className="guia-card-header">
                    <span className="guia-card-icon">🔄</span>
                    <h4 className="guia-card-title">Turnos, Interacción en 2 Clics y Colocación</h4>
                  </div>
                  <div className="guia-card-body">
                    <ul>
                      <li>
                        <strong>Sentido de juego:</strong> El turno gira en sentido antihorario (hacia la derecha).
                      </li>
                      <li>
                        <strong>2 clics estrictos + vuelo de ficha:</strong> Haz <strong>primer clic</strong> en tu
                        ficha jugable para seleccionarla y <strong>segundo clic</strong> sobre el área rectangular
                        resaltada en la mesa (re-clicar la misma ficha la deselecciona).
                      </li>
                      <li>
                        <strong>Prohibido doble sobre doble:</strong> No se permite colocar un doble pegado directamente
                        a otro doble en el mismo extremo.
                      </li>
                      <li>
                        <strong>El Paso:</strong> Si no tienes ninguna jugada legal, pulsa el botón{' '}
                        <strong>Pasar</strong>; esto confirma públicamente tu falla en ambas puntas abiertas.
                      </li>
                    </ul>
                  </div>
                </div>

                <div className="guia-card-info">
                  <div className="guia-card-header">
                    <span className="guia-card-icon">🏁</span>
                    <h4 className="guia-card-title">Finalización de una Mano</h4>
                  </div>
                  <div className="guia-card-body">
                    <ul>
                      <li>
                        <strong>Dominó (Mano vacía):</strong> Cuando un jugador coloca su última ficha, su pareja gana
                        inmediatamente la ronda.
                      </li>
                      <li>
                        <strong>Tranca (4 pasos consecutivos):</strong> Si los 4 jugadores pasan seguidos, la mesa se
                        cierra y todos muestran sus fichas restantes.
                      </li>
                      <li>
                        <strong>Auto-Tranca (7/7):</strong> Si se colocan las 7 fichas de la misma pinta en mesa y ambas
                        puntas quedan en esa pinta, la ronda cierra automáticamente.
                      </li>
                    </ul>
                  </div>
                </div>

                <div className="guia-card-info">
                  <div className="guia-card-header">
                    <span className="guia-card-icon">📊</span>
                    <h4 className="guia-card-title">Cálculo de Puntos y Meta de 100</h4>
                  </div>
                  <div className="guia-card-body">
                    <ul>
                      <li>
                        <strong>Puntos por Dominó:</strong> La pareja ganadora suma todos los puntos de las fichas que
                        quedaron en las manos de los dos rivales.
                      </li>
                      <li>
                        <strong>Resolución de Tranca:</strong> Gana estrictamente la pareja con menor suma total de
                        puntos en mano (anota los puntos restantes del equipo rival). En caso de empate exacto se
                        otorgan <strong>0 puntos</strong>.
                      </li>
                      <li>
                        <strong>Campeón y Zapatero:</strong> El partido se juega a <strong>100 puntos</strong>. Ganar
                        dejando a los rivales en 0 puntos otorga la distinción de <em>Zapatero</em>.
                      </li>
                    </ul>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* ====================================================
              PESTAÑA 5: GLOSARIO DE VENTANAS Y MODALES
              ==================================================== */}
          {tabActiva === 'ventanas' && (
            <div className="guia-seccion">
              <div className="guia-banner-intro">
                <div className="guia-banner-badge">🖼️</div>
                <div className="guia-banner-content">
                  <h3>Glosario de Pantallas y Modales Vigentes</h3>
                  <p>
                    Resumen rápido de las ventanas que componen los 3 módulos activos de Domino WLOPERA:
                  </p>
                </div>
              </div>

              <div className="guia-glosario-grid">
                <div className="guia-glosario-card">
                  <div className="guia-glosario-head">
                    <span className="guia-glosario-badge">🔐</span>
                    <h5 className="guia-glosario-nombre">Acceso a Bots Avanzados y Torneo Bots IA</h5>
                  </div>
                  <p className="guia-glosario-desc">
                    Solicita tu nombre y la clave configurada en el servidor para habilitar las modalidades{' '}
                    <strong>Bots Avanzados IA</strong> y <strong>Torneo Bots IA</strong>.
                  </p>
                </div>

                <div className="guia-glosario-card dorado">
                  <div className="guia-glosario-head">
                    <span className="guia-glosario-badge">⚙️</span>
                    <h5 className="guia-glosario-nombre">Configuración y Mesa de Bots Avanzados IA</h5>
                  </div>
                  <p className="guia-glosario-desc">
                    Permite elegir el nivel uniforme de la mesa (<code>N1–N7</code>, default <strong>N5</strong>) antes
                    de iniciar, y en mesa ofrece badge de nivel, pausa, zoom/inspección, sonido, pantalla completa e
                    interruptor <em>Ver/Ocultar fichas de bots</em> (bloqueado durante la mano en <code>N7</code>).
                  </p>
                  <span className="guia-glosario-atajo">Tarjeta Bots Avanzados</span>
                </div>

                <div className="guia-glosario-card morado">
                  <div className="guia-glosario-head">
                    <span className="guia-glosario-badge">🧠</span>
                    <h5 className="guia-glosario-nombre">Analizador IA &amp; Coach</h5>
                  </div>
                  <p className="guia-glosario-desc">
                    Pausa automáticamente la partida en Bots Avanzados y ofrece 4 pestañas: <em>Mi Turno (Coach)</em>,{' '}
                    <em>Decisiones</em> (filtro anti-spoiler), <em>Preguntar Jugada</em> y <em>Resumen Post-Mano</em>.
                  </p>
                  <span className="guia-glosario-atajo">Tecla I, botón 🧠 IA o 💬 Consultar</span>
                </div>

                <div className="guia-glosario-card verde">
                  <div className="guia-glosario-head">
                    <span className="guia-glosario-badge">🚪</span>
                    <h5 className="guia-glosario-nombre">Acceso, Panel, Desalojo y Mesa de Espera</h5>
                  </div>
                  <p className="guia-glosario-desc">
                    Pantallas del <strong>Multijugador</strong> para crear o listar salas privadas, elegir silla
                    robot, copiar enlaces de invitación e iniciar la partida sincronizada.
                  </p>
                  <span className="guia-glosario-atajo">Tarjeta Multijugador</span>
                </div>

                <div className="guia-glosario-card dorado">
                  <div className="guia-glosario-head">
                    <span className="guia-glosario-badge">🥇</span>
                    <h5 className="guia-glosario-nombre">Dashboard, Equipos y Grupos de Torneo Bots IA</h5>
                  </div>
                  <p className="guia-glosario-desc">
                    Gestiona las 16 selecciones en 3 fases (A–D, E–F y Gran Mesa Final), simulaciones N1, partidos en
                    vivo con nivel uniforme <code>N1–N6</code> (default <strong>N5</strong>), desempates, detalle de
                    equipos/grupos y carga/descarga/limpieza de JSONs.
                  </p>
                  <span className="guia-glosario-atajo">Tarjeta Torneo Bots IA</span>
                </div>

                <div className="guia-glosario-card verde">
                  <div className="guia-glosario-head">
                    <span className="guia-glosario-badge">🏁</span>
                    <h5 className="guia-glosario-nombre">Resultados de Ronda y Pantalla de Campeón</h5>
                  </div>
                  <p className="guia-glosario-desc">
                    Muestra el desglose de puntos por ronda, el avance hacia 100 pts y la celebración de{' '}
                    <strong>Campeón</strong> (o <em>Zapatero</em>) con confeti.
                  </p>
                  <span className="guia-glosario-atajo">Esc para cerrar</span>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Pie de la modal con botón de cierre */}
        <footer className="guia-footer">
          <span className="guia-footer-hint">Presiona <strong>Esc</strong> para cerrar o haz clic fuera</span>
          <button className="guia-btn-entendido" onClick={onClose}>
            ✓ Entendido
          </button>
        </footer>
        <ResizeHandles8 onStartResize={iniciarRedimension} />
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(contenido, document.body) : contenido;
};

export default GuiaJuegoModal;
