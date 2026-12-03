/* 오로라: 오로라 타원(지자기 극을 둘러싼 고리) 위에 드리운 빛의 커튼 · 꼬리에서 자기력선을 따라 쏟아지는 입자
 *
 *  빛깔은 높이에 따라 다르다
 *    100 ~ 200 km : 산소 원자 557.7 nm 초록 (가장 흔하다)
 *    200 ~ 400 km : 산소 원자 630.0 nm 빨강 (공기가 엷어 들뜬 상태가 오래 버틸 수 있는 높이)
 *    ~ 100 km 아래 끝: 질소 분자 이온 427.8 nm 보라·파랑 (센 폭풍 때 아래 가장자리가 분홍·보랏빛)
 *  타원의 크기: Kp 가 클수록 적도 쪽으로 넓어진다 (밤 쪽 경계 ≈ 지자기 위도 67° − 2.4°·Kp) */
import { Constants, Effect, Mesh, Scene, ShaderMaterial, Vector3, VertexData } from "@babylonjs/core";
import type { V3 } from "./geo";
import { W } from "./world";
import { RE_KM } from "./geo";

const COMMON = `
uniform vec3 P; uniform vec3 E1; uniform vec3 E2; uniform float thD; uniform float thN; uniform float tpD; uniform float tpN; uniform float time; uniform float gnd;
// 타원: 적도 쪽 경계 θe 와 극 쪽 경계 θp 사이에 아크 네 겹 (band 0 ~ 3)
float ovalTh(float phi, float band) {
  float te = 0.5 * (thD + thN) - 0.5 * (thN - thD) * cos(phi);
  float tp = 0.5 * (tpD + tpN) - 0.5 * (tpN - tpD) * cos(phi);
  float f = band < 0.5 ? 0.08 : band < 1.5 ? 0.34 : band < 2.5 ? 0.62 : 0.9;
  float th = te - f * (te - tp);
  th += 0.009 * sin(phi * 7.0 + time * 0.19 + band * 2.1) + 0.005 * sin(phi * 19.0 - time * 0.33 + band * 1.3) + 0.002 * sin(phi * 53.0 + time * 0.8);
  // 땅에서 볼 때: 커튼이 크게 S 자로 접히고 굽이친다 (소용돌이 · 주름)
  th += gnd * (0.016 * sin(phi * 31.0 + time * 0.11 + band * 1.7) + 0.009 * sin(phi * 97.0 - time * 0.27 + band * 2.9) + 0.004 * sin(phi * 61.0 + time * 0.6));
  return th;
}
vec3 dirAt(float phi, float th, float hs) { float lat = 1.5707963 - th; return cos(lat) * cos(phi) * E1 + cos(lat) * sin(phi) * E2 + hs * sin(lat) * P; }
`;

