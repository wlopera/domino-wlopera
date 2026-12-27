# Resumen Ejecutivo del Proyecto — Dominó WLOPERA

> **Versión actual:** `1.101026-9`  
> **Tipo de proyecto:** Plataforma web integral de dominó venezolano (doble-6 por parejas, 4 jugadores, equipos `{0, 2}` vs `{1, 3}`, partidas a `100` puntos).  
> **Propósito:** Combinar juego competitivo, multijugador en red local, torneos mundiales automatizados, inteligencia artificial multinivel, laboratorio comparativo de bots y entrenamiento cognitivo interactivo dentro de una sola aplicación modular.

---

## 1. Visión General

**Dominó WLOPERA** es una plataforma completa construida sobre **React 19** (frontend) y **Node.js + Express 5 + Socket.IO v4** (backend) que integra **7 modos operativos estrictamente aislados** más un **Laboratorio de Replay (`LaboratorioEstudio`)** transversal:

1. **Modo Estudio (Bots Clásicos):** laboratorio táctico y docente con reglas JSON, matriz probabilística (`MIV`), matriz cognitiva asimétrica (`MORF`), consola dev, voces criollas y analistas (nativo determinista + Gemini opcional).
2. **Red Local (Multijugador):** salas en tiempo real con autenticación JWT, invitaciones por enlace/ticket, desalojo de sillas bot, enmascaramiento estricto de manos ajenas y laboratorio de replay sincronizado.
3. **Torneo Mundial Clásico:** campeonato de 16 selecciones (parejas fijas de 2 jugadores) en 3 fases Round Robin ida y vuelta a 100 puntos, con modos interactivo, espectador y simulación rápida *headless*.
4. **Bots Avanzados (Entrenador IA):** motor de IA independiente (`N1` a `N4`) con heurística, Monte Carlo ponderado por creencias del tablero, Solver Exacto Alpha-Beta en finales cortos, Gemini API selectivo, orquestador multi-estrategia `N4` y Modal Analizador IA con pausa automática.
5. **Torneo Mundial Bots IA:** réplica aislada del formato de torneo de 16 selecciones impulsada exclusivamente por el motor de Bots Avanzados (`N1` en simulación *headless*, `N2` en modo espectador y `N4` contra el humano).
6. **Análisis de Bots:** laboratorio **REST *stateless*** (sin sesiones ni Socket.IO) para comparar lado a lado el **Bot Clásico** frente al **Bot Avanzado (`N1–N4`)** en *Aperturas* y *Partidas* reconstruidas desde JSON, con chat dual (Backend determinista + Gemini).
7. **Entrenamiento Interactivo (Domino Trainer):** módulo pedagógico cero estrés contra 3 bots `N4` que entrena memoria, conteo de tantos (`168` pts), conteo de pintas, fallas, deducción 100% y lectura de Cierre/Tranca mediante preguntas deterministas, 4 comodines, comparativa táctica post-mano y repetición multi-intento.

---

## 2. Stack Tecnológico y Arranque

| Capa | Tecnologías y Versiones | Entrada / Puerto |
| :--- | :--- | :--- |
| **Frontend** | React `19.2.8`, Vite `8.2.2`, `socket.io-client 4.8.3`, `lucide-react 1.47.0`, Oxlint `1.79.0` | `frontend/src/main.jsx` → `App.jsx` (Puerto `5173`) |
| **Backend** | Node.js (CommonJS), Express `5.2.1`, Socket.IO `4.8.3`, `jsonwebtoken 9.0.3`, `cors 2.8.6`, `dotenv 18.0.1` | `backend/server.js` (Puerto `PORT \|\| 3001`) |
| **IA Externa (opcional)** | Google Generative Language API `v1beta` (`GEMINI_MODEL \|\| gemini-3.6-flash`) | Usada en Analista IA, Equipos de Torneo, Bots Avanzados, Torneo IA y Análisis de Bots |
| **IA / Lógica Local** | Motores propios en JavaScript puro (AST sin `eval`, MORF, Monte Carlo, Alpha-Beta, NLP determinista) | 100% funcional sin conexión a Gemini (con fallbacks locales) |

