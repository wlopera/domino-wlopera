# Especificación de los Módulos Actuales (`archivos.md`) — Dominó WLOPERA v2

> **Propósito:** Inventario técnico exacto 1 a 1 de los archivos activos del repositorio `c:\2026\domino-wlopera` tras la consolidación v2 y la limpieza de archivos obsoletos.

**Niveles de criticidad:** **Caja Negra** (reglas puras) · **Bot Engine** (IA N1–N5 y auditoría) · **Seguridad / SQLite** (Zero Trust, invitaciones, `GeminiGuard`, Kill Switch) · **Red / Transporte** · **Torneo IA** · **UI Compartida / Modo** · **Config / Test**.

---

## 1. Raíz, Documentación y Skills

| Ruta | Tipo | Propósito |
| :--- | :--- | :--- |
| `AGENTS.md` | Gobernanza | Directrices compactas cargadas automáticamente en cada sesión |
| `GEMINI.md` | Gobernanza | Punto de entrada rápido para agentes Gemini |
| `rules.md` | Gobernanza | Constitución técnica e invariantes inviolables v2 |
| `agente.md` | Gobernanza | Roles multi-agente, matriz RACI y protocolo QA v2 |
| `antigravity.md` | Gobernanza | Plano maestro v2 (flujos, contratos REST/Socket, UI/vuelo) |
| `archivos.md` | Gobernanza | Este inventario verificado 1 a 1 |
| `run.bat` | Operación | Script Windows para levantar backend (`:3001`) y dev frontend (`:5173`) |
| `plan/resumen.md` | Plan Vivo | Requerimiento actual y resumen ejecutivo de lo desarrollado |
| `plan/GEMINI_WEB_CONTEXTO.md` | Referencia | Contexto compacto y completo diseñado para pasar a Gemini Web |
| `plan/guia.md` | Operación | Guía de trabajo por fases y prompts para optimizar tokens |
| `plan/domino_v2_aprobada.md` | Referencia | Especificación v2 aprobada e implementada (7/7 etapas) |
| `plan/bots_nivel_5.md` | Plan Vivo | Especificación aprobada, decisiones técnicas y plan de 5 fases del Nivel 5 (`N5`) de bots (completado) |
| `plan/bots_niveles_6_y_7.md` | Plan Vivo | Especificación aprobada, decisiones técnicas y plan de 6 fases para niveles `N6` (Leyenda) y `N7` (Dios — Rayos X) |
| `plan/bot_mejoras_tutor.md` | Plan Vivo | Especificación aprobada y fases para selector por partida de pensada (`+`) en `N4–N7` (default `OFF`) y Modal minimalista "Tutor de Partida IA" estilo ajedrez |
| `plan/seleccion_nivel_de_bots.md` | Diseño | Especificación de selección uniforme de nivel de bots por mesa |
| `docs/CLOUDFLARE_TUNNEL.md` | Operación | Guía paso a paso para exponer `:3001` con `cloudflared` |
| `docs/archivo/*.md` | Archivo | 13 specs históricos/cerrados + `docs/archivo/templates/*.md` (4 plantillas v1) |
| `.agents/skills/*/SKILL.md` | Skills (7) | `backend-surgical-change`, `bots-avanzados-engine`, `engine-mathematics`, `frontend-ui-geometry`, `mode-isolation-audit`, `torneo-ia-orchestrator`, `v2-security-invites` |
| `torneos/*.json` | Datos usuario | 2 snapshots exportados de Torneo Bots IA |

---

## 2. Backend (`backend/`)

### 2.1 Entrypoint, Config y Core Puro

| Archivo | Criticidad | Propósito |
| :--- | :--- | :--- |
| `backend/server.js` | Red / Seguridad | Servidor unificado `:3001`: Express 5 + Socket.IO v4 + `frontend/dist`, SQLite WAL, 6 capas de seguridad, JWT obligatorio y ruteo de los 5 canales |
| `backend/package.json` | Config | Dependencias CommonJS y script `test` con las 10 suites v2 |
| `backend/.env.example` | Config | Plantilla v2 de variables de entorno (Auth, SQLite/Admin, Claves, Gemini, Túnel, Telegram) |
| `backend/core/reglasDomino.js` | **Caja Negra** | Motor puro de reglas del Dominó Venezolano (mazo, validez, doble-6, equilibrio de extremos, inventario lineal `doble=1`, `168` pts, re-barajado 4-dobles, cierres y `WIN_SCORE=100`) |

