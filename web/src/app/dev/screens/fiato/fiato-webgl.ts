import type { Form, ItemId, Mood } from "./fiato-model";

// Fiato è fatto di ellissoidi istanziati. Occhi con palpebre vere; bocca, guance e
// pancia sono dipinte sul corpo nello shader, così restano morbide a ogni espressione.

const VERTEX = `#version 300 es
layout(location = 0) in vec3 sphere;
layout(location = 1) in vec3 center;
layout(location = 2) in vec3 size;
layout(location = 3) in vec4 paint;  // rgb, tipo (+20 = fermo, non segue lo sguardo)
layout(location = 4) in vec4 extra;  // angolo, punta, a, b
uniform vec3 view;                   // yaw, roll, aspect
uniform vec3 shape;                  // pera, vita, perno del rollio
uniform float zoom;                  // avvicina tenendo fermo il pavimento
out vec3 normal;
out vec4 material;
out vec3 local;
out vec3 face;
out vec2 data;
vec2 rotate(vec2 p, float a) { return mat2(cos(a), sin(a), -sin(a), cos(a)) * p; }
void main() {
  float kind = mod(paint.a, 20.0);
  bool fixedThing = paint.a >= 20.0;
  float tip = max(sphere.y, 0.0);
  float point = 1.0 - extra.y * tip;
  vec3 p = sphere * size * vec3(point, 1.0, point);
  vec3 n = sphere / size;
  n.y += extra.y * step(0.0, sphere.y) * (1.0 - sphere.y * sphere.y) / size.y;
  if (kind == 6.0) {
    float y = sphere.y;
    float waistBell = exp(-14.0 * (y - 0.14) * (y - 0.14));
    float r = 1.0 - shape.x * y - shape.y * waistBell;
    float dr = -shape.x + shape.y * waistBell * 28.0 * (y - 0.14);
    p = sphere * size * vec3(r, 1.0, r);
    n = vec3(sphere.x / (size.x * r), (sphere.y - (sphere.x * sphere.x + sphere.z * sphere.z) * dr / r) / size.y,
      sphere.z / (size.z * r));
  }
  face = p;
  p.xy = rotate(p.xy, extra.x);
  n.xy = rotate(n.xy, extra.x);
  p += center;
  if (!fixedThing) {
    p.xz = rotate(p.xz, view.x);
    n.xz = rotate(n.xz, view.x);
    p.y -= shape.z;
    p.xy = rotate(p.xy, view.y);
    n.xy = rotate(n.xy, view.y);
    p.y += shape.z;
  }
  p.yz = rotate(p.yz, 0.07);
  n.yz = rotate(n.yz, 0.07);
  vec2 framed = vec2(p.x * zoom, (p.y + 1.52) * zoom - 1.52);
  gl_Position = vec4(framed.x / (1.76 * max(1.0, view.z)), framed.y / (1.76 * max(1.0, 1.0 / view.z)), -p.z * 0.2, 1.0);
  normal = normalize(n);
  material = vec4(paint.rgb, kind);
  local = sphere;
  data = extra.zw;
}`;

const FRAGMENT = `#version 300 es
precision highp float;
in vec3 normal;
in vec4 material;
in vec3 local;
in vec3 face;
in vec2 data;
out vec4 color;
uniform vec4 mouth;    // larghezza, curva, apertura, onda
uniform vec4 cheeks;   // altezza bocca, distanza guance, altezza guance, rossore
uniform vec4 belly;    // colore, forza
uniform vec3 bellyBox; // altezza, larghezza, altezza
uniform vec3 rimColor;
uniform vec3 tone;     // spento, buio, brillio

vec3 velvet(vec3 base, vec3 n, float rim) {
  vec3 light = normalize(vec3(-0.45, 0.72, 0.66));
  float wrap = clamp((dot(n, light) + 0.85) / 1.85, 0.0, 1.0);
  vec3 shade = base * vec3(0.76, 0.58, 0.62);
  vec3 lit = min(base * vec3(1.10, 1.07, 1.03) + vec3(0.055, 0.035, 0.02), vec3(1.0));
  vec3 c = mix(shade, lit, smoothstep(0.08, 0.98, wrap));
  float edge = pow(1.0 - clamp(n.z, 0.0, 1.0), 2.4);
  float side = clamp(dot(n.xy, normalize(vec2(0.55, 0.85))) * 0.6 + 0.55, 0.0, 1.0);
  c = mix(c, rimColor, edge * side * rim);
  c += base * vec3(0.14, 0.07, 0.03) * max(-n.y, 0.0);
  return c;
}

vec3 finish(vec3 c) {
  float grey = dot(c, vec3(0.30, 0.58, 0.12));
  c = mix(c, vec3(grey), tone.x);
  return c * mix(vec3(1.0), vec3(0.70, 0.71, 0.90), tone.y);
}

void main() {
  float kind = material.a;
  if (kind == 5.0) {
    float fade = 1.0 - smoothstep(0.15, 1.0, length(local.xz));
    color = vec4(material.rgb, fade * fade * data.x);
    return;
  }
  vec3 n = normalize(normal);
  vec3 base = material.rgb;
  if (kind == 2.0) { color = vec4(finish(base), 1.0); return; }
  if (kind == 1.0) {
    float d = dot(n, normalize(vec3(-0.45, 0.72, 0.66))) * 0.5 + 0.5;
    color = vec4(finish(base * mix(0.84, 1.07, d)), 1.0);
    return;
  }
  if (kind == 3.0 || kind == 4.0) {
    // Palpebra: una calotta di pelo che scende (3) o sale (4) sull'occhio.
    if (local.z < -0.1) discard;
    float line = data.x + data.y * (local.x * local.x - 0.42);
    float past = kind == 3.0 ? local.y - line : line - local.y;
    if (past < 0.0) discard;
    vec3 soft = normalize(mix(n, vec3(-0.08, 0.22, 0.97), 0.72));
    vec3 skin = velvet(base, soft, 0.0) + vec3(0.07, 0.045, 0.02) * 0.6;
    float lash = 1.0 - smoothstep(0.07, 0.13, past);
    color = vec4(finish(mix(skin, vec3(0.30, 0.13, 0.11), lash)), 1.0);
    return;
  }
  if (kind == 9.0) {
    if (local.y < -0.04) discard;
    float fold = smoothstep(data.x - 0.025, data.x + 0.025, local.y);
    float stripe = smoothstep(0.55, 0.75, sin(atan(local.x, local.z) * 11.0)) * 0.10;
    base = mix(base * (1.0 + stripe), vec3(0.97, 0.91, 0.80), fold);
    color = vec4(finish(velvet(base, n, 0.35)), 1.0);
    return;
  }
  if (kind == 8.0) {
    vec3 c = velvet(base, n, 0.5);
    c += vec3(1.0, 0.95, 0.75) * pow(max(dot(n, normalize(vec3(-0.3, 0.5, 0.8))), 0.0), 18.0) * 0.6;
    color = vec4(finish(c), 1.0);
    return;
  }
  float grain = fract(sin(dot(floor(face * 62.0), vec3(12.98, 78.23, 37.72))) * 43758.5453) - 0.5;
  if (kind == 6.0 && face.z > 0.0) {
    float b = length((face.xy - vec2(0.0, bellyBox.x)) / bellyBox.yz);
    base = mix(base, belly.rgb, belly.a * (1.0 - smoothstep(0.55, 1.08, b)));
    for (float s = -1.0; s <= 1.0; s += 2.0) {
      float c = length((face.xy - vec2(s * cheeks.y, cheeks.z)) / vec2(0.23, 0.145));
      base = mix(base, vec3(0.98, 0.40, 0.38), cheeks.w * (1.0 - smoothstep(0.15, 1.15, c)));
    }
  }
  vec3 lit = velvet(base, n, kind == 7.0 ? 0.28 : 0.62) * (1.0 + grain * 0.045);
  // Alone chiaro sulla fronte: luce diffusa, non riflesso di plastica.
  lit += vec3(0.07, 0.045, 0.02) * pow(max(dot(n, normalize(vec3(-0.35, 0.6, 0.72))), 0.0), 3.0);
  if (kind == 6.0 && face.z > 0.0) {
    vec2 q = face.xy - vec2(0.0, cheeks.x);
    float w = mouth.x;
    float u = clamp(q.x / w, -1.0, 1.0);
    float top = mouth.y * 0.13 * (u * u - 0.45) + mouth.w * sin(q.x * 34.0) * 0.022;
    float bottom = top - mouth.z * 0.27 * sqrt(max(1.0 - u * u, 0.0));
    float stroke = length(vec2(max(abs(q.x) - w, 0.0), q.y - top)) - 0.024;
    float hole = max(max(q.y - top, bottom - q.y), abs(q.x) - w);
    float d = min(stroke, hole);
    float aa = max(fwidth(d), 0.004);
    float inMouth = 1.0 - smoothstep(-aa, aa, d);
    vec3 inside = vec3(0.34, 0.11, 0.11);
    float tongue = length((q - vec2(0.0, bottom + mouth.z * 0.035)) / vec2(w * 0.62, max(mouth.z * 0.11, 0.001)));
    if (hole < -0.012 && mouth.z > 0.25) inside = mix(vec3(0.93, 0.42, 0.45), inside, smoothstep(0.85, 1.05, tongue));
    lit = mix(lit, inside, inMouth);
  }
  color = vec4(finish(lit), 1.0);
}`;

