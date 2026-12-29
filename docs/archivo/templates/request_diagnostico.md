# PLANTILLA 01: DIAGNÓSTICO DE RUTA (JUGADA EXTRAÑA)
<!-- Copia desde aquí abajo para el chat con Antigravity -->

@agente.md @docs/MAPA.md 

PROBLEMA EN PARTIDA EN CURSO:
Un bot acaba de hacer una jugada que considero incorrecta o extraña. El estado actual está congelado en `backend/repartos/reparto_actual.json`.

SÍNTOMAS:
- Jugador: [Pon aquí el nombre, ej: Tigre]
- Ficha que jugó: [Pon la ficha, ej: el 5-4]
- Qué punta tocó: [Ej: La punta del 5]
- Lo que yo esperaba que hiciera: [Ej: Que jugara el doble 5 por la otra punta]

TAREA DE RUTA (NO soluciones aún):
Lee únicamente el archivo `backend/repartos/reparto_actual.json`. Dime en cuál de los motores del backend (`analysis-engine`, `game-engine` o `knowledge-engine/morf.js`) se tomó la decisión algorítmica de priorizar esa jugada. 

RESPONDE ÚNICAMENTE:
- Archivo responsable detectado: <ruta del archivo>
- Línea o función aproximada que define esta regla: <función>
- Razón breve: <1 oración>
