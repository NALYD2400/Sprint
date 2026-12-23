import React, { useEffect, useRef } from 'react';
import { CANVAS_BLEED, drawMascot, onMascotReady } from '../../lib/mascotRenderer';

// Caractère de chaque état : vitesse et ampleur des mèches, flottement, ouverture et inclinaison des yeux.
const MOODS = {
  idle: { speed: 2.2, sway: 9, bob: 7, lean: 0, open: 1, frown: 0, pulse: 0 },
  search: { speed: 3, sway: 11, bob: 8, lean: 0, open: 1.04, frown: 0, pulse: 0 },
  working: { speed: 7, sway: 14, bob: 6, lean: 0.05, open: 0.88, frown: 0, pulse: 1 },
  error: { speed: 1.6, sway: 6, bob: 3, lean: 0.07, open: 0.66, frown: -0.34, pulse: 0 },
};

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const follow = (value, target, rate, dt) => value + (target - value) * (1 - Math.exp(-rate * dt));

function restPose(state) {
  const mood = MOODS[state] ?? MOODS.idle;
  return {
    look: [0, 0],
    lag: [0, 0],
    shift: [0, 0],
    tilt: 0,
    wave: 0,
    sway: 0,
    light: 0,
    pulse: 0,
    alert: state === 'error' ? 1 : 0,
    smile: 0,
    open: state === 'error' ? mood.open : 1,
    frown: mood.frown,
  };
}

/**
 * Mascotte Sprint : l'illustration d'origine, animée. La tête et les yeux suivent le curseur en volume,
 * les mèches ondulent et traînent derrière le mouvement, et un clic la fait tourner sur elle-même.
 */
