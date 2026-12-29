# Especificación de Lógica de Apertura Dinámica para Dominó (`plan/bots-avanzado.apertura.md`)

> **Estado:** Alcance aprobado (evaluación experimental en **Análisis de Bots → Aperturas** antes de decidir su adopción en Bots Avanzados).

## 1. Objetivo y Alcance
Desarrollar una función pura de evaluación dinámica por puntaje (`backend/bot-engine/aperturaDinamica.js`) para determinar la ficha óptima de salida (`board.length === 0`, mano de 7 fichas), **sin conectarla todavía** a los bots en partida (`botDecisionService.js`, `reglasSalida.js`, Bots Avanzados ni Torneo Bots IA), e integrarla como bloque comparativo experimental dentro de **Análisis de Bots (Modalidad Aperturas)** para contrastar sus respuestas frente a **Bot Clásico** (`rule_opening.json`) y **Bot Avanzado actual** (`reglasSalida.js`).

### Líneas Rojas Preservadas
- **Motores core (Caja Negra):** cero cambios en `game-engine/`, `analysis-engine/`, `knowledge-engine/`, `statistics-engine/` ni `backend/config/rule_*.json`.
- **Bots activos en producción:** cero cambios en `botDecisionService.js`, `reglasSalida.js`, `sesionBotsAvanzados.js`, `backend/torneo/`, `backend/torneo-ia/` ni `backend/network/*`.
- **UI compartida:** cero cambios en `Table.jsx` y `PlayerHand.jsx`.
- **Invariante matemática:** los dobles cuentan **1 sola vez** en el conteo de pintas (`0..6`).

---

## 2. Reglas Cerradas y Tabla de Puntajes

### 2.1 Entrada y Pre-condiciones
- **Mano:** 7 fichas en formato nativo `{ left, right }`.
- **Opciones:** `{ requireDoubleSix?: boolean }`.
  - Si `requireDoubleSix === true` (primera jugada obligada del partido): retorna `[6|6]` inmediatamente con `extreme: 'CENTER'`, `reglaId: 'APERTURA_DINAMICA_OBLIGADA_6_6'`, `esAbierta: false`.
  - En **Análisis de Bots → Aperturas**, la salida es siempre libre (`requireDoubleSix: false`).

### 2.2 Métricas Calculadas sobre la Mano
- `conteoPintas[0..6]`: cantidad de fichas que contienen cada pinta (cada doble suma **1 sola vez**).
- `maxConteo`: mayor valor de `conteoPintas[0..6]`.
- `fallas`: cantidad de pintas (`0..6`) con `conteoPintas[p] === 0`.
- `totalPips`: suma de `left + right` de las 7 fichas.
- `pipsRestantes(ficha)`: `totalPips - (ficha.left + ficha.right)`.
- Un doble está **en pelo** si `conteoPintas[d.left] === 1`; está **acompañado** si `conteoPintas[d.left] >= 2`.
- **Modo defensivo activo (`modoDefensivo`):** `maxConteo <= 3` y (`fallas >= 3` o (`fallas >= 2` y `totalPips >= 38`)).

### 2.3 Jerarquía de Puntuación por Ficha
0. **Reglas de Súper Violines (6 fichas) y Combinación de Dobles:**
   - **Violín de 6 fichas CON el doble (`conteo === 6` y tiene `[V|V]`):** salida por la única ficha ajena al violín **sin excepciones** (`1300 + pips`, `esAbierta: false`).
   - **Violín de 6 fichas SIN el doble (`conteo === 6` sin `[V|V]`):** salida por la mixta más alta del violín con apoyo en la otra pinta (`conteo[otraPinta] >= 2`, puntaje `1150 + otraPinta * 20`).
   - **Múltiples dobles (en pelo + acompañado):** sale por el doble acompañado mayor (`1000 + valor`, `esAbierta: false`) y retiene los dobles en pelo (`200 + valor`).
1. **Prioridad absoluta — Doble alto en pelo (`6-6`, `5-5`, `4-4`) sin dobles acompañados:**
   - Puntaje: `1000 + valor` (`esAbierta: false`).
2. **Doctrina de Violines de 5 fichas y Dominio de Juego (vence a cualquier doble bajo en pelo):**
   - **Violín de 5 SIN el doble + doble ajeno (`[D|D]`):** salida por el doble ajeno (`970 + valor`, o `1000 + valor` si es alto en pelo / acompañado mixto).
   - **Violín de 5 CON el doble + otro doble ajeno acompañado mayor (`D > V`):** salida por el doble ajeno mayor (`965 + valor`).
   - **Violín de 5 en pinta baja (`0, 1, 2`), con o sin doble (sin otro doble ajeno) + ficha grande ajena (`pips >= 8`) con apoyo por ambas puntas en fichas del violín:** salida por la ficha grande ajena (`940 + pips * 2`).
   - **Violín de 5 en pinta baja (`0, 1, 2`) CON el doble y sin otro doble ajeno (sin ficha grande con doble apoyo):** se reserva el doble bajo (`760 + valor`) y se sale por la ficha más alta del violín con apoyo en la otra pinta (`840 + otraPinta * 16`).
   - **Violín de 5 en pinta alta (`3, 4, 5, 6`) CON el doble (sin otro doble) / Doble en mayoría (`>= 4` fichas):** `800 + (conteo * 20) + valor`.
   - **Ficha de mayoría (`>= 4` fichas) sin tener su doble (o mixta de la mayoría):** `700 + (conteo * 20) + pips` → entre fichas de la mayoría gana siempre la **más pesada**.
   - **Doble alto acompañado (`6-6`, `5-5`, `4-4` con `conteo` 2–3):** `600 + (conteo * 20) + valor`.
