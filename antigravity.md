# El Plano Maestro de la Plataforma (`antigravity.md`) — Dominó WLOPERA v2

> **Propósito:** Plano arquitectónico y operativo completo de *Dominó WLOPERA v2* (versión frontend `1.101026-9`), verificado directamente sobre el código fuente real del repositorio `c:\2026\domino-wlopera`.

---

## 1. Visión General y Stack Verificado

*Dominó WLOPERA v2* es una plataforma web unificada de dominó venezolano/doble-6 por parejas (4 asientos, equipos `{0, 2}` vs `{1, 3}`, meta `100` puntos) consolidada en **un único proceso servidor (`:3001`)** que sirve API REST, Socket.IO v4 y el build estático `frontend/dist`, preparada para exposición bajo demanda por HTTPS mediante **Cloudflare Tunnel**.

Opera **3 modos completos** impulsados al 100% por el motor de **Bots Avanzados (`N1–N5`)**, más el canal aislado de **Invitados VIP (`GUEST`)** y el **Panel de Control `SUPER_ADMIN`**:
1. **Bots Avanzados (`N1–N5` uniforme):** 1 humano vs. 3 bots configurables con `AnalizadorIAModal` (Coach MC/Solver + Gemini, historial anti-spoiler, Auditoría MC post-ronda, `ConsultorJugadaGemini` en caliente y persistencia en `backend/bots_ia_saves/`).
2. **Multijugador en Red (`N1–N5` uniforme, default `N5`):** salas privadas en tiempo real con autenticación JWT, invitación por enlace público (`?salaId=<id>&ticket=<ticket>`), desalojo de sillas robot y reemplazo automático de ausentes/desconectados por **Bot Avanzado** del nivel uniforme de la sala (sin consumir cupo Gemini de invitados).
3. **Torneo Mundial Bots IA (`torneo-ia`):** campeonato de 16 selecciones × 2 jugadores fijos en 3 fases Round Robin ida y vuelta a `100` pts (`BOTS_HEADLESS` en `N1` a `0 ms`, partidas en vivo `BOTS_VISIBLE` / `HUMAN_VS_BOTS` con selector uniforme `N1–N5` default `N5` y cupo `21` Gemini/mano en `HUMAN_VS_BOTS`), persistencia en `backend/torneos_ia_saves/` y botón local para ocultar confeti.
4. **Invitados VIP (`GUEST`):** acceso sin contraseña exclusivamente vía `/?invite=<token_48_hex>` con cupo atómico en SQLite (`5/5` partidas, expiración `4h`, gracia de reconexión `5 min`), selector uniforme `N1–N5` (default `N5`) en el acceso previo `InvitacionGuestView.jsx`, entrada directa a 1 humano vs. 3 bots en la UI ultra-limpia `GuestBotsGame.jsx`, y `GeminiGuard` (cupo rotativo de `2` mesas simultáneas + apagado automático por `HTTP 429`).
5. **Seguridad Activa (6 capas) + Panel `SUPER_ADMIN`:** raíz Zero Trust, `io.use` con JWT obligatorio y tope global de `16` sockets, `trust proxy` + blacklist automática `blocked_ips`, cabeceras HTTP/CORS/anti-flood, alertas en vivo (`AlertaSeguridadModal.jsx`) y Kill Switch en 2 niveles (`lock_public` / `shutdown`).

| Capa | Tecnología Real Verificada | Punto de Entrada / Configuración |
| :--- | :--- | :--- |
| **Frontend** | React `19.2.8` · Vite `8.2.2` · `socket.io-client 4.8.3` · `lucide-react 1.47.0` · Oxlint `1.79.0` | `frontend/src/main.jsx` → `App.jsx` (Dev `:5173` / Prod en `:3001` vía `frontend/dist`) |
| **Backend** | Node.js 22+ CommonJS · Express `5.2.1` · Socket.IO `4.8.3` · `jsonwebtoken 9.0.3` · `cors 2.8.6` · `dotenv 18.0.1` | `backend/server.js` (Puerto `process.env.PORT \|\| 3001`) |
| **Base de Datos** | **`node:sqlite`** nativo (`DatabaseSync`) en modo **WAL** | `backend/db/sqlite.js` → `backend/data/domino_v2.db` |
| **IA Externa (opcional)** | Google Generative Language API `v1beta` (`GEMINI_MODEL \|\| gemini-2.5-flash`) | `backend/bot-engine/geminiStrategist.js` (regulado por `GeminiGuard` en `GUEST`) |

