/* 지구(실제 위성 영상) · 대기 · 태양(SDO 사진) · 별
 *  지구 텍스처: NASA Blue Marble(낮), Black Marble(밤 불빛), 구름 · 바다/육지 구분 (three.js 예제 저장소 판)
 *  태양: NASA SDO/AIA 171 Å 실제 사진 */
import { Color3, Effect, Matrix, Mesh, Quaternion, RawTexture, Vector2, Scene, ShaderMaterial, Texture, TransformNode, Vector3, VertexData, Constants } from "@babylonjs/core";
import type { Frame, V3 } from "./geo";

/** GSM(오른손) → Babylon(왼손, y 위): (x, y, z) → (x, z, y) */
export const W = (v: V3 | number[]) => new Vector3(v[0], v[2], v[1]);
const BASE = import.meta.env.BASE_URL;

Effect.ShadersStore.earthVertexShader = `
precision highp float;
attribute vec3 position; attribute vec3 normal; attribute vec2 uv;
uniform mat4 world; uniform mat4 worldViewProjection;
varying vec3 vN; varying vec3 vP; varying vec2 vUV;
void main() { vec4 p = world * vec4(position, 1.0); vP = p.xyz; vN = normalize(mat3(world) * normal); vUV = uv; gl_Position = worldViewProjection * vec4(position, 1.0); }`;
Effect.ShadersStore.earthFragmentShader = `
precision highp float;
varying vec3 vN; varying vec3 vP; varying vec2 vUV;
uniform sampler2D dayTex; uniform sampler2D nightTex; uniform sampler2D brcTex;
uniform vec3 sunDir; uniform vec3 camPos; uniform float cloudShift; uniform float cloudAmt; uniform float lights; uniform float ghost; uniform vec3 aurora; uniform float rim;
uniform sampler2D magTex; uniform float magMode; uniform float magAmt;
uniform float haf0; uniform float pca; uniform float pcaLat; uniform vec3 magP;
// 무지개(터보) 색표
vec3 turbo(float t) {
  t = clamp(t, 0.0, 1.0);
  vec4 kr = vec4(0.13572138, 4.61539260, -42.66032258, 132.13108234), kg = vec4(0.09140261, 2.19418839, 4.84296658, -14.18503333), kb = vec4(0.10667330, 12.64194608, -60.58204836, 110.36276771);
  vec2 kr2 = vec2(-152.94239396, 59.28637943), kg2 = vec2(4.27729857, 2.82956604), kb2 = vec2(-89.90310912, 27.34824973);
  vec4 v4 = vec4(1.0, t, t * t, t * t * t); vec2 v2 = v4.zw * v4.z;
  return vec3(dot(v4, kr) + dot(v2, kr2), dot(v4, kg) + dot(v2, kg2), dot(v4, kb) + dot(v2, kb2));
}
float contour(float q) { float w = fwidth(q) * 1.2; return 1.0 - smoothstep(0.0, w, abs(fract(q - 0.5) - 0.5)); }
void main() {
  vec3 n = normalize(vN), v = normalize(camPos - vP);
  float ndl = dot(n, sunDir);
  vec3 day = texture2D(dayTex, vUV).rgb;
  vec4 brc = texture2D(brcTex, vUV);
  float cloud = texture2D(brcTex, vec2(vUV.x + cloudShift, vUV.y)).b * cloudAmt;
  float ocean = 1.0 - smoothstep(0.3, 0.7, brc.g);
  // 낮: 람베르트 + 바다의 햇빛 반사
  float lit = clamp(ndl * 1.15 + 0.05, 0.0, 1.0);
  vec3 col = day * (0.02 + lit * 1.12);
  vec3 h = normalize(sunDir + v);
  col += ocean * pow(max(dot(n, h), 0.0), 70.0) * vec3(1.0, 0.92, 0.8) * 0.75 * smoothstep(0.0, 0.15, ndl);
  // 낮밤 경계의 붉은 빛
  float twi = exp(-pow((ndl - 0.02) / 0.1, 2.0));
  col *= mix(vec3(1.0), vec3(1.25, 0.82, 0.62), twi * 0.6);
  // 구름
  vec3 cloudCol = vec3(1.0) * (0.03 + lit * 1.05) * mix(vec3(1.0), vec3(1.2, 0.75, 0.55), twi * 0.7);
  col = mix(col, cloudCol, cloud * 0.9);
  // 밤: 도시 불빛
  vec3 night = texture2D(nightTex, vUV).rgb;
  float dark = smoothstep(0.08, -0.12, ndl);
  col += night * night * vec3(2.4, 2.0, 1.4) * dark * (1.0 - cloud * 0.75) * lights;
  // 오로라 띠가 지표·구름을 비추는 빛
  col += aurora * dark;
  // 가장자리 대기
  float fr = pow(1.0 - max(dot(n, v), 0.0), 3.0);
  col += fr * vec3(0.30, 0.55, 1.0) * smoothstep(-0.25, 0.3, ndl) * 0.7 * rim;
  // 지표 자기장 지도 (IGRF): 1 = 세기 F, 2 = 복각 I, 3 = 편각 D
  if (magMode > 0.5) {
    vec4 mg = texture2D(magTex, vUV);
    float val, t, stp; vec3 cm;
    if (magMode < 1.5) { val = mg.r; t = (val - 22000.0) / 44000.0; stp = 4000.0; cm = turbo(0.08 + 0.84 * t); }
    else if (magMode < 2.5) { val = mg.g; t = val / 90.0; stp = 10.0; cm = mix(vec3(1.0), t > 0.0 ? vec3(0.95, 0.25, 0.2) : vec3(0.2, 0.45, 1.0), pow(abs(t), 0.7)); }
    else { val = mg.b; t = clamp(val / 40.0, -1.0, 1.0); stp = 10.0; cm = mix(vec3(1.0), t > 0.0 ? vec3(0.95, 0.45, 0.15) : vec3(0.15, 0.75, 0.55), pow(abs(t), 0.6)); }
    float ln = contour(val / stp), zero = magMode > 1.5 ? 1.0 - smoothstep(0.0, fwidth(val) * 2.0, abs(val)) : 0.0;
    vec3 base = mix(col, col * 0.35 + cm * 0.75, magAmt);
    col = base + (vec3(1.0) * ln * 0.55 + vec3(1.0, 0.9, 0.3) * zero * 1.4) * magAmt;
  }
  // 플레어: 낮 쪽 D 층의 HF 전파 흡수 (NOAA D-RAP: 영향 받는 가장 높은 주파수 ≈ haf0 · cos^0.75 χ)
  if (haf0 > 0.5) {
    float haf = haf0 * pow(max(ndl, 0.0), 0.75);
    float a = smoothstep(2.0, 10.0, haf);
    vec3 hc = mix(vec3(1.0, 0.85, 0.25), vec3(1.0, 0.15, 0.1), smoothstep(10.0, 30.0, haf));
    col = mix(col, col * 0.7 + hc * 0.4, a * 0.5) + hc * contour(haf / 5.0) * a * 0.45;
  }
  // 양성자 비: 극관 흡수 (지자기 위도 pcaLat 보다 극 쪽, 낮 · 밤 모두)
  if (pca > 0.01) {
    float ml = degrees(asin(clamp(abs(dot(n, magP)), 0.0, 1.0)));
    float a = smoothstep(pcaLat - 2.5, pcaLat + 2.5, ml) * pca;
    col = mix(col, col * 0.5 + vec3(0.75, 0.3, 1.0) * 0.55, a * 0.75) + vec3(0.9, 0.5, 1.0) * (1.0 - smoothstep(0.0, 1.2, abs(ml - pcaLat))) * pca * 0.5;
  }
  gl_FragColor = vec4(col, 1.0 - ghost);
}`;

