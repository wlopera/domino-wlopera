# Contexto Compacto del Proyecto — Dominó WLOPERA v2 (Para Gemini Web)

> **Uso:** Pega o sube este documento al inicio de una conversación en **Gemini Web** para que entienda la arquitectura real completa de **Dominó WLOPERA v2** sin necesidad de explorar el repositorio.

---

## 1. Identidad y Stack
- **Producto:** *Dominó WLOPERA v2* (versión `1.101026-9`) — dominó venezolano doble-6 por parejas (4 puestos, equipos `{0, 2}` vs `{1, 3}`, meta `100` puntos).
- **Backend:** Node.js 22+ (CommonJS) + Express `5.2.1` + Socket.IO `4.8.3` + JWT HS256 (`jsonwebtoken`) + **`node:sqlite` nativo** (`DatabaseSync`, modo `WAL`).
- **Frontend:** React `19.2.8` + Vite `8.2.2` + `socket.io-client` + `lucide-react` + Oxlint (sin `react-router` ni librerías externas de estado; enrutamiento por estado y React Context).
- **Despliegue:** Proceso único unificado en `:3001` (`backend/server.js`) que sirve API REST, Socket.IO y `frontend/dist`, expuesto bajo demanda por HTTPS vía **Cloudflare Tunnel** (`cloudflared tunnel --url http://localhost:3001`).
- **IA externa opcional:** Google Generative Language API `v1beta` (`GEMINI_MODEL || gemini-2.5-flash`) en `backend/bot-engine/geminiStrategist.js`.

---

## 2. Los 3 Modos Activos + Canal VIP `GUEST` + `SUPER_ADMIN`

| Canal Socket / Rol | Acceso | Qué hace | Motor IA | Visibilidad / Enmascaramiento | Persistencia |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Bots Avanzados (`BOTS_IA`)** | JWT `ADMIN`/`SUPER_ADMIN` + `CLAVE_MODO_BOTS` | 1 humano vs 3 bots configurables + `AnalizadorIAModal` (Coach, historial, auditoría MC post-ronda, `ConsultorJugadaGemini`) | `N1–N4` | Enmascarada por defecto (*Juego Limpio*); toggle `verFichasBots` y `modoEntrenamiento` | `backend/bots_ia_saves/` (1 JSON/partida) |
| **Multijugador N4 (`HUMANO`)** | JWT (`/api/token` o invitación pública `?salaId=&ticket=`) | Salas privadas en tiempo real, tickets 1 uso, desalojo de sillas, reconexión | `N4` automático en sillas robot/desconectadas (sin gastar plazas `GUEST`) | Manos ajenas y `dealtHands` enmascaradas mientras `gameOver === false` | Solo en memoria |
| **Torneo Bots IA (`TORNEO_IA`)** | JWT `ADMIN`/`SUPER_ADMIN` + `CLAVE_MODO_BOTS` | 16 selecciones × 2 jugadores, 3 fases Round Robin ida y vuelta (6 rondas/fase: A–D → `E`/`F` → Final), bloqueo de rondas y desempates Ronda 7 | `N1` headless (`0 ms`), `N2` visible (`4–5 s`/`3 s`, sin Gemini), `N4` humano (`6–8 s`/`4 s`, `21` Gemini/mano) | Abierta en `BOTS_VISIBLE`; enmascarada en `HUMAN_VS_BOTS` | `backend/torneos_ia_saves/` (`tipoTorneo: "BOTS_AVANZADOS"`) |
| **Invitado VIP (`GUEST`)** | Sin clave, solo `/?invite=<token_48_hex>` | Directo a 1 humano vs 3 bots `N4`, UI móvil ultra-limpia, sin selector ni Analizador IA | `N4` regulado por `GeminiGuard` (`2` plazas activas; excedentes `N4` local) | Estrictamente enmascarada mientras `gameOver === false` | SQLite WAL (`invites` + `match_attempts`) |
| **Monitor (`SUPER_ADMIN_MONITOR`)** | JWT `SUPER_ADMIN` | `SuperAdminPanel`: CRUD invitaciones/usuarios, auditoría, `blocked_ips`, `security_events`, depuración SQLite, toggle Gemini, alertas en vivo y Kill Switch | N/A | Exclusivo `SUPER_ADMIN` (`403` para otros roles) | SQLite WAL (`domino_v2.db`) |