---

## 2. Arquitectura de Capas y Flujo v2

```mermaid
flowchart TD
    CLIENT["Cliente Web / Movil (React 19 + ResponsiveStage 1440x820)"]
    ZERO["Capa 1 Zero Trust (AccesoRestringido - sin Socket.IO)"]
    INV["InvitacionGuestView (?invite=TOKEN) -> GuestBotsGame (N1-N5)"]
    ADM["Inicio.jsx (3 Modos + Panel Super Admin)"]
    M1["Bots Avanzados (BotsAvanzadosContext + AnalizadorIAModal)"]
    M2["Multijugador (N1-N5)"]
    M3["Torneo Bots IA (TorneoIAContext + TorneoIADashboard/Game)"]
    SA["SuperAdminPanel + AlertaSeguridadModal"]

    SRV["backend/server.js (:3001 - Express 5 + Socket.IO v4 + frontend/dist)"]
    SEC["securityService (trust proxy, blocked_ips, 16-socket cap, anti-flood, Kill Switch)"]
    AUTH["authService + inviteService + geminiGuard"]
    DB["node:sqlite WAL (backend/data/domino_v2.db)"]

    BOT_RT["bot-engine/rutasBotsAvanzados + sesionBotsAvanzados + persistenciaBots + auditorPartida"]
    GUEST_RT["bot-engine/sesionGuest (gracia 5 min)"]
    NET_RT["network/identidad + salas + sesionJuego (bots N1-N5)"]
    TOR_RT["torneo-ia/ (torneoEngine + equiposService + runnerHeadlessIA + sesionTorneoIA)"]

    CORE["backend/core/reglasDomino.js (Caja Negra Pura)"]
    BOTENG["backend/bot-engine/ (BotDecisionService N1-N5 + Protocolo + + MemoriaPublica + Creencias + Solver + MC + Gemini)"]
    SAVES["Persistencia JSON: bots_ia_saves/ | torneos_ia_saves/"]

    CLIENT --> ZERO & INV & ADM
    ADM --> M1 & M2 & M3 & SA
    M1 <-->|"Socket BOTS_IA + /api/bots-ia/*"| SRV
    M2 <-->|"Socket HUMANO + /api/token"| SRV
    M3 <-->|"Socket TORNEO_IA + /api/torneo-ia/*"| SRV
    INV <-->|"Socket GUEST + /api/invite/*"| SRV
    SA <-->|"Socket SUPER_ADMIN_MONITOR + /api/admin/*"| SRV

    SRV --> SEC --> AUTH --> DB
    SRV --> BOT_RT & GUEST_RT & NET_RT & TOR_RT
    BOT_RT --> BOTENG & CORE & SAVES
    GUEST_RT --> BOTENG & CORE & AUTH
    NET_RT --> BOTENG & CORE
    TOR_RT --> BOTENG & CORE & SAVES
```

---

## 3. Detalle de Modos, Roles y Seguridad