type Color = readonly [number, number, number];

const INK: Color = [0.27, 0.13, 0.11];
const WHITE: Color = [1.0, 0.97, 0.92];
const IRIS: Color = [0.34, 0.23, 0.22];
const PUPIL: Color = [0.10, 0.07, 0.09];
const CREAM: Color = [0.99, 0.94, 0.83];
const NAVY: Color = [0.19, 0.31, 0.44];
const RED: Color = [0.87, 0.29, 0.24];
const GOLD: Color = [1.0, 0.77, 0.24];
const SKY: Color = [0.40, 0.70, 0.93];
const LEAF: Color = [0.38, 0.66, 0.33];
const TERRA: Color = [0.79, 0.44, 0.30];
const WOOD: Color = [0.55, 0.38, 0.27];
const SHADOW: Color = [0.25, 0.14, 0.10];
const PINK: Color = [0.98, 0.62, 0.66];
const TONGUE: Color = [0.93, 0.42, 0.45];
const SWEAT: Color = [0.56, 0.81, 0.98];
const ZED: Color = [0.55, 0.57, 0.86];
const BLANKET: Color = [0.55, 0.52, 0.80];
const WOOL: Color = [0.96, 0.89, 0.77];
const SCARF: Color = [0.98, 0.80, 0.45];
const STRAW: Color = [0.94, 0.78, 0.42];
const PAPER: Color = [1.0, 0.83, 0.28];
const PLATE: Color = [0.93, 0.94, 0.96];
const CONFETTI = [GOLD, LEAF, SKY, RED, PINK] as const;

type Coat = { skin: Color; belly: Color; rim: Color; inner: Color; feet: Color };

const COATS: Record<Form | "base", Coat> = {
  base: { skin: [0.95, 0.62, 0.38], belly: [1.0, 0.85, 0.64], rim: [1.0, 0.88, 0.66], inner: PINK, feet: [0.24, 0.50, 0.52] },
  cometa: { skin: [1.0, 0.74, 0.22], belly: [1.0, 0.95, 0.72], rim: [0.78, 0.62, 1.0], inner: [1.0, 0.93, 0.55], feet: [0.40, 0.33, 0.70] },
  scatto: { skin: [0.16, 0.66, 0.62], belly: [0.76, 0.95, 0.84], rim: [0.80, 1.0, 0.72], inner: [0.99, 0.66, 0.42], feet: [0.93, 0.35, 0.27] },
  luna: { skin: [0.57, 0.61, 0.92], belly: [0.87, 0.87, 1.0], rim: [0.88, 0.90, 1.0], inner: [0.92, 0.70, 0.90], feet: [0.33, 0.33, 0.60] },
  pomo: { skin: [0.91, 0.34, 0.40], belly: [1.0, 0.77, 0.68], rim: [1.0, 0.78, 0.66], inner: [1.0, 0.72, 0.70], feet: [0.33, 0.52, 0.30] },
  patata: { skin: [0.71, 0.60, 0.40], belly: [0.88, 0.79, 0.57], rim: [0.96, 0.90, 0.68], inner: [0.82, 0.62, 0.52], feet: [0.72, 0.50, 0.56] },
};

type Build = {
  w: number; h: number; d: number; legs: number; pear: number; waist: number;
  eye: number; gap: number; eyeY: number; mouthY: number; arm: number; foot: number; scale: number; belly: number;
};

/** Quattro età: cambiano le proporzioni, non solo la taglia. */
const STAGE_BUILD: Build[] = [
  { w: 0.93, h: 0.82, d: 0.86, legs: 0, pear: 0.07, waist: 0, eye: 1.20, gap: 0.37, eyeY: 0.05, mouthY: -0.36, arm: 0.55, foot: 0.70, scale: 0.80, belly: 0 },
  { w: 0.96, h: 0.94, d: 0.90, legs: 0.05, pear: 0.10, waist: 0, eye: 1.06, gap: 0.355, eyeY: 0.18, mouthY: -0.27, arm: 0.80, foot: 0.86, scale: 0.86, belly: 0.45 },
  { w: 0.91, h: 1.07, d: 0.86, legs: 0.22, pear: 0.13, waist: 0.05, eye: 0.93, gap: 0.33, eyeY: 0.34, mouthY: -0.06, arm: 1.05, foot: 0.98, scale: 0.90, belly: 0.75 },
  { w: 0.93, h: 1.19, d: 0.86, legs: 0.38, pear: 0.16, waist: 0.13, eye: 0.85, gap: 0.315, eyeY: 0.50, mouthY: 0.14, arm: 1.25, foot: 1.08, scale: 0.90, belly: 0.9 },
];

const FORM_BUILD: Record<Form, Partial<Build>> = {
  cometa: { w: 0.95, h: 1.10, legs: 0.30, pear: 0.10, waist: 0.10, eye: 0.95 },
  scatto: { w: 0.74, h: 1.10, d: 0.72, legs: 0.60, pear: -0.04, waist: 0.12, eye: 0.82, gap: 0.28, arm: 1.3, foot: 1.12, scale: 0.86, eyeY: 0.44, mouthY: 0.08 },
  luna: { w: 0.97, h: 1.08, legs: 0.08, pear: 0.25, waist: 0.06, eye: 0.92, eyeY: 0.35, mouthY: -0.04, arm: 0.95 },
  pomo: { w: 1.17, h: 1.03, d: 1.0, legs: 0.14, pear: 0.02, waist: 0, eye: 0.92, gap: 0.38, eyeY: 0.28, mouthY: -0.14 },
  patata: { w: 1.30, h: 0.86, d: 1.0, legs: 0, pear: 0.24, waist: 0, eye: 0.74, gap: 0.42, eyeY: 0.14, mouthY: -0.22, arm: 0.75, foot: 0.95, scale: 0.90, belly: 0.9 },
};