### Variables de Entorno Clave (`backend/.env`)
- `PORT`: puerto del backend (por defecto `3001`).
- `CLAVE_MODO_BOTS`: clave de acceso para Estudio, Torneo, Bots IA, Torneo IA, Análisis Bots y Entrenamiento.
- `CLAVE_ADMIN_SALA`: clave opcional para crear salas en Red Local.
- `GEMINI_API_KEY` y `GEMINI_MODEL`: credenciales opcionales para las consultas a Gemini.

### Arranque Rápido
- **Windows (todo en uno):** ejecutar `run.bat` en la raíz del repositorio.
- **Manual:**
  - Backend: `cd backend && npm start` (o `npm run dev` con `nodemon`).
  - Frontend: `cd frontend && npm run dev` (o `npm run movil` para exponer en LAN).

---

## 3. Arquitectura General y Principios de Diseño

```mermaid
flowchart TD
    UI["Frontend React 19 + ResponsiveStage (1440x820)"]
    SEL["Inicio.jsx (Selector de 7 Modos + Invitacion URL)"]

    M1["1. Modo Estudio (GameContext)"]
    M2["2. Red Local (NetworkContext)"]
    M3["3. Torneo Clasico (TorneoContext)"]
    M4["4. Bots Avanzados (BotsAvanzadosContext)"]
    M5["5. Torneo Bots IA (TorneoIAContext)"]
    M6["6. Analisis de Bots (BotAnalisisContext - REST)"]
    M7["7. Entrenamiento (EntrenamientoContext)"]
    LAB["LaboratorioEstudio (Replay omnisciente)"]

    SRV["backend/server.js (Express 5 + Socket.IO v4, :3001)"]

    CORE["Motores Core - Caja Negra\ngame-engine | analysis-engine\nknowledge-engine | statistics-engine"]
    BOTENG["Motor Bots Avanzados\nbackend/bot-engine/ (N1-N4)"]
    SAVES["Persistencia Separada\nrepartos/ | torneos_saves/\ntorneos_ia_saves/ | entrenamiento_saves/"]

    UI --> SEL
    SEL --> M1 & M2 & M3 & M4 & M5 & M6 & M7
    M1 & M2 & M3 & M4 & M5 & M7 -.-> LAB

    M1 & M2 & M3 & M4 & M5 & M7 <-->|"Socket.IO + REST"| SRV
    M6 <-->|"REST stateless"| SRV

    SRV --> CORE
    SRV --> BOTENG
    SRV --> SAVES
    BOTENG -->|"Solo validez legal y turnos"| CORE
```

### Principios Arquitectónicos Inviolables
1. **Aislamiento estricto de los 7 modos:** cada modo tiene su propio orquestador en backend, su propio Context en frontend, su propia hoja de estilos encapsulada y su propia carpeta de persistencia. Ningún modo contamina el estado, eventos o sesiones de otro.
2. **Motores Core como Caja Negra:** `game-engine`, `analysis-engine`, `knowledge-engine` y `statistics-engine` no se modifican por temas de UI, CSS, geometría o sockets.
3. **Patrón Fachada en la UI de mesa:** `Table.jsx` y `PlayerHand.jsx` son componentes compartidos puros. Cada modo (Red Local, Torneo, Bots IA, Torneo IA, Análisis de Partidas y Entrenamiento) construye un objeto `facade` con el mismo contrato que `GameContext`, reutilizando la mesa sin acoplamiento.
4. **Enmascaramiento estricto de manos ocultas:** en todo modo donde el humano compite (Red Local, `HUMAN_VS_BOTS` en Torneos, Bots Avanzados y Entrenamiento), mientras `gameOver === false`, las fichas ajenas se envían al cliente como `{ left: null, right: null, masked: true }` (incluyendo `dealtHands`), impidiendo fugas de información por red.
5. **Enrutamiento sin dependencias externas:** `App.jsx` gestiona la navegación mediante estado (`ambiente`), sin `react-router` ni librerías externas de estado global.

---

## 4. Detalle de los 7 Modos Operativos