### 3.1 Enrutamiento Frontend (`frontend/src/App.jsx`)
No utiliza `react-router`. `AuthProvider` (`AuthContext.jsx`) gobierna la raíz:
1. **Sin sesión ni token válido:** renderiza `AccesoRestringido.jsx` (**cero** inicialización de Socket.IO).
2. **Invitación pública a sala Multijugador (`?salaId=<id>&ticket=<ticket>` con `publicAccessEnabled === true`):** abre `NetworkProvider` → `RedLayout` directamente sin exigir login Admin.
3. **Invitación VIP (`?invite=<token>` o `role === 'GUEST'`):** muestra `InvitacionGuestView.jsx` (saldo `X/5`, cuenta regresiva, apodo sanitizado `<= 20` chars) → al iniciar partida monta `GuestBotsGame.jsx` en `ResponsiveStage`.
4. **`ADMIN` / `SUPER_ADMIN`:** muestra `Inicio.jsx` con 3 tarjetas (**Bots Avanzados**, **Multijugador**, **Torneo Bots IA**), botón **Guía de Ayuda** (`GuiaJuegoModal.jsx` de 3 pestañas) y (solo `SUPER_ADMIN`) acceso a **`SuperAdminPanel.jsx`**, con `AlertaSeguridadModal.jsx` escuchando alertas en vivo.

### 3.2 Core Puro (`backend/core/reglasDomino.js`)
- Módulo JS puro sin dependencias externas.
- Constantes: `WIN_SCORE = 100`, `TOTAL_FICHAS_POR_PINTA = 7`, `TOTAL_PIPS_MAZO = 168`, `MAX_REBARAJADOS_DOBLES = 1`, `TURN_ORDER`, `TEAMS` (`{0, 2}` vs `{1, 3}`).
- Exporta: `esDoble`, `tieneCara`, `tileKey`, `sumarPips`, `generarMazo`, `mezclarMazo`, `turnOrderDe`, `teamsDe`, `nextTurn`, `contarDobles`, `alguienTieneCuatroDobles`, `repartirManos`, `isJugadaValida` (salida `[6|6]` y prohibición doble sobre doble), `listarJugadasValidas`, `tieneJugadasValidas`, `elegirExtremoEquilibrado`, `calcularInventarioPintas` (dobles cuentan 1 sola vez), `encontrarPintaAutoTranca`, `evaluarCierre`.

