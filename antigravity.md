# El Plano Maestro de la Plataforma (`antigravity.md`) — Dominó WLOPERA

> **Propósito:** Plano arquitectónico y operativo completo de *Dominó WLOPERA* (versión frontend `1.101026-9`), verificado directamente sobre el código fuente actual. Reemplaza y consolida los documentos previos `ARCHITECTURE.md`, `docs/MAPA.md` y `docs/GUIA_OPTIMIZACION_AGENTES_ANTIGRAVITY.md`.

---

## 1. Visión General y Stack Verificado

*Dominó WLOPERA* es una plataforma web de dominó venezolano/doble-6 por parejas (4 puestos, 2 equipos: `{0, 2}` vs `{1, 3}`, meta de torneo `100` puntos) diseñada con doble propósito:
1. **Laboratorio táctico y docente (Modo Estudio):** partida contra 3 bots inteligentes gobernados por árboles de reglas JSON, matriz probabilística (MIV), matriz cognitiva asimétrica (MORF), analista determinista nativo, analista IA opcional (Gemini) y consola de trazabilidad.
2. **Multijugador en tiempo real (Red Local):** salas en memoria con autenticación JWT efímera, tickets de invitación de un solo uso (con soporte de reconexión), desalojo de sillas robot, enmascaramiento de manos ajenas y laboratorio de replay sincronizado entre participantes.
3. **Torneo Mundial de Dominó (Modo Torneo — aislado):** capa orquestadora de torneos de 16 selecciones (parejas fijas de 2 jugadores, 3 fases Round Robin a 100 pts/partido) con ejecución interactiva (`HUMAN_VS_BOTS`), espectador (`BOTS_VISIBLE`), simulación secuencial (`BOTS_HEADLESS`), persistencia portátil JSON y reutilización visual sin alterar estilos ni colores actuales.
4. **Bots Avanzados / Entrenador IA (Modo Bots IA — aislado):** cuarto ambiente independiente con motor de decisión 100% nuevo en `backend/bot-engine/` (Niveles 1, 2, 3 y 4: heurística + Monte Carlo acotado + Gemini API selectivo + orquestador multi-estrategia N4 con consenso estricto `>= 3` y desempate `MC% + Bloqueo`), doctrina de salida venezolana con prioridad a dobles en pelo `4/5/6`, regla estricta de tranca 100% segura, ritmo de jugada de `4–5 s` exclusivo de este modo, Modal Analizador IA con pausa automática (Coach MC/Gemini, auditoría anti-spoiler de decisiones con desglose N4 y Resumen Post-Mano) e interfaz `BotDecisionService` agnóstica lista para integrarse luego en Modo Torneo.
5. **Torneo Mundial Bots IA (Modo Torneo IA — aislado, implementado):** quinto ambiente independiente en `backend/torneo-ia/` que replica el formato competitivo del Modo Torneo (16 selecciones × 2 jugadores, 3 fases Round Robin ida y vuelta a 100 pts, bloqueo de rondas, desempates Ronda 7, persistencia JSON en `backend/torneos_ia_saves/` y replays en `LaboratorioEstudio`), consumiendo exclusivamente la familia `backend/bot-engine/` (`N1` a `0 ms` en `BOTS_HEADLESS`, `N2` sin Gemini a `4–5 s` / pase `3 s` en `BOTS_VISIBLE`, y `N4` con cupo `21` Gemini/mano a `6–8 s` / pase `4 s` en `HUMAN_VS_BOTS`), `MemoriaPublica` solo en memoria liberada al cierre de cada partido, mesa sin modal de análisis y botón local para ocultar papelillos (`ConfettiOverlay`).
6. **Análisis de Bots (Modo Análisis Bots — aislado, planificado):** sexto ambiente independiente en `backend/bot-analisis/` bajo arquitectura **REST *stateless*** (cero sesiones persistentes en servidor ni Socket.IO) para recrear escenarios reales y comparar lado a lado el **Bot Clásico** (reglas JSON + MIV + MORF) frente al **Bot Avanzado (`N1–N4`)** en dos modalidades: **Análisis de Aperturas** (siempre salida libre, 7 fichas del humano vía selector visual o JSON, sin MC automático) y **Análisis de Partidas** (importación/exportación de JSON Maestro completo `dealtHands + starter + historialJugadas[]` para iniciar o continuar en posición avanzada, 4 manos descubiertas, control manual del humano con `Undo` y aplicación directa de sugerencias), más modal comparativa fiel a la compuerta real de Gemini en `N3`/`N4`, pruebas manuales opcionales de caminos y **Chat dual (Backend determinista + Gemini bajo demanda con tope de 3 reintentos manuales)**.
7. **Entrenamiento Interactivo / Domino Trainer (Modo Entrenamiento — aislado, implementado):** séptimo ambiente independiente en `backend/entrenamiento/` diseñado para entrenar memoria de trabajo, conteo de tantos (constante `168` pts), conteo de pintas, lectura de fallas, deducción lógica 100% determinista y lectura táctica de Cierre/Tranca durante partidas contra **3 bots avanzados `N4`**, con experiencia cero estrés configurable (nivel, enfoque por micro-habilidad y manejo de tiempos), modal arrastrable y minimizable con controles estructurados, botón fijo para reabrir preguntas, 4 comodines pedagógicos (`50/50`, pista lógica, lupa en mesa, bitácora de pases), toggle de colores de fichas por jugador, explicación paso a paso en fallos, resumen post-mano con comparativa táctica frente a Bot `N4` (solo información pública) y persistencia portátil JSON en `backend/entrenamiento_saves/` con soporte de **re-entrenamiento multi-intento** sobre las mismas manos.

| Capa | Tecnología Real Verificada | Punto de Entrada / Configuración |
| :--- | :--- | :--- |
| **Frontend** | React `19.2.8` · Vite `8.2.2` · `socket.io-client 4.8.3` · `lucide-react 1.47.0` · Oxlint `1.79.0` | `frontend/src/main.jsx` → `frontend/src/App.jsx` (Puerto `5173`, `strictPort: true`) |
| **Backend** | Node.js CommonJS · Express `5.2.1` · Socket.IO `4.8.3` · `jsonwebtoken 9.0.3` · `cors 2.8.6` · `dotenv 18.0.1` | `backend/server.js` (Puerto `process.env.PORT \|\| 3001`) |
| **Analista IA (opcional)** | Google Generative Language API `v1beta` (`GEMINI_MODEL \|\| gemini-3.6-flash`) | `backend/network/analista/geminiService.js` |
| **Analista Nativo** | Motor determinista sin IA (NLP local + replay sin mutación) | `backend/network/analista-nativo/` |

---

## 2. Arquitectura de Capas y Aislamiento

```mermaid
flowchart TD
    UI["Frontend React 19 + ResponsiveStage (1440x820)"]
    SEL["Inicio.jsx (Selector: Bots / Multijugador / Torneo / Bots IA / Torneo IA / Análisis Bots / Entrenamiento / Invitación URL)"]
    EST_UI["Modo Estudio UI (GameContext + Table + StudyDashboard + DevConsole + Analistas)"]
    RED_UI["Red Local UI (NetworkContext + MenuAcceso/MesaEspera + NetworkGame + PanelAyuda)"]
    TOR_UI["Modo Torneo UI (TorneoContext + TorneoDashboard + TorneoGame fachada + Modales)"]
    BOTIA_UI["Modo Bots IA UI (BotsAvanzadosContext + ConfigModal + BotsAvanzadosGame fachada + AnalizadorIAModal)"]
    TORIA_UI["Modo Torneo IA UI (TorneoIAContext + TorneoIADashboard + TorneoIAGame fachada + Modales)"]
    BOTANA_UI["Modo Análisis Bots UI (BotAnalisisContext + AperturaLab + PartidaLab fachada + ComparadorBotsModal/Chat)"]
    ENT_UI["Modo Entrenamiento UI (EntrenamientoContext + EntrenamientoGame fachada + PreguntaTrainerModal + Resumen/Progreso)"]
    LAB_UI["LaboratorioEstudio (useReproductor determinista + MesaEstudio)"]

    SRV["backend/server.js (Express 5 + Socket.IO v4, :3001)"]
    AUTH["network/identidad.js (JWT HS256 12h / OBSERVADOR + CLAVE_MODO_BOTS)"]
    SES_EST["network/sesionEstudio.js (Map sesionesEstudio por sessionId)"]
    SALAS["network/salas.js + network/sesionJuego.js (Map salas por sala_id)"]
    TOR_SRV["backend/torneo/ (torneoEngine + equiposService + runnerHeadless + sesionTorneo)"]
    BOTIA_SRV["backend/bot-engine/ (BotDecisionService + MemoriaPublica + MonteCarlo + Gemini + sesionBotsAvanzados)"]
    TORIA_SRV["backend/torneo-ia/ (torneoEngine + equiposService + runnerHeadlessIA + sesionTorneoIA)"]
    BOTANA_SRV["backend/bot-analisis/ (esquemaService + reconstructorService + comparadorService + chatAnalisisService)"]
    ENT_SRV["backend/entrenamiento/ (preguntas + validador + adaptativo + comparativaTactica + persistencia + sesion)"]
    ANA["network/analista/ (Gemini) + analista-nativo/ + study-dashboard/"]

    GE["game-engine/ (Validez, turnos, orquestación)"]
    AE["analysis-engine/ (AST, CAPA 0/1/2/3, actionRegistry)"]
    KE["knowledge-engine/ (MRH, deducirFichasCuadre, morf.js)"]
    SE["statistics-engine/ (pintasGlobal, faltantes, pintasMuertas)"]
    CFG["backend/config/ (games_config.json + rule_*.json)"]
    REP["backend/repartos/ (JSON efímeros limpios al arrancar)"]
    TSAV["backend/torneos_saves/ (Snapshots persistentes de cierre de ronda)"]
    TIASAV["backend/torneos_ia_saves/ (Snapshots persistentes Torneo Bots IA)"]
    ENTSAV["backend/entrenamiento_saves/ (Perfiles y partidas multi-intento JSON)"]

    UI --> SEL
    SEL --> EST_UI
    SEL --> RED_UI
    SEL --> TOR_UI
    SEL --> BOTIA_UI
    SEL --> TORIA_UI
    SEL --> BOTANA_UI
    SEL --> ENT_UI
    EST_UI -.-> LAB_UI
    RED_UI -.-> LAB_UI
    TOR_UI -.-> LAB_UI
    BOTIA_UI -.-> LAB_UI
    TORIA_UI -.-> LAB_UI
    ENT_UI -.-> LAB_UI

    EST_UI <-->|"Socket OBSERVADOR + REST"| SRV
    RED_UI <-->|"Socket HUMANO (JWT) + REST"| SRV
    TOR_UI <-->|"Socket torneo_* + REST /api/torneo/*"| SRV
    BOTIA_UI <-->|"Socket bots_ia_* + REST /api/bots-ia/*"| SRV
    TORIA_UI <-->|"Socket torneo_ia_* + REST /api/torneo-ia/*"| SRV
    BOTANA_UI <-->|"REST stateless /api/bot-analisis/*"| SRV
    ENT_UI <-->|"Socket entrenamiento_* + REST /api/entrenamiento/*"| SRV
    SRV --> AUTH
    SRV --> SES_EST
    SRV --> SALAS
    SRV --> TOR_SRV
    SRV --> BOTIA_SRV
    SRV --> TORIA_SRV
    SRV --> BOTANA_SRV
    SRV --> ENT_SRV
    SRV --> ANA

    SES_EST --> GE
    SES_EST --> AE
    SES_EST --> KE
    SES_EST --> SE
    SES_EST --> REP

    SALAS --> GE
    SALAS --> AE
    SALAS --> KE
    SALAS --> SE
    SALAS --> REP

    TOR_SRV --> GE
    TOR_SRV --> AE
    TOR_SRV --> KE
    TOR_SRV --> SE
    TOR_SRV --> TSAV
    BOTIA_SRV -->|"Solo validez legal y turnos"| GE
    TORIA_SRV -->|"Solo validez legal y turnos"| GE
    TORIA_SRV -->|"BotDecisionService + MemoriaPublica"| BOTIA_SRV
    TORIA_SRV --> TIASAV
    BOTANA_SRV -->|"Replay sin mutación"| GE
    BOTANA_SRV -->|"Evaluación Bot Clásico"| AE
    BOTANA_SRV -->|"MORF/MRH"| KE
    BOTANA_SRV -->|"pintasGlobal/faltantes"| SE
    BOTANA_SRV -->|"BotDecisionService + MemoriaPublica"| BOTIA_SRV
    ENT_SRV -->|"Solo validez legal y turnos"| GE
    ENT_SRV -->|"BotDecisionService N4 + MemoriaPublica + Capa A"| BOTIA_SRV
    ENT_SRV --> ENTSAV

    ANA --> GE
    ANA --> AE
    ANA --> KE
    ANA --> SE
    AE --> CFG
```

