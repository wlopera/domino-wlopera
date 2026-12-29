# Análisis de Bots Clásicos vs. Bots Avanzados — Módulo de Análisis (`bot_analisis.md`)

> **Estado:** Alcance y arquitectura técnica aprobados (listo para implementación por fases).  
> **Origen:** Modos de juego Bot Clásico (reglas JSON + MORF/MIV) y Bots Avanzados (`backend/bot-engine/`).  
> **Objetivo:** Permitir recrear aperturas y partidas reales (desde cero o en posiciones avanzadas) para comparar en el mismo estado cómo deciden el **Bot Clásico** y el **Bot Avanzado (`N1–N4`)**, inspeccionar sus rutas internas, profundizar mediante chat y exportar/reimportar escenarios mientras se optimiza el código de los bots.

---

## 1. Decisiones de Diseño Aprobadas

1. **Aislamiento séxtuple (6.º ambiente independiente):**
   - Vive exclusivamente en `backend/bot-analisis/` y `frontend/src/components/botAnalisis/` + `frontend/src/context/BotAnalisisContext.jsx`.
   - Acceso desde una 6.ª tarjeta **"Análisis Bots"** en `Inicio.jsx` protegida con `CLAVE_MODO_BOTS` (ambiente `bot_analisis` en `App.jsx`).
   - **Cero modificaciones** a los 4 motores core (`game-engine`, `analysis-engine`, `knowledge-engine`, `statistics-engine`, `config/rule_*.json`), a `backend/bot-engine/`, a `backend/torneo/`, a `backend/torneo-ia/` ni a `backend/network/*`.
   - Consume los motores existentes únicamente por sus interfaces públicas en modo solo-lectura / efímero.
2. **Arquitectura REST *stateless* (óptima y sin fugas de memoria):**
   - Sin Socket.IO ni `Map` de sesiones vivas ni temporizadores en el servidor.
   - El estado de la partida (`dealtHands`, `starter`, `historialJugadas[]`) vive en React (`BotAnalisisContext`). Cada consulta envía el escenario compacto (~2–4 KB) a `/api/bot-analisis/*`; el backend reconstruye los motores efímeros, responde y libera memoria al concluir el request.
   - Permite reiniciar el backend tras ajustar reglas o motores sin perder el escenario abierto en pantalla.
3. **JSON Maestro portable (iniciar, continuar o recrear en posición avanzada):**
   - Esquema versionado `tipo: "BOT_ANALISIS_PARTIDA"`, `version: 1`:
     - `dealtHands`: las 28 fichas repartidas inicialmente en los 4 puestos.
     - `starter`: identificador del jugador que inicia la mano.
     - `historialJugadas[]`: secuencia ordenada de jugadas (`{ jugador, tipo: 'JUGADA' | 'PASE', ficha?, extremo? }`; `[]` si es partida nueva).
     - `metadata` opcional (`nombres`, `nota`, `requireDoubleSix: false`).
   - El importador acepta además el formato simple `fichas_iniciales` (compatible con `RepartoModal.jsx`) para iniciar partidas nuevas.
   - La reconstrucción por *replay* determinista asegura que `MORF`, `MRH`, `StatisticsEngine` y `MemoriaPublica` sean 100% fieles al reimportar una posición avanzada.
4. **Visibilidad total en UI con asimetría real en motores:**
   - En *Análisis de Partidas*, las **4 manos se muestran siempre descubiertas**.
   - Al consultar al Bot Clásico o al Bot Avanzado, cada motor recibe **exclusivamente la mano del jugador en turno + información pública reconstruida** (`MORF`/`MRH` para Clásico; `MemoriaPublica` para Avanzado), garantizando cero trampa y 100% fidelidad respecto a una partida real.
5. **Modalidad 1 — Análisis de Aperturas:**
   - Salida **siempre libre** (`requireDoubleSix: false`).
   - Vista dedicada únicamente al jugador inferior (7 fichas visibles, sin mostrar las otras 3 manos).
   - Modal para definir/cargar las 7 fichas mediante **ambos métodos**: selector visual interactivo de las 28 fichas y pegado/carga de JSON.
   - Evaluación inicial rápida y determinista (Clásico `rule_opening.json` vs. Avanzado doctrina de salida del nivel elegido) **sin ejecutar MC automáticamente** para proteger el rendimiento; Monte Carlo queda disponible bajo demanda mediante botón explícito acotado.