### 3.3 Motor de Bots Avanzados (`backend/bot-engine/`)
Servicio agnóstico `BotDecisionService.getMove(snapshot, botId, perfil)` reutilizado por los 4 contextos de juego:
- **`protocoloSenalRapida.js`:** compuerta estricta `N5+` para la señal pública de jugada rápida `+` (3 reglas exactas con dobles = `1`, nivel uniforme `N1–N5` por mesa, ritmo `2–4 s` rápida / `5–7 s` normal compensando cómputo y payload público mínimo `senalRapidaEvento`).
- **`memoriaPublica.js`:** notario en memoria por sesión/partido (`{ left, right }`, eventos públicos `INICIO_DE_MANO`, `ALGUIEN_JUGO`, `ALGUIEN_PASO` y señal pública `+` exclusiva `N5+`), liberado explícitamente al cierre.
- **`modeloCreencias.js`:** separación estricta entre **Capa A (100% certeza matemática: fallas oficiales, pintas muertas, propagación de restricciones y —exclusivo en `N5+`— falla garantizada de la pinta golpeada `P` al emitir `+` o en salida obligada `[6|6]` único)** —única capa válida para legalidad y veto/planificación de tranca— y **Capa B (probabilidades puras del tablero; en `N5+` incluye evidencia de salida libre `+` con `>= 3` fichas y retención sin `+`, nunca tiempos humanos ni aplicable a `N1–N4`)** para ponderar Monte Carlo, Solver y Gemini.
- **`reglasSalida.js`:** doctrina de salida venezolana compartida (`N1–N5`) con prioridad absoluta a dobles en pelo altos (`6-6 > 5-5 > 4-4`).
- **`solverFinales.js`:** detector `0 ms` de auto-dominó en 2 fichas + Solver Exacto Double-Dummy Alpha-Beta cooperativo para `<= 7` fichas ocultas.
- **`monteCarlo.js` + `determinizador.js`:** simulaciones acotadas (tope `50` reintentos, `<= 60` turnos/playout, lotes con `setImmediate`).
- **`geminiStrategist.js`:** llamadas a Gemini **independientes de MC** (orden canónico, sin `winRatePct` ni rankings MC), Coach Humano, Resumen Post-Mano y consultas en caliente sobre cualquier jugada.
- **Cascada por nivel:**
  - `N1`: heurística rápida local (`< 5 ms`, sin MC ni Gemini).
  - `N2`: MC ponderado (`40` playouts/opción, `800 ms`) o Solver Exacto (`<= 7` ocultas).
  - `N3`: MC ponderado (`80` playouts/opción, `1000 ms`) o Solver Exacto + Gemini selectivo si `(top1 - top2) < 8%`.
  - `N4` (`evaluadorNivel4.js` + `orquestadorNivel4.js`): Pasos 1 (estadística básica), 2 (Solver o MC `150` playouts/opción, `1500 ms`) y 4 (heurística cooperativa sobre Capa A + `rolMano` + `alertaRivalUnaFicha`); solo invoca Paso 3 (Gemini independiente) ante discrepancia local o margen `< 10%`. Resuelve por consenso `>= 3` votos (con salvaguarda de `difPuntosProm`) o Utilidad Normalizada por Fase (`inicio`/`desarrollo`/`final`).
  - `N5` (`evaluadorNivel5.js` + `orquestadorNivel5.js`): **herencia acumulativa estricta sobre `N1–N4` (`N5 ⊃ N4`)**, más protocolo público `+` exclusivo de bots `N5+` (`2–4 s` rápida / `5–7 s` normal compensando cómputo; `3` reglas exactas con dobles = `1`), Paso 5 local (lectura relativa de mano, horizonte táctico 2-ply rival + pareja y planificación proactiva de tranca), Paso 3 Gemini `N5` selectivo e independiente de MC con historial `+` y resumen 2-ply, consenso `>= 3` votos (con salvaguarda de puntos) o Utilidad Normalizada por Fase con peso `n5`, y persistencia/auditoría de `+` en `bots_ia_saves/` solo para `N5+`. Nivel siempre uniforme por mesa (sin mesas mixtas).
  - **Extensión aprobada `N6–N7` (`plan/bots_niveles_6_y_7.md`, pendiente de implementación por fases):** catálogo oficial uniforme (`N1: Básico` … `N7: Dios (Rayos X)`), default `N5` en los 4 canales, `N1–N6` en todos los modos (`BOTS_HEADLESS` fijo `N1`), y **`N7` exclusivo en `BOTS_IA` y salas privadas `HUMANO` con aviso obligatorio** (bloqueado en backend en `TORNEO_IA` y `GUEST`). Los humanos nunca cumplen ni emiten protocolos de bots (`+`, libro de aperturas ni `N7`). **`N6`** (`N6 ⊃ N5`, `<= 1500 ms` con `setImmediate`): mantiene protocolo `+` (`2–4 s`/`5–7 s`) solo sobre bots, propagación iterativa Sudoku en Capa A, libro de aperturas venezolano solo en Capa B, memoria de presión `168` pips, MC filtrado (`> 14` ocultas) / PIMC-Solver `Alpha-Beta` (`<= 14`) y Gemini en discrepancia. **`N7`** (`<= 700 ms`, *Iterative Deepening Alpha-Beta* + tabla de transposiciones por mano + `setImmediate`): reparto real solo en servidor, `0` MC, `0` Gemini, sin `+` ni destello, ritmo constante `2.5–3.5 s` y Coach/`AnalizadorIAModal`/`ConsultorJugadaGemini` 100% en Juego Limpio mientras `gameOver === false`.