---

## 3. Los Modos Operativos de la Plataforma

### 3.1 Enrutamiento Frontend (`frontend/src/App.jsx`)
No utiliza `react-router`. El estado `ambiente` gestiona las vistas:
- **`selector` (por defecto):** `Inicio.jsx` con 7 tarjetas: **Bots** (valida `POST /api/validar-clave-bots`, guarda `domino_clave_bots` y `domino_nombre_bots` en `sessionStorage`), **Multijugador**, **Torneo**, **Bots IA**, **Torneo IA**, **Análisis Bots** y **Entrenamiento** (estas cinco últimas validan la misma `CLAVE_MODO_BOTS`). Si la URL incluye `?(salaId|sala_id)=...&ticket=...`, salta directo a `red`.
- **`estudio`:** `<GameProvider> → <ResponsiveStage> → <ErrorBoundary> → <GameLayout />`.
- **`red`:** `<NetworkProvider> → <RedLayout />` con sub-rutas `menu` → `panel` → `mapa` → `mesa` → `juego`.
- **`torneo`:** `<TorneoProvider> → <TorneoLayout />` con vistas `dashboard` (fases, tablas, controles de ronda, carga/descarga/limpieza JSON, modales de Equipo y Grupo) y `mesa` (`TorneoGame.jsx` con patrón fachada sobre `Table.jsx` y `PlayerHand.jsx`, sin cambiar estilos ni colores actuales).
- **`bots_ia`:** `<BotsAvanzadosProvider> → <BotsAvanzadosLayout />` con modal pre-partida de selección de nivel por bot (`BotsAvanzadosConfigModal.jsx`), mesa con patrón fachada (`BotsAvanzadosGame.jsx` sobre `Table.jsx` y `PlayerHand.jsx`) y Modal Analizador IA con pausa automática (`AnalizadorIAModal.jsx`).
- **`torneo_ia`:** `<TorneoIAProvider> → <TorneoIALayout />` con vistas `dashboard` (`TorneoIADashboard.jsx`, fases, tablas, controles de ronda, carga/descarga/limpieza JSON en `torneos_ia_saves/`, modales `EquipoIAModal` y `GrupoIAModal`) y `mesa` (`TorneoIAGame.jsx` con patrón fachada sobre `Table.jsx` y `PlayerHand.jsx`, mismos íconos/opciones del Torneo Clásico sin Analizador/Coach, más botón local para quitar papelillos `ConfettiOverlay`).
- **`bot_analisis`:** `<BotAnalisisProvider> → <BotAnalisisLayout />` con dos sub-vistas aisladas: **Análisis de Aperturas** (`AperturaLabView.jsx` + `CargarAperturaModal.jsx`, solo puesto inferior de 7 fichas) y **Análisis de Partidas** (`PartidaLabView.jsx` con patrón fachada sobre `Table.jsx` y `PlayerHand.jsx` + `ImportarPartidaModal.jsx`), compartiendo la modal comparativa y chat (`ComparadorBotsModal.jsx`).
- **`entrenamiento`:** `<EntrenamientoProvider> → <EntrenamientoLayout />` con configuración anti-estrés (`EntrenamientoConfigModal.jsx`), mesa en vivo con patrón fachada (`EntrenamientoGame.jsx` sobre `Table.jsx` y `PlayerHand.jsx`, toggle de colores por jugador y botón fijo para reabrir pregunta), modal arrastrable/minimizable de preguntas (`PreguntaTrainerModal.jsx`), resumen post-mano (`ResumenManoTrainerModal.jsx`) y panel de progreso/repetición multi-intento (`PanelProgresoTrainer.jsx`).
- **Sub-modo embebido `LaboratorioEstudio`:** reproductor táctico omnisciente montado por portal, disponible desde `GameLayout` (local), `NetworkGame` (sincronizado por Socket.IO con rol anfitrión/espectador), `GrupoModal` del Modo Torneo, `GrupoIAModal` del Modo Torneo Bots IA y `ResumenManoTrainerModal`/`PanelProgresoTrainer` del Modo Entrenamiento Interactivo.

### 3.2 Modo Estudio (`OBSERVADOR`, `sesionEstudio.js`)
- **Aislamiento por pestaña:** `GameContext.jsx` genera un `sessionId` único en `sessionStorage['wlopera_study_session']` (`study_<ts>_<rand>`). Cada pestaña recibe su propia instancia aislada de motores, temporizadores y estado en `sesionesEstudio`.
- **Roster fijo (`backend/config/games_config.json`):**
  - Puesto `0` (Abajo): `HUMANO_WLOPERA` (nombre editable, por defecto `"William"`)
  - Puesto `1` (Derecha): `BOT_MARIA` (`"Huracán"`)
  - Puesto `2` (Arriba): `BOT_CARLOS` (`"Tigre"`) — pareja del humano
  - Puesto `3` (Izquierda): `BOT_VIOLETA` (`"Halcón"`)
- **Persistencia temporal:** escribe `backend/repartos/reparto_<sessionId>.json` y `backend/repartos/rondas_<sessionId>.json` (para replay histórico de `analisisNativo.js`). Ambos se eliminan al vaciarse la sala tras 5 s de gracia y al reiniciar el servidor (`limpiarRepartosHuerfanos`).
- **Herramientas exclusivas:** `StudyDashboard` (`P`), `DevConsole` (`C`), `RepartoModal` (`M`), `SettingsModal` (`O`), `HelpModal` (`H`), `adjustMode` (`A`), `jugarBots`, voces criollas (`useVozBots` + `vozDominoEngine`), `ChatAnalistaNativo` y `ChatAnalista` (Gemini, habilitado por `localStorage['wlopera_mostrar_analista_ia'] === 'true'`).

### 3.3 Red Local (`HUMANO` + JWT, `salas.js` + `sesionJuego.js`)
- **Identidad:** `POST /api/token` normaliza el nombre (máx. 25 caracteres) y firma un JWT HS256 (12 h) con secreto efímero generado al arrancar `server.js`. El cliente guarda `{ token, id, nombre, sala_id }` en `localStorage['domino_red_sesion']`.
- **Ciclo de vida de salas:** `EN_ESPERA` → `INICIADA` → `FINALIZADA` (el creador puede reabrirla con `sala_continuar` conservando `marcadorGlobal` e `historial`).
- **Sillas y desalojo:** Silla `0` pertenece al creador; sillas `1..3` inician como robots (`BOT_HURACAN`, `BOT_TIGRE`, `BOT_HALCON`) y pueden ser ocupadas por invitados (`desalojar_y_ocupar_silla`). Equipos fijos: `{0, 2}` vs `{1, 3}`.
- **Invitaciones y desconexión:** El creador genera tickets de 8 caracteres hexadecimales (`request_invite_ticket`). En partida `INICIADA`: si el **creador** se desconecta o cierra la sala, la sala se destruye (`sala_eliminada`); si un **invitado** se desconecta o abandona, se cancela su ticket y un bot ocupa su silla (`reemplazarPorBot`) para continuar la partida.
- **Patrón Fachada en Frontend:** `NetworkGame.jsx` construye un objeto `facade` con la misma forma que `GameContext` para reutilizar `Table.jsx` y `PlayerHand.jsx` sin acoplarlos a `NetworkContext`.

