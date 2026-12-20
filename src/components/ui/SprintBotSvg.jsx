import React, { useEffect, useId, useRef } from 'react';

const PALETTES = {
  sprint: {
    base: '#080910',
    coreTint: '#031721',
    finHi: '#80fbf0',
    finMid: '#30f9d3',
    finDeep: '#045e57',
    fin3Mid: '#0477a0',
    bellyA: '#6627e4',
    bellyB: '#3b3ef2',
    bellySpec: '#db96fd',
    chinA: '#1ce4e0',
    chinB: '#3b3ef2',
    ridgeWhite: '#ebfefe',
    crownSpec: '#77fbf2',
    rimTop: '#77fbf2',
    rimSide: '#18d4ce',
    eye: '#ffffff',
    glow: 'rgba(46, 224, 204, 0.42)',
  },
  blue: {
    base: '#06183a',
    coreTint: '#0a2b66',
    finHi: '#a6ecff',
    finMid: '#24b4ff',
    finDeep: '#0b5ad8',
    fin3Mid: '#1d4ed8',
    bellyA: '#2563eb',
    bellyB: '#1e3a8a',
    bellySpec: '#93c5fd',
    chinA: '#38bdf8',
    chinB: '#60a5fa',
    ridgeWhite: '#e0f7ff',
    crownSpec: '#7dd3fc',
    rimTop: '#8ce6ff',
    rimSide: '#38bdf8',
    eye: '#ffffff',
    glow: 'rgba(56, 189, 248, 0.44)',
  },
  violet: {
    base: '#16072b',
    coreTint: '#2b0e52',
    finHi: '#f3e8ff',
    finMid: '#b56bff',
    finDeep: '#6d28d9',
    fin3Mid: '#7c3aed',
    bellyA: '#7c3aed',
    bellyB: '#4c1d95',
    bellySpec: '#f0abfc',
    chinA: '#c084fc',
    chinB: '#818cf8',
    ridgeWhite: '#faf5ff',
    crownSpec: '#e9d5ff',
    rimTop: '#e4ccff',
    rimSide: '#c084fc',
    eye: '#ffffff',
    glow: 'rgba(168, 85, 247, 0.44)',
  },
  coral: {
    base: '#25070e',
    coreTint: '#480f1c',
    finHi: '#ffd8d0',
    finMid: '#ff5d4e',
    finDeep: '#b91c34',
    fin3Mid: '#be123c',
    bellyA: '#e11d48',
    bellyB: '#9f1239',
    bellySpec: '#fda4af',
    chinA: '#fb7185',
    chinB: '#f97316',
    ridgeWhite: '#fff1ef',
    crownSpec: '#fecdd3',
    rimTop: '#ffc2b8',
    rimSide: '#fb7185',
    eye: '#fffaf8',
    glow: 'rgba(255, 93, 78, 0.42)',
  },
  amber: {
    base: '#200e03',
    coreTint: '#452006',
    finHi: '#fef3a6',
    finMid: '#f59e0b',
    finDeep: '#b45309',
    fin3Mid: '#c2410c',
    bellyA: '#ea580c',
    bellyB: '#9a3412',
    bellySpec: '#fde68a',
    chinA: '#fbbf24',
    chinB: '#f97316',
    ridgeWhite: '#fffbeb',
    crownSpec: '#fef08a',
    rimTop: '#fde68a',
    rimSide: '#fbbf24',
    eye: '#fffdf5',
    glow: 'rgba(245, 158, 11, 0.42)',
  },
};

// Silhouette exacte échantillonnée au pixel sur assets/branding/sprint-mascot-transparent.png
const SILHOUETTE_PATH =
  'M 758 168 ' +
  'C 854 168, 938 192, 1008 240 ' +
  'C 1068 282, 1114 338, 1140 380 ' +
  'C 1172 436, 1190 508, 1188 576 ' +
  'C 1184 682, 1126 776, 1024 827 ' +
  'C 968 852, 916 866, 864 868 ' +
  'C 796 868, 728 844, 672 812 ' +
  'C 616 778, 560 730, 508 696 ' +
  'C 464 670, 420 655, 364 650 ' +
  'C 328 648, 298 656, 286 653 ' +
  'C 278 651, 286 636, 306 618 ' +
  'C 368 566, 456 528, 560 512 ' +
  'C 582 508, 588 504, 576 498 ' +
  'C 554 488, 490 486, 420 486 ' +
  'C 360 486, 302 490, 286 490 ' +
  'C 276 490, 280 474, 300 454 ' +
  'C 366 388, 474 334, 618 316 ' +
  'C 694 306, 752 314, 762 308 ' +
  'C 766 302, 742 290, 702 280 ' +
  'C 644 264, 582 260, 524 264 ' +
  'C 496 266, 478 268, 474 264 ' +
  'C 468 258, 480 242, 504 226 ' +
  'C 574 182, 664 168, 758 168 Z';

