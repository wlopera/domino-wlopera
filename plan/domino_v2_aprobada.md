# Especificación Aprobada y Hoja de Ruta — Dominó WLOPERA v2 (`plan/domino_v2_aprobada.md`)

> **Estado:** IMPLEMENTADA (7/7 etapas completadas y verificadas en código y pruebas automatizadas).  
> **Nota de actualización post-implementación:**  
> - El driver SQLite seleccionado y en producción es **`node:sqlite`** nativo (`DatabaseSync`, Node.js 22+).  
> - La interacción táctil *Smart Tap* fue reemplazada por **2 clics estrictos + vuelo animado de ficha** (`vueloCoordenadas.js`, `useVueloFicha.js`, `FichaVoladoraOverlay.jsx`) junto con jerarquía visual de turnos y cursor estricto.  
> - Bots Avanzados incorporó además persistencia por partida (`backend/bots_ia_saves/`), auditoría Monte Carlo post-ronda (`auditorPartida.js`) y consultas en caliente a Gemini (`ConsultorJugadaGemini.jsx`).  
> - El Multijugador soporta invitación directa por URL (`?salaId=<id>&ticket=<ticket>`) mientras el acceso público esté habilitado.  
> **Repositorio objetivo:** `domino-wlopera` (puerto único unificado `:3001`).  
> **Stack:** Backend Node.js CommonJS (Express 5 + Socket.IO v4 + JWT + SQLite en modo WAL) · Frontend React 19 + Vite 8 + Oxlint.  
> **Despliegue:** Proceso único unificado en `:3001` (API REST + WebSockets + `frontend/dist`) ejecutado bajo demanda desde la laptop del propietario y expuesto temporalmente por **Cloudflare Tunnel** (`cloudflared`).

---

## 1. Alcance Funcional Aprobado

### 1.1 Los 3 Únicos Modos Conservados (100% Bots Avanzados)
1. **Bots Avanzados (`N1–N4`):**
   - Partida individual 1 humano vs. 3 bots configurables (`N1–N4`).
   - Modo exclusivo al que acceden los **Invitados VIP (`GUEST`)** (fijo en `N4`, UI ultra-limpia).
   - Para **Admin / Super Admin**, conserva el selector de niveles `N1–N4` y el **Modal Analizador IA**.
2. **Multijugador en Red (migrado 100% a Bots Avanzados `N4`):**
   - Salas privadas en tiempo real con autenticación JWT, invitaciones y reconexión.
   - **Regla IA:** Toda silla vacía o jugador desconectado es asumida automáticamente por **Bot Avanzado `N4`** (`BotDecisionService` + `MemoriaPublica` por sala/mano, sin consumir cupo Gemini de invitados y con liberación estricta de memoria al cierre de mano/sala). Se elimina por completo el bot clásico.
3. **Torneo Mundial con Bots Avanzados (`torneo-ia`):**
   - Campeonato de 16 selecciones × 2 jugadores en 3 fases Round Robin ida y vuelta a `100` puntos (`N1` headless, `N2` visible, `N4` humano).
   - En esta etapa conserva su persistencia actual en `backend/torneos_ia_saves/` para no introducir riesgo innecesario sobre lo ya verificado.

### 1.2 Módulos Eliminados de Raíz (Podados en Etapa 1)
- ❌ Modo Estudio (`sesionEstudio.js`, `StudyDashboard`, `DevConsole`, `RepartoModal`, `Semaforo`, `GameContext.jsx`, voces criollas).
- ❌ Motores Clásicos Antiguos (`analysis-engine`, `knowledge-engine`, `rule_*.json`, `MIV`, `MORF`, `analista/`, `analista-nativo/`).
- ❌ Torneo Clásico (`backend/torneo/`, `frontend/src/components/torneo/`).
- ❌ Análisis de Bots (`backend/bot-analisis/`, `frontend/src/components/botAnalisis/`).
- ❌ Entrenamiento Interactivo (`backend/entrenamiento/`, `frontend/src/components/entrenamiento/`).
- ❌ Laboratorio de Replay (`LaboratorioEstudio`) y herramientas de depuración / importación-exportación JSON en UI.

