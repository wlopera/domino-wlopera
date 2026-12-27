# Respaldo de Análisis y Diseño Aprobado — Módulo de Bots Avanzados (`bot_avanzado_analisis.md`)

> **Estado:** Alcance y diseño arquitectónico aprobados (previo a escritura de código).  
> **Origen:** Consolidación del análisis sobre `plan/bots-avanzados.md`, `antigravity.md`, `archivos.md`, `AGENTS.md` y la revisión de `backend/config/rule_opening.json`.

---

## 1. Principios de Arquitectura y Líneas Rojas

1. **Motor 100% Nuevo y Aislado:** Todo el backend nuevo vive en `backend/bot-engine/` y el frontend en `frontend/src/context/BotsAvanzadosContext.jsx` + `frontend/src/components/botsAvanzados/`.
2. **Cero modificaciones a lo ya programado:**
   - Intactos los 4 motores core (`game-engine/`, `analysis-engine/`, `knowledge-engine/`, `statistics-engine/`) y `backend/config/rule_opening.json`.
   - Intactos **Modo Estudio**, **Red Local** y **Modo Torneo** (`sesionEstudio.js`, `salas.js`, `sesionJuego.js`, `backend/torneo/`).
   - `sesionBotsAvanzados.js` consume `game-engine` únicamente como librería de reglas legales (`isJugadaValida`, `listarJugadasValidas`, `tieneJugadasValidas`, `nextTurn`).
3. **4ta Tarjeta Independiente en `Inicio.jsx`:** Acceso protegido con la misma `CLAVE_MODO_BOTS` que Bots clásico y Torneo. La mesa reutiliza `Table.jsx`, `PlayerHand.jsx`, `ResponsiveStage.jsx`, `BarajandoOverlay.jsx` y `RoundResultsModal.jsx` mediante **patrón fachada** (sin acoplar `Table`/`PlayerHand` a contextos nuevos).
4. **Agnóstico y Listo para Torneo:** `BotDecisionService.getMove(snapshot, botId, perfil)` no depende de Express ni de Socket.IO, permitiendo enchufarlo en una fase futura dentro de `backend/torneo/` (`N1/N2` en `BOTS_HEADLESS` y `N3` en vivo).

---

## 2. Niveles de Bots y Configuración Híbrida

- **Configuración por defecto:** archivo `backend/bot-engine/config/bots_avanzados_config.json`.
- **Personalización previa a la partida:** modal `BotsAvanzadosConfigModal.jsx` precargado con los defaults para seleccionar individualmente el nivel (`N1 / N2 / N3`) de cada uno de los 3 bots (compañero + 2 rivales) antes de iniciar.

| Nivel | Motor Principal | Monte Carlo (Backend Node.js) | Gemini API | Fallback de Seguridad |
| :--- | :--- | :--- | :--- | :--- |
| **Nivel 1** | Doctrina de salida mejorada + Heurística rápida backend (`< 5 ms`) | No | No | N/A (determinista) |
| **Nivel 2** | Doctrina de salida (afinada con MC en casos abiertos) + Monte Carlo | Sí (`40` playouts/opción, timeout `800 ms`) | No | Si timeout/sin muestras → Nivel 1 |
| **Nivel 3** | Nivel 2 + Gemini selectivo | Sí (`80` playouts/opción, timeout `1000 ms`) | Sí, solo si empate `< 8%` + cupo mano (`≤ 4`) + API key (timeout `1.8 s`) | Si timeout/error/ilegal → MC #1 (o Nivel 1) |

---

## 3. Doctrina de Salida Mejorada (`reglasSalida.js`)

Basada en la doctrina competitiva del dominó venezolano (*El Tigre de Carayaca* / FVD) y en la auditoría de `rule_opening.json` (sin modificar el original), compartida por **Nivel 1, Nivel 2 y Nivel 3** para que ningún nivel realice salidas básicas o ilógicas:

| Orden | Situación (`board.length === 0`) | Regla de Salida | Diferencia entre Niveles |
| :---: | :--- | :--- | :--- |
| **0** | Ronda 1 (`requireDoubleSix === true`) | `[6\|6]` directo | Igual en N1, N2 y N3 (`0 ms`) |
| **1** | **Doble en pelo alto (`6-6`, `5-5`, `4-4`)** *(prioridad absoluta)* | Sale siempre por el doble en pelo más pesado (`6-6 > 5-5 > 4-4`) | Directo en N1, N2 y N3 |
| **2** | **Monopolio (7) o Súper Violín (6)** | 7 → doble · 6 con doble → única ficha ajena · 6 sin doble → mixta de la serie con apoyo | Directo en N1, N2 y N3 |
| **3** | **Violín (5) o Mayoría (4)** | 5 alta (`3..6`) con doble → doble · 5 baja (`0..2`) → esconde doble, mixta alta · 4 con doble → doble · 4 sin doble → mixta pesada ajena | **N1:** directo · **N2/N3:** directo *(MC solo si empatan mixtas candidatas)* |
| **4** | **Dobles protegidos (sin doble en pelo `4/5/6`)** | Doble protegido más alto (jugada franca) | **N1:** directo · **N2:** MC si compite con mayoría de 3 · **N3:** MC + Gemini si `< 8%` |
| **5** | **Solo dobles chicos en pelo (`3-3`, `2-2`, `1-1`, `0-0`)** | Rival `≥ 80` pts y mano pesada (`≥ 40` pts) con doble `≤ 2` → mixta defensiva; si no → evacúa doble en pelo más alto | **N1:** directo · **N2:** MC compara doble chico vs. mejor mixta · **N3:** MC + Gemini si `< 8%` |
| **6** | **Mano sin dobles y sin mayoría `≥ 4`** | Mixta que une las **2 pintas más frecuentes**; desempate por mayor suma de pips | **N1:** directo · **N2:** MC sobre Top 3 mixtas · **N3:** MC + Gemini si `< 8%` |

---

## 4. Cascada de Decisión desde la 2da Ficha (`board.length >= 1`)

```mermaid
flowchart TD
    A["Turno del Bot (board.length >= 1)"] --> B["Listar jugadas legales -> deduplicar extremos espejo -> vetar tranca si no es 100% ganadora"]
    B --> C{"¿Queda solo 1 opción?"}
    C -- "Sí" --> D["Jugar directo (0 ms · sin MC · sin Gemini)"]
    C -- "No (>= 2 opciones)" --> E{"Nivel del bot"}

    E -- "Nivel 1" --> F["Heurística rápida backend (< 5 ms) -> Jugar"]
    E -- "Nivel 2" --> G["Monte Carlo backend (40 playouts · 800 ms)"]
    G -- "Timeout / fallo" --> F
    G -- "OK" --> H["Jugar #1 de MC"]

    E -- "Nivel 3" --> I["Monte Carlo backend (80 playouts · 1000 ms)"]
    I -- "Timeout / fallo" --> F
    I --> J{"¿Empate (< 8%) + cupo Gemini + API key?"}
    J -- "No" --> K["Jugar #1 de MC (sin costo Gemini)"]
    J -- "Sí" --> L["Consultar Gemini (timeout 1.8 s)"]
    L -- "JSON válido y legal" --> M["Jugar elección de Gemini"]
    L -- "Timeout / error / ilegal" --> K
```

### Invariantes Algorítmicas Estrictas
- **Certeza 100% en fallas:** Solo se registran `fallasConfirmadas` (por pase oficial o agotamiento matemático `7/7`). No se asumen `pintasEvitadas` dudosas.
- **Tranca estricta:** Solo se permite cerrar la mesa si el cálculo de peor escenario con fichas ocultas garantiza **100% de certeza de ganar la tranca**; en caso contrario se veta la jugada (salvo que sea la única jugada legal).
- **Protección de bucles y Event Loop:** Determinizador con tope fijo de reintentos por muestra (ej. `50`), playouts con tope de turnos (`≤ 60`) guiados por heurística Nivel 1 (en lugar de azar puro) y cesión periódica con `setImmediate`.

---

## 5. Arquitectura de Datos (`MemoriaPublica` y `contextoDelBot`)

- **`MemoriaPublica` (autocontenida por sesión):**
  - Se actualiza ante `INICIO_DE_MANO`, `ALGUIEN_JUGO`, `ALGUIEN_PASO`.
  - Usa internamente formato nativo del repositorio: fichas `{ left, right }`, extremos `'left' | 'right'`, IDs reales y equipos `{0, 2}` vs `{1, 3}`.
  - Mantiene `inventarioPintas[0..6]` respetando **doble cuenta 1 sola vez** y `faltantes[p] = 7 - jugadas[p]`.
  - Conserva `historialCompleto[]` para auditoría y Resumen Post-Mano.
