import bodyUrl from '../assets/mascot/body.webp';

/*
 * Rendu de la mascotte à partir de l'illustration d'origine (body.webp : le corps sans les yeux).
 * Un seul contexte WebGL, partagé par toutes les mascottes affichées, déforme l'image et dessine les yeux ;
 * le résultat est copié dans le canvas 2D de chaque instance. Les coordonnées sont celles de l'illustration
 * (1536 × 1024), dont la texture est un carré de 1030 px de côté.
 */

/** Le canvas dépasse son emplacement pour que les mèches et l'inclinaison ne soient jamais coupées. */
export const CANVAS_BLEED = 1.24;

const TEXTURE = { x: 221, y: 3, size: 1030 };
const VIEW = { x: 736, y: 518, size: TEXTURE.size * CANVAS_BLEED };
const HEAD = { x: 880, y: 556, radius: 312 };
const EYES = [
  { x: 919.3, y: 567, rx: 51.2, ry: 88, tilt: 0.268 },
  { x: 1086.9, y: 561.9, rx: 38.9, ry: 82.3, tilt: 0.186 },
];

const VERTEX = `#version 300 es
in vec2 corner;
out vec2 uv;
void main() {
  uv = vec2(corner.x, -corner.y) * 0.5;
  gl_Position = vec4(corner, 0.0, 1.0);
}`;

const FRAGMENT = `#version 300 es
precision highp float;
in vec2 uv;
out vec4 color;
uniform sampler2D body;
uniform vec2 look;    // direction du regard, -1..1
uniform vec2 lag;     // retard des mèches, en pixels d'illustration
uniform vec2 shift;   // déplacement du corps
uniform float tilt;
uniform float wave;   // phase de l'ondulation
uniform float sway;   // amplitude de l'ondulation
uniform float light;  // reflet côté curseur, 0..1
uniform float pulse;  // énergie qui file dans les mèches, 0..1
uniform float alert;  // teinte corail, 0..1
uniform float smile;
uniform vec4 eyes[2];     // centre, demi-axes
uniform vec2 eyeTilt;

const vec2 HEAD = vec2(${HEAD.x}.0, ${HEAD.y}.0);
const float RADIUS = ${HEAD.radius}.0;

vec3 toHsv(vec3 c) {
  vec4 k = vec4(0.0, -1.0 / 3.0, 2.0 / 3.0, -1.0);
  vec4 p = mix(vec4(c.bg, k.wz), vec4(c.gb, k.xy), step(c.b, c.g));
  vec4 q = mix(vec4(p.xyw, c.r), vec4(c.r, p.yzx), step(p.x, c.r));
  float d = q.x - min(q.w, q.y);
  return vec3(abs(q.z + (q.w - q.y) / (6.0 * d + 1e-5)), d / (q.x + 1e-5), q.x);
}

vec3 toRgb(vec3 c) {
  vec3 p = abs(fract(c.xxx + vec3(1.0, 2.0 / 3.0, 1.0 / 3.0)) * 6.0 - 3.0);
  return c.z * mix(vec3(1.0), clamp(p - 1.0, 0.0, 1.0), c.y);
}

// Distance approchée au bord de l'ellipse, en pixels d'illustration.
float ellipse(vec2 p, vec2 r) {
  float k = length(p / r);
  return k * (k - 1.0) / max(length(p / (r * r)), 1e-5);
}

void main() {
  vec2 p = uv * ${VIEW.size.toFixed(1)} + vec2(${VIEW.x}.0, ${VIEW.y}.0);
  float px = ${VIEW.size.toFixed(1)} * fwidth(uv.x);

  // Inclinaison autour de la tête.
  float c = cos(tilt), s = sin(tilt);
  vec2 q = p - shift - HEAD;
  q = vec2(c * q.x + s * q.y, -s * q.x + c * q.y) + HEAD;
  vec2 head = q;

  // Mèches souples : immobiles à la racine, libres à la pointe.
  float free = clamp((790.0 - q.x) / 500.0, 0.0, 1.15);
  free *= free;
  q -= free * (lag + vec2(0.35, 1.0) * sway * sin(wave + free * 2.4 - q.y * 0.006));

  // Volume : le centre du corps glisse avec le regard, le contour reste en place.
  vec2 r = (q - HEAD) / RADIUS;
  float dome = clamp(1.0 - dot(r, r), 0.0, 1.0);
  q -= look * vec2(46.0, 34.0) * dome;

  vec4 tex = texture(body, (q - vec2(${TEXTURE.x}.0, ${TEXTURE.y}.0)) / ${TEXTURE.size}.0, -0.5);
  float alpha = tex.a;
  vec3 rgb = tex.rgb / max(alpha, 1e-3);

  // Lumière : le liseré existant s'intensifie du côté du curseur.
  float value = max(rgb.r, max(rgb.g, rgb.b));
  float facing = dot(normalize(r + 1e-4), look);
  rgb *= 1.0 + light * (facing > 0.0 ? 0.2 : 0.07) * facing * smoothstep(0.1, 0.8, value);

  // Impulsion lumineuse qui remonte vers la pointe des mèches.
  float band = exp(-pow((fract(wave * 0.11) * 1100.0 - 150.0 - (950.0 - q.x)) / 85.0, 2.0));
  rgb += pulse * band * rgb * 0.75;

  vec3 hsv = toHsv(clamp(rgb, 0.0, 1.0));
  hsv.x = fract(1.03 - (hsv.x - 0.44) * 0.36);
  hsv.y *= 0.86;
  rgb = mix(rgb, toRgb(hsv), alert);

  for (int i = 0; i < 2; i++) {
    vec2 e = head - eyes[i].xy;
    float a = i == 0 ? eyeTilt.x : eyeTilt.y;
    float ec = cos(a), es = sin(a);
    e = vec2(ec * e.x + es * e.y, -es * e.x + ec * e.y);
    float d = ellipse(e, eyes[i].zw);
    // Sourire : une seconde ellipse creuse l'œil par le bas.
    vec2 bite = vec2(eyes[i].z * 1.25, eyes[i].w);
    d = max(d, -ellipse(e - vec2(0.0, eyes[i].w * mix(2.3, 0.62, smile)), bite));
    rgb = mix(rgb, vec3(1.0), smoothstep(px * 0.7, -px * 0.7, d));
  }

  color = vec4(clamp(rgb, 0.0, 1.0) * alpha, alpha);
}`;