| # | Modo | Transporte | Motor de Bots | Visibilidad de Manos | Persistencia |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **1** | **Modo Estudio** | Socket.IO (`OBSERVADOR`) + REST | Core (Reglas JSON + MIV + MORF) | Omnisciente (configurable) | `backend/repartos/` (efímera) |
| **2** | **Red Local** | Socket.IO (`HUMANO` + JWT) + REST | Core (sillas bot libres) | Enmascarada hasta `gameOver` | Solo en memoria (salas activas) |
| **3** | **Torneo Clásico** | Socket.IO (`torneo_*`) + REST | Core (`N` único) | Enmascarada (humano) / Abierta (espectador) | `backend/torneos_saves/` |
| **4** | **Bots Avanzados** | Socket.IO (`bots_ia_*`) + REST | `bot-engine` (`N1`, `N2`, `N3`, `N4`) | Enmascarada (anti-spoiler) | Solo en memoria |
| **5** | **Torneo Bots IA** | Socket.IO (`torneo_ia_*`) + REST | `bot-engine` (`N1`/`N2`/`N4`) | Enmascarada (humano) / Abierta (espectador) | `backend/torneos_ia_saves/` |
| **6** | **Análisis de Bots** | **Solo REST *stateless*** | Core vs `bot-engine` (`N1–N4`) | 4 manos descubiertas en UI (evaluación asimétrica) | Import/Export JSON en cliente |
| **7** | **Entrenamiento** | Socket.IO (`entrenamiento_*`) + REST | `bot-engine` (`N4` solo lectura) | Enmascarada hasta `gameOver` | `backend/entrenamiento_saves/` |

### 4.1 Modo Estudio (`backend/network/sesionEstudio.js`)
- Crea una sesión aislada por pestaña (`sessionId` en `sessionStorage`) contra 3 bots fijos: **Huracán** (Derecha), **Tigre** (Arriba, compañero) y **Halcón** (Izquierda).
- Incluye herramientas exclusivas: `StudyDashboard` (auditoría de turno y tabla MORF), `DevConsole` (comandos de velocidad, tiempos y trazas), `RepartoModal` (carga manual de repartos JSON), `Semaforo` táctico, voces criollas (`useVozBots`), **Analista Nativo** (NLP determinista sin IA) y **Analista IA** (Gemini opcional con rate-limit `5/min`, `300/día`).

### 4.2 Red Local (`backend/network/salas.js` + `sesionJuego.js`)
- Autenticación mediante `POST /api/token` (JWT HS256 efímero de 12 horas).
- Ciclo de vida de sala: `EN_ESPERA` → `INICIADA` → `FINALIZADA` (con opción de continuar conservando marcador e historial).
- Invitaciones con tickets de un solo uso y soporte de reconexión. Si un invitado se desconecta, un bot toma su silla para no interrumpir la partida; si el creador cierra o se desconecta, la sala finaliza ordenadamente.
- Incluye `PanelAyudaEstrategica` (información estrictamente pública) y `LaboratorioEstudio` sincronizado entre anfitrión y espectadores.

### 4.3 Torneo Mundial Clásico (`backend/torneo/`)
- Campeonato de **16 selecciones** (Venezuela = 1 humano + 1 bot fijos; 15 países × 2 bots generados vía Gemini con respaldo local en `fallback_teams.json`).
- **3 Fases Round Robin ida y vuelta** (6 rondas/fase, partidos a `100` puntos):
  - **Fase 1:** 4 grupos (`A–D`) de 4 equipos → clasifican los 2 mejores de cada grupo (8).
  - **Fase 2:** 2 grupos semifinales (`E = [1°A, 2°B, 1°C, 2°D]` y `F = [2°A, 1°B, 2°C, 1°D]`) → clasifican 4.
  - **Fase 3:** Mesa Final de 4 equipos para definir al Campeón.
- **Bloqueo estricto de rondas**, desempates deterministas (Ronda 7), 3 modos de ejecución (`HUMAN_VS_BOTS`, `BOTS_VISIBLE`, `BOTS_HEADLESS` secuencial a `0 ms`), autoguardado JSON por cierre de ronda y exportación/importación del JSON Maestro completo.

