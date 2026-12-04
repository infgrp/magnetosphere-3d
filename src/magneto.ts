/* 자기권: 자기권계면 · 활 모양 충격파 · 자기력선 · 태양풍 입자 · 얼어붙은 IMF 선 · 고리 전류 · 플라스마 판 · CME */
import { TransformNode, Color3, Constants, CreateGreasedLine, Effect, GreasedLineMeshColorMode, Mesh, Scene, ShaderMaterial, Vector3, VertexData, type GreasedLineBaseMesh, MeshBuilder, StandardMaterial, LinesMesh } from "@babylonjs/core";
import { BS_RATIO, mpR, type FieldCfg, type LineSet, sheetZ } from "./field";

/* ── 반투명 경계면: 가장자리가 밝은 프레넬 ── */
Effect.ShadersStore.shellVertexShader = `
precision highp float; attribute vec3 position; attribute vec3 normal; uniform mat4 world; uniform mat4 worldViewProjection; varying vec3 vN; varying vec3 vP;
void main() { vP = (world * vec4(position, 1.0)).xyz; vN = normalize(mat3(world) * normal); gl_Position = worldViewProjection * vec4(position, 1.0); }`;
Effect.ShadersStore.shellFragmentShader = `
precision highp float; varying vec3 vN; varying vec3 vP; uniform vec3 camPos; uniform vec3 col; uniform float amt; uniform float cut; uniform float time; uniform float tailFade;
void main() {
  if (cut > 0.5 && vP.z > 0.0) discard;
  vec3 v = normalize(camPos - vP);
  float f = 1.0 - abs(dot(normalize(vN), v));
  float a = (0.03 + 0.6 * pow(f, 3.0));
  // 경계를 따라 흘러가는 옅은 줄무늬
  float st = 0.82 + 0.18 * sin(vP.x * 0.9 + time * 2.0);
  a *= st * smoothstep(-tailFade, -tailFade * 0.55, vP.x);
  gl_FragColor = vec4(col * a * amt, 1.0);
}`;

/* ── 입자(점) ── */
Effect.ShadersStore.dotsVertexShader = `
precision highp float; attribute vec3 position; attribute vec4 color; uniform mat4 viewProjection; uniform mat4 world; uniform float px; varying vec4 vC;
void main() { vC = color; vec4 p = viewProjection * world * vec4(position, 1.0); gl_Position = p; gl_PointSize = px * color.a * clamp(40.0 / p.w, 0.6, 2.0); }`;
Effect.ShadersStore.dotsFragmentShader = `
precision highp float; varying vec4 vC; uniform float amt;
void main() { vec2 q = gl_PointCoord - 0.5; float d = length(q); float a = smoothstep(0.5, 0.05, d); gl_FragColor = vec4(vC.rgb * a * amt, 1.0); }`;

/** x 축을 축으로 하는 회전면 r(θ) (Babylon 좌표: GSM y → z, z → y) */
function revolve(name: string, scene: Scene, R: (cosT: number) => number, xMin: number, nT = 90, nP = 72) {
  const pos: number[] = [], idx: number[] = [];
  // θ 를 x 가 xMin 이 되는 데까지
  let thMax = Math.PI * 0.98;
  for (let th = 0.01; th < Math.PI; th += 0.002) { const r = R(Math.cos(th)); if (r * Math.cos(th) < xMin) { thMax = th; break; } }
  for (let i = 0; i <= nT; i++) {
    const th = (i / nT) * thMax, r = R(Math.cos(th)), x = r * Math.cos(th), rho = r * Math.sin(th);
    for (let j = 0; j <= nP; j++) { const ph = (j / nP) * 2 * Math.PI; pos.push(x, rho * Math.cos(ph), rho * Math.sin(ph)); }
  }
  for (let i = 0; i < nT; i++) for (let j = 0; j < nP; j++) { const a = i * (nP + 1) + j, b = a + nP + 1; idx.push(a, b, a + 1, a + 1, b, b + 1); }
  const m = new Mesh(name, scene), vd = new VertexData(), nor: number[] = [];
  VertexData.ComputeNormals(pos, idx, nor); vd.positions = pos; vd.indices = idx; vd.normals = nor; vd.applyToMesh(m, true);
  return m;
}

