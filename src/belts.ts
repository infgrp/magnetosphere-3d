/* 밴 앨런대: 갇힌 입자 구름(셰이더로 되튐·표류) · 시험 입자(보리스 적분: 회전·되튐·표류) · 인공위성 궤도
 *
 *  쌍극자 자기력선  r = L cos²λ  위에 갇힌 입자는
 *   ① 자기력선을 감고 돈다 (회전, 자이로 운동)
 *   ② 자기장이 센 극 쪽으로 가다 거울점에서 되튄다 (되튐 운동)  — 거울점 위도 λm 은 적도 피치각 α 로 정해진다:
 *        sin²α = cos⁶λm / √(1 + 3 sin²λm)
 *   ③ 자기장의 기울기와 곡률 때문에 옆으로 흘러 지구를 한 바퀴 돈다 (표류): 전자는 동쪽, 양성자는 서쪽 */
import { Vector4, Color3, Constants, Effect, Mesh, MeshBuilder, RawTexture, Scene, ShaderMaterial, Texture, Vector3, VertexData, type LinesMesh, StandardMaterial } from "@babylonjs/core";
import { SH, type ShellResult } from "./shellSpec";
import type { V3 } from "./geo";
import { W } from "./world";

/* 빛나는 띠 (부피 광선 추적): 편심 쌍극자 좌표에서 L = r / cos²λ 로 밀도를 정해 시선 따라 더한다
 *  안쪽 띠(양성자) L ≈ 1.6, 바깥 띠(전자) L ≈ 4.6, 그 사이 틈. 같은 L 의 자기력선을 따라 퍼지므로 단면이 초승달 모양이 된다.
 *  카메라 쪽 부채꼴을 잘라 내면 그 단면이 보인다 */