### 2.2 Base de Datos, Servicios y Rutas v2

| Archivo | Criticidad | Propósito |
| :--- | :--- | :--- |
| `backend/db/sqlite.js` | Seguridad / SQLite | Driver nativo **`node:sqlite`** (`DatabaseSync`) en modo WAL (`backend/data/domino_v2.db`); tablas `users`, `invites`, `match_attempts`, `blocked_ips`, `security_events`, `app_settings` |
| `backend/data/domino_v2.db` | Datos runtime | Base SQLite WAL local (excluir de pruebas destructivas) |
| `backend/services/authService.js` | Seguridad / Auth | Seed `SUPER_ADMIN` (`.env`), hash `scrypt` para `ADMIN`, CRUD de usuarios, JWT HS256 con `role` y middlewares HTTP/Socket |
| `backend/services/inviteService.js` | Invitaciones | Tokens `48 hex`, defaults `5` usos / `4h`, sanitización de apodo (`<= 20`), consumo atómico SQLite, registro de intentos y depuración |
| `backend/services/geminiGuard.js` | Cuota IA | Cupo rotativo de `2` plazas `GUEST` simultáneas, promoción automática FIFO, corte global `HTTP 429` y toggle manual `SUPER_ADMIN` |
| `backend/services/securityService.js` | Seguridad | `trust proxy` (`CF-Connecting-IP`/`X-Forwarded-For`), `blocked_ips`, cabeceras HTTP, CORS estricto, tope `16` sockets, anti-flood, alertas en vivo y Kill Switch en 2 niveles |
| `backend/routes/rutasAuth.js` | Red / Auth | `/api/auth`: `GET /public-status`, `POST /login`, `GET /me`, `POST /logout` |
| `backend/routes/rutasInvitaciones.js` | Red / Guest | `/api/invite`: `GET /validar/:token`, `POST /ingresar`, `POST /iniciar-partida`, `POST /crear`, `GET /listar` |
| `backend/routes/rutasAdmin.js` | Red / Admin | `/api/admin` (`SUPER_ADMIN`): `/overview`, CRUD `/invites`, CRUD `/users`, `/gemini`, `/security/status`, `/blocked-ips`, `/security-events`, `/db/purge`, `/kill-switch` |

### 2.3 Multijugador en Red (`backend/network/`)

| Archivo | Criticidad | Propósito |
| :--- | :--- | :--- |
| `backend/network/identidad.js` | Red / Transporte | Emisión JWT HS256 (`POST /api/token`, `12h`), normalización de nombre (`MAX_NOMBRE=25`) y middleware `autenticarSocket` v2 |
| `backend/network/salas.js` | Red / Transporte | Gestión en memoria de salas (`EN_ESPERA`/`INICIADA`/`FINALIZADA`), sillas `0..3`, nivel uniforme `N1–N5` (default `N5`), tickets de invitación/reconexión, desalojo y destrucción limpia |
| `backend/network/sesionJuego.js` | Red / Transporte | Sesión aislada por sala con **reemplazo 100% por Bot Avanzado de nivel uniforme `N1–N5` (default `N5`)** (`BotDecisionService` + `MemoriaPublica` por sala/mano, sin consumir plazas Gemini `GUEST`), ritmo `N5+`, señal pública mínima `senalRapidaEvento` y enmascaramiento estricto |

### 2.4 Motor de Bots Avanzados y Guest VIP (`backend/bot-engine/`)