6. **Modalidad 2 — Análisis de Partidas:**
   - Importación de JSON (partida nueva con selector de `starter`, o posición avanzada con `historialJugadas[]`).
   - Control manual del humano en los 4 puestos mediante **3 formas de avanzar cada turno**:
     1. Botón **"Aplicar jugada Bot Clásico"** desde la modal comparativa.
     2. Botón **"Aplicar jugada Bot Avanzado"** desde la modal comparativa.
     3. **Jugada libre del humano en la mesa** (clic en cualquier ficha válida del jugador en turno y extremo si aplica, o pase si no tiene jugadas legales).
   - Incluye **Deshacer (`Undo`)** paso a paso para explorar ramas alternativas y **Exportar JSON** en cualquier punto de la mano.
7. **Fidelidad a niveles `N1 / N2 / N3 / N4` y política de Gemini + reintentos:**
   - El análisis del Bot Avanzado respeta el nivel seleccionado (`N1`, `N2`, `N3` o `N4`) tal como funciona en producción:
     - **`N1` / `N2`:** No llaman a Gemini automáticamente; la modal notifica que el nivel no usa Gemini y habilita un botón opcional *"Probar con Gemini (solo análisis)"* controlado por el humano.
     - **`N3` / `N4` cuando la compuerta real SÍ se dispara** (`margen < 8%` en `N3`; discrepancia local o `margen < 10%` en `N4`): **ejecuta Gemini automáticamente**, igual que en jugada normal. Si falla, aplica el fallback real (`MC #1` / desempate `N4`) y ofrece reintento manual.
     - **`N3` / `N4` cuando la compuerta real NO se dispara** (ej. consenso `3/3` o ventaja MC clara): **no ejecuta Gemini**, notifica el motivo en la modal y habilita un botón opcional *"Probar con Gemini (solo análisis)"* controlado por el humano sin alterar el veredicto oficial.
   - **Chat de profundización (presente en todo momento del análisis):**
     - **Modo Backend (determinista):** responde sobre lo que controlan los motores (regla/CAPA, `MORF`, `MRH`, `MemoriaPublica`, `fallasConfirmadas`, tabla MC, votos/consenso `N4`, alternativas).
     - **Modo Gemini (bajo demanda del humano):** analiza en profundidad por qué el Clásico o el Avanzado recomiendan esa jugada recibiendo el diagnóstico completo de ambos motores.
   - **Política ante fallo de Gemini (motor o chat):** sin reintentos silenciosos infinitos; se permiten **máximo 3 reintentos manuales por consulta (`1/3`, `2/3`, `3/3`)** o esperar a criterio del humano.

---

## 2. Arquitectura y Contratos

### 2.1 Backend (`backend/bot-analisis/`, REST *stateless* con `CLAVE_MODO_BOTS`)

| Archivo | Responsabilidad |
| :--- | :--- |
| `config/bot_analisis_config.json` | Defaults (`nivelDefault: "N4"`, `maxReintentosGemini: 3`, límites de chat, presupuesto MC opcional en apertura, límite de historial `<= 60`). |
| `esquemaService.js` | Validación/normalización de 7 fichas (apertura) y JSON de partida (`BOT_ANALISIS_PARTIDA` v1 + retrocompatibilidad `fichas_iniciales`), más serialización de exportación. |
| `reconstructorService.js` | Replay determinista sin mutación sobre `game-engine`, `statistics-engine`, `knowledge-engine` (`MORF`/`MRH`) y `bot-engine/memoriaPublica`. |
| `comparadorService.js` | Comparación dual Bot Clásico vs. Bot Avanzado (`N1–N4`) para apertura y turno en curso, respetando compuerta real de Gemini y caminos bajo demanda (`HEURISTICA`, `MC`, `N4`, `GEMINI_PRUEBA`). |
| `chatAnalisisService.js` | Consultas deterministas al backend + cliente Gemini dedicado (prompt propio en `backend/bot-analisis/`, sin tocar `network/analista/` ni `bot-engine/geminiStrategist.js`). |
| `rutasBotAnalisis.js` | Router Express `/api/bot-analisis/*` protegido por `CLAVE_MODO_BOTS`. |