Effect.ShadersStore.beltVolVertexShader = `
precision highp float; attribute vec3 position; uniform mat4 world; uniform mat4 worldViewProjection; varying vec3 vP;
void main() { vP = (world * vec4(position, 1.0)).xyz; gl_Position = worldViewProjection * vec4(position, 1.0); }`;
Effect.ShadersStore.beltVolFragmentShader = `
precision highp float; varying vec3 vP;
uniform vec3 camPos; uniform vec3 P; uniform vec3 E1; uniform vec3 E2; uniform vec3 C0; uniform float time; uniform vec4 amp; uniform float lshift; uniform float cut; uniform float amt; uniform float Rv;
float h3(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float vn(vec3 x) { vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(h3(i), h3(i + vec3(1, 0, 0)), f.x), mix(h3(i + vec3(0, 1, 0)), h3(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(h3(i + vec3(0, 0, 1)), h3(i + vec3(1, 0, 1)), f.x), mix(h3(i + vec3(0, 1, 1)), h3(i + vec3(1, 1, 1)), f.x), f.y), f.z); }
void main() {
  vec3 ro = camPos, rd = normalize(vP - camPos);
  vec3 oc = ro - C0; float b = dot(oc, rd), c = dot(oc, oc) - Rv * Rv, h = b * b - c;
  if (h < 0.0) discard;
  h = sqrt(h); float t0 = max(0.0, -b - h), t1 = -b + h;
  float be = dot(ro, rd), he = be * be - dot(ro, ro) + 1.0;                 // 지구(반지름 1)에서 멈춘다
  if (he > 0.0) { float te = -be - sqrt(he); if (te > 0.0) t1 = min(t1, te); }
  if (t1 <= t0) discard;
  vec2 cd = normalize(vec2(dot(camPos - C0, E1), dot(camPos - C0, E2)) + 1e-6);
  float doCut = cut * smoothstep(6.5, 8.0, length(camPos - C0));            // 띠 안에 들어오면 자르지 않는다
  const int N = 40;
  float ns = length(camPos - C0) < 8.0 ? 28.0 : 40.0;                     // 화면을 가득 채울 때는 표본을 줄인다
  float dt = (t1 - t0) / ns, jit = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
  vec3 acc = vec3(0.0);
  for (int i = 0; i < N; i++) {
    if (float(i) >= ns) break;
    vec3 p = ro + rd * (t0 + (float(i) + jit) * dt) - C0;
    float z = dot(p, P), x = dot(p, E1), y = dot(p, E2), r = length(p);
    if (r < 1.0) continue;
    float s = z / r, L = r / max(1e-3, 1.0 - s * s), rh = length(vec2(x, y));
    // 부채꼴 자르기: 카메라 쪽 약 100° (경계는 부드럽게)
    float keep = 1.0;
    if (doCut > 0.01 && rh > 1e-4) keep = mix(1.0, smoothstep(0.66, 0.6, dot(vec2(x, y) / rh, cd)), doCut);
    if (keep < 0.01 || L > 8.5) continue;
    float az = atan(y, x);
    float di = exp(-pow((L - 1.6) / 0.36, 2.0)) * exp(-pow(s / 0.45, 2.0)) * smoothstep(1.1, 1.3, L) * amp.x;
    float Lo = mix(L, 3.2 + (L - 3.2) / 0.75, lshift);
    float dO = exp(-pow((Lo - 4.6) / 1.0, 2.0)) * exp(-pow(s / 0.58, 2.0)) * amp.y;
    float ds = exp(-pow((L - 2.8) / 0.35, 2.0)) * exp(-pow(s / 0.5, 2.0)) * amp.z;
    if (di + dO + ds < 0.004) continue;
    // 표류하며 흐르는 결: 양성자는 서쪽, 전자는 동쪽으로 (노이즈 한 번으로 둘 다)
    float n = vn(vec3(L * (L < 2.8 ? 6.0 : 2.4), (az + (L < 2.8 ? 0.06 : -0.1) * time) * (L < 2.8 ? 5.0 : 7.0), s * 5.0));
    vec3 cO = mix(vec3(0.25, 0.75, 1.0), vec3(0.45, 0.3, 1.0), smoothstep(3.6, 6.0, Lo));   // 안쪽은 하늘색, 바깥은 보랏빛
    acc += (vec3(1.0, 0.35, 0.08) * di * (0.4 + 1.2 * n) * 0.8 + cO * dO * (0.3 + 1.4 * n * n) * 0.32 + vec3(0.7, 0.45, 1.0) * ds * 0.3) * keep * dt;
  }
  // 색을 지키는 톤 매핑: 가장 밝은 채널로 눌러 하얗게 타지 않게
  acc *= amt;
  float l = max(acc.r, max(acc.g, acc.b));
  vec3 o = l > 1e-5 ? acc * (1.0 - exp(-l * 1.6)) / l : vec3(0.0);
  gl_FragColor = vec4(o * 1.15, 1.0);
}`;

/* 갇힌 입자 구름: IGRF 표류 껍질 표(magWorker)를 따라 움직인다
 *  posTex: 행 = (L, 자기 경도) 자기력선 하나, 열 = 남쪽 끝 → 북쪽 끝 64 점 (ECEF xyz, |B|)
 *  mirTex: 행 = 같은 자기력선, 열 = 거울점 세기 Bm 단계 → (남 거울점 위치, 북 거울점 위치, 남 손실, 북 손실)
 *  입자: L · Bm 단계는 지키고(단열 불변량), 자기 경도는 표류로 바뀌며, 두 거울점 사이를 되튄다 */
