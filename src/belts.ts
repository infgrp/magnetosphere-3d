/* 밴 앨런대: 갇힌 입자 구름(셰이더로 되튐·표류) · 시험 입자(보리스 적분: 회전·되튐·표류) · 인공위성 궤도
 *
 *  쌍극자 자기력선  r = L cos²λ  위에 갇힌 입자는
 *   ① 자기력선을 감고 돈다 (회전, 자이로 운동)
 *   ② 자기장이 센 극 쪽으로 가다 거울점에서 되튄다 (되튐 운동)  — 거울점 위도 λm 은 적도 피치각 α 로 정해진다:
 *        sin²α = cos⁶λm / √(1 + 3 sin²λm)
 *   ③ 자기장의 기울기와 곡률 때문에 옆으로 흘러 지구를 한 바퀴 돈다 (표류): 전자는 동쪽, 양성자는 서쪽 */
import { Vector4, Color3, Constants, Effect, Mesh, MeshBuilder, Scene, ShaderMaterial, Vector3, VertexData, type LinesMesh, StandardMaterial } from "@babylonjs/core";
import type { V3 } from "./geo";
import { W } from "./world";

Effect.ShadersStore.beltVertexShader = `
precision highp float;
attribute vec3 position; attribute vec4 color;
uniform mat4 viewProjection; uniform float time; uniform vec3 P; uniform vec3 E1; uniform vec3 E2; uniform vec3 C;
uniform float px; uniform vec4 amp; uniform float lshift; uniform float speed;
varying vec3 vCol; varying float vA;
void main() {
  float L = position.x, lm = position.y, ph = position.z, phi0 = color.x, sp = color.y, rn = color.z;
  float a = sp < 0.5 ? amp.x : (sp < 1.5 ? amp.y : amp.z);
  if (sp > 0.5 && sp < 1.5) L = mix(L, 3.2 + (L - 3.2) * 0.75, lshift);
  float isE = step(0.5, sp);
  float wb = mix(1.3, 3.2, isE) / L;                       // 되튐: 전자가 훨씬 빠르다 (화면용으로 줄임)
  float wd = mix(-0.035, 0.06, isE) * L;                   // 표류: 전자 동쪽(+), 양성자 서쪽(−)
  float lam = lm * sin(time * speed * wb + ph);
  float phi = phi0 + time * speed * wd;
  float cl = cos(lam), r = L * cl * cl;
  vec3 p = C + r * (cl * cos(phi) * E1 + cl * sin(phi) * E2 + sin(lam) * P);
  vec4 q = viewProjection * vec4(p, 1.0);
  gl_Position = q;
  float on = step(rn, min(a, 1.0));
  gl_PointSize = on * px * color.w * clamp(26.0 / q.w, 0.6, 4.0);
  vec3 cIn = vec3(1.0, 0.38, 0.2) * 0.42, cOut = mix(vec3(0.3, 0.62, 1.0), vec3(0.62, 0.45, 1.0), rn), cSlot = vec3(0.55, 0.95, 1.0);
  vCol = sp < 0.5 ? cIn : (sp < 1.5 ? cOut : cSlot);
  vA = on * (0.55 + 0.45 * max(1.0, a));
}`;
Effect.ShadersStore.beltFragmentShader = `
precision highp float; varying vec3 vCol; varying float vA; uniform float amt;
void main() { vec2 q = gl_PointCoord - 0.5; float a = smoothstep(0.5, 0.0, length(q)); gl_FragColor = vec4(vCol * a * vA * amt, 1.0); }`;

/** 적도 피치각 → 거울점 위도 */
function mirrorLat(alphaEq: number) {
  const s2 = Math.sin(alphaEq) ** 2;
  let lo = 0, hi = 1.5;
  for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2, sl = Math.sin(m), v = Math.cos(m) ** 6 / Math.sqrt(1 + 3 * sl * sl); if (v > s2) lo = m; else hi = m; }
  return (lo + hi) / 2;
}

