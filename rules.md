# Reglas Inviolables de Ingeniería (`rules.md`) — Dominó WLOPERA v2

> **Autoridad:** Constitución técnica maestra del repositorio `c:\2026\domino-wlopera`. Su resumen ejecutivo se carga automáticamente en cada sesión mediante [AGENTS.md](./AGENTS.md) y [GEMINI.md](./GEMINI.md). Ningún agente o refactorización puede infringir estas reglas sin autorización explícita del propietario.

---

## 1. Stack Tecnológico y Estándar de Código

1. **Frontend obligatorio:** **React 19** (`react 19.2.8`) + **Vite 8** (`vite 8.2.2`), JavaScript ESM y componentes modulares. Linter oficial: **Oxlint** (`npm --prefix frontend run lint`).
2. **Backend obligatorio:** **Node.js 22+ (CommonJS)** + **Express 5** (`express 5.2.1`) + **Socket.IO v4** (`socket.io 4.8.3`) + **JWT** (`jsonwebtoken 9.0.3`) + **`node:sqlite` WAL** (`DatabaseSync`). Entrypoint único: `backend/server.js` (puerto `:3001` sirviendo API REST, WebSockets y `frontend/dist`).
3. **Legibilidad sobre brevedad:** Priorizar siempre código **legible, explícito y modular** por encima de expresiones crípticas o ternarios anidados.
4. **Cero dependencias innecesarias:** No añadir routers externos ni librerías de estado global (enrutamiento por estado en `App.jsx` con React Context nativo).

---

## 2. Líneas Rojas de Arquitectura (v2)

### 2.1 Aislamiento Estricto de Canales y Modos
El servidor v2 separa estrictamente **5 canales Socket.IO** que jamás deben mezclar estado, eventos, autenticación ni persistencia:

| Canal | Autenticación | Orquestador Backend | Consumidor Frontend | Prefijo de Eventos |
| :--- | :--- | :--- | :--- | :--- |
| **Bots Avanzados (`BOTS_IA`)** | JWT `ADMIN`/`SUPER_ADMIN` + `CLAVE_MODO_BOTS` | `backend/bot-engine/rutasBotsAvanzados.js` + `sesionBotsAvanzados.js` | `BotsAvanzadosContext.jsx` + `BotsAvanzadosGame.jsx` | `bots_ia_*` |
| **Multijugador N4 (`HUMANO`)** | JWT (`POST /api/token` o invitación `?salaId=&ticket=`) | `backend/network/salas.js` + `sesionJuego.js` | `NetworkContext.jsx` + `NetworkGame.jsx` | `sala_*`, `crear_partida`, `obtener_partidas_locales`, `desalojar_y_ocupar_silla`, `iniciar_juego`, `request_invite_ticket` |
| **Torneo Bots IA (`TORNEO_IA`)** | JWT `ADMIN`/`SUPER_ADMIN` + `CLAVE_MODO_BOTS` | `backend/torneo-ia/rutasTorneoIA.js` + `sesionTorneoIA.js` | `TorneoIAContext.jsx` + `TorneoIAGame.jsx` | `torneo_ia_*` |
| **Invitado VIP (`GUEST`)** | JWT `GUEST` (vía `?invite=<token_48_hex>`) | `backend/bot-engine/sesionGuest.js` | `InvitacionGuestView.jsx` + `GuestBotsGame.jsx` | `guest_*`, `gemini_guard_status` |
| **Monitor Seguridad (`SUPER_ADMIN_MONITOR`)** | JWT `SUPER_ADMIN` | `backend/server.js` + `services/securityService.js` | `AuthContext.jsx` + `AlertaSeguridadModal.jsx` | `public_access_status`, `public_access_locked`, `admin_security_alert` |

**Prohibición:** Nunca acoplar `Table.jsx` ni `PlayerHand.jsx` directamente a ningún Context de modo; cada vista de mesa en vivo debe construir un objeto fachada (`game` prop).

### 2.2 Core Puro como Caja Negra (`backend/core/reglasDomino.js`)
- `backend/core/reglasDomino.js` es la única fuente de verdad para mazo, validez legal (`isJugadaValida`), rotación de turnos (`nextTurn`), equilibrio en puntas iguales (`elegirExtremoEquilibrado`), inventario de pintas (`calcularInventarioPintas`) y cierres (`evaluarCierre`).
- Prohibido modificarlo por temas de UI, CSS, geometría, SQLite o sockets.
- Prohibido añadirle dependencias hacia Express, Socket.IO, SQLite, Gemini o `bot-engine`.

### 2.3 Contratos Inmutables de Datos, Persistencia y Seguridad
1. **Enmascaramiento estricto:** Mientras `gameOver === false`, en Multijugador, Bots Avanzados (con Juego Limpio), Torneo Bots IA (`HUMAN_VS_BOTS`) y Guest VIP, toda mano ajena (`hands[pid]`) y `dealtHands[pid]` debe viajar como `{ left: null, right: null, masked: true }`.
2. **Separación de persistencia:**
   - **SQLite WAL:** `backend/data/domino_v2.db` (tablas `users`, `invites`, `match_attempts`, `blocked_ips`, `security_events`, `app_settings`). En pruebas automatizadas usar siempre rutas temporales de BD para no ensuciar datos reales.
   - **Bots Avanzados:** `backend/bots_ia_saves/` (1 JSON por partida).
   - **Torneo Bots IA:** `backend/torneos_ia_saves/` (`tipoTorneo: "BOTS_AVANZADOS"` obligatorio en importación).
   - Prohibido mezclar directorios o omitir sanitización contra *path traversal*.
