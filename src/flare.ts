/* 태양 플레어 → 지구: 2003년 10월 28일 X17.2 ‘핼러윈’ 플레어 (활동 영역 10486, 태양면 S16 E08)
 *
 *  시각 h: 2003-10-28 09:51 UT(플레어 시작, GOES 기준) 부터 시간. 지구에서 잰 시각이다.
 *   ① 빛(X선 · 극자외선): 8 분 19 초 만에 도착 → 낮 쪽 전리층 D 층이 갑자기 짙어져 단파(HF) 통신 두절 (R 등급)
 *   ② 고에너지 양성자: 파커 나선 자기력선을 따라 수십 분 만에 도착 → 극관으로 쏟아져 극관 흡수(PCA), 위성 오작동 (S 등급)
 *   ③ CME(코로나 질량 방출): 19 시간 만에 도착 (평균 약 2200 km/s) → 자기 폭풍 (G 등급, storm.ts 의 핼러윈 시나리오)
 *  GOES 1–8 Å X선 · ≥10 MeV 양성자 시계열은 관측의 모양을 따른 근사 곡선이다 (최고값 · 시각은 관측값). */
import { Color3, Constants, Effect, Mesh, MeshBuilder, Scene, ShaderMaterial, Vector3, VertexData, type LinesMesh } from "@babylonjs/core";

export const FLARE = {
  t0: Date.UTC(2003, 9, 28, 9, 51), hours: 52,
  peak: 1.317,            // 11:10 UT
  light: 8.32 / 60,       // 빛이 1 AU 를 가는 시간 (h)
  sepOnset: 1.47,         // 11:19 UT 양성자 증가 시작 (지상 중성자 모니터 GLE 65 : 11:22 UT)
  cmeLaunch: 1.18,        // 11:02 UT 무렵 (LASCO C2 첫 관측 11:30 UT)
  shock: 20.33,           // 10-29 06:11 UT 급시작
  second: 34.97,          // 10-29 20:49 UT X10 플레어
  sunX: 170,              // 장면 속 태양 위치 (축척 아님)
};

/** GOES 1–8 Å X선 세기 (W/m²) — 지구에서 잰 시각 h */
export function xray(h: number) {
  const bg = 3e-6;
  const pulse = (h0: number, Fp: number, rise: number, dec: number) => h < h0 ? Fp * Math.exp((h - h0) / rise) : Fp * (0.93 * Math.exp(-(h - h0) / dec) + 0.07 * Math.exp(-(h - h0) / (dec * 7)));
  return bg + pulse(FLARE.peak, 1.72e-3 - bg, 0.17, 0.42) + pulse(FLARE.second, 1.0e-3, 0.12, 0.3);
}
/** ≥10 MeV 양성자 (pfu = 입자/cm²·s·sr) */
export function protons(h: number) {
  const ss = (a: number, b: number, x: number) => { const u = Math.max(0, Math.min(1, (x - a) / (b - a))); return u * u * (3 - 2 * u); };
  let lg = 0.2 + (3.55 - 0.2) * ss(FLARE.sepOnset, 4.6, h);                 // 오후까지 수천 pfu
  lg += 0.4 * ss(4.6, 15, h);                                                  // 밤새 천천히 더
  lg += 0.52 * Math.exp(-(((h - 20.4) / 1.6) ** 2)) * 1;      // 충격파가 지날 때 최고 29 500 pfu (06:15 UT)
  if (h > 20.4) lg -= 0.9 * ss(20.4, 34, h);                                    // 줄어든다
  lg += 0.35 * ss(FLARE.second + 0.4, FLARE.second + 5, h);                    // 둘째 플레어
  return Math.pow(10, lg);
}
export const xClass = (F: number) => { const c = F >= 1e-4 ? ["X", 1e-4] : F >= 1e-5 ? ["M", 1e-5] : F >= 1e-6 ? ["C", 1e-6] : F >= 1e-7 ? ["B", 1e-7] : ["A", 1e-8]; return `${c[0]}${(F / (c[1] as number)).toFixed(1)}`; };
/** NOAA 전파 두절 등급 R1(M1) R2(M5) R3(X1) R4(X10) R5(X20) */
export const rScale = (F: number) => (F >= 2e-3 ? 5 : F >= 1e-3 ? 4 : F >= 1e-4 ? 3 : F >= 5e-5 ? 2 : F >= 1e-5 ? 1 : 0);
/** NOAA 태양 복사 폭풍 등급 S1(10 pfu) … S5(10⁵ pfu) */
export const sScale = (p: number) => (p >= 1e5 ? 5 : p >= 1e4 ? 4 : p >= 1e3 ? 3 : p >= 100 ? 2 : p >= 10 ? 1 : 0);
/** D-RAP: 해가 머리 위인 곳에서 1 dB 흡수를 겪는 가장 높은 주파수 (MHz) = 10 log₁₀F + 65 (M1 이상에서) */
export const haf0 = (F: number) => (F < 6e-6 ? 0 : (10 * Math.log10(F) + 65) * Math.min(1, (F - 6e-6) / 4e-6));