/* 대기: 한 겹 큰 껍질의 뒷면을 그리며, 시선과 지구 중심 사이 거리로 빛의 세기를 셈한다 */
Effect.ShadersStore.atmoVertexShader = `
precision highp float; attribute vec3 position; uniform mat4 world; uniform mat4 worldViewProjection; varying vec3 vP;
void main() { vP = (world * vec4(position, 1.0)).xyz; gl_Position = worldViewProjection * vec4(position, 1.0); }`;
Effect.ShadersStore.atmoFragmentShader = `
precision highp float; varying vec3 vP; uniform vec3 camPos; uniform vec3 sunDir; uniform float amt;
void main() {
  vec3 d = normalize(vP - camPos), oc = -camPos;
  float tca = max(dot(oc, d), 0.0);
  vec3 c = camPos + d * tca;
  float b = length(c);
  float hitEarth = step(b, 1.0) * step(0.0, dot(oc, d));
  float g;
  vec3 at;
  if (hitEarth > 0.5) { float th = sqrt(max(1.0 - b * b, 0.0)); at = camPos + d * (tca - th); g = 0.55 * exp(-(1.0 - b) / 0.07) * 0.5; }
  else { at = c; g = exp(-(b - 1.0) / 0.018); }
  float s = dot(normalize(at), sunDir);
  vec3 col = mix(vec3(1.0, 0.45, 0.18), vec3(0.32, 0.6, 1.0), smoothstep(-0.12, 0.25, s));
  float light = smoothstep(-0.3, 0.12, s);
  gl_FragColor = vec4(col * g * light * amt, 1.0);
}`;

