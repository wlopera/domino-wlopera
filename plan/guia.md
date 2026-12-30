# Guía Operativa para Nuevos Módulos y Ajustes (`plan/guia.md`) — Dominó WLOPERA v2

> **Propósito:** Procedimiento estándar y prompts listos para copiar y pegar al diseñar, ajustar o desarrollar funcionalidades en **Dominó WLOPERA v2** consumiendo la menor cantidad posible de tokens.

El repositorio ya cuenta con [AGENTS.md](../AGENTS.md) (carga automática ligera), [antigravity.md](../antigravity.md) (plano maestro v2), [archivos.md](../archivos.md) (inventario 1 a 1), [plan/resumen.md](./resumen.md) (requerimiento y estado actual) y [plan/GEMINI_WEB_CONTEXTO.md](./GEMINI_WEB_CONTEXTO.md) (resumen compacto para **Gemini Web**).

---

## Flujo Recomendado en 4 Pasos (Nuevas Mejoras o Módulos)

### Paso 1 — Análisis Inicial del `.md` (Cero Exploración de Código)

```text
Sigue AGENTS.md. Modo SOLO ANÁLISIS (no escribas código ni explores carpetas).
Lee únicamente `plan/bots_niveles_6_y_7.md` y, si necesitas validar encaje o contratos, consulta solo `antigravity.md` y `archivos.md` (no abras archivos .js/.jsx todavía).

Entrégame en formato conciso:
1. Resumen del alcance que entendiste.
2. Opciones o mejoras recomendadas para juegos de dominó / arquitectura actual.
3. Impacto en las líneas rojas (aislamiento de los 5 canales, core puro, Zero Trust, contratos).
4. Vacíos, ambigüedades o riesgos técnicos que debamos decidir antes de programar.
5. Propuesta de fases pequeñas de implementación.
```

### Paso 2 — Revisión y Cierre de Decisiones
- Responde únicamente las dudas/riesgos hasta congelar el alcance (MVP).
- Comandos útiles: `/grill-me` (alinear decisiones) y `/plan` (plan formal paso a paso).

### Paso 3 — Ajustar los `.md` Mínimos Antes de Programar

```text
Alcance aprobado. Antes de escribir código:
1. Actualiza las decisiones y fases en `plan/bots_niveles_6_y_7.md`.
2. Actualiza solo las secciones afectadas de `antigravity.md` y `archivos.md`.
3. Solo si hay invariantes nuevas repetibles, actualiza o crea la skill en `.agents/skills/<nombre>/SKILL.md`.
4. No modifiques `rules.md`, `AGENTS.md` ni `agente.md` salvo que haya una regla nueva estrictamente necesaria.
```

### Paso 4 — Desarrollo por Fases Cortas

Ejecuta `/compact` (o abre una sesión limpia) y pide una fase a la vez:

```text
Implementa solo la Fase 1 definida en `plan/bots_niveles_6_y_7.md`.
Lee únicamente los archivos estrictamente necesarios listados en `archivos.md`.
Valida con `node --check` / `npm --prefix backend test` / `npm --prefix frontend run lint` y responde en el formato corto de `rules.md`.
Luego marca la fase como completada en la fase desarrollada en `plan/bots_niveles_6_y_7.md`.
```

---

## Ajustes Puntuales sobre Módulos Existentes

```text
Sigue AGENTS.md y la skill `<nombre-skill>`.
Consulta `archivos.md` solo si necesitas ubicar una ruta; lee únicamente `<archivo(s)>`.

Ajuste requerido:
- Actual: <qué pasa hoy>
- Deseado: <qué quieres cambiar>
- Restricción: mantén intacto el resto y los estilos/colores actuales.

Valida según `rules.md` y responde en el formato corto (Causa raíz / Archivos / Cambio / Validación).
```

### Qué skill nombrar según el área (7 skills v2)

| Si el ajuste es de… | Nombra solo esta skill |
| :--- | :--- |
| **Bots Avanzados (`N1–N4`, Coach, Auditoría MC, `bots_ia_saves/`)** | `bots-avanzados-engine` |
| **Torneo Bots IA (`torneo-ia/`, `torneos_ia_saves/`)** | `torneo-ia-orchestrator` |
| **Auth, Roles, SQLite WAL, Invitaciones VIP, `GeminiGuard`, Seguridad, `SuperAdminPanel`** | `v2-security-invites` |
| **Aislamiento de sockets, `server.js`, `salas.js`, `sesionJuego.js`, enmascaramiento** | `mode-isolation-audit` + `backend-surgical-change` |
| **Reglas puras (`backend/core/reglasDomino.js`)** | `engine-mathematics` (autorizando tocar caja negra) |
| **Backend general / Node.js CommonJS** | `backend-surgical-change` |
| **React 19, `ResponsiveStage`, `geometryUtils.js`, turnos, 2 clics, vuelo o audio** | `frontend-ui-geometry` |

---

## Cómo Usar `GEMINI_WEB_CONTEXTO.md` en Gemini Web

Cuando quieras **discutir ideas, revisar arquitectura o redactar un nuevo requerimiento** fuera del IDE en **Gemini Web**:
1. Sube o pega el contenido completo de [plan/GEMINI_WEB_CONTEXTO.md](./GEMINI_WEB_CONTEXTO.md) al inicio del chat.
2. Agrega este breve encabezado antes de tu pregunta:

```text
Este documento resume mi aplicación actual (Dominó WLOPERA v2). Úsalo como verdad técnica: no asumas módulos ni rutas que no aparezcan ahí y respeta sus líneas rojas.

Quiero evaluar lo siguiente:
<describe tu idea, duda o requerimiento>
```

3. Cuando cierres el diseño en Gemini Web, pídele que te lo devuelva como especificación Markdown y guárdalo en `plan/<nuevo_modulo>.md` para ejecutar el **Paso 1** de esta guía.

---

## Checklist Rápido Antes de Cerrar Cada Fase

- [ ] No se mezcló estado, eventos ni persistencia entre `BOTS_IA`, `HUMANO` (Multijugador N4), `TORNEO_IA`, `GUEST` y `SUPER_ADMIN_MONITOR`.
- [ ] No se modificó `backend/core/reglasDomino.js` salvo autorización explícita.
- [ ] Manos ajenas y `dealtHands` enmascaradas mientras `gameOver === false`.
- [ ] Backend validado con `node --check <archivo>` y `npm --prefix backend test` (9 suites).
- [ ] Si se tocó `geometryUtils.js`: `node frontend/src/utils/geometryRegression.mjs`.
- [ ] Frontend validado con `npm --prefix frontend run lint` (y `npm --prefix frontend run build` en cambios estructurales).
