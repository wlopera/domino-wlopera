// Marcado visual (consola dev, modo estudio): asocia cada jugador a un color
// para ver con facilidad quién jugó qué en la mesa y en las manos.
// Puramente visual: no altera el motor ni el protocolo.

export const DEV_COLOR_BY_PLAYER = {
  HUMANO_WLOPERA: 'dev-col-humano',
  BOT_MARIA: 'dev-col-maria',
  BOT_CARLOS: 'dev-col-carlos',
  BOT_VIOLETA: 'dev-col-violeta',
};

export const PLAYER_VISUAL_NAME = {
  HUMANO_WLOPERA: 'Admin / Creador (Negro)',
  BOT_MARIA: 'Huracán del Caribe (Rojo)',
  BOT_CARLOS: 'Tigre de Carayaca (Amarillo)',
  BOT_VIOLETA: 'Halcón Milenario (Verde)',
};

// Acepta el objeto jugador { id, name, type, silla } (multijugador/estudio) o
// un id suelto (p.ej. play.playedBy en la mesa). Asigna la paleta limpia:
// - Creador / Admin (Silla 0 / Humano): Negro clásico (#111111)
// - Silla 1 / María (Huracán): Rojo (#FF1744)
// - Silla 2 / Carlos (Tigre): Amarillo (#FFD600)
// - Silla 3 / Violeta (Halcón): Verde esmeralda (#00E676)
export const devColorKey = (playerOrId) => {
  const p = typeof playerOrId === 'object' && playerOrId !== null ? playerOrId : null;
  const id = p ? (p.id || '') : String(playerOrId || '');
  const name = p ? (p.name || '') : '';

  if (p) {
    // Si viene la silla explícita (0=admin/creador, 1=rival, 2=compañero, 3=rival anterior):
    if (Number.isInteger(p.silla)) {
      if (p.silla === 0) return 'dev-col-humano';
      if (p.silla === 1) return 'dev-col-maria';
      if (p.silla === 2) return 'dev-col-carlos';
      if (p.silla === 3) return 'dev-col-violeta';
    }

    if (p.esCreador || p.type === 'human') return 'dev-col-humano';
    const n = String(name).toLowerCase();
    if (n.includes('huracan') || n.includes('huracán') || n.includes('maria')) return 'dev-col-maria';
    if (n.includes('tigre') || n.includes('carayaca') || n.includes('carlos')) return 'dev-col-carlos';
    if (n.includes('halcon') || n.includes('halcón') || n.includes('violeta')) return 'dev-col-violeta';
  }

  const i = String(id).toUpperCase();
  if (i.includes('HUMANO') || i.includes('WLOPERA') || i.includes('CREADOR') || i.includes('ADMIN')) return 'dev-col-humano';
  if (i.includes('MARIA') || i.includes('HURACAN')) return 'dev-col-maria';
  if (i.includes('CARLOS') || i.includes('TIGRE')) return 'dev-col-carlos';
  if (i.includes('VIOLETA') || i.includes('HALCON')) return 'dev-col-violeta';
  return 'dev-col-otro';
};