### 1.3 Invariantes Matemáticas y Geometría Heredadas (Intactas)
- **Core puro (`backend/core/`):** Extraído sin dependencias a motores clásicos. Mantiene las reglas del Dominó Venezolano Doble-6 (28 fichas, parejas `{0, 2}` vs `{1, 3}`, meta `100` pts, constante `168` pts, dobles suman `1` en inventario de pintas, equilibrio en puntas iguales, prohibición de doble sobre doble, re-barajado automático máx. 1 vez con `>= 4` dobles, cierres por `empty_hand`, `auto_deadlock` y `deadlock` por `4` pases consecutivos).
- **Enmascaramiento anti-trampas:** Mientras `gameOver === false`, todas las manos ajenas y `dealtHands` rivales viajan como `{ left: null, right: null, masked: true }`.
- **Geometría verificada:** `ResponsiveStage.jsx` (`1440×820` con rotación `90°` móvil), `geometryUtils.js` (8 fases), `Table.jsx`, `PlayerHand.jsx` (patrón fachada), `Tile.jsx`, `BarajandoOverlay.jsx` y `audioEngine.js`.

---

## 2. Control de Acceso, Roles y Sistema de Invitaciones VIP

### 2.1 Roles Estrictos
1. **`SUPER_ADMIN` (Único):**
   - Credenciales maestras desde `backend/.env` (`SUPER_ADMIN_USER`, `SUPER_ADMIN_KEY`), único registro con rol `SUPER_ADMIN` en SQLite.
   - Acceso total a los 3 modos + **Panel de Control Super Admin** (gestión completa de SQLite, invitaciones, Admins, `blocked_ips`, `security_events`, toggle Gemini, alertas de ataque y Kill Switch).
2. **`ADMIN` (y acceso actual por clave):**
   - Usuario/contraseña con hash `crypto.scryptSync` en SQLite (o clave maestra compatible para transición).
   - Acceso ilimitado a los 3 modos operativos y al Modal Analizador IA; **sin** acceso al Panel Super Admin ni a controles destructivos/Kill Switch (`403 Forbidden`).
3. **`GUEST` (Invitado VIP — Solo por URL Personalizada):**
   - Sin usuario ni contraseña. Entra únicamente vía `https://<dominio-tunel>/?invite=<token_48_hex>`.
   - Valida el token en SQLite → muestra pantalla móvil limpia con saldo (`5/5`), tiempo restante de expiración y campo obligatorio de **apodo** (sanitizado, máx. `20` chars, alfanumérico/espacios).
   - Recibe JWT con `role: 'GUEST'` y entra directo a **1 humano vs. 3 bots avanzados (`N4`)**.

### 2.2 Reglas Exactas de Cuota, Expiración y Desconexión (`GUEST`)
- **Cupo por defecto:** `max_uses = 5` partidas completas a `100` puntos (configurable por Super Admin al crear el enlace).
- **Expiración por defecto:** `4 horas` desde su creación (configurable por Super Admin al crear el enlace). Al vencer, el estado pasa a `EXPIRED` y bloquea nuevas partidas.
- **Descuento atómico:** `used_count` se incrementa en `+1` **únicamente** cuando el invitado pulsa *"Iniciar Nueva Partida"*, mediante `UPDATE` condicional atómico en SQLite (`WHERE token = ? AND status = 'ACTIVE' AND used_count < max_uses`).
- **Gracia de reconexión (`5 minutos`):**
  - Si el invitado recarga (`F5`), cambia de app (WhatsApp) o pierde conexión, su partida permanece viva en RAM durante **5 minutos**; al reconectar dentro de ese plazo reanuda sin gastar otro uso.
  - Si transcurren **> 5 minutos sin reconectarse** (o pulsa *"Salir / Abandonar"*), la sesión se destruye, se libera la RAM y el intento queda registrado como `ABANDONED_TIMEOUT` / `ABANDONED` en SQLite (uso consumido).
- **Agotamiento (`5/5`):** Al completar/consumir los `5` usos, la invitación cambia a `EXHAUSTED` y se muestra pantalla de agradecimiento.

### 2.3 UX / UI Adaptativa Mobile-First
- **Vista `GUEST`:** Sin selector de modos, sin Modal Analizador IA, sin botones de depuración/replay. HUD minimalista (`Nosotros vs Ellos`, `Partidas: X/5`, sonido, salir), **2 clics estrictos con vuelo animado de ficha** *(sustituyó al Smart Tap inicial)* y pantalla de fin de partida con *"Jugar otra partida (quedan X/5)"*.
- **Vista `ADMIN` / `SUPER_ADMIN`:** Selector de los 3 modos, Modal Analizador IA en Bots Avanzados, selector `N1–N4` y (solo `SUPER_ADMIN`) botón **Panel Super Admin**.

---

