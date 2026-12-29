# Guía Operativa para Nuevos Módulos (`plan/guia.md`) — Dominó WLOPERA

> **Propósito:** Procedimiento estándar y prompts listos para copiar y pegar al iniciar el análisis, diseño y desarrollo de un módulo nuevo en una **sesión aparte**, consumiendo la menor cantidad posible de tokens desde el primer mensaje.

El repositorio ya cuenta con [AGENTS.md](../AGENTS.md) (carga automática ligera), [antigravity.md](../antigravity.md) (plano maestro) y [archivos.md](../archivos.md) (especificación módulo por módulo), de modo que el agente **no necesita explorar carpetas ni leer decenas de archivos `.js`/`.jsx`** para analizar una propuesta.

---

## Flujo Recomendado en 4 Pasos

### Paso 1 — Análisis Inicial del `.md` (Cero Exploración de Código)

Abre una sesión nueva y pega el siguiente prompt reemplazando `plan/VUELO DE FICHA EN MESA.md` por la especificación del módulo:

```text
Sigue AGENTS.md. Modo SOLO ANÁLISIS (no escribas código ni explores carpetas).
Lee únicamente `plan/VUELO DE FICHA EN MESA.md` y, si necesitas validar encaje o contratos, consulta solo `antigravity.md` y `archivos.md` (no abras archivos .js/.jsx todavía).

Entrégame en formato conciso:
1. Resumen del alcance que entendiste.
2.- Aportar opciones o mejoras basados en internet o experiencias de la IA con juegos de domino.
3. Impacto en las líneas rojas (aislamiento de modos, motores caja negra, contratos).
4. Vacíos, ambigüedades o riesgos técnicos que debamos decidir antes de programar.
5. Propuesta de fases pequeñas de implementación.
```

**Por qué ahorra tokens:** evita listados de disco y lecturas prematuras de `server.js`, `salas.js` o `App.jsx` antes de cerrar el diseño.

---

### Paso 2 — Revisión y Cierre de Decisiones

- Responde únicamente a las dudas, riesgos o recortes del punto 3 hasta congelar qué entra en el alcance actual (MVP) y qué queda fuera.
- **Comandos útiles en esta fase:**
  - `/grill-me` — Si el módulo tiene varias decisiones abiertas y quieres que el agente te entreviste punto por punto antes de cerrar el diseño.
  - `/plan` — Si deseas generar un plan formal paso a paso antes de editar cualquier archivo.

---

### Paso 3 — Ajustar los `.md` Mínimos Antes de Programar

Una vez aprobado el alcance, ejecuta una actualización documental quirúrgica:

```text
Alcance aprobado. Antes de escribir código:
- Actualiza lo revisado y las fases a desarrollar en `plan/VUELO DE FICHA EN MESA.md`
1. Actualiza únicamente las secciones afectadas de `antigravity.md` y `archivos.md` con los nuevos módulos, eventos y contratos.
2. Solo si hay invariantes o procedimientos repetibles nuevos, crea una skill en `.agents/skills/<nombre>/SKILL.md`.
3. No modifiques `rules.md`, `AGENTS.md` ni `agente.md` salvo que haya una regla nueva estrictamente necesaria.
```

---

### Paso 4 — Desarrollo por Fases Cortas (Sin Arrastrar el Debate)

1. Antes de empezar a programar, ejecuta `/compact` (o abre una sesión limpia apuntando a `plan/VUELO DE FICHA EN MESA.md` ya cerrado) para no re-enviar en cada turno todo el historial de discusión.
2. Solicita **una sola fase a la vez**, indicando que solo abra los archivos estrictamente necesarios:

```text
Implementa solo la Fase 1 definida en `plan/VUELO DE FICHA EN MESA.md`.
Lee únicamente los archivos estrictamente necesarios listados en `archivos.md`.
Valida con `node --check` / `npm run lint` y responde con el formato corto de `rules.md`.
luego actualiza la fase como completada en el .md
```