- **Extensiones de Bots Avanzados (solo Admin):**
  - `persistenciaBots.js` → guarda 1 JSON por partida en `backend/bots_ia_saves/`.
  - `auditorPartida.js` → auditoría Monte Carlo post-ronda paso a paso (`optima`, `imprecision`, `error`, `error_grave`) sin leer el futuro ni bloquear sockets.
  - `ConsultorJugadaGemini.jsx` → preguntas rápidas o libres sobre cualquier jugada (en vivo o en replay), respetando *Juego Limpio*.
  - **Mejoras aprobadas (`plan/bot_mejoras_tutor.md`, pendiente por fases):**
    - *Fase A:* desacoplar la señal rápida (`+`) y el destello violeta del nivel fijo mediante flag por partida `usarSenalRapida` (**default `false` / OFF**, habilitado exclusivamente en **`N4–N7`**; bloqueado en `N1–N3`).
    - *Fases B1–B2:* Modal minimalista post-partida **"Tutor de Partida IA"** (`TutorPartidaModal.jsx`) con precisión `0–100%`, curva de ventaja, clasificación estilo ajedrez (`!!`, `!`, `?!`, `?`, `??`, `✦`) calculada `100%` en backend (`0` cuota Gemini) y diagnóstico de instructor Gemini IA estrictamente bajo demanda.

### 3.4 Multijugador en Red (`backend/network/`)
- `identidad.js`: JWT HS256 efímero (`12h`, `POST /api/token`), normalización de nombre (`MAX_NOMBRE = 25`) y middleware `autenticarSocket` integrado con `authService` v2 y verificación de `estaAccesoPublicoHabilitado()`.
- `salas.js` + `sesionJuego.js`: ciclo `EN_ESPERA → INICIADA → FINALIZADA` (con `sala_continuar`), desalojo de sillas `1..3`, tickets de invitación/reconexión de un solo uso y **reemplazo automático por Bot Avanzado de nivel uniforme seleccionable `N1–N5` (default `N5`)** al crear la sala (`MemoriaPublica` por sala/mano, sin gastar plazas `GUEST` de Gemini).

### 3.5 Torneo Bots IA (`backend/torneo-ia/`)
- 16 selecciones × 2 jugadores fijos (`Venezuela`: humano + bot; 15 países vía Gemini o `fallback_teams.json`), 3 fases Round Robin ida y vuelta (6 rondas/fase: A–D → `E`/`F` → Mesa Final) a `100` pts fijos, bloqueo estricto de rondas y desempates deterministas (Ronda 7).
- Matriz: `BOTS_HEADLESS` = **`N1`** (`0 ms`, sin Gemini, secuencial con `setImmediate`), y partidas en vivo (`BOTS_VISIBLE` y `HUMAN_VS_BOTS`) con **selector uniforme `N1–N5` (default `N5`)**, ritmo `2–4 s` / `5–7 s` en `N5+` (y `4–5 s` / `6–8 s` en niveles inferiores), `21` Gemini/mano en `HUMAN_VS_BOTS`, y manos ajenas enmascaradas en `HUMAN_VS_BOTS`.
- Snapshots con `tipoTorneo: "BOTS_AVANZADOS"` en `backend/torneos_ia_saves/`. Botón local para ocultar confeti sin modificar `ConfettiOverlay.jsx`.

### 3.6 SQLite WAL, `GeminiGuard` y Seguridad Activa
- **6 tablas en `backend/data/domino_v2.db` (`PRAGMA journal_mode = WAL`):**
  1. `users` (`SUPER_ADMIN` único desde `.env`, `ADMIN` con hash `scrypt`)
  2. `invites` (`token` 48 hex, `label`, `max_uses=5`, `used_count`, `status`, `expires_at=+4h`, `last_used_at`)
  3. `match_attempts` (`invite_id`, `attempt_number`, `guest_nickname`, `client_ip`, `status`, `score_human`, `score_bots`, `winner`, `used_gemini`, `started_at`, `ended_at`)
  4. `blocked_ips` (`ip`, `reason`, `attempts_count`, `blocked_at`)
  5. `security_events` (`event_type`, `severity`, `client_ip`, `details_json`, `created_at`)
  6. `app_settings` (`gemini_enabled`, `public_access_enabled`, etc.)