Effect.ShadersStore.auroraVertexShader = `
precision highp float;
attribute vec3 position;
uniform mat4 viewProjection; uniform float hScale; uniform float top;
${COMMON}
varying float vH; varying float vU; varying float vBand; varying vec3 vW; varying float vI;
void main() {
  float u = position.x, h = position.y, band = mod(position.z, 10.0), hs = position.z >= 10.0 ? -1.0 : 1.0;
  float phi = u * 6.2831853;
  float th = ovalTh(phi, band);
  float hkm = 95.0 + h * (top - 95.0);
  vec3 d = dirAt(phi, th, hs);
  vec3 w = d * (1.0 + hkm / ${RE_KM.toFixed(1)} * hScale);
  vW = w; vH = h; vU = u; vBand = band;
  float mid = 0.5 - 0.5 * cos(phi);                          // 자정 쪽이 가장 밝다
  vI = (0.25 + 0.75 * pow(mid, 1.6)) * (band < 0.5 ? 0.75 : band < 1.5 ? 1.0 : band < 2.5 ? 0.6 : 0.4);
  gl_Position = viewProjection * vec4(w, 1.0);
}`;
Effect.ShadersStore.auroraFragmentShader = `
precision highp float;
varying float vH; varying float vU; varying float vBand; varying vec3 vW; varying float vI;
uniform float time; uniform vec3 sunDir; uniform float amt; uniform float storm; uniform float top; uniform float gnd; uniform vec3 camPos;
float hash(float n) { return fract(sin(n) * 43758.5453123); }
float noise(float x) { float i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f); return mix(hash(i), hash(i + 1.0), f); }
void main() {
  float hkm = 95.0 + vH * (top - 95.0);
  // 높이별 빛깔
  vec3 green = vec3(0.22, 1.0, 0.42), red = vec3(1.0, 0.16, 0.22), violet = vec3(0.62, 0.32, 1.0);
  float g = exp(-pow((hkm - 125.0) / 38.0, 2.0)) + 0.35 * exp(-(hkm - 125.0) / 60.0) * step(125.0, hkm);
  float r = 0.32 * smoothstep(170.0, 240.0, hkm) * exp(-max(0.0, hkm - 260.0) / (90.0 + 120.0 * storm)) * (0.6 + 1.2 * storm);
  float vlt = exp(-pow((hkm - 98.0) / 9.0, 2.0)) * (storm * 1.2 + gnd * 0.55);
  vec3 col = green * g + red * r + mix(violet, vec3(1.0, 0.3, 0.75), gnd * 0.6) * vlt;
  // 아래 끝은 날카롭고, 위로 갈수록 흐려진다
  float bottom = smoothstep(0.0, 0.035, vH);
  // 빛줄기(광선) 무늬: 자기력선을 따라 위아래로 길쭉하다
  float x = vU * 1400.0 + vBand * 37.0;
  float rays = 0.35 + 0.65 * noise(x + time * 0.6) * (0.6 + 0.4 * noise(x * 0.23 - time * 0.9));
  float fold = 0.6 + 0.4 * noise(vU * 160.0 - time * 0.25 + vBand * 5.0);
  float pulse = 0.85 + 0.15 * sin(time * 1.7 + vU * 90.0);
  if (gnd > 0.5) {
    // 땅에서: 날카로운 빛줄기, 줄기마다 다른 키, 커튼을 따라 달리는 물결 · 깜박임
    float r1 = noise(x * 0.9 + time * 0.45), r2 = noise(x * 4.3 - time * 1.3), r3 = noise(x * 0.11 + time * 0.05);
    rays = 0.1 + 1.5 * pow(r1, 2.2) + 0.9 * pow(r2, 5.0);
    float rayTop = 0.3 + 0.7 * noise(x * 0.47 + 13.0 + time * 0.18);
    rays *= mix(0.22, 1.0, 1.0 - smoothstep(rayTop * 0.55, rayTop, vH));
    fold = 0.35 + 0.65 * smoothstep(0.15, 0.85, r3);
    pulse = 0.72 + 0.28 * sin(vU * 820.0 - time * 3.2 + vBand * 2.0) * sin(vU * 190.0 + time * 0.9);
    // 얇은 막을 비스듬히 볼수록 빛이 겹쳐 보여 더 밝다 (시선 방향 두께)
    vec3 c = cross(dFdx(vW) * 1e4, dFdy(vW) * 1e4), v = normalize(vW - camPos);
    float cl = length(c), facing = cl > 1e-12 ? abs(dot(c / cl, v)) : 1.0;
    pulse *= clamp(0.55 / (facing + 0.14), 0.8, 3.2);
  }
  // 햇빛 아래에서는 보이지 않는다 (낮 쪽 타원)
  float day = dot(normalize(vW), sunDir);
  float dark = smoothstep(0.18, -0.08, day);
  float a = bottom * rays * fold * pulse * vI * dark * (1.0 - smoothstep(0.92, 1.0, vH));
  vec3 o = col * a * amt;
  gl_FragColor = vec4(clamp(o, 0.0, 8.0), 1.0);   // 블룸이 NaN · 과다 값을 번지게 하지 않도록
}`;

/* 쏟아지는 전자: 꼬리에서 자기력선(r = L cos²λ)을 따라 타원으로 내려온다 */
Effect.ShadersStore.precipVertexShader = `
precision highp float;
attribute vec3 position; attribute vec4 color;
uniform mat4 viewProjection; uniform float px;
${COMMON}
varying float vA;
void main() {
  float phi = 1.5707963 + position.x * 3.1415926, s0 = position.y, hs = position.z;
  float th = ovalTh(phi, floor(color.z * 3.99));
  float L = 1.0 / pow(sin(th), 2.0);
  float lf = 1.5707963 - th;
  float s = fract(s0 + time * (0.05 + 0.05 * color.x));
  float lam = mix(0.12, lf, s * s);
  float cl = cos(lam), rr = L * cl * cl;
  vec3 d = cos(lam) * cos(phi) * E1 + cos(lam) * sin(phi) * E2 + hs * sin(lam) * P;
  vec4 q = viewProjection * vec4(d * rr, 1.0);
  gl_Position = q;
  vA = smoothstep(0.0, 0.15, s) * (1.0 - smoothstep(0.92, 1.0, s));
  gl_PointSize = px * (0.6 + color.y) * clamp(4.0 / q.w, 0.35, 2.0);
}`;
Effect.ShadersStore.precipFragmentShader = `
precision highp float; varying float vA; uniform float amt;
void main() { vec2 q = gl_PointCoord - 0.5; float a = smoothstep(0.5, 0.0, length(q)); gl_FragColor = vec4(vec3(0.55, 1.0, 0.75) * a * vA * amt, 1.0); }`;

export interface Aurora {
  curtain: Mesh; precip: Mesh;
  set(o: { psi: number; kp: number; t: number; hScale: number; amt: number; precip: number; ground?: boolean; camPos?: Vector3 }): void;
  /** Kp → 타원의 지자기 위도 (낮 쪽, 밤 쪽 적도 쪽 경계) */
  oval(kp: number): { day: number; night: number };
}

