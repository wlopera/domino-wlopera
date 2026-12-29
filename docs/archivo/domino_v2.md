# Plano Maestro de Arquitectura y Especificación — Dominó WLOPERA v2 (`antigravity.md`)

> **Versión del Producto:** `2.0.0` (Reingeniería Comercial Enfocada)  
> **Destinatario:** **Antigravity IDE** (Agente Desarrollador)  
> **Autores:** Arquitectos y Diseñadores del Proyecto  
> **Naturaleza del Proyecto:** Nuevo repositorio limpio (`domino-wlopera-v2`), separado físicamente del proyecto original `v1` (el cual debe permanecer intacto como respaldo personal).

---

## 0. Contexto Operativo e Infraestructura Real

1. **Alojamiento Bajo Demanda (On-Premise / Laptop Host):**
   - La aplicación **NO** se desplegará en plataformas gratuitas con suspensión (como Render/Vercel).
   - Se ejecutará directamente desde la laptop del propietario (`localhost:3001`) y se expondrá temporalmente hacia internet mediante un túnel HTTPS seguro (ej. **Cloudflare Tunnel** / `ngrok`) únicamente cuando se desee invitar a amigos a jugar o probar el sistema.
   - Al cerrar el servidor en la laptop, el acceso externo desaparece por completo.
2. **Proceso Único Unificado:**
   - En producción/uso real, el backend en **Node.js + Express 5 + Socket.IO v4** servirá tanto la API REST, los WebSockets y el `build` estático de **React 19** (`frontend/dist`) desde un **único puerto (`3001`)**.
3. **Persistencia Local Permanente:**
   - Se utiliza **SQLite** (`better-sqlite3`) almacenado en un único archivo local (`backend/data/domino_v2.db`), eliminando todas las carpetas de archivos JSON planos de la `v1`.
4. **Enfoque Mobile-First:**
   - Los invitados accederán principalmente desde sus **teléfonos celulares** (enlaces compartidos por WhatsApp). Toda la experiencia debe ser fluida, táctil y libre de ruido visual.

---

## 1. Alcance Funcional: Qué se Conserva, Qué se Adapta y Qué se Elimina

### 1.1 Los 3 Módulos Operativos Conservados (Únicos Modos en `v2`)
1. **Bots Avanzados (`N1–N4`):**
   - Juego individual contra 3 bots configurables.
   - Es el modo exclusivo al que acceden los **Invitados VIP** (con bots `N4` por defecto).
   - Para usuarios **Admin / Super Admin**, conserva el **Modal Analizador IA**.
2. **Multijugador en Red:**
   - Salas privadas en tiempo real con autenticación JWT, invitaciones y reconexión.
   - **Regla de IA en Multijugador:** Toda silla vacía o jugador desconectado será asumida automáticamente por un **Bot Avanzado nivel `N4`** (se elimina el bot clásico).
3. **Torneo Mundial con Bots Avanzados:**
   - Campeonato de 16 selecciones en 3 fases Round Robin ida y vuelta a `100` puntos impulsado exclusivamente por el motor `bot-engine`, persistiendo su estado en SQLite.

### 1.2 Módulos y Código de `v1` que se ELIMINAN por Completo (No Migrar)
* ❌ **Modo Estudio** (`sesionEstudio.js`, `StudyDashboard`, `DevConsole`, `RepartoModal`, `Semaforo`, voces criollas).
* ❌ **Motores Clásicos Antiguos** (`analysis-engine`, `knowledge-engine`, reglas AST JSON `rule_*.json`, matrices `MIV` y `MORF`).
* ❌ **Torneo Clásico** (`backend/torneo/`).
* ❌ **Análisis de Bots** (`backend/bot-analisis/`).
* ❌ **Entrenamiento Interactivo / Domino Trainer** (`backend/entrenamiento/`).
* ❌ **Laboratorio de Replay (`LaboratorioEstudio`)** y cualquier botón/modal de depuración o importación/exportación de JSON en la interfaz.

