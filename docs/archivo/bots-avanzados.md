# Arquitectura del Nuevo Módulo de Inteligencia Artificial para Bots de Dominó (Node.js + React + Gemini API)

## 1. Objetivo y Visión de Desacoplamiento
Este documento resume la arquitectura propuesta para crear un **nuevo módulo desacoplado de toma de decisiones** para los bots de dominó, reemplazando el motor rígido actual basado únicamente en reglas tradicionales (*El Tigre de Carayaca*) por un sistema híbrido de **Análisis Probabilístico, Simulación Monte Carlo y Razonamiento Táctico con Gemini API**.

### Principio de Diseño (Desacoplamiento)
* **Motor de Juego Actual (Core):** Mantiene el control de las reglas legales, validación de movimientos, turnos, repartición física y emisión de eventos. No debe saber *cómo* piensa un bot; solo le solicita una jugada válida y recibe la acción elegida.
* **Nuevo Módulo de IA (`BotEngine`):** Funciona como un servicio independiente que escucha los eventos públicos de la mesa, mantiene su propia memoria analítica, evalúa escenarios según el nivel del bot y devuelve la jugada óptima (además de métricas para React o análisis con Gemini).

---

## 2. Los Tres Pilares de la Nueva Estrategia

### A. Control de Oxígeno (Inventario de Pintas)
* El dominó doble 6 consta de 7 fichas por cada número (`0` al `6`).
* El sistema lleva un conteo vivo de cuántas fichas quedan disponibles por cada número.
* **Estrategia:** Evacuar rápidamente fichas cuyos números estén en "peligro de extinción" (pocas unidades restantes) para evitar quedar encerrado, o monopolizar las últimas fichas de un número para usarlas como "llaves" de control.

### B. Inferencia Probabilística (Lectura de Mesa)
Más allá de registrar los pases oficiales, el módulo deduce el estado de los rivales y del compañero a partir de su comportamiento:
* **Fallas Confirmadas (0% de probabilidad):** Si un jugador pasa cuando en los extremos hay `5` y `3`, se registra con certeza absoluta que no posee ninguno de esos dos números.
* **Pintas Abiertas:** Números que un jugador coloca voluntariamente en la mesa (indican comodidad o mayoría).
* **Pintas Evitadas:** Números que han estado abiertos en varios turnos de un jugador y que este decide no tocar repetidamente (filtrando jugadas forzadas o salida de dobles para evitar falsos positivos).
* *Nota sobre tiempos de decisión:* Se almacenan en milisegundos como dato estadístico pasivo, sin usarlos como detonante de reglas rígidas debido a la variabilidad de experiencia de los jugadores humanos.

### C. Simulación Monte Carlo (Determinización)
En lugar de depender de reglas fijas que chocan entre sí, los bots intermedios y avanzados simulan futuros posibles antes de mover:
1. **Filtrado:** Se toman las 28 fichas y se restan las que ya están en mesa y las que posee el bot en su mano, obteniendo la bolsa exacta de **fichas desconocidas**.
2. **Reparto con Restricciones:** Se reparten esas fichas ocultas aleatoriamente entre los otros 3 jugadores **respetando estrictamente sus `fallasConfirmadas`** y la cantidad exacta de fichas que le quedan a cada uno.
3. **Playouts (Viajes en el tiempo):** Para cada jugada legal del bot, se simulan entre `20` y `150` finales de partida rápidos (según el nivel) y se calcula la tasa de victoria y diferencia de puntos promedio.

---

## 3. Arquitectura de Datos: Memoria Pública vs. Paquete Privado

Para evitar trampas (*anti-cheat* natural hacia React) y mantener el código limpio, la información se divide en dos capas:

### Capa 1: `memoriaPublica` (El Notario de la Mesa)
Se actualiza en tiempo real ante tres eventos del core: `INICIO_DE_MANO`, `ALGUIEN_JUGO` y `ALGUIEN_PASO`. Contiene el historial completo (aprox. 30-35 eventos por mano, ~3-4 KB) para trazabilidad total, auditoría y análisis post-partida.

```json
{
  "meta": {
    "partidaId": "domino_2v2_089",
    "manoNumero": 1,
    "turnoActual": 13,
    "fase": "DESARROLLO",
    "salidorId": "jugador_1",
    "pasesConsecutivos": 0,
    "turnoDe": "jugador_3"
  },
  "tablero": {
    "extremos": {
      "izquierda": 4,
      "derecha": 2
    },
    "totalFichasEnMesa": 11,
    "fichasJugadas": [
      "6-6", "6-4", "6-1", "4-4", "1-3", "4-5",
      "3-3", "5-0", "3-2", "0-4", "2-2"
    ],
    "historialCompleto": [
      { "turno": 1, "jugadorId": "jugador_1", "accion": "SALIO", "ficha": "6-6", "dejoPinta": 6, "extremosResultantes": { "izq": 6, "der": 6 }, "tiempoMs": 1800 },
      { "turno": 8, "jugadorId": "jugador_4", "accion": "PASO", "extremosEnMesa": { "izq": 5, "der": 3 }, "tiempoMs": 900 }
    ]
  },
  "inventarioPintas": {
    "0": 5,
    "1": 5,
    "2": 5,
    "3": 4,
    "4": 3,
    "5": 5,
    "6": 4
  },
  "jugadores": {
    "jugador_1": {
      "nombre": "Carlos (Humano)",
      "equipo": "A",
      "fichasEnMano": 4,
      "fallasConfirmadas": [],
      "pintasAbiertas": ["6", "3", "0"],
      "pintasEvitadas": ["4"]
    },
    "jugador_2": {
      "nombre": "Bot_Tactico",
      "equipo": "B",
      "fichasEnMano": 5,
      "fallasConfirmadas": [],
      "pintasAbiertas": ["4", "5", "2"],
      "pintasEvitadas": ["6"]
    },
    "jugador_3": {
      "nombre": "Bot_GranMaestro",
      "equipo": "A",
      "fichasEnMano": 4,
      "fallasConfirmadas": [],
      "pintasAbiertas": ["1", "3", "4"],
      "pintasEvitadas": []
    },
    "jugador_4": {
      "nombre": "Bot_Agresivo",
      "equipo": "B",
      "fichasEnMano": 4,
      "fallasConfirmadas": ["5", "3"],
      "pintasAbiertas": ["4", "2"],
      "pintasEvitadas": []
    }
  }
}
```

