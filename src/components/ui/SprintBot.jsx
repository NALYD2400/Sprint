import React, { useEffect, useRef, useState } from 'react';
import fallbackMascot from '../../../assets/branding/sprint-mascot-transparent.webp';

// Palettes studio 3D inspirées directement de la mascotte Sprint officielle (finitions émail / vinyle brillant)
const PALETTES = {
  sprint: {
    core: [0.002, 0.006, 0.009],
    finMint: [0.06, 0.86, 0.72],    // menthe turquoise soyeuse (corps des pointes)
    rimTop: [0.42, 0.98, 0.88],     // reflet crête menthe claire
    rimTip: [0.80, 1.0, 0.96],      // spéculaire fin quasi blanc-cyan
    rimBot: [0.22, 0.04, 0.84],     // violet profond velouté (ventre)
    chinCyan: [0.04, 0.62, 0.96],   // bleu cyan électrique (transition menton-ventre)
    eye: [1.0, 1.0, 1.0],
    glow: [0.08, 0.78, 0.68],
    glow2: [0.26, 0.08, 0.88],
    fillTint: [0.004, 0.022, 0.028],
    bodyMix: 0.0,
  },
  blue: {
    core: [0.004, 0.06, 0.34],
    finMint: [0.02, 0.56, 0.98],
    rimTop: [0.16, 0.78, 1.0],
    rimTip: [0.76, 0.96, 1.0],
    rimBot: [0.02, 0.14, 0.78],
    chinCyan: [0.04, 0.72, 1.0],
    eye: [1.0, 1.0, 1.0],
    glow: [0.04, 0.52, 0.98],
    glow2: [0.02, 0.16, 0.86],
    fillTint: [0.012, 0.18, 0.72],
    bodyMix: 0.88,
  },
  violet: {
    core: [0.04, 0.01, 0.14],
    finMint: [0.44, 0.16, 0.98],
    rimTop: [0.68, 0.42, 1.0],
    rimTip: [0.92, 0.82, 1.0],
    rimBot: [0.16, 0.02, 0.68],
    chinCyan: [0.34, 0.18, 0.98],
    eye: [1.0, 1.0, 1.0],
    glow: [0.44, 0.16, 0.98],
    glow2: [0.18, 0.04, 0.76],
    fillTint: [0.18, 0.05, 0.52],
    bodyMix: 0.88,
  },
  coral: {
    core: [0.14, 0.01, 0.018],
    finMint: [0.96, 0.22, 0.18],
    rimTop: [1.0, 0.46, 0.36],
    rimTip: [1.0, 0.86, 0.78],
    rimBot: [0.68, 0.03, 0.16],
    chinCyan: [1.0, 0.32, 0.20],
    eye: [1.0, 0.99, 0.98],
    glow: [0.96, 0.20, 0.16],
    glow2: [0.68, 0.04, 0.18],
    fillTint: [0.54, 0.06, 0.08],
    bodyMix: 0.88,
  },
  amber: {
    core: [0.10, 0.03, 0.004],
    finMint: [0.98, 0.54, 0.06],
    rimTop: [1.0, 0.76, 0.26],
    rimTip: [1.0, 0.94, 0.74],
    rimBot: [0.76, 0.16, 0.02],
    chinCyan: [1.0, 0.62, 0.08],
    eye: [1.0, 0.99, 0.96],
    glow: [0.98, 0.52, 0.06],
    glow2: [0.78, 0.18, 0.02],
    fillTint: [0.46, 0.16, 0.02],
    bodyMix: 0.86,
  },
};

const STATE_IDS = {
  idle: 0,
  search: 1,
  working: 2,
  error: 3,
};

const SHAPE_IDS = {
  sprint: 0,
  sphere: 1,
  cube: 2,
};

const VERT_SHADER = `#version 300 es
precision highp float;
const vec2 POS[3] = vec2[3](vec2(-1.0, -1.0), vec2(3.0, -1.0), vec2(-1.0, 3.0));
void main() {
  gl_Position = vec4(POS[gl_VertexID], 0.0, 1.0);
}`;