## 3. `GeminiGuard` — Cupo Rotativo de 2 Mesas y Protección de Cuota

Controlador centralizado en `backend/services/geminiGuard.js`:
1. **Cupo rotativo de 2 plazas para mesas `GUEST`:**
   - Máximo **2 mesas de invitados** pueden usar Gemini AI de forma simultánea.
   - Si hay 3, 4 o 5 mesas de invitados activas, las mesas excedentes juegan con `N4` **motor táctico local** (Monte Carlo + Solver Exacto Alpha-Beta + Heurística) y reciben notificación clara en pantalla: *"Alta demanda: jugando con motor táctico local."*
   - En cuanto una de las 2 mesas con Gemini finaliza o expira (> 5 min), la plaza libre se **reasigna automáticamente** a la siguiente mesa activa en espera y se le notifica: *"IA avanzada activada en tu mesa."*
2. **Detección automática de cuota agotada (`HTTP 429` / `RESOURCE_EXHAUSTED`):**
   - Apaga Gemini globalmente (`gemini_enabled = false` en SQLite y memoria), notifica a todas las mesas activas, registra el evento en `security_events` y dispara alerta al Super Admin (y Telegram si está configurado).
3. **Control manual:** El Super Admin puede activar o desactivar Gemini globalmente en cualquier momento desde su Panel.

---

## 4. Arquitectura de Seguridad Activa (6 Capas)

1. **Capa 1 — Zero Trust en Raíz:** Visitantes sin `?invite=TOKEN` válido ni sesión JWT Admin reciben únicamente pantalla mínima *"Acceso Restringido"* sin inicializar Socket.IO ni reservar memoria.
2. **Capa 2 — Auth Obligatoria en Socket.IO (`io.use`) y Tope Global:** Rechaza conexiones sin JWT válido antes de asignar recursos. Tope máximo global de **`16` sockets simultáneos**.
3. **Capa 3 — Rate Limiting + Blacklist Automática (`blocked_ips`):**
   - Activa `app.set('trust proxy', 1)` leyendo `CF-Connecting-IP` / `X-Forwarded-For` para identificar IPs reales detrás del túnel sin autobloquear `127.0.0.1`.
   - Bloquea la IP en SQLite (`403 Forbidden` inmediato) ante `>= 5` intentos fallidos de login Admin (en 15 min) o `>= 10` consultas con tokens inválidos/agotados/expirados (en 1 min).
4. **Capa 4 — Endurecimiento HTTP, CORS y Anti-Flood:**
   - Cabeceras de seguridad (`X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer` para no filtrar `?invite=TOKEN`).
   - CORS restringido al dominio del túnel y `localhost:3001`.
   - Límite de payload JSON (`<= 32 KB` en rutas públicas/guest) y anti-flood en Socket.IO (desconexión + registro ante ráfagas anormales).
5. **Capa 5 — Detector de Anomalías + Modal de Alerta al Super Admin:**
   - Monitorea picos de `401/403`, saturación de `16` sockets y bloqueos recientes.
   - Emite evento en tiempo real al `SUPER_ADMIN` abriendo un **Modal de Alerta de Seguridad** (con detalle de IP, conteo y botón inmediato para activar Bloqueo Público o Apagado Total) + notificación opcional por Telegram.
6. **Capa 6 — Kill Switch en 2 Niveles:**
   - **Nivel A — Bloqueo Público (por defecto):** Expulsa todos los sockets `GUEST`, bloquea nuevas entradas públicas con `503` y **mantiene vivo únicamente al `SUPER_ADMIN`** para auditar SQLite, revisar `blocked_ips` y decidir si reabre o apaga.
   - **Nivel B — Apagado Total Limpio:** Cierra Express/Socket.IO, cierra SQLite (`db.close()`) y finaliza el proceso Node.js.

---

## 5. Persistencia SQLite (`backend/data/domino_v2.db`)