Effect.ShadersStore.sunVertexShader = `
precision highp float; attribute vec3 position; attribute vec2 uv; uniform mat4 worldViewProjection; varying vec2 vUV;
void main() { vUV = uv; gl_Position = worldViewProjection * vec4(position, 1.0); }`;
Effect.ShadersStore.sunFragmentShader = `
precision highp float; varying vec2 vUV; uniform sampler2D tex; uniform float glow; uniform float dsk; uniform float flare; uniform vec2 fpos; uniform float cme; uniform float time; uniform float wave; uniform float spike;
float hsh(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float vn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(hsh(i), hsh(i + vec2(1.0, 0.0)), f.x), mix(hsh(i + vec2(0.0, 1.0)), hsh(i + vec2(1.0, 1.0)), f.x), f.y); }
float fbm(vec2 p) { float s = 0.0, a = 0.5; for (int i = 0; i < 4; i++) { s += a * vn(p); p *= 2.03; a *= 0.5; } return s; }
void main() {
  vec2 q = vUV - 0.5; float r = length(q);
  // 사진 영역(가운데 dsk 배)과 그 바깥 후광
  vec2 st = q / dsk + 0.5;
  float inDisk = smoothstep(0.5, 0.46, length(st - 0.5));
  vec3 img = texture2D(tex, st).rgb * inDisk;
  float rd = r / (dsk * 0.5);                                         // 원반 반지름 단위
  float edge = smoothstep(0.5, 0.38, r);                              // 판 가장자리에서 사라지게
  vec3 halo = vec3(1.0, 0.72, 0.35) * glow * (0.35 * exp(-rd * 2.8) + 0.12 * exp(-rd * 1.1)) * (1.0 + 3.5 * flare);
  // 플레어: 활동 영역의 두 줄기 리본 + 원반 전체가 밝아짐 + 번짐
  vec2 d = (st - 0.5) * 2.0 - fpos; float dl = length(d);
  vec2 dr = mat2(0.8, -0.6, 0.6, 0.8) * d;
  float rib = exp(-pow((abs(dr.y) - 0.022 - 0.03 * flare) / 0.008, 2.0)) * exp(-pow(dr.x / (0.06 + 0.03 * flare), 2.0)) * (0.7 + 0.6 * vn(dr * 40.0 + time * 2.0));
  float core = exp(-dot(d, d) / 0.0012) + 0.35 * exp(-dot(d, d) / 0.012);
  vec3 fl = vec3(1.0, 0.95, 0.85) * (rib * 3.5 + core * 2.6) * flare * inDisk + vec3(1.0, 0.85, 0.6) * flare * 0.35 * exp(-dot(d, d) / 0.08);
  // 극자외선 파동 (EIT 파): 플레어 자리에서 원반 위로 번지는 밝은 고리, 그 안쪽은 코로나가 빠져나가 어두워진다
  vec3 wv = vec3(0.0);
  if (wave > 0.0) {
    float n = 0.6 + 0.8 * fbm(d * 4.0 + time * 0.05), life = smoothstep(1.9, 0.4, wave);
    wv = vec3(1.0, 0.88, 0.55) * exp(-pow((dl - wave) / (0.05 + 0.04 * wave), 2.0)) * n * life * inDisk * 1.2;
    img *= 1.0 - 0.5 * smoothstep(wave, wave * 0.3, dl) * life * inDisk;
  }
  // 섬광의 빛살 · 가로 줄무늬 (사진기 렌즈에 비친 모습)
  vec2 pq = q - fpos * dsk * 0.5; float pr = length(pq), pa = atan(pq.y, pq.x);
  float rays = pow(abs(cos(pa * 3.0 + 0.4)), 90.0) + 0.6 * pow(abs(cos(pa * 4.0 + 1.3)), 160.0);
  float sp = spike * (rays * exp(-pr / (0.04 + 0.12 * spike)) * 1.4 + exp(-abs(pq.y) / 0.0035) * exp(-abs(pq.x) / (0.08 + 0.3 * spike)) * 0.9 + exp(-pr * pr / 0.0015) * 1.6);
  // 할로 CME: 태양을 둘러싸며 퍼지는 고리 (코로나그래프에서 보이는 모습) — 울퉁불퉁한 앞면, 안쪽의 구름, 바깥으로 뻗는 줄기
  float cmv = 0.0;
  if (cme > 0.0) {
    float ang = atan(q.y, q.x), n = fbm(vec2(ang * 2.5, rd * 1.4 - cme * 0.9));
    float asym = 1.0 + 0.75 * dot(normalize(q + 1e-5), normalize(fpos));      // 플레어가 있는 남동쪽이 더 밝다
    float front = exp(-pow((rd - cme) / (0.1 + 0.12 * cme), 2.0)) * (0.3 + 1.3 * n);
    float fill = 0.4 * smoothstep(cme + 0.1, cme * 0.35, rd) * (0.3 + 0.9 * fbm(q * 7.0 / dsk + cme));
    float strk = 0.5 * pow(vn(vec2(ang * 22.0, cme * 0.3)), 4.0) * smoothstep(cme + 0.3, cme * 0.6, rd);
    cmv = (front + fill + strk) * asym * smoothstep(1.0, 1.35, rd) / (0.5 + cme * 0.28);
  }
  vec3 cm = vec3(1.0, 0.82, 0.62) * cmv;
  gl_FragColor = vec4((img * (1.25 + 0.6 * flare) + halo + fl + wv + vec3(0.85, 0.93, 1.0) * sp + cm) * mix(1.0, edge, 1.0 - inDisk), 1.0);
}`;