const FRAG_SHADER = `#version 300 es
precision highp float;

out vec4 outColor;

uniform vec2 uResolution;
uniform float uTime;
uniform float uYaw;
uniform float uPitch;
uniform float uRoll;
uniform float uScale;
uniform float uBlink;
uniform vec2 uLook;
uniform float uSpinVel;
uniform float uState;      // 0 idle, 1 search, 2 working, 3 error
uniform float uShape;      // 0 sprint, 1 sphere, 2 cube
uniform float uGlow;       // 0..1
uniform float uFlex;       // flex des ailettes
uniform float uBodyMix;    // 0 obsidian (Sprint), ~0.75 glossy color (Bot Inok)
uniform float uShowMouth;  // 0 off (logo Sprint pur), 1 on

uniform vec3 uCore;
uniform vec3 uFinMint;
uniform vec3 uRimTop;
uniform vec3 uRimTip;
uniform vec3 uRimBot;
uniform vec3 uChinCyan;
uniform vec3 uEyeColor;
uniform vec3 uGlowCol;
uniform vec3 uGlowCol2;
uniform vec3 uFillTint;

// Distance signée exacte à une courbe de Bézier quadratique 2D (t dans [0..1])
vec2 sdBezier2(vec2 pos, vec2 A, vec2 B, vec2 C) {
  vec2 a = B - A;
  vec2 b = A - 2.0 * B + C;
  vec2 c = a * 2.0;
  vec2 d = A - pos;
  float kk = 1.0 / max(dot(b, b), 1e-6);
  float kx = kk * dot(a, b);
  float ky = kk * (2.0 * dot(a, a) + dot(d, b)) / 3.0;
  float kz = kk * dot(d, a);
  float res = 0.0;
  float sgn = 0.0;
  float p = ky - kx * kx;
  float p3 = p * p * p;
  float q = kx * (2.0 * kx * kx - 3.0 * ky) + kz;
  float h = q * q + 4.0 * p3;
  if (h >= 0.0) {
    h = sqrt(h);
    vec2 x = (vec2(h, -h) - q) * 0.5;
    vec2 uv = sign(x) * pow(abs(x), vec2(1.0 / 3.0));
    float t = clamp(uv.x + uv.y - kx, 0.0, 1.0);
    vec2 qv = d + (c + b * t) * t;
    res = dot(qv, qv);
    sgn = t;
  } else {
    float z = sqrt(-p);
    float v = acos(clamp(q / (p * z * 2.0), -1.0, 1.0)) / 3.0;
    float m = cos(v);
    float n = sin(v) * 1.732050808;
    vec3 t3 = clamp(vec3(m + m, -n - m, n - m) * z - kx, 0.0, 1.0);
    vec2 qx = d + (c + b * t3.x) * t3.x;
    float dx = dot(qx, qx);
    vec2 qy = d + (c + b * t3.y) * t3.y;
    float dy = dot(qy, qy);
    if (dx < dy) {
      res = dx;
      sgn = t3.x;
    } else {
      res = dy;
      sgn = t3.y;
    }
  }
  return vec2(sqrt(res), sgn);
}

float smin(float a, float b, float k) {
  float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
  return mix(b, a, h) - k * h * (1.0 - h);
}

float sdRoundBox(vec3 p, vec3 b, float r) {
  vec3 q = abs(p) - b;
  return length(max(q, 0.0)) + min(max(q.x, max(q.y, q.z)), 0.0) - r;
}

float sdEllipsoid(vec3 p, vec3 r) {
  float k0 = length(p / r);
  float k1 = length(p / (r * r));
  return k0 * (k0 - 1.0) / max(k1, 1e-5);
}

// Ailette fuselée courbe dans le plan (Z, Y), centrée en X
float sdFin(vec3 p, vec2 A, vec2 B, vec2 C, float r0, float r1, float pwr, float xPinch) {
  vec2 zy = vec2(p.z, p.y);
  vec2 bt = sdBezier2(zy, A, B, C);
  float t = bt.y;
  float rad = mix(r0, r1, pow(t, pwr));
  // Épaisseur X qui s'affine proprement vers la pointe
  float xScale = mix(1.0, xPinch, pow(t, 0.85));
  float dx = p.x / xScale;
  float d = sqrt(bt.x * bt.x + dx * dx) - rad;
  // Préserve le pas sûr de raymarching malgré l'étirement X
  return d * min(xScale, 1.0);
}

mat2 rot2(float a) {
  float s = sin(a), c = cos(a);
  return mat2(c, -s, s, c);
}

vec3 toLocal(vec3 p) {
  // Légère mise à l'échelle inverse (entrance / spin bounce)
  p /= max(uScale, 0.05);
  // Inclinaison Z (roll) -> Pitch (X) -> Yaw (Y)
  p.xy *= rot2(-uRoll);
  p.yz *= rot2(-uPitch);
  p.xz *= rot2(-uYaw);
  return p;
}

// Retourne vec2(distance, matId)
// matId: 0 = corps/tête, 1 = pointes/ailettes, 2 = biseau face (sphere/cube)
vec2 mapScene(vec3 wp) {
  vec3 p = toLocal(wp);

  if (uShape > 0.5 && uShape < 1.5) {
    // Variante sphère biseautée façon Bot Inok
    float dBody = sdEllipsoid(p, vec3(0.76, 0.74, 0.72));
    // Légère collerette frontale
    float dRing = length(vec2(length(p.xy) - 0.44, p.z - 0.56)) - 0.06;
    float d = smin(dBody, dRing, 0.14);
    // Face légèrement plane
    float facePlane = (p.z - 0.67);
    d = max(d, facePlane * 0.45 + d * 0.55);
    return vec2(d, p.z > 0.52 ? 2.0 : 0.0);
  }

  if (uShape >= 1.5) {
    // Variante cube arrondi (squircle 3D) façon Bot Inok
    float dBox = sdRoundBox(p, vec3(0.46, 0.45, 0.40), 0.25);
    float dBevel = sdRoundBox(p - vec3(0.0, 0.0, 0.14), vec3(0.36, 0.35, 0.32), 0.16);
    float d = smin(dBox, dBevel, 0.08);
    return vec2(d, p.z > 0.46 ? 2.0 : 0.0);
  }

  // === MASCOTTE SPRINT (sculpture vinyle/émail lisse fidèle au logo officiel) ===
  // Recentre généreusement l'ensemble tête + 3 ailes autour de l'origine
  vec3 q = p - vec3(0.0, -0.02, 0.28);
  float sway = uFlex;
  float backMask = smoothstep(0.12, -1.10, q.z);
  q.y += sway * 0.045 * backMask * sin(uTime * 2.1 - q.z * 2.0);
  q.x += uSpinVel * 0.09 * backMask * backMask;

  // Tête arrondie pleine et légèrement ovalisée horizontalement comme le logo
  float dHead = sdEllipsoid(q - vec3(0.0, -0.02, 0.24), vec3(0.68, 0.64, 0.64));
  // Courbe organique continue du bas de la joue vers le ventre violet
  float dBelly = sdEllipsoid(q - vec3(0.0, -0.24, -0.06), vec3(0.56, 0.44, 0.58));
  float dCore = smin(dHead, dBelly, 0.28);

  // Pointe supérieure : épouse la courbe du crâne (crête aérodynamique, pas goutte pointue)
  float dFinTop = sdFin(
    q,
    vec2(0.14, 0.28),
    vec2(-0.34, 0.70 + sway * 0.015),
    vec2(-1.12, 0.60 + sway * 0.025),
    0.34, 0.018, 0.64, 0.42
  );

  // Pointe centrale : la plus longue, grande vague fluide horizontale
  float dFinMid = sdFin(
    q,
    vec2(0.06, 0.14),
    vec2(-0.74, 0.36 + sway * 0.01),
    vec2(-1.58, 0.12 - sway * 0.015),
    0.42, 0.016, 0.66, 0.46
  );

  // Pointe inférieure : s'étire depuis le ventre violet en courbe élégante
  float dFinBot = sdFin(
    q,
    vec2(-0.08, -0.18),
    vec2(-0.72, -0.26 - sway * 0.01),
    vec2(-1.46, -0.20 - sway * 0.02),
    0.38, 0.016, 0.66, 0.46
  );

  // Encoches nettes sculptées entre les 3 pointes (0.028 = plis francs comme le logo)
  float dFins = smin(dFinTop, dFinMid, 0.028);
  dFins = smin(dFins, dFinBot, 0.028);
  // Jonction douce tête <-> base des pointes
  float d = smin(dCore, dFins, 0.13);

  // Détecte le dessus de chaque pointe pour l'arête spéculaire propre
  float mat = dFins < dCore ? 1.0 : 0.0;
  return vec2(d, mat);
}

vec3 calcNormal(vec3 p) {
  const vec2 e = vec2(0.0009, -0.0009);
  return normalize(
    e.xyy * mapScene(p + e.xyy).x +
    e.yyx * mapScene(p + e.yyx).x +
    e.yxy * mapScene(p + e.yxy).x +
    e.xxx * mapScene(p + e.xxx).x
  );
}

float calcAO(vec3 p, vec3 n) {
  float occ = 0.0;
  float sca = 1.0;
  for (int i = 1; i <= 4; i++) {
    float h = 0.045 * float(i);
    float d = mapScene(p + h * n).x;
    occ += (h - d) * sca;
    sca *= 0.65;
  }
  return clamp(1.0 - 2.4 * occ, 0.0, 1.0);
}

// Capsule 2D pour les yeux pilules
float sdCapsule2(vec2 p, vec2 a, vec2 b, float r) {
  vec2 pa = p - a, ba = b - a;
  float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-6), 0.0, 1.0);
  return length(pa - ba * h) - r;
}

// Masque lumineux du visage (yeux blancs + option sourire/expression)
vec2 evalFace(vec3 lp, vec3 ln) {
  vec3 fp3 = lp - (uShape < 0.5 ? vec3(0.0, -0.02, 0.28) : vec3(0.0));
  // Visible proprement sur l'hémisphère avant (+Z) avec légère tolérance pour les 2 yeux en 3/4
  float front = smoothstep(0.06, 0.36, ln.z) * smoothstep(0.16, 0.42, fp3.z);
  if (front <= 0.001) return vec2(0.0);

  // Coordonnées locales sur le visage avec regard mobile
  vec2 fp = fp3.xy - vec2(uLook.x * 0.085, uLook.y * 0.055);
  if (uShape < 0.5) {
    // Sur le logo Sprint : yeux bien centrés-bas, ronds-ovales sympathiques
    fp.y += 0.08;
  }

  float side = sign(fp.x);
  float eyeSep = uShape < 0.5 ? 0.165 : 0.195;
  vec2 ep = vec2(abs(fp.x) - eyeSep, fp.y);

  float tilt = 0.0;
  if (uState > 2.5) {
    tilt = -0.32 * side;
  } else if (uState > 1.5) {
    tilt = 0.05 * side;
  } else {
    tilt = uShape < 0.5 ? -0.10 * side : -0.02 * side;
  }
  ep *= rot2(tilt);

  // Ovales blancs dodus et ultra-nets (zéro halo flou)
  float openH = mix(uShape < 0.5 ? 0.125 : 0.115, 0.010, uBlink);
  if (uState > 2.5) openH *= 0.78;
  float eyeR = mix(uShape < 0.5 ? 0.106 : 0.088, 0.020, uBlink * 0.85);

  float dEye = sdCapsule2(ep, vec2(0.0, -openH * 0.48), vec2(0.0, openH * 0.48), eyeR);
  float eyeMask = 1.0 - smoothstep(-0.003, 0.006, dEye);

  float mouthMask = 0.0;
  if (uShowMouth > 0.5 || uShape >= 0.5) {
    vec2 mp = fp - vec2(0.0, -0.20);
    float curve = uState > 2.5 ? -1.4 : (uState > 0.5 && uState < 1.5 ? 0.5 : 1.3);
    float mw = uState > 2.5 ? 0.11 : 0.135;
    float my = mp.y - curve * mp.x * mp.x + (uState > 2.5 ? -0.03 : 0.02);
    float dMouth = length(vec2(max(abs(mp.x) - mw, 0.0), my)) - 0.022;
    mouthMask = 1.0 - smoothstep(-0.003, 0.007, dMouth);
  }

  float face = clamp(max(eyeMask, mouthMask), 0.0, 1.0) * front;
  return vec2(face, 0.0);
}

void main() {
  vec2 rawUv = gl_FragCoord.xy / uResolution - 0.5;
  vec2 uv = (gl_FragCoord.xy - 0.5 * uResolution) / min(uResolution.x, uResolution.y);

  // Caméra studio confortable
  vec3 ro = vec3(0.0, 0.02, 5.25);
  vec3 rd = normalize(vec3(uv * 0.84, -1.0));

  float t = 2.0;
  float minDist = 999.0;
  vec3 minPos = ro;
  bool hit = false;
  float matId = 0.0;

  for (int i = 0; i < 84; i++) {
    vec3 p = ro + rd * t;
    vec2 res = mapScene(p);
    float d = res.x;
    if (d < minDist) {
      minDist = d;
      minPos = p;
    }
    if (d < 0.0008) {
      hit = true;
      matId = res.y;
      break;
    }
    t += d;
    if (t > 8.0) break;
  }

  // Halo très discret et serré (fini le brouillard néon !)
  float edgeFade = smoothstep(0.49, 0.30, length(rawUv));
  float aura = 0.0;
  vec3 auraCol = vec3(0.0);
  if (uGlow > 0.01) {
    vec3 mlp = toLocal(minPos);
    float gradMix = smoothstep(-0.45, 0.45, mlp.y + mlp.z * 0.14);
    auraCol = mix(uGlowCol2, uGlowCol, gradMix);
    float pulse = uState > 1.5 && uState < 2.5
      ? 1.0 + 0.18 * sin(uTime * 5.2)
      : (uState > 2.5 ? 1.0 + 0.22 * sin(uTime * 7.5) : 1.0);
    // Uniquement une très fine lueur collée à la silhouette
    aura = exp(-max(minDist, 0.0) * 18.0) * 0.14 * uGlow * pulse * edgeFade;
  }

  if (!hit) {
    float a = clamp(aura, 0.0, 0.45);
    vec3 gCol = pow(max(auraCol, 0.0), vec3(1.0 / 2.2));
    outColor = vec4(gCol * a, a);
    return;
  }

  vec3 wp = ro + rd * t;
  vec3 wn = calcNormal(wp);
  vec3 lp = toLocal(wp);
  vec3 sp = lp - (uShape < 0.5 ? vec3(0.0, -0.02, 0.28) : vec3(0.0));
  vec3 ln = normalize(toLocal(wp + wn) - lp);
  vec3 v = -rd;

  float ao = calcAO(wp, wn);
  float ndv = clamp(dot(wn, v), 0.0, 1.0);
  float fres = pow(1.0 - ndv, 3.0);
  float fresEdge = pow(1.0 - ndv, 6.2);

  // Éclairage studio doux (softbox haut-gauche + contre-jour propre + rebond sol violet)
  vec3 keyDir = normalize(vec3(-0.35, 0.88, 0.45));
  vec3 frontSoftDir = normalize(vec3(0.32, 0.52, 0.78));
  vec3 rimDir = normalize(vec3(-0.18, 0.90, -0.40));
  vec3 botDir = normalize(vec3(-0.15, -0.94, -0.15));

  float keyDiff = max(dot(wn, keyDir), 0.0);
  float softFront = max(dot(wn, frontSoftDir), 0.0);
  float topRim = max(dot(wn, rimDir), 0.0);
  float botBounce = max(dot(wn, botDir), 0.0);

  vec3 hKey = normalize(keyDir + v);
  vec3 hFront = normalize(frontSoftDir + v);
  float specCrisp = pow(max(dot(wn, hKey), 0.0), 64.0);
  float specSoft = pow(max(dot(wn, hFront), 0.0), 22.0);

  vec3 col = uCore;

  if (uBodyMix > 0.01) {
    // Look studio céramique / jouet vinyle (façon Bot Inok — zéro effet fluo sale)
    float bodyGradT = smoothstep(-0.62, 0.58, sp.y + sp.z * 0.12);
    vec3 baseCol = mix(uRimBot, uFinMint, bodyGradT);
    // Diffus modelé propre + AO marqué dans les creux
    col = baseCol * (0.28 + 0.68 * softFront + 0.34 * keyDiff) * (0.58 + 0.42 * ao);
    // Légère brillance de bord & reflet softbox net
    col += uRimTop * fres * (0.42 + 0.25 * topRim) * ao;
    col += uRimTip * specCrisp * 0.62;
    col += mix(uRimTop, vec3(1.0), 0.55) * specSoft * 0.16;
  } else {
    // === LOOK SIGNATURE SPRINT (fidèle au logo 2D : dégradé volumétrique soyeux, PAS wireframe néon !) ===
    // 1. Dégradé continu sur la masse des 3 pointes : menthe plein corps -> noir obsidienne sur la tête
    float alongFin = smoothstep(0.18, -0.92, sp.z);
    float upperZone = smoothstep(-0.36, 0.28, sp.y + sp.z * 0.05);
    float tipZone = smoothstep(-0.42, -1.32, sp.z);

    // Couleur riche des pointes (menthe soyeuse en haut, violet-indigo profond sous le ventre)
    vec3 finSurfCol = mix(uRimBot * 0.92, uFinMint, upperZone);
    finSurfCol = mix(finSurfCol, uRimTop, tipZone * upperZone * 0.72);
    // Éclairage 3D sculpté sur les pointes (volume clair dessus, ombre douce dessous, creux AO nets)
    float finLight = (0.44 + 0.78 * keyDiff + 0.34 * softFront) * pow(ao, 1.25);
    col += finSurfCol * pow(alongFin, 1.15) * finLight * 1.38;

    // 2. Nappe de violet velouté fondue DANS le bas du ventre (sans contour fluo dur)
    float bellyMask = smoothstep(0.02, -0.58, sp.y) * smoothstep(0.42, -0.45, sp.z);
    col += uRimBot * pow(bellyMask, 1.35) * (0.42 * botBounce + 0.48 * fres) * ao;

    // 3. Touche bleu-cyan très douce sur le menton droit (comme le logo officiel)
    float chinMask = smoothstep(-0.18, -0.62, sp.y) * smoothstep(-0.18, 0.52, sp.z);
    col += uChinCyan * pow(chinMask, 1.5) * fres * 0.85;

    // 4. Ombre de tête ultra-propre noir obsidienne + léger reflet softbox
    col += uFillTint * softFront * 0.25 * ao;

    // 5. Fine arête spéculaire polie (émail/verre) le long du haut du crâne et des pointes
    vec3 edgeTint = mix(uChinCyan, uRimTop, smoothstep(-0.45, 0.28, sp.y));
    col += edgeTint * fresEdge * (0.72 + 0.55 * topRim) * ao;
    col += uRimTip * specCrisp * (0.55 * smoothstep(-0.1, 0.8, wn.y) + 0.35 * alongFin);
    // Reflet satiné discret sur la joue droite
    col += mix(uRimTop, vec3(1.0), 0.35) * specSoft * 0.14 * fres;
  }

  // Biseau propre sur les variantes sphère / cube
  if (matId > 1.5) {
    float faceRing = smoothstep(0.42, 0.64, sp.z);
    float ringEdge = smoothstep(0.32, 0.43, length(sp.xy)) * (1.0 - smoothstep(0.43, 0.56, length(sp.xy)));
    col += uRimTop * ringEdge * faceRing * 0.28;
    col = mix(col, col * 0.82, faceRing * 0.25);
  }

  // Accents d'état sobres et lisibles
  if (uState > 1.5 && uState < 2.5) {
    col += uFinMint * fres * (0.16 + 0.10 * sin(uTime * 5.0));
  } else if (uState > 2.5) {
    col += vec3(0.95, 0.16, 0.14) * fres * (0.28 + 0.18 * sin(uTime * 7.2));
  }

  // Tone-mapping filmique ACES-like doux + sRGB + dithering triangulaire anti-banding
  col = (col * (2.51 * col + 0.03)) / (col * (2.43 * col + 0.59) + 0.14);
  col = pow(max(col, 0.0), vec3(1.0 / 2.2));
  float n1 = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
  float n2 = fract(sin(dot(gl_FragCoord.xy + 19.19, vec2(39.3468, 11.135))) * 43758.5453);
  float dither = (n1 + n2 - 1.0) * (1.8 / 255.0);
  col = clamp(col + dither, 0.0, 1.0);

  // Yeux blancs purs ultra-nets incrustés après tone-mapping
  vec2 face = evalFace(lp, ln);
  col = mix(col, uEyeColor, face.x);

  // Antialiasing très propre de la silhouette
  float edgeAlpha = 1.0 - smoothstep(-0.002, 0.010, minDist);
  vec3 gCol = pow(max(auraCol, 0.0), vec3(1.0 / 2.2));
  outColor = vec4(col, 1.0) * edgeAlpha + vec4(gCol * aura * (1.0 - edgeAlpha), aura * (1.0 - edgeAlpha));
}`;