export default function SprintMascot({
  state = 'idle',
  float = true,
  animated = undefined,
  interactive = true,
  size = 180,
  ariaLabel = 'Mascotte Sprint',
}) {
  const canvasRef = useRef(null);
  const stateRef = useRef(state);
  const refreshRef = useRef(null);
  const spinRef = useRef(null);

  useEffect(() => {
    stateRef.current = state;
    refreshRef.current?.();
  }, [state]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const html = document.documentElement;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');

    let pose = restPose(stateRef.current);
    let raf = 0;
    let last = 0;
    let time = 0;
    let pointer = null;
    let speed = [0, 0];
    let blinkIn = 1.6;
    let blink = 0;
    let mood = stateRef.current;
    let shake = 0;
    let spin = 0; // tour restant, de 1 à 0

    const isAnimated = () => {
      if (animated === false || html.dataset.mascot === 'static' || html.dataset.motion === 'reduce') return false;
      return animated === true || !reduced.matches;
    };

    const fit = () => {
      const side = Math.round(size * CANVAS_BLEED * (window.devicePixelRatio || 1));
      if (canvas.width !== side) canvas.width = canvas.height = side;
    };

    const gaze = () => {
      if (!pointer) return [0, 0];
      const box = canvas.getBoundingClientRect();
      const dx = pointer[0] - (box.left + box.width / 2);
      const dy = pointer[1] - (box.top + box.height / 2);
      const distance = Math.hypot(dx, dy);
      if (distance < 1) return [0, 0];
      const reach = Math.tanh(distance / Math.max(size, 160));
      return [(dx / distance) * reach, (dy / distance) * reach];
    };

    const step = (dt) => {
      const current = stateRef.current;
      const m = MOODS[current] ?? MOODS.idle;
      time += dt;
      if (mood !== current) {
        mood = current;
        if (current === 'error') shake = 1;
      }

      let [tx, ty] = gaze();
      if (current === 'search') {
        tx = clamp(tx * 0.5 + Math.sin(time * 1.9) * 0.75, -1, 1);
        ty = clamp(ty * 0.5 + Math.sin(time * 1.3) * 0.2, -1, 1);
      }

      // Ressort légèrement sous-amorti : la tête arrive vite et se pose en souplesse.
      [tx, ty].forEach((target, i) => {
        speed[i] += ((target - pose.look[i]) * 130 - speed[i] * 17) * dt;
        pose.look[i] += speed[i] * dt;
        pose.lag[i] = follow(pose.lag[i], clamp(-speed[i] * (i ? 20 : 12), -46, 46), 9, dt);
      });

      blinkIn -= dt;
      if (blinkIn <= 0) {
        blink = 1;
        // Un clignement sur cinq est double.
        blinkIn = Math.random() < 0.2 ? 0.28 : 2.4 + Math.random() * 3;
      }
      blink = Math.max(0, blink - dt * 5.5);
      shake = Math.max(0, shake - dt * 1.1);
      spin = Math.max(0, spin - dt / 0.95);

      pose.wave += m.speed * dt;
      pose.sway = follow(pose.sway, m.sway, 4, dt);
      pose.pulse = follow(pose.pulse, m.pulse, 4, dt);
      pose.alert = follow(pose.alert, current === 'error' ? 1 : 0, 7, dt);
      pose.frown = follow(pose.frown, m.frown, 9, dt);
      pose.light = follow(pose.light, pointer ? 1 : 0, 5, dt);
      pose.smile = follow(pose.smile, spin > 0 ? 1 : 0, 14, dt);
      pose.open = m.open * (1 - Math.sin(blink * Math.PI) * 0.95 * (1 - pose.smile));
      pose.tilt = follow(pose.tilt, m.lean + pose.look[0] * 0.05 + (float ? Math.sin(time * 1.1) * 0.025 : 0), 8, dt);
      pose.shift = [
        pose.look[0] * 12 + Math.sin(time * 48) * 16 * shake,
        pose.look[1] * 9 + (float ? Math.sin(time * 2.1) * m.bob : 0),
      ];

      if (spin > 0) {
        const turn = 1 - spin ** 3;
        const hop = Math.sin(Math.min(1, (1 - spin) * 1.5) * Math.PI);
        canvas.style.transform =
          `perspective(${size * 5}px) translateY(${-hop * size * 0.07}px) rotateY(${turn * 360}deg) scale(${1 + hop * 0.06})`;
      } else if (canvas.style.transform) {
        canvas.style.transform = '';
      }
    };

    const tick = (now) => {
      raf = requestAnimationFrame(tick);
      // Inutile de dépasser 60 images par seconde sur un écran rapide.
      if (now - last < 13) return;
      const dt = Math.min(0.04, (now - last) / 1000);
      last = now;
      step(dt);
      drawMascot(canvas, pose);
    };

    const onMove = (event) => {
      pointer = [event.clientX, event.clientY];
    };
    const onLeave = () => {
      pointer = null;
    };

    const stop = () => {
      cancelAnimationFrame(raf);
      raf = 0;
      window.removeEventListener('pointermove', onMove);
      html.removeEventListener('pointerleave', onLeave);
    };

    const refresh = () => {
      fit();
      if (!isAnimated()) {
        stop();
        spin = 0;
        speed = [0, 0];
        canvas.style.transform = '';
        pose = restPose(stateRef.current);
        drawMascot(canvas, pose);
      } else if (!raf) {
        last = performance.now();
        window.addEventListener('pointermove', onMove, { passive: true });
        html.addEventListener('pointerleave', onLeave, { passive: true });
        raf = requestAnimationFrame(tick);
      }
    };

    refreshRef.current = refresh;
    spinRef.current = () => {
      if (raf && spin < 0.25) spin = 1;
    };
    const cancelReady = onMascotReady(refresh);
    const observer = new MutationObserver(refresh);
    observer.observe(html, { attributes: true, attributeFilter: ['data-mascot', 'data-motion'] });
    reduced.addEventListener('change', refresh);
    window.addEventListener('resize', refresh);

    return () => {
      stop();
      cancelReady();
      observer.disconnect();
      reduced.removeEventListener('change', refresh);
      window.removeEventListener('resize', refresh);
      refreshRef.current = null;
      spinRef.current = null;
    };
  }, [animated, float, size]);

  const box = { width: size, height: size };
  const bleed = `${(-(CANVAS_BLEED - 1) / 2) * 100}%`;
  const drawing = (
    <canvas
      ref={canvasRef}
      className="absolute max-w-none pointer-events-none select-none"
      style={{ left: bleed, top: bleed, width: `${CANVAS_BLEED * 100}%`, height: `${CANVAS_BLEED * 100}%` }}
      aria-hidden="true"
    />
  );

  if (!interactive) {
    return (
      <span className="sprint-mascot relative inline-block shrink-0" style={box} aria-hidden="true">
        {drawing}
      </span>
    );
  }

  return (
    <button
      type="button"
      onClick={() => spinRef.current?.()}
      aria-label={ariaLabel}
      className="sprint-mascot relative inline-block shrink-0 cursor-pointer rounded-full border-0 bg-transparent p-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2ee0cc]/60"
      style={box}
    >
      {drawing}
    </button>
  );
}
