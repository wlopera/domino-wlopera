import React, { useState, useEffect } from 'react';
import './GuiaJuegoModal.css';

/**
 * Modal interactiva de Guía de Ayuda para Domino WLOPERA.
 * Explica detalladamente:
 * - Modo Bots (Estudio): funcionamiento, ventanas, jugabilidad y herramientas.
 * - Modo Multijugador: flujo de salas, roles, sincronización en red local y ayuda estratégica.
 * - Modo Torneos: campeonato de 16 selecciones, fases, desempates, simulación y guardado JSON.
 * - Modo Bots Avanzados IA: niveles N1/N2/N3/N4, Coach MC/Gemini, ritmo 4–5 s, ojo en vivo y Repetición & Auditoría.
 * - Modo Entrenamiento Interactivo (Domino Trainer): partidas contra 3 bots N4, preguntas deterministas 100% públicas,
 *   comodines, toggle de colores por jugador, comparativa táctica N4 y repetición multi-intento JSON.
 * - Reglas generales del juego y sistema de puntuación oficial.
 * - Glosario de todas las ventanas y modales del sistema con sus atajos.
 */
const GuiaJuegoModal = ({ onClose, initialTab = 'bots' }) => {
  const [tabActiva, setTabActiva] = useState(initialTab);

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

  return (
    <div className="guia-overlay" onClick={onClose} role="dialog" aria-modal="true" aria-labelledby="guia-titulo">
      <div className="guia-modal-container" onClick={(e) => e.stopPropagation()}>
        {/* Cabecera de la Modal */}
        <header className="guia-header">
          <div className="guia-header-left">
            <div className="guia-header-icon" aria-hidden="true">📖</div>
            <div>
              <h2 id="guia-titulo" className="guia-title">Guía de Ayuda y Manual de Juego</h2>
              <p className="guia-subtitle">Domino WLOPERA — Reglas, modalidades de juego, puntuación y pantallas explicadas</p>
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
            className={`guia-tab-btn ${tabActiva === 'bots' ? 'activa' : ''}`}
            onClick={() => setTabActiva('bots')}
          >
            <span className="guia-tab-icon">🤖</span>
            <span>Modo Estudio</span>
          </button>
          <button
            className={`guia-tab-btn ${tabActiva === 'red' ? 'activa' : ''}`}
            onClick={() => setTabActiva('red')}
          >
            <span className="guia-tab-icon">🌐</span>
            <span>Multijugador</span>
          </button>
          <button
            className={`guia-tab-btn ${tabActiva === 'torneos' ? 'activa' : ''}`}
            onClick={() => setTabActiva('torneos')}
          >
            <span className="guia-tab-icon">🏆</span>
            <span>Torneos</span>
          </button>
          <button
            className={`guia-tab-btn ${tabActiva === 'botsAvanzados' ? 'activa' : ''}`}
            onClick={() => setTabActiva('botsAvanzados')}
          >
            <span className="guia-tab-icon">🧠</span>
            <span>Bots Avanzados IA</span>
          </button>
          <button
            className={`guia-tab-btn ${tabActiva === 'entrenamiento' ? 'activa' : ''}`}
            onClick={() => setTabActiva('entrenamiento')}
          >
            <span className="guia-tab-icon">🎓</span>
            <span>Entrenamiento</span>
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
              PESTAÑA 1: MODO BOTS (ESTUDIO)
              ==================================================== */}
          {tabActiva === 'bots' && (
            <div className="guia-seccion">
              <div className="guia-banner-intro">
                <div className="guia-banner-badge">🤖</div>
                <div className="guia-banner-content">
                  <h3>¿Qué es el Modo Estudio (Bots Clásicos)?</h3>
                  <p>
                    Es la modalidad individual de docencia y entrenamiento con motor determinista de reglas
                    (CAPA 0/1/2/3) y matriz cognitiva MORF. Juegas por parejas contra 3 bots con personalidades
                    tácticas: <strong>Tú y Tigre</strong> (Norte) forman la Pareja 1 frente a{' '}
                    <strong>Huracán</strong> (Este) y <strong>Halcón</strong> (Oeste) como Pareja 2.
                  </p>
                </div>
              </div>

              <div className="guia-grid-2">
                <div className="guia-card-info">
                  <div className="guia-card-header">
                    <span className="guia-card-icon">🎮</span>
                    <h4 className="guia-card-title">¿Cómo se juega en Modo Estudio?</h4>
                  </div>
                  <div className="guia-card-body">
                    <ul>
                      <li>
                        <strong>Acceso:</strong> Introduce tu nombre y la clave de acceso para iniciar tu sesión privada.
                      </li>
                      <li>
                        <strong>Barajado inicial:</strong> Animación de barajado y reparto de 7 fichas por jugador (si alguien recibe 4 o más dobles se re-baraja automáticamente una vez).
                      </li>
                      <li>
                        <strong>Tu turno:</strong> Tus fichas legales se resaltan abajo. Selecciona una ficha y haz clic sobre el extremo deseado (<strong>Izquierdo</strong>, <strong>Derecho</strong> o <strong>Centro</strong> en la salida).
                      </li>
                      <li>
                        <strong>Paso y diálogos:</strong> Si no tienes jugada legal, tu rótulo cambia al botón <strong>Pasar</strong> (con confirmación visual de 2.5 s). Los bots acompañan la partida con voces criollas y burbujas de diálogo.
                      </li>
                      <li>
                        <strong>Modo Inspección (Zoom):</strong> Permite acercar la mesa (`1.10x–3.60x`) y desplazarla para revisar con detalle cadenas largas.
                      </li>
                    </ul>
                  </div>
                </div>

                <div className="guia-card-info">
                  <div className="guia-card-header">
                    <span className="guia-card-icon">🏆</span>
                    <h4 className="guia-card-title">Puntuación y Campeonato</h4>
                  </div>
                  <div className="guia-card-body">
                    <ul>
                      <li>
                        <strong>Ganar una mano:</strong> Gana la pareja que agota primero sus 7 fichas (<em>Dominó</em>) o la que acumule estrictamente menos puntos restantes en caso de tranca o auto-tranca.
                      </li>
                      <li>
                        <strong>Cómputo de puntos:</strong> La pareja ganadora suma los puntos de las fichas que quedaron en manos de los rivales (en empate de tranca se otorgan 0 puntos).
                      </li>
                      <li>
                        <strong>Meta de 100 puntos:</strong> Se juegan rondas sucesivas hasta alcanzar 100 puntos, con pantalla de <strong>Campeón</strong>, confeti y mención especial de <strong>Zapatero</strong> si el rival queda en 0.
                      </li>
                    </ul>
                  </div>
                </div>
              </div>

              <div className="guia-card-info">
                <div className="guia-card-header">
                  <span className="guia-card-icon">🧠</span>
                  <h4 className="guia-card-title">Herramientas y Paneles Exclusivos del Modo Estudio</h4>
                </div>
                <div className="guia-card-body">
                  <div className="guia-grid-3">
                    <div>
                      <strong>🚦 Semáforo Táctico:</strong>
                      <p style={{ margin: '4px 0', fontSize: '13px' }}>
                        Evalúa en tiempo real la última jugada ejecutada (verde = óptima, amarillo = neutra, rojo = riesgosa).
                      </p>
                    </div>
                    <div>
                      <strong>📊 Panel de Estudio (Tecla P):</strong>
                      <p style={{ margin: '4px 0', fontSize: '13px' }}>
                        Visualiza pintas vivas/muertas, análisis del turno y deducciones 100% ciertas del motor cognitivo MORF.
                      </p>
                    </div>
                    <div>
                      <strong>🀄 Reparto Inicial (Tecla M):</strong>
                      <p style={{ margin: '4px 0', fontSize: '13px' }}>
                        Consulta o carga repartos JSON personalizados para reproducir manos específicas y estudiar aperturas.
                      </p>
                    </div>
                    <div>
                      <strong>🎬 Laboratorio (Replay):</strong>
                      <p style={{ margin: '4px 0', fontSize: '13px' }}>
                        Reproductor omnisciente paso a paso (1x/2x/3x) para importar/exportar JSON y estudiar cada decisión.
                      </p>
                    </div>
                    <div>
                      <strong>⚙️ Ajustes (Tecla O):</strong>
                      <p style={{ margin: '4px 0', fontSize: '13px' }}>
                        Configura nombres, control manual de bots, voces criollas, sonido y visibilidad de analistas.
                      </p>
                    </div>
                    <div>
                      <strong>💬 Analista IA y Analista Nativo:</strong>
                      <p style={{ margin: '4px 0', fontSize: '13px' }}>
                        Consulta al auditor Gemini (con auto-pausa) o al intérprete determinista local sin IA para inspeccionar reglas CAPA 0/1/2/3.
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* ====================================================
              PESTAÑA 2: MODO MULTIJUGADOR
              ==================================================== */}
          {tabActiva === 'red' && (
            <div className="guia-seccion">
              <div className="guia-banner-intro">
                <div className="guia-banner-badge">🌐</div>
                <div className="guia-banner-content">
                  <h3>¿Qué es el Modo Multijugador (Red Local)?</h3>
                  <p>
                    Permite conectar de <strong>1 a 4 jugadores humanos</strong> en tiempo real a través de tu
                    red local (Wi-Fi de casa, oficina o hotspot) con sesiones JWT efímeras y enmascaramiento estricto
                    en servidor. Los asientos sin humanos son cubiertos automáticamente por bots de apoyo.
                  </p>
                </div>
              </div>

              <h4 style={{ margin: '6px 0 0', color: '#ffffff', fontSize: '16px' }}>
                Flujo de Pantallas y Herramientas del Multijugador:
              </h4>

              <div className="guia-pasos-lista">
                <div className="guia-paso-item">
                  <div className="guia-paso-num">1</div>
                  <div className="guia-paso-info">
                    <h5 className="guia-paso-titulo">Menú de Acceso y Panel de Salas</h5>
                    <p className="guia-paso-desc">
                      Identifícate con tu nombre. Puedes <strong>Crear Partida</strong> (con clave de administrador),
                      canjear un <strong>enlace de invitación</strong> o conectarte al <strong>Panel de Salas</strong>{' '}
                      para ver mesas en espera, iniciadas y terminadas en tu red local.
                    </p>
                  </div>
                </div>

                <div className="guia-paso-item">
                  <div className="guia-paso-num">2</div>
                  <div className="guia-paso-info">
                    <h5 className="guia-paso-titulo">Mapa de Desalojo y Mesa de Espera</h5>
                    <p className="guia-paso-desc">
                      Al entrar a una sala eliges qué silla robot ocupar (Norte, Sur, Este u Oeste). Las parejas se
                      forman por posiciones enfrentadas (<strong>Norte-Sur</strong> vs <strong>Este-Oeste</strong>).
                      Desde la Mesa de Espera el anfitrión puede copiar enlaces de invitación e iniciar el juego.
                    </p>
                  </div>
                </div>

                <div className="guia-paso-item">
                  <div className="guia-paso-num">3</div>
                  <div className="guia-paso-info">
                    <h5 className="guia-paso-titulo">Mesa en Vivo (Anti-Trampa + Ayuda Estratégica)</h5>
                    <p className="guia-paso-desc">
                      El servidor jamás envía las fichas ajenas mientras la ronda sigue activa. Durante tu turno cuentas
                      con el icono de <strong>Ayuda Estratégica flotante</strong> (fallas confirmadas, pintas vivas/muertas,
                      deducciones públicas MORF e historial). Si un humano se desconecta, un bot toma su lugar para que
                      la mesa no se detenga.
                    </p>
                  </div>
                </div>

                <div className="guia-paso-item">
                  <div className="guia-paso-num">4</div>
                  <div className="guia-paso-info">
                    <h5 className="guia-paso-titulo">Resultados y Laboratorio Sincronizado</h5>
                    <p className="guia-paso-desc">
                      Al finalizar cada mano a 100 puntos se revelan todas las manos y el anfitrión puede abrir el{' '}
                      <strong>Laboratorio de Estudio sincronizado</strong>: el resto de jugadores conectados ven en
                      tiempo real los pasos que reproduce el anfitrión.
                    </p>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* ====================================================
              PESTAÑA 3: MODO TORNEOS
              ==================================================== */}
          {tabActiva === 'torneos' && (
            <div className="guia-seccion">
              <div className="guia-banner-intro">
                <div className="guia-banner-badge">🏆</div>
                <div className="guia-banner-content">
                  <h3>¿Qué es el Modo Torneos?</h3>
                  <p>
                    Es un campeonato internacional aislado de <strong>16 selecciones</strong> (2 jugadores fijos por
                    país). Tú representas a <strong>Venezuela</strong> junto a tu compañero bot fijo frente a 15
                    selecciones rivales con identidades generadas con IA (o respaldo local determinista), compitiendo
                    en partidos oficiales a <strong>100 puntos</strong>.
                  </p>
                </div>
              </div>

              <div className="guia-grid-2">
                <div className="guia-card-info">
                  <div className="guia-card-header">
                    <span className="guia-card-icon">📋</span>
                    <h4 className="guia-card-title">Formato, Fases y Desempates</h4>
                  </div>
                  <div className="guia-card-body">
                    <ul>
                      <li>
                        <strong>Fase 1 (Grupos A, B, C y D):</strong> 4 grupos de 4 selecciones en sistema{' '}
                        <em>Round Robin</em> (3 rondas por grupo, todos contra todos).
                      </li>
                      <li>
                        <strong>Bloqueo estricto de rondas:</strong> No se desbloquea la Ronda 2 ni la Ronda 3 hasta
                        completar todos los partidos de la ronda en curso.
                      </li>
                      <li>
                        <strong>Tablas y desempates:</strong> Se registra <code>PJ / PG / PP / PF / PC / DIF</code>.
                        Ante empates dobles o triples se aplican criterios oficiales y, si persiste empate total, se
                        genera un <strong>partido extra de desempate</strong>.
                      </li>
                      <li>
                        <strong>Fase 2 (Grupos E y F) → Mesa Final:</strong> Los 2 mejores de cada grupo avanzan a
                        dos grupos semifinales cruzados y los ganadores disputan la <strong>Gran Mesa Final</strong>.
                      </li>
                    </ul>
                  </div>
                </div>

                <div className="guia-card-info">
                  <div className="guia-card-header">
                    <span className="guia-card-icon">⚡</span>
                    <h4 className="guia-card-title">Formas de Jugar, Ver o Simular</h4>
                  </div>
                  <div className="guia-card-body">
                    <ul>
                      <li>
                        <strong>Jugar en vivo (Venezuela):</strong> Entras a la mesa oficial con tus manos visibles y
                        las ajenas enmascaradas hasta finalizar cada mano.
                      </li>
                      <li>
                        <strong>Ver partido en vivo:</strong> Permite observar en mesa cualquier cruce entre bots con
                        las <strong>4 manos descubiertas</strong>.
                      </li>
                      <li>
                        <strong>Simular Partido / Grupo / Ronda:</strong> Ejecuta simulaciones secuenciales rápidas en
                        backend (a 100 pts) con barra de progreso en tiempo real sin bloquear la interfaz.
                      </li>
                      <li>
                        <strong>Detalle de Equipo y Grupo:</strong> Haz clic en cualquier país o grupo para revisar
                        su pareja fija, historial de marcadores y abrir repeticiones en el Laboratorio.
                      </li>
                    </ul>
                  </div>
                </div>
              </div>

              <div className="guia-card-info">
                <div className="guia-card-header">
                  <span className="guia-card-icon">💾</span>
                  <h4 className="guia-card-title">Autoguardado y Gestión de Archivos JSON</h4>
                </div>
                <div className="guia-card-body">
                  <ul>
                    <li>
                      <strong>Respaldo automático por ronda:</strong> Al completarse cada ronda del torneo se guarda un
                      snapshot JSON en el servidor (<code>backend/torneos_saves/</code>).
                    </li>
                    <li>
                      <strong>Portabilidad total:</strong> Desde el Dashboard puedes <strong>Descargar JSON</strong>{' '}
                      para respaldar tu torneo, <strong>Cargar JSON</strong> para reanudarlo exactamente donde quedó y{' '}
                      <strong>Limpiar JSONs servidor</strong> cuando desees depurar respaldos antiguos.
                    </li>
                  </ul>
                </div>
              </div>
            </div>
          )}

          {/* ====================================================
              PESTAÑA 4: MODO BOTS AVANZADOS IA
              ==================================================== */}
          {tabActiva === 'botsAvanzados' && (
            <div className="guia-seccion">
              <div className="guia-banner-intro">
                <div className="guia-banner-badge">🧠</div>
                <div className="guia-banner-content">
                  <h3>¿Qué es el Modo Bots Avanzados IA?</h3>
                  <p>
                    Es un laboratorio competitivo completamente independiente con <strong>4 niveles configurables por bot</strong>{' '}
                    (Tigre, Huracán y Halcón), memoria pública 100% honesta (solo fallas confirmadas), doctrina mejorada
                    de salida (prioridad absoluta a dobles altos en pelo <code>6-6 &gt; 5-5 &gt; 4-4</code>),{' '}
                    <strong>veto matemático de tranca</strong> (no cierra sin 100% de certeza), auditoría por
                    simulaciones Monte Carlo y consultas tácticas en caliente con <strong>Gemini</strong>.
                  </p>
                </div>
              </div>

              <div className="guia-card-info">
                <div className="guia-card-header">
                  <span className="guia-card-icon">🎚️</span>
                  <h4 className="guia-card-title">Los 4 Niveles de Inteligencia (Configurables por Asiento)</h4>
                </div>
                <div className="guia-card-body">
                  <div className="guia-grid-2">
                    <div>
                      <strong>Nivel 1 — Heurístico:</strong>
                      <p style={{ margin: '4px 0', fontSize: '13px' }}>
                        Doctrina de salida + evaluación rápida local (&lt; 5 ms) usando oxígeno, pinches confirmados y
                        descarga de puntos. Sin Monte Carlo ni Gemini.
                      </p>
                    </div>
                    <div>
                      <strong>Nivel 2 — Monte Carlo:</strong>
                      <p style={{ margin: '4px 0', fontSize: '13px' }}>
                        Simula partidas completas en backend (40 playouts por opción) respetando únicamente fallas 100%
                        confirmadas y el tamaño exacto de cada mano.
                      </p>
                    </div>
                    <div>
                      <strong>Nivel 3 — MC + Gemini:</strong>
                      <p style={{ margin: '4px 0', fontSize: '13px' }}>
                        Monte Carlo profundo (80 playouts/opción) + desempate táctico con Gemini solo cuando la brecha
                        entre las 2 mejores opciones es &lt; 8% (máx. 4 llamadas/mano, fallback automático a MC #1).
                      </p>
                    </div>
                    <div>
                      <strong>Nivel 4 — Orquestador Multi-Estrategia:</strong>
                      <p style={{ margin: '4px 0', fontSize: '13px' }}>
                        Integra 4 pasos: (1) Estadística básica de frecuencias, (2) Monte Carlo (150 playouts/opción),
                        (3) Gemini API solo ante ambigüedad real (máx. 21 llamadas/mano) y (4) Heurística Cooperativa
                        (bloqueo sobre fallas 100% confirmadas, protección al compañero y control de tantos). Decide por
                        consenso estricto (&gt;= 3 votos) o desempate compuesto MC% + Bloqueo, con ritmo visual de 4–5 s por jugada.
                      </p>
                    </div>
                  </div>
                </div>
              </div>

              <div className="guia-grid-2">
                <div className="guia-card-info">
                  <div className="guia-card-header">
                    <span className="guia-card-icon">🔍</span>
                    <h4 className="guia-card-title">Análisis y Consultas Durante la Partida</h4>
                  </div>
                  <div className="guia-card-body">
                    <ul>
                      <li>
                        <strong>👁️ Ver / Ocultar fichas de bots:</strong> Apagado por defecto (<em>Juego Limpio</em>).
                        Al activarlo ves las manos de los bots en vivo y desbloqueas auditoría/consultas completas.
                      </li>
                      <li>
                        <strong>💬 Botón Consultar (auto-pausa):</strong> Pausa la mesa y abre <strong>Preguntar Jugada</strong>{' '}
                        para auditar con Monte Carlo las jugadas hechas hasta el momento y preguntarle en caliente a
                        Gemini (ej.: <em>&ldquo;¿Por qué jugó [4|2] y no [4|4]?&rdquo;</em>).
                      </li>
                      <li>
                        <strong>🧠 Botón IA / Coach (Tecla I):</strong> Incluye 4 pestañas con auto-pausa:{' '}
                        <em>Mi Turno (Coach MC + Gemini con tu idea)</em>, <em>Decisiones</em> (con filtro anti-spoiler),{' '}
                        <em>Preguntar Jugada</em> y <em>Resumen Post-Mano</em>.
                      </li>
                      <li>
                        <strong>✨ Papelillos:</strong> Cuando aparece confeti al cierre de ronda, puedes detenerlo y
                        ocultarlo al instante con un clic.
                      </li>
                    </ul>
                  </div>
                </div>

                <div className="guia-card-info">
                  <div className="guia-card-header">
                    <span className="guia-card-icon">🎬</span>
                    <h4 className="guia-card-title">Guardado JSON, Repetición y Auditoría MC</h4>
                  </div>
                  <div className="guia-card-body">
                    <ul>
                      <li>
                        <strong>JSON automático por partida:</strong> Al cerrar cada ronda se guarda/actualiza 1 archivo
                        JSON por partida en <code>backend/bots_ia_saves/</code> (descargable, importable y limpiable).
                      </li>
                      <li>
                        <strong>Repetición &amp; Auditoría (icono 🎬):</strong> Reproductor omnisciente con las 4 manos
                        visibles, selector de rondas y controles paso a paso accesible desde la mesa, resultados o inicio.
                      </li>
                      <li>
                        <strong>Simulaciones de Auditoría MC:</strong> Reconstruye la mesa sin ver el futuro, simula
                        cada decisión no obligada y clasifica las jugadas en <em>Óptima</em>, <em>Imprecisión</em>,{' '}
                        <em>Error táctico</em> o <em>Error grave</em> con precisión por jugador.
                      </li>
                      <li>
                        <strong>Gemini en caliente en Replay:</strong> En cualquier paso puedes preguntar por qué se
                        jugó una ficha y no otra; estas consultas manuales no descuentan del tope de los bots N3/N4.
                      </li>
                    </ul>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* ====================================================
              PESTAÑA 5: MODO ENTRENAMIENTO INTERACTIVO (DOMINO TRAINER)
              ==================================================== */}
          {tabActiva === 'entrenamiento' && (
            <div className="guia-seccion">
              <div className="guia-banner-intro">
                <div className="guia-banner-badge">🎓</div>
                <div className="guia-banner-content">
                  <h3>¿Qué es el Modo Entrenamiento Interactivo (Domino Trainer)?</h3>
                  <p>
                    Es un ambiente dedicado y <strong>sin estrés</strong> diseñado para entrenar memoria de trabajo,
                    conteo de tantos (constante <code>168</code> pts), descarte de pintas, rastreo de fallas, deducción
                    lógica 100% cierta (<strong>Capa A</strong>) y lectura táctica de <strong>Cierre / Tranca</strong>{' '}
                    mientras juegas partidas reales contra <strong>3 bots avanzados Nivel 4 (N4)</strong> con manos
                    ajenas estrictamente ocultas.
                  </p>
                </div>
              </div>

              <div className="guia-grid-2">
                <div className="guia-card-info">
                  <div className="guia-card-header">
                    <span className="guia-card-icon">🧩</span>
                    <h4 className="guia-card-title">Flujo en Mesa y Modal Cero Estrés</h4>
                  </div>
                  <div className="guia-card-body">
                    <ul>
                      <li>
                        <strong>Disparo controlado:</strong> Se lanza una pregunta determinista en cada turno humano
                        (incluido cuando debes pasar), excepto en la primera ficha si eres el salidor de la mano.
                      </li>
                      <li>
                        <strong>Modal movible y minimizable:</strong> Puedes arrastrar, minimizar o cerrar la pregunta
                        para inspeccionar el tablero y volver a abrirla en cualquier momento con el botón fijo{' '}
                        <strong>Reabrir pregunta</strong>.
                      </li>
                      <li>
                        <strong>Controles estructurados (sin texto libre):</strong> Selección única, multiselección,
                        selector visual de fichas y selector de asientos. Siempre puedes <strong>Saltar</strong> sin
                        castigo y, ante cualquier fallo, pulsar <strong>Ver respuesta y explicación</strong>.
                      </li>
                      <li>
                        <strong>Colores por jugador (ON/OFF):</strong> Interruptor en mesa para colorear fichas según
                        quién las jugó durante el aprendizaje y apagarlo cuando quieras simular una mesa real.
                      </li>
                    </ul>
                  </div>
                </div>

                <div className="guia-card-info">
                  <div className="guia-card-header">
                    <span className="guia-card-icon">🎯</span>
                    <h4 className="guia-card-title">6 Ejes de Habilidad y 4 Comodines</h4>
                  </div>
                  <div className="guia-card-body">
                    <ul>
                      <li>
                        <strong>6 ejes progresivos:</strong> <em>Memoria de jugadas</em>, <em>Conteo de tantos (168)</em>,{' '}
                        <em>Conteo de pintas</em>, <em>Rastreo de fallas</em>, <em>Deducción 100% (Capa A)</em> y{' '}
                        <em>Lectura táctica y Cierre / Tranca</em> (evaluación de tranca 100% segura, ficha que cierra,
                        umbral de puntos vivos y castigo a la derecha).
                      </li>
                      <li>
                        <strong>4 comodines pedagógicos:</strong> <code>50/50</code> (descarta opciones incorrectas),{' '}
                        <code>Pista lógica</code>, <code>Lupa en mesa</code> (resalta fichas/puntas relevantes) y{' '}
                        <code>Bitácora de pases</code>.
                      </li>
                      <li>
                        <strong>Acierto puro vs. asistido:</strong> El perfil distingue tus respuestas sin comodines y
                        con colores apagados frente a las asistidas, adaptando el nivel suavemente.
                      </li>
                    </ul>
                  </div>
                </div>
              </div>

              <div className="guia-card-info">
                <div className="guia-card-header">
                  <span className="guia-card-icon">📈</span>
                  <h4 className="guia-card-title">Resumen Post-Mano, Comparativa N4 y Repetición Multi-Intento</h4>
                </div>
                <div className="guia-card-body">
                  <ul>
                    <li>
                      <strong>Configuración flexible:</strong> Elige <strong>Nivel</strong> (<em>Básico</em>,{' '}
                      <em>Intermedio</em>, <em>Avanzado</em> o <em>Adaptativo</em>), <strong>Modo Enfoque</strong>{' '}
                      (todos los ejes o práctica dirigida) y <strong>Manejo de tiempos</strong> (<em>Relajado</em> por
                      defecto, <em>Medición visible</em> o <em>Desafío cronometrado</em>).
                    </li>
                    <li>
                      <strong>Resumen Post-Mano + Comparativa N4:</strong> Al finalizar cada mano revisas tus preguntas
                      falladas/saltadas con explicación paso a paso, una <strong>comparativa táctica frente a Bot N4</strong>{' '}
                      calculada exclusivamente con información pública (sin ver las manos ocultas de los bots) y acceso
                      directo al <strong>Laboratorio de Estudio</strong>.
                    </li>
                    <li>
                      <strong>Re-entrenamiento multi-intento (JSON):</strong> Tu perfil y tus partidas se guardan en{' '}
                      <code>backend/entrenamiento_saves/</code>. Desde el <strong>Panel de Progreso</strong> puedes
                      exportar, importar, limpiar archivos y <strong>repetir exactamente las mismas manos</strong> en
                      nuevos intentos (<code>#2, #3...</code>) para medir tu mejora real en precisión, pureza y velocidad.
                    </li>
                  </ul>
                </div>
              </div>
            </div>
          )}

          {/* ====================================================
              PESTAÑA 6: REGLAS Y PUNTUACIÓN
              ==================================================== */}
          {tabActiva === 'reglas' && (
            <div className="guia-seccion">
              <div className="guia-banner-intro">
                <div className="guia-banner-badge">🎯</div>
                <div className="guia-banner-content">
                  <h3>Reglas Oficiales del Dominó Tradicional</h3>
                  <p>
                    Se juega con el juego clásico de <strong>28 fichas (Doble-Seis)</strong>, numeradas del 0 al 6
                    (7 fichas exactas por cada pinta). Participan 4 jugadores organizados en 2 parejas enfrentadas y
                    se reparten 7 fichas por jugador.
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
                    <h4 className="guia-card-title">Mecánica de Turnos y Colocación</h4>
                  </div>
                  <div className="guia-card-body">
                    <ul>
                      <li>
                        <strong>Sentido de juego:</strong> El turno gira en sentido antihorario (hacia la derecha).
                      </li>
                      <li>
                        <strong>Ficha válida:</strong> Debe coincidir con el número de alguno de los dos extremos abiertos.
                      </li>
                      <li>
                        <strong>Prohibido doble sobre doble:</strong> No se permite colocar un doble pegado directamente
                        a otro doble en el mismo extremo.
                      </li>
                      <li>
                        <strong>El Paso:</strong> Si no tienes ninguna jugada legal, debes pasar; esto confirma
                        públicamente tu falla en ambas puntas abiertas.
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
              PESTAÑA 6: GLOSARIO DE VENTANAS Y MODALES
              ==================================================== */}
          {tabActiva === 'ventanas' && (
            <div className="guia-seccion">
              <div className="guia-banner-intro">
                <div className="guia-banner-badge">🖼️</div>
                <div className="guia-banner-content">
                  <h3>Glosario de Pantallas, Modales y Herramientas</h3>
                  <p>
                    Conoce cada ventana que compone las modalidades de Domino WLOPERA y cómo acceder a ella:
                  </p>
                </div>
              </div>

              <div className="guia-glosario-grid">
                <div className="guia-glosario-card">
                  <div className="guia-glosario-head">
                    <span className="guia-glosario-badge">🔐</span>
                    <h5 className="guia-glosario-nombre">Acceso a Estudio / Torneos / Bots IA</h5>
                  </div>
                  <p className="guia-glosario-desc">
                    Solicita tu nombre y la clave configurada en el servidor para habilitar las modalidades
                    de entrenamiento, campeonato internacional y Bots Avanzados IA.
                  </p>
                </div>

                <div className="guia-glosario-card verde">
                  <div className="guia-glosario-head">
                    <span className="guia-glosario-badge">🚪</span>
                    <h5 className="guia-glosario-nombre">Lobby, Mapa de Desalojo y Ayuda Red</h5>
                  </div>
                  <p className="guia-glosario-desc">
                    En Red Local permite elegir asiento, invitar por enlace y consultar durante tu turno la{' '}
                    <strong>Tabla de Ayuda Estratégica</strong> (fallas y pintas públicas).
                  </p>
                </div>

                <div className="guia-glosario-card dorado">
                  <div className="guia-glosario-head">
                    <span className="guia-glosario-badge">🏆</span>
                    <h5 className="guia-glosario-nombre">Dashboard y Modales de Torneo</h5>
                  </div>
                  <p className="guia-glosario-desc">
                    Gestiona las 16 selecciones (Fases 1, 2 y Mesa Final), tablas, desempates, simulaciones en lote,
                    detalle de equipos/grupos y carga/descarga/limpieza de JSONs.
                  </p>
                  <span className="guia-glosario-atajo">Tarjeta Torneos</span>
                </div>

                <div className="guia-glosario-card morado">
                  <div className="guia-glosario-head">
                    <span className="guia-glosario-badge">🧠</span>
                    <h5 className="guia-glosario-nombre">Analizador IA &amp; Coach (Bots IA)</h5>
                  </div>
                  <p className="guia-glosario-desc">
                    Pausa automáticamente la partida y ofrece 4 pestañas: Coach MC + Gemini, Decisiones (anti-spoiler),
                    Auditoría MC + Preguntar Jugada en vivo y Resumen Post-Mano.
                  </p>
                  <span className="guia-glosario-atajo">Tecla I, botón 🧠 IA o 💬 Consultar</span>
                </div>

                <div className="guia-glosario-card">
                  <div className="guia-glosario-head">
                    <span className="guia-glosario-badge">🎬</span>
                    <h5 className="guia-glosario-nombre">Repetición &amp; Auditoría Bots IA</h5>
                  </div>
                  <p className="guia-glosario-desc">
                    Visor paso a paso con 4 manos descubiertas, gestor de partidas JSON, simulador de auditoría Monte
                    Carlo por turno y consultas en caliente a Gemini sobre cualquier jugada.
                  </p>
                  <span className="guia-glosario-atajo">Icono 🎬 en Bots IA / Resultados</span>
                </div>

                <div className="guia-glosario-card dorado">
                  <div className="guia-glosario-head">
                    <span className="guia-glosario-badge">🀄</span>
                    <h5 className="guia-glosario-nombre">Reparto Inicial y Panel MORF (Estudio)</h5>
                  </div>
                  <p className="guia-glosario-desc">
                    Muestra o carga repartos JSON (Tecla M) y despliega el Panel de Estudio con conteo de pintas y
                    deducciones cognitivas MORF (Tecla P).
                  </p>
                  <span className="guia-glosario-atajo">Teclas M y P</span>
                </div>

                <div className="guia-glosario-card">
                  <div className="guia-glosario-head">
                    <span className="guia-glosario-badge">📽️</span>
                    <h5 className="guia-glosario-nombre">Laboratorio de Estudio (Replay)</h5>
                  </div>
                  <p className="guia-glosario-desc">
                    Reproductor determinista para Estudio, Red Local (sincronizado) y partidos de Torneo con zoom,
                    velocidades 1x/2x/3x e importación/exportación JSON.
                  </p>
                  <span className="guia-glosario-atajo">Botón 🎬 Analizar en Laboratorio</span>
                </div>

                <div className="guia-glosario-card verde">
                  <div className="guia-glosario-head">
                    <span className="guia-glosario-badge">🏁</span>
                    <h5 className="guia-glosario-nombre">Resultados de Ronda y Campeón</h5>
                  </div>
                  <p className="guia-glosario-desc">
                    Muestra el desglose por ronda, puntos acumulados a 100 pts, acceso al Laboratorio de repetición
                    y la celebración de Campeón (o Zapatero) con confeti.
                  </p>
                  <span className="guia-glosario-atajo">Tecla R o icono 🏆</span>
                </div>

                <div className="guia-glosario-card verde">
                  <div className="guia-glosario-head">
                    <span className="guia-glosario-badge">🎓</span>
                    <h5 className="guia-glosario-nombre">Entrenamiento Interactivo (Domino Trainer)</h5>
                  </div>
                  <p className="guia-glosario-desc">
                    Incluye configuración sin estrés, modal movible/minimizable de preguntas con 4 comodines,
                    resumen post-mano con comparativa táctica N4 y Panel de Progreso con repetición multi-intento JSON.
                  </p>
                  <span className="guia-glosario-atajo">Tarjeta Entrenamiento</span>
                </div>

                <div className="guia-glosario-card rojo">
                  <div className="guia-glosario-head">
                    <span className="guia-glosario-badge">💻</span>
                    <h5 className="guia-glosario-nombre">Ajustes y Consola Dev (Estudio)</h5>
                  </div>
                  <p className="guia-glosario-desc">
                    Configura voces, velocidad de bots y analistas (Tecla O) o inspecciona trazas y comandos internos
                    en la Consola de Desarrollo (Tecla C).
                  </p>
                  <span className="guia-glosario-atajo">Teclas O y C</span>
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
      </div>
    </div>
  );
};

export default GuiaJuegoModal;