// Seul un ruban continu sur la courbe basse (de la pointe 3 jusqu'au menton — zéro cassure sur le front !)
const BELLY_RIBBON_PATH =
  'M 286 653 C 316 652, 356 649, 412 656 C 464 666, 512 694, 572 741 ' +
  'C 628 784, 688 824, 756 850 C 816 868, 888 872, 956 855 C 1008 840, 1050 815, 1082 787';

// Crête blanche interne sur la pointe 2 et reflets d'arêtes d'encoches (intégralement clippés)
const FIN2_SPEC = 'M 294 470 C 350 404, 466 338, 636 316 C 698 308, 742 309, 760 307';
const FIN3_SPEC = 'M 292 640 C 344 584, 444 532, 566 510';

// Ombres fines d'emboîtement au fond des 2 encoches
const NOTCH1_AO = 'M 618 316 C 694 306, 752 314, 762 308 C 766 302, 742 290, 702 280';
const NOTCH2_AO = 'M 468 532 C 514 519, 554 512, 578 506 C 584 501, 562 494, 520 490';

/**
 * Mascotte Sprint vectorielle 100 % SVG 2.5D (parallaxe fluide, zéro WebGL, ~3 Ko gzippé).
 * Tracée au pixel près depuis sprint-mascot-transparent.png avec suivi souris, clignements et spin 3D CSS.
 */