| Archivo | Criticidad | Propósito |
| :--- | :--- | :--- |
| `backend/bot-engine/config/bots_avanzados_config.json` | Config | Defaults de niveles `N1–N5`, nivel uniforme default `5`, playouts (`40`/`80`/`150`), timeouts, umbrales Gemini (`8%` N3 / `10%` N4–N5), Solver (`<= 7`), creencias Capa B (incl. factores `N5+`), pesos de fase `N4`/`N5` y ritmos `4–5 s` / `N5+` (`2–4 s` rápida, `5–7 s` normal) |
| `backend/bot-engine/protocoloSenalRapida.js` | Bot Engine | Compuerta estricta `N5+`, 3 reglas deterministas de `+` (dobles = `1`), normalización de nivel uniforme `N1–N5`, ritmo `2–4 s` / `5–7 s` y constructor de payload público mínimo `senalRapidaEvento` |
| `backend/bot-engine/memoriaPublica.js` | Bot Engine | Notario público en memoria por sesión/partido en formato nativo `{ left, right }` con registro de señal pública `+` exclusiva `N5+` |
| `backend/bot-engine/modeloCreencias.js` | Bot Engine | Inferencia en 2 capas: Capa A (100% certeza, incl. falla garantizada por `+` en `N5+`) y Capa B (probabilidades puras del tablero, incl. fuerza/retención `+` en `N5+`, nunca tiempos humanos) |
| `backend/bot-engine/contextoBot.js` | Bot Engine | Cruce privado (`memoriaPublica` + mano): `oxigenoOculto`, `rolMano`, `alertaRivalUnaFicha`, deduplicación de espejos y veto de tranca 100% |
| `backend/bot-engine/reglasSalida.js` | Bot Engine | Doctrina de salida libre venezolana (prioridad `6-6 > 5-5 > 4-4`) |
| `backend/bot-engine/heuristicaNivel1.js` | Bot Engine | Evaluador rápido `< 5 ms` para N1, fallback y política rápida de playouts |
| `backend/bot-engine/determinizador.js` | Bot Engine | Determinizador con restricciones Capa A, pesos Capa B y tope `50` reintentos |
| `backend/bot-engine/monteCarlo.js` | Bot Engine | Simulador MC acotado (`<= 60` turnos/playout, lotes con `setImmediate`) |
| `backend/bot-engine/solverFinales.js` | Bot Engine | Detector `0 ms` de auto-dominó en 2 fichas + Solver Exacto Double-Dummy Alpha-Beta (`<= 7` ocultas) |
| `backend/bot-engine/geminiStrategist.js` | Bot Engine | Cliente Gemini `v1beta` independiente de MC (`N3`, `N4`, Coach, Resumen Post-Mano y preguntas en caliente) |
| `backend/bot-engine/evaluadorNivel4.js` | Bot Engine | Paso 1 (estadística básica) y Paso 4 (heurística cooperativa sobre Capa A) exclusivos de N4 (reutilizados por N5) |
| `backend/bot-engine/orquestadorNivel4.js` | Bot Engine | Orquestador N4: consenso `>= 3` votos o Utilidad Normalizada por Fase (`inicio`/`desarrollo`/`final`) |
| `backend/bot-engine/evaluadorNivel5.js` | Bot Engine | Pilares tácticos exclusivos `N5+`: lectura relativa de mano, horizonte 2-ply (rival + pareja) y planificación proactiva de tranca |
| `backend/bot-engine/orquestadorNivel5.js` | Bot Engine | Orquestador acumulativo `N5 ⊃ N4`: Pasos 1, 2 (Solver/MC), 4, Paso 5 local (`evaluadorNivel5`), Paso 3 Gemini `N5` independiente y matriz final con peso `n5` |
| `backend/bot-engine/botDecisionService.js` | Bot Engine | Fachada agnóstica (`getMove`, `evaluarTurnoHumanoMC`, telemetría) reutilizada por los 4 contextos en ruta acumulativa `N1–N5` con nivel uniforme por mesa |
| `backend/bot-engine/persistenciaBots.js` | Bot Engine | Persistencia de partidas completas (1 JSON por partida) en `backend/bots_ia_saves/` con sanitización de IDs y persistencia de `+` para replay solo en `N5+` |
| `backend/bot-engine/auditorPartida.js` | Bot Engine | Reconstructor determinista y auditor Monte Carlo post-ronda (`setImmediate`, sin ver el futuro, reconstruyendo señales `+` en `N5+`) |
| `backend/bot-engine/sesionBotsAvanzados.js` | Red / Bots IA | Sesión aislada Admin (selector uniforme `N1–N5`, ritmo `4–5 s` / `N5+` `2–4 s` y `5–7 s`, señal pública mínima `senalRapidaEvento`, pausa/reanudación, anti-spoiler, persistencia y auditoría) |
| `backend/bot-engine/rutasBotsAvanzados.js` | Red / Bots IA | Router `/api/bots-ia/*` (11 endpoints) y handlers Socket.IO `bots_ia_*` |
| `backend/bot-engine/sesionGuest.js` | Red / Guest | Sesión aislada `GUEST` (1 humano vs 3 bots con nivel uniforme `N1–N5` default `N5`, ritmo `N5+`, `senalRapidaEvento`, enlace `GeminiGuard`, gracia de reconexión `5 min`, actualización `match_attempts`) |
| `backend/bots_ia_saves/*.json` | Persistencia | Partidas guardadas del modo Bots Avanzados |