Effect.ShadersStore.starsVertexShader = `
precision highp float; attribute vec3 position; attribute vec4 color; uniform mat4 worldViewProjection; uniform float px; varying vec4 vC;
void main() { vC = color; gl_Position = worldViewProjection * vec4(position, 1.0); gl_PointSize = px * (0.6 + color.a * 2.2); }`;
Effect.ShadersStore.starsFragmentShader = `
precision highp float; varying vec4 vC; uniform float amt;
void main() { vec2 q = gl_PointCoord - 0.5; float a = smoothstep(0.5, 0.0, length(q)); gl_FragColor = vec4(vC.rgb * a * amt * (0.35 + vC.a), 1.0); }`;

/** 위도·경도 격자 구 (지구 고정 좌표 → Babylon 좌표로 y, z 교환) */
function sphere(name: string, scene: Scene, nu = 256, nv = 128) {
  const pos: number[] = [], nor: number[] = [], uv: number[] = [], idx: number[] = [];
  for (let j = 0; j <= nv; j++) {
    const lat = -Math.PI / 2 + (j / nv) * Math.PI;
    for (let i = 0; i <= nu; i++) {
      const lon = -Math.PI + (i / nu) * 2 * Math.PI;
      const x = Math.cos(lat) * Math.cos(lon), y = Math.cos(lat) * Math.sin(lon), z = Math.sin(lat);
      pos.push(x, z, y); nor.push(x, z, y); uv.push(i / nu, j / nv);
    }
  }
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
    const a = j * (nu + 1) + i, b = a + nu + 1;
    idx.push(a, a + 1, b, a + 1, b + 1, b);
  }
  const m = new Mesh(name, scene), vd = new VertexData();
  vd.positions = pos; vd.normals = nor; vd.uvs = uv; vd.indices = idx; vd.applyToMesh(m);
  return m;
}