3. Repite el mismo patrón para Fase 2, Fase 3, etc., validando al final de cada bloque.

---

## Ajustes Puntuales sobre Módulos Existentes (Optimizando Tokens)

Cuando ya tienes un módulo funcionando (Estudio, Red Local o Torneo) y solo quieres pedir un ajuste o corrección sin gastar tokens en exploración, copia y pega esta plantilla:

```text
Sigue AGENTS.md y la skill `<bots-avanzados-engine>`.
Consulta `archivos.md` solo si necesitas ubicar una ruta; lee únicamente `<archivo(s)>` (no explores otras carpetas).

Ajuste requerido:
- Actual: <qué pasa hoy>
- Deseado: <qué quieres cambiar>
- Restricción: mantén intacto el resto y los estilos/colores actuales.

Valida con `node --check` / `npm run lint` y responde en el formato corto de `rules.md`.
```

### Ejemplo práctico (ajuste en Torneo)

```text
Sigue AGENTS.md y la skill `torneo-orchestrator`.
Lee únicamente `frontend/src/components/torneo/TorneoDashboard.jsx`.

Ajuste requerido:
- Actual: el botón "Simular Ronda Completa" simula también el partido de Venezuela.
- Deseado: que solo simule los partidos de bots y deje pendiente el de Venezuela si no se ha jugado.

Valida con `npm run lint` y responde en el formato corto de `rules.md`.
```

### Qué `.md` o skill nombrar según el tipo de ajuste

| Si el ajuste es de… | Nombra solo esto |
| :--- | :--- |
| **Torneo (backend o UI)** | `torneo-orchestrator` + archivo exacto de `archivos.md` (sección `2.6` o `3.6`) |
| **Pantalla, modal o geometría** | `frontend-ui-geometry` + componente exacto |
| **Endpoint, socket o `server.js`** | `mode-isolation-audit` + `backend-surgical-change` |
| **Reglas/IA/MORF (motores core)** | `engine-mathematics` o `morf-cognitive` (autorizando tocar caja negra) |
| **Cambio de flujo o contrato** | `antigravity.md` (solo sección afectada) + **Modo SOLO ANÁLISIS** primero |

**Consejos rápidos para ajustes:**
- No pidas leer `AGENTS.md` ni `rules.md` completos: `AGENTS.md` ya se carga automáticamente.
- Pide **un ajuste por turno** e indica la ruta exacta del archivo si la conoces.
- Si el chat ya acumuló muchos turnos previos, ejecuta `/compact` o abre una sesión limpia antes de pedir el ajuste.

---

## 3 Claves para Minimizar Tokens en Toda la Sesión

1. **Prohíbe abrir `.js`/`.jsx` durante el análisis:** mientras diseñas, `antigravity.md` y `archivos.md` bastan; el código fuente solo se abre en el archivo puntual que se va a editar.
2. **Pide respuestas estructuradas y breves:** exigir listas numeradas y prohibir reescribir documentos completos evita desperdiciar tokens de salida.
3. **Un objetivo por turno:** `Analizar` → `Decidir` → `Ajustar .md` → `Fase 1` → `Fase 2`. Mezclar análisis, documentación y código en un solo prompt dispara lecturas innecesarias y retrabajo.

---

## Checklist Rápido Antes de Cerrar Cada Fase

- [ ] No se mezcló lógica, eventos ni estado entre **Modo Estudio** (`OBSERVADOR`), **Red Local** (`HUMANO` + JWT) y **Modo Torneo** (`auth.modo === 'TORNEO'`).
- [ ] No se tocaron los motores core (*Caja Negra*) salvo autorización explícita.
- [ ] Backend validado con `node --check <archivo_modificado>`.
- [ ] Frontend validado con `npm --prefix frontend run lint` (y `npm --prefix frontend run build` en cambios estructurales).
- [ ] Si se tocó `geometryUtils.js`, validado con `node frontend/src/utils/geometryRegression.mjs`.