type Pose = {
  open: number; happy: number; arc: number; smile: number; mouth: number; wavy: number; slouch: number; tilt: number;
  run: number; chew: number; arms: number; joy: number; wave: number; sit: number; hold: number; down: number;
  sweat: number; zzz: number; night: number; blanket: number; plate: number; dim: number; blush: number; brow: number;
};

const NEUTRAL: Pose = {
  open: 1, happy: 0, arc: 0, smile: 0.7, mouth: 0, wavy: 0, slouch: 0, tilt: 0, run: 0, chew: 0, arms: 0, joy: 0,
  wave: 0, sit: 0, hold: 0, down: 0, sweat: 0, zzz: 0, night: 0, blanket: 0, plate: 0, dim: 0, blush: 0.42, brow: 0,
};

const POSES: Record<Mood, Partial<Pose>> = {
  sveglio: {},
  contento: { open: 0.94, happy: 0.55, smile: 1.25, mouth: 0.28, blush: 0.72 },
  mangia: { open: 0.8, happy: 0.5, smile: 0.8, chew: 1, hold: 1, blush: 0.8 },
  corre: { smile: 1, mouth: 0.6, run: 1, tilt: -0.08, arms: 0.3, brow: 0.3 },
  festa: { open: 0.9, happy: 0.8, smile: 1.35, mouth: 1, arms: 1, joy: 1, blush: 0.9, brow: 0.6 },
  stanco: { open: 0.40, smile: -0.55, mouth: 0.5, slouch: 0.15, tilt: 0.09, sweat: 1, brow: -1, blush: 0.62, arms: -0.12 },
  dorme: { open: 0, arc: 1, smile: 0.55, slouch: 0.09, tilt: 0.19, zzz: 1, night: 1, dim: 0.35, blush: 0.55 },
  affamato: { open: 1, smile: -0.35, mouth: 0.22, wavy: 1, hold: 0.85, down: 1, plate: 1, brow: -0.9, tilt: 0.04, blush: 0.2 },
  pigro: { open: 0.50, smile: 0.1, sit: 1, slouch: 0.07, brow: -0.35, blush: 0.3, tilt: -0.05 },
  letargo: { open: 0, arc: 0.6, smile: 0.25, slouch: 0.20, sit: 1, tilt: 0.24, zzz: 1.5, night: 1, blanket: 1, dim: 0.8, blush: 0.3 },
  dolorante: { open: 0.68, smile: -0.45, wavy: 0.5, slouch: 0.07, tilt: -0.12, brow: -1, blush: 0.25 },
  malato: { open: 0.52, smile: -0.25, slouch: 0.09, blanket: 1, sit: 0.7, brow: -0.6, blush: 0.9, tilt: 0.08 },
  vacanza: { open: 0.9, happy: 0.4, smile: 1.15, mouth: 0.2, blush: 0.6, tilt: -0.06 },
  pausa: { open: 0.85, smile: 0.45, sit: 0.75, blush: 0.35 },
};

export type Look = {
  mood: Mood;
  stage: number;
  form: Form | null;
  items: ItemId[];
  /** 0 trascurato → 1 curato: colore e ciuffo lo raccontano. */
  vitality: number;
  /** Inquadratura più vicina per i piccoli; 1 nei fogli di confronto. */
  zoom?: number;
  /** Disegna solo questo oggetto, per le miniature del negozio. */
  only?: ItemId;
};

export type SceneFrame = { look: Look; x: number; y: number; tap: number; time: number; dt: number; still: boolean };

function sphereGeometry(segments: number, rings: number, base = 0) {
  const vertices: number[] = [];
  const indices: number[] = [];
  for (let row = 0; row <= rings; row++) {
    const polar = row / rings * Math.PI;
    for (let col = 0; col <= segments; col++) {
      const azimuth = col / segments * Math.PI * 2;
      vertices.push(Math.sin(polar) * Math.cos(azimuth), Math.cos(polar), Math.sin(polar) * Math.sin(azimuth));
      if (row === rings || col === segments) continue;
      const i = base + row * (segments + 1) + col;
      indices.push(i, i + 1, i + segments + 1, i + 1, i + segments + 2, i + segments + 1);
    }
  }
  return { vertices: new Float32Array(vertices), indices: new Uint16Array(indices) };
}

function shader(gl: WebGL2RenderingContext, type: number, source: string) {
  const object = gl.createShader(type);
  if (!object) throw new Error("Shader WebGL non disponibile");
  gl.shaderSource(object, source);
  gl.compileShader(object);
  if (gl.getShaderParameter(object, gl.COMPILE_STATUS)) return object;
  const reason = gl.getShaderInfoLog(object);
  gl.deleteShader(object);
  throw new Error(reason ?? "Shader WebGL non compilato");
}

const STRIDE = 14;
const MAX = 260;

