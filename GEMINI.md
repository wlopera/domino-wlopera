# GEMINI.md — Punto de Entrada para Agentes Gemini (Dominó WLOPERA)

Las reglas inviolables, arquitectura y habilidades de este repositorio se centralizan en:
- **Reglas activas:** [AGENTS.md](./AGENTS.md) y [rules.md](./rules.md)
- **Sistema multi-agente:** [agente.md](./agente.md)
- **Plano maestro:** [antigravity.md](./antigravity.md)
- **Especificación de módulos:** [archivos.md](./archivos.md)
- **Habilidades bajo demanda:** `.agents/skills/*/SKILL.md`

### Recordatorio rápido
- Stack: React 19 + Node.js CommonJS (Express 5, Socket.IO v4). Código legible sobre código corto.
- Nunca mezclar Modo Estudio (`OBSERVADOR`) con Red Local (`HUMANO` + JWT).
- Motores core (`game-engine`, `analysis-engine`, `knowledge-engine`, `statistics-engine`) son caja negra para temas de UI o sockets.
- Validar siempre cambios de backend con `node --check <archivo_modificado>`.