- **`contextoDelBot` (privado en backend):**
  - Cruza `memoriaPublica` + la mano privada del jugador/bot en turno.
  - Calcula `oxigenoOculto`, detecta pinches seguros contra `fallasConfirmadas` del rival siguiente y evalúa el filtro de tranca 100%.
- **Serialización compacta (`"6-4"`, `"J1".."J4"`):** ocurre **únicamente** en `geminiStrategist.js` al hablar con la API de Gemini.

---

## 6. Contratos de Gemini API (*Structured Outputs*)

### 6.1 Payload Ejecutivo de Entrada (~400–600 tokens)
```json
{
  "modo": "BOT_NIVEL_3",
  "meta": {
    "manoNumero": 3,
    "turno": 11,
    "marcador": { "nosotros": 42, "rivales": 65, "meta": 100 },
    "salidor": "J1"
  },
  "mesa": {
    "extremos": { "izq": 4, "der": 2 },
    "totalFichasEnMesa": 10,
    "oxigenoOculto": { "0": 4, "1": 3, "2": 3, "3": 2, "4": 1, "5": 4, "6": 2 },
    "pintasMuertas": [],
    "ultimasJugadas": [
      { "j": "J2", "accion": "JUGO", "ficha": "4-5", "lado": "izq" },
      { "j": "J3", "accion": "PASO", "extremos": [4, 2] }
    ]
  },
  "actores": {
    "yo": { "id": "J4", "mano": ["4-1", "2-5", "2-0", "6-3"] },
    "rivalSiguiente": { "id": "J1", "fichas": 4, "fallasConfirmadas": [5], "pintasAbiertas": [6, 4] },
    "companero": { "id": "J2", "fichas": 5, "fallasConfirmadas": [], "pintasAbiertas": [4, 2] },
    "rivalAnterior": { "id": "J3", "fichas": 4, "fallasConfirmadas": [4, 2], "pintasAbiertas": [3] }
  },
  "evaluacionMonteCarlo": {
    "playoutsPorOpcion": 80,
    "opciones": [
      {
        "id": "OP_1",
        "ficha": "4-1",
        "lado": "izq",
        "nuevaPunta": 1,
        "winRatePct": 54.5,
        "difPuntosProm": 6.2,
        "pinchaRivalSiguiente": false,
        "cierraMesa": false,
        "tranca100Segura": false
      }
    ]
  }
}
```
*(En modo `COACH_HUMANO` se añade opcionalmente `"miIdea": { "ficha": "...", "lado": "..." }`.)*

### 6.2 Respuesta Esperada (JSON estricto validado en backend)
- **Bot Nivel 3 (`~250` tokens):** `{ opcionElegidaId, ficha, lado, confianza, motivoPrincipal, descarteAlternativa }`. El backend exige que `opcionElegidaId`, `ficha` y `lado` existan en `evaluacionMonteCarlo.opciones`; ante error o timeout (`1.8 s`) ejecuta `OP_1` (`origen: "fallback_mc"`).
- **Coach Humano (`~450` tokens):** mismos campos + `evaluacionMiIdea` y `comparativaOpciones[]`.
- **Resumen Post-Mano:** 1 sola llamada al finalizar la ronda con `historialCompleto` + decisiones clave → `{ resumenRonda, jugadasClave[], oportunidadesMejora[] }`.

---

## 7. Modal Analizador IA con Pausa Automática (`AnalizadorIAModal.jsx`)

Al abrir el modal, el frontend emite `bots_ia_pausar(true)` deteniendo los temporizadores de bots; al cerrar emite `bots_ia_pausar(false)` para reanudar exactamente donde quedó.

1. **Pestaña 1 — Mi Turno (Coach Humano):**
   - Muestra jugadas legales del humano y permite marcar opcionalmente una jugada tentativa (`miIdea`).
   - **Botón "Consultar Monte Carlo" (`POST /api/bots-ia/coach-mc`):** backend puro, gratuito y rápido; devuelve tabla rankeada (`% victoria`, `dif. puntos`, `pinche`, `tranca`).
   - **Botón "Consultar Gemini" (`POST /api/bots-ia/coach-gemini`):** bajo demanda sobre el resultado de MC; devuelve explicación táctica y contraste contra `miIdea`.
   - Usa estrictamente `memoriaPublica` + mano del humano (nunca lee manos ocultas de bots).