/* ── 빛의 앞면 (태양에서 퍼지는 구 껍질) ── */
Effect.ShadersStore.frontVertexShader = `precision highp float; attribute vec3 position; attribute vec3 normal; uniform mat4 world; uniform mat4 worldViewProjection; varying vec3 vN; varying vec3 vP;
void main() { vN = normalize(mat3(world) * normal); vP = (world * vec4(position, 1.0)).xyz; gl_Position = worldViewProjection * vec4(position, 1.0); }`;
Effect.ShadersStore.frontFragmentShader = `precision highp float; varying vec3 vN; varying vec3 vP; uniform vec3 camPos; uniform float amt;
void main() { float f = pow(1.0 - abs(dot(normalize(vN), normalize(camPos - vP))), 7.0); gl_FragColor = vec4(vec3(0.55, 0.75, 1.0) * f * amt, 1.0); }`;

/* ── 고에너지 양성자: 태양 → 파커 나선 → 지구, 그리고 극관으로 ── */
Effect.ShadersStore.sepVertexShader = `precision highp float; attribute vec3 position; attribute vec4 color;
uniform mat4 viewProjection; uniform vec3 A; uniform vec3 B; uniform vec3 C; uniform float time; uniform float front; uniform float dens; uniform float px;
varying float vA;
void main() {
  float s = fract(position.x + time * (0.08 + 0.05 * color.x));
  s = min(s, front);
  vec3 p = (1.0 - s) * (1.0 - s) * A + 2.0 * (1.0 - s) * s * C + s * s * B;
  p += vec3(0.0, position.y, position.z) * (0.4 + 2.6 * s * (1.0 - s));        // 다발의 굵기
  vec4 q = viewProjection * vec4(p, 1.0); gl_Position = q;
  float on = step(color.y, dens) * step(0.001, front);
  vA = on * (s >= front - 0.002 ? 1.6 : 0.8);
  gl_PointSize = on * px * (0.6 + color.z) * clamp(120.0 / q.w, 0.5, 2.5);
}`;
Effect.ShadersStore.sepFragmentShader = `precision highp float; varying float vA; uniform float amt;
void main() { vec2 q = gl_PointCoord - 0.5; float a = smoothstep(0.5, 0.0, length(q)); gl_FragColor = vec4(vec3(1.0, 0.85, 0.45) * a * vA * amt, 1.0); }`;

Effect.ShadersStore.capVertexShader = `precision highp float; attribute vec3 position; attribute vec4 color;
uniform mat4 viewProjection; uniform vec3 P; uniform vec3 E1; uniform vec3 E2; uniform float time; uniform float cut; uniform float dens; uniform float px;
varying float vA;
void main() {
  float phi = position.x * 6.2831853, hs = position.z;
  float lc = radians(mix(cut, 89.0, pow(position.y, 0.7)));                 // 발자국 지자기 위도 (극관 안)
  float L = min(1.0 / pow(cos(lc), 2.0), 60.0);
  float s = fract(color.x + time * (0.16 + 0.1 * color.z));
  float lam = mix(radians(20.0), lc, s);
  float cl = cos(lam), r = min(L * cl * cl, 14.0);
  vec3 d = cos(lam) * cos(phi) * E1 + cos(lam) * sin(phi) * E2 + hs * sin(lam) * P;
  vec4 q = viewProjection * vec4(d * max(r, 1.01), 1.0); gl_Position = q;
  float on = step(color.y, dens);
  vA = on * smoothstep(0.0, 0.25, s) * (r < 1.6 ? 1.5 : 1.0);
  gl_PointSize = on * px * clamp(6.0 / q.w, 0.4, 2.2);
}`;
Effect.ShadersStore.capFragmentShader = `precision highp float; varying float vA; uniform float amt;
void main() { vec2 q = gl_PointCoord - 0.5; float a = smoothstep(0.5, 0.0, length(q)); gl_FragColor = vec4(vec3(1.0, 0.55, 0.95) * a * vA * amt, 1.0); }`;

export interface Flare {
  front: Mesh; sep: Mesh; cap: Mesh; spiral: LinesMesh[];
  set(o: { h: number; t: number; camPos: Vector3; P: Vector3; E1: Vector3; E2: Vector3; cut: number; show: boolean; showSep: boolean; spiral: boolean }): void;
  /** 파커 나선의 조절점 (장면 좌표) */
  ctrl: Vector3;
}