**Endpoints REST:**
- `GET /api/bot-analisis/config` — Configuración base y disponibilidad de `GEMINI_API_KEY`.
- `POST /api/bot-analisis/validar-importacion` — Valida JSON de partida (nuevo o avanzado) y devuelve estado reconstruido inicial (tablero, manos, turno, jugadas válidas, fin de mano/tranca).
- `POST /api/bot-analisis/evaluar-apertura` — Compara Bot Clásico vs. Bot Avanzado en salida libre para 7 fichas (`{ mano, nivelBotAvanzado, incluirMC?, forzarGemini? }`).
- `POST /api/bot-analisis/evaluar-turno` — Reconstruye la partida y compara Bot Clásico vs. Bot Avanzado (`{ dealtHands, starter, historialJugadas, nivelBotAvanzado }`).
- `POST /api/bot-analisis/consultar-camino` — Consulta bajo demanda un camino del Bot Avanzado (`HEURISTICA | MC | N4 | GEMINI_PRUEBA`) o reintento controlado de Gemini (`intento <= 3`).
- `POST /api/bot-analisis/chat` — Chat de profundización (`modo: 'BACKEND' | 'GEMINI'`, contexto dual, pregunta, historial del turno, `intento <= 3`).

### 2.2 Frontend (`frontend/src/context/BotAnalisisContext.jsx` + `frontend/src/components/botAnalisis/`)

| Archivo | Responsabilidad |
| :--- | :--- |
| `context/BotAnalisisContext.jsx` | Estado React de ambas modalidades, `dealtHands`/`starter`/`historialJugadas`, `Undo`, aplicación de jugada/pase, nivel `N1–N4`, peticiones REST, contador de reintentos Gemini (`0..3`) y chat del turno. |
| `BotAnalisisLayout.jsx` | Contenedor del 6.º ambiente con cambio entre *Análisis de Aperturas* y *Análisis de Partidas*, selector de nivel `N1–N4` y salida al inicio. |
| `AperturaLabView.jsx` | Vista de Modalidad 1 mostrando solo el atril inferior de 7 fichas + acceso a carga y análisis comparativo. |
| `CargarAperturaModal.jsx` | Modal dual para cargar las 7 fichas (selector visual de las 28 fichas + carga/pegado JSON). |
| `PartidaLabView.jsx` | Vista de Modalidad 2 reutilizando `Table.jsx` y `PlayerHand.jsx` vía fachada (4 manos descubiertas, juego manual en los 4 turnos, `Undo`, importar/exportar JSON y botón de análisis). |
| `ImportarPartidaModal.jsx` | Modal de carga/pegado JSON (partida nueva con selector de `starter` o posición avanzada) validada por backend. |
| `ComparadorBotsModal.jsx` | Modal comparativa Clásico vs. Avanzado (caminos Heurística/MC/N4/Gemini, aviso de compuerta Gemini, botón de prueba manual, reintentos `<= 3`, botones "Aplicar jugada" y Chat Backend/Gemini). |
| `botAnalisis.css` | Estilos encapsulados (`.bot-analisis-*`) heredando paleta y tipografía actuales. |

---

## 3. Plan de Implementación por Fases

### Fase 1 — Esquema JSON, Reconstructor Determinista y Comparador Puro (Backend)
- Crear `backend/bot-analisis/config/bot_analisis_config.json`, `esquemaService.js`, `reconstructorService.js` y `comparadorService.js`.
- Implementar validación de 7 fichas y 28 fichas (incluyendo `BOT_ANALISIS_PARTIDA` v1 y `fichas_iniciales`), replay determinista sin mutación (`MORF`/`MRH`/`Statistics` + `MemoriaPublica`), evaluación de aperturas (siempre libre, sin MC automático, MC opcional bajo demanda) y evaluación de turnos (`N1–N4` con compuerta real de Gemini y asimetría estricta).
- Crear suite de pruebas unitarias `backend/test/bot_analisis.js`.
- **Verificación:** `node --check` en cada archivo + `node backend/test/bot_analisis.js`.

