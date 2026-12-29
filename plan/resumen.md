# Resumen Ejecutivo del Proyecto (`plan/resumen.md`) — Dominó WLOPERA v2

> **Versión:** `1.101026-9` (Arquitectura v2 implementada)  
> **Tipo de proyecto:** Plataforma web unificada de dominó venezolano (doble-6 por parejas, 4 asientos, equipos `{0, 2}` vs `{1, 3}`, partidas a `100` puntos).  
> **Despliegue:** Proceso único en `:3001` (API REST + Socket.IO v4 + `frontend/dist`) listo para exposición bajo demanda vía HTTPS con **Cloudflare Tunnel**.

---

## 1. Requerimiento Actual

### 1.1 Consolidación v2 (3 Modos 100% Bots Avanzados + Canal VIP)
1. **Unificación en un solo servidor (`:3001`):** eliminar los módulos clásicos heredados de v1 (Modo Estudio, motores clásicos `game-engine`/`analysis-engine`/`knowledge-engine`/`statistics-engine`, `rule_*.json`, MORF/MIV, Torneo Clásico, Análisis de Bots, Entrenamiento Interactivo y `LaboratorioEstudio`) y conservar exclusivamente **3 modos impulsados por Bots Avanzados (`N1–N4`)**:
   - **Bots Avanzados (`N1–N4`)** con Analizador IA, Coach, auditoría Monte Carlo post-ronda, consultas en caliente a Gemini y persistencia por partida.
   - **Multijugador en Red (`N4`)** donde toda silla vacía o jugador desconectado es asumida automáticamente por Bot Avanzado `N4`, con soporte de invitación directa a sala por ticket URL.
   - **Torneo Mundial Bots IA (`torneo-ia`)** de 16 selecciones × 2 jugadores en 3 fases Round Robin ida y vuelta a `100` pts (`N1` headless, `N2` visible, `N4` humano).
2. **Core puro desacoplado (`backend/core/reglasDomino.js`):** extraer las reglas del Dominó Venezolano sin dependencias hacia motores antiguos ni frameworks.
3. **Acceso Zero Trust (3 roles) e Invitaciones VIP en SQLite WAL:**
   - `SUPER_ADMIN` único (`.env`), `ADMIN` (`scrypt` en SQLite) y `GUEST` (sin contraseña, únicamente vía `?invite=<token_48_hex>`).
   - Cupo por defecto **`5` partidas completas a `100` pts**, expiración **`4 horas`**, consumo atómico solo al iniciar partida y **gracia de reconexión de `5 minutos`** (`ABANDONED_TIMEOUT` / `ABANDONED`).
4. **Control de cuota `GeminiGuard`:** cupo rotativo de máximo **`2` mesas `GUEST` simultáneas** con Gemini; mesas excedentes corren `N4` local con aviso y promoción automática al liberarse plaza `< 2`; corte global ante `HTTP 429` / `RESOURCE_EXHAUSTED` + alerta en vivo.
5. **Seguridad Activa en 6 capas + Kill Switch en 2 niveles:**
   - Raíz Zero Trust sin Socket.IO, `io.use` con JWT obligatorio y tope global de `16` sockets, `trust proxy` (`CF-Connecting-IP`/`X-Forwarded-For`) + blacklist automática `blocked_ips`, cabeceras HTTP/CORS/payload/anti-flood, Modal de Alerta en vivo al `SUPER_ADMIN`, Kill Switch **Nivel A** (`lock_public`, mantiene vivo solo al `SUPER_ADMIN`) y **Nivel B** (`shutdown`, cierre limpio de SQLite y proceso).
   - Panel completo `SUPER_ADMIN` (invitaciones, auditoría de intentos, usuarios Admin, `blocked_ips`, `security_events`, depuración SQLite, switch Gemini y Kill Switch).