Effect.ShadersStore.beltVertexShader = `
precision highp float;
attribute vec3 position; attribute vec4 color;
uniform mat4 viewProjection; uniform float time; uniform vec3 R0; uniform vec3 R1; uniform vec3 R2;
uniform sampler2D posTex; uniform sampler2D mirTex; uniform float NS; uniform float NM; uniform float NL; uniform float NLON; uniform float NROW; uniform float lnLmin; uniform float lnLr;
uniform float px; uniform vec4 amp; uniform float lshift; uniform float speed;
varying vec3 vCol; varying float vA;
vec4 pT(float i, float row) { return texture2D(posTex, vec2((i + 0.5) / NS, (row + 0.5) / NROW)); }
vec4 mT(float j, float row) { return texture2D(mirTex, vec2((j + 0.5) / NM, (row + 0.5) / NROW)); }
vec3 along(float row, float lev, float bph, out float lost, out float side) {
  float j0 = floor(lev);
  vec4 m = mix(mT(j0, row), mT(min(j0 + 1.0, NM - 1.0), row), lev - j0);
  float sb = sin(bph);
  float s = mix(m.x, m.y, 0.5 + 0.5 * sb);
  float i0 = floor(s);
  vec3 p = mix(pT(i0, row).xyz, pT(min(i0 + 1.0, NS - 1.0), row).xyz, s - i0);
  lost = max(m.z, m.w) > 1.5 ? 2.0 : (sb < 0.0 ? m.z : m.w);
  side = abs(sb);
  return p;
}
void main() {
  float L = position.x, lev = position.y * (NM - 1.0), ph = position.z, lon0 = color.x, sp = color.y, rn = color.z;
  float a = sp < 0.5 ? amp.x : (sp < 1.5 ? amp.y : amp.z);
  if (sp > 0.5 && sp < 1.5) L = mix(L, 3.2 + (L - 3.2) * 0.75, lshift);
  float li = clamp((log(L) - lnLmin) / lnLr * (NL - 1.0), 0.0, NL - 1.0);
  float lr = min(NL - 1.0, floor(li + fract(rn * 7.31)));          // 이웃 껍질로 확률적으로 나눠 매끈하게
  float isE = step(0.5, sp);
  float wb = mix(1.3, 3.2, isE) / L;                                  // 되튐 (전자가 빠르다 · 화면용으로 줄임)
  float wd = mix(-0.035, 0.06, isE) * L;                              // 표류: 전자 동쪽(+) · 양성자 서쪽(−)
  float lon = fract(lon0 + time * speed * wd / 6.2831853) * NLON;
  float l0 = floor(lon), lf = lon - l0, l1 = mod(l0 + 1.0, NLON);
  float bph = time * speed * wb + ph, la, lb, sa, sb;
  vec3 ea = along(lr * NLON + l0, lev, bph, la, sa), eb = along(lr * NLON + l1, lev, bph, lb, sb);
  vec3 e = mix(ea, eb, lf);
  e *= 1.0 + (fract(rn * 13.7) - 0.5) * lnLr / (NL - 1.0) * 0.9;     // 껍질 사이 틈 메우기
  vec3 w = e.x * R0 + e.y * R1 + e.z * R2;
  vec4 q = viewProjection * vec4(w, 1.0);
  gl_Position = q;
  float valid = step(max(la, lb), 1.5);
  float on = step(rn, min(a, 1.0)) * valid;
  // 거울점이 대기(100 km)보다 아래인 쪽 끝 = 대기로 떨어지는 입자 (남대서양 이상대에서 많다)
  float alt = length(e) - 1.0;
  float spark = mix(la, lb, lf) > 0.5 ? smoothstep(0.03, 0.004, alt) : 0.0;
  gl_PointSize = on * px * color.w * clamp(26.0 / q.w, 0.6, 4.0) * (1.0 + 0.25 * spark);
  vec3 cIn = vec3(1.0, 0.38, 0.2) * 0.42, cOut = mix(vec3(0.3, 0.62, 1.0), vec3(0.62, 0.45, 1.0), rn), cSlot = vec3(0.55, 0.95, 1.0);
  vCol = mix(sp < 0.5 ? cIn : (sp < 1.5 ? cOut : cSlot), vec3(1.0, 0.95, 0.55) * 1.6, spark);
  vA = on * (0.55 + 0.45 * max(1.0, a));
}`;
Effect.ShadersStore.beltFragmentShader = `
precision highp float; varying vec3 vCol; varying float vA; uniform float amt;
void main() { vec2 q = gl_PointCoord - 0.5; float a = smoothstep(0.5, 0.0, length(q)); gl_FragColor = vec4(vCol * a * vA * amt, 1.0); }`;