### 1.3 Invariantes Matemáticas y Técnicas Heredadas de `v1` (Intactas)
* **Reglas del Dominó Venezolano (`core/`):** Doble-6 (28 fichas), parejas `{0, 2}` vs `{1, 3}`, meta de `100` puntos, constante de `168` puntos totales, equilibrio en puntas iguales, prohibición de doble sobre doble, re-barajado automático (máx. 1 vez) si alguien recibe `>= 4` dobles, cierre por `empty_hand`, `auto_deadlock` o `deadlock` (`4` pases consecutivos).
* **Enmascaramiento Anti-Trampas:** Mientras `gameOver === false`, todas las fichas ocultas viajan al cliente como `{ left: null, right: null, masked: true }`.
* **Geometría de Mesa Verificada:** Se reutiliza exactamente `frontend/src/utils/geometryUtils.js` (serpiente/espiral de 8 fases, lienzo `1440×820` en `ResponsiveStage.jsx` con rotación automática de `90°` en móviles verticales), `Table.jsx`, `PlayerHand.jsx`, `BarajandoOverlay.jsx` y `audioEngine.js`.

---

## 2. Control de Acceso, Roles y Sistema de Invitaciones VIP

Se elimina cualquier clave estática para usuarios finales. Todo el control de acceso reside en SQLite bajo **3 roles estrictos**:

### 2.1 Super Admin (`SUPER_ADMIN` — Único)
* **Unicidad:** Solo puede existir **1 registro** con rol `SUPER_ADMIN` en la base de datos.
* **Autenticación:** Ingresa con usuario y clave maestra restringida configurada en `backend/.env` (`SUPER_ADMIN_USER` y `SUPER_ADMIN_KEY`).
* **Privilegios:**
  * Acceso ilimitado a los 3 modos operativos.
  * Acceso exclusivo al **Panel de Control Super Admin** (crear/revocar invitaciones, gestionar usuarios Admin, interruptor manual de Gemini AI, visor de IPs bloqueadas, historial de partidas y botón **Kill Switch** para apagar el servidor).

### 2.2 Admin / Usuario Autorizado (`ADMIN`)
* **Autenticación:** Ingresa con usuario y contraseña almacenados en SQLite (hash seguro con `crypto.scryptSync` o `bcrypt`).
* **Privilegios:** Acceso ilimitado (sin tope de 5 partidas) a los 3 modos operativos y al Modal Analizador IA, pero **sin** acceso a controles destructivos del servidor ni creación de otros administradores.

### 2.3 Invitado VIP (`GUEST` — Solo por URL Personalizada)
* **Ingreso sin registro:** No tiene usuario ni contraseña. Accede únicamente mediante una URL única generada por el Super Admin: `https://<dominio-tunel>/?invite=<token_48_hex>`.
* **Flujo de Entrada:**
  1. Al abrir el enlace, el sistema valida el token en SQLite.
  2. El invitado visualiza una pantalla móvil limpia de bienvenida, su saldo de partidas (ej. `Te quedan 5/5 partidas disponibles`) y un campo obligatorio para escribir **su nombre o apodo** (sanitizado, máx. 20 caracteres, alfanumérico/espacios).
  3. Al confirmar su nombre, recibe un JWT de rol `GUEST` y entra **directo al modo Bots Avanzados** (contra bots `N4`).
* **Regla Exacta de Consumo (`5/5`):**
  * El enlace nace con `max_uses = 5` (configurable por el Super Admin al crearlo) y `used_count = 0`.
  * **Se descuenta `1` uso (`used_count + 1`) únicamente cuando el invitado pulsa "Iniciar Nueva Partida".**
  * Recargar la página (`F5`) o reconectarse a una partida ya iniciada **NO** consume usos adicionales.
  * Al alcanzar `used_count >= max_uses` (`5/5`), el estado de la invitación cambia a `EXHAUSTED`, se bloquea el inicio de nuevas partidas y se muestra una pantalla de agradecimiento indicando que su pase de prueba ha concluido.