### 1.2 Experiencia de Mesa Web y Móvil (`ResponsiveStage 1440×820`)
- **Jerarquía visual de turnos y cursor estricto:** atril activo resaltado (`#00ff66` `5px` sin *layout shift* + `#111b27`), 3 asientos en espera atenuados (`opacity: 0.58`), `cursor: pointer` exclusivamente sobre fichas propias jugables en turno y sobre zonas válidas de mesa con ficha seleccionada.
- **Interacción en 2 clics estrictos (sin Smart Tap):** clic 1 selecciona la ficha (re-clic deselecciona), clic 2 sobre el rectángulo proyectado en mesa confirma la jugada (incluso en salida vacía o punta única).
- **Vuelo animado de ficha y audio confiable:** clon volador montado por portal dentro de `.responsive-stage` (`1440×820`), disparo exclusivo en `board.length === prev + 1` (`delta === 1`), ocultamiento temporal `opacity: 0` en destino (~300–350 ms), sonido `golpe` sincronizado al aterrizaje y corrección de alternancia Sonido `OFF → ON` sin perder pistas activas.

---

## 2. Lo Desarrollado y Verificado

### 2.1 Backend (`backend/`)
- **Servidor unificado ([server.js](../backend/server.js)):** Express 5 + Socket.IO v4 + `frontend/dist` en `:3001`, con 5 canales aislados (`BOTS_IA`, `HUMANO`, `TORNEO_IA`, `GUEST`, `SUPER_ADMIN_MONITOR`).
- **Core puro ([reglasDomino.js](../backend/core/reglasDomino.js)):** constantes (`WIN_SCORE=100`, `TOTAL_FICHAS_POR_PINTA=7`, `TOTAL_PIPS_MAZO=168`, `MAX_REBARAJADOS_DOBLES=1`), validez legal, prohibición doble sobre doble, equilibrio de puntas iguales, inventario lineal (`doble=1`), re-barajado 4-dobles y cierres (`empty_hand`, `auto_deadlock`, `deadlock`).
- **Motor Bots Avanzados (`backend/bot-engine/`):**
  - `memoriaPublica.js` (notario en memoria por sesión/partido, liberado al cerrar), `modeloCreencias.js` (Capa A 100% certeza vs. Capa B probabilística pura del tablero), `reglasSalida.js` (prioridad `6-6 > 5-5 > 4-4`), `solverFinales.js` (auto-dominó 2 fichas `0 ms` + Alpha-Beta `<= 7` ocultas), `determinizador.js` + `monteCarlo.js` (ponderado y acotado con `setImmediate`), `geminiStrategist.js` (independiente de MC), `evaluadorNivel4.js` + `orquestadorNivel4.js` (consenso `>= 3` o Utilidad Normalizada por Fase), `botDecisionService.js`.
  - **Extensiones Admin:** `persistenciaBots.js` (`backend/bots_ia_saves/`, 1 JSON por partida), `auditorPartida.js` (auditoría Monte Carlo post-ronda sin ver el futuro), `sesionBotsAvanzados.js` (`4–5 s`, pausa automática, anti-spoiler) y `rutasBotsAvanzados.js` (11 endpoints `/api/bots-ia/*` incluyendo `/partidas`, `/replay-actual`, `/auditar-partida`, `/preguntar-jugada`).
  - **Sesión Invitado VIP:** `sesionGuest.js` (1 humano vs. 3 bots `N4`, `GeminiGuard`, gracia `5 min` y actualización en `match_attempts`).
- **Multijugador en Red (`backend/network/`):** `identidad.js` (JWT `12h` + puente auth v2), `salas.js` (tickets de un solo uso y ciclo de sala), `sesionJuego.js` (reemplazo automático con **Bot Avanzado `N4`**, sin consumir plazas Gemini `GUEST`, enmascaramiento estricto).
- **Torneo Bots IA (`backend/torneo-ia/`):** 16×2 selecciones (`equiposService.js` + Gemini + `fallback_teams.json`), máquina de 3 fases Round Robin ida y vuelta y desempates Ronda 7 (`torneoEngine.js`), `runnerHeadlessIA.js` (`N1`, `0 ms`, secuencial), `sesionTorneoIA.js` (`N2` visible `4–5 s`/`3 s`, `N4` humano `6–8 s`/`4 s`, `21` Gemini/mano), `persistenciaService.js` (`backend/torneos_ia_saves/`, `tipoTorneo: "BOTS_AVANZADOS"`) y `rutasTorneoIA.js`.
- **SQLite WAL y Seguridad v2 (`backend/db/`, `backend/services/`, `backend/routes/`):**
  - `db/sqlite.js` usando **`node:sqlite` nativo** (`DatabaseSync`, Node 22+) con 6 tablas en `backend/data/domino_v2.db`.
  - `services/authService.js`, `inviteService.js`, `geminiGuard.js`, `securityService.js`.
  - `routes/rutasAuth.js` (`/api/auth/*`), `rutasInvitaciones.js` (`/api/invite/*`), `rutasAdmin.js` (`/api/admin/*`).