### 4.4 Bots Avanzados (`backend/bot-engine/`)
- Entorno interactivo para jugar contra 3 bots configurables individualmente en niveles **`N1`, `N2`, `N3` o `N4`**, con ritmo visual de `4–5 s` por jugada para facilitar la lectura humana.
- Incluye el **Modal Analizador IA (`AnalizadorIAModal.jsx`)** con pausa automática de la mesa y 3 pestañas:
  1. **Mi Turno (Coach Humano):** consulta bajo demanda a Monte Carlo/Solver y Gemini usando solo información pública + mano humana.
  2. **Historial de Decisiones:** auditoría anti-spoiler (con modo entrenamiento opcional) que detalla votos de los 4 pasos de `N4`, Utilidad Normalizada, Solver Exacto y creencias del tablero.
  3. **Resumen Post-Mano:** análisis integral de la ronda con Gemini.

### 4.5 Torneo Mundial Bots IA (`backend/torneo-ia/`)
- Replica exactamente la estructura competitiva de 16 selecciones y 3 fases del Torneo Clásico, pero impulsada exclusivamente por `backend/bot-engine/` y con etiqueta `tipoTorneo: "BOTS_AVANZADOS"` para evitar cruces de archivos.
- **Matriz diferenciada por modo de ejecución:**
  - `BOTS_HEADLESS`: bots **N1**, `0 ms`, sin Monte Carlo ni Gemini.
  - `BOTS_VISIBLE`: bots **N2**, sin Gemini, 4 manos descubiertas, ritmo `4–5 s` por jugada / `3 s` pase.
  - `HUMAN_VS_BOTS`: bots **N4**, cupo de `21` llamadas Gemini por mano, manos enmascaradas, ritmo `6–8 s` por jugada / `4 s` pase.
- Libera `MemoriaPublica` al cierre de cada partido y agrega control local en mesa para ocultar confeti (`ConfettiOverlay`).

### 4.6 Análisis de Bots (`backend/bot-analisis/`)
- Arquitectura **100% REST *stateless***: el estado vive en React (`BotAnalisisContext`) y el backend reconstruye motores efímeros por cada petición.
- **Modalidad 1 — Aperturas:** carga de 7 fichas (selector visual de 28 fichas o JSON), salida siempre libre sin MC automático, comparativa Clásico vs. Avanzado (`N1–N4`) más evaluación experimental de **`aperturaDinamica.js`**.
- **Modalidad 2 — Partidas:** importación/exportación de JSON Maestro (`dealtHands + starter + historialJugadas[]`), 4 manos visibles en mesa con evaluación **estrictamente asimétrica** por turno, control manual de los 4 asientos, `Undo` multi-paso y aplicación directa de sugerencias.
- Respeta la compuerta real de Gemini en `N3`/`N4` (con botón manual de prueba controlada), expone telemetría completa (`rolMano`, `alertaRivalUnaFicha`, `solverFinales`, Utilidad Normalizada, Creencias Capa A/B) e incluye **Chat dual (Backend determinista + Gemini bajo demanda con tope de 3 reintentos)**.

### 4.7 Entrenamiento Interactivo (`backend/entrenamiento/`)
- Partidas contra **3 bots `N4`** con configuración cero estrés (nivel, enfoque por micro-habilidad y modo de tiempo: *Relajado*, *Medición* o *Cronometrado*).
- Dispara una **pregunta 100% determinista** en cada turno humano (excepto primera ficha si es salidor), basada únicamente en información pública (`MemoriaPublica`, Capa A 100% y constante de `168` puntos): memoria de jugadas/pases, conteo de tantos y pintas, fallas por bot, deducción exacta y **lectura de Cierre/Tranca**.
- Modal arrastrable y minimizable (`PreguntaTrainerModal`) con botón fijo de reapertura, controles 100% estructurados, **4 comodines** (`50/50`, pista lógica, lupa en mesa, bitácora de pases), toggle de colores por jugador y explicación paso a paso en fallos.
- Al cierre de cada mano presenta **Resumen Post-Mano + Comparativa Táctica frente a Bot N4** (sin leer manos ocultas ni gastar cuota Gemini) y guarda perfiles y partidas multi-intento (`ENTRENAMIENTO_DOMINO` v1) en `backend/entrenamiento_saves/` para repetir las mismas manos y medir progreso (*acierto puro vs. asistido*).