export default function SprintBotSvg({
  state = 'idle',
  color = 'sprint',
  glow = false,
  spinTrigger = 0,
  followCursor = true,
  float = true,
  animated = undefined,
  interactive = true,
  size = 180,
  className = '',
  style = undefined,
  onClick = undefined,
  ariaLabel = 'Mascotte Sprint vectorielle',
}) {
  const uid = useId().replace(/:/g, '');
  const rootRef = useRef(null);
  const stageRef = useRef(null);
  const finsRef = useRef(null);
  const eyesRef = useRef(null);
  const eyeLRef = useRef(null);
  const eyeRRef = useRef(null);

  const propsRef = useRef({ state, followCursor, float, animated });
  propsRef.current = { state, followCursor, float, animated };

  const animRef = useRef({
    px: 0,
    py: 0,
    hasP: false,
    spin: 0,
    spinVel: 0,
    lastTrig: spinTrigger,
    blinkT: 2.0,
    blinkP: 0,
  });

  useEffect(() => {
    if (spinTrigger !== animRef.current.lastTrig) {
      animRef.current.lastTrig = spinTrigger;
      animRef.current.spinVel += 780;
    }
  }, [spinTrigger]);

  useEffect(() => {
    const mq =
      typeof window !== 'undefined' ? window.matchMedia?.('(prefers-reduced-motion: reduce)') : null;
    const html = typeof document !== 'undefined' ? document.documentElement : null;

    const shouldAnimate = () => {
      if (propsRef.current.animated === false) return false;
      if (html?.dataset?.mascot === 'static') return false;
      if (html?.dataset?.motion === 'reduce') return false;
      if (propsRef.current.animated !== true && mq?.matches) return false;
      return true;
    };

    const resetPose = () => {
      const st = propsRef.current.state;
      const eyeTilt = st === 'error' ? 14 : st === 'working' ? -4 : 0;
      const openScale = st === 'error' ? 0.78 : 1;
      if (stageRef.current) stageRef.current.style.transform = '';
      if (finsRef.current) finsRef.current.setAttribute('transform', 'translate(0, 0)');
      if (eyesRef.current) eyesRef.current.setAttribute('transform', 'translate(0, 0)');
      if (eyeLRef.current) {
        eyeLRef.current.setAttribute(
          'transform',
          `translate(919 567) rotate(${(8 + eyeTilt).toFixed(1)}) scale(1 ${openScale.toFixed(3)})`,
        );
      }
      if (eyeRRef.current) {
        eyeRRef.current.setAttribute(
          'transform',
          `translate(1087 562) rotate(${(7 - eyeTilt).toFixed(1)}) scale(1 ${openScale.toFixed(3)})`,
        );
      }
    };

    let raf = 0;
    let listening = false;
    let last = performance.now();
    let t = 0;
    let bx = 0;
    let by = 0;
    let tilt = 0;

    const onMove = (e) => {
      if (!propsRef.current.followCursor || !rootRef.current) return;
      const r = rootRef.current.getBoundingClientRect();
      if (!r.width || !r.height) return;
      const cx = r.left + r.width * 0.5;
      const cy = r.top + r.height * 0.5;
      animRef.current.px = Math.max(-1, Math.min(1, (e.clientX - cx) / Math.max(r.width * 1.5, 220)));
      animRef.current.py = Math.max(-1, Math.min(1, (e.clientY - cy) / Math.max(r.height * 1.5, 220)));
      animRef.current.hasP = true;
    };
    const onLeave = () => {
      animRef.current.hasP = false;
    };

    const tick = (now) => {
      if (!shouldAnimate()) {
        stop();
        resetPose();
        return;
      }
      const dt = Math.min(0.05, Math.max(0.001, (now - last) * 0.001));
      last = now;
      t += dt;

      const a = animRef.current;
      const st = propsRef.current.state;

      // Spin 3D CSS amorti à ressort
      if (Math.abs(a.spinVel) > 0.5 || Math.abs(a.spin) > 0.2) {
        a.spin += a.spinVel * dt;
        const target = Math.round(a.spin / 360) * 360;
        if (Math.abs(a.spinVel) < 280) {
          a.spinVel += (target - a.spin) * 34 * dt;
          a.spinVel *= Math.exp(-7.5 * dt);
        } else {
          a.spinVel *= Math.exp(-2.8 * dt);
        }
        if (Math.abs(a.spinVel) < 2 && Math.abs(target - a.spin) < 0.5) {
          a.spin = 0;
          a.spinVel = 0;
        }
      }

      let tx = a.hasP && propsRef.current.followCursor ? a.px : 0;
      let ty = a.hasP && propsRef.current.followCursor ? a.py : 0;
      const allowFloat = propsRef.current.float !== false;
      let floatY = 0;
      let targetTilt = 0;
      let eyeTilt = 0;

      if (st === 'idle') {
        if (allowFloat) {
          floatY = Math.sin(t * 2.1) * 3.5;
          targetTilt = Math.sin(t * 1.1) * 1.8;
        }
      } else if (st === 'search') {
        tx += Math.sin(t * 2.6) * 0.68;
        ty += Math.cos(t * 1.9) * 0.22;
        if (allowFloat) {
          floatY = Math.sin(t * 3.6) * 3.2;
          targetTilt = Math.sin(t * 2.6) * 5.2;
        }
      } else if (st === 'working') {
        if (allowFloat) {
          floatY = Math.sin(t * 5.4) * 4.0;
          targetTilt = -3.8 + Math.sin(t * 2.7) * 2.2;
        }
        eyeTilt = -4;
      } else if (st === 'error') {
        tx += Math.sin(t * 16.0) * 0.28;
        targetTilt = Math.sin(t * 12.0) * 4.5;
        eyeTilt = 14;
      }

      const k = 1 - Math.exp(-9.5 * dt);
      bx += (Math.max(-1, Math.min(1, tx)) - bx) * k;
      by += (Math.max(-1, Math.min(1, ty)) - by) * k;
      tilt += (targetTilt - tilt) * k;

      // Clignement organique
      a.blinkT -= dt;
      if (a.blinkT <= 0) {
        a.blinkP = 1;
        a.blinkT = st === 'search' ? 1.8 + Math.random() * 1.5 : 2.6 + Math.random() * 2.6;
      }
      if (a.blinkP > 0) a.blinkP = Math.max(0, a.blinkP - dt * 5.6);
      const blinkScale = 1 - Math.sin(a.blinkP * Math.PI) * 0.9;
      const openScale = st === 'error' ? 0.78 : 1;

      if (stageRef.current) {
        const rotY = a.spin + bx * 14;
        const rotX = -by * 10;
        const shiftX = allowFloat ? bx * 3 : 0;
        const shiftY = allowFloat ? floatY + by * 2.5 : 0;
        stageRef.current.style.transform =
          `perspective(760px) translate3d(${shiftX}px, ${shiftY}px, 0) ` +
          `rotateZ(${tilt}deg) rotateY(${rotY}deg) rotateX(${rotX}deg)`;
      }
      // Parallaxe opposée subtile des reflets/pointes pour l'illusion de volume 3D
      if (finsRef.current) {
        const wave = allowFloat ? Math.sin(t * (st === 'working' ? 5.2 : 2.2)) * 2.2 : 0;
        finsRef.current.setAttribute(
          'transform',
          `translate(${(-bx * 18).toFixed(2)}, ${(-by * 10 + wave).toFixed(2)})`,
        );
      }
      // Parallaxe avant forte des yeux (donne le vrai relief bombé !)
      if (eyesRef.current) {
        eyesRef.current.setAttribute(
          'transform',
          `translate(${(bx * 24).toFixed(2)}, ${(by * 16).toFixed(2)})`,
        );
      }
      if (eyeLRef.current) {
        eyeLRef.current.setAttribute(
          'transform',
          `translate(919 567) rotate(${(8 + eyeTilt).toFixed(1)}) scale(1 ${(blinkScale * openScale).toFixed(3)})`,
        );
      }
      if (eyeRRef.current) {
        eyeRRef.current.setAttribute(
          'transform',
          `translate(1087 562) rotate(${(7 - eyeTilt).toFixed(1)}) scale(1 ${(blinkScale * openScale).toFixed(3)})`,
        );
      }

      raf = requestAnimationFrame(tick);
    };

    const stop = () => {
      if (raf) {
        cancelAnimationFrame(raf);
        raf = 0;
      }
      if (listening) {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerleave', onLeave);
        listening = false;
      }
    };

    const sync = () => {
      if (shouldAnimate()) {
        if (!listening) {
          window.addEventListener('pointermove', onMove, { passive: true });
          window.addEventListener('pointerleave', onLeave, { passive: true });
          listening = true;
        }
        if (!raf) {
          last = performance.now();
          raf = requestAnimationFrame(tick);
        }
      } else {
        stop();
        resetPose();
      }
    };

    sync();

    let obs = null;
    if (html && typeof MutationObserver !== 'undefined') {
      obs = new MutationObserver(sync);
      obs.observe(html, { attributes: true, attributeFilter: ['data-mascot', 'data-motion'] });
    }
    mq?.addEventListener?.('change', sync);

    return () => {
      stop();
      obs?.disconnect();
      mq?.removeEventListener?.('change', sync);
    };
  }, [animated, state, float]);

  const pal = PALETTES[color] || PALETTES.sprint;
  const handleClick = (e) => {
    animRef.current.spinVel += 820;
    if (onClick) onClick(e);
  };

  const dimStyle = {
    width: typeof size === 'number' ? `${size}px` : size,
    height: typeof size === 'number' ? `${size}px` : size,
    ...style,
  };

  const inner = (
    <div
      ref={stageRef}
      className="w-full h-full flex items-center justify-center will-change-transform"
      style={{
        filter: glow ? `drop-shadow(0 0 14px ${pal.glow})` : undefined,
      }}
    >
      <svg
        viewBox="220 110 1030 820"
        className="w-full h-full overflow-visible select-none pointer-events-none"
        aria-hidden="true"
      >
          <defs>
            <clipPath id={`${uid}-clip`}>
              <path d={SILHOUETTE_PATH} />
            </clipPath>

            {/* Flou interne doux pour fondre les nappes volumétriques */}
            <filter id={`${uid}-inner`} x="-15%" y="-15%" width="130%" height="130%">
              <feGaussianBlur stdDeviation="16" />
            </filter>
            <filter id={`${uid}-ribbonDeep`} x="-20%" y="-20%" width="140%" height="140%">
              <feGaussianBlur stdDeviation="18" />
            </filter>
            <filter id={`${uid}-ribbonMid`} x="-15%" y="-15%" width="130%" height="130%">
              <feGaussianBlur stdDeviation="7" />
            </filter>
            <filter id={`${uid}-specBlur`} x="-10%" y="-10%" width="120%" height="120%">
              <feGaussianBlur stdDeviation="3.5" />
            </filter>

            {/* Base sombre veloutée avec légère teinte bleutée en haut comme le PNG */}
            <radialGradient id={`${uid}-baseGrad`} cx="68%" cy="48%" r="60%">
              <stop offset="0%" stopColor={pal.base} />
              <stop offset="68%" stopColor={pal.coreTint} />
              <stop offset="100%" stopColor={pal.finDeep} stopOpacity="0.65" />
            </radialGradient>

            {/* Nappe Pointe 1 : menthe électrique échantillonnée (#80fbf0 -> #30f9d3 -> #045e57) */}
            <radialGradient id={`${uid}-fin1`} cx="34%" cy="30%" r="58%">
              <stop offset="0%" stopColor={pal.finHi} />
              <stop offset="30%" stopColor={pal.finMid} />
              <stop offset="64%" stopColor={pal.finDeep} stopOpacity="0.88" />
              <stop offset="100%" stopColor={pal.base} stopOpacity="0" />
            </radialGradient>

            {/* Nappe Pointe 2 : éclat icy-mint -> émeraude -> sarcelle sombre */}
            <radialGradient id={`${uid}-fin2`} cx="24%" cy="48%" r="54%">
              <stop offset="0%" stopColor={pal.finHi} />
              <stop offset="34%" stopColor={pal.finMid} stopOpacity="0.96" />
              <stop offset="68%" stopColor={pal.finDeep} stopOpacity="0.72" />
              <stop offset="100%" stopColor={pal.base} stopOpacity="0" />
            </radialGradient>

            {/* Nappe Pointe 3 : cyan aqua -> bleu océan (#0477a0) */}
            <radialGradient id={`${uid}-fin3`} cx="20%" cy="54%" r="52%">
              <stop offset="0%" stopColor={pal.finHi} stopOpacity="0.96" />
              <stop offset="34%" stopColor={pal.finMid} stopOpacity="0.85" />
              <stop offset="68%" stopColor={pal.fin3Mid} stopOpacity="0.76" />
              <stop offset="100%" stopColor={pal.base} stopOpacity="0" />
            </radialGradient>

            {/* Ruban interne profond exact (-32px..-40px : cyan -> bleu océan -> violet électrique -> bleu royal -> sarcelle) */}
            <linearGradient id={`${uid}-bellyDeep`} gradientUnits="userSpaceOnUse" x1="286" y1="653" x2="1082" y2="787">
              <stop offset="0%" stopColor={pal.finMid} />
              <stop offset="18%" stopColor={pal.finMid} />
              <stop offset="30%" stopColor={pal.fin3Mid} />
              <stop offset="46%" stopColor={pal.bellyA} />
              <stop offset="62%" stopColor={pal.bellyA} />
              <stop offset="78%" stopColor={pal.bellyB} />
              <stop offset="92%" stopColor={pal.fin3Mid} stopOpacity="0.80" />
              <stop offset="100%" stopColor={pal.finDeep} stopOpacity="0.65" />
            </linearGradient>

            {/* Ruban lumineux du bord bas (-8px..-10px : #10FAE5 -> #5ED6FC -> #D17CFD -> #A262FC -> #4691FD -> #07D5F4) */}
            <linearGradient id={`${uid}-bellyEdge`} gradientUnits="userSpaceOnUse" x1="286" y1="653" x2="1082" y2="787">
              <stop offset="0%" stopColor={pal.finHi} />
              <stop offset="18%" stopColor={pal.finMid} />
              <stop offset="29%" stopColor={pal.chinA} />
              <stop offset="42%" stopColor={pal.bellySpec} />
              <stop offset="56%" stopColor={pal.bellySpec} />
              <stop offset="69%" stopColor={pal.bellyA} />
              <stop offset="81%" stopColor={pal.bellyB} />
              <stop offset="92%" stopColor={pal.chinA} />
              <stop offset="100%" stopColor={pal.finHi} />
            </linearGradient>

            {/* Point chaud violet velours serré sous le ventre gauche (x=685, y=806) */}
            <radialGradient id={`${uid}-violetCore`} cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor={pal.bellyA} stopOpacity="0.96" />
              <stop offset="50%" stopColor={pal.bellyB} stopOpacity="0.48" />
              <stop offset="100%" stopColor={pal.base} stopOpacity="0" />
            </radialGradient>

            {/* Contour continu FERMÉ échantillonné VERTICALEMENT : ZERO rose/violet sur la joue droite !
                Couronne #BFFCF9 -> Front #6FEEF4 -> Joue sarcelle discrète #1A706B -> Bas joue #0ED7CD -> Menton cyan #5CF8FC */}
            <linearGradient id={`${uid}-outerRim`} gradientUnits="userSpaceOnUse" x1="1000" y1="175" x2="1000" y2="855">
              <stop offset="0%" stopColor={pal.finHi} />
              <stop offset="18%" stopColor={pal.crownSpec} />
              <stop offset="46%" stopColor={pal.finDeep} stopOpacity="0.58" />
              <stop offset="68%" stopColor={pal.finDeep} stopOpacity="0.78" />
              <stop offset="86%" stopColor={pal.chinA} />
              <stop offset="100%" stopColor={pal.finHi} />
            </linearGradient>

            {/* Micro-liseré spéculaire fermé : brillant sur couronne & menton cyan, feutré sarcelle sur la joue droite */}
            <linearGradient id={`${uid}-specLoop`} gradientUnits="userSpaceOnUse" x1="1000" y1="170" x2="1000" y2="860">
              <stop offset="0%" stopColor={pal.ridgeWhite} stopOpacity="0.92" />
              <stop offset="16%" stopColor={pal.finHi} stopOpacity="0.80" />
              <stop offset="44%" stopColor={pal.finDeep} stopOpacity="0.46" />
              <stop offset="66%" stopColor={pal.finMid} stopOpacity="0.62" />
              <stop offset="88%" stopColor={pal.chinA} stopOpacity="0.92" />
              <stop offset="100%" stopColor={pal.finHi} stopOpacity="0.94" />
            </linearGradient>

            {/* Boule d'ombre obsidienne qui protège la lisibilité des yeux et garde le noir net au centre */}
            <radialGradient id={`${uid}-head`} cx="56%" cy="48%" r="52%">
              <stop offset="0%" stopColor={pal.base} stopOpacity="1" />
              <stop offset="70%" stopColor={pal.base} stopOpacity="0.97" />
              <stop offset="100%" stopColor={pal.base} stopOpacity="0" />
            </radialGradient>
          </defs>

          <g clipPath={`url(#${uid}-clip)`}>
            {/* Fond profond */}
            <rect x="200" y="100" width="1060" height="840" fill={`url(#${uid}-baseGrad)`} />

            {/* Volumes internes en parallaxe opposée */}
            <g ref={finsRef}>
              <ellipse cx="590" cy="240" rx="400" ry="200" fill={`url(#${uid}-fin1)`} />
              <ellipse cx="470" cy="420" rx="390" ry="185" fill={`url(#${uid}-fin2)`} />
              <ellipse cx="385" cy="598" rx="265" ry="118" fill={`url(#${uid}-fin3)`} />
              {/* Nappe violette saturée strictement sous le ventre gauche (ne remonte pas vers les yeux !) */}
              <ellipse cx="685" cy="806" rx="175" ry="96" fill={`url(#${uid}-violetCore)`} />
              {/* Dôme noir obsidienne large et propre : noir velouté sous les yeux, menton cyan préservé */}
              <ellipse cx="928" cy="518" rx="298" ry="266" fill={`url(#${uid}-head)`} />
            </g>

            {/* Ruban volumétrique continu du bas : pointe 3 -> violet profond -> bleu électrique -> cyan menton */}
            <path
              d={BELLY_RIBBON_PATH}
              fill="none"
              stroke={`url(#${uid}-bellyDeep)`}
              strokeWidth="62"
              strokeLinecap="round"
              opacity="0.92"
              filter={`url(#${uid}-ribbonDeep)`}
            />
            <path
              d={BELLY_RIBBON_PATH}
              fill="none"
              stroke={`url(#${uid}-bellyEdge)`}
              strokeWidth="22"
              strokeLinecap="round"
              opacity="0.78"
              filter={`url(#${uid}-ribbonMid)`}
            />

            {/* Rim light volumétrique interne sur la BOUCLE FERMÉE (sarcelle sur joue droite, cyan couronne & menton !) */}
            <path
              d={SILHOUETTE_PATH}
              fill="none"
              stroke={`url(#${uid}-outerRim)`}
              strokeWidth="26"
              strokeLinejoin="round"
              opacity="0.52"
              filter={`url(#${uid}-inner)`}
            />

            {/* Ombres fines d'emboîtement au fond des 2 encoches */}
            <path d={NOTCH1_AO} fill="none" stroke="#020508" strokeWidth="14" strokeLinecap="round" opacity="0.92" />
            <path d={NOTCH2_AO} fill="none" stroke="#020508" strokeWidth="14" strokeLinecap="round" opacity="0.90" />

            {/* Reflets internes d'arête uniquement sur les pointes 2 & 3 */}
            <path d={FIN2_SPEC} fill="none" stroke={pal.ridgeWhite} strokeWidth="9.5" strokeLinecap="round" opacity="0.62" filter={`url(#${uid}-specBlur)`} />
            <path d={FIN2_SPEC} fill="none" stroke={pal.ridgeWhite} strokeWidth="3.6" strokeLinecap="round" opacity="0.88" />
            <path d={FIN3_SPEC} fill="none" stroke={pal.finHi} strokeWidth="8.5" strokeLinecap="round" opacity="0.60" filter={`url(#${uid}-specBlur)`} />
            <path d={FIN3_SPEC} fill="none" stroke={pal.ridgeWhite} strokeWidth="3.0" strokeLinecap="round" opacity="0.74" />

            {/* DOUBLE liseré continu sur la BOUCLE FERMÉE SILHOUETTE_PATH (AUCUN rose sur la joue droite !) */}
            <path
              d={SILHOUETTE_PATH}
              fill="none"
              stroke={`url(#${uid}-outerRim)`}
              strokeWidth="9"
              strokeLinejoin="round"
              opacity="0.58"
              filter={`url(#${uid}-specBlur)`}
            />
            <path
              d={SILHOUETTE_PATH}
              fill="none"
              stroke={`url(#${uid}-specLoop)`}
              strokeWidth="4.0"
              strokeLinejoin="round"
              opacity="0.86"
            />

            {/* Fin ruban lavande -> bleu -> cyan PAR-DESSUS la base du ventre (ne déborde pas sur la joue droite !) */}
            <path d={BELLY_RIBBON_PATH} fill="none" stroke={`url(#${uid}-bellyEdge)`} strokeWidth="8.5" strokeLinecap="round" opacity="0.94" filter={`url(#${uid}-specBlur)`} />
            <path d={BELLY_RIBBON_PATH} fill="none" stroke={`url(#${uid}-bellyEdge)`} strokeWidth="3.6" strokeLinecap="round" opacity="0.90" />
          </g>

          {/* Yeux vectoriels nets en parallaxe avant */}
          <g ref={eyesRef}>
            <g ref={eyeLRef} transform="translate(919 567) rotate(8)">
              <ellipse cx="0" cy="0" rx="53" ry="84" fill={pal.eye} />
            </g>
            <g ref={eyeRRef} transform="translate(1087 562) rotate(7)">
              <ellipse cx="0" cy="0" rx="40" ry="79" fill={pal.eye} />
            </g>
          </g>
        </svg>
      </div>
  );

  if (!interactive) {
    return (
      <span
        ref={rootRef}
        className={`relative inline-flex items-center justify-center shrink-0 ${className}`}
        style={dimStyle}
        aria-hidden="true"
      >
        {inner}
      </span>
    );
  }

  return (
    <button
      ref={rootRef}
      type="button"
      onClick={handleClick}
      aria-label={ariaLabel}
      className={`relative inline-flex items-center justify-center bg-transparent border-0 p-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2ee0cc]/60 rounded-full shrink-0 ${className}`}
      style={dimStyle}
    >
      {inner}
    </button>
  );
}