const UNIFORMS = [
  'look', 'lag', 'shift', 'tilt', 'wave', 'sway', 'light', 'pulse', 'alert', 'smile', 'eyes', 'eyeTilt',
];

let image = null;
let gpu; // undefined : pas encore essayé, null : indisponible
const waiting = new Set();

/** Appelle `callback` quand l'illustration est prête ; renvoie de quoi annuler. */
export function onMascotReady(callback) {
  if (image?.complete && image.naturalWidth) {
    callback();
    return () => {};
  }
  waiting.add(callback);
  if (!image) {
    image = new Image();
    image.onload = () => {
      waiting.forEach((ready) => ready());
      waiting.clear();
    };
    image.src = bodyUrl;
  }
  return () => waiting.delete(callback);
}

function setupGpu(canvas) {
  const gl = canvas.getContext('webgl2', { antialias: false, depth: false, powerPreference: 'low-power' });
  if (!gl) return null;
  const program = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.bindAttribLocation(program, 0, 'corner');
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    if (!gl.isContextLost()) console.warn('Mascotte : shader refusé', gl.getProgramInfoLog(program));
    return null;
  }
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

  const at = Object.fromEntries(UNIFORMS.map((name) => [name, gl.getUniformLocation(program, name)]));
  return { gl, canvas, at };
}

function getGpu() {
  if (gpu !== undefined) return gpu;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  canvas.addEventListener('webglcontextlost', (event) => {
    event.preventDefault();
    gpu = null;
  });
  canvas.addEventListener('webglcontextrestored', () => {
    gpu = setupGpu(canvas);
  });
  gpu = setupGpu(canvas);
  return gpu;
}

/** Place les yeux sur la sphère de la tête : ils se rapprochent et s'affinent quand elle tourne. */
function placeEyes({ look, open }) {
  return EYES.map((eye) => {
    const yaw = Math.asin((eye.x - HEAD.x) / HEAD.radius);
    const pitch = Math.asin((eye.y - HEAD.y) / HEAD.radius);
    const turned = yaw + look[0] * 0.3;
    const raised = pitch + look[1] * 0.3;
    return {
      x: HEAD.x + Math.sin(turned) * HEAD.radius,
      y: HEAD.y + Math.sin(raised) * HEAD.radius,
      rx: (eye.rx * Math.cos(turned)) / Math.cos(yaw),
      ry: ((eye.ry * Math.cos(raised)) / Math.cos(pitch)) * Math.max(0.06, open),
      tilt: eye.tilt,
    };
  });
}

/** Sans WebGL : l'illustration et des yeux qui suivent le curseur, sans déformation. */
function drawFlat(ctx, size, pose, eyes) {
  const scale = size / VIEW.size;
  ctx.save();
  ctx.translate(size / 2, size / 2);
  ctx.scale(scale, scale);
  ctx.translate(HEAD.x - VIEW.x + pose.shift[0], HEAD.y - VIEW.y + pose.shift[1]);
  ctx.rotate(pose.tilt);
  ctx.translate(-HEAD.x, -HEAD.y);
  if (pose.alert > 0.5) ctx.filter = 'hue-rotate(190deg)';
  ctx.drawImage(image, TEXTURE.x, TEXTURE.y, TEXTURE.size, TEXTURE.size);
  ctx.filter = 'none';
  ctx.fillStyle = '#fff';
  eyes.forEach((eye, i) => {
    ctx.beginPath();
    ctx.ellipse(eye.x, eye.y, eye.rx, eye.ry, eye.tilt + pose.frown * (i ? -1 : 1), 0, Math.PI * 2);
    ctx.fill();
  });
  ctx.restore();
}

/** Dessine une pose dans un canvas 2D carré. */
export function drawMascot(target, pose) {
  if (!image?.naturalWidth) return;
  const size = target.width;
  const ctx = target.getContext('2d');
  const eyes = placeEyes(pose);
  ctx.clearRect(0, 0, size, size);

  const renderer = getGpu();
  if (!renderer) {
    drawFlat(ctx, size, pose, eyes);
    return;
  }

  // Les petites tailles sont calculées en double puis réduites, pour garder un contour net.
  const { gl, canvas, at } = renderer;
  const side = size < 160 ? size * 2 : size;
  if (canvas.width < side) canvas.width = canvas.height = side;
  gl.viewport(0, 0, side, side);
  gl.uniform2fv(at.look, pose.look);
  gl.uniform2fv(at.lag, pose.lag);
  gl.uniform2fv(at.shift, pose.shift);
  for (const name of ['tilt', 'wave', 'sway', 'light', 'pulse', 'alert', 'smile']) {
    gl.uniform1f(at[name], pose[name]);
  }
  gl.uniform4fv(at.eyes, eyes.flatMap((eye) => [eye.x, eye.y, eye.rx, eye.ry]));
  gl.uniform2f(at.eyeTilt, eyes[0].tilt + pose.frown, eyes[1].tilt - pose.frown);
  gl.drawArrays(gl.TRIANGLES, 0, 3);

  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(canvas, 0, canvas.height - side, side, side, 0, 0, size, size);
}