### Sub-modo Transversal: Laboratorio de Estudio (`LaboratorioEstudio.jsx`)
- Reproductor táctico omnisciente paso a paso (scrubber, play/pausa `1x/2x/3x`, rotación de asientos, importación/exportación JSON) accesible desde Estudio, Red Local (sincronizado), Torneos (Clásico e IA) y Entrenamiento.

---

## 5. Motores Core (Caja Negra) e Invariantes del Dominó

Los 4 motores en `backend/` concentran las reglas matemáticas y la IA clásica del dominó:

1. **`game-engine/index.js`:** única fuente de verdad de validez (`isJugadaValida`, `listarJugadasValidas`), turnos (`nextTurn`), equilibrio en puntas iguales y orquestación de decisiones.
2. **`statistics-engine/index.js`:** conteo lineal de pintas (`pintasGlobal[0..6]`), `faltantes`, `pintasMuertas` y `mapaCalor`.
3. **`knowledge-engine/index.js` + `morf.js`:** conocimiento relativo al observador, registro público `MRH`, deducción 100% cierta (`deducirFichasCuadre`), probabilidad logística de tranca ganada y matriz cognitiva asimétrica `MORF` por observador.
4. **`analysis-engine/`:** evaluador AST seguro (**cero `eval()`**) sobre reglas JSON recargadas en caliente desde `backend/config/`:
   - `rule_opening.json` (`board.length === 0`, 14 reglas `P1–P14`).
   - `rule_second_tile.json` (`board.length === 1`, 9 reglas `P1–P9`).
   - `rule_remaining_tiles.json` (`board.length >= 2`, v3.2.0) ejecutado en jerarquía estricta: **CAPA 0/1** (tranca 7 en mesa, tranca segura, veto auto-ahorque, abrir monopolio, tranca inducida) → **CAPA 2** (mayoría absoluta) → **CAPA 3** (casos por rol `CASE_1..CASE_4` + arbitraje).

### Invariantes Matemáticas Críticas
- **Conteo de pintas:** cada ficha mixta `[a|b]` suma `1` a `a` y `1` a `b`; cada **doble** `[p|p]` suma **1 sola vez** a `p`.
- **Pintas faltantes y muertas:** `faltantes[p] = 7 - pintasGlobal[p]`; al llegar a `0`, entra en `pintasMuertas[]`.
- **Constante de tantos:** el mazo doble-6 completo (28 fichas) suma exactamente **`168` puntos**.
- **Reglas de mesa:** prohibido colocar doble sobre doble; salida obligada `[6|6]` cuando `requireDoubleSix === true`; re-barajado automático (máx. 1 vez) si alguien recibe `>= 4` dobles; cierre por `empty_hand`, `auto_deadlock` o `deadlock` (`4` pases consecutivos); meta de partido **`100` puntos**.

---

## 6. Arquitectura del Motor de Bots Avanzados (`backend/bot-engine/`)

Diseñado como servicio agnóstico (`BotDecisionService.getMove`), sin dependencia de Express ni Socket.IO, reutilizado por **Bots Avanzados**, **Torneo Bots IA**, **Análisis de Bots** y **Entrenamiento**:

- **`memoriaPublica.js`:** notario en memoria por sesión en formato nativo `{ left, right }` (pintas jugadas, fallas 100% confirmadas, historial de eventos).
- **`modeloCreencias.js`:** inferencia asimétrica en 2 capas (sin tiempos de jugada):
  - **Capa A (100% certeza matemática):** propagación de restricciones (*Arc Consistency*) para fichas detectadas y fallas extendidas. Única capa autorizada para legalidad y veto de tranca.
  - **Capa B (probabilística del tablero):** pesos blandos por salidas libres, dobles no acostados, pintas evitadas/propuestas y tapar al compañero, usados para ponderar Monte Carlo y enriquecer el contexto de Gemini.