> **Nota (extensiones planificadas):**
> - Niveles `N6–N7` (`plan/bots_niveles_6_y_7.md`): módulos `evaluadorNivel6.js`, `orquestadorNivel6.js`, `evaluadorNivel7.js`, extensión de `solverFinales.js`, catálogo compartido y suite `backend/test/bots_niveles_6_7.js`.
> - Selector de pensada (`+`) `N4–N7` y Modal "Tutor de Partida IA" (`plan/bot_mejoras_tutor.md`): extensión de `protocoloSenalRapida.js`, `auditorPartida.js`, endpoint `POST /api/bots-ia/tutor-explicacion` y componente `frontend/src/components/botsAvanzados/TutorPartidaModal.jsx`.

### 2.5 Torneo Bots IA (`backend/torneo-ia/`)

| Archivo | Criticidad | Propósito |
| :--- | :--- | :--- |
| `backend/torneo-ia/config/torneo_ia_config.json` | Config | Defaults: `tipoTorneo: "BOTS_AVANZADOS"`, meta `100` pts, `nivelVivoPorDefecto: "N5"`, `nivelesPermitidosVivo: ["N1".."N5"]`, `BOTS_HEADLESS` en `N1` y cupos Gemini |
| `backend/torneo-ia/data/initial_teams.json` | Config | Equipo base Venezuela (humano + bot fijos) |
| `backend/torneo-ia/data/fallback_teams.json` | Config | Respaldo local de 15 selecciones × 2 bots |
| `backend/torneo-ia/equiposService.js` | Torneo IA | Generación de 16×2 equipos vía Gemini con fallback determinista |
| `backend/torneo-ia/persistenciaService.js` | Torneo IA | Snapshots por ronda en `backend/torneos_ia_saves/` y validación estricta de `tipoTorneo` |
| `backend/torneo-ia/torneoEngine.js` | Torneo IA | Máquina de estados: 3 fases Round Robin ida y vuelta, bloqueo de rondas y desempates Ronda 7 |
| `backend/torneo-ia/runnerHeadlessIA.js` | Torneo IA | Simulador secuencial `BOTS_HEADLESS` (`N1`, `0 ms`, sin Gemini, `setImmediate`) |
| `backend/torneo-ia/sesionTorneoIA.js` | Red / Torneo IA | Sesiones en vivo `BOTS_VISIBLE` y `HUMAN_VS_BOTS` con selector uniforme `N1–N5` (default `N5`, ritmo `N5+`, `senalRapidaEvento`, `21` Gemini/mano y enmascaramiento en `HUMAN_VS_BOTS`) |
| `backend/torneo-ia/rutasTorneoIA.js` | Red / Torneo IA | Router `/api/torneo-ia/*` y handlers Socket.IO `torneo_ia_*` |
| `backend/torneos_ia_saves/*.json` | Persistencia | Autoguardados de cierre de ronda de Torneo Bots IA |

### 2.6 Suites de Prueba (`backend/test/` — 10 suites)