export interface World {
  earth: TransformNode; earthMesh: Mesh; earthMat: ShaderMaterial; atmo: Mesh; sun: Mesh; stars: Mesh;
  setFrame(f: Frame): void;
  /** 태양: 플레어 세기 · 원반 위 자리(원반 반지름 단위, 동쪽 −x) · 할로 CME 고리 반지름 · 사진 (171 / 304 Å) · 판 크기 배율 */
  setSun(o: { flare: number; fpos: [number, number]; cme: number; band: 171 | 304; scale: number; t: number; wave?: number; spike?: number }): void;
  /** IGRF 지표 지도 (360×180, F · I · D · H) */
  setMagMap(m: Float32Array): void;
  /** 지구 고정 좌표(위도·경도·높이 Re) → 장면 좌표 */
  site(lat: number, lon: number, h?: number): Vector3;
  tick(camPos: Vector3, tSec: number): void;
}

export function makeWorld(scene: Scene): World {
  const earth = new TransformNode("earthNode", scene);
  const earthMesh = sphere("earth", scene); earthMesh.parent = earth;
  const tex = (f: string) => { const t = new Texture(BASE + "tex/" + f, scene, false, true, Texture.TRILINEAR_SAMPLINGMODE); t.anisotropicFilteringLevel = 8; t.wrapU = Texture.WRAP_ADDRESSMODE; t.wrapV = Texture.CLAMP_ADDRESSMODE; return t; };
  const earthMat = new ShaderMaterial("earthM", scene, { vertex: "earth", fragment: "earth" }, {
    attributes: ["position", "normal", "uv"], uniforms: ["world", "worldViewProjection", "sunDir", "camPos", "cloudShift", "cloudAmt", "lights", "ghost", "aurora", "rim", "magMode", "magAmt", "haf0", "pca", "pcaLat", "magP"], samplers: ["dayTex", "nightTex", "brcTex", "magTex"],
  });
  earthMat.setTexture("dayTex", tex("earth_day_4096.jpg")); earthMat.setTexture("nightTex", tex("earth_night_4096.jpg")); earthMat.setTexture("brcTex", tex("earth_brc_4096.jpg"));
  earthMat.setVector3("sunDir", new Vector3(1, 0, 0)); earthMat.setFloat("cloudAmt", 1); earthMat.setFloat("lights", 1); earthMat.setFloat("rim", 1); earthMat.setFloat("ghost", 0); earthMat.setColor3("aurora", Color3.Black());
  earthMat.setFloat("magMode", 0); earthMat.setFloat("magAmt", 0.8); earthMat.setFloat("haf0", 0); earthMat.setFloat("pca", 0); earthMat.setFloat("pcaLat", 60); earthMat.setVector3("magP", new Vector3(0, 1, 0));
  earthMat.setTexture("magTex", RawTexture.CreateRGBATexture(new Float32Array(4), 1, 1, scene, false, false, Texture.NEAREST_SAMPLINGMODE, Constants.TEXTURETYPE_FLOAT));
  earthMesh.material = earthMat;

  const atmo = sphere("atmo", scene, 96, 48); atmo.scaling.setAll(1.07); atmo.isPickable = false;
  const am = new ShaderMaterial("atmoM", scene, { vertex: "atmo", fragment: "atmo" }, { attributes: ["position"], uniforms: ["world", "worldViewProjection", "camPos", "sunDir", "amt"], needAlphaBlending: true });
  am.alphaMode = Constants.ALPHA_ADD; am.disableDepthWrite = true; am.sideOrientation = Mesh.FRONTSIDE; am.backFaceCulling = true; am.cullBackFaces = false;
  am.setVector3("sunDir", new Vector3(1, 0, 0)); am.setFloat("amt", 1);
  atmo.material = am;

  // 태양 (축척 아님: 실제로는 23 500 Re 떨어져 있고 지름 218 Re)
  const sun = Mesh.CreatePlane("sun", 26, scene); sun.position.set(170, 0, 0); sun.billboardMode = Mesh.BILLBOARDMODE_ALL; sun.isPickable = false;
  const sm = new ShaderMaterial("sunM", scene, { vertex: "sun", fragment: "sun" }, { attributes: ["position", "uv"], uniforms: ["worldViewProjection", "glow", "dsk", "flare", "fpos", "cme", "time", "wave", "spike"], samplers: ["tex"], needAlphaBlending: true });
  sm.alphaMode = Constants.ALPHA_ADD; sm.disableDepthWrite = true; sm.backFaceCulling = false; const t171 = tex("sun_aia171.jpg"); sm.setTexture("tex", t171); sm.setFloat("glow", 1); sm.setFloat("dsk", 0.62); sm.setFloat("flare", 0); sm.setFloat("cme", 0);
  const sunTex = { a171: t171, a304: tex("sun_aia304.jpg") };
  sun.material = sm;

  // 별: 밝기 분포가 실제처럼 (어두운 별이 훨씬 많다)
  const N = 6000, sp: number[] = [], sc: number[] = [];
  let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < N; i++) {
    const u = rnd() * 2 - 1, a = rnd() * Math.PI * 2, r = Math.sqrt(1 - u * u), R = 1500;
    sp.push(R * r * Math.cos(a), R * u, R * r * Math.sin(a));
    const mag = Math.pow(rnd(), 3.2), t = rnd();
    const col = t < 0.15 ? [1, 0.8, 0.6] : t < 0.35 ? [0.75, 0.85, 1] : [1, 1, 1];
    sc.push(col[0], col[1], col[2], mag);
  }
  const stars = new Mesh("stars", scene), svd = new VertexData(); svd.positions = sp; svd.colors = sc; svd.applyToMesh(stars);
  const stm = new ShaderMaterial("starsM", scene, { vertex: "stars", fragment: "stars" }, { attributes: ["position", "color"], uniforms: ["worldViewProjection", "px", "amt"], needAlphaBlending: true });
  stm.pointsCloud = true; stm.alphaMode = Constants.ALPHA_ADD; stm.disableDepthWrite = true; stm.setFloat("px", 1.6); stm.setFloat("amt", 1);
  stars.material = stm; stars.isUnIndexed = true; stars.alwaysSelectAsActiveMesh = true; stars.isPickable = false; stars.infiniteDistance = true;

  let frame: Frame | null = null;
  const w: World = {
    earth, earthMesh, earthMat, atmo, sun, stars,
    setFrame(f) {
      frame = f;
      // 회전 Q = S M S (S: y·z 교환), Babylon 행렬은 행벡터 규약이라 전치해서 넣는다
      const S = [0, 2, 1], Q = [0, 1, 2].map(i => [0, 1, 2].map(j => f.M[S[i]][S[j]]));
      const mb = Matrix.FromValues(Q[0][0], Q[1][0], Q[2][0], 0, Q[0][1], Q[1][1], Q[2][1], 0, Q[0][2], Q[1][2], Q[2][2], 0, 0, 0, 0, 1);
      earth.rotationQuaternion = Quaternion.FromRotationMatrix(mb);
      earth.computeWorldMatrix(true);
    },
    setSun(o) {
      sun.scaling.setAll(o.scale); sm.setFloat("dsk", 0.62 / o.scale); sm.setFloat("flare", o.flare); sm.setFloat("cme", o.cme); sm.setFloat("time", o.t); sm.setFloat("wave", o.wave ?? 0); sm.setFloat("spike", o.spike ?? 0);
      sm.setVector2("fpos", new Vector2(o.fpos[0], o.fpos[1])); sm.setTexture("tex", o.band === 304 ? sunTex.a304 : sunTex.a171);
    },
    setMagMap(m) {
      const lin = scene.getEngine().getCaps().textureFloatLinearFiltering;
      earthMat.setTexture("magTex", RawTexture.CreateRGBATexture(m, 360, 180, scene, false, false, lin ? Texture.BILINEAR_SAMPLINGMODE : Texture.NEAREST_SAMPLINGMODE, Constants.TEXTURETYPE_FLOAT));
    },
    site(lat, lon, h = 0) {
      const la = (lat * Math.PI) / 180, lo = (lon * Math.PI) / 180, r = 1 + h;
      return Vector3.TransformCoordinates(new Vector3(r * Math.cos(la) * Math.cos(lo), r * Math.sin(la), r * Math.cos(la) * Math.sin(lo)), earth.getWorldMatrix());
    },
    tick(camPos, tSec) {
      earthMat.setVector3("camPos", camPos); am.setVector3("camPos", camPos);
      earthMat.setFloat("cloudShift", frame ? 0 : tSec * 0);
    },
  };
  return w;
}