export interface Particle { q: number; pos: V3; vel: V3; trail: Vector3[]; line: LinesMesh | null; ball: Mesh; color: Color3; tAcc: number; L: number; alpha: number; laps: number; lastPhi: number; tPhi: number; bounces: number; lastSgn: number; tB: number; driftT: number; bounceT: number; gyroT: number }

export interface Belts {
  mesh: Mesh; mat: ShaderMaterial;
  setBasis(psi: number, ecc: V3): void;
  tick(t: number): void;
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
  const pos: number[] = [], col: number[] = [];
  const add = (n: number, sp: number, Lf: () => number, pancake: number) => {
    for (let i = 0; i < n; i++) {
      const L = Lf();
      // 피치각: 팬케이크 분포 (90° 근처가 많다) · 손실 원뿔 (거울점이 대기 100 km 아래면 사라진다)
      const al = Math.PI / 2 - Math.abs(gauss()) * pancake;
      let lm = mirrorLat(Math.max(0.05, al));
      const lmax = Math.acos(Math.sqrt(Math.min(1, 1.016 / L)));
      if (lm > lmax) lm = lmax * (0.6 + 0.4 * rnd());
      pos.push(L, lm, rnd() * Math.PI * 2);
      col.push(rnd() * Math.PI * 2, sp, rnd(), 0.6 + rnd() * 0.9);
    }
  };
  add(20000, 0, () => Math.min(2.6, Math.max(1.12, 1.55 + gauss() * 0.32)), 0.55);
  add(46000, 1, () => Math.min(7.8, Math.max(3.0, 4.6 + gauss() * 0.95)), 0.7);
  add(9000, 2, () => 2.3 + rnd() * 1.1, 0.7);
  const mesh = new Mesh("belts", scene), vd = new VertexData(); vd.positions = pos; vd.colors = col; vd.applyToMesh(mesh);
  const mat = new ShaderMaterial("beltM", scene, { vertex: "belt", fragment: "belt" }, { attributes: ["position", "color"], uniforms: ["viewProjection", "time", "P", "E1", "E2", "C", "px", "amp", "lshift", "speed", "amt"], needAlphaBlending: true });
  mat.pointsCloud = true; mat.alphaMode = Constants.ALPHA_ADD; mat.disableDepthWrite = true; mat.setFloat("px", 3.0); mat.setFloat("amt", 0.22);
  mesh.material = mat; mesh.isUnIndexed = true; mesh.alwaysSelectAsActiveMesh = true; mesh.isPickable = false;

  let basis = { p: [0, 0, 1] as V3, e1: [1, 0, 0] as V3, e2: [0, 1, 0] as V3 };
  const toW = (l: V3) => W([l[0] * basis.e1[0] + l[1] * basis.e2[0] + l[2] * basis.p[0], l[0] * basis.e1[1] + l[1] * basis.e2[1] + l[2] * basis.p[1], l[0] * basis.e1[2] + l[1] * basis.e2[2] + l[2] * basis.p[2]]);

  const mkBall = (c: Color3) => { const b = MeshBuilder.CreateSphere("pball", { diameter: 0.13 }, scene); const m = new StandardMaterial("pbm", scene); m.emissiveColor = c; m.disableLighting = true; b.material = m; b.isPickable = false; return b; };
  const particles: Particle[] = [
    { q: -1, color: new Color3(0.4, 0.8, 1), ball: mkBall(new Color3(0.4, 0.8, 1)) } as Particle,
    { q: +1, color: new Color3(1, 0.45, 0.3), ball: mkBall(new Color3(1, 0.45, 0.3)) } as Particle,
  ];

  const B: Belts = {
    mesh, mat, amp: { inner: 1, outer: 1, slot: 0 }, lshift: 0, speed: 1, particles,
    setBasis(psi, ecc) {
      basis = { p: [Math.sin(psi), 0, Math.cos(psi)], e1: [Math.cos(psi), 0, -Math.sin(psi)], e2: [0, 1, 0] };
      mat.setVector3("P", W(basis.p)); mat.setVector3("E1", W(basis.e1)); mat.setVector3("E2", W(basis.e2)); mat.setVector3("C", W(ecc));
    },
    tick(t) {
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