| Archivo | Cobertura |
| :--- | :--- |
| `backend/test/core_reglas.js` | Invariantes de `backend/core/reglasDomino.js` |
| `backend/test/bot_engine.js` | Memoria, creencias, Solver Exacto, MC, N1–N4, `persistenciaBots` y `auditorPartida` |
| `backend/test/bots_nivel_5.js` | Protocolo `+`, creencias Capa A/B `N5+`, evaluador/orquestador `N5`, integración en los 4 canales, ritmo compensado, persistencia/auditoría `+` y `GeminiGuard` |
| `backend/test/torneo_ia_engine.js` | Fixture 6 rondas, bloqueo, desempates, saves y headless `N1` |
| `backend/test/multijugador_n4.js` | Partida completa, reemplazo `N4` al desconectar y enmascaramiento |
| `backend/test/sqlite_invites.js` | Ciclo SQLite WAL, concurrencia atómica `5/5`, expiración `4h`, revocación y sanitización |
| `backend/test/guest_session.js` | Enmascaramiento `GUEST`, reconexión sin doble cobro, timeout `5 min` y bloqueo de rutas |
| `backend/test/gemini_guard.js` | 5 mesas simultáneas, 2 plazas rotativas, promoción FIFO y corte `HTTP 429` |
| `backend/test/security_layers.js` | `io.use`, socket #17 rechazado, `blocked_ips`, payload gigante, anti-flood y Kill Switch |
| `backend/test/e2e_admin_panel.js` | CRUD `SUPER_ADMIN`, depuración SQLite, toggle Gemini y alertas |

---

## 3. Frontend (`frontend/`)

### 3.1 Build, Entradas y Contextos

| Archivo | Propósito |
| :--- | :--- |
| `frontend/vite.config.js`, `frontend/.oxlintrc.json`, `frontend/index.html`, `frontend/package.json` | Configuración Vite 8, Oxlint, HTML PWA y dependencias React 19 |
| `frontend/src/main.jsx` | Montaje `<StrictMode><App /></StrictMode>` y parches contra traductores automáticos |
| `frontend/src/App.jsx` / `App.css` / `index.css` | Enrutador Zero Trust por estado (`AccesoRestringido`, `?salaId=&ticket=`, `?invite=`, `Inicio`, `bots_ia`, `red`, `torneo_ia`, `super_admin`) |
| `frontend/src/context/AuthContext.jsx` | JWT v2 (`SUPER_ADMIN`/`ADMIN`/`GUEST`), detección `?invite=`, monitor `SUPER_ADMIN_MONITOR`, alertas y Kill Switch |
| `frontend/src/context/BotsAvanzadosContext.jsx` | Estado, REST `/api/bots-ia/*` y Socket.IO `bots_ia_*` (Coach, auditoría, replay, consultas Gemini) |
| `frontend/src/context/NetworkContext.jsx` | JWT Red Local, Socket.IO `HUMANO`, ciclo de salas, tickets y reconexión |
| `frontend/src/context/TorneoIAContext.jsx` | Estado, REST `/api/torneo-ia/*`, Socket.IO `torneo_ia_*`, import/export y limpieza de saves |

### 3.2 Componentes Compartidos (`frontend/src/components/`)

| Archivo (+ CSS) | Propósito |
| :--- | :--- |
| `Inicio.jsx` | Selector de 3 modos (`Bots Avanzados`, `Multijugador`, `Torneo Bots IA`), modal de clave y botón `Panel Super Admin` |
| `ResponsiveStage.jsx` | Lienzo lógico `1440×820`, factor `--k` y rotación automática `90°` en móvil vertical |
| `Table.jsx` / `Table.css` | Tablero vía `calculateLayout`, zoom/pan (`1.10x–3.60x`), 2 clics estrictos en `.interactive-rect`, ocultamiento temporal durante vuelo y portal `FichaVoladoraOverlay` |
| `PlayerHand.jsx` / `PlayerHand.css` | Atril fijo de 7 ranuras, `estaJugando`, `turno-activo` (`#00ff66` `5px` + `#111b27`), `en-espera`, `esAsientoInteractivo`, cursor estricto, 2 clics (sin Smart Tap), `data-player-id`/`data-tile-key` y destello temporal `~2.8 s` en nombre del bot `N5+` vía fachada `game` (`0px` shift, secuencia monotónica, sin ayudas humanas) |
| `Tile.jsx` / `Tile.css` | Ficha pura (`cursor: default` base, `es-jugable` y colores por jugador) |
| `FichaVoladoraOverlay.jsx` / `FichaVoladoraOverlay.css` | Clon volador montado por `createPortal` dentro de `.responsive-stage` (`transform` + `opacity`, respeta `prefers-reduced-motion`) |
| `BarraColocar.jsx` / `BarraColocar.css` | Controles de colocación/paso en móvil y táctil |
| `BarajandoOverlay.jsx` / `BarajandoOverlay.css` | Animación de barajado y reparto de 28 fichas |
| `RoundResultsModal.jsx` / `RoundResultsModal.css` | Resultados de ronda y acumulado a `100` pts |
| `ChampionModal.jsx` / `ChampionModal.css` | Celebración de campeón / zapatero |
| `ConfettiOverlay.jsx` | Confeti en Canvas 2D por portal en `document.body` |
| `GuiaJuegoModal.jsx` / `GuiaJuegoModal.css` | Manual interactivo de 3 pestañas (`botsAvanzados`, `red`, `torneoIA`) |
| `ErrorBoundary.jsx` | Captura de errores React con botón de reintento |