export interface Particle { q: number; pos: V3; vel: V3; trail: Vector3[]; line: LinesMesh | null; ball: Mesh; color: Color3; tAcc: number; L: number; alpha: number; laps: number; lastPhi: number; tPhi: number; bounces: number; lastSgn: number; tB: number; driftT: number; bounceT: number; gyroT: number }

export interface Belts {
  mesh: Mesh; mat: ShaderMaterial;
  setBasis(psi: number, ecc: V3): void;
  /** IGRF 표류 껍질 표를 받는다 (워커 결과) */
  setShells(r: ShellResult): void;
  /** 지구 고정(ECEF) → GSM 회전 */
  setEcef(M: V3[]): void;
  ready: boolean;
  tick(t: number): void;
  /** 빛나는 띠 부피: 켜기 · 카메라 위치 · 카메라 쪽 부채꼴 자르기 · 밝기 */
  setVolume(o: { on: boolean; camPos: Vector3; cut: boolean; amt: number }): void;
  amp: { inner: number; outer: number; slot: number }; lshift: number; speed: number;
  particles: Particle[];
  resetParticles(L: number, alphaDeg: number): void;
  tickParticles(dt: number, speed: number): void;
  showParticles(v: boolean): void;
  orbits: { root: Mesh[]; sats: { mesh: Mesh; r: number; inc: number; node: number; period: number }[] };
  setOrbits(spin: V3, hoursUT: number, show: boolean): void;
}

const K = 300;           // |q/m|·B₀ (화면용: 회전 반지름을 크게 과장)