### 3.4 Modo Torneo (`backend/torneo/`, aislado de Estudio y Red Local)
- **Aislamiento total:** No reutiliza `salas.js` ni `sesionEstudio.js`. Instancia directamente los 4 motores core como caja negra desde `sesionTorneo.js` y `runnerHeadless.js`. Acceso protegido con `CLAVE_MODO_BOTS` desde `Inicio.jsx`.
- **Equipos y alineación fija (16 × 2 jugadores):** `initial_teams.json` define Venezuela (1 humano + 1 bot fijos); Gemini API (`GEMINI_API_KEY`, `GEMINI_MODEL`) completa los 15 países restantes (2 bots fijos por país) con respaldo obligatorio desde `fallback_teams.json`. Mapeo directo a mesa `{0, 2}` vs `{1, 3}`.
- **Fases, cruces y bloqueo de rondas:**
  - **Fase 1 (Grupos A–D):** 4 grupos × 4 equipos, Round Robin **ida y vuelta** (6 rondas × 2 partidos/grupo = 12 partidos/grupo; Rondas 1–3 ida y Rondas 4–6 vuelta repitiendo R1→R2→R3 para que nunca dos equipos repitan seguido). Clasifican top 2 por grupo (8).
  - **Fase 2 (Semifinales E–F):** cruces fijos `Grupo E = [1°A, 2°B, 1°C, 2°D]` y `Grupo F = [2°A, 1°B, 2°C, 1°D]`, mismo formato de 6 rondas ida y vuelta. Clasifican top 2 por grupo (4).
  - **Fase 3 (Mesa Final):** 1 grupo de 4 equipos (6 rondas ida y vuelta) para definir al Campeón.
  - **Bloqueo estricto:** La Ronda `N+1` solo se habilita tras completar todos los partidos de la Ronda `N` y generar el snapshot automático de cierre de ronda.
- **Puntuación y desempates (100 puntos por partido):** Victoria = `1` pt, Derrota = `0` pts (`PF`/`PC` = marcador final del partido, `DIF = PF - PC`). Reglas deterministas:
  - Cuádruple empate (`3,3,3,3`): ordenados por `DIF`, juegan `1° vs 4°` y `2° vs 3°`; Fase 1/2 clasifican ambos ganadores; Mesa Final los 2 ganadores juegan Gran Final.
  - Doble empate en la cima: Fase 1/2 clasifican ambos directo (juego extra si empatan en `DIF` en Fase 1); Mesa Final juegan 1 partido extra.
  - Doble empate por el 2° cupo (Fase 1/2): 1° clasifica directo y los 2 empatados juegan 1 partido extra.
  - Triple empate en la cima: Fase 1/2 el de mayor `DIF` clasifica directo y los otros 2 juegan 1 partido extra; Mesa Final el de mayor `DIF` pasa a la Gran Final y los otros 2 juegan semifinal previa.
  - Triple empate por el 2° cupo (Fase 1/2): los 2 con mayor `DIF` juegan 1 partido extra por el 2° cupo.
  - Empate total (`PG` y `DIF` iguales): se define con **1 juego extra**.
- **Modos de ejecución de partido:**
  - `HUMAN_VS_BOTS`: mesa interactiva en vivo (manos ajenas enmascaradas `{ left: null, right: null, masked: true }` mientras `gameOver === false`).
  - `BOTS_VISIBLE`: mesa en vivo en modo espectador con **las 4 manos descubiertas** y tiempos visuales normales.
  - `BOTS_HEADLESS`: simulación **secuencial** (un partido detrás de otro, sin paralelismo) con `delay = 0ms`, cediendo el event loop (`setImmediate`) y con límites explícitos de iteración para evitar bloqueos.
- **Persistencia portátil y limpieza:**
  - **JSON Maestro (Snapshot):** almacena estado completo del torneo, tablas, resultados e historiales de todos los partidos (humano y bots) para exportar/importar en cualquier momento y habilitar repeticiones en `LaboratorioEstudio`.
  - **Autoguardado por ronda:** escribe en `backend/torneos_saves/torneo_{nombre}_{id}_fase{X}_ronda{Y}_completa.json` (fuera de `backend/repartos/`).
  - **Limpieza en servidor:** botón en el Dashboard (con confirmación) que invoca `DELETE /api/torneo/saves` para eliminar los JSON acumulados en `backend/torneos_saves/`.
- **Patrón Fachada y consistencia visual:** `TorneoGame.jsx` construye una fachada compatible con `Table.jsx` y `PlayerHand.jsx`, manteniendo exactamente los estilos y paleta de colores actuales.

