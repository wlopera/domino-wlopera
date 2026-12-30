import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import useVentanaModal from '../hooks/useVentanaModal';
import ResizeHandles8 from './ResizeHandles8';
import './ChampionModal.css';

// persistFireworks = true: al pulsar "Continuar" se oculta la tarjeta pero los
// cohetes SIGUEN disparándose hasta que se empiece otro torneo o se salga de la
// app (el padre solo lo desmonta al iniciar nueva partida / abandonar).
const ChampionModal = ({
  championTeamName,
  loserTeamName,
  loserScore,
  onClose,
  onNewGame,
  onAnalyzeTutor = null,
  persistFireworks = false
}) => {
  const canvasRef = useRef(null);
  const [cardVisible, setCardVisible] = useState(true);
  const {
    modalRef,
    interactuando,
    iniciarArrastre,
    iniciarRedimension,
    ventanaStyle
  } = useVentanaModal({
    initialWidth: 500,
    initialHeight: 460,
    minWidth: 340,
    minHeight: 320
  });

  // Fuegos artificiales: cohetes que suben y explotan (tanto al llegar a 100
  // como en ZAPATERO). Buclé continuo mientras el modal esté montado.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    let animId = null;
    let fireworks = [];
    let sparks = [];
    let rings = [];
    let nextLaunch = 0;

    const resize = () => {
      canvas.width = window.innerWidth;
      canvas.height = window.innerHeight;
    };
    resize();
    window.addEventListener('resize', resize);

    const COLORS = ['#ffd166', '#ff6b6b', '#4fc3f7', '#51cf66', '#ff922b', '#cc5de8', '#ff85c0', '#ffffff'];

    const spawnRocket = () => {
      const fromX = canvas.width * 0.12 + Math.random() * canvas.width * 0.76;
      const apexY = canvas.height * 0.12 + Math.random() * canvas.height * 0.35;
      const apexX = fromX + (Math.random() - 0.5) * canvas.width * 0.22;
      const dx = apexX - fromX;
      const dy = apexY - (canvas.height + 4);
      const dist = Math.hypot(dx, dy) || 1;
      const speed = (canvas.height * 0.85) / (60 + Math.random() * 20);
      return {
        x: fromX,
        y: canvas.height + 4,
        vx: (dx / dist) * speed,
        vy: (dy / dist) * speed,
        apexY,
        trail: [],
        trailLen: 8,
        color: COLORS[Math.floor(Math.random() * COLORS.length)],
      };
    };

    const explode = (x, y, baseColor) => {
      const count = 90 + Math.floor(Math.random() * 80);
      const sparkColors = [baseColor, COLORS[Math.floor(Math.random() * COLORS.length)], '#ffffff'];
      for (let i = 0; i < count; i++) {
        const angle = Math.random() * Math.PI * 2;
        const speed = Math.random() * 5.5 + 1.5;
        const maxLife = 55 + Math.floor(Math.random() * 45);
        sparks.push({
          x,
          y,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed,
          life: maxLife,
          maxLife,
          color: sparkColors[i % 3],
          size: Math.random() * 2.5 + 1.2,
          decay: 0.965,
        });
      }
      rings.push({ x, y, radius: 2, life: 16, maxLife: 16, color: baseColor });
    };

    // Primeros cohetes de bienvenida para que la pantalla no arranque vacía
    // (volley inicial más denso para celebrar al campeón).
    nextLaunch = 100;
    for (let i = 0; i < 4; i++) fireworks.push(spawnRocket());

    const animate = () => {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      const now = performance.now();

      if (now >= nextLaunch && fireworks.length < 10) {
        fireworks.push(spawnRocket());
        nextLaunch = now + 180 + Math.random() * 260;
      }

      ctx.globalCompositeOperation = 'lighter';

      for (let i = fireworks.length - 1; i >= 0; i--) {
        const r = fireworks[i];
        r.trail.push({ x: r.x, y: r.y });
        if (r.trail.length > r.trailLen) r.trail.shift();
        r.x += r.vx;
        r.y += r.vy;

        if (r.y <= r.apexY) {
          explode(r.x, r.y, r.color);
          fireworks.splice(i, 1);
          continue;
        }

        for (let t = 0; t < r.trail.length; t++) {
          const tpt = r.trail[t];
          const a = (t + 1) / r.trail.length;
          ctx.globalAlpha = a * 0.5;
          ctx.fillStyle = r.color;
          ctx.beginPath();
          ctx.arc(tpt.x, tpt.y, (t + 1) * 1.1, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.globalAlpha = 1;
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(r.x, r.y, 2.2, 0, Math.PI * 2);
        ctx.fill();
      }

      for (const s of sparks) {
        s.x += s.vx;
        s.y += s.vy;
        s.vy += 0.09;
        s.vx *= s.decay;
        s.vy *= s.decay;
        s.life -= 1;
        if (s.life <= 0) continue;
        ctx.globalAlpha = Math.max(0, s.life / s.maxLife);
        ctx.fillStyle = s.color;
        ctx.beginPath();
        ctx.arc(s.x, s.y, s.size, 0, Math.PI * 2);
        ctx.fill();
        if (s.life % 4 === 0 && Math.random() < 0.3) {
          ctx.fillStyle = '#ffffff';
          ctx.beginPath();
          ctx.arc(s.x, s.y, s.size * 1.4, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      for (let i = rings.length - 1; i >= 0; i--) {
        const rg = rings[i];
        rg.radius += 5.5;
        rg.life -= 1;
        if (rg.life <= 0) {
          rings.splice(i, 1);
          continue;
        }
        ctx.globalAlpha = Math.max(0, rg.life / rg.maxLife) * 0.8;
        ctx.strokeStyle = rg.color;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(rg.x, rg.y, rg.radius, 0, Math.PI * 2);
        ctx.stroke();
      }

      ctx.globalAlpha = 1;
      for (let i = sparks.length - 1; i >= 0; i--) {
        if (sparks[i].life <= 0) sparks.splice(i, 1);
      }

      animId = requestAnimationFrame(animate);
    };
    animate();

    return () => {
      window.removeEventListener('resize', resize);
      if (animId) cancelAnimationFrame(animId);
    };
  }, [loserScore]);

  const isZapatero = loserScore === 0;

  const ocultar = () => {
    if (persistFireworks) {
      setCardVisible(false);
    } else if (onClose) {
      onClose();
    }
  };

  const contenido = (
    <>
      {cardVisible && (
        <div className="champ-overlay">
          <div
            ref={modalRef}
            className={`champ-modal wm-movable-modal ${interactuando ? 'wm-interacting' : ''}`}
            style={ventanaStyle}
          >
            <div
              className="champ-header wm-drag-header"
              onPointerDown={iniciarArrastre}
              title="Arrastra para mover la ventana"
            >
              {isZapatero ? (
                <h2>👟 ¡ZAPATERO! 👟</h2>
              ) : (
                <h2>🏆 ¡CAMPEÓN DEL TORNEO! 🏆</h2>
              )}
            </div>

            <div className="champ-body">
              {isZapatero ? (
                <div className="champ-zapatero-section">
                  <div className="champ-shoe-icon">👟</div>
                  <div className="champ-winner-name">{championTeamName}</div>
                  <p className="champ-reason">
                    ¡Campeón del torneo! El rival se quedó en 0 puntos — ¡ZAPATERO!
                  </p>
                </div>
              ) : (
                <div className="champ-trophy-section">
                  <div className="champ-trophy-icon">🏆</div>
                  <div className="champ-winner-name">{championTeamName}</div>
                  <p className="champ-reason">
                    ¡Alcanzó 100 puntos y es el campeón del torneo!
                  </p>
                </div>
              )}

              {loserTeamName && (
                <div className="champ-loser">
                  {isZapatero ? (
                    <span className="champ-loser-text">👟 {loserTeamName} — ¡Zapatero con 0 puntos!</span>
                  ) : (
                    <span className="champ-loser-text">🥈 {loserTeamName}</span>
                  )}
                </div>
              )}
            </div>

            <div className="champ-footer">
              {onAnalyzeTutor && (
                <button
                  type="button"
                  className="champ-btn champ-btn-tutor"
                  onClick={() => {
                    onAnalyzeTutor();
                  }}
                >
                  🎓 Analizar partida con Tutor IA
                </button>
              )}
              {onNewGame && (
                <button
                  type="button"
                  className="champ-btn champ-btn-new-game"
                  onClick={() => {
                    if (onClose) onClose();
                    onNewGame();
                  }}
                >
                  🔄 Jugar Nueva Partida / Torneo
                </button>
              )}
              <button className="champ-btn champ-btn-secondary" onClick={ocultar}>
                {persistFireworks ? 'Ver mesa (cohetes activos)' : 'Continuar'}
              </button>
            </div>
            <ResizeHandles8 onStartResize={iniciarRedimension} />
          </div>
        </div>
      )}
      {/* Lienzo de fuegos artificiales: sigue vivo aunque la tarjeta esté oculta. */}
      <canvas ref={canvasRef} className="champ-fireworks-canvas" />
    </>
  );

  return typeof document !== 'undefined' ? createPortal(contenido, document.body) : contenido;
};

export default ChampionModal;