**Invitados VIP (`GUEST`):** defaults `5` partidas completas a `100` pts y expiración `4 horas`. Consumo atómico en SQLite (`UPDATE ... WHERE status='ACTIVE' AND used_count < max_uses`) **solo al pulsar iniciar partida**. Gracia de reconexión **`5 minutos`** (recarga/app switch sin doble cobro; pasado el plazo o abandono → `ABANDONED_TIMEOUT` / `ABANDONED`).

---

## 3. Core Puro y Motor de Bots Avanzados (`N1–N4`)

### `backend/core/reglasDomino.js` (Caja Negra Pura)
- JS puro sin dependencias. Constantes: `WIN_SCORE = 100`, `TOTAL_FICHAS_POR_PINTA = 7`, `TOTAL_PIPS_MAZO = 168`, `MAX_REBARAJADOS_DOBLES = 1`.
- Doble `[p|p]` cuenta **1 sola vez** en pintas; `faltantes[p] = 7 - jugadas[p]`.
- Salida `[6|6]` obligada cuando `requireDoubleSix === true`; prohibido doble sobre doble; equilibrio en puntas iguales; cierre por `empty_hand`, `auto_deadlock` o `deadlock` (`4` pases seguidos).

### `backend/bot-engine/` (`BotDecisionService.getMove`)
Servicio agnóstico reutilizado en los 4 contextos de juego:
1. **`memoriaPublica.js`:** notario en memoria por sesión/partido (`{ left, right }`, eventos públicos únicamente), liberado al cerrar.
2. **`modeloCreencias.js`:** **Capa A (100% certeza matemática: fallas oficiales, pintas muertas, propagación de restricciones)** —única válida para legalidad y veto de tranca— y **Capa B (probabilidades puras del tablero, sin tiempos de jugada)** para ponderar Monte Carlo, Solver y Gemini.
3. **`reglasSalida.js`:** doctrina venezolana de salida libre (prioridad #1: dobles en pelo `6-6 > 5-5 > 4-4`).
4. **Filtro común (`board.length >= 1`):** legales → dedup espejos → veto de tranca salvo **100% certeza** de ganar → detector `0 ms` de auto-dominó en 2 fichas (`solverFinales.js`).
5. **Niveles:**
   - **`N1`:** heurística rápida (`< 5 ms`, sin MC ni Gemini).
   - **`N2`:** MC ponderado (`40` playouts/opción, `800 ms`) o **Solver Exacto Alpha-Beta** (`<= 7` fichas ocultas).
   - **`N3`:** MC ponderado (`80` playouts/opción, `1000 ms`) o Solver + **Gemini independiente de MC** si `(top1 - top2) < 8%`.
   - **`N4`:** Pasos 1 (estadística básica), 2 (Solver Exacto o MC `150` playouts/opción, `1500 ms`) y 4 (heurística cooperativa sobre Capa A + `rolMano` + `alertaRivalUnaFicha`). Si `3/3` coinciden, no llama a Gemini; ante discrepancia o margen `< 10%`, invoca Paso 3 (**Gemini independiente de MC**). Matriz final: consenso `>= 3` votos (con salvaguarda `difPuntosProm`) o **Utilidad Normalizada por Fase** (`inicio`/`desarrollo`/`final`).
6. **Guardrails:** determinizador con tope `50` reintentos, playouts `<= 60` turnos, `setImmediate` en lotes y simulaciones headless.
7. **Extras Admin:** `persistenciaBots.js` (`bots_ia_saves/`), `auditorPartida.js` (auditoría MC post-ronda sin leer futuro) y `ConsultorJugadaGemini.jsx`.

---

## 4. Base de Datos SQLite WAL y Seguridad Activa (6 Capas)

**BD (`backend/db/sqlite.js` → `backend/data/domino_v2.db`, `node:sqlite` WAL):**
- `users`: `SUPER_ADMIN` único (`.env`), `ADMIN` (`scrypt`).
- `invites`: `token` (48 hex), `label`, `max_uses=5`, `used_count`, `status` (`ACTIVE|EXHAUSTED|EXPIRED|REVOKED`), `expires_at=+4h`.
- `match_attempts`: historial de hasta `5` intentos por invitación (`status`, `guest_nickname`, `client_ip`, `score_human`, `score_bots`, `winner`, `used_gemini`).
- `blocked_ips`, `security_events`, `app_settings` (`gemini_enabled`, `public_access_enabled`).

**`GeminiGuard` (`services/geminiGuard.js`):** máximo `2` mesas `GUEST` simultáneas con Gemini; cola FIFO automática al bajar `< 2` (`gemini_guard_status`); corte global por `HTTP 429` / `RESOURCE_EXHAUSTED` + alerta a `SUPER_ADMIN`.

**6 Capas (`services/securityService.js`):**
1. Raíz Zero Trust (`AccesoRestringido.jsx` sin Socket.IO).
2. `io.use` con JWT obligatorio y tope global de **`16` sockets**.
3. `app.set('trust proxy', 1)` (`CF-Connecting-IP` → `X-Forwarded-For` → `req.ip`) + `blocked_ips` automático (`>= 5` fallos Admin / `>= 10` tokens inválidos).
4. Cabeceras (`Referrer-Policy: no-referrer`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`), CORS estricto (`*.trycloudflare.com`, `TUNNEL_ORIGIN`), payload `<= 32 KB` público/guest y anti-flood Socket.IO (`security_flood_disconnect`).
5. Detector de anomalías (`admin_security_alert` → `AlertaSeguridadModal.jsx`).
6. **Kill Switch en 2 niveles:** Nivel A (`lock_public`, expulsa `GUEST` con `503` y mantiene vivo solo `SUPER_ADMIN`) y Nivel B (`shutdown`, cierra SQLite y proceso).

---

## 5. Frontend React 19, Mesa y Vuelo de Ficha

- **`ResponsiveStage.jsx`:** lienzo lógico `1440×820` escalado con `--k` y rotación automática `90°` en móvil vertical.
- **Patrón fachada:** `Table.jsx` y `PlayerHand.jsx` son compartidos y puros; nunca importan contextos de modo. Cada vista (`BotsAvanzadosGame`, `NetworkGame`, `TorneoIAGame`, `GuestBotsGame`) pasa una prop `facade`.
- **Geometría (`geometryUtils.js`):** fichas `84×42px`, `FICHA_GAP=1.5px`, 8 fases replicadas en `projectNext`.
- **Jerarquía de turnos y cursor estricto:** atril activo `#00ff66` `5px` (`box-sizing: border-box`, `0px` *layout shift*) + fondo `#111b27`; espera `opacity: 0.58`; `cursor: pointer` solo en fichas propias jugables en turno y en `.interactive-rect` con ficha seleccionada.
- **2 clics estrictos (sin Smart Tap):** clic 1 selecciona (re-clic deselecciona), clic 2 en `.interactive-rect` envía la jugada (`BarraColocar.jsx` conservada para móvil/táctil).
- **Vuelo confirmado de ficha (`vueloCoordenadas.js`, `useVueloFicha.js`, `FichaVoladoraOverlay.jsx`):** portal dentro de `.responsive-stage` (`1440×820`), disparo único en `board.length === prev + 1` (`delta === 1`), oculta `.tile-slot` destino (`opacity: 0`) durante ~300–350 ms (respaldo ~450 ms), origen exacto (`data-tile-key`) si la mano está abierta o centro `.tiles-container` (`data-player-id`) si está enmascarada, cancelación limpia ante interrupciones.
- **Audio (`audioEngine.js`, `useSonidosJuego.js`):** `audio.muted` (preserva `mp3Activos` en `OFF→ON`) + `masterGain` Web Audio; `golpe` suena al aterrizaje (`delta === 1`).

---

## 6. Estructura Real del Repositorio y API Principal

```text
domino-wlopera/
├── AGENTS.md, GEMINI.md, rules.md, agente.md, antigravity.md, archivos.md, run.bat
├── .agents/skills/          # 7 skills v2
├── docs/CLOUDFLARE_TUNNEL.md & docs/archivo/
├── plan/                    # resumen.md, guia.md, domino_v2_aprobada.md, GEMINI_WEB_CONTEXTO.md
├── backend/
│   ├── server.js            # :3001 unificado (REST + Socket.IO + frontend/dist)
│   ├── core/reglasDomino.js # Caja negra pura
│   ├── db/sqlite.js         # node:sqlite WAL -> data/domino_v2.db
│   ├── services/            # authService, inviteService, geminiGuard, securityService
│   ├── routes/              # rutasAuth, rutasInvitaciones, rutasAdmin
│   ├── network/             # identidad, salas, sesionJuego (N4)
│   ├── bot-engine/          # Motor N1-N4, persistenciaBots, auditorPartida, sesionBotsAvanzados, rutasBotsAvanzados, sesionGuest
│   ├── torneo-ia/           # equiposService, torneoEngine, runnerHeadlessIA, sesionTorneoIA, persistenciaService, rutasTorneoIA
│   ├── bots_ia_saves/ & torneos_ia_saves/
│   └── test/                # 9 suites CLI (npm test)
└── frontend/src/
    ├── App.jsx, main.jsx
    ├── context/             # AuthContext, BotsAvanzadosContext, NetworkContext, TorneoIAContext
    ├── components/          # Compartidos + botsAvanzados/ + network/ + torneoIA/ + v2/
    ├── hooks/               # useVueloFicha, useSonidosJuego, useBarajando, useEsc, useMovil
    └── utils/               # geometryUtils (+ Regression), vueloCoordenadas, audioEngine, backendUrl, devColors, nombre, pantallaCompleta
```

**REST principales:** `/api/token`, `/api/validar-clave-bots`, `/api/auth/{public-status,login,me,logout}`, `/api/invite/{validar/:token,ingresar,iniciar-partida,crear,listar}`, `/api/admin/{overview,invites,users,gemini,security/status,blocked-ips,security-events,db/purge,kill-switch}`, `/api/bots-ia/{config,coach-mc,coach-gemini,resumen-mano,partidas,replay-actual,auditar-partida,preguntar-jugada}`, `/api/torneo-ia/{saves,crear,importar,:id,:id/exportar,:id/equipo/:t,:id/grupo/:p/:g,:id/simular}`.

**Sockets principales:** `bots_ia_*` · `sala_*` (+ `crear_partida`, `obtener_partidas_locales`, `desalojar_y_ocupar_silla`, `iniciar_juego`, `request_invite_ticket`) · `torneo_ia_*` · `guest_*` + `gemini_guard_status` · `public_access_status` / `public_access_locked` / `admin_security_alert` / `security_flood_disconnect`.

---

## 7. Líneas Rojas (Para Cualquier Propuesta de Cambio)
1. Nunca mezclar estado/eventos entre `BOTS_IA`, `HUMANO`, `TORNEO_IA`, `GUEST` y `SUPER_ADMIN_MONITOR`.
2. Nunca acoplar `Table.jsx` ni `PlayerHand.jsx` a un Context (usar siempre `facade`).
3. No modificar `backend/core/reglasDomino.js` por temas de UI, sockets o SQLite.
4. Jamás exponer `hands` o `dealtHands` rivales mientras `gameOver === false` (ni en `Coach`/Gemini).
5. Cero dependencias pesadas innecesarias (ni `react-router`, ni drivers SQLite nativos externos, ni librerías de estado global).
6. Validar cambios con `npm --prefix backend test` (9 suites), `node frontend/src/utils/geometryRegression.mjs`, `npm --prefix frontend run lint` y `npm --prefix frontend run build`.