- **`reglasSalida.js`:** doctrina venezolana de salida libre compartida (`N1–N4`) con prioridad #1 a **dobles en pelo altos (`6-6 > 5-5 > 4-4`)**. *(Coexiste con el módulo experimental `aperturaDinamica.js`, evaluado en Análisis de Bots antes de una posible adopción).*
- **`solverFinales.js`:** detector `0 ms` de **auto-dominó forzado en 2 fichas** y **Solver Exacto Double-Dummy Alpha-Beta cooperativo** para finales con `<= 7` fichas ocultas.
- **Cascada de decisión por nivel:**
  - **Filtro común:** jugada obligada (`0 ms`) → deduplicación de extremos espejo → **veto estricto de tranca** (solo se tranca con 100% de certeza de ganar) → detector de 2 fichas.
  - **Nivel 1 (`N1`):** heurística rápida local (`< 5 ms`).
  - **Nivel 2 (`N2`):** Monte Carlo ponderado por creencias (`40` playouts/opción) o Solver Exacto α-β (`<= 7` ocultas).
  - **Nivel 3 (`N3`):** Monte Carlo (`80` playouts/opción) o Solver Exacto + **Gemini independiente de MC** solo si la diferencia top 1 vs. top 2 es `< 8%` (con cupo por mano).
  - **Nivel 4 (`N4`):** orquestador multi-estrategia que combina **Paso 1** (estadística básica), **Paso 2** (Solver Exacto o MC `150` playouts/opción) y **Paso 4** (heurística cooperativa con `rolMano` y `alertaRivalUnaFicha`); solo ante discrepancia local o margen `< 10%` invoca **Paso 3** (Gemini independiente de MC). Resuelve por **consenso estricto (`>= 3` votos)** o **Fusión por Utilidad Normalizada por Fase** (`inicio / desarrollo / final`).

---

## 7. Interfaz, Geometría y Multimedia (`frontend/`)

- **`ResponsiveStage.jsx`:** lienzo lógico unificado `1440×820` escalado mediante factor uniforme `--k`, con rotación automática de `90°` en dispositivos móviles verticales.
- **Motor geométrico (`utils/geometryUtils.js`):** posicionamiento en serpiente/espiral de 8 fases (`84×42px`, `FICHA_GAP = 1.5px`) con paridad exacta entre el renderizado y `projectNext` (zonas interactivas de colocación), verificado sobre **48,000 tableros sintéticos** con `geometryRegression.mjs`.
- **Mesa interactiva (`Table.jsx` y `PlayerHand.jsx`):** modo inspección/zoom (`1.10x–3.60x` con pan/pinch/rueda), atril fijo de 7 posiciones, confirmación de pase de doble toque y animación de barajado/reparto (`BarajandoOverlay.jsx`).
- **Audio y Voces:** `audioEngine.js` (síntesis Web Audio API de golpe/pase + MP3 de eventos) y `vozDominoEngine.js` (Web Speech API `es-ES` con frases criollas en Modo Estudio).

---

## 8. Mapa de Directorios del Repositorio