### 3.5 Modo Bots Avanzados (`backend/bot-engine/`, aislado de Estudio, Red Local y Torneo)
- **Aislamiento cuádruple y Caja Negra intacta:** No toca `sesionEstudio.js`, `salas.js`, `sesionJuego.js`, `backend/torneo/`, ni ninguno de los 4 motores core ni `rule_opening.json`. Consume `game-engine` únicamente como librería pura de validación legal y rotación de turnos (`isJugadaValida`, `listarJugadasValidas`, `tieneJugadasValidas`, `nextTurn`). Acceso protegido con `CLAVE_MODO_BOTS` desde una 4ta tarjeta en `Inicio.jsx`.
- **Configuración híbrida y ritmo visual (4–5 s exclusivo de este modo):** Defaults cargados desde `backend/bot-engine/config/bots_avanzados_config.json` y sobreescribibles por bot (`N1 / N2 / N3 / N4`) mediante `BotsAvanzadosConfigModal.jsx` antes de iniciar la partida. Todos los bots de este modo respetan un tiempo mínimo percibido por jugada de `4000–5000 ms` (descontando el tiempo real de cálculo del motor) para facilitar la lectura humana sin afectar Estudio, Red Local ni Torneo.
- **Memoria, certezas 100% y creencias puras del tablero (`modeloCreencias.js`):** `MemoriaPublica` autocontenida por sesión en memoria (sin I/O de disco por turno) en formato nativo `{ left, right }` (invariante `doble = 1`, `faltantes = 7 - jugadas`). Separa estrictamente **Capa A (100% certeza matemática):** `fallasConfirmadas`, `pintasMuertas` y deducción exacta por propagación de restricciones (`fichasDetectadas100`, `fallasExtendidas100`) —única capa válida para legalidad y veto de tranca— de **Capa B (probabilística pura del tablero, sin tiempos de jugada):** inferencias de salida libre, dobles no acostados, pintas evitadas/propuestas y tapar al compañero para ponderar Monte Carlo, el Solver de Finales y enriquecer el contexto transparente de Gemini. Serializa a `"6-4"` / `"J1..J4"` solo en la frontera con Gemini.
- **Doctrina de salida, finales exactos y cascada de 4 niveles (N1–N3 + N4 aislado):**
  - **Salida libre (`board.length === 0`, compartida en N1/N2/N3/N4):** Prioridad #1 a **dobles en pelo altos (`6-6 > 5-5 > 4-4`)**, seguida de la doctrina venezolana mejorada (monopolio 7, súper violín 6, violín 5, mayoría 4, dobles protegidos, dobles chicos en pelo, mixta que une las 2 pintas más frecuentes). N2 y N3 afinan salidas abiertas/dudosas con Monte Carlo (+ Gemini en N3 ante empate `< 8%`); N4 hereda esta misma doctrina antes de invocar su orquestador. *(Existe además el módulo puro experimental `backend/bot-engine/aperturaDinamica.js`, aún sin conectar a `BotDecisionService`, evaluado en Análisis de Bots antes de decidir su adopción).*
  - **Desde la 2da ficha (`board.length >= 1`):** Jugada obligada → directo (`0 ms`); deduplicación de extremos espejo; **veto estricto de tranca** (solo se tranca si hay **100% de certeza matemática** de ganar); **detector determinista de final de 2 fichas** (`solverFinales.js`, auto-dominó forzado en 2 turnos con `0 ms`); contexto enriquecido con **rol Jugador Mano/Pie** (`salidorId`) y **alerta de rival a 1 ficha**. Luego:
    - **Nivel 1 (intacto en rapidez `< 5 ms`):** Heurística rápida backend sin MC ni Gemini.
    - **Nivel 2:** Monte Carlo ponderado por creencias (`40` playouts/opción, determinizador con tope de reintentos y pesos de Capa B, `setImmediate`, playouts cooperativos, timeout `800 ms` → fallback N1) y **Solver Exacto Alpha-Beta** (`solverFinales.js`) automático en finales con `<= 7` fichas ocultas.
    - **Nivel 3:** Monte Carlo ponderado (`80` playouts/opción, timeout `1000 ms`) o **Solver Exacto Alpha-Beta** (`<= 7` ocultas) + **Gemini API selectivo e independiente de MC** (orden canónico, sin `winRatePct` ni rankings MC) solo cuando la diferencia entre top 1 y top 2 sea `< 8%`, exista cupo de llamadas en la mano (default `4`) y `GEMINI_API_KEY` esté configurada (timeout `2.6 s`, *Structured Output* validado → fallback automático a MC/Solver #1).
    - **Nivel 4 (orquestador multi-estrategia aislado):** Ejecuta localmente en modo no bloqueante **Paso 1** (estadística básica de frecuencias/salida), **Paso 2** (**Solver Exacto Alpha-Beta** si `<= 7` fichas ocultas, o Monte Carlo ponderado con default `150` playouts/opción, timeout `1500 ms`) y **Paso 4** (heurística cooperativa: bloqueo con Capa A 100%, rol mano/pie, alerta rival a 1 ficha, protección al compañero y control de tantos). Si los 3 locales coinciden (`3/3`), juega directo sin gastar Gemini; **solo ante ambigüedad real** (discrepancia local o margen `< 10%`, con cupo por mano y `GEMINI_API_KEY`) invoca **Paso 3** (`consultarGeminiNivel4`, **100% independiente de MC**, enriquecido solo con `rolMano`, `alertaRivalUnaFicha` e `inferenciasTablero`, *Structured Output* validado). Resuelve mediante **Matriz de Decisión Final**: consenso estricto (`>= 3` votos, con salvaguarda ante empate en `winRate` para no perder `difPuntosProm`); sin consenso (o fallback), **Fusión por Utilidad Normalizada por Fase** (`inicio / desarrollo / final`) combinando `winRate`, `difPuntosProm`, cierre a `100` pts, voto Gemini, Paso 4 y Paso 1.
- **Modal Analizador IA con pausa automática (`AnalizadorIAModal.jsx`):** Al abrir emite `bots_ia_pausar(true)` y al cerrar reanuda. Incluye 3 pestañas: (1) **Mi Turno (Coach Humano)** con consulta bajo demanda a Monte Carlo/Solver y Gemini (usando solo `memoriaPublica` + mano humana), (2) **Historial de Decisiones** con protección anti-spoiler por defecto (incluyendo `matrizNivel4`, `solverFinales` y `creenciasResumen`), switch opcional de *Modo Entrenamiento* (o apertura automática al fin de ronda) y desglose de pasos, utilidad normalizada, rol mano/pie y creencias para turnos `N4`, y (3) **Resumen Post-Mano** con Gemini sobre `historialCompleto`.
- **Preparado para Torneo:** `BotDecisionService.getMove(snapshot, botId, perfil)` es 100% agnóstico a sockets/sesiones para poder enchufarse posteriormente en `backend/torneo/` o `backend/torneo-ia/` (`N1/N2` en `BOTS_HEADLESS`, `N3/N4` únicamente en partidos en vivo; `N4` estrictamente excluido de `BOTS_HEADLESS`).

### 3.6 Modo Torneo Bots IA (`backend/torneo-ia/`, aislado de Estudio, Red Local, Torneo Clásico y Bots Avanzados)
- **Aislamiento quíntuple total:** No modifica `sesionEstudio.js`, `salas.js`, `sesionJuego.js`, `backend/torneo/`, `backend/bot-engine/` ni los 4 motores core. Consume `backend/game-engine/` únicamente para validación legal y rotación de turnos (`isJugadaValida`, `listarJugadasValidas`, `tieneJugadasValidas`, `nextTurn`) y `backend/bot-engine/` únicamente mediante sus exportaciones agnósticas (`BotDecisionService` + `MemoriaPublica`). Acceso protegido con `CLAVE_MODO_BOTS` desde una 5.ª tarjeta en `Inicio.jsx`.
- **Formato competitivo (idéntico al Torneo Clásico):** 16 selecciones × 2 jugadores fijos (`Venezuela`: 1 humano + 1 bot; 15 países × 2 bots vía Gemini + `fallback_teams.json`), **100 puntos fijos** por partido, 3 fases Round Robin ida y vuelta (6 rondas/fase: Fase 1 A–D, Fase 2 `E = [1°A, 2°B, 1°C, 2°D]` y `F = [2°A, 1°B, 2°C, 1°D]`, Fase 3 Mesa Final), bloqueo estricto de rondas y desempates deterministas (Ronda 7).
- **Matriz de niveles, Gemini y ritmos por modo de ejecución:**
  - `BOTS_HEADLESS`: **Nivel 1 (`N1`)** de `bot-engine`, sin Monte Carlo ni Gemini (`0` llamadas), `delay = 0 ms`, simulación secuencial no bloqueante (`setImmediate`) con límites explícitos de bucle (`<= 60` jugadas/mano, `<= 40` manos/partido, tope de rebarajados).
  - `BOTS_VISIBLE`: **Nivel 2 (`N2`)** de `bot-engine`, Monte Carlo acotado sin Gemini (`0` llamadas), **4 manos descubiertas**, ritmo percibido **`4000–5000 ms`** por jugada (descontando cálculo real) y **`3000 ms`** por pase.
  - `HUMAN_VS_BOTS`: **Nivel 4 (`N4`)** de `bot-engine` para los 3 bots, cupo **`21` llamadas a Gemini por mano** (reiniciado al inicio de cada mano), manos ajenas enmascaradas `{ left: null, right: null, masked: true }` mientras `gameOver === false` (incluido `dealtHands`), ritmo percibido **`6000–8000 ms`** por jugada (descontando cálculo real) y **`4000 ms`** por pase.
  - **Herencia automática de mejoras:** Al consumir `BotDecisionService`, los tres modos del Torneo Bots IA heredan automáticamente el detector de 2 fichas (`N1/N2/N4`), creencias puras del tablero y Solver Exacto Alpha-Beta (`N2/N4`), y la Utilidad Normalizada por Fase con rol mano/pie y alerta a 1 ficha (`N4`), sin romper el aislamiento ni los ritmos configurados.
- **Ciclo de vida de `MemoriaPublica`:** 100% en memoria (cero I/O de disco por turno/partido); se instancia al iniciar cada partido, se reinicia al comenzar cada nueva mano y se **elimina/libera por completo al finalizar el partido** (o en `stop()`) tanto en `BOTS_HEADLESS`, `BOTS_VISIBLE` como `HUMAN_VS_BOTS`.
- **Persistencia dedicada y limpieza segura:** JSON Maestro etiquetado con `tipoTorneo: "BOTS_AVANZADOS"` (validado en importación para impedir cruces con Torneo Clásico), autoguardado por cierre de ronda en `backend/torneos_ia_saves/torneo_ia_{nombre}_{id}_fase{X}_ronda{Y}_completa.json` y limpieza segura vía `DELETE /api/torneo-ia/saves`. Registra `gameLog` compatible con `LaboratorioEstudio.jsx`.
- **Mesa en vivo y papelillos:** `TorneoIAGame.jsx` reutiliza `Table.jsx` y `PlayerHand.jsx` vía patrón `facade` con los mismos íconos y opciones del Torneo Clásico (sin Modal Analizador/Coach), añadiendo un control local para **quitar los papelillos (`ConfettiOverlay`)** cuando aparezcan, sin modificar `ConfettiOverlay.jsx`.

### 3.7 Modo Análisis de Bots (`backend/bot-analisis/`, aislado — planificado)
- **Aislamiento séxtuple y arquitectura REST *stateless*:** No modifica `sesionEstudio.js`, `salas.js`, `sesionJuego.js`, `backend/torneo/`, `backend/torneo-ia/`, `backend/bot-engine/` ni ninguno de los 4 motores core ni `rule_*.json`. No usa Socket.IO ni mantiene sesiones ni temporizadores en memoria en el servidor: el estado de la partida (`dealtHands`, `starter`, `historialJugadas[]`) vive en React (`BotAnalisisContext.jsx`) y cada request a `/api/bot-analisis/*` reconstruye motores efímeros, evalúa y libera memoria al concluir. Acceso protegido con `CLAVE_MODO_BOTS` desde una 6.ª tarjeta en `Inicio.jsx`.
- **Modalidad 1 — Análisis de Aperturas:** Vista dedicada al puesto inferior (7 fichas únicas visibles, salida **siempre libre** `requireDoubleSix: false`), con modal de carga dual (selector visual de las 28 fichas + pegado/archivo JSON). Evalúa de forma inmediata Bot Clásico (`rule_opening.json`) vs. Bot Avanzado (doctrina actual `reglasSalida.js` del nivel elegido) **sin ejecutar Monte Carlo automáticamente** para cuidar el rendimiento; MC y Gemini quedan disponibles bajo demanda explícita. Incluye además un bloque comparativo experimental (**Apertura Dinámica**, consumiendo `backend/bot-engine/aperturaDinamica.js` en solo lectura con tabla de puntajes por ficha, modo defensivo y Top candidatas) sin alterar el veredicto oficial de Clásico ni Avanzado.
- **Modalidad 2 — Análisis de Partidas:** Importación de JSON portable (`tipo: "BOT_ANALISIS_PARTIDA"`, `version: 1` con `dealtHands + starter + historialJugadas[]`, o retrocompatible `fichas_iniciales` para iniciar desde cero) con selección de `starter` cuando es partida nueva, **4 manos siempre descubiertas** en mesa (vía patrón fachada sobre `Table.jsx` y `PlayerHand.jsx`), control manual de los 4 turnos (aplicar jugada Clásico, aplicar jugada Avanzado o jugar libremente en mesa/pasar), `Undo` multi-paso y exportación de JSON Maestro en cualquier punto avanzado para reanudar luego con reconstrucción exacta de `MORF`, `MRH`, `StatisticsEngine` y `MemoriaPublica`.
- **Asimetría real en evaluación:** Aunque el usuario ve las 4 manos en pantalla, al consultar a Bot Clásico o Bot Avanzado cada motor recibe únicamente la mano del jugador en turno + conocimiento público reconstruido (cero fuga de manos ocultas).
- **Fidelidad `N1–N4`, compuerta Gemini y Chat dual:**
  - `N1`/`N2` no ejecutan Gemini automáticamente (notifican y ofrecen prueba manual opcional).
  - `N3`/`N4` ejecutan Gemini automáticamente **solo cuando la compuerta real programada se dispara** (`< 8%` en `N3`; discrepancia local o `< 10%` en `N4`); si la compuerta no se dispara, no llaman a Gemini, notifican el motivo y habilitan un botón manual de prueba controlada por el humano sin alterar el veredicto oficial.
  - El **Chat de profundización** convive en todo momento en `ComparadorBotsModal.jsx` con dos modos explícitos: **Backend determinista** (reglas/CAPA/`MORF`/`MemoriaPublica`/MC/Solver Exacto/Creencias/N4) y **Gemini bajo demanda** (prompt propio en `backend/bot-analisis/`). Ante cualquier fallo de Gemini (motor o chat), se permiten **máximo 3 reintentos manuales por consulta** o esperar a criterio del humano.
- **Telemetría y estadísticas avanzadas visibles (`ComparadorBotsModal.jsx`):** Expone en cada turno de partida el bloque `telemetriaAvanzada` del Bot Avanzado —**Rol Mano/Pie**, **Alerta rival a 1 ficha**, **Auto-dominó 2 fichas**, **Solver Exacto α-β vs. MC Ponderado**, **Tabla de Utilidad Normalizada N4** (`Win %`, `Dif. Pts`, aportes por paso y pesos de fase) y panel de **Creencias del Tablero** (Capa A 100% y Capa B probabilística)— más camino bajo demanda de inspección sin alterar el veredicto oficial.

### 3.8 Modo Entrenamiento Interactivo (`backend/entrenamiento/`, aislado — implementado)
- **Aislamiento séptuple y consumo en solo lectura:** No modifica `sesionEstudio.js`, `salas.js`, `sesionJuego.js`, `backend/torneo/`, `backend/torneo-ia/`, `backend/bot-analisis/`, `backend/bot-engine/` ni ninguno de los 4 motores core. Consume `backend/game-engine/` para validez legal y rotación de turnos, y `backend/bot-engine/` (`BotDecisionService` **N4**, `MemoriaPublica`, `modeloCreencias` Capa A, `contextoBot`, `reglasSalida`, `solverFinales`, `evaluadorNivel4`) en solo lectura. Acceso protegido con `CLAVE_MODO_BOTS` desde una 7.ª tarjeta en `Inicio.jsx`.
- **Oponentes N4 y limpieza segura de sesión:** Los 3 bots operan exclusivamente en nivel **N4** (ritmo visual configurable `4000–5000 ms` y cupo Gemini por mano en `entrenamiento_config.json`), con manos ajenas y `dealtHands` estrictamente enmascarados `{ left: null, right: null, masked: true }` mientras `gameOver === false`. Ante desconexión/recarga, aplica una **ventana de gracia (`5000 ms`)** tras la cual detiene timers (`stop()`), libera `MemoriaPublica` y limpia la sesión de RAM sin afectar los JSON guardados en disco.
- **Disparo, modal movible/minimizable y controles estructurados:** Dispara una pregunta determinista en **cada turno humano** antes de jugar (incluidos turnos sin jugada válida donde el humano decide cuándo pulsar *Pasar*), salvo en la primera ficha si el humano es salidor (`board.length === 0`). La modal (`PreguntaTrainerModal.jsx`) es **arrastrable y minimizable/cerrable**, con botón fijo en mesa para reabrirla, botón *Saltar*, opción **"Ver respuesta y explicación"** en fallos, **toggle de colores de fichas por jugador** (reutilizando `Tile.jsx`/`devColors.js` vía fachada) y selectores 100% estructurados (opción múltiple, multiselección, selector visual de fichas y selector de asientos).
- **Motor modular extensible, Cierre/Tranca, comodines y opciones cero estrés:** Registro modular de generadores 100% deterministas (memoria de jugadas/aperturas de punta/pases, conteo de tantos sobre `168` pts, conteo de pintas faltantes/muertas, rastreo de fallas por bot, deducción 100% Capa A, lectura táctica de **Cierre/Tranca** —evaluación de tranca 100% segura/incierta/perdedora, identificación de ficha que cierra, umbral de puntos vivos para ganar tranca, castigo a la derecha y extremo más cerrado— y verificación anti-azar), 4 comodines (`50/50`, `Pista lógica`, `Lupa en mesa`, `Bitácora de pases`), configuración flexible de **Nivel**, **Modo Enfoque** y **Manejo de tiempos** (`Relajado` por defecto, `Medición visible` o `Desafío cronometrado`), y distinción métrica entre **acierto puro** (sin comodines ni colores) vs. **acierto asistido**.
- **Resumen Post-Mano con Comparativa N4 y persistencia JSON multi-intento (`backend/entrenamiento_saves/`):** Al cerrar cada mano muestra resumen de preguntas falladas/saltadas con explicación, **comparativa táctica post-mano frente a Bot N4** (`comparativaTacticaService.js`, reconstruida exclusivamente con información pública + mano del humano, sin leer manos ocultas de bots ni gastar cuota Gemini) y enlace a `LaboratorioEstudio`. Persiste `perfil_<usuario>.json` (radar de 6 micro-habilidades y tiempos promedio) y partidas portables (`tipo: "ENTRENAMIENTO_DOMINO"`, `version: 1`) con `manos[]` (`dealtHands + starter + historialJugadas[]`) e `intentos[]` para **repetir las mismas manos varias veces** y medir el avance entre intentos, con exportación/importación y limpieza segura (`DELETE /api/entrenamiento/saves`).

### 3.9 Arquitectura v2 Aprobada (`plan/domino_v2_aprobada.md` — Planificada en 7 Etapas)
- **Consolidación a 3 modos 100% Bots Avanzados en proceso único (`:3001`):** Sirve API REST, Socket.IO v4 y `frontend/dist` desde `:3001` para exposición temporal vía Cloudflare Tunnel. Conserva únicamente **Bots Avanzados (`N1–N4`)**, **Multijugador en Red** (sillas robot/desconectadas migradas a `BotDecisionService N4` + `MemoriaPublica` por sala/mano) y **Torneo Mundial con Bots Avanzados** (`torneo-ia`). Elimina Modo Estudio, motores clásicos (`analysis-engine`, `knowledge-engine`, `rule_*.json`, MIV/MORF), Torneo Clásico, Análisis de Bots, Entrenamiento Interactivo y Laboratorio de Replay/depuración, extrayendo `backend/core/` puro para reglas legales y turnos.
- **Control de acceso (3 roles) e Invitaciones VIP en SQLite WAL (`backend/data/domino_v2.db`):**
  - `SUPER_ADMIN` único desde `.env`, `ADMIN` con hash `scrypt`, y `GUEST` exclusivamente vía `?invite=<token_48_hex>` (apodo sanitizado `<= 20` chars, entrada directa a 1 humano vs. 3 bots `N4` con UI ultra-limpia sin Analizador IA ni selector de modos).
  - **Cuota y ciclos `GUEST`:** `5` partidas completas a `100` pts + expiración por defecto de **`4 horas`** (configurables), descuento atómico en SQLite al pulsar *"Iniciar Nueva Partida"* y **gracia de reconexión de `5 minutos`** (superado ese plazo o al abandonar, libera RAM y registra `ABANDONED_TIMEOUT` / `ABANDONED`).
- **`GeminiGuard` (`backend/services/geminiGuard.js`):** Cupo rotativo de **máximo `2` mesas `GUEST` simultáneas** con Gemini; mesas excedentes corren `N4` local con notificación en UI y reciben la plaza automáticamente al bajar a `< 2`; ante `HTTP 429` / `RESOURCE_EXHAUSTED`, apaga Gemini globalmente y alerta al `SUPER_ADMIN`.
- **Seguridad Activa en 6 capas:** (1) Zero Trust en raíz, (2) `io.use` con JWT obligatorio y tope global de `16` sockets, (3) `trust proxy` (`CF-Connecting-IP`/`X-Forwarded-For`) + rate limiting + `blocked_ips` automático (`>= 5` fallos Admin / `>= 10` tokens inválidos), (4) cabeceras HTTP (`Referrer-Policy: no-referrer`), CORS estricto, payload `<= 32 KB` y anti-flood Socket.IO, (5) detector de anomalías con Modal de Alerta en vivo al `SUPER_ADMIN`, y (6) **Kill Switch en 2 niveles** (Nivel A: expulsa `GUEST` y cierra público con `503` dejando vivo solo al `SUPER_ADMIN`; Nivel B: apagado limpio del proceso).

---

## 4. Motores Core y Jerarquía de Decisión

1. **`statistics-engine/index.js`:** Lleva `pintasGlobal[0..6]` (dobles cuentan **1 sola vez**), `faltantes = 7 - pintasGlobal[p]`, `pintasMuertas` (`faltantes === 0`) y `mapaCalor[0..6]`.
2. **`game-engine/index.js`:** Valida jugadas (`isJugadaValida`, incluyendo restricción de salida `[6|6]` y prohibición de doble sobre doble), gestiona `nextTurn`, aplica regla de equilibrio en puntas iguales (coloca en el lado con menos fichas) y delega la elección estratégica a `analysis-engine`.
3. **`knowledge-engine/index.js` + `morf.js`:** Construye el conocimiento relativo al observador (`construirConocimiento`): consolida `mrh`, deduce fichas con 100% de certeza (`deducirFichasCuadre`), estima `probabilidadTrancaGanada` (logística `1 / (1 + exp(-diff/12))`) y mantiene `morf` (`rolDe`: `observador | companero | rival_anterior | rival_siguiente`).
4. **`analysis-engine/`:** Evalúa reglas JSON recargadas en caliente desde `backend/config/` mediante AST seguro (`astEngine.js`, sin `eval`):
   - `board.length === 0` (`opening`): `rule_opening.json` (14 reglas `P1–P14`).
   - `board.length === 1` (`second`): `rule_second_tile.json` (9 reglas `P1–P9`).
   - `board.length >= 2` (`remaining`): `rule_remaining_tiles.json` (v3.2.0 `arbol_decisiones_roles`) ejecutado en orden estricto:
     - **CAPA 0/1 (`prevalidadorGlobal.js`):** `evaluarTranca7Mesa` (`P_TRANCA_7_MESA` + vetos a cierres perdedores) → `evaluarTrancaSegura` (`P_TRANCA_SEGURA`) → `aplicarVetoAutoAhorqueMonopolio` → `abrirPintaMonopolio` (`MONOPOLIO_ABRIR_PINTA`) → `verificarPotencialTrancaEstrategica` (`TRANCA_INDUCIDA_MORF`).
     - **CAPA 2 (`prevalidadorGlobal.js`):** `verificarMayoriaAbsoluta` (`MAYORIA_ABSOLUTA`, 5+ fichas en mano sin monopolio 7/7).
     - **CAPA 3 (`evaluadorCasos.js` + `selectorJugadas.js`):** selecciona el primer caso aplicable (`CASE_1_BOT1_MANO`, `CASE_2_BOT2_MANO`, `CASE_3_SOY_MANO`, `CASE_4_DEFAULT`), evalúa sus `sub_reglas`, arbitra candidatos (`aplicarArbitraje`) y selecciona extremo con `preferirExtremoDoctrina`.

---

## 5. Contratos de API HTTP y Socket.IO

### 5.1 Endpoints HTTP REST (`backend/server.js`)

| Método | Ruta | Middleware / Seguridad | Propósito |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/token` | Ninguno | Emite JWT HS256 de 12 h para Red Local (`{ nombre_usuario }`). |
| `POST` | `/api/validar-clave-bots` | `process.env.CLAVE_MODO_BOTS` | Valida acceso al Modo Estudio (`{ clave }`). |
| `POST` | `/api/analista/preguntar` | `validarSesion`, `validarCuerpo` (≤100 KB), `limitePreguntas` (5/min, 300/día) | Consulta táctica a Gemini (`gemini-3.6-flash` por defecto). Retorna `503` sin API key. |
| `GET` | `/api/analista-nativo/salud` | Ninguno | Healthcheck del intérprete determinista nativo. |
| `POST` | `/api/analista-nativo/preguntar` | Ninguno | Pregunta en lenguaje natural resuelta determinísticamente sobre `contextoAnalitico`. |
| `POST` | `/api/analisis-nativo` | Busca `sesionesEstudio.get(sessionId)` (`404` si no existe) | Replay y evaluación determinista sin mutación de una ronda/jugada (`{ sessionId, ronda?, jugada_index? }`). |
| `POST` | `/api/torneo/crear` | `validarClaveBots` (`CLAVE_MODO_BOTS`) | Crea un torneo nuevo (`{ nombreTorneo, nombreHumano? }`), genera/completa 16×2 equipos vía Gemini + fallback y devuelve el JSON Maestro inicial. |
| `POST` | `/api/torneo/importar` | `validarClaveBots` (`CLAVE_MODO_BOTS`) | Valida integridad de un JSON Maestro subido por el usuario y lo carga en memoria para reanudar el torneo. |
| `GET` | `/api/torneo/:torneoId` | `validarClaveBots` (`CLAVE_MODO_BOTS`) | Retorna el estado actual completo del torneo activo. |
| `GET` | `/api/torneo/:torneoId/exportar` | `validarClaveBots` (`CLAVE_MODO_BOTS`) | Devuelve el JSON Maestro descargable en cualquier momento (incluso a mitad de ronda). |
| `POST` | `/api/torneo/:torneoId/simular` | `validarClaveBots` (`CLAVE_MODO_BOTS`) | Ejecuta simulación secuencial `BOTS_HEADLESS` (`{ scope: 'partido' \| 'grupo' \| 'ronda', matchId?, groupId? }`) sin bloquear el event loop. |
| `GET` | `/api/torneo/saves` | `validarClaveBots` (`CLAVE_MODO_BOTS`) | Lista los archivos JSON de autoguardado existentes en `backend/torneos_saves/`. |
| `DELETE` | `/api/torneo/saves` | `validarClaveBots` (`CLAVE_MODO_BOTS`) | Elimina de forma segura únicamente los archivos `.json` dentro de `backend/torneos_saves/` para evitar saturar el disco. |
| `GET` | `/api/bots-ia/config` | `validarClaveBots` (`CLAVE_MODO_BOTS`) | Devuelve los valores por defecto de `bots_avanzados_config.json` (niveles iniciales, playouts, timeouts, tope Gemini y disponibilidad de `GEMINI_API_KEY`). |
| `POST` | `/api/bots-ia/coach-mc` | `validarClaveBots` (`CLAVE_MODO_BOTS`) | Evalúa bajo demanda las jugadas legales del humano en la sesión activa mediante Monte Carlo puro usando únicamente `memoriaPublica` + mano del humano. |
| `POST` | `/api/bots-ia/coach-gemini` | `validarClaveBots` (`CLAVE_MODO_BOTS`) | Consulta a Gemini sobre la evaluación MC del turno humano (incluyendo jugada tentativa opcional `miIdea`) devolviendo *Structured Output* táctico y comparativo. |
| `POST` | `/api/bots-ia/resumen-mano` | `validarClaveBots` (`CLAVE_MODO_BOTS`) | Genera el Resumen Post-Mano con Gemini (1 llamada) usando el `historialCompleto` y las decisiones clave de la ronda finalizada. |
| `POST` | `/api/torneo-ia/crear` | `validarClaveBots` (`CLAVE_MODO_BOTS`) | Crea un Torneo Bots IA nuevo (`{ nombreTorneo, nombreHumano? }`, meta 100 pts, `tipoTorneo: "BOTS_AVANZADOS"`), genera 16×2 equipos vía Gemini + fallback y devuelve el JSON Maestro inicial. |
| `POST` | `/api/torneo-ia/importar` | `validarClaveBots` (`CLAVE_MODO_BOTS`) | Valida integridad y etiqueta `tipoTorneo === "BOTS_AVANZADOS"` de un JSON Maestro subido por el usuario y lo carga en memoria para reanudar. |
| `GET` | `/api/torneo-ia/:torneoId` | `validarClaveBots` (`CLAVE_MODO_BOTS`) | Retorna el estado actual completo del Torneo Bots IA activo. |
| `GET` | `/api/torneo-ia/:torneoId/exportar` | `validarClaveBots` (`CLAVE_MODO_BOTS`) | Devuelve el JSON Maestro descargable del Torneo Bots IA en cualquier momento. |
| `POST` | `/api/torneo-ia/:torneoId/simular` | `validarClaveBots` (`CLAVE_MODO_BOTS`) | Ejecuta simulación secuencial `BOTS_HEADLESS` con bots **N1** (`{ scope: 'partido' \| 'grupo' \| 'ronda', matchId?, groupId? }`, `0 ms`, sin Gemini) sin bloquear el event loop. |
| `GET` | `/api/torneo-ia/saves` | `validarClaveBots` (`CLAVE_MODO_BOTS`) | Lista los archivos JSON de autoguardado existentes en `backend/torneos_ia_saves/`. |
| `DELETE` | `/api/torneo-ia/saves` | `validarClaveBots` (`CLAVE_MODO_BOTS`) | Elimina de forma segura únicamente los archivos `.json` regulares dentro de `backend/torneos_ia_saves/`. |
| `GET` | `/api/bot-analisis/config` | `validarClaveBots` (`CLAVE_MODO_BOTS`) | Devuelve configuración base del módulo Análisis Bots (niveles `N1..N4`, disponibilidad `GEMINI_API_KEY`, `maxReintentosGemini: 3` y límites). |
| `POST` | `/api/bot-analisis/validar-importacion` | `validarClaveBots` (`CLAVE_MODO_BOTS`) | Valida/normaliza JSON de partida (`BOT_ANALISIS_PARTIDA` v1 o `fichas_iniciales`) y reconstruye estado determinista sin mutación (tablero, manos, turno, jugadas válidas, fin de mano/tranca). |
| `POST` | `/api/bot-analisis/evaluar-apertura` | `validarClaveBots` (`CLAVE_MODO_BOTS`) | Compara Bot Clásico (`rule_opening.json`) vs. Bot Avanzado (`N1..N4`) en salida siempre libre para 7 fichas (sin MC automático; MC/Gemini opcionales bajo demanda), incluyendo bloque experimental `aperturaDinamica` (`aperturaDinamica.js`) con desglose de puntajes. |
| `POST` | `/api/bot-analisis/evaluar-turno` | `validarClaveBots` (`CLAVE_MODO_BOTS`) | Reconstruye `MORF`/`MRH`/`Statistics` y `MemoriaPublica` desde `{ dealtHands, starter, historialJugadas }` y compara Bot Clásico vs. Bot Avanzado (`N1..N4`, respetando compuerta real de Gemini en `N3`/`N4`). |
| `POST` | `/api/bot-analisis/consultar-camino` | `validarClaveBots` (`CLAVE_MODO_BOTS`) | Consulta bajo demanda un camino del Bot Avanzado (`HEURISTICA \| MC \| N4 \| GEMINI_PRUEBA`) o reintento manual de Gemini (`intento <= 3`) sin alterar el veredicto oficial. |
| `POST` | `/api/bot-analisis/chat` | `validarClaveBots` (`CLAVE_MODO_BOTS`) | Chat de profundización sobre el turno/apertura actual en modo `BACKEND` (determinista) o `GEMINI` (bajo demanda con `intento <= 3`). |
| `GET` | `/api/entrenamiento/config` | `validarClaveBots` (`CLAVE_MODO_BOTS`) | Devuelve defaults de `entrenamiento_config.json` (bots N4, tiempos, cupo Gemini, comodines, niveles y ejes) y disponibilidad de `GEMINI_API_KEY`. |
| `GET` | `/api/entrenamiento/perfil` | `validarClaveBots` (`CLAVE_MODO_BOTS`) | Devuelve el perfil acumulado del usuario (`perfil_<usuario>.json`), radar por micro-habilidad, tiempos promedio y métricas puro vs. asistido. |
| `PUT` | `/api/entrenamiento/perfil/preferencias` | `validarClaveBots` (`CLAVE_MODO_BOTS`) | Actualiza y persiste las preferencias anti-estrés del entrenador (nivel, modo enfoque, manejo de tiempos, colores y comodines). |
| `GET` | `/api/entrenamiento/saves` | `validarClaveBots` (`CLAVE_MODO_BOTS`) | Lista las partidas entrenables guardadas en `backend/entrenamiento_saves/` con resumen de intentos y evolución de aciertos. |
| `GET` | `/api/entrenamiento/saves/:id/exportar` | `validarClaveBots` (`CLAVE_MODO_BOTS`) | Descarga el JSON portable `ENTRENAMIENTO_DOMINO` v1 completo (repartos, jugadas, preguntas/respuestas e `intentos[]`). |
| `POST` | `/api/entrenamiento/saves/importar` | `validarClaveBots` (`CLAVE_MODO_BOTS`) | Valida e importa un JSON `ENTRENAMIENTO_DOMINO` v1 para consulta histórica o re-entrenamiento multi-intento. |
| `DELETE` | `/api/entrenamiento/saves` | `validarClaveBots` (`CLAVE_MODO_BOTS`) | Elimina de forma segura archivos `.json` regulares seleccionados o acumulados dentro de `backend/entrenamiento_saves/`. |
| `POST` | `/api/auth/login` *(v2 planificado)* | Rate Limit + `blocked_ips` | Autentica `SUPER_ADMIN` (`.env`) o `ADMIN` (SQLite `scrypt`) y emite JWT con `role`. |
| `GET` | `/api/auth/me` *(v2 planificado)* | JWT válido | Devuelve identidad activa (`role`, `username`/`nickname`, estado de acceso público). |
| `GET` | `/api/invite/validar/:token` *(v2 planificado)* | Rate Limit + `blocked_ips` | Valida estado de invitación VIP (`ACTIVE \| EXHAUSTED \| EXPIRED \| REVOKED`), saldo `used_count/max_uses` y tiempo restante (`4h` por defecto). |
| `POST` | `/api/invite/ingresar` *(v2 planificado)* | Rate Limit + `blocked_ips` | Valida token + apodo sanitizado (`<= 20` chars) y emite JWT de rol `GUEST` (no descuenta uso hasta iniciar partida). |
| `GET` / `POST` / `PATCH` / `DELETE` | `/api/admin/invites` *(v2 planificado)* | JWT `SUPER_ADMIN` | CRUD completo de invitaciones VIP, historial de hasta 5 intentos (`match_attempts`), revocación, reseteo de usos y depuración SQLite. |
| `GET` / `DELETE` | `/api/admin/blocked-ips` *(v2 planificado)* | JWT `SUPER_ADMIN` | Lista y desbloquea IPs registradas en `blocked_ips`. |
| `GET` / `DELETE` | `/api/admin/security-events` *(v2 planificado)* | JWT `SUPER_ADMIN` | Consulta y depura eventos de auditoría/ataques en `security_events`. |
| `PUT` | `/api/admin/gemini` *(v2 planificado)* | JWT `SUPER_ADMIN` | Switch manual global de `GeminiGuard` y consulta de plazas activas (`0..2`). |
| `POST` | `/api/admin/kill-switch` *(v2 planificado)* | JWT `SUPER_ADMIN` | Ejecuta Kill Switch **Nivel A** (`mode: 'lock_public'`, mantiene vivo solo `SUPER_ADMIN`) o **Nivel B** (`mode: 'shutdown'`, cierre limpio de SQLite y proceso). |

### 5.2 Eventos Socket.IO

- **Modo Estudio (Cliente → Servidor):** `setJugarBots`, `setNombreJugador`, `setPaused`, `setDevSpeed`, `setPlayTime`, `getReparto`, `nuevaReparto`, `cargarReparto`, `playTile`, `passTurn`, `startGame`, `restartRound`.
- **Modo Estudio (Servidor → Cliente):** `gameState`, `gameOver`, `invalidMove`, `repartoJson`.
- **Red Local (Cliente → Servidor):** `crear_partida`, `obtener_partidas_locales`, `obtener_sala`, `request_invite_ticket`, `sala_validar_ticket`, `desalojar_y_ocupar_silla`, `iniciar_juego`, `sala_jugar`, `sala_pasar`, `sala_continuar`, `sala_nueva_ronda`, `sala_abrir_laboratorio`, `sala_cerrar_laboratorio`, `sala_accion_laboratorio`, `sala_abandonar`, `sala_cerrar_partida`, `sala_obtener_estado`.
- **Red Local (Servidor → Cliente):** `sala_estado`, `sala_partidas`, `sala_eliminada`, `sala_gameState`, `sala_gameOver`, `sala_laboratorio_sync`.
- **Modo Torneo (Cliente → Servidor):** `torneo_unirse`, `torneo_iniciar_partido`, `torneo_jugar`, `torneo_pasar`, `torneo_salir_mesa`.
- **Modo Torneo (Servidor → Cliente):** `torneo_estado`, `torneo_gameState`, `torneo_gameOver`, `torneo_partido_finalizado`, `torneo_simulacion_progreso`, `torneo_error`.
- **Modo Bots Avanzados (Cliente → Servidor):** `bots_ia_iniciar`, `bots_ia_configurar`, `bots_ia_jugar`, `bots_ia_pasar`, `bots_ia_nueva_ronda`, `bots_ia_pausar`, `bots_ia_set_entrenamiento`, `bots_ia_salir`.
- **Modo Bots Avanzados (Servidor → Cliente):** `bots_ia_gameState`, `bots_ia_gameOver`, `bots_ia_historial`, `bots_ia_error`.
- **Modo Torneo Bots IA (Cliente → Servidor):** `torneo_ia_unirse`, `torneo_ia_iniciar_partido`, `torneo_ia_jugar`, `torneo_ia_pasar`, `torneo_ia_nueva_ronda`, `torneo_ia_salir_mesa`.
- **Modo Torneo Bots IA (Servidor → Cliente):** `torneo_ia_estado`, `torneo_ia_gameState`, `torneo_ia_gameOver`, `torneo_ia_partido_finalizado`, `torneo_ia_simulacion_progreso`, `torneo_ia_error`.
- **Modo Análisis de Bots:** Sin eventos Socket.IO (arquitectura 100% REST *stateless* vía `/api/bot-analisis/*`).
- **Modo Entrenamiento Interactivo (Cliente → Servidor):** `entrenamiento_iniciar`, `entrenamiento_repetir_partida`, `entrenamiento_configurar`, `entrenamiento_responder`, `entrenamiento_usar_comodin`, `entrenamiento_saltar_pregunta`, `entrenamiento_ver_explicacion`, `entrenamiento_jugar`, `entrenamiento_pasar`, `entrenamiento_nueva_ronda`, `entrenamiento_salir`.
- **Modo Entrenamiento Interactivo (Servidor → Cliente):** `entrenamiento_gameState`, `entrenamiento_pregunta`, `entrenamiento_resultado_pregunta`, `entrenamiento_comodin_respuesta`, `entrenamiento_resumen_mano`, `entrenamiento_gameOver`, `entrenamiento_error`.
- **v2 Invitados VIP y Seguridad Activa *(planificado)* (Cliente → Servidor):** `guest_iniciar_partida` (descuento atómico `used_count + 1`), `guest_reconectar_partida` (dentro de ventana de gracia `5 min`), `guest_jugar`, `guest_pasar`, `guest_nueva_ronda`, `guest_salir`.
- **v2 Invitados VIP y Seguridad Activa *(planificado)* (Servidor → Cliente):** `guest_gameState`, `guest_gameOver`, `guest_saldo_actualizado`, `guest_error`, `gemini_guard_status` (aviso de paso a motor táctico local o reactivación de IA al liberarse plaza `< 2`), `public_access_locked` (expulsión por Kill Switch Nivel A), `admin_security_alert` (alerta en tiempo real al `SUPER_ADMIN` para modal anti-ataque).

### 5.3 Contrato de `gameState`
Campos comunes clave: `roomConfig`, `players`, `teams`, `hands`, `dealtHands`, `starter`, `currentTurn`, `requireDoubleSix`, `scores`, `teamScores`, `roundNumber`, `board[]`, `extremes`, `hasValidMoves`, `consecutivePasses`, `fallasDetectadas`, `mrh`, `morf`, `ia` (`aperturas`, `pasos`, `ultima_jugada_info`, `analisis_turno`), `semaforo`, `gameOver`, `lastRoundScores`, `lastRoundWinnerTeamId`, `matchWinnerTeamId`, `matchHistory`, `paused`, `barajando`, `barajandoMs`, `repartoMs`, `esperaMs`, `lastPassedId`, `turnLocked`, `pintasGlobal`, `faltantes`, `pintasMuertas`, `mapaCalor`, `miv`.
- **Solo Estudio:** `devSpeed`, `devPlayTimeS`, `estudio` (`{ partida, MORF }`).
- **Solo Red Local:** `turnOrder`, `ultimaJugada`, `feed` (máx. 14 entradas).
- **Solo Torneo:** `turnOrder`, `torneoMeta` (`{ torneoId, matchId, fase, ronda, executionMode, teamA, teamB }`). Manos ajenas enmascaradas en `HUMAN_VS_BOTS` mientras `gameOver === false`; las 4 manos descubiertas en `BOTS_VISIBLE`.
- **Solo Bots Avanzados:** `turnOrder`, `botsIaMeta` (`{ sessionId, nivelesPorBot, llamadasGeminiUsadas, limiteGeminiMano, geminiDisponible, modoEntrenamiento, tiempoTurnoMinMs, tiempoTurnoMaxMs }`, donde `nivelesPorBot` admite `'N1' | 'N2' | 'N3' | 'N4'`), `pausado`, `historialDecisiones[]` (incluye `matrizNivel4` opcional con votos de los 4 pasos y criterio de consenso/desempate, sanitizado sin alternativas ocultas de bots mientras `gameOver === false` y `modoEntrenamiento === false`), y manos ajenas enmascaradas `{ left: null, right: null, masked: true }` mientras `gameOver === false`.
- **Solo Torneo Bots IA:** `turnOrder`, `torneoIaMeta` (`{ torneoId, matchId, fase, ronda, executionMode, botLevel, teamA, teamB, puntosMeta: 100 }`). Manos ajenas enmascaradas `{ left: null, right: null, masked: true }` en `HUMAN_VS_BOTS` mientras `gameOver === false` (incluido `dealtHands`); las 4 manos descubiertas en `BOTS_VISIBLE`. Sin `historialDecisiones` ni estado de Coach/Analizador.
- **Solo Entrenamiento Interactivo:** `turnOrder`, `entrenamientoMeta` (`{ sessionId, usuario, partidaId, intentoNumero, esRepeticion, nivelPreguntas, modoEnfoque, modoTiempo, coloresPorJugador, comodinesDisponibles, llamadasGeminiUsadas, limiteGeminiMano, geminiDisponible, preguntaPendienteId, pausado }`). Manos de los 3 bots `N4` y `dealtHands` enmascaradas `{ left: null, right: null, masked: true }` mientras `gameOver === false`; preguntas, comodines y explicaciones se emiten por sus eventos dedicados sin incluir respuestas ni manos ocultas en `entrenamiento_gameState`.

---

## 6. Escenario Responsivo, Geometría y Multimedia

- **`ResponsiveStage.jsx`:** Lienzo lógico unificado `1440×820` (`DESIGN_W = 1440`, `DESIGN_H = 820`) con factor uniforme `k` expuesto como `--k`. En dispositivos táctiles verticales (`vh > vw`), rota el escenario `90°` automáticamente y solicita bloqueo horizontal al primer toque.
- **Numeración relativa de puestos:** Sentido antihorario `['bottom', 'right', 'top', 'left']` con `pos = POS[((silla - sillaHumano) % 4 + 4) % 4]` (el jugador local queda abajo y su compañero arriba).
- **Motor geométrico (`geometryUtils.js`):** Fichas de `84×42px` con `FICHA_GAP = 1.5px` y límites base `{ LEFT: 180, RIGHT: 1260, TOP: 120, BOTTOM: 700 }`. Máquina de estados de 8 fases (brazo derecho: `RIGHT → UP → LEFT_HIGH → RIGHT_DOWN → RIGHT_INNER`; brazo izquierdo: `LEFT → DOWN → RIGHT_LOW`) replicada en `projectNext` para los objetivos interactivos.
- **Audio y Voz:** `audioEngine.js` sintetiza `golpe` y `pase` vía Web Audio API (`masterGain`) y reproduce MP3 de barajado/eventos preservando pistas activas con `audio.muted` para permitir alternar Sonido OFF→ON sin perder reproducciones en curso; `useSonidosJuego.js` coordina el disparo de `golpe` al aterrizaje del vuelo de ficha (con guardia `delta === 1` y silencio en `Undo`/reconexión/carga); `vozDominoEngine.js` usa `speechSynthesis` (`es-ES`) y alimenta `DialogoBurbujaBot.jsx` (solo en Modo Estudio).
- **Selección en 2 Clics y Vuelo de Ficha en Mesa (Planificado):** Especificado en `plan/VUELO DE FICHA EN MESA.md` para todas las mesas en vivo que comparten `Table.jsx` y `PlayerHand.jsx` (excluye `LaboratorioEstudio.jsx` y `AperturaLabView.jsx`). Define **2 clics estrictos** en todos los casos (sin doble clic rápido; convivencia con `BarraColocar.jsx`), disparo confirmado por estado (`board.length === prev + 1`), clon volador montado por portal en el mismo espacio lógico `1440×820` de `ResponsiveStage` mediante `vueloCoordenadas.js` + `useVueloFicha.js` + `FichaVoladoraOverlay.jsx` (sin tocar `geometryUtils.js`), ocultamiento temporal `opacity: 0` de la ficha destino (~300–350 ms con respaldo ~450 ms), origen por slot (`data-tile-key`) en manos descubiertas vs. centro `.tiles-container` (`data-player-id`) en manos enmascaradas, y cancelación instantánea ante interrupciones (pausa, barajado, fin de ronda, modal bloqueante, zoom/pan, `resize`, `Undo` o jugada consecutiva).
- **Jerarquía visual de turnos y control de cursor (Web + Móvil):** Contrato compartido en `PlayerHand.jsx/.css`, `Table.css` y `Tile.jsx/.css` (ver `plan/UI_TURNO_Y_FICHAS_SPEC.md`) aplicable a todas las mesas en vivo (`NetworkGame`, `BotsAvanzadosGame`, `TorneoIAGame` en `HUMAN_VS_BOTS`/`BOTS_VISIBLE`, y `GuestBotsGame`): evalúa `estaJugando` (neutro en `barajando`/`paused`/`gameOver`) y `esAsientoInteractivo` (humano único, multi-asiento `jugarBots` o `false` en espectador), resalta el atril activo (`#00ff66` `5px` sin *layout shift* + fondo `#111b27`), envía a segundo plano los 3 asientos en espera, restringe `cursor: pointer` exclusivamente a fichas jugables del asiento interactivo (preservando `projectNext` y `grab/grabbing` en `Table.jsx`), bloquea clics solo en fichas internas sin afectar controles auxiliares, y compone `transform` para respetar el escalado táctil en celulares.

---

## 7. Operación en Antigravity (Optimización de Contexto)

El repositorio está estructurado para **divulgación progresiva** nativa en Antigravity:
1. **Siempre cargado (bajo costo de tokens):** [AGENTS.md](./AGENTS.md) y [GEMINI.md](./GEMINI.md) en la raíz (~5 KB totales).
2. **Referencia arquitectónica bajo demanda:** [rules.md](./rules.md), [agente.md](./agente.md), [antigravity.md](./antigravity.md) y [archivos.md](./archivos.md).
3. **Habilidades autodescubiertas en `.agents/skills/`:**
   - `engine-mathematics` — Invariantes matemáticas, validez de mesa y jerarquía CAPA 0/1/2/3.
   - `morf-cognitive` — Deducción pura, purgas MORF y registro MRH.
   - `mode-isolation-audit` — Aislamiento Estudio vs. Red Local, JWT y enmascaramiento de manos.
   - `backend-surgical-change` — Edición quirúrgica CommonJS y validación `node --check`.
   - `frontend-ui-geometry` — React 19, fachada de mesa, `ResponsiveStage` y `geometryRegression.mjs`.
   - `torneo-orchestrator` — Invariantes del Módulo de Torneo, aislamiento triple, simulación secuencial no bloqueante y persistencia/limpieza segura en `backend/torneos_saves/`.
   - `bots-avanzados-engine` — Aislamiento cuádruple, `MemoriaPublica` autocontenida, doctrina de salida con prioridad dobles en pelo `4/5/6`, veto de tranca 100%, cascada N1–N3 intacta + orquestador N4 (consenso estricto `>= 3`, desempate `MC% + Bloqueo`, Gemini solo en ambigüedad), ritmo visual 4–5 s exclusivo del modo y contrato anti-spoiler del Modal Analizador IA.
   - `torneo-ia-orchestrator` — Aislamiento quíntuple (`backend/torneo-ia/` sin tocar `torneo/` ni `bot-engine/`), matriz de niveles/ritmos (`N1` 0 ms headless, `N2` 4–5 s / 3 s pase visible sin Gemini, `N4` 6–8 s / 4 s pase humano con cupo 21 Gemini/mano), limpieza de `MemoriaPublica` por partido, persistencia aislada en `backend/torneos_ia_saves/` (`tipoTorneo: "BOTS_AVANZADOS"`) y control local para ocultar papelillos.
   - `bot-analisis-lab` — Aislamiento séxtuple (`backend/bot-analisis/`), arquitectura REST *stateless* sin fugas de memoria, reconstrucción determinista (`dealtHands + starter + historialJugadas[]`), asimetría estricta en evaluación con 4 manos descubiertas en UI, salida siempre libre en aperturas (sin MC automático), fidelidad `N1–N4` con compuerta real de Gemini + prueba manual controlada y tope de 3 reintentos manuales en Gemini/Chat.
   - `entrenamiento-trainer` — Aislamiento séptuple (`backend/entrenamiento/` y `frontend/src/components/entrenamiento/`), 3 bots `N4` consumidos en solo lectura con enmascaramiento estricto y limpieza de sesión/timers tras `5 s` de gracia, generador modular 100% determinista (Capa A pública + constante `168` pts + verificación anti-azar), modal arrastrable/minimizable con botón fijo de reapertura, controles estructurados sin texto libre, 4 comodines pedagógicos, toggle de colores por jugador vía fachada, métricas puro vs. asistido y persistencia JSON multi-intento en `backend/entrenamiento_saves/`.
   - `v2-security-invites` — Contratos e invariantes de Dominó WLOPERA v2: proceso único `:3001`, 3 roles (`SUPER_ADMIN`/`ADMIN`/`GUEST`), SQLite WAL con consumo atómico de invitaciones (`5/5` + expiración `4h` + gracia `5 min`), `GeminiGuard` de 2 plazas rotativas + corte `429`, 6 capas de seguridad activa (`trust proxy`, `io.use`, tope `16` sockets, `blocked_ips`, Modal de Alerta y Kill Switch en 2 niveles) y frontera UI ultra-limpia para `GUEST`.

---

## 8. Registro de Auditoría y Backlog Técnico

### Corregidos y verificados
1. **Enmascaramiento en `dealtHands` (Red Local):** `backend/network/sesionJuego.js` ahora envía `{ left: null, right: null, masked: true }` para fichas rivales activas (cero fuga de valores por WebSocket).
2. **Límite inferior en `RIGHT_DOWN`:** `frontend/src/utils/geometryUtils.js` ahora usa `bottomLimit` en paridad exacta con `projectNext` (verificado con `geometryRegression.mjs` sobre 48,000 tableros).
3. **Orden `ROSTER` en `analisisNativo.js`:** alineado con `TURN_ORDER` real (`HUMANO_WLOPERA → BOT_MARIA → BOT_CARLOS → BOT_VIOLETA`).
4. **Guardias de red y analista:**
   - `backend/server.js`: `obtener_partidas_locales` y `obtener_sala` ahora exigen `socket.tipo === 'HUMANO'`, y `sala_abrir_laboratorio` usa `socket.nombre_usuario`.
   - `backend/network/analista/middleware.js`: `validarSesion` ahora exige `sessionId` válido y activo en `sesionesEstudio`.
5. **Alineación de pruebas, arranque y UI:**
   - `backend/test/casos_remaining.js` actualizado a `tiempo_apremio` `5..8s` (49/49 pruebas en verde).
   - `run.bat` depurado sin cercas Markdown y `backend/package.json` actualizado con `"main": "server.js"` y script `"start": "node server.js"`.
   - `frontend/src/components/chatAnalistaNativo/ChatAnalistaNativo.jsx` montado mediante `createPortal(..., document.body)`.
   - `frontend/src/components/GuiaJuegoModal.jsx` (Huracán Este / Halcón Oeste) y `frontend/src/components/network/PanelPartidas.jsx` corregidos.

### Pendientes opcionales (decisiones de diseño o higiene — no bloqueantes)
- **Motores Core (diseño actual preservado):**
  - Semáforo amarillo (`sesionEstudio.js` / `sesionJuego.js`) registra falla confirmada cuando la mano llega a `0` en la pinta conectada.
  - `morf.js:purgarPinta` purga la pinta de toda la vista del observador tras paso o falla confirmada.
  - `rule_opening.json`: `PLAY_ONLY_ALIEN_CARD` y `PLAY_HIGHEST_DOUBLE_OR_HEAVIEST_CARD` caen al `default: rankPorPips` en `actionRegistry.js`.
- **Higiene opcional:** MP3 opcionales en `frontend/public/sounds/` (`inicio_juego.mp3`, `ganar_partida.mp3`, `ganar_torneo.mp3`), archivos huérfanos/diagnóstico (`RoundOver.jsx`, `AntiRotar.jsx`, `backend/test.js`, `frontend/src/utils/__probeCorner.mjs`) y listeners debug no expuestos (`DebugPanel`, `window.socketDebug`).