### Capa 2: El Cruce Privado (`contextoDelBot`)
Cuando le toca jugar a un bot, Node.js cruza la `memoriaPublica` con su mano privada:
1. **Oxígeno Oculto:** Resta las pintas que tiene el bot en su mano al `inventarioPintas` público para saber exactamente cuántas fichas de cada número están en manos de los otros jugadores.
2. **Detección de "Pinches":** Cruza las jugadas legales del bot con `fallasConfirmadas` del siguiente jugador en turno (rival derecho) para detectar si un cuadre o cambio de extremo provocará un pase seguro (100% certeza).

---

## 4. Niveles de Dificultad y Perfiles de Bots

Un mismo motor alimenta todos los niveles, filtrando la cantidad de información, simulaciones y uso de Gemini según el perfil configurado en la sala:

| Nivel | Perfil / Estilo | Fuentes de Información | Simulaciones Monte Carlo | Uso de Gemini API |
| :--- | :--- | :--- | :--- | :--- |
| **Nivel 1: Novato** | *El Impulsivo* | Solo su mano y extremos actuales. Ignora fallas e inventario. | `0` (Heurística simple: descarga puntos altos y dobles rápido). | **No** (Respuesta local inmediata). |
| **Nivel 2: Intermedio** | *El Defensivo* | Mano + `inventarioPintas` (Oxígeno) + `fallasConfirmadas`. | `20` simulaciones rápidas para evitar quedar encerrado. | **No** (Respuesta local rápida). |
| **Nivel 3: Avanzado** | *El Estratega* | Memoria completa + Inferencia de `pintasEvitadas` + Detección de Pinches. | `60` simulaciones buscando maximizar ventaja de equipo. | **Sí (Opcional / Turnos clave)** para criterio táctico y personalidad. |
| **Nivel 4: Experto** | *Gran Maestro* | Análisis total + Simulación profunda + Control de tranca por puntos. | `150` simulaciones por jugada legal. | **Sí** como Director Técnico final. |

*(Variantes de temperamento aplicables dentro de un nivel: **Agresivo/Cazador**, **Conservador/Arquitecto** y **Disruptor**).*

---

## 5. Integración con Gemini API (Arquitectura Híbrida)

Para evitar latencia innecesaria y costos excesivos, **Node.js realiza todo el cálculo matemático y filtra las jugadas legales**, mientras que **Gemini actúa como estratega de alto nivel**.

### Reglas de Optimización
1. **Bypass en jugadas forzadas:** Si el bot solo tiene 1 jugada legal o es la salida obligada, Node.js ejecuta directo sin llamar a Gemini.
2. **Payload Ejecutivo (JSON):** No se envía texto narrativo largo; se envía un resumen estructurado con las deducciones ya masticadas (`pintasEnExtincion`, `rivalSiguiente`, `companero` y `opcionesEvaluadasPorMonteCarlo`).
3. **Structured Outputs (JSON Schema):** Se exige que Gemini responda estrictamente en formato JSON con `jugadaElegida` (validada contra `jugadasLegales`), `confianza`, `motivoPrincipal` y `comentarioMesa` (opcional para el chat de React).
4. **Fallback de Seguridad:** Si la API excede el timeout establecido (ej. `1.5s`), el módulo ejecuta automáticamente la jugada #1 rankeada por Monte Carlo sin detener el flujo de la partida.

### Valor Agregado para el Jugador Humano (React)
* **Copiloto / Coach en Tiempo Real:** El humano puede pedir consejo en su turno; el sistema arma su `contextoPrivado` y Gemini explica tácticamente qué ficha conviene jugar y por qué.
* **Análisis Post-Partida:** Al finalizar la mano (`estadoMano: "FINALIZADA"`), el `historialCompleto` se envía a Gemini para generar un resumen breve de las jugadas clave y errores críticos de la ronda.

---

## 6. Hoja de Ruta Sugerida para Implementación (Con AntiGravity / IDE)

1. **Fase 1 — Desacoplamiento de Interfaz:** Crear el adaptador `BotDecisionService.getMove(gameState, botId)` para separar la ejecución del movimiento (motor actual) de la lógica de decisión.
2. **Fase 2 — Implementación del Notario (`MemoriaPublica`):** Conectar los listeners a los eventos de jugada, pase e inicio de mano para mantener actualizado el JSON público.
3. **Fase 3 — Motor Analítico y Monte Carlo:** Implementar el generador de `contextoDelBot` (cruce privado), el repartidor con restricciones de fallas y las simulaciones por nivel (Niveles 1 y 2 operativos 100% en Node.js).
4. **Fase 4 — Conector Gemini API y Funciones React:** Integrar la llamada con *Structured Outputs* y *fallback* para Niveles 3 y 4, más los endpoints de *Coach* y *Resumen Post-Partida*.