---

## 3. Diseño UX / UI Adaptativo (Limpieza Visual para Invitados)

La interfaz debe adaptarse dinámicamente según el `role` del JWT (`GUEST` vs `ADMIN` / `SUPER_ADMIN`):

### 3.1 Vista Ultra-Limpia para Invitados (`GUEST`)
* **Sin Selector de Modos:** Entra directo a su partida contra Bots Avanzados (`N4`).
* **Eliminación de Modales y Botones Innecesarios:**
  * **NO** mostrar el **Modal Analizador IA** ni botones de "Pedir consejo".
  * **NO** mostrar botones de Replay, Historial técnico, Consola, Exportar/Importar JSON ni selectores complejos.
* **HUD Minimalista en Mesa:**
  * Marcador limpio (`Nosotros` vs `Ellos`).
  * Indicador discreto de saldo: `Partidas: 3/5`.
  * Botón de sonido (Mute/Unmute) y botón de Salir.
* **Pantalla Fin de Partida:**
  * Muestra quién ganó, puntuación final y un botón principal **"Jugar otra partida (quedan X/5)"** (deshabilitado/oculto si llegó a `5/5`).

### 3.2 Vista Completa para Admin / Super Admin
* Pantalla de inicio con selector de los **3 modos** (*Bots Avanzados*, *Multijugador*, *Torneo Mundial*) y botón **Panel Admin**.
* Conserva el **Modal Analizador IA** en el modo Bots Avanzados y el selector de niveles `N1–N4`.

---

## 4. Protección Inteligente de Cuota Gemini AI (`GeminiGuard`)

El motor `bot-engine` (`N1–N4`) estará protegido por un controlador centralizado en backend (`backend/services/geminiGuard.js`):

1. **Límite por Concurrencia (`> 2` jugadores simultáneos contra Bots):**
   - El servidor monitorea cuántas salas/sesiones activas están jugando contra bots en tiempo real.
   - Si hay **más de 2 personas jugando contra bots simultáneamente**, `GeminiGuard` desactiva temporalmente las llamadas a la API de Gemini y emite una notificación/toast a todas las mesas activas: *"Aviso: IA externa desactivada temporalmente por alta concurrencia. Jugando con motor táctico local."*
   - Los bots `N4` siguen operando sin interrupción usando Monte Carlo, Solver Exacto Alpha-Beta y Heurística local.
2. **Detección Automática de Cuota Agotada:**
   - Si la API de Google Gemini devuelve error de límite de cuota (`HTTP 429` / `RESOURCE_EXHAUSTED`), `GeminiGuard` apaga Gemini globalmente (`gemini_enabled = false` en SQLite/memoria), notifica a las mesas y envía una alerta inmediata por Telegram al Super Admin.
3. **Control Manual:**
   - El Super Admin puede activar o desactivar Gemini manualmente desde su Panel de Control.

---

## 5. Arquitectura de Seguridad Activa, Anti-Spam y Apagado Remoto

Dado que la laptop estará expuesta temporalmente vía túnel HTTPS, el backend implementa **6 capas de defensa**:

1. **Zero Trust en la Raíz:** Cualquier visitante que entre sin un `?invite=TOKEN` válido o sin sesión JWT de Admin recibe únicamente una pantalla mínima de *"Acceso Restringido"* sin inicializar Socket.IO ni reservar memoria.
2. **Autenticación Obligatoria en Socket.IO (`io.use`):** Rechaza cualquier conexión WebSocket antes de asignar recursos si no presenta un JWT válido. Tope global máximo de `16` sockets simultáneos.
3. **Rate Limiting + Blacklist Automática (`blocked_ips` en SQLite):**
   - Bloquea automáticamente la IP atacante en SQLite (`403 Forbidden` inmediato) si detecta:
     - `>= 5` intentos fallidos de login Admin en 15 minutos.
     - `>= 10` consultas con tokens de invitación inválidos/agotados en 1 minuto.