3. **Doble bajo en pelo (`3-3`, `2-2`, `1-1`, `0-0`):**
   - Si los puntos restantes en mano **no son altos** (`pipsRestantes <= 32`): `500 + valor` (se juega salvo que exista un dominio de juego superior de categoría 2).
   - Si los puntos restantes **son altos** (`pipsRestantes > 32`): penalizado a `200 + valor` (se retiene para no quedar expuesto).
4. **Doble bajo acompañado (`3-3`, `2-2`, `1-1`, `0-0` con `conteo` 2–3):**
   - Puntaje: `420 + (conteo * 15) + valor`.
5. **Modo defensivo ante múltiples fallas (cuando `modoDefensivo === true` y no hay doble en pelo alto ni dominio superior):**
   - Prioriza el descarte de fichas con mayor valor numérico individual: `350 + (pips * 10) + maxPinta`.
6. **Mano balanceada sin dobles ni mayoría `>= 4` (sin modo defensivo):**
   - Mixta evaluada por frecuencia combinada y peso: `250 + (conteo[left] + conteo[right]) * 15 + (pips * 5) + maxPinta`.

### 2.4 Criterio de Desempate Determinista (orden estricto)
1. Mayor puntaje total.
2. Si empatan opciones con dobles: **doble de mayor valor numérico** (doble vence a mixta en empate exacto).
3. Si empatan fichas mixtas: **pinta mayor** (`Math.max(left, right)`).
4. Si persiste empate exacto: **otra pinta** (`Math.min(left, right)`).

### 2.5 Contrato de Retorno (compatible con `reglasSalida.js` y futura integración `N2`/`N3`/`N4`)
```js
{
  jugadaRecomendada: { tile: { left, right }, extreme: 'CENTER', conectaPinta: null, nuevaPunta, extremosResultantes },
  candidatasTop: [ /* Top 2–3 jugadas con la misma forma */ ],
  esAbierta: boolean, // false si obligada o prioridad absoluta; true si candidatasTop.length >= 2 y (puntaje#1 - puntaje#2) <= 15
  reglaId: string,
  descripcion: string,
  modoDefensivo: boolean,
  fallas: number,
  totalPips: number,
  conteoPintas: { 0..6 },
  puntajes: [
    { tile: { left, right }, puntaje, categoria, motivo, pips, pipsRestantes }
  ]
}
```

---

## 3. Fases de Implementación

### Fase 1 — Motor Puro Aislado + Suite de Pruebas
- **Archivos a crear:**
  - `backend/bot-engine/aperturaDinamica.js` (exporta `analizarManoAperturaDinamica`, `evaluarAperturaDinamica`).
  - `backend/test/apertura_dinamica.js` (aserciones sobre `[6|6]` obligado, dobles altos en pelo, dominio de juego con doble `4/5/6` venciendo a doble bajo en pelo, doble bajo en pelo con `pipsRestantes <= 32` vs `> 32`, mayoría `>= 4` con y sin doble, desempate por doble mayor y pinta mayor, modo defensivo y medición empírica de tasa de activación del modo defensivo sobre manos aleatorias).
- **Validación:** `node --check backend/bot-engine/aperturaDinamica.js` y `node backend/test/apertura_dinamica.js`.

### Fase 2 — Integración Experimental en Análisis de Bots (Modalidad Aperturas)
- **Backend (`backend/bot-analisis/`):**
  - `comparadorService.js`: consumir `evaluarAperturaDinamica` en modo solo lectura dentro de `evaluarAperturaComparativa` y retornar el bloque `aperturaDinamica` junto a `clasico` y `avanzado` (sin modificar el veredicto de ninguno de los dos).
  - `chatAnalisisService.js`: incluir `aperturaDinamica` en el resumen/contexto del chat de aperturas (Backend determinista y Gemini) para poder consultar coincidencias y diferencias.
  - `backend/test/bot_analisis.js`: agregar verificación de presencia y contrato de `aperturaDinamica` en `evaluarAperturaComparativa`.
- **Frontend (`frontend/src/components/botAnalisis/`):**
  - `ComparadorBotsModal.jsx` y `botAnalisis.css`: renderizar en aperturas la tarjeta **"Apertura Dinámica (Prueba)"** junto a **Bot Clásico** y **Bot Avanzado actual**, mostrando ficha sugerida, regla, estado defensivo/fallas, `esAbierta` + Top candidatas y tabla colapsable con el desglose de puntajes de las 7 fichas.
- **Validación:** `node --check` en backend modificado, `node backend/test/bot_analisis.js` y `npm --prefix frontend run lint`.

### Fase 3 *(Condicional — Posterior a Evaluación del Usuario)* — Decisión sobre Bots Avanzados
- Tras comparar resultados reales en **Análisis de Bots → Aperturas**:
  - **Opción A (Adoptar):** conectar `aperturaDinamica.js` en `backend/bot-engine/botDecisionService.js` (reemplazando o como modo configurable frente a `reglasSalida.js`) y ejecutar regresión completa (`bot_engine.js`, `torneo_ia_engine.js`, `bot_analisis.js`).
  - **Opción B (Mantener actual):** conservar `reglasSalida.js` intacto en Bots Avanzados y decidir si se mantiene o retira el bloque experimental en Análisis de Bots.