export function makeFlare(scene: Scene): Flare {
  const sunPos = new Vector3(FLARE.sunX, 0, 0);
  const front = MeshBuilder.CreateSphere("front", { diameter: 2, segments: 64 }, scene);
  const fm = new ShaderMaterial("frontM", scene, { vertex: "front", fragment: "front" }, { attributes: ["position", "normal"], uniforms: ["world", "worldViewProjection", "camPos", "amt"], needAlphaBlending: true });
  fm.alphaMode = Constants.ALPHA_ADD; fm.disableDepthWrite = true; fm.backFaceCulling = false; front.material = fm; front.position = sunPos; front.isPickable = false;

  // 파커 나선: 지구에서 태양 쪽으로 가며 새벽 쪽(−y, 장면 −z)으로 휜다 → 태양의 서쪽 반구에 닿는다
  const ctrl = new Vector3(FLARE.sunX * 0.5, 0, -FLARE.sunX * 0.42);
  let seed = 11; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const NP = 5000, pp: number[] = [], pc: number[] = [];
  for (let i = 0; i < NP; i++) { const a = rnd() * 6.283, r = Math.sqrt(rnd()) * 2.2; pp.push(rnd(), r * Math.cos(a), r * Math.sin(a)); pc.push(rnd(), rnd(), rnd(), 1); }
  const sep = new Mesh("sep", scene), sv = new VertexData(); sv.positions = pp; sv.colors = pc; sv.applyToMesh(sep);
  const sm = new ShaderMaterial("sepM", scene, { vertex: "sep", fragment: "sep" }, { attributes: ["position", "color"], uniforms: ["viewProjection", "A", "B", "C", "time", "front", "dens", "px", "amt"], needAlphaBlending: true });
  sm.pointsCloud = true; sm.alphaMode = Constants.ALPHA_ADD; sm.disableDepthWrite = true; sm.setFloat("px", 2.4); sm.setFloat("amt", 0.9);
  sm.setVector3("A", sunPos); sm.setVector3("B", Vector3.Zero()); sm.setVector3("C", ctrl);
  sep.material = sm; sep.isUnIndexed = true; sep.alwaysSelectAsActiveMesh = true; sep.isPickable = false;

  const spiral: LinesMesh[] = [];
  for (let k = 0; k < 5; k++) {
    const dz = (k - 2) * 1.6, pts: Vector3[] = [];
    for (let i = 0; i <= 80; i++) { const s = i / 80, w = 0.4 + 2.6 * s * (1 - s); pts.push(sunPos.scale((1 - s) * (1 - s)).add(ctrl.scale(2 * (1 - s) * s)).add(new Vector3(0, dz * w * 0.5, dz * w * 0.3))); }
    const l = MeshBuilder.CreateLines("spiral", { points: pts }, scene); l.color = new Color3(1, 0.8, 0.4); l.alpha = 0.35; l.isPickable = false; spiral.push(l);
  }

  const NC = 6000, cp: number[] = [], cc: number[] = [];
  for (let i = 0; i < NC; i++) { cp.push(rnd(), rnd(), rnd() < 0.5 ? 1 : -1); cc.push(rnd(), rnd(), rnd(), 1); }
  const cap = new Mesh("capRain", scene), cv = new VertexData(); cv.positions = cp; cv.colors = cc; cv.applyToMesh(cap);
  const cm = new ShaderMaterial("capM", scene, { vertex: "cap", fragment: "cap" }, { attributes: ["position", "color"], uniforms: ["viewProjection", "P", "E1", "E2", "time", "cut", "dens", "px", "amt"], needAlphaBlending: true });
  cm.pointsCloud = true; cm.alphaMode = Constants.ALPHA_ADD; cm.disableDepthWrite = true; cm.setFloat("px", 2.2); cm.setFloat("amt", 0.85);
  cap.material = cm; cap.isUnIndexed = true; cap.alwaysSelectAsActiveMesh = true; cap.isPickable = false;

  return {
    front, sep, cap, spiral, ctrl,
    set(o) {
      // 빛의 앞면: 충격 단계 최고점의 빛이 태양을 떠나 지구에 닿기까지
      const R = (FLARE.sunX * (o.h - (FLARE.peak - FLARE.light))) / FLARE.light;
      const fOn = o.show && R > 0.5 && R < FLARE.sunX * 1.15;
      front.setEnabled(fOn);
      if (fOn) { front.scaling.setAll(R); fm.setVector3("camPos", o.camPos); fm.setFloat("amt", 1.1 * (1 - Math.max(0, (R - FLARE.sunX) / (FLARE.sunX * 0.15)))); }
      // 양성자: 11:0x UT 무렵 태양을 떠나 앞면이 30 분쯤 걸려 도착, 세기는 log(pfu)
      const lp = Math.log10(protons(o.h));
      const fr = Math.max(0, Math.min(1, (o.h - (FLARE.sepOnset - 0.45)) / 0.5));
      sm.setFloat("front", fr); sm.setFloat("time", o.t); sm.setFloat("dens", Math.max(0, Math.min(1, (lp - 0.6) / 3.6)));
      sep.setEnabled(o.show && o.showSep && o.spiral && fr > 0); spiral.forEach(l => l.setEnabled(o.show && o.showSep && o.spiral));
      cm.setVector3("P", o.P); cm.setVector3("E1", o.E1); cm.setVector3("E2", o.E2); cm.setFloat("time", o.t); cm.setFloat("cut", o.cut);
      cm.setFloat("dens", Math.max(0, Math.min(1, (lp - 0.8) / 3.4)));
      cap.setEnabled(o.show && o.showSep && o.h > FLARE.sepOnset);
    },
  };
}