export function makeBelts(scene: Scene): Belts {
  let seed = 3; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-9)) * Math.cos(2 * Math.PI * rnd());
  // 입자: (L, 거울점 단계 j, 되튐 위상) + (처음 자기 경도, 종류, 난수, 크기). j 는 껍질 표가 오면 채운다
  const pos: number[] = [], col: number[] = [], alphas: number[] = [];
  const add = (n: number, sp: number, Lf: () => number, pancake: number) => {
    for (let i = 0; i < n; i++) {
      // 적도 피치각: 팬케이크 분포 (90° 근처가 많다)
      alphas.push(Math.max(0.06, Math.PI / 2 - Math.abs(gauss()) * pancake));
      pos.push(Lf(), 0, rnd() * Math.PI * 2);
      col.push(rnd(), sp, rnd(), 0.6 + rnd() * 0.9);
    }
  };
  add(30000, 0, () => Math.min(2.7, Math.max(1.12, 1.6 + gauss() * 0.32)), 0.75);
  add(56000, 1, () => Math.min(7.5, Math.max(3.0, 4.6 + gauss() * 0.95)), 0.8);
  add(9000, 2, () => 2.3 + rnd() * 1.1, 0.8);
  const mesh = new Mesh("belts", scene), vd = new VertexData(); vd.positions = pos; vd.colors = col; vd.applyToMesh(mesh, true);
  const mat = new ShaderMaterial("beltM", scene, { vertex: "belt", fragment: "belt" }, { attributes: ["position", "color"], uniforms: ["viewProjection", "time", "R0", "R1", "R2", "NS", "NM", "NL", "NLON", "NROW", "lnLmin", "lnLr", "px", "amp", "lshift", "speed", "amt"], samplers: ["posTex", "mirTex"], needAlphaBlending: true });
  mat.pointsCloud = true; mat.alphaMode = Constants.ALPHA_ADD; mat.disableDepthWrite = true; mat.setFloat("px", 3.0); mat.setFloat("amt", 0.2);
  mat.setFloat("NS", SH.NS); mat.setFloat("NM", SH.NM); mat.setFloat("NL", SH.NL); mat.setFloat("NLON", SH.NLON); mat.setFloat("NROW", SH.NL * SH.NLON);
  mat.setFloat("lnLmin", Math.log(SH.Lmin)); mat.setFloat("lnLr", Math.log(SH.Lmax / SH.Lmin));
  mesh.material = mat; mesh.isUnIndexed = true; mesh.alwaysSelectAsActiveMesh = true; mesh.isPickable = false;
  let posTex: RawTexture | null = null, mirTex: RawTexture | null = null;

  // 빛나는 띠 부피 (입자 구름과 함께 켜지고 꺼진다)
  const RV = 8.6;
  const vol = MeshBuilder.CreateSphere("beltVol", { diameter: 2, segments: 24 }, scene); vol.parent = mesh; vol.scaling.setAll(RV); vol.isPickable = false;
  const vm = new ShaderMaterial("beltVolM", scene, { vertex: "beltVol", fragment: "beltVol" }, { attributes: ["position"], uniforms: ["world", "worldViewProjection", "camPos", "P", "E1", "E2", "C0", "time", "amp", "lshift", "cut", "amt", "Rv"], needAlphaBlending: true });
  vm.alphaMode = Constants.ALPHA_ADD; vm.disableDepthWrite = true; vm.backFaceCulling = true; vm.cullBackFaces = false;   // 안쪽 면만 → 카메라가 안에 있어도 그린다
  vm.setFloat("Rv", RV); vm.setFloat("amt", 1); vm.setFloat("cut", 1);
  vol.material = vm; vol.alwaysSelectAsActiveMesh = true;

  let basis = { p: [0, 0, 1] as V3, e1: [1, 0, 0] as V3, e2: [0, 1, 0] as V3 };
  const toW = (l: V3) => W([l[0] * basis.e1[0] + l[1] * basis.e2[0] + l[2] * basis.p[0], l[0] * basis.e1[1] + l[1] * basis.e2[1] + l[2] * basis.p[1], l[0] * basis.e1[2] + l[1] * basis.e2[2] + l[2] * basis.p[2]]);

  const mkBall = (c: Color3) => { const b = MeshBuilder.CreateSphere("pball", { diameter: 0.13 }, scene); const m = new StandardMaterial("pbm", scene); m.emissiveColor = c; m.disableLighting = true; b.material = m; b.isPickable = false; return b; };
  const particles: Particle[] = [
    { q: -1, color: new Color3(0.4, 0.8, 1), ball: mkBall(new Color3(0.4, 0.8, 1)) } as Particle,
    { q: +1, color: new Color3(1, 0.45, 0.3), ball: mkBall(new Color3(1, 0.45, 0.3)) } as Particle,
  ];

  const B: Belts = {
    mesh, mat, amp: { inner: 1, outer: 1, slot: 0 }, lshift: 0, speed: 1, particles, ready: false,
    setShells(r) {
      const rows = SH.NL * SH.NLON, mk = (d: Float32Array, w: number) => RawTexture.CreateRGBATexture(d, w, rows, scene, false, false, Texture.NEAREST_SAMPLINGMODE, Constants.TEXTURETYPE_FLOAT);
      posTex?.dispose(); mirTex?.dispose();
      posTex = mk(r.pos, SH.NS); mirTex = mk(r.mir, SH.NM);
      mat.setTexture("posTex", posTex); mat.setTexture("mirTex", mirTex);
      // 거울점 단계 j = ln(Bm / Blo) / ln(Bhi / Blo),  Bm = B적도 / sin²α  (B적도 ≈ Blo). 1 을 넘으면 어디서나 손실 원뿔 → 다시 뽑는다
      const lnr = Math.log(SH.Lmax / SH.Lmin);
      for (let i = 0; i < alphas.length; i++) {
        const L = pos[3 * i], li = Math.max(0, Math.min(SH.NL - 1, Math.round((Math.log(L / SH.Lmin) / lnr) * (SH.NL - 1))));
        const span = Math.log(r.Bhi[li] / r.Blo[li]);
        let j = Math.log(1 / Math.sin(alphas[i]) ** 2) / span;
        if (j > 0.985) j = 0.9 * rnd();
        pos[3 * i + 1] = Math.max(0, Math.min(1, j));
      }
      mesh.updateVerticesData("position", pos);
      B.ready = true;
    },
    setEcef(M) {
      // ECEF 기저 k 의 GSM 상 = M 의 k 열 → 장면 좌표
      for (let k = 0; k < 3; k++) mat.setVector3("R" + k, W([M[0][k], M[1][k], M[2][k]]));
    },
    setBasis(psi, ecc) {
      basis = { p: [Math.sin(psi), 0, Math.cos(psi)], e1: [Math.cos(psi), 0, -Math.sin(psi)], e2: [0, 1, 0] };
      const c0 = W(ecc);
      vm.setVector3("P", W(basis.p)); vm.setVector3("E1", W(basis.e1)); vm.setVector3("E2", W(basis.e2)); vm.setVector3("C0", c0);
      vol.position.copyFrom(c0);
    },
    setVolume(o) {
      vol.setEnabled(o.on); vm.setVector3("camPos", o.camPos); vm.setFloat("cut", o.cut ? 1 : 0); vm.setFloat("amt", o.amt);
      mat.setFloat("amt", o.on ? 0.12 : 0.2);
    },
    tick(t) {
      vm.setFloat("time", t); vm.setFloat("lshift", B.lshift); vm.setVector4("amp", new Vector4(B.amp.inner, B.amp.outer, B.amp.slot, 0));
      mat.setFloat("time", t); mat.setFloat("speed", B.speed); mat.setFloat("lshift", B.lshift);
      mat.setVector4("amp", new Vector4(B.amp.inner, B.amp.outer, B.amp.slot, 0));
    },
    resetParticles(L, alphaDeg) {
      const a = (alphaDeg * Math.PI) / 180, v = 2.2;
      particles.forEach((p, i) => {
        const L0 = i === 0 ? L : Math.max(1.6, L * 0.62);
        p.L = L0; p.alpha = alphaDeg; p.pos = [L0, 0, 0]; p.vel = [0, v * Math.sin(a), v * Math.cos(a)];
        p.trail = Array.from({ length: 1400 }, () => toW(p.pos)); p.tAcc = 0; p.laps = 0; p.lastPhi = 0; p.tPhi = 0; p.bounces = 0; p.lastSgn = 1; p.tB = 0;
        p.driftT = 0; p.bounceT = 0; p.gyroT = (2 * Math.PI * L0 ** 3) / K;
        if (!p.line) { p.line = MeshBuilder.CreateLines("trail", { points: p.trail, updatable: true }, scene); p.line.color = p.color; p.line.alpha = 0.9; p.line.isPickable = false; p.line.alwaysSelectAsActiveMesh = true; }
      });
    },
    tickParticles(dt, speed) {
      const h = 0.0025;
      for (const p of particles) {
        if (!p.pos) continue;
        let n = Math.min(4000, Math.ceil((dt * speed) / h));
        const qk = (p.q * K * h) / 2;
        let [x, y, z] = p.pos, [vx, vy, vz] = p.vel;
        while (n-- > 0) {
          // 쌍극자 장 (모멘트 −z, 세기 1): B = (3(m·r̂)r̂ − m)/r³
          const r2 = x * x + y * y + z * z, r = Math.sqrt(r2), r5 = r2 * r2 * r, md = -z;
          const bx = (3 * md * x) / r5, by = (3 * md * y) / r5, bz = (3 * md * z + r2) / r5;
          const tx = qk * bx, ty = qk * by, tz = qk * bz, t2 = tx * tx + ty * ty + tz * tz, s = 2 / (1 + t2);
          const px = vx + (vy * tz - vz * ty), py = vy + (vz * tx - vx * tz), pz = vz + (vx * ty - vy * tx);
          vx += (py * tz - pz * ty) * s; vy += (pz * tx - px * tz) * s; vz += (px * ty - py * tx) * s;
          x += vx * h; y += vy * h; z += vz * h;
          p.tPhi += h; p.tB += h;
          const sg = Math.sign(z) || 1;
          if (sg !== p.lastSgn) { p.lastSgn = sg; p.bounces++; if (p.bounces % 2 === 0) { p.bounceT = p.tB; p.tB = 0; } }
          const phi = Math.atan2(y, x);
          if (p.lastPhi > 2.5 && phi < -2.5 || p.lastPhi < -2.5 && phi > 2.5) { p.laps++; p.driftT = p.tPhi; p.tPhi = 0; }
          p.lastPhi = phi;
          p.tAcc += h;
          if (p.tAcc > 0.012) { p.tAcc = 0; p.trail.shift(); p.trail.push(toW([x, y, z])); }
        }
        p.pos = [x, y, z]; p.vel = [vx, vy, vz];
        p.ball.position = toW(p.pos);
        if (p.line) MeshBuilder.CreateLines("trail", { points: p.trail, instance: p.line });
      }
    },
    showParticles(v) { particles.forEach(p => { p.ball.setEnabled(v); p.line?.setEnabled(v); }); },
    orbits: { root: [], sats: [] },
    setOrbits(spin, hoursUT, show) {
      const o = B.orbits;
      if (!o.root.length) {
        const defs = [{ name: "ISS", r: 1 + 420 / 6371, inc: 51.6, node: 40, period: 1.54, c: "#ffffff" }, { name: "GPS", r: 26560 / 6371, inc: 55, node: 110, period: 11.97, c: "#9dff8a" }, { name: "정지 궤도", r: 42164 / 6371, inc: 0, node: 0, period: 23.93, c: "#ffd84a" }];
        for (const d of defs) {
          const ring = MeshBuilder.CreateTorus("orbit", { diameter: 2 * d.r, thickness: 0.012 * Math.max(1, d.r / 2), tessellation: 160 }, scene);
          const m = new StandardMaterial("om", scene); m.emissiveColor = Color3.FromHexString(d.c); m.disableLighting = true; m.alpha = 0.55; ring.material = m; ring.isPickable = false;
          const sat = MeshBuilder.CreateBox("sat", { size: 0.09 }, scene); sat.material = m; sat.isPickable = false;
          (ring as any).def = d; o.root.push(ring); o.sats.push({ mesh: sat, r: d.r, inc: d.inc, node: d.node, period: d.period });
        }
      }
      // 궤도면: 자전축 s 에 대해 경사각 inc. 궤도면의 법선 n = cos(inc) s + sin(inc) u (u: s 에 수직인 고정 방향)
      const s = W(spin).normalize(), ref = Math.abs(s.y) < 0.9 ? new Vector3(0, 1, 0) : new Vector3(1, 0, 0);
      const u0 = Vector3.Cross(s, ref).normalize(), v0 = Vector3.Cross(s, u0).normalize();
      o.root.forEach((ring, i) => {
        const sat = o.sats[i], d = (ring as any).def, nd = (d.node * Math.PI) / 180, inc = (d.inc * Math.PI) / 180;
        const u = u0.scale(Math.cos(nd)).add(v0.scale(Math.sin(nd)));          // 승교점 방향
        const nrm = s.scale(Math.cos(inc)).add(Vector3.Cross(u, s).scale(Math.sin(inc))).normalize();
        const w = Vector3.Cross(nrm, u).normalize();
        ring.position.setAll(0);
        const yAxis = nrm, zAxis = u, xAxis = Vector3.Cross(yAxis, zAxis);
        ring.rotationQuaternion = null; ring.rotation = Vector3.RotationFromAxis(xAxis, yAxis, zAxis);
        const ang = ((hoursUT / sat.period) % 1) * 2 * Math.PI;
        sat.mesh.position = u.scale(sat.r * Math.cos(ang)).add(w.scale(sat.r * Math.sin(ang)));
        ring.setEnabled(show); sat.mesh.setEnabled(show);
      });
    },
  };
  return B;
}