### Fase 2 — Servicio de Chat Dual y Endpoints REST (`/api/bot-analisis/*`)
- Crear `backend/bot-analisis/chatAnalisisService.js` (modo Backend determinista + modo Gemini bajo demanda con prompt dedicado y error estructurado para tope de 3 reintentos).
- Crear `backend/bot-analisis/rutasBotAnalisis.js` y realizar el cableado mínimo en `backend/server.js` (montar `/api/bot-analisis` con `CLAVE_MODO_BOTS`).
- Ampliar `backend/test/bot_analisis.js` con pruebas de validación de rutas, tope `intento <= 3` y modo Backend del chat.
- **Verificación:** `node --check` en archivos tocados + `node backend/test/bot_analisis.js`.

### Fase 3 — Esqueleto Frontend, 6.ª Tarjeta en Inicio y Modal Comparativa + Chat
- Registrar ambiente `bot_analisis` en `frontend/src/App.jsx` y 6.ª tarjeta **"Análisis Bots"** en `frontend/src/components/Inicio.jsx` (con `CLAVE_MODO_BOTS`).
- Crear `frontend/src/context/BotAnalisisContext.jsx`, `BotAnalisisLayout.jsx`, `ComparadorBotsModal.jsx` y `botAnalisis.css`.
- Incluir en `ComparadorBotsModal.jsx` el desglose Clásico vs. Avanzado (`N1–N4`), estado de compuerta Gemini, botón de prueba manual de Gemini, botones de caminos bajo demanda (`Heurística`, `MC`, `N4`), control visual de hasta 3 reintentos ante fallo y Chat dual (`Backend` / `Gemini`).
- **Verificación:** `npm run lint` en `frontend/`.

### Fase 4 — Modalidad 1: Análisis de Aperturas
- Crear `CargarAperturaModal.jsx` (selector visual de las 28 fichas + pegado/archivo JSON, validando exactamente 7 fichas únicas) y `AperturaLabView.jsx` (solo atril inferior del humano + botón de análisis comparativo).
- Conectar con `POST /api/bot-analisis/evaluar-apertura`, `POST /api/bot-analisis/consultar-camino` (MC/Gemini opcional bajo demanda) y `POST /api/bot-analisis/chat`.
- **Verificación:** `npm run lint` en `frontend/` + prueba funcional de carga visual/JSON y comparativa de apertura.

### Fase 5 — Modalidad 2: Análisis de Partidas (Control Manual, `Undo` e Importar/Exportar)
- Crear `ImportarPartidaModal.jsx` (carga/pegado JSON + selección de `starter` si es nueva + detección automática de posición avanzada) y `PartidaLabView.jsx` (fachada compatible con `Table.jsx` y `PlayerHand.jsx`, 4 manos siempre descubiertas, jugada manual en los 4 turnos, pases, detección de fin de mano/tranca, `Undo` multi-paso y exportación JSON en cualquier punto).
- Habilitar desde `ComparadorBotsModal.jsx` los botones **"Aplicar jugada Bot Clásico"** y **"Aplicar jugada Bot Avanzado"** además de la jugada libre en mesa.
- **Verificación:** `npm run lint` en `frontend/` + ciclo completo importar → analizar → jugar/aplicar/`Undo` → exportar avanzado → reimportar y validar estado idéntico.

### Fase 6 — Auditoría Final y No-Regresión
- Ejecutar `node --check` en todo `backend/bot-analisis/` y `backend/server.js`.
- Ejecutar suites `backend/test/bot_analisis.js`, `backend/test/bot_engine.js`, `backend/test/casos_remaining.js` y `npm run lint` en `frontend/`.
- Confirmar cero cambios en motores core (`game-engine`, `analysis-engine`, `knowledge-engine`, `statistics-engine`, `config/rule_*.json`), `backend/bot-engine/`, `backend/torneo/`, `backend/torneo-ia/`, `backend/network/*`, `Table.jsx` y `PlayerHand.jsx`.