### 2.2 Frontend (`frontend/src/`)
- **Enrutamiento Zero Trust ([App.jsx](../frontend/src/App.jsx) + [AuthContext.jsx](../frontend/src/context/AuthContext.jsx)):** `AccesoRestringido.jsx` en raíz sin sesión, soporte de invitación pública a sala Multijugador (`?salaId=&ticket=`), flujo VIP (`InvitacionGuestView.jsx` → `GuestBotsGame.jsx`), selector de 3 modos (`Inicio.jsx`), `GuiaJuegoModal.jsx` (3 pestañas), `SuperAdminPanel.jsx` y `AlertaSeguridadModal.jsx`.
- **Mesa compartida con patrón fachada:** `ResponsiveStage.jsx` (`1440×820`, rotación `90°`), `Table.jsx`, `PlayerHand.jsx`, `Tile.jsx`, `BarraColocar.jsx`, `BarajandoOverlay.jsx`, `RoundResultsModal.jsx`, `ChampionModal.jsx`, `ConfettiOverlay.jsx`.
- **UX de turnos, 2 clics y vuelo:** `geometryUtils.js` (8 fases + `projectNext`), `vueloCoordenadas.js`, `useVueloFicha.js`, `FichaVoladoraOverlay.jsx/.css`, `useSonidosJuego.js` y `audioEngine.js` (`audio.muted` + `masterGain`).
- **Módulos de modo:** `components/botsAvanzados/` (incl. `AnalizadorIAModal.jsx` y `ConsultorJugadaGemini.jsx`), `components/network/`, `components/torneoIA/` y `components/v2/`.

### 2.3 Limpieza Documental y de Código Realizada
- Eliminados archivos sin uso comprobado: `PanelAyudaEstrategica.jsx`, `panelAyuda.css`, `__probeCorner.mjs`, `backend/config/games_config.json`, `backend/bot-engine/aperturaDinamica.js`, `backend/test/apertura_dinamica.js` y carpetas vacías.
- Archivados en `docs/archivo/` 13 specs históricos/cerrados y las 4 plantillas v1 de `docs/templates/`.
- Skills reducidas y actualizadas de 11 a **7 skills v2** en `.agents/skills/`.
- Documentos raíz (`AGENTS.md`, `GEMINI.md`, `rules.md`, `agente.md`, `antigravity.md`, `archivos.md`), `plan/guia.md`, `docs/CLOUDFLARE_TUNNEL.md` y `backend/.env.example` sincronizados 1 a 1 con el código real.

---

## 3. Arranque, Variables y Suites de Verificación

### Arranque local / Cloudflare Tunnel
1. Configurar `backend/.env` tomando como guía [backend/.env.example](../backend/.env.example).
2. Compilar frontend (si hubo cambios UI): `npm --prefix frontend run build`
3. Iniciar servidor unificado (`:3001`): `npm --prefix backend start`
4. Exponer temporalmente por HTTPS: `cloudflared tunnel --url http://localhost:3001` (ver [docs/CLOUDFLARE_TUNNEL.md](../docs/CLOUDFLARE_TUNNEL.md)).

### Validaciones Automatizadas
| Área | Comando | Alcance |
| :--- | :--- | :--- |
| **Backend completo (9 suites)** | `npm --prefix backend test` | `core_reglas`, `bot_engine`, `torneo_ia_engine`, `multijugador_n4`, `sqlite_invites`, `guest_session`, `gemini_guard`, `security_layers`, `e2e_admin_panel` |
| **Geometría de mesa** | `node frontend/src/utils/geometryRegression.mjs` | Solapes, bandas, esquinas y paridad de `projectNext` |
| **Lint Frontend** | `npm --prefix frontend run lint` | Oxlint (`react/rules-of-hooks`, etc.) |
| **Build Producción** | `npm --prefix frontend run build` | Empaquetado Vite 8 → `frontend/dist` |