2. **Pestaña 2 — Historial de Decisiones (Auditoría jugada a jugada):**
   - Guarda telemetría de cada turno (`turno`, `jugador`, `nivel`, `origen`, `tiempoMs`, `rankingMC`, `respuestaGemini`).
   - **Anti-spoiler por defecto:** mientras la mano está activa y `modoEntrenamiento === false`, de los bots solo se muestran motor usado, tiempo y motivo sobre la ficha ya jugada (sin revelar alternativas que aún tiene en mano).
   - **Switch "Modo Entrenamiento" / Fin de ronda:** habilita la vista completa del ranking MC y respuesta Gemini de cada jugada.
3. **Pestaña 3 — Resumen Post-Mano:**
   - Habilitada al cerrar la ronda (`gameOver === true`); botón para invocar `POST /api/bots-ia/resumen-mano`.

---

## 8. Contratos de Red y Archivos Planificados

- **REST (`/api/bots-ia/*`, protegidos con `CLAVE_MODO_BOTS`):**
  - `GET /api/bots-ia/config`
  - `POST /api/bots-ia/coach-mc`
  - `POST /api/bots-ia/coach-gemini`
  - `POST /api/bots-ia/resumen-mano`
- **Socket.IO (`bots_ia_*`):**
  - Cliente → Servidor: `bots_ia_iniciar`, `bots_ia_configurar`, `bots_ia_jugar`, `bots_ia_pasar`, `bots_ia_nueva_ronda`, `bots_ia_pausar`, `bots_ia_set_entrenamiento`, `bots_ia_salir`.
  - Servidor → Cliente: `bots_ia_gameState`, `bots_ia_gameOver`, `bots_ia_historial`, `bots_ia_error`.
- **Backend nuevo (`backend/bot-engine/`):** `config/bots_avanzados_config.json`, `memoriaPublica.js`, `contextoBot.js`, `reglasSalida.js`, `heuristicaNivel1.js`, `determinizador.js`, `monteCarlo.js`, `geminiStrategist.js`, `botDecisionService.js`, `sesionBotsAvanzados.js`, `rutasBotsAvanzados.js`, más `backend/test/bot_engine.js`.
- **Frontend nuevo:** `frontend/src/context/BotsAvanzadosContext.jsx`, `frontend/src/components/botsAvanzados/{BotsAvanzadosConfigModal.jsx, BotsAvanzadosGame.jsx, AnalizadorIAModal.jsx, botsAvanzados.css}` y enlace mínimo en `Inicio.jsx` + `App.jsx`.

---

## 9. Hoja de Ruta por Fases Pequeñas

1. **Fase 1 — Núcleo de Datos, Salida y Nivel 1 (`backend/bot-engine/`):** `bots_avanzados_config.json`, `memoriaPublica.js`, `contextoBot.js` (oxígeno oculto, espejo, tranca 100%), `reglasSalida.js` (prioridad dobles en pelo `4/5/6`), `heuristicaNivel1.js` + pruebas CLI (`node --check` y `node backend/test/bot_engine.js`).
2. **Fase 2 — Monte Carlo Acotado y `BotDecisionService`:** `determinizador.js`, `monteCarlo.js`, `botDecisionService.js` (N1/N2 completos + contrato agnóstico para Torneo) + benchmark CLI de tiempos y winrate.
3. **Fase 3 — Estratega Gemini Híbrido:** `geminiStrategist.js` (N3 desempate con validación estricta + timeout `1.8 s` + fallback MC #1, Coach Humano y Resumen Post-Mano) + pruebas con mocks y degradación sin API key.
4. **Fase 4 — Sesión Aislada y Rutas (`sesionBotsAvanzados.js`, `rutasBotsAvanzados.js`, montaje mínimo en `server.js`):** Ciclo de partida completo, pausa/reanudación, anti-spoiler de historial y endpoints `/api/bots-ia/*`.
5. **Fase 5 — 4ta Tarjeta y Vistas React:** `BotsAvanzadosContext.jsx`, `BotsAvanzadosConfigModal.jsx`, `BotsAvanzadosGame.jsx` (fachada sobre `Table`/`PlayerHand`), `AnalizadorIAModal.jsx`, `botsAvanzados.css`, conexión en `Inicio.jsx`/`App.jsx` + `npm run lint`.
