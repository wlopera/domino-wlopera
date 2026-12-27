import React, { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';

// Paleta festiva vibrante y alegre (carnaval / victoria)
const FESTIVE_COLORS = [
  '#FFD700', // Oro brillante
  '#FF1744', // Rojo rubí intenso
  '#00E5FF', // Cian eléctrico
  '#00E676', // Verde esmeralda vivo
  '#FF9100', // Naranja fiesta
  '#D500F9', // Magenta vibrante
  '#FF4081', // Fucsia festivo
  '#FFEA00', // Amarillo solar
  '#1DE9B6', // Turquesa menta
  '#FFFFFF', // Blanco resplandor
  '#7C4DFF', // Púrpura eléctrico
  '#FF6D00', // Ámbar fuego
  '#E040FB', // Orquídea brillante
  '#69F0AE', // Verde neón
];

// Dibuja una serpentina ("servata") ondulante con curva senoidal dinámica
const drawStreamer = (ctx, length, width, waveOffset, waveFreq) => {
  ctx.beginPath();
  const segments = 8;
  const step = length / segments;
  const amp = width * 1.8;
  for (let s = 0; s <= segments; s++) {
    const py = (s - segments / 2) * step;
    const px = Math.sin(s * waveFreq + waveOffset) * amp;
    if (s === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.stroke();
};

// Dibuja una estrella regular de puntas en Canvas 2D
const drawStar = (ctx, cx, cy, spikes, outerRadius, innerRadius) => {
  let rot = (Math.PI / 2) * 3;
  let x = cx;
  let y = cy;
  const step = Math.PI / spikes;
  ctx.beginPath();
  ctx.moveTo(cx, cy - outerRadius);
  for (let i = 0; i < spikes; i++) {
    x = cx + Math.cos(rot) * outerRadius;
    y = cy + Math.sin(rot) * outerRadius;
    ctx.lineTo(x, y);
    rot += step;
    x = cx + Math.cos(rot) * innerRadius;
    y = cy + Math.sin(rot) * innerRadius;
    ctx.lineTo(x, y);
    rot += step;
  }
  ctx.lineTo(cx, cy - outerRadius);
  ctx.closePath();
  ctx.fill();
};

// Confetti/papelillos sobre toda la pantalla al finalizar una ronda o partida
// (válido para Web, Celular / Móvil, Bots de estudio y Multijugador en red).
// magnitud:
//   - 'ronda'   : lluvia alegre con bolitas, papelillos y serpentinas.
//   - 'partida' : mega fiesta con 800+ piezas, cañones laterales, fuente central,
//                 cascada superior y 6 oleadas sucesivas.
const ConfettiOverlay = ({ magnitud = 'ronda', durMs = null, granFiesta = false }) => {
  const canvasRef = useRef(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    let animId = null;
    let fade = 1;
    let fadeStart = 0;
    const start = performance.now();

    const resize = () => {
      canvas.width = window.innerWidth;
      canvas.height = window.innerHeight;
    };
    resize();
    window.addEventListener('resize', resize);

    const esPartida = magnitud === 'partida' || granFiesta;
    const isMobile = window.innerWidth < 650;
    const particles = [];

    // Genera una partícula con variedad de formas y tamaños:
    // bolitas (diferentes diámetros), papelillos (pequeños, medianos, grandes),
    // serpentinas ("servatas" ondulantes) y estrellas.
    const createParticleProps = (customKind = null) => {
      let kind = customKind;
      if (!kind) {
        const rand = Math.random();
        if (rand < 0.28) kind = 'circle';
        else if (rand < 0.48) kind = 'streamer';
        else if (rand < 0.62) kind = 'star';
        else kind = 'rect';
      }

      let w = 12;
      let h = 8;
      let r = 5;
      let streamerLength = 36;
      let streamerWidth = 4;

      if (kind === 'circle') {
        const sz = Math.random();
        r = sz < 0.35 ? Math.random() * 2 + 2.5 : sz < 0.75 ? Math.random() * 2.5 + 4.5 : Math.random() * 3.5 + 7.5;
      } else if (kind === 'rect') {
        const sz = Math.random();
        if (sz < 0.35) {
          w = Math.random() * 4 + 7;
          h = Math.random() * 3 + 4;
        } else if (sz < 0.75) {
          w = Math.random() * 6 + 12;
          h = Math.random() * 4 + 7;
        } else {
          w = Math.random() * 9 + 18;
          h = Math.random() * 5 + 11;
        }
      } else if (kind === 'streamer') {
        streamerLength = Math.random() * 28 + 26;
        streamerWidth = Math.random() * 2.5 + 3.2;
      } else if (kind === 'star') {
        r = Math.random() * 3.5 + 4;
      }

      return {
        kind,
        w,
        h,
        r,
        streamerLength,
        streamerWidth,
        waveOffset: Math.random() * Math.PI * 2,
        waveSpeed: Math.random() * 0.12 + 0.06,
        waveFreq: Math.random() * 0.4 + 0.9,
        color: FESTIVE_COLORS[Math.floor(Math.random() * FESTIVE_COLORS.length)],
        flipAngle: Math.random() * Math.PI * 2,
        flipSpeed: Math.random() * 0.1 + 0.04,
      };
    };

    const spawnFalling = (count) => {
      for (let i = 0; i < count; i++) {
        const base = createParticleProps();
        particles.push({
          ...base,
          x: Math.random() * canvas.width,
          y: Math.random() * canvas.height * -1.2,
          speed: Math.random() * 1.0 + 0.45,
          swing: Math.random() * 2.4 - 1.2,
          angle: Math.random() * Math.PI * 2,
          rotSpeed: (Math.random() - 0.5) * 0.06,
          opacity: Math.random() * 0.35 + 0.65,
        });
      }
    };

    // Ráfagas y cañones festivos con impulso inicial en arco
    const spawnBurst = () => {
      const addOne = (x, y, minVx, maxVx, vy, customKind = null) => {
        const base = createParticleProps(customKind);
        particles.push({
          ...base,
          x,
          y,
          vx: minVx + Math.random() * (maxVx - minVx),
          vy: -(vy * 0.75 + Math.random() * vy * 0.5),
          gravity: 0.05 + Math.random() * 0.04,
          swing: Math.random() * 2.0 - 1.0,
          angle: Math.random() * Math.PI * 2,
          rotSpeed: (Math.random() - 0.5) * 0.10,
          opacity: Math.random() * 0.35 + 0.65,
        });
      };

      const midX = canvas.width / 2;
      if (esPartida) {
        // Cañón central en abanico alto (mezcla de serpentinas y papelillos)
        const countCenter = isMobile ? 40 : 70;
        for (let i = 0; i < countCenter; i++) addOne(midX + (Math.random() - 0.5) * 160, canvas.height * 0.72, -6, 6, 7.5);
        // Cañón izquierdo disparando hacia centro-arriba
        const countSides = isMobile ? 30 : 50;
        for (let i = 0; i < countSides; i++) addOne(-10, canvas.height * 0.85, 4, 10, 8);
        // Cañón derecho disparando hacia centro-arriba
        for (let i = 0; i < countSides; i++) addOne(canvas.width + 10, canvas.height * 0.85, -10, -4, 8);
        // Lluvia celestial de estrellas y serpentinas desde arriba
        const countTop = isMobile ? 25 : 45;
        for (let i = 0; i < countTop; i++) addOne(midX + (Math.random() - 0.5) * canvas.width * 0.9, -10, -3, 3, 3.5, i % 2 === 0 ? 'star' : 'streamer');
      } else {
        for (let i = 0; i < 35; i++) addOne(midX + (Math.random() - 0.5) * 120, canvas.height * 0.55, -3.5, 3.5, 4);
        for (let i = 0; i < 20; i++) addOne(-10, canvas.height * 0.85, 3, 6, 5.5);
        for (let i = 0; i < 20; i++) addOne(canvas.width + 10, canvas.height * 0.85, -6, -3, 5.5);
        for (let i = 0; i < 30; i++) addOne(midX + (Math.random() - 0.5) * canvas.width * 0.8, -6, -2.5, 2.5, 3);
      }
    };

    // Cantidad inicial de piezas
    let lastBurstWave = esPartida ? -1 : 99;
    if (esPartida) {
      spawnFalling(isMobile ? 550 : 800);
      spawnBurst();
    } else {
      spawnFalling(isMobile ? 180 : 250);
    }

    const animate = () => {
      const now = performance.now();
      const elapsed = now - start;

      if (esPartida) {
        // En partida lanzamos oleadas rítmicas de ráfagas en los primeros 5.5 segundos
        const waveTimes = [0, 700, 1500, 2400, 3400, 4600];
        let currentWave = 0;
        for (let w = waveTimes.length - 1; w >= 0; w--) {
          if (elapsed >= waveTimes[w]) {
            currentWave = w;
            break;
          }
        }
        if (currentWave > lastBurstWave && (!durMs || elapsed < durMs - 2000)) {
          lastBurstWave = currentWave;
          spawnBurst();
        }
      }

      if (durMs) {
        const left = durMs - elapsed;
        if (left <= 0) {
          if (fadeStart === 0) fadeStart = now;
          fade = Math.max(0, 1 - (now - fadeStart) / 600);
          if (fade <= 0) {
            cancelAnimationFrame(animId);
            return;
          }
        }
      }

      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.globalAlpha = fade;

      for (let i = particles.length - 1; i >= 0; i--) {
        const p = particles[i];
        if (p.gravity !== undefined) {
          p.vy += p.gravity;
          p.x += p.vx * 0.65;
          p.y += p.vy;
        } else {
          p.y += p.speed;
          p.x += Math.sin(p.angle) * p.swing;
        }
        p.angle += p.rotSpeed;

        if (p.kind === 'streamer') {
          p.waveOffset = (p.waveOffset || 0) + (p.waveSpeed || 0.08);
        }

        if (p.flipAngle !== undefined) {
          p.flipAngle += p.flipSpeed || 0.08;
        }

        if (p.y > canvas.height + 35) {
          if (p.gravity !== undefined) {
            particles.splice(i, 1);
            continue;
          }
          p.y = -35;
          p.x = Math.random() * canvas.width;
        }

        ctx.save();
        ctx.globalAlpha = fade * p.opacity;
        ctx.translate(p.x, p.y);
        ctx.rotate(p.angle);

        if (p.kind === 'streamer') {
          ctx.strokeStyle = p.color;
          drawStreamer(ctx, p.streamerLength, p.streamerWidth, p.waveOffset, p.waveFreq);
        } else {
          if (p.flipAngle !== undefined) {
            ctx.scale(Math.cos(p.flipAngle), 1);
          }
          ctx.fillStyle = p.color;
          if (p.kind === 'circle') {
            ctx.beginPath();
            ctx.arc(0, 0, p.r, 0, Math.PI * 2);
            ctx.fill();
          } else if (p.kind === 'star') {
            drawStar(ctx, 0, 0, 5, p.r * 1.6, p.r * 0.65);
          } else {
            ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
          }
        }
        ctx.restore();
      }

      animId = requestAnimationFrame(animate);
    };
    animate();

    return () => {
      window.removeEventListener('resize', resize);
      if (animId) cancelAnimationFrame(animId);
    };
  }, [magnitud, durMs, granFiesta]);

  const canvasElement = (
    <canvas
      ref={canvasRef}
      style={{
        position: 'fixed',
        top: 0,
        left: 0,
        width: '100vw',
        height: '100vh',
        zIndex: 99999,
        pointerEvents: 'none',
      }}
    />
  );

  if (typeof document !== 'undefined') {
    return createPortal(canvasElement, document.body);
  }
  return canvasElement;
};

export default ConfettiOverlay;