3. **Invitaciones VIP (`inviteService.js`):**
   - Defaults: `max_uses = 5` partidas completas a `100` pts, `expires_at = +4h`, gracia de reconexión **`5 min`** (`ABANDONED_TIMEOUT` / `ABANDONED`).
   - Descuento atómico en SQLite (`UPDATE ... WHERE token = ? AND status = 'ACTIVE' AND used_count < max_uses AND expires_at > CURRENT_TIMESTAMP`) solo al iniciar partida.
4. **`GeminiGuard` (`services/geminiGuard.js`):**
   - Máximo **`2` mesas `GUEST` simultáneas** con plaza Gemini; excedentes juegan `N4` local con aviso y promoción automática al liberarse plaza `< 2`.
   - Ante `HTTP 429` / `RESOURCE_EXHAUSTED`, apaga Gemini globalmente, registra evento y alerta al `SUPER_ADMIN`.
   - Los bots de reemplazo `N4` en Multijugador **no consumen** plazas `GUEST`.
5. **Seguridad Activa en 6 capas (`services/securityService.js`):**
   - Raíz Zero Trust (`AccesoRestringido.jsx` sin Socket.IO).
   - `io.use` con JWT obligatorio y tope global de **`16` sockets**.
   - `app.set('trust proxy', 1)` (`CF-Connecting-IP` → `X-Forwarded-For` → `req.ip`) + `blocked_ips` automático (`>= 5` fallos Admin / `>= 10` tokens inválidos).
   - `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, CORS estricto, límite de payload (`<= 32 KB` público/guest) y anti-flood Socket.IO.
   - Detector de anomalías (`admin_security_alert`) + Kill Switch en 2 niveles (`lock_public` Nivel A / `shutdown` Nivel B).

---

## 3. Invariantes Matemáticas y de Bots Avanzados

1. **Conteo lineal de pintas:** cada ficha mixta `[a|b]` suma `1` a `a` y `1` a `b`; cada **doble** `[p|p]` suma **una sola vez**.
2. **Constantes:** `TOTAL_FICHAS_POR_PINTA = 7`, `faltantes[p] = 7 - jugadas[p]`, `TOTAL_PIPS_MAZO = 168`, `WIN_SCORE = 100`, `MAX_REBARAJADOS_DOBLES = 1`.
3. **Reglas de mesa:** salida `[6|6]` obligada cuando `requireDoubleSix === true`; prohibido colocar doble sobre doble; cierre por `empty_hand`, `auto_deadlock` o `deadlock` (`consecutivePasses >= 4`).
4. **Separación de creencias (`modeloCreencias.js`):**
   - **Capa A (100% certeza matemática):** única válida para legalidad y veto de tranca.
   - **Capa B (probabilística pura del tablero, sin tiempos de jugada):** solo para ponderar Monte Carlo, Solver Exacto y contexto de Gemini.
5. **Protección de bucles y Event Loop:**
   - Determinizador con tope de reintentos (`50`), playouts MC `<= 60` turnos, `setImmediate` en lotes y simulaciones headless.
   - `MemoriaPublica` instanciada por sesión/partido y liberada explícitamente al finalizar o `stop()`.

---

## 4. Invariantes de UI, Geometría, 2 Clics y Vuelo de Ficha

1. **`ResponsiveStage` (`1440×820`):** escala uniforme `--k` y rotación automática `90°` en móvil vertical. Toda medición de vuelo usa `vueloCoordenadas.js`.
2. **Paridad geométrica (`geometryUtils.js`):** cualquier cambio en la máquina de estados de 8 fases debe replicarse en `projectNext`.
3. **Jerarquía de turnos y cursor estricto:** atril activo `#00ff66` `5px` (`box-sizing: border-box`, `0px` *layout shift*) + fondo `#111b27`; espera `opacity: 0.58`; `cursor: pointer` exclusivamente en fichas jugables propias en turno y en `.interactive-rect` con ficha seleccionada.
4. **2 clics estrictos (sin Smart Tap) + vuelo confirmado:** clic 1 selecciona (re-clic deselecciona), clic 2 en `.interactive-rect` envía la jugada; vuelo disparado únicamente cuando `board.length === prev + 1` (`delta === 1`), destino oculto temporalmente (`opacity: 0`) durante ~300–350 ms (respaldo ~450 ms) y cancelación inmediata ante interrupciones.
5. **Audio:** `audioEngine.js` usa `audio.muted` (sin pausar ni borrar `mp3Activos`) + `masterGain` Web Audio; `useSonidosJuego.js` dispara `golpe` al aterrizaje (`delta === 1`).

---

## 5. Control de Calidad y Validación Obligatoria

| Tipo de cambio | Validación mínima obligatoria |
| :--- | :--- |
| **Cualquier `.js` del backend** | `node --check <archivo_modificado>` |
| **Core, Bots, Torneo IA, Red, SQLite, Guest, GeminiGuard, Seguridad o Admin** | `npm --prefix backend test` (9 suites) o la suite específica afectada |
| **Geometría (`frontend/src/utils/geometryUtils.js`)** | `node frontend/src/utils/geometryRegression.mjs` |
| **Componentes/hooks/CSS del frontend React** | `npm --prefix frontend run lint` y (en cambios estructurales) `npm --prefix frontend run build` |

---

## 6. Formato de Reporte para Cambios de Código

Al cerrar correcciones o ajustes puntuales de código, incluir:
- **Causa raíz:** 1 oración precisa.
- **Archivos modificados:** rutas exactas con enlace clicable.
- **Cambio realizado:** resumen conciso del ajuste quirúrgico.
- **Validación realizada:** comando ejecutado y resultado real observado.
