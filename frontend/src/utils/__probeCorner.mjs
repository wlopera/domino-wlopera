import { calculateLayout } from './geometryUtils.js';

// Sonda: mide la geometria de cada ESQUINA (cambio de orientacion 90 grados)
// para aprender la firma real antes de fijar una tolerancia.
//
// En cada esquina se anade el hueco en el eje de avance (debe ser FICHA_GAP) y
// el desplazamiento en el eje PERPENDICULAR respecto a los dos bordes de la
// ficha anterior. Un codo limpio encaja con un borde contra otro (0px). El
// defecto de las media ficha aparece como un escalon de ~21px (media ficha) o
// ~42px (ficha entera) en ese eje perpendicular.

const FICHA_GAP = 1.5;
const angulo = (t) => {
  const m = t.style.transform.match(/rotate\((-?\d+)deg\)/);
  return m ? Number(m[1]) : 0;
};
const dePie = (t) => Math.abs(angulo(t) % 180) === 90;

const caja = (t) => {
  const cx = parseFloat(t.style.left);
  const cy = parseFloat(t.style.top);
  const v = dePie(t);
  const w = v ? 42 : 84;
  const h = v ? 84 : 42;
  return { l: cx - w / 2, r: cx + w / 2, t: cy - h / 2, b: cy + h / 2, cx, cy, v };
};

// Generador determinista de tableros (mismo estilo que la regresion).
const rnd = (() => { let s = 12345; return () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; }; })();

const LONGITUDES = [8, 14, 20, 27];
const rows = [];

for (let n = 0; n < 4000; n += 1) {
  const total = LONGITUDES[Math.floor(rnd() * LONGITUDES.length)];
  const board = [{ tile: { left: 6, right: 6 }, extreme: 'CENTER' }];
  const free = { LEFT: 6, RIGHT: 6 };
  for (let i = 0; i < total; i += 1) {
    const extreme = rnd() < 0.5 ? 'LEFT' : 'RIGHT';
    const a = free[extreme];
    const b = a + Math.floor(rnd() * 7);
    free[extreme] = b;
    board.push({ tile: { left: a, right: b }, extreme });
  }
  const { renderedTiles } = calculateLayout(board, 1364, 820, null);
  for (let i = 1; i < renderedTiles.length; i += 1) {
    const A = caja(renderedTiles[i - 1]);
    const B = caja(renderedTiles[i]);
    if (A.v === B.v) continue; // no es esquina
    if (A.v && !B.v) { // vertical -> horizontal: se separan en X
      rows.push({
        gap: Math.abs(B.l - A.r) > Math.abs(B.r - A.l) ? B.l - A.r : B.r - A.l,
        dTop: B.t - A.t,
        dBottom: B.b - A.b,
      });
    } else { // horizontal -> vertical: se separan en Y
      rows.push({
        gap: B.t - A.b,
        dLeft: B.l - A.l,
        dRight: B.r - A.r,
      });
    }
  }
}

const histo = (vals, label) => {
  const c = {};
  vals.forEach((v) => { const k = (Math.round(v * 10) / 10).toFixed(1); c[k] = (c[k] || 0) + 1; });
  const top = Object.entries(c).sort((a, b) => b[1] - a[1]).slice(0, 8);
  console.log(label + ' -> ' + top.map(([k, v]) => k + 'px:' + v).join('  '));
};

console.log('esquinas medidas: ' + rows.length);
histo(rows.map((r) => r.gap), 'hueco en el eje de avance (esperado ~1.5)');
const perp = rows.map((r) => Math.min(...[r.dTop, r.dBottom, r.dLeft, r.dRight].filter((x) => x !== undefined)));
histo(perp, 'desplazamiento perpendicular min (0 = codo con un borde flush)');
console.log('esquinas con desplazamiento perpendicular > 1px: '
  + perp.filter((v) => Math.abs(v) > 1).length + ' / ' + perp.length);