function compileShader(gl, type, source) {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    console.warn('[SprintBot] Shader compile error:', gl.getShaderInfoLog(shader));
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

/**
 * Mascotte Sprint 3D temps réel en WebGL2 (raymarching SDF, fond transparent, zéro dépendance).
 * Pilotable par props exactement sur le modèle ViewModel (state, color, shape, glow, spinTrigger).
 */
export default function SprintBot({
  state = 'idle',
  color = 'sprint',
  shape = 'sprint',
  glow = false,
  spinTrigger = 0,
  followCursor = true,
  pose = 'threeQuarter',
  showMouth = false,
  size = 180,
  yawOffset = null,
  pitchOffset = null,
  className = '',
  style = undefined,
  onClick = undefined,
  ariaLabel = 'Mascotte Sprint interactive',
}) {
  const canvasRef = useRef(null);
  const [webglFailed, setWebglFailed] = useState(false);

  // Refs mutables pour éviter de recréer le contexte WebGL quand les props changent
  const propsRef = useRef({
    state,
    color,
    shape,
    glow,
    followCursor,
    pose,
    showMouth,
    yawOffset,
    pitchOffset,
  });
  propsRef.current = {
    state,
    color,
    shape,
    glow,
    followCursor,
    pose,
    showMouth,
    yawOffset,
    pitchOffset,
  };

  const animRef = useRef({
    spinImpulse: 0,
    spinAngle: 0,
    spinVel: 0,
    lastTrigger: spinTrigger,
    pointerX: 0,
    pointerY: 0,
    hasPointer: false,
    entrance: 0,
  });

  // Trigger tap-to-spin depuis les props
  useEffect(() => {
    if (spinTrigger !== animRef.current.lastTrigger) {
      animRef.current.lastTrigger = spinTrigger;
      animRef.current.spinVel += 12.5;
    }
  }, [spinTrigger]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;

    const gl = canvas.getContext('webgl2', {
      alpha: true,
      premultipliedAlpha: true,
      antialias: true,
      powerPreference: 'default',
    });

    if (!gl) {
      setWebglFailed(true);
      return undefined;
    }

    const vs = compileShader(gl, gl.VERTEX_SHADER, VERT_SHADER);
    const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAG_SHADER);
    if (!vs || !fs) {
      setWebglFailed(true);
      return undefined;
    }

    const program = gl.createProgram();
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      console.warn('[SprintBot] Program link error:', gl.getProgramInfoLog(program));
      setWebglFailed(true);
      return undefined;
    }

    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    gl.useProgram(program);

    const locs = {
      res: gl.getUniformLocation(program, 'uResolution'),
      time: gl.getUniformLocation(program, 'uTime'),
      yaw: gl.getUniformLocation(program, 'uYaw'),
      pitch: gl.getUniformLocation(program, 'uPitch'),
      roll: gl.getUniformLocation(program, 'uRoll'),
      scale: gl.getUniformLocation(program, 'uScale'),
      blink: gl.getUniformLocation(program, 'uBlink'),
      look: gl.getUniformLocation(program, 'uLook'),
      spinVel: gl.getUniformLocation(program, 'uSpinVel'),
      state: gl.getUniformLocation(program, 'uState'),
      shape: gl.getUniformLocation(program, 'uShape'),
      glow: gl.getUniformLocation(program, 'uGlow'),
      flex: gl.getUniformLocation(program, 'uFlex'),
      bodyMix: gl.getUniformLocation(program, 'uBodyMix'),
      showMouth: gl.getUniformLocation(program, 'uShowMouth'),
      core: gl.getUniformLocation(program, 'uCore'),
      finMint: gl.getUniformLocation(program, 'uFinMint'),
      rimTop: gl.getUniformLocation(program, 'uRimTop'),
      rimTip: gl.getUniformLocation(program, 'uRimTip'),
      rimBot: gl.getUniformLocation(program, 'uRimBot'),
      chinCyan: gl.getUniformLocation(program, 'uChinCyan'),
      eye: gl.getUniformLocation(program, 'uEyeColor'),
      glowCol: gl.getUniformLocation(program, 'uGlowCol'),
      glowCol2: gl.getUniformLocation(program, 'uGlowCol2'),
      fillTint: gl.getUniformLocation(program, 'uFillTint'),
    };

    const reduceMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(1, Math.round(rect.width * dpr));
      const h = Math.max(1, Math.round(rect.height * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      gl.viewport(0, 0, canvas.width, canvas.height);
    };
    resize();

    const ro = new ResizeObserver(resize);
    ro.observe(canvas);

    const onPointerMove = (e) => {
      if (!propsRef.current.followCursor) return;
      const rect = canvas.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;
      const cx = rect.left + rect.width * 0.5;
      const cy = rect.top + rect.height * 0.5;
      const nx = Math.max(-1, Math.min(1, (e.clientX - cx) / Math.max(rect.width * 1.4, 220)));
      const ny = Math.max(-1, Math.min(1, -(e.clientY - cy) / Math.max(rect.height * 1.4, 220)));
      animRef.current.pointerX = nx;
      animRef.current.pointerY = ny;
      animRef.current.hasPointer = true;
    };
    const onPointerLeave = () => {
      animRef.current.hasPointer = false;
    };
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerleave', onPointerLeave, { passive: true });

    let lost = false;
    const onContextLost = (e) => {
      e.preventDefault();
      lost = true;
      setWebglFailed(true);
    };
    canvas.addEventListener('webglcontextlost', onContextLost);

    // Valeurs lissées (spring / lerp) pour des transitions ultra-fluides
    let rafId = 0;
    let lastTs = performance.now();
    let elapsed = 0;
    let curYaw = -0.82;
    let curPitch = 0.05;
    let curRoll = 0.0;
    let curLookX = 0;
    let curLookY = 0;
    let curGlow = propsRef.current.glow ? 1 : 0;
    let blinkTimer = 2.1;
    let blinkPhase = 0;

    const initPal = PALETTES[propsRef.current.color] || PALETTES.sprint;
    const lerpVec3 = (dst, src, k) => {
      dst[0] += (src[0] - dst[0]) * k;
      dst[1] += (src[1] - dst[1]) * k;
      dst[2] += (src[2] - dst[2]) * k;
    };
    const curCore = [...initPal.core];
    const curFinMint = [...initPal.finMint];
    const curRimTop = [...initPal.rimTop];
    const curRimTip = [...initPal.rimTip];
    const curRimBot = [...initPal.rimBot];
    const curChinCyan = [...initPal.chinCyan];
    const curEye = [...initPal.eye];
    const curGlowCol = [...initPal.glow];
    const curGlowCol2 = [...initPal.glow2];
    const curFillTint = [...initPal.fillTint];
    let curBodyMix = initPal.bodyMix;

    const frame = (ts) => {
      if (lost) return;
      const dt = Math.min(0.05, Math.max(0.001, (ts - lastTs) * 0.001));
      lastTs = ts;
      if (!reduceMotion) elapsed += dt;

      const p = propsRef.current;
      const anim = animRef.current;
      const st = STATE_IDS[p.state] ?? 0;
      const sh = SHAPE_IDS[p.shape] ?? 0;
      const pal = PALETTES[p.color] || PALETTES.sprint;

      // Animation d'entrée (pop souple façon ressort)
      anim.entrance = Math.min(1, anim.entrance + dt * 2.6);
      const ent = anim.entrance;
      const popScale =
        ent < 1 ? 1 - Math.pow(1 - ent, 3) * Math.cos(ent * Math.PI * 1.4) : 1;

      // Physique du tap-to-spin (amortissement ressort)
      if (Math.abs(anim.spinVel) > 0.01 || Math.abs(anim.spinAngle) > 0.001) {
        anim.spinAngle += anim.spinVel * dt;
        // Cible le multiple de 2π le plus proche une fois la vitesse retombée
        const targetTurn = Math.round(anim.spinAngle / (Math.PI * 2)) * Math.PI * 2;
        if (Math.abs(anim.spinVel) < 4.5) {
          anim.spinVel += (targetTurn - anim.spinAngle) * 32.0 * dt;
          anim.spinVel *= Math.exp(-7.5 * dt);
        } else {
          anim.spinVel *= Math.exp(-2.8 * dt);
        }
        if (Math.abs(anim.spinVel) < 0.04 && Math.abs(targetTurn - anim.spinAngle) < 0.01) {
          anim.spinAngle = 0;
          anim.spinVel = 0;
        }
      }

      // Pose de base : -47° permet de voir nettement LES DEUX yeux blancs ET les 3 pointes !
      let baseYaw = p.pose === 'front' ? 0.0 : p.pose === 'orbit' ? elapsed * 0.85 : -0.82;
      let basePitch = 0.05;
      let baseRoll = 0.0;
      let targetLookX = 0;
      let targetLookY = 0;
      let flex = 0.8;

      if (p.yawOffset !== null && p.yawOffset !== undefined) {
        baseYaw = p.yawOffset;
      }
      if (p.pitchOffset !== null && p.pitchOffset !== undefined) {
        basePitch = p.pitchOffset;
      }

      if (!reduceMotion && p.pose !== 'orbit') {
        if (st === 0) {
          // Idle : respiration & balancement léger
          baseYaw += Math.sin(elapsed * 0.85) * 0.12;
          basePitch += Math.sin(elapsed * 1.25) * 0.05;
          baseRoll += Math.sin(elapsed * 0.7) * 0.03;
          targetLookX = Math.sin(elapsed * 0.65) * 0.16;
          targetLookY = Math.sin(elapsed * 1.1) * 0.08;
        } else if (st === 1) {
          // Search : scrute gauche / droite vivement
          baseYaw = (p.pose === 'front' ? 0.0 : -0.45) + Math.sin(elapsed * 2.1) * 0.56;
          basePitch += Math.sin(elapsed * 3.0) * 0.12;
          baseRoll += Math.sin(elapsed * 2.1) * 0.09;
          targetLookX = Math.sin(elapsed * 2.1 + 0.35) * 0.82;
          targetLookY = Math.cos(elapsed * 1.6) * 0.28;
          flex = 1.25;
        } else if (st === 2) {
          // Working : inclinaison alerte & vitesse élevée
          baseYaw = (p.pose === 'front' ? 0.0 : -1.02) + Math.sin(elapsed * 2.8) * 0.16;
          basePitch += -0.06 + Math.sin(elapsed * 4.4) * 0.06;
          baseRoll += -0.09 + Math.sin(elapsed * 2.8) * 0.04;
          targetLookX = Math.sin(elapsed * 2.8) * 0.22;
          flex = 1.9;
        } else if (st === 3) {
          // Error : léger secouement d'alerte
          baseYaw = (p.pose === 'front' ? 0.0 : -0.40) + Math.sin(elapsed * 9.0) * 0.12;
          basePitch += -0.06;
          baseRoll += Math.sin(elapsed * 5.0) * 0.08;
          targetLookX = Math.sin(elapsed * 9.0) * 0.35;
          flex = 1.5;
        }
      }

      // Suivi de souris doux (amplitude limitée en 3/4 pour toujours garder les 3 pointes lisibles)
      if (p.followCursor && anim.hasPointer && p.pose !== 'orbit' && p.yawOffset === null) {
        const maxYawPull = p.pose === 'front' ? 0.44 : 0.24;
        baseYaw += anim.pointerX * maxYawPull;
        basePitch += anim.pointerY * 0.24;
        targetLookX += anim.pointerX * 0.72;
        targetLookY += anim.pointerY * 0.56;
      }

      // Clignements naturels
      blinkTimer -= dt;
      if (blinkTimer <= 0 && !reduceMotion) {
        blinkPhase = 1.0;
        blinkTimer = st === 1 ? 1.8 + Math.random() * 1.6 : 2.6 + Math.random() * 2.8;
      }
      if (blinkPhase > 0) {
        blinkPhase = Math.max(0, blinkPhase - dt * 5.4);
      }
      const blink = Math.sin(blinkPhase * Math.PI);

      // Lissage temporel
      const k = 1 - Math.exp(-9.0 * dt);
      const ck = 1 - Math.exp(-7.0 * dt);
      curYaw += (baseYaw - curYaw) * k;
      curPitch += (basePitch - curPitch) * k;
      curRoll += (baseRoll - curRoll) * k;
      curLookX += (Math.max(-1, Math.min(1, targetLookX)) - curLookX) * k;
      curLookY += (Math.max(-1, Math.min(1, targetLookY)) - curLookY) * k;
      curGlow += ((p.glow ? 1.0 : 0.0) - curGlow) * ck;

      lerpVec3(curCore, pal.core, ck);
      lerpVec3(curFinMint, pal.finMint, ck);
      lerpVec3(curRimTop, pal.rimTop, ck);
      lerpVec3(curRimTip, pal.rimTip, ck);
      lerpVec3(curRimBot, pal.rimBot, ck);
      lerpVec3(curChinCyan, pal.chinCyan, ck);
      lerpVec3(curEye, pal.eye, ck);
      lerpVec3(curGlowCol, pal.glow, ck);
      lerpVec3(curGlowCol2, pal.glow2, ck);
      lerpVec3(curFillTint, pal.fillTint, ck);
      curBodyMix += (pal.bodyMix - curBodyMix) * ck;

      // Léger squash & stretch pendant le spin
      const spinBounce = 1.0 + Math.min(Math.abs(anim.spinVel) * 0.008, 0.12);
      const floatScale = popScale * spinBounce;

      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.uniform2f(locs.res, canvas.width, canvas.height);
      gl.uniform1f(locs.time, elapsed);
      gl.uniform1f(locs.yaw, curYaw + anim.spinAngle);
      gl.uniform1f(locs.pitch, curPitch);
      gl.uniform1f(locs.roll, curRoll);
      gl.uniform1f(locs.scale, floatScale);
      gl.uniform1f(locs.blink, blink);
      gl.uniform2f(locs.look, curLookX, curLookY);
      gl.uniform1f(locs.spinVel, Math.max(-1.2, Math.min(1.2, anim.spinVel * 0.08)));
      gl.uniform1f(locs.state, st);
      gl.uniform1f(locs.shape, sh);
      gl.uniform1f(locs.glow, curGlow);
      gl.uniform1f(locs.flex, flex);
      gl.uniform1f(locs.bodyMix, curBodyMix);
      gl.uniform1f(locs.showMouth, p.showMouth ? 1.0 : 0.0);

      gl.uniform3fv(locs.core, curCore);
      gl.uniform3fv(locs.finMint, curFinMint);
      gl.uniform3fv(locs.rimTop, curRimTop);
      gl.uniform3fv(locs.rimTip, curRimTip);
      gl.uniform3fv(locs.rimBot, curRimBot);
      gl.uniform3fv(locs.chinCyan, curChinCyan);
      gl.uniform3fv(locs.eye, curEye);
      gl.uniform3fv(locs.glowCol, curGlowCol);
      gl.uniform3fv(locs.glowCol2, curGlowCol2);
      gl.uniform3fv(locs.fillTint, curFillTint);

      gl.drawArrays(gl.TRIANGLES, 0, 3);
      rafId = requestAnimationFrame(frame);
    };

    rafId = requestAnimationFrame(frame);

    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerleave', onPointerLeave);
      canvas.removeEventListener('webglcontextlost', onContextLost);
      gl.deleteVertexArray(vao);
      gl.deleteProgram(program);
      gl.deleteShader(vs);
      gl.deleteShader(fs);
    };
  }, []);

  const handleClick = (e) => {
    animRef.current.spinVel += 13.5;
    if (onClick) onClick(e);
  };

  const dimStyle = {
    width: typeof size === 'number' ? `${size}px` : size,
    height: typeof size === 'number' ? `${size}px` : size,
    ...style,
  };

  if (webglFailed) {
    return (
      <button
        type="button"
        onClick={handleClick}
        aria-label={ariaLabel}
        className={`relative inline-flex items-center justify-center bg-transparent border-0 p-0 cursor-pointer ${className}`}
        style={dimStyle}
      >
        <img
          src={fallbackMascot}
          alt=""
          draggable="false"
          className="w-full h-full object-contain select-none"
        />
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={handleClick}
      aria-label={ariaLabel}
      className={`relative inline-flex items-center justify-center bg-transparent border-0 p-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2ee0cc]/60 rounded-full ${className}`}
      style={dimStyle}
    >
      <canvas
        ref={canvasRef}
        className="w-full h-full block pointer-events-none"
        aria-hidden="true"
      />
    </button>
  );
}