export function createFiato(canvas: HTMLCanvasElement) {
  const context = canvas.getContext("webgl2", { alpha: true, antialias: true, powerPreference: "low-power" });
  if (!context) return null;
  const gl = context;
  const program = gl.createProgram();
  const geometry = gl.createVertexArray();
  const vertexBuffer = gl.createBuffer();
  const indexBuffer = gl.createBuffer();
  const instanceBuffer = gl.createBuffer();
  const dispose = () => {
    gl.deleteBuffer(instanceBuffer);
    gl.deleteBuffer(vertexBuffer);
    gl.deleteBuffer(indexBuffer);
    gl.deleteVertexArray(geometry);
    gl.deleteProgram(program);
  };
  if (!program || !geometry || !vertexBuffer || !indexBuffer || !instanceBuffer) {
    dispose();
    return null;
  }

  try {
    const vertex = shader(gl, gl.VERTEX_SHADER, VERTEX);
    try {
      const fragment = shader(gl, gl.FRAGMENT_SHADER, FRAGMENT);
      gl.attachShader(program, vertex);
      gl.attachShader(program, fragment);
      gl.deleteShader(fragment);
      gl.linkProgram(program);
    } finally {
      gl.deleteShader(vertex);
    }
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(program) ?? "Programma WebGL non disponibile");
    }
  } catch (error) {
    console.warn("Fiato senza WebGL:", error);
    dispose();
    return null;
  }

  const detail = sphereGeometry(22, 15);
  const dense = sphereGeometry(48, 34, detail.vertices.length / 3);
  const vertices = new Float32Array(detail.vertices.length + dense.vertices.length);
  vertices.set(detail.vertices);
  vertices.set(dense.vertices, detail.vertices.length);
  const indices = new Uint16Array(detail.indices.length + dense.indices.length);
  indices.set(detail.indices);
  indices.set(dense.indices, detail.indices.length);
  const data = new Float32Array(MAX * STRIDE);
  gl.useProgram(program);
  const uniform = (name: string) => gl.getUniformLocation(program, name);
  const U = {
    view: uniform("view"), shape: uniform("shape"), mouth: uniform("mouth"), cheeks: uniform("cheeks"),
    belly: uniform("belly"), bellyBox: uniform("bellyBox"), rim: uniform("rimColor"), tone: uniform("tone"), zoom: uniform("zoom"),
  };
  gl.bindVertexArray(geometry);
  gl.bindBuffer(gl.ARRAY_BUFFER, vertexBuffer);
  gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indexBuffer);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
  gl.bindBuffer(gl.ARRAY_BUFFER, instanceBuffer);
  gl.bufferData(gl.ARRAY_BUFFER, data.byteLength, gl.DYNAMIC_DRAW);
  const attributes = [[1, 3, 0], [2, 3, 3], [3, 4, 6], [4, 4, 10]] as const;
  for (const [location] of attributes) {
    gl.enableVertexAttribArray(location);
    gl.vertexAttribDivisor(location, 1);
  }
  function select(start: number) {
    for (const [location, length, offset] of attributes) {
      gl.vertexAttribPointer(location, length, gl.FLOAT, false, STRIDE * 4, (start * STRIDE + offset) * 4);
    }
  }
  gl.enable(gl.DEPTH_TEST);
  gl.enable(gl.CULL_FACE);
  gl.enable(gl.BLEND);
  gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  gl.clearColor(0, 0, 0, 0);

  const pose: Pose = { ...NEUTRAL };
  const poseKeys = Object.keys(NEUTRAL) as (keyof Pose)[];
  let lookX = 0;
  let lookY = 0;
  let count = 0;
  // Trasformazione del corpo: scala, schiacciamento e altezza da terra.
  let K = 1;
  let squash = 1;
  let stretch = 1;
  let lift = 0;
  const FLOOR = -1.52;

  type Extra = { a?: number; tip?: number; edge?: number; curve?: number; kind?: number };

  /** Ellissoide in coordinate di scena. */
  function raw(x: number, y: number, z: number, sx: number, sy: number, sz: number, color: Color, extra: Extra = {}) {
    if (count >= MAX) return;
    const i = count++ * STRIDE;
    data[i] = x; data[i + 1] = y; data[i + 2] = z;
    data[i + 3] = sx; data[i + 4] = sy; data[i + 5] = sz;
    data[i + 6] = color[0]; data[i + 7] = color[1]; data[i + 8] = color[2];
    data[i + 9] = extra.kind ?? 0;
    data[i + 10] = extra.a ?? 0; data[i + 11] = extra.tip ?? 0; data[i + 12] = extra.edge ?? 0; data[i + 13] = extra.curve ?? 0;
  }

  /** Ellissoide su Fiato: y si misura da terra e segue taglia, respiro e salti. */
  function part(x: number, y: number, z: number, sx: number, sy: number, sz: number, color: Color, extra?: Extra) {
    raw(x * K * stretch, FLOOR + lift + y * K * squash, z * K, sx * K * stretch, sy * K * squash, sz * K, color, extra);
  }

  /** Arredi: fermi sul pavimento. */
  function thing(x: number, y: number, z: number, sx: number, sy: number, sz: number, color: Color, extra: Extra = {}) {
    raw(x, FLOOR + y, z, sx, sy, sz, color, { ...extra, kind: (extra.kind ?? 7) + 20 });
  }

  function furniture(item: ItemId, x: number, scale: number) {
    const t = (dx: number, y: number, z: number, sx: number, sy: number, sz: number, color: Color, extra?: Extra) =>
      thing(x + dx * scale, y * scale, z, sx * scale, sy * scale, sz * scale, color, extra);
    if (item === "plant") {
      t(0, 0.20, -0.3, 0.25, 0.23, 0.25, TERRA);
      t(0, 0.40, -0.3, 0.29, 0.06, 0.29, TERRA);
      t(0, 0.74, -0.3, 0.12, 0.38, 0.07, LEAF, { tip: 0.85 });
      t(-0.17, 0.64, -0.26, 0.11, 0.31, 0.07, LEAF, { tip: 0.85, a: 0.62 });
      t(0.17, 0.62, -0.26, 0.11, 0.30, 0.07, LEAF, { tip: 0.85, a: -0.66 });
    }
    if (item === "lamp") {
      t(0, 0.05, -0.4, 0.24, 0.05, 0.24, WOOD);
      t(0, 0.86, -0.4, 0.035, 0.82, 0.035, WOOD);
      t(0, 1.74, -0.4, 0.34, 0.34, 0.34, SCARF, { tip: 0.55 });
      t(0, 1.50, -0.3, 0.17, 0.09, 0.17, WHITE, { kind: 2 });
    }
    if (item === "ball") {
      t(0, 0.25, 0.45, 0.25, 0.25, 0.25, SKY);
      t(0, 0.25, 0.47, 0.255, 0.075, 0.255, CREAM, { a: 0.5 });
    }
    if (item === "rug") {
      t(0, 0.0, 0, 1.72, 0.035, 1.05, [0.78, 0.36, 0.36]);
      t(0, 0.012, 0, 1.44, 0.035, 0.90, [0.96, 0.82, 0.58]);
      t(0, 0.024, 0, 1.16, 0.035, 0.74, [0.45, 0.60, 0.66]);
    }
  }

  type Head = { top: number; w: number; headY: number };

  function crownOf(item: "cap" | "crown", head: Head) {
    const y = head.top;
    if (item === "cap") {
      part(-0.05, y - 0.08, 0.05, 0.56, 0.32, 0.54, NAVY, { a: 0.07, kind: 7 });
      part(-0.02, y - 0.17, 0.56, 0.42, 0.055, 0.34, RED, { a: 0.07, kind: 7 });
      part(-0.06, y + 0.24, 0.05, 0.07, 0.055, 0.07, RED, { kind: 7 });
      return;
    }
    part(0, y + 0.02, 0.02, 0.46, 0.09, 0.42, PAPER, { kind: 8 });
    for (let i = -2; i <= 2; i++) {
      part(i * 0.19, y + 0.19 - Math.abs(i) * 0.025, 0.32 - Math.abs(i) * 0.08, 0.095, 0.2, 0.06, PAPER, { tip: 1, a: -i * 0.17, kind: 8 });
      part(i * 0.19, y + 0.02, 0.44 - Math.abs(i) * 0.08, 0.036, 0.036, 0.02, i % 2 ? SKY : RED, { kind: 8 });
    }
  }

  /** Il segno di ogni forma sulla testa: si riconosce anche in sagoma. */
  function headpiece(form: Form | null, stage: number, head: Head, coat: Coat, droop: number, time: number) {
    const y = head.top;
    const sway = Math.sin(time * 2.1) * 0.05;
    if (form === null) {
      const d = droop * 1.15;
      if (stage === 1) {
        part(0.02 + d * 0.1, y + 0.10 - d * 0.07, 0.15, 0.085, 0.20, 0.08, coat.skin, { tip: 0.75, a: -0.55 - d + sway });
        return;
      }
      part(-0.02, y + 0.14 - d * 0.08, 0.1, 0.11, 0.26, 0.09, coat.skin, { tip: 0.8, a: -0.15 - d + sway });
      part(0.17, y + 0.07 - d * 0.08, 0.1, 0.09, 0.20, 0.08, coat.skin, { tip: 0.8, a: -0.75 - d * 0.6 + sway });
      if (stage >= 3) part(-0.20, y + 0.06 - d * 0.06, 0.1, 0.085, 0.19, 0.08, coat.skin, { tip: 0.8, a: 0.62 + d + sway });
      if (stage === 4) part(0.07, y + 0.22 - d * 0.1, 0.02, 0.085, 0.27, 0.08, coat.skin, { tip: 0.8, a: 0.22 - d + sway });
      return;
    }
    if (form === "cometa") {
      part(0, y + 0.30, 0.16, 0.27, 0.27, 0.11, coat.inner, { kind: 8 });
      for (let i = 0; i < 5; i++) {
        const a = i * Math.PI * 2 / 5 + sway;
        part(-Math.sin(a) * 0.32, y + 0.30 + Math.cos(a) * 0.32, 0.14, 0.14, 0.27, 0.08, coat.inner, { tip: 1, a, kind: 8 });
      }
      for (const side of [-1, 1]) part(side * head.w * 0.72, y - 0.20, 0, 0.15, 0.40, 0.11, coat.skin, { tip: 0.9, a: -side * 0.85 });
    }
    if (form === "scatto") {
      for (const side of [-1, 1]) {
        part(side * head.w * 0.56, y + 0.22, -0.05, 0.24, 0.55, 0.13, coat.skin, { tip: 0.92, a: -side * 0.30 + sway * side });
        part(side * head.w * 0.56, y + 0.20, 0.08, 0.11, 0.36, 0.06, coat.inner, { tip: 0.95, a: -side * 0.30 + sway * side });
      }
      // Fascia da corsa.
      for (let i = -9; i <= 9; i++) {
        const u = i / 9 * 1.45;
        part(Math.sin(u) * head.w * 0.86, y - 0.30 + Math.cos(u) * 0.03, Math.cos(u) * head.w * 0.84, 0.11, 0.085, 0.07, GOLD, { kind: 7 });
      }
      part(head.w * 0.92, y - 0.44, 0.1, 0.07, 0.22, 0.05, GOLD, { tip: 0.6, a: 2.5 + sway * 3, kind: 7 });
    }
    if (form === "luna") {
      for (const side of [-1, 1]) {
        // Orecchie lunghe che ricadono lungo i fianchi.
        part(side * head.w * 0.55, y - 0.02, -0.04, 0.24, 0.27, 0.17, coat.skin, { a: -side * 0.6 });
        part(side * (head.w * 0.98 + 0.08), y - 0.55, 0.06, 0.24, 0.66, 0.15, coat.skin, { a: side * 0.22 + sway * side });
        part(side * (head.w * 0.99 + 0.08), y - 0.66, 0.19, 0.12, 0.44, 0.05, coat.inner, { a: side * 0.22 + sway * side });
      }
      part(0.02, y + 0.06, 0.2, 0.08, 0.17, 0.08, coat.skin, { tip: 0.8, a: -0.8 });
    }
    if (form === "pomo") {
      for (const side of [-1, 1]) {
        part(side * head.w * 0.66, y - 0.08, -0.06, 0.34, 0.33, 0.17, coat.skin, { a: -side * 0.5 });
        part(side * head.w * 0.66, y - 0.08, 0.10, 0.19, 0.19, 0.05, coat.inner, { a: -side * 0.5 });
      }
      part(0, y + 0.13, 0.05, 0.05, 0.19, 0.05, WOOD, { a: -0.18 });
      part(0.27, y + 0.25, 0.1, 0.14, 0.31, 0.07, LEAF, { tip: 0.85, a: -1.2 + sway });
      part(-0.18, y + 0.18, 0.02, 0.09, 0.20, 0.06, LEAF, { tip: 0.85, a: 1.15 - sway });
    }
    if (form === "patata") {
      for (const side of [-1, 1]) {
        part(side * head.w * 0.86, y - 0.20, 0, 0.21, 0.27, 0.13, coat.skin, { a: -side * 1.15 });
        part(side * head.w * 0.86, y - 0.20, 0.11, 0.10, 0.15, 0.05, coat.inner, { a: -side * 1.15 });
      }
      for (let i = -1; i <= 1; i++) {
        part(i * 0.13 + 0.06, y + 0.10 - Math.abs(i) * 0.03, 0.2, 0.028, 0.19, 0.028, WOOD, { a: -i * 0.75 - 0.3 + sway });
        part(i * 0.13 + 0.06 + Math.sin(i * 0.75 + 0.3) * 0.2, y + 0.25 - Math.abs(i) * 0.08, 0.2, 0.09, 0.035, 0.03, WOOD, { a: i * 0.4 + 0.6 });
      }
    }
  }

  /** Vestiti propri di una forma. */
  function outfit(form: Form | null, build: Build, cy: number, coat: Coat, time: number) {
    const front = build.d;
    const chest = cy + build.mouthY - 0.36;
    if (form === "cometa") {
      for (let i = -2; i <= 2; i++) {
        const flutter = Math.sin(time * 3 + i) * 0.06;
        part(i * 0.38, cy - build.h * 0.40, -0.70 - Math.abs(i) * 0.03, 0.40, build.h * 0.88, 0.09, [0.43, 0.30, 0.74], { a: i * 0.30 + flutter, tip: 0.45, kind: 7 });
      }
      part(0, chest + 0.02, front * 0.99, 0.11, 0.11, 0.05, GOLD, { kind: 8 });
      for (const side of [-1, 1]) part(side * 0.36, chest + 0.10, front * 0.89, 0.29, 0.055, 0.05, [0.43, 0.30, 0.74], { a: side * 0.32, kind: 7 });
      for (let i = 0; i < 6; i++) {
        const phase = time * 0.7 + i * 1.9;
        const x = (i % 2 ? 1 : -1) * (1.28 + 0.20 * Math.sin(i * 2.3));
        const y = 0.35 + i * 0.45 + Math.sin(phase) * 0.08;
        const s = 0.055 + 0.045 * Math.max(0, Math.sin(phase * 2));
        raw(x, FLOOR + y, 0.2, s * 0.32, s * 1.5, s * 0.3, GOLD, { kind: 2 });
        raw(x, FLOOR + y, 0.2, s * 1.5, s * 0.32, s * 0.3, GOLD, { kind: 2 });
      }
    }
    if (form === "luna") {
      const ring = build.w * 0.94;
      for (let i = -12; i <= 12; i++) {
        const u = i / 12 * 1.55;
        part(Math.sin(u) * ring, chest + 0.02 - Math.cos(u) * 0.06, Math.cos(u) * build.d * 0.94, 0.17, 0.115, 0.13, SCARF, { kind: 7 });
      }
      part(0.38, chest - 0.30, front + 0.06, 0.14, 0.34, 0.08, SCARF, { a: 0.14, kind: 7 });
      part(-0.20, chest - 0.34, front + 0.10, 0.19, 0.19, 0.04, GOLD, { kind: 8 });
      part(-0.11, chest - 0.27, front + 0.14, 0.17, 0.17, 0.035, coat.belly, { kind: 2 });
    }
    if (form === "pomo") {
      part(0, cy - build.h * 0.50, front * 0.80, build.w * 0.62, build.h * 0.40, 0.34, CREAM, { kind: 7 });
      part(0, cy - build.h * 0.56, front * 1.13, 0.27, 0.17, 0.05, [0.62, 0.80, 0.50], { kind: 7 });
      part(0, cy - build.h * 0.50, front * 1.16, 0.085, 0.085, 0.035, RED, { kind: 7 });
      for (const side of [-1, 1]) part(side * build.w * 0.55, cy - build.h * 0.19, front * 0.80, 0.055, 0.24, 0.05, CREAM, { a: side * 0.5, kind: 7 });
    }
    if (form === "scatto") {
      part(0, chest - 0.18, front * 1.02, 0.07, 0.19, 0.035, GOLD, { tip: 0.9, a: 2.75, kind: 8 });
      part(0.05, chest - 0.01, front * 1.02, 0.07, 0.19, 0.035, GOLD, { tip: 0.9, a: -0.40, kind: 8 });
    }
  }

  function eye(side: number, x: number, y: number, z: number, r: number, open: number, coat: Coat, look: { x: number; y: number }) {
    const happy = pose.happy;
    if (open > 0.06) {
      const gx = look.x * 0.055 * r - side * 0.012;
      const gy = look.y * 0.050 * r - pose.down * 0.075 * r;
      part(x, y, z, 0.235 * r, 0.265 * r, 0.14, WHITE, { kind: 1 });
      part(x + gx, y + gy, z + 0.106, 0.168 * r, 0.190 * r, 0.062, IRIS, { kind: 1 });
      part(x + gx, y + gy, z + 0.150, 0.108 * r, 0.124 * r, 0.032, PUPIL, { kind: 2 });
      part(x + gx - 0.052 * r, y + gy + 0.070 * r, z + 0.186, 0.052 * r, 0.056 * r, 0.012, WHITE, { kind: 2 });
      part(x + gx + 0.052 * r, y + gy - 0.054 * r, z + 0.182, 0.024 * r, 0.024 * r, 0.010, WHITE, { kind: 2 });
    }
    // La linea della palpebra, in coordinate dell'occhio: 1 in alto, -1 in basso.
    const sleeping = open <= 0.06;
    const upper = sleeping ? -0.12 : -0.12 + open * 1.14;
    const lower = sleeping ? -0.12 : -1.02 + happy * 0.62 * open;
    const bend = sleeping ? (pose.arc - 0.2) * 0.62 : -0.14 - happy * 0.2;
    if (upper < 0.99) part(x, y, z + 0.018, 0.262 * r, 0.292 * r, 0.205, coat.skin, { kind: 3, edge: upper, curve: bend });
    if (lower > -0.96) part(x, y, z + 0.018, 0.262 * r, 0.292 * r, 0.205, coat.skin, { kind: 4, edge: lower, curve: sleeping ? bend : -happy * 0.75 });
    part(x + side * 0.015, y + 0.355 * r - (1 - Math.max(0.35, open)) * 0.04, z + 0.07, 0.108 * r, 0.026, 0.035, INK, { a: side * (pose.brow * 0.30 - 0.04), kind: 7 });
  }

  function zee(x: number, y: number, s: number) {
    raw(x, y + s, 0.6, s, s * 0.22, 0.03, ZED, { kind: 2 });
    raw(x, y - s, 0.6, s, s * 0.22, 0.03, ZED, { kind: 2 });
    raw(x, y, 0.6, s * 0.22, s * 1.25, 0.03, ZED, { kind: 2, a: -0.72 });
  }

  function draw(frame: SceneFrame) {
    const { look, tap, dt, still } = frame;
    const { mood, form, items } = look;
    const stage = Math.max(1, Math.min(4, look.stage));
    const time = still ? 0.32 : frame.time;
    const ease = still ? 1 : 1 - Math.exp(-dt * 11);
    const target: Pose = { ...NEUTRAL, ...POSES[mood] };
    // Forme con un carattere loro anche da sveglie.
    if (form === "luna" && mood === "sveglio") Object.assign(target, { open: 0.72, smile: 0.9 });
    if (form === "patata" && (mood === "sveglio" || mood === "contento")) Object.assign(target, { open: 0.56, sit: 0.42 });
    poseKeys.forEach((key) => { pose[key] += (target[key] - pose[key]) * ease; });
    lookX += ((still ? 0 : frame.x) - lookX) * ease;
    lookY += ((still ? 0 : frame.y) - lookY) * ease;

    const coat = COATS[form ?? "base"];
    const build: Build = { ...STAGE_BUILD[stage - 1], ...(form ? FORM_BUILD[form] : {}) };
    const vitality = Math.max(0, Math.min(1, look.vitality));
    const droop = Math.max(0, 0.62 - vitality) * 1.6;

    count = 0;
    const width = canvas.width;
    const height = canvas.height;
    gl.viewport(0, 0, width, height);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.uniform3f(U.rim, ...coat.rim);
    gl.uniform1f(U.zoom, look.only ? 1 : look.zoom ?? 1);

    if (look.only) {
      // Miniatura di un oggetto: centrato, senza Fiato.
      K = 1; squash = 1; stretch = 1; lift = 0;
      const item = look.only;
      if (item === "cap") {
        K = 2.0; lift = 1.45;
        crownOf(item, { top: 0.06, w: 0.9, headY: 0 });
      } else if (item === "crown") {
        K = 2.9; lift = 1.05;
        crownOf(item, { top: 0.06, w: 0.9, headY: 0 });
      } else if (item === "shoes") {
        K = 2.6; lift = 1.0;
        for (const side of [-1, 1]) shoe(side * 0.36, 0.17, 0, 1, side * 0.3, RED);
      } else if (item === "rug") {
        furniture("rug", 0, 0.82);
        // In miniatura il tappeto si guarda dall'alto.
        for (let i = 0; i < count; i++) {
          data[i * STRIDE + 1] = 0;
          data[i * STRIDE + 2] = i * 0.08;
          data[i * STRIDE + 4] = data[i * STRIDE + 5] * 0.9;
          data[i * STRIDE + 5] = 0.05;
        }
      } else {
        const scale = item === "lamp" ? 1.45 : item === "plant" ? 2.3 : 3.4;
        furniture(item, 0, scale);
        const dy = item === "ball" ? 0.65 : item === "lamp" ? 0.15 : 0.25;
        for (let i = 0; i < count; i++) { data[i * STRIDE + 1] += dy; data[i * STRIDE + 2] = 0; }
      }
      gl.uniform3f(U.view, item === "cap" ? 1.0 : 0.25, 0, width / height);
      gl.uniform3f(U.shape, 0, 0, 0);
      gl.uniform4f(U.mouth, 0, 0, 0, 0);
      gl.uniform4f(U.belly, 0, 0, 0, 0);
      gl.uniform3f(U.tone, 0, 0, 0);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, data, 0, count * STRIDE);
      select(0);
      gl.drawElementsInstanced(gl.TRIANGLES, detail.indices.length, gl.UNSIGNED_SHORT, 0, count);
      return;
    }

    const tapLife = still ? 0 : Math.max(0, 1 - tap / 0.66);
    const tickle = Math.sin(tap * 42) * tapLife;
    const tempo = mood === "dorme" || mood === "letargo" ? 1.7 : mood === "stanco" ? 4.6 : mood === "pigro" ? 1.9 : 2.8;
    const breath = still ? 0 : Math.sin(time * tempo) * (mood === "stanco" ? 0.026 : 0.017);
    const step = Math.abs(Math.sin(time * 11)) * pose.run;
    const cheer = Math.pow(Math.max(0, Math.sin(time * 7)), 1.7) * pose.joy;
    const hop = Math.max(0, Math.sin(Math.min(1, tap / 0.66) * Math.PI)) * tapLife;
    const rumble = still ? 0 : Math.sin(time * 38) * pose.plate * Math.max(0, Math.sin(time * 2.2)) * 0.012;
    const chew = pose.chew * (0.5 + 0.5 * Math.sin(time * 15));
    const sit = Math.min(1, pose.sit);

    K = build.scale;
    squash = 1 - pose.slouch + breath + 0.035 * step + hop * 0.09 - Math.abs(tickle) * 0.05;
    stretch = 1 + pose.slouch * 0.42 - breath * 0.5 - hop * 0.05;
    lift = still ? 0 : step * 0.10 + cheer * 0.24 + hop * 0.34;

    const footH = 0.19 * build.foot;
    const legs = build.legs * (1 - sit);
    const cy = footH * (1 - sit * 0.6) + legs + build.h * (0.95 - sit * 0.03);
    const head: Head = { top: cy + build.h * 0.985, w: build.w * (stage >= 4 || form ? 0.88 : 0.94), headY: cy + build.eyeY };

    // 1. tappeto, sotto l'ombra
    if (items.includes("rug")) furniture("rug", 0, 1);
    const rugCount = count;
    // 2. ombra
    raw(0, FLOOR + 0.02 + (items.includes("rug") ? 0.04 : 0), 0.02, (build.w * 1.32 - lift * 0.3) * K, 0.012, 0.98 * K, SHADOW, { kind: 25, edge: 0.30 });
    // 3. corpo, con la sfera densa
    part(rumble, cy, 0, build.w, build.h, build.d, coat.skin, { kind: 6 });
    const bodyEnd = count;

    // Gambe e piedi
    for (const side of [-1, 1]) {
      const stride = Math.sin(time * 11 + (side < 0 ? Math.PI : 0)) * pose.run;
      const fx = side * Math.min(build.w * 0.56, 0.62) * (1 + sit * 0.20);
      const fz = 0.26 + stride * 0.45 + sit * 0.78;
      const fy = footH * (0.9 + sit * 0.25) + Math.max(0, stride) * 0.24 - lift / Math.max(K, 0.1) * 0.25;
      if (legs > 0.04 || sit > 0.1) {
        part(fx * 0.9, fy + (cy - build.h * 0.72 - fy) * 0.5, fz * 0.45, 0.15, Math.max(0.12, (cy - build.h * 0.72 - fy) * 0.5 + 0.16), 0.15 + sit * 0.34, coat.skin);
      }
      const pitch = side * (0.10 + stride * 0.18);
      const toes = sit > 0.5 ? side * 0.55 : pitch;
      if (target.blanket > 0.5) continue;
      if (form === "patata" && !items.includes("shoes")) {
        part(fx, fy - 0.03, fz + 0.14, 0.30, 0.16, 0.42, coat.feet, { a: toes, kind: 7 });
        part(fx, fy + 0.07, fz + 0.22, 0.25, 0.11, 0.24, WOOL, { a: toes, kind: 7 });
        for (const ear of [-1, 1]) part(fx + ear * 0.12, fy + 0.18, fz + 0.32, 0.07, 0.11, 0.06, coat.feet, { a: -ear * 0.4, kind: 7 });
      } else {
        shoe(fx, fy, fz, build.foot * (sit > 0.5 ? 1.08 : 1), toes, items.includes("shoes") ? RED : coat.feet);
      }
    }

    // Braccia: lungo i fianchi, al pancino, in alto o a salutare.
    for (const side of [-1, 1]) {
      const pump = Math.sin(time * 11) * pose.run * side;
      const wave = side === 1 ? pose.wave * (0.5 + 0.12 * Math.sin(time * 8)) : 0;
      const up = Math.max(0, pose.arms) * 0.95 + wave;
      const hold = Math.min(1, pose.hold);
      const dangle = Math.max(0, -pose.arms) * 2;
      const shoulder = cy - build.h * 0.10;
      const reach = build.arm * 0.27;
      const restX = side * (build.w * (1.0 + build.pear * 0.2) + 0.02);
      const x = restX + side * up * 0.15 - side * hold * (build.w * 0.58);
      const y = shoulder - reach * 0.7 + up * (reach + 0.42) - hold * 0.14 - dangle * 0.16;
      const z = 0.06 + pump * 0.26 + hold * (build.d * 0.97);
      const angle = side * (0.42 + up * 2.0 - hold * 1.55 - dangle * 0.4);
      part(x, y, z, 0.155 + 0.02 * build.arm, 0.13 + reach * 0.72, 0.16, coat.skin, { a: angle });
      if (form === "scatto") {
        part(x + Math.sin(angle) * reach * 0.55, y - Math.cos(angle) * reach * 0.55, z + 0.01, 0.185, 0.075, 0.185, GOLD, { a: angle, kind: 7 });
      }
    }

    const front = build.d;
    const eyeR = build.eye;
    const eyeY = cy + build.eyeY - chew * 0.015;
    const blinkPhase = time % 4.1;
    const blink = still ? 0 : Math.max(0, 1 - Math.abs(blinkPhase - 3.83) / 0.13);
    const yawn = mood === "pigro" && !still ? Math.pow(Math.max(0, Math.sin(time * 1.1)), 8) : 0;
    const gaze = { x: lookX, y: lookY };
    // La profondità degli occhi segue la curva del corpo a quell'altezza.
    const lat = Math.min(0.95, Math.abs(build.eyeY) / build.h);
    const eyeZ = front * Math.sqrt(Math.max(0.2, 1 - lat * lat - Math.pow(build.gap / build.w, 2))) * (1 - build.pear * build.eyeY / build.h) - 0.035;
    for (const side of [-1, 1]) eye(side, side * build.gap + rumble, eyeY, eyeZ, eyeR, pose.open * (1 - blink) * (1 - yawn * 0.9), coat, gaze);

    headpiece(form, stage, head, coat, droop, time);
    outfit(form, build, cy, coat, time);
    for (const item of ["cap", "crown"] as const) {
      // La stella di Cometa sta in testa: sopra non si impila altro.
      if (items.includes(item) && target.night < 0.5 && mood !== "vacanza" && form !== "cometa") crownOf(item, head);
    }

    const top = head.top;
    const mouthZ = front * 1.0 + 0.02;
    if (target.night > 0.5) {
      part(-0.10, top - 0.08, 0.04, head.w * 0.72, 0.19, head.w * 0.72, WOOL, { a: 0.14, kind: 7 });
      part(-0.30, top + 0.13, 0.04, 0.46, 0.36, 0.40, BLANKET, { a: 0.55, tip: 0.35, kind: 7 });
      part(-0.72, top + 0.14, 0.08, 0.16, 0.42, 0.14, BLANKET, { a: 1.95, tip: 0.6, kind: 7 });
      part(-1.08, top - 0.02, 0.1, 0.14, 0.14, 0.14, WOOL, { kind: 7 });
    }
    if (target.blanket > 0.5) {
      const rise = (cy - build.h * 0.22) * K * squash;
      thing(0, 0.01, 0.12, build.w * K * 1.28, rise, build.d * K * 1.34, BLANKET, { kind: 9, edge: 0.55 });
    }
    if (target.sweat > 0.5) {
      for (const [side, offset] of [[1, 0], [-1, 0.5]] as const) {
        const fall = still ? 0.25 : (time * 0.7 + offset) % 1;
        const s = 0.085 + 0.045 * fall;
        part(side * (head.w * 0.83 + fall * 0.12), eyeY + 0.30 - fall * 0.62, front * 0.62 + 0.16, s * 0.82, s * 1.45, s * 0.8, SWEAT, { tip: 0.85, kind: 1 });
      }
      // Lingua fuori: si distingue da chi dorme anche a colpo d'occhio.
      part(0.07, cy + build.mouthY - 0.17, mouthZ, 0.085, 0.12, 0.045, TONGUE, { a: 0.14, kind: 7 });
    }
    if (mood === "stanco") {
      for (const side of [-1, 1]) part(side * build.gap, eyeY - 0.285 * eyeR, eyeZ + 0.12, 0.17 * eyeR, 0.030, 0.05, [0.62, 0.34, 0.40], { a: -side * 0.08, kind: 7 });
    }
    if (target.zzz > 0.3) {
      const big = mood === "letargo" ? 1.3 : 1;
      for (let i = 0; i < 3; i++) {
        const flight = still ? i / 3 + 0.1 : (time * 0.22 + i / 3) % 1;
        zee(0.95 + flight * 0.62, FLOOR + (top - 0.15 + flight * 0.5) * K, (0.055 + flight * 0.085) * big);
      }
    }
    if (target.plate > 0.5) {
      thing(0, 0.13, front * K + 0.60, 0.60, 0.17, 0.10, PLATE);
      thing(0, 0.14, front * K + 0.68, 0.40, 0.105, 0.05, [0.72, 0.76, 0.83]);
      thing(0.74, 0.17, front * K + 0.58, 0.028, 0.20, 0.028, [0.66, 0.70, 0.78], { a: -0.25 });
      thing(0.79, 0.36, front * K + 0.58, 0.075, 0.085, 0.03, [0.66, 0.70, 0.78], { a: -0.25 });
      for (let i = 0; i < 3; i++) {
        const u = still ? 0.5 : (time * 1.3 + i / 3) % 1;
        for (const side of [-1, 1]) raw(side * (0.98 + u * 0.28), FLOOR + (cy - build.h * 0.45 + i * 0.13) * K, 0.55, 0.075, 0.022, 0.02, [0.72, 0.45, 0.30], { a: side * (i - 1) * 0.42, kind: 2 });
      }
    }
    if (target.chew > 0.5) {
      part(0, cy + build.mouthY - 0.34, front + 0.27, 0.19 - chew * 0.015, 0.19, 0.17, RED, { kind: 7 });
      part(0.04, cy + build.mouthY - 0.12, front + 0.30, 0.045, 0.10, 0.04, LEAF, { tip: 0.8, a: -0.6, kind: 7 });
    }
    if (mood === "dolorante") {
      for (const a of [0.55, -0.55]) part(build.w * 0.50, cy + build.h * 0.55, front * 0.73, 0.22, 0.075, 0.045, CREAM, { a, kind: 7 });
    }
    if (mood === "malato") {
      part(0.34, cy + build.mouthY - 0.04, mouthZ + 0.10, 0.30, 0.042, 0.035, PLATE, { a: -0.28, kind: 1 });
      part(0.63, cy + build.mouthY - 0.125, mouthZ + 0.10, 0.075, 0.068, 0.05, RED, { kind: 1 });
      part(0, eyeY - 0.26 * eyeR, mouthZ + 0.01, 0.09, 0.066, 0.06, [0.94, 0.38, 0.35]);
    }
    if (mood === "vacanza") {
      for (const side of [-1, 1]) {
        part(side * build.gap, eyeY, eyeZ + 0.25, 0.265 * eyeR, 0.215 * eyeR, 0.05, [0.13, 0.20, 0.30], { kind: 1 });
        part(side * build.gap - 0.08, eyeY + 0.06, eyeZ + 0.30, 0.08, 0.025, 0.012, WHITE, { a: 0.5, kind: 2 });
      }
      part(0, eyeY + 0.04, eyeZ + 0.27, build.gap * 0.45, 0.025, 0.025, GOLD, { kind: 8 });
      part(0, top - 0.10, 0.04, head.w * 1.18, 0.055, head.w * 1.05, STRAW, { a: -0.08, kind: 7 });
      part(0, top + 0.07, 0.04, head.w * 0.62, 0.27, head.w * 0.60, STRAW, { a: -0.08, kind: 7 });
      part(0, top - 0.01, 0.04, head.w * 0.64, 0.085, head.w * 0.62, RED, { a: -0.08, kind: 7 });
    }
    if (mood === "pausa") {
      thing(-1.22, 0.20, 0.55, 0.17, 0.20, 0.17, SKY);
      thing(-1.40, 0.21, 0.55, 0.09, 0.11, 0.04, SKY);
      thing(-1.22, 0.39, 0.55, 0.14, 0.025, 0.14, [0.45, 0.28, 0.20]);
    }
    if (target.joy > 0.2) {
      for (let i = 0; i < 16; i++) {
        const side = i % 2 ? -1 : 1;
        const flight = (time * 0.4 + i * 0.131) % 1;
        const size = 0.02 + Math.sin(Math.PI * flight) * 0.035;
        raw(side * (1.12 + 0.55 * flight + (i % 3) * 0.1), 1.45 - flight * 2.3, 0.35, size, size * 1.7, size * 0.5, CONFETTI[i % CONFETTI.length], { a: i + time * 2, kind: 2 });
      }
    }
    if (items.includes("plant")) furniture("plant", -1.72, 1);
    if (items.includes("lamp")) furniture("lamp", 1.74, 1);
    if (items.includes("ball")) furniture("ball", -1.34, 1);

    const smile = pose.smile + tapLife * 0.4;
    const open = Math.min(1.1, pose.mouth + chew * 0.45 + yawn * 0.9 + tapLife * 0.4);
    const mouthW = 0.17 + Math.max(0, smile) * 0.055 - yawn * 0.06 - (mood === "affamato" ? 0.045 : 0);
    gl.uniform4f(U.mouth, mouthW, smile, open, pose.wavy);
    gl.uniform4f(U.cheeks, build.mouthY - chew * 0.012, Math.min(build.gap + 0.27 + chew * 0.03, build.w * 0.72),
      build.mouthY + 0.10, pose.blush * (0.65 + vitality * 0.35));
    gl.uniform4f(U.belly, ...coat.belly, build.belly);
    gl.uniform3f(U.bellyBox, -build.h * 0.52, build.w * 0.66, build.h * 0.50);
    gl.uniform3f(U.view, lookX * 0.16 + pose.run * 0.30, pose.tilt + lookX * 0.025 + tickle * 0.035 + (still ? 0 : Math.sin(time * 1.6) * pose.sweat * 0.03), width / height);
    gl.uniform3f(U.shape, build.pear, build.waist, FLOOR + 0.5);
    gl.uniform3f(U.tone, Math.max(0, 0.55 - vitality) * 0.55, pose.dim, 0);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, data, 0, count * STRIDE);

    const small = (start: number, length: number) => {
      if (!length) return;
      select(start);
      gl.drawElementsInstanced(gl.TRIANGLES, detail.indices.length, gl.UNSIGNED_SHORT, 0, length);
    };
    small(0, rugCount);
    gl.depthMask(false);
    small(rugCount, 1);
    gl.depthMask(true);
    select(bodyEnd - 1);
    gl.drawElementsInstanced(gl.TRIANGLES, dense.indices.length, gl.UNSIGNED_SHORT, detail.indices.byteLength, 1);
    small(bodyEnd, count - bodyEnd);
  }

  function shoe(x: number, y: number, z: number, size: number, pitch: number, upper: Color) {
    part(x, y - 0.13 * size, z + 0.07, 0.27 * size, 0.075 * size, 0.38 * size, CREAM, { a: pitch, kind: 7 });
    part(x, y - 0.06 * size, z + 0.07, 0.255 * size, 0.105 * size, 0.355 * size, upper, { a: pitch, kind: 7 });
    part(x, y + 0.02 * size, z - 0.03, 0.20 * size, 0.155 * size, 0.26 * size, upper, { a: pitch, kind: 7 });
    for (let lace = 0; lace < 2; lace++) {
      part(x, y + (0.15 - lace * 0.02) * size, z + 0.05 + lace * 0.09 * size, 0.095 * size, 0.018, 0.024, CREAM, { a: pitch, kind: 7 });
    }
  }

  return { draw, dispose, gl };
}