export interface Magneto {
  setShape(R0: number, tailLen: number): void;
  setLines(L: LineSet, c: FieldCfg): void;
  tick(dt: number, t: number, camPos: Vector3): void;
  show(o: Partial<Record<"mp" | "bs" | "lines" | "wind" | "imf" | "rc" | "ps" | "cme" | "xline", boolean>>): void;
  wind: { v: number; n: number; by: number; bz: number };
  cut: boolean;
  rcAmt: number;           // 고리 전류 세기 (0 ~ 1)
  /** CME 충격파가 부딪친 순간의 번쩍임 (0 ~ 1) */
  hit: number;
  /** 자기권계면이 정지 궤도 안까지 눌린 정도 (0 ~ 1) — 붉게 달아오른다 */
  alarm: number;
  cmeX: number | null;     // CME 앞면 x (없으면 null)
  /** CME 크기 배율 (없으면 거리로 어림) */
  cmeK: number | null;
  R0: number;
  lineAlpha: number;
  setLineAlpha(a: number): void;
  meshes: { mp: Mesh; bs: Mesh };
}

export function makeMagneto(scene: Scene): Magneto {
  const shellMat = (name: string, col: Color3) => {
    const m = new ShaderMaterial(name, scene, { vertex: "shell", fragment: "shell" }, { attributes: ["position", "normal"], uniforms: ["world", "worldViewProjection", "camPos", "col", "amt", "cut", "time", "tailFade"], needAlphaBlending: true });
    m.alphaMode = Constants.ALPHA_ADD; m.disableDepthWrite = true; m.backFaceCulling = false; m.setColor3("col", col); m.setFloat("amt", 1); m.setFloat("cut", 0); m.setFloat("tailFade", 60);
    return m;
  };
  const mpMat = shellMat("mpM", new Color3(0.25, 0.75, 1.0)), bsMat = shellMat("bsM", new Color3(0.9, 0.45, 0.8));
  bsMat.setFloat("amt", 0.55);
  let mp = new Mesh("mp", scene), bs = new Mesh("bs", scene);

  // 자기력선 무리
  let lineMeshes: GreasedLineBaseMesh[] = [];
  // 태양풍 입자
  const NW = 9000, wp = new Float32Array(NW * 3), wc = new Float32Array(NW * 4), age = new Float32Array(NW), gp = new Float32Array(NW * 3);
  const windMesh = new Mesh("wind", scene), wvd = new VertexData(); wvd.positions = wp; wvd.colors = wc; wvd.applyToMesh(windMesh, true);
  const dotsMat = (name: string, px: number) => { const m = new ShaderMaterial(name, scene, { vertex: "dots", fragment: "dots" }, { attributes: ["position", "color"], uniforms: ["viewProjection", "world", "px", "amt"], needAlphaBlending: true }); m.pointsCloud = true; m.alphaMode = Constants.ALPHA_ADD; m.disableDepthWrite = true; m.setFloat("px", px); m.setFloat("amt", 1); return m; };
  windMesh.material = dotsMat("windM", 2.4); windMesh.isUnIndexed = true; windMesh.alwaysSelectAsActiveMesh = true; windMesh.isPickable = false;
  let seed = 11; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

  // 얼어붙은 IMF 선: 같은 흐름에 실려 가는 유체 조각들
  const NL = 11, NE = 60;
  const imf = Array.from({ length: NL }, () => ({ p: new Float32Array(NE * 3), age: 0, alive: false }));
  let imfMesh: LinesMesh | null = null;
  const imfLines = () => imf.map(l => Array.from({ length: NE }, (_, k) => new Vector3(l.p[k * 3], l.p[k * 3 + 2], l.p[k * 3 + 1])));

  // 고리 전류 · 플라스마 판 (점)
  const NR = 5000, rcMesh = new Mesh("rc", scene), rp: number[] = [], rcc: number[] = [];
  for (let i = 0; i < NR; i++) { const L = 3 + rnd() * rnd() * 3.5 + rnd(), a = rnd() * Math.PI * 2, la = (rnd() - 0.5) * 0.5 * (rnd() + 0.3); const r = L * Math.cos(la) ** 2; rp.push(r * Math.cos(la) * Math.cos(a), r * Math.sin(la), r * Math.cos(la) * Math.sin(a)); rcc.push(1, 0.55 + 0.3 * rnd(), 0.2, 0.6 + rnd()); }
  { const vd = new VertexData(); vd.positions = rp; vd.colors = rcc; vd.applyToMesh(rcMesh); }
  const rcNode = new TransformNode("rcNode", scene); rcMesh.parent = rcNode;
  const rcMat = dotsMat("rcM", 2.2); rcMesh.material = rcMat; rcMesh.isUnIndexed = true; rcMesh.alwaysSelectAsActiveMesh = true; rcMesh.isPickable = false;
  const NP = 6000, psMesh = new Mesh("ps", scene), pp = new Float32Array(NP * 3), pc = new Float32Array(NP * 4), pseed = new Float32Array(NP * 3);
  for (let i = 0; i < NP; i++) { pseed[i * 3] = rnd(); pseed[i * 3 + 1] = rnd(); pseed[i * 3 + 2] = rnd(); pc.set([1, 0.62, 0.3, 0.5 + rnd() * 0.8], i * 4); }
  { const vd = new VertexData(); vd.positions = pp; vd.colors = pc; vd.applyToMesh(psMesh, true); }
  const psMat = dotsMat("psM", 2.0); psMesh.material = psMat; psMesh.isUnIndexed = true; psMesh.alwaysSelectAsActiveMesh = true; psMesh.isPickable = false;

  // CME: 납작한 반투명 구름
  const cme = MeshBuilder.CreateSphere("cme", { diameter: 2, segments: 48 }, scene);
  const cmeMat = shellMat("cmeM", new Color3(1.0, 0.62, 0.3)); cmeMat.setFloat("tailFade", 1000); cme.material = cmeMat; cme.isPickable = false;

  // 재결합 지점 표시
  const xMat = new StandardMaterial("xM", scene); xMat.emissiveColor = new Color3(1, 0.95, 0.5); xMat.disableLighting = true;
  const xDay = MeshBuilder.CreateSphere("xDay", { diameter: 0.7 }, scene), xTail = MeshBuilder.CreateSphere("xTail", { diameter: 0.9 }, scene);
  xDay.material = xMat; xTail.material = xMat;

  let cfgPsi = 0, tailLen = 60;
  const vis = { mp: true, bs: true, lines: true, wind: true, imf: true, rc: false, ps: true, cme: false, xline: false };

  const M: Magneto = {
    wind: { v: 400, n: 5, by: 0, bz: -2 }, cut: false, rcAmt: 0.2, hit: 0, alarm: 0, cmeX: null, cmeK: null, R0: 10, lineAlpha: 1,
    meshes: { mp, bs },
    setShape(R0, tl) {
      M.R0 = R0; tailLen = tl;
      mp.dispose(); bs.dispose();
      mp = revolve("mp", scene, c => mpR(R0, c), -tl); mp.material = mpMat; mp.isPickable = false;
      bs = revolve("bs", scene, c => mpR(R0 * BS_RATIO, c) * (1 + 0.25 * Math.max(0, -c)), -tl); bs.material = bsMat; bs.isPickable = false;
      M.meshes.mp = mp; M.meshes.bs = bs;
      mpMat.setFloat("tailFade", tl); bsMat.setFloat("tailFade", tl);
      xDay.position.set(R0, 0, 0); xTail.position.set(-Math.min(28, tl * 0.45), 0, 0);
      M.show({});
    },
    setLines(L, c) {
      cfgPsi = c.psi;
      lineMeshes.forEach(m => m.dispose()); lineMeshes = [];
      const groups: [number[][], string, number][] = [[L.closedIn, "#7fe8ff", 0.9], [L.closedMid, "#4f9dff", 0.8], [L.closedOut, "#ffb54a", 0.75], [L.open, "#ff5fb0", 0.38]];
      for (const [lines, col, a] of groups) {
        if (!lines.length) continue;
        const pts = lines.map(l => { const o: number[] = []; for (let i = 0; i < l.length; i += 3) o.push(l[i], l[i + 2], l[i + 1]); return o; });
        const m = CreateGreasedLine("fl", { points: pts }, { color: Color3.FromHexString(col), width: 1.6, sizeAttenuation: true, colorMode: GreasedLineMeshColorMode.COLOR_MODE_SET }, scene);
        m.isPickable = false; m.metadata = a; m.visibility = a * M.lineAlpha; m.alwaysSelectAsActiveMesh = true; m.setEnabled(vis.lines);
        lineMeshes.push(m);
      }
    },
    setLineAlpha(a) { M.lineAlpha = a; lineMeshes.forEach(m => { m.visibility = (m.metadata as number) * a; }); },
    show(o) {
      Object.assign(vis, o);
      mp.setEnabled(vis.mp); bs.setEnabled(vis.bs); lineMeshes.forEach(m => m.setEnabled(vis.lines)); windMesh.setEnabled(vis.wind); imfMesh?.setEnabled(vis.imf);
      rcMesh.setEnabled(vis.rc); psMesh.setEnabled(vis.ps); cme.setEnabled(vis.cme && M.cmeX !== null); xDay.setEnabled(vis.xline); xTail.setEnabled(vis.xline);
    },
    tick(dt, t, camPos) {
      for (const m of [mpMat, bsMat, cmeMat]) { m.setVector3("camPos", camPos); m.setFloat("time", t); m.setFloat("cut", M.cut ? 1 : 0); }
      cmeMat.setFloat("cut", 0);
      const R0 = M.R0, Rb = R0 * BS_RATIO, U = 0.02 * M.wind.v;          // 화면 속력 (Re/s)
      const d2 = R0 * R0;
      // ── 태양풍: 균일 흐름 + 샘 (경계면 = 자기권계면) ──
      if (vis.wind) {
        const hot = Math.min(1, M.wind.n / 25);
        for (let i = 0; i < NW; i++) {
          let x = gp[i * 3], y = gp[i * 3 + 1], z = gp[i * 3 + 2];
          const r = Math.hypot(x, y, z);
          const inMP = r * (r + x) < 2 * d2 * 0.995;
          if (age[i] <= 0 || x < -tailLen - 5 || inMP) {
            const rr = Math.sqrt(rnd()) * 34, a = rnd() * Math.PI * 2;
            x = 32 + rnd() * 30; y = rr * Math.cos(a); z = rr * Math.sin(a); age[i] = 60;
          }
          const r2 = x * x + y * y + z * z, rr3 = Math.pow(r2, 1.5);
          let vx = -U + U * d2 * x / rr3, vy = U * d2 * y / rr3, vz = U * d2 * z / rr3;
          const rn = Math.sqrt(r2), sheath = rn * (rn + x) < 2 * Rb * Rb * (1 + 0.25 * Math.max(0, -x / rn)) ** 2;
          const k = sheath ? 0.42 : 1;
          x += vx * k * dt; y += vy * k * dt + (sheath ? (rnd() - 0.5) * 0.06 : 0); z += vz * k * dt + (sheath ? (rnd() - 0.5) * 0.06 : 0);
          age[i] -= dt;
          gp[i * 3] = x; gp[i * 3 + 1] = y; gp[i * 3 + 2] = z;
          wp[i * 3] = x; wp[i * 3 + 1] = z; wp[i * 3 + 2] = y;
          if (sheath) wc.set([1, 0.55 + 0.2 * (1 - hot), 0.22, 1.1], i * 4); else wc.set([1, 0.93, 0.7, 0.75], i * 4);
        }
        windMesh.updateVerticesData("position", wp); windMesh.updateVerticesData("color", wc);
      }
      // ── IMF 선 ──
      if (vis.imf) {
        const bt = Math.hypot(M.wind.by, M.wind.bz), uy = bt > 0.05 ? M.wind.by / bt : 0, uz = bt > 0.05 ? M.wind.bz / bt : -1;
        let spawn = imf.filter(l => l.alive).length < NL ? 1 : 0;
        for (const l of imf) {
          if (!l.alive) {
            if (!spawn) continue; spawn = 0;
            if (imf.some(o => o.alive && o.age < 1.5 * Math.sqrt(400 / M.wind.v))) continue;            // 너무 촘촘하지 않게
            l.alive = true; l.age = 0;
            // 선 방향 b = (0, uy, uz), 그에 수직인 q = (0, −uz, uy) 로 비켜 놓는다
            const off = (rnd() - 0.5) * 44;
            for (let k = 0; k < NE; k++) { const s = -32 + (64 * k) / (NE - 1); l.p.set([42, uy * s - uz * off, uz * s + uy * off], k * 3); }
          }
          l.age += dt;
          let minx = Infinity;
          for (let k = 0; k < NE; k++) {
            let x = l.p[k * 3], y = l.p[k * 3 + 1], z = l.p[k * 3 + 2];
            const r2 = x * x + y * y + z * z, rr3 = Math.pow(r2, 1.5), rn = Math.sqrt(r2);
            const sheath = rn * (rn + x) < 2 * Rb * Rb, kk = sheath ? 0.42 : 1;
            let nx = x + (-U + U * d2 * x / rr3) * kk * dt, ny = y + (U * d2 * y / rr3) * kk * dt, nz = z + (U * d2 * z / rr3) * kk * dt;
            const nr = Math.hypot(nx, ny, nz);
            if (nr * (nr + nx) < 2 * d2 * 1.02) { const s = Math.sqrt((2 * d2 * 1.03) / Math.max(1e-6, nr * (nr + nx))); nx *= s; ny *= s; nz *= s; }  // 경계면 위에 머문다
            x = nx; y = ny; z = nz;
            l.p[k * 3] = x; l.p[k * 3 + 1] = y; l.p[k * 3 + 2] = z; minx = Math.min(minx, x);
          }
          if (minx < -tailLen - 5 || l.age > 70) l.alive = false;
          if (!l.alive) for (let k = 0; k < NE; k++) { l.p[k * 3] = 500; }
        }
        const lines = imfLines();
        if (!imfMesh) {
          imfMesh = MeshBuilder.CreateLineSystem("imf", { lines, updatable: true }, scene);
          imfMesh.color = new Color3(1, 0.5, 0.4); imfMesh.alpha = 0.6; imfMesh.isPickable = false; imfMesh.alwaysSelectAsActiveMesh = true;
        } else MeshBuilder.CreateLineSystem("imf", { lines, instance: imfMesh });
        imfMesh.color = M.wind.bz < 0 ? new Color3(1, 0.45, 0.4) : new Color3(0.45, 1, 0.65);
      }
      // ── 플라스마 판: 꼬리 가운데 얇은 판, 지구 쪽으로 천천히 흐른다 ──
      if (vis.ps) {
        for (let i = 0; i < NP; i++) {
          const s = (pseed[i * 3] + t * 0.012) % 1, x = -6 - (1 - s) * (tailLen - 8);
          const half = Math.min(2 * R0 * 0.85, Math.sqrt(Math.max(0, 2 * R0 * R0 + x * x) ) - Math.abs(x) + 2) ;
          const y = (pseed[i * 3 + 1] - 0.5) * 2 * Math.min(half, 14), z = sheetZ({ psi: cfgPsi } as FieldCfg, x) + (pseed[i * 3 + 2] - 0.5) * 2.2;
          pp[i * 3] = x; pp[i * 3 + 1] = z; pp[i * 3 + 2] = y;
        }
        psMesh.updateVerticesData("position", pp);
      }
      rcMat.setFloat("amt", 0.25 + 1.6 * M.rcAmt); rcMat.setFloat("px", 2.2 + 0.5 * M.rcAmt);
      // 충돌 · 압축: 자기권계면이 하얗게 번쩍였다가, 정지 궤도 안까지 눌린 동안 붉게 맥박친다
      const hot = Math.max(M.hit, M.alarm * (0.75 + 0.25 * Math.sin(t * 5)));
      mpMat.setColor3("col", Color3.Lerp(new Color3(0.25, 0.75, 1.0), M.hit > M.alarm ? new Color3(1, 0.95, 0.85) : new Color3(1, 0.3, 0.18), Math.min(1, hot)));
      mpMat.setFloat("amt", 1 + 1.8 * M.hit + 0.9 * M.alarm);
      bsMat.setFloat("amt", 0.55 + 1.8 * M.hit + 0.3 * M.alarm);
      rcMesh.rotation.y = -t * 0.15;                                       // 양이온은 서쪽으로 돈다
      rcNode.rotation.z = -cfgPsi;                                        // 쌍극자 축을 따라 기운다
      if (M.cmeX !== null) { const k = M.cmeK ?? Math.max(0.25, Math.min(1, M.cmeX / 160 + 0.35)); cme.position.set(M.cmeX + 4, 0, 0); cme.scaling.set(5 * k, 34 * k + 6, 34 * k + 6); cmeMat.setFloat("amt", 0.55); }
      cme.setEnabled(vis.cme && M.cmeX !== null);
      (xDay.material as StandardMaterial).emissiveColor = new Color3(1, 0.9, 0.4).scale(0.6 + 0.4 * Math.sin(t * 6));
    },
  };
  return M;
}
