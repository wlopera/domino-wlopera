# GEMINI.md — Punto de Entrada para Agentes Gemini (Dominó WLOPERA v2)

Las reglas inviolables, arquitectura y habilidades de este repositorio se centralizan en:
- **Reglas activas (carga automática):** [AGENTS.md](./AGENTS.md) y [rules.md](./rules.md)
- **Sistema multi-agente:** [agente.md](./agente.md)
- **Plano maestro v2:** [antigravity.md](./antigravity.md)
- **Especificación de módulos:** [archivos.md](./archivos.md)
- **Resumen ejecutivo:** [plan/resumen.md](./plan/resumen.md)
- **Contexto compacto para Gemini Web:** [plan/GEMINI_WEB_CONTEXTO.md](./plan/GEMINI_WEB_CONTEXTO.md)
- **Habilidades bajo demanda:** `.agents/skills/*/SKILL.md` (7 skills v2)

### Recordatorio rápido
- Stack: React 19 + Node.js 22+ CommonJS (`node:sqlite` WAL, Express 5, Socket.IO v4) en puerto único `:3001`.
- 3 modos activos (`Bots Avanzados`, `Multijugador N4`, `Torneo Bots IA`) + canal VIP `GUEST` + Panel `SUPER_ADMIN`.
- `backend/core/reglasDomino.js` es caja negra pura; nunca mezclarlo con UI, sockets o SQLite.
- Validar cambios con `node --check`, `npm --prefix backend test`, `node frontend/src/utils/geometryRegression.mjs` y `npm --prefix frontend run lint` / `build`.