### 3.3 Componentes por Modo

| Carpeta | Archivos | Propósito |
| :--- | :--- | :--- |
| `components/botsAvanzados/` | `BotsAvanzadosConfigModal.jsx`, `BotsAvanzadosGame.jsx`, `AnalizadorIAModal.jsx`, `ConsultorJugadaGemini.jsx`, `botsAvanzados.css` | Selector uniforme `N1–N5`, mesa fachada (con `senalRapidaEvento`), Modal Analizador IA (Coach MC/Solver/Gemini, historial anti-spoiler, auditoría MC post-ronda, Resumen Post-Mano) y consultor en caliente |
| `components/network/` | `MenuAcceso.jsx`, `PanelPartidas.jsx`, `MapaDesalojo.jsx`, `MesaEspera.jsx`, `NetworkGame.jsx`, `network.css` | Acceso/invitación pública por ticket, selector uniforme `N1–N5` (default `N5`), listado de salas, selección de silla, sala de espera y mesa fachada (con `senalRapidaEvento`) |
| `components/torneoIA/` | `TorneoIADashboard.jsx`, `TorneoIAGame.jsx`, `EquipoIAModal.jsx`, `GrupoIAModal.jsx`, `torneoIA.css` | Dashboard de 3 fases con selector uniforme `N1–N5` (default `N5` en vivo), mesa fachada (con `senalRapidaEvento`), modales de equipo/grupo y control local de confeti |
| `components/v2/` | `AccesoRestringido.jsx`, `InvitacionGuestView.jsx`, `GuestBotsGame.jsx`, `SuperAdminPanel.jsx`, `AlertaSeguridadModal.jsx`, `v2.css` | Zero Trust, onboarding VIP (`5/5`, `4h`, selector uniforme `N1–N5` default `N5` en `InvitacionGuestView.jsx`), mesa `GUEST` ultra-limpia (`GeminiGuard`, `senalRapidaEvento`, sin controles extra), Panel Super Admin y modal de alertas en vivo |

### 3.4 Hooks, Utilidades y Config

| Archivo | Propósito |
| :--- | :--- |
| `hooks/useVueloFicha.js` | Ciclo de vida del vuelo (`delta === 1`), ocultamiento temporal, aterrizaje hacia audio y cancelación por interrupciones |
| `hooks/useSonidosJuego.js` | Coordina `golpe` al aterrizaje del vuelo (`delta === 1`), `pase` y MP3 |
| `hooks/useBarajando.js` | Temporización de la animación de barajado/reparto |
| `hooks/useEsc.js`, `hooks/useMovil.js` | Cierre por `Escape` y detección móvil/táctil/`visualViewport` |
| `utils/geometryUtils.js` | Motor geométrico de 8 fases (`84×42px`, `FICHA_GAP=1.5px`) + `projectNext` |
| `utils/geometryRegression.mjs` | Suite CLI de regresión geométrica sobre tableros sintéticos |
| `utils/vueloCoordenadas.js` | Proyección pura de origen/destino al espacio lógico `1440×820` |
| `utils/audioEngine.js` | Web Audio (`masterGain`) + MP3 con `audio.muted` (corrige OFF→ON) |
| `utils/backendUrl.js` | Resolución de `VITE_BACKEND_URL` o mismo origen/puerto `:3001` |
| `utils/devColors.js`, `utils/nombre.js`, `utils/pantallaCompleta.js` | Colores por jugador, normalización CamelCase (`MAX_NOMBRE=25`), Fullscreen y orientación |
| `config/config.json` | Versión de la app (`"1.101026-9"`) |