Modo `PRAGMA journal_mode = WAL` usando el módulo nativo **`node:sqlite`** (`DatabaseSync`, Node.js 22+). Tablas principales:
- `users`: `id`, `username` (único), `password_hash`, `role` (`SUPER_ADMIN | ADMIN`), `active`, `created_at`.
- `invites`: `id`, `token` (48 hex único), `label`, `max_uses` (default `5`), `used_count` (default `0`), `status` (`ACTIVE | EXHAUSTED | EXPIRED | REVOKED`), `expires_at` (default `+4h`), `created_at`, `last_used_at`.
- `match_attempts`: `id`, `invite_id` (FK), `attempt_number` (`1..5`), `guest_nickname`, `client_ip`, `status` (`IN_PROGRESS | COMPLETED | ABANDONED_TIMEOUT | ABANDONED`), `score_human`, `score_bots`, `winner`, `used_gemini`, `started_at`, `ended_at`.
- `blocked_ips`: `ip` (PK), `reason`, `attempts_count`, `blocked_at`.
- `security_events`: `id`, `event_type`, `severity`, `client_ip`, `details_json`, `created_at`.
- `app_settings`: `key` (PK), `value`, `updated_at` (`gemini_enabled`, `public_access_enabled`, etc.).

El **Panel Super Admin** dispone de operaciones auditables para listar, filtrar, crear, revocar, resetear usos, desbloquear IPs y **depurar/limpiar/borrar registros en SQLite**.

---

## 6. Hoja de Ruta Incremental (7 Etapas Verificables)

| Etapa | Alcance Principal | Verificación Visual (Usuario) | Pruebas Automatizadas Obligatorias |
| :--- | :--- | :--- | :--- |
| **Etapa 1** | Verificar Node/SQLite, extraer `backend/core/` puro, podar módulos eliminados y unificar servidor en `:3001` (`frontend/dist`). | Inicio limpio con los 3 modos desde `http://localhost:3001`. | `node --check`, `backend/test/core_reglas.js`, `bot_engine.js`, `torneo_ia_engine.js`, `geometryRegression.mjs`, `npm run lint`, `npm run build`. |
| **Etapa 2** | Migrar Multijugador (`sesionJuego.js`) 100% a **Bots Avanzados `N4`** + `MemoriaPublica` por sala/mano. | Crear sala Multijugador y ver sillas robot/desconectadas jugar con `N4`. | `backend/test/multijugador_n4.js` (partida completa, desconexión/reemplazo `N4`, enmascaramiento estricto, limpieza de memoria). |
| **Etapa 3** | SQLite WAL (`domino_v2.db`), roles `SUPER_ADMIN`/`ADMIN`/`GUEST`, invitaciones (`5` partidas / `4h`), consumo atómico y pantalla Zero Trust. | Raíz bloqueada sin token, acceso con `?invite=...` mostrando saldo `5/5` y tiempo restante, login `SUPER_ADMIN`. | `backend/test/sqlite_invites.js` (válido, inválido, expirado 4h, revocado, 10 clics concurrentes, `5/5` `EXHAUSTED`, sanitización). |
| **Etapa 4** | Flujo `GUEST` directo a Bots `N4`, UI ultra-limpia Mobile-First (*Smart Tap*), y temporizador de gracia de **5 minutos** ante desconexión. | Jugar como invitado en vista móvil, recargar `F5`, desconectar y reconectar antes/después de 5 min. | `backend/test/guest_session.js` (enmascaramiento, reconexión sin doble cobro, timeout `ABANDONED_TIMEOUT`, bloqueo de rutas Admin/Torneo a `GUEST`). |
| **Etapa 5** | `GeminiGuard`: cupo rotativo de **2 plazas** para mesas `GUEST`, avisos en UI, reasignación automática al bajar `< 2` y apagado por `429`. | Abrir 3 pestañas de invitados y ver el paso automático de local → IA al cerrarse una de las 2 primeras. | `backend/test/gemini_guard.js` (5 mesas simultáneas, reasignación `< 2`, simulación `HTTP 429`, prioridad de toggle manual). |
| **Etapa 6** | Seguridad Activa (6 capas): `io.use` (tope `16` sockets), `trust proxy`, `blocked_ips`, cabeceras/CORS/anti-flood, Modal de Alerta y Kill Switch (Niveles A y B). | Simular fallos para ver bloqueo automático de IP, Modal de Alerta en Super Admin y Bloqueo Público. | `backend/test/security_layers.js` (socket sin JWT, socket #17 rechazado, blacklist 5/10 intentos, payload gigante, anti-flood, Kill Switch Nivel A). |
| **Etapa 7** | Panel Super Admin completo (CRUD invitaciones, auditoría de hasta 5 intentos, depuración SQLite, `blocked_ips`, switch Gemini, Kill Switch) + guía Cloudflare Tunnel. | Prueba real desde celular con 4G/5G a través de túnel HTTPS. | `backend/test/e2e_admin_panel.js` + corrida completa (`npm test`) + `geometryRegression.mjs` + `npm run lint` + `npm run build`. |