/** 오로라 타원 경계 (지자기 위도, 어림): 적도 쪽 day·night, 극 쪽 dayP·nightP */
export const ovalLat = (kp: number) => ({ day: 76 - 1.1 * kp, night: 66 - 2 * kp, dayP: 80 - 0.7 * kp, nightP: 72.5 - 0.9 * kp });
/** 자기 지방시 mlt(시)에서 타원의 적도 쪽 · 극 쪽 위도 */
export const ovalAt = (kp: number, mlt: number) => { const o = ovalLat(kp), c = Math.cos(((mlt - 12) / 24) * 2 * Math.PI); return { eq: 0.5 * (o.day + o.night) + 0.5 * (o.day - o.night) * c, pole: 0.5 * (o.dayP + o.nightP) + 0.5 * (o.dayP - o.nightP) * c }; };

export function makeAurora(scene: Scene): Aurora {
  // 커튼: (u: 경도 방향 0~1, h: 높이 0~1, band + 10·반구)
  const NU = 2400, NH = 22, pos: number[] = [], idx: number[] = [];
  for (const hemi of [0, 1]) for (let band = 0; band < 4; band++) {
    const base = pos.length / 3;
    for (let i = 0; i <= NU; i++) for (let j = 0; j <= NH; j++) pos.push(i / NU, j / NH, band + hemi * 10);
    for (let i = 0; i < NU; i++) for (let j = 0; j < NH; j++) { const a = base + i * (NH + 1) + j, b = a + NH + 1; idx.push(a, b, a + 1, a + 1, b, b + 1); }
  }
  const curtain = new Mesh("aurora", scene), vd = new VertexData(); vd.positions = pos; vd.indices = idx; vd.applyToMesh(curtain);
  const u = ["viewProjection", "P", "E1", "E2", "thD", "thN", "tpD", "tpN", "time", "hScale", "top", "sunDir", "amt", "storm", "px", "gnd", "camPos"];
  const mat = new ShaderMaterial("auroraM", scene, { vertex: "aurora", fragment: "aurora" }, { attributes: ["position"], uniforms: u, needAlphaBlending: true });
  mat.alphaMode = Constants.ALPHA_ADD; mat.disableDepthWrite = true; mat.backFaceCulling = false; mat.setVector3("sunDir", new Vector3(1, 0, 0));
  curtain.material = mat; curtain.alwaysSelectAsActiveMesh = true; curtain.isPickable = false;

  let seed = 5; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const NPp = 3500, pp: number[] = [], pc: number[] = [];
  for (let i = 0; i < NPp; i++) { pp.push(rnd(), rnd(), rnd() < 0.5 ? 1 : -1); pc.push(rnd(), rnd(), rnd(), 1); }
  const precip = new Mesh("precip", scene), pvd = new VertexData(); pvd.positions = pp; pvd.colors = pc; pvd.applyToMesh(precip);
  const pm = new ShaderMaterial("precipM", scene, { vertex: "precip", fragment: "precip" }, { attributes: ["position", "color"], uniforms: u, needAlphaBlending: true });
  pm.pointsCloud = true; pm.alphaMode = Constants.ALPHA_ADD; pm.disableDepthWrite = true; pm.setFloat("px", 2.0);
  precip.material = pm; precip.isUnIndexed = true; precip.alwaysSelectAsActiveMesh = true; precip.isPickable = false;

  return {
    curtain, precip,
    oval: ovalLat,
    set(o) {
      const p: V3 = [Math.sin(o.psi), 0, Math.cos(o.psi)], e1: V3 = [Math.cos(o.psi), 0, -Math.sin(o.psi)], e2: V3 = [0, 1, 0];
      const ov = ovalLat(o.kp), storm = Math.max(0, Math.min(1, (o.kp - 4) / 5));
      for (const m of [mat, pm]) {
        m.setVector3("P", W(p)); m.setVector3("E1", W(e1)); m.setVector3("E2", W(e2));
        m.setFloat("thD", ((90 - ov.day) * Math.PI) / 180); m.setFloat("thN", ((90 - ov.night) * Math.PI) / 180); m.setFloat("tpD", ((90 - ov.dayP) * Math.PI) / 180); m.setFloat("tpN", ((90 - ov.nightP) * Math.PI) / 180); m.setFloat("time", o.t); m.setFloat("gnd", o.ground ? 1 : 0);
      }
      mat.setFloat("hScale", o.hScale); mat.setFloat("top", o.ground ? 470 + 130 * storm : 300 + 120 * storm); if (o.camPos) mat.setVector3("camPos", o.camPos); mat.setFloat("amt", o.amt * (0.55 + 0.25 * Math.min(o.kp, 6) / 6 + 0.4 * storm)); mat.setFloat("storm", storm);
      pm.setFloat("amt", o.precip);
    },
  };
}