```text
c:\2026\Juego Domino\
├── AGENTS.md / GEMINI.md / rules.md   # Reglas inviolables y gobernanza para agentes
├── antigravity.md / archivos.md       # Plano maestro e inventario archivo por archivo
├── agente.md                          # Sistema multi-agente y matriz RACI
├── run.bat                            # Script Windows de arranque rápido
├── .agents/skills/                    # 10 habilidades estandarizadas bajo demanda
├── plan/                              # Especificaciones de diseño y este resumen.md
├── docs/                              # Plantillas de diagnóstico y solución quirúrgica
├── backend/
│   ├── server.js                      # Entrypoint Express 5 + Socket.IO v4 (:3001)
│   ├── config/                        # games_config.json y rule_*.json (recarga en caliente)
│   ├── game-engine/                   # [Caja Negra] Validez, turnos y orquestación
│   ├── statistics-engine/             # [Caja Negra] Conteo de pintas, faltantes y calor
│   ├── knowledge-engine/              # [Caja Negra] MRH, MORF y deducción 100%
│   ├── analysis-engine/               # [Caja Negra] AST sin eval, CAPA 0/1/2/3 y acciones
│   ├── network/                       # Identidad JWT, salas, sesionEstudio, sesionJuego y analistas
│   ├── study-dashboard/               # Snapshot didáctico para Modo Estudio
│   ├── torneo/                        # Modo Torneo Clásico (aislado)
│   ├── bot-engine/                    # Motor Bots Avanzados N1-N4 + sesión Bots IA
│   ├── torneo-ia/                     # Modo Torneo Bots IA (aislado)
│   ├── bot-analisis/                  # Modo Análisis de Bots (REST stateless)
│   ├── entrenamiento/                 # Modo Entrenamiento Interactivo (Domino Trainer)
│   ├── test/                          # 7 suites CLI de verificación automatizada
│   ├── repartos/                      # Persistencia efímera de Estudio (limpiada al arrancar)
│   ├── torneos_saves/                 # Snapshots JSON de Torneo Clásico
│   ├── torneos_ia_saves/              # Snapshots JSON de Torneo Bots IA
│   └── entrenamiento_saves/           # Perfiles y partidas multi-intento JSON
└── frontend/
    └── src/
        ├── App.jsx / main.jsx         # Selector de ambientes y montaje raíz
        ├── context/                   # 7 contextos aislados (Game, Network, Torneo, BotsAvanzados, TorneoIA, BotAnalisis, Entrenamiento)
        ├── components/                # Mesa compartida + carpetas aisladas por modo + estudio/ + chatAnalista*
        ├── hooks/                     # Replay, barajado, sonidos, voces, móvil y atajos
        ├── utils/                     # geometryUtils (+ regression), audio, voz, colores y backendUrl
        └── config/                    # Versión, comandos de consola y frases criollas
```

---

## 9. Pruebas, Calidad y Documentación de Referencia

### Comandos de Validación del Proyecto
| Área | Comando | Cobertura |
| :--- | :--- | :--- |
| **Sintaxis Backend** | `node --check <archivo.js>` | Verificación sintáctica obligatoria por archivo modificado |
| **Reglas Core (CAPA 0–3)** | `node backend/test/casos_remaining.js` | Reglas v3.2.0, MORF, trancas y arbitraje |
| **Motor Bots Avanzados** | `node backend/test/bot_engine.js` | Memoria, creencias, Solver Exacto, MC, N1–N4 |
| **Apertura Dinámica** | `node backend/test/apertura_dinamica.js` | Calibración y puntaje de salida experimental |
| **Torneo Clásico / IA** | `node backend/test/torneo_engine.js` / `torneo_ia_engine.js` | Fixtures, bloqueos, desempates, saves y headless |
| **Análisis de Bots** | `node backend/test/bot_analisis.js` | Replay *stateless*, asimetría y compuerta Gemini |
| **Entrenamiento** | `node backend/test/entrenamiento_engine.js` | Generadores deterministas, comodines, comparativa N4 y multi-intento |
| **Geometría del Tablero** | `node frontend/src/utils/geometryRegression.mjs` | 48,000 tableros sintéticos (solapes, límites y `projectNext`) |
| **Linter / Build Frontend** | `npm run lint` y `npm run build` (en `frontend/`) | Oxlint (reglas de hooks) y empaquetado Vite 8 |

### Documentación Maestra del Repositorio
- **`AGENTS.md` / `GEMINI.md`:** directrices resumidas cargadas automáticamente en cada sesión.
- **`rules.md`:** constitución técnica e invariantes inviolables.
- **`antigravity.md`:** plano maestro detallado con contratos de API REST, eventos Socket.IO y `gameState`.
- **`archivos.md`:** inventario técnico archivo por archivo con criticidad, exportaciones y dependencias.
- **`agente.md`:** organización multi-agente y protocolos de delegación.
- **`.agents/skills/*/SKILL.md`:** 10 habilidades especializadas por dominio (`engine-mathematics`, `morf-cognitive`, `mode-isolation-audit`, `backend-surgical-change`, `frontend-ui-geometry`, `torneo-orchestrator`, `bots-avanzados-engine`, `torneo-ia-orchestrator`, `bot-analisis-lab`, `entrenamiento-trainer`).