- **`GeminiGuard` (`services/geminiGuard.js`):** máximo `2` plazas `GUEST` activas; cola FIFO con promoción automática al liberarse `< 2`; corte global ante `HTTP 429` / `RESOURCE_EXHAUSTED` + alerta a `SUPER_ADMIN`.
- **Seguridad Activa (`services/securityService.js`):** `trust proxy` (`CF-Connecting-IP` → `X-Forwarded-For` → `req.ip`), tope global de `16` sockets, blacklist automática (`>= 5` fallos Admin / `>= 10` tokens inválidos), cabeceras seguras (`Referrer-Policy: no-referrer`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`), CORS estricto (incluye `*.trycloudflare.com`, `TUNNEL_ORIGIN`, `ALLOWED_ORIGINS`), payload limitado (`<= 32 KB` público/guest), anti-flood Socket.IO (`security_flood_disconnect`) y Kill Switch en 2 niveles (`lock_public` / `unlock_public` y `shutdown`).

---

## 4. Contratos HTTP REST y Socket.IO Verificados

### 4.1 Endpoints HTTP REST

| Prefijo / Archivo | Método | Ruta | Acceso | Propósito |
| :--- | :--- | :--- | :--- | :--- |
| `server.js` | `POST` | `/api/token` | Público (`<= 32 KB`) | Emite JWT HS256 (12h) para Multijugador. |
| `server.js` | `POST` | `/api/validar-clave-bots` | Público (`<= 32 KB`) | Valida `CLAVE_MODO_BOTS` para Bots Avanzados / Torneo IA. |
| `rutasAuth.js` (`/api/auth`) | `GET` | `/public-status` | Público | Estado de acceso público (`publicAccessEnabled`). |
| `rutasAuth.js` | `POST` | `/login` | Rate Limit + `blocked_ips` | Login `SUPER_ADMIN` / `ADMIN` y emisión de JWT v2. |
| `rutasAuth.js` | `GET` | `/me` | JWT válido | Identidad y rol de la sesión activa. |
| `rutasAuth.js` | `POST` | `/logout` | Público | Cierre limpio de sesión en cliente. |
| `rutasInvitaciones.js` (`/api/invite`) | `GET` | `/validar/:token` | Público + `blocked_ips` | Valida estado, saldo `X/5` y tiempo restante. |
| `rutasInvitaciones.js` | `POST` | `/ingresar` | Público + `blocked_ips` | Sanitiza apodo (`<= 20`) y emite JWT `GUEST`. |
| `rutasInvitaciones.js` | `POST` | `/iniciar-partida` | JWT `GUEST` | Consumo atómico (`used_count + 1`) de 1 uso. |
| `rutasInvitaciones.js` | `POST` / `GET` | `/crear` · `/listar` | `SUPER_ADMIN` | Crea y lista invitaciones VIP. |
| `rutasAdmin.js` (`/api/admin`) | `GET` | `/overview` | `SUPER_ADMIN` | Resumen global (invitaciones, usuarios, Gemini, seguridad). |
| `rutasAdmin.js` | `GET/POST/PATCH/DELETE` | `/invites` · `/invites/:id` | `SUPER_ADMIN` | CRUD, revocación, reseteo y borrado de invitaciones/intentos. |
| `rutasAdmin.js` | `GET/POST/PATCH/DELETE` | `/users` · `/users/:id` | `SUPER_ADMIN` | Gestión de cuentas `ADMIN`. |
| `rutasAdmin.js` | `GET/POST` | `/gemini` | `SUPER_ADMIN` | Estado y switch global de `GeminiGuard`. |
| `rutasAdmin.js` | `GET` | `/security/status` | `SUPER_ADMIN` | Métricas de sockets, bloqueos y Kill Switch. |
| `rutasAdmin.js` | `GET/DELETE` | `/blocked-ips` · `/blocked-ips/:ip` | `SUPER_ADMIN` | Auditoría y desbloqueo de IPs. |
| `rutasAdmin.js` | `GET/DELETE` | `/security-events` | `SUPER_ADMIN` | Consulta y limpieza de `security_events`. |
| `rutasAdmin.js` | `POST` | `/db/purge` | `SUPER_ADMIN` | Depuración controlada de registros en SQLite. |
| `rutasAdmin.js` | `POST` | `/kill-switch` | `SUPER_ADMIN` | `lock_public` (A), `unlock_public` o `shutdown` (B). |
| `rutasBotsAvanzados.js` (`/api/bots-ia`) | `GET` | `/config` | `CLAVE_MODO_BOTS` | Defaults de `bots_avanzados_config.json` + estado Gemini. |
| `rutasBotsAvanzados.js` | `POST` | `/coach-mc` · `/coach-gemini` · `/resumen-mano` | `CLAVE_MODO_BOTS` | Coach MC/Solver, Coach Gemini y Resumen Post-Mano. |
| `rutasBotsAvanzados.js` | `GET/DELETE` | `/partidas` · `/partidas/:id` | `CLAVE_MODO_BOTS` | Lista, carga y elimina JSON en `backend/bots_ia_saves/`. |
| `rutasBotsAvanzados.js` | `POST` | `/replay-actual` · `/auditar-partida` · `/preguntar-jugada` | `CLAVE_MODO_BOTS` | Replay en caliente, Auditoría MC post-ronda y `ConsultorJugadaGemini`. |
| `rutasTorneoIA.js` (`/api/torneo-ia`) | `GET/DELETE` | `/saves` | `CLAVE_MODO_BOTS` | Lista y limpia JSON en `backend/torneos_ia_saves/`. |
| `rutasTorneoIA.js` | `POST` | `/crear` · `/importar` · `/:torneoId/simular` | `CLAVE_MODO_BOTS` | Crea torneo, importa `BOTS_AVANZADOS`, simula `N1` headless. |
| `rutasTorneoIA.js` | `GET` | `/:torneoId` · `/exportar` · `/equipo/:teamId` · `/grupo/:phase/:groupId` | `CLAVE_MODO_BOTS` | Estado, exportación JSON, detalle de equipo y de grupo. |

### 4.2 Eventos Socket.IO

- **Monitor `SUPER_ADMIN`:** `public_access_status`, `public_access_locked`, `admin_security_alert`, `security_flood_disconnect`.
- **Bots Avanzados (`bots_ia_*`):** Cliente→Servidor `bots_ia_iniciar`, `bots_ia_configurar`, `bots_ia_jugar`, `bots_ia_pasar`, `bots_ia_nueva_ronda`, `bots_ia_pausar`, `bots_ia_set_entrenamiento`, `bots_ia_set_ver_fichas`, `bots_ia_salir` · Servidor→Cliente `bots_ia_gameState`, `bots_ia_error`.
- **Guest VIP (`guest_*`):** Cliente→Servidor `guest_obtener_estado`, `guest_iniciar_partida`, `guest_jugar`, `guest_pasar`, `guest_nueva_ronda`, `guest_abandonar` · Servidor→Cliente `guest_gameState`, `guest_error`, `gemini_guard_status`.
- **Multijugador N4 (`HUMANO`):** Cliente→Servidor `crear_partida`, `obtener_partidas_locales`, `obtener_sala`, `request_invite_ticket`, `sala_validar_ticket`, `desalojar_y_ocupar_silla`, `iniciar_juego`, `sala_jugar`, `sala_pasar`, `sala_continuar`, `sala_nueva_ronda`, `sala_abandonar`, `sala_cerrar_partida`, `sala_obtener_estado` · Servidor→Cliente `sala_estado`, `sala_partidas`, `sala_eliminada`, `sala_gameState`.
- **Torneo Bots IA (`torneo_ia_*`):** Cliente→Servidor `torneo_ia_unirse`, `torneo_ia_iniciar_partido`, `torneo_ia_jugar`, `torneo_ia_pasar`, `torneo_ia_nueva_ronda`, `torneo_ia_salir_mesa` · Servidor→Cliente `torneo_ia_estado`, `torneo_ia_gameState`.

---

## 5. Frontend: Escenario, Geometría, Turnos, 2 Clics y Vuelo de Ficha

- **`ResponsiveStage.jsx`:** lienzo lógico `1440×820` con factor uniforme `--k` y rotación automática de `90°` en móvil vertical.
- **`geometryUtils.js`:** fichas `84×42px` (`FICHA_GAP = 1.5px`), máquina de estados de 8 fases replicada en `projectNext`, verificada con `geometryRegression.mjs`.
- **Jerarquía de turnos y cursor estricto (`PlayerHand.jsx/.css`, `Table.css`, `Tile.jsx/.css`):**
  - Turno activo (`estaJugando && esSuTurno`): borde sólido `#00ff66` `5px` (`box-sizing: border-box`, **`0px` layout shift**) + fondo `#111b27`, prioridad sobre `.is-starter`.
  - Asientos en espera: `opacity: 0.58`, `filter: brightness(0.82) saturate(0.75)`.
  - `cursor: pointer` exclusivamente en fichas jugables propias cuando `esAsientoInteractivo` y en `.interactive-rect` con ficha seleccionada.
- **2 clics estrictos (sin Smart Tap):** clic 1 selecciona (re-clic deselecciona), clic 2 sobre `.interactive-rect` (incluso salida vacía o punta única) envía la jugada. `BarraColocar.jsx` se conserva en móvil/táctil.
- **Vuelo confirmado de ficha (`vueloCoordenadas.js`, `useVueloFicha.js`, `FichaVoladoraOverlay.jsx/.css`):**
  - Portal dentro de `.responsive-stage` (`1440×820`) heredando `--k` y rotación `90°`.
  - Disparo exclusivo cuando `board.length === prev + 1` (`delta === 1`), ocultamiento temporal `opacity: 0` en la última `.tile-slot` durante ~300–350 ms (respaldo ~450 ms) y cancelación inmediata ante interrupciones.
  - Origen: slot exacto (`data-tile-key`) en manos descubiertas vs. centro de `.tiles-container` (`data-player-id`) en manos enmascaradas.
- **Audio confiable (`audioEngine.js`, `useSonidosJuego.js`):** mute/unmute con `audio.muted` (preserva `mp3Activos` en OFF→ON) + `masterGain` Web Audio; `golpe` se dispara al aterrizaje del vuelo (`delta === 1`).
- **Señal visual (`+` / destello violeta):** `PlayerHand.jsx` consume `senalRapidaEvento` exclusivamente desde la fachada `game` con secuencia monotónica (evita re-disparo en reconexión) y muestra un destello violeta temporal (`~3 s`, `0px` *layout shift*, respetando `prefers-reduced-motion`) en el nombre del jugador cuando emite `+`. **Sin ayudas humanas:** la UI de mesa no muestra ni almacena fichas descubiertas ni fallas deducidas. *(En Fase A de `plan/bot_mejoras_tutor.md`, pasa a ser opcional por partida en `N4–N7` con valor por defecto `OFF`.)*
- **Contrato visual aprobado `N6–N7` (`plan/bots_niveles_6_y_7.md`, pendiente):** nombres cortos `N1`..`N7` en `PlayerHand.jsx`, badge minimalista de solo lectura en cabecera de las 4 vistas de partida (`BotsAvanzadosGame.jsx`, `NetworkGame.jsx`, `TorneoIAGame.jsx`, y estrictamente informativo en `GuestBotsGame.jsx`), nombres oficiales completos (`N1: Básico` … `N7: Dios (Rayos X)`) en selectores, y aviso explícito para `N7` en salas privadas `HUMANO` (creación, espera, enlace `?salaId=&ticket=` y cabecera).

---

## 6. Suites de Verificación Automatizada

- **Backend (`npm --prefix backend test` — 10 suites):** `core_reglas.js`, `bot_engine.js`, `bots_nivel_5.js`, `torneo_ia_engine.js`, `multijugador_n4.js`, `sqlite_invites.js`, `guest_session.js`, `gemini_guard.js`, `security_layers.js`, `e2e_admin_panel.js`.
- **Frontend:** `node frontend/src/utils/geometryRegression.mjs`, `npm --prefix frontend run lint` (Oxlint) y `npm --prefix frontend run build` (Vite 8).
