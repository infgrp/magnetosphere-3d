import "./styles.css";
import { ArcRotateCamera, Color3, Color4, DefaultRenderingPipeline, Engine, Matrix, Mesh, MeshBuilder, Scene, StandardMaterial, TransformNode, UniversalCamera, Vector3, type LinesMesh } from "@babylonjs/core";
import { ECC_DIPOLE, GEOMAG_POLE, RE_KM, dipoleBasis, ecefToGsm, frameAt, llToEcef, magLat, magLocalTime, sunAltitude, type Frame, type V3 } from "./geo";
import { BS_RATIO, field, mpR, pdyn, sheetZ, shueR0, traceAll, type FieldCfg, type LineSet } from "./field";
import { makeWorld, W } from "./world";
import { makeMagneto } from "./magneto";
import { makeBelts } from "./belts";
import { makeAurora, ovalAt, ovalLat } from "./aurora";
import { STORMS, fetchLive, sample, type Live } from "./storm";
import { FLARE, haf0, makeFlare, protons, rScale, sScale, xClass, xray } from "./flare";
import { decimalYear, dipoleOf, elements } from "./igrf";
import { SH, type ShellResult } from "./shellSpec";
import { SCENES, type Mode } from "./scenes";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = $<HTMLCanvasElement>("canvas");
const engine = new Engine(canvas, true, { preserveDrawingBuffer: true, stencil: false, antialias: true }, true);   // 고해상도 화면: 기기 픽셀 그대로
engine.useReverseDepthBuffer = true;
const scene = new Scene(engine);
scene.clearColor = new Color4(0, 0, 0, 1);

const cam = new ArcRotateCamera("cam", Math.PI / 2 + 0.5, 1.1, 9, Vector3.Zero(), scene);
cam.attachControl(canvas, true);
cam.minZ = 0.01; cam.maxZ = 4000; cam.lowerRadiusLimit = 1.15; cam.upperRadiusLimit = 400; cam.wheelDeltaPercentage = 0.02; cam.panningSensibility = 300; cam.fov = 0.8;
const gcam = new UniversalCamera("gcam", new Vector3(2, 0, 0), scene);
gcam.inputs.clear(); gcam.minZ = 0.00008; gcam.maxZ = 4000; gcam.fov = 1.25;
// 땅에서 본 오로라: 밝은 빛이 하늘에 번지도록 (지상 사진기에만)
const glowPipe = new DefaultRenderingPipeline("gnd", true, scene, [gcam]);
glowPipe.samples = 4; glowPipe.bloomEnabled = true; glowPipe.bloomThreshold = 0.22; glowPipe.bloomWeight = 0.85; glowPipe.bloomKernel = 96; glowPipe.bloomScale = 0.5; glowPipe.imageProcessingEnabled = false;
scene.activeCamera = cam;
// 플레어 장면: 섬광 · CME 가 번져 빛나도록 (그 장면에서만 붙인다)
let flarePipe: DefaultRenderingPipeline | null = null;
function setFlarePipe(on: boolean) {
  if (on === !!flarePipe) return;
  if (!on) { flarePipe!.dispose(); flarePipe = null; return; }
  const p = new DefaultRenderingPipeline("flb", true, scene, [cam]);
  p.samples = 4; p.bloomEnabled = true; p.bloomThreshold = 0.45; p.bloomWeight = 0.6; p.bloomKernel = 80; p.bloomScale = 0.5; p.imageProcessingEnabled = false;
  flarePipe = p;
}

const world = makeWorld(scene);
const mag = makeMagneto(scene);
const belts = makeBelts(scene);
const aur = makeAurora(scene);
const flare = makeFlare(scene);

/* ── IGRF 표류 껍질 · 지표 지도 · 자북극 자취 (웹 워커) ── */
const worker = new Worker(new URL("./magWorker.ts", import.meta.url), { type: "module" });
let shell: ShellResult | null = null, shellYear = -999, shellBusy = false;
function requestShells() {
  const y = decimalYear(new Date(st.date));
  if (shellBusy || Math.abs(y - shellYear) < 0.5) return;
  shellBusy = true; shellYear = y; worker.postMessage({ year: y });
}
worker.onmessage = (e: MessageEvent<ShellResult>) => {
  shellBusy = false; shell = e.data;
  belts.setShells(shell); world.setMagMap(shell.map); buildPoleTracks(shell);
  applyVis(); buildTags(); panelDirty = true;
};
let poleLines: LinesMesh[] = [];
/** 자북극(노랑) · 지자기 극(분홍)의 이동 자취 — 지구에 붙여 함께 돈다 */
function buildPoleTracks(r: ShellResult) {
  poleLines.forEach(l => l.dispose()); poleLines = [];
  const P = (la: number, lo: number) => { const v = llToEcef(la, lo, 1.004); return new Vector3(v[0], v[2], v[1]); };
  for (const [k, col] of [["n", "#ffd84a"], ["s", "#ffd84a"], ["g", "#ff7ab8"]] as const) {
    const pts: Vector3[] = [];
    r.poles.forEach((q, i) => {
      if (i === 0) { pts.push(P(q[k].lat, q[k].lon)); return; }
      const a = P(r.poles[i - 1][k].lat, r.poles[i - 1][k].lon).normalize(), b = P(q[k].lat, q[k].lon).normalize();
      for (let j = 1; j <= 8; j++) pts.push(Vector3.Lerp(a, b, j / 8).normalize().scale(1.004));
    });
    const l = MeshBuilder.CreateLines("poleTrack", { points: pts }, scene); l.color = Color3.FromHexString(col); l.parent = world.earth; l.isPickable = false;
    poleLines.push(l);
  }
}

/* ── ① 장면의 덧붙이기: 축 · 막대자석 · 나침반 ── */
const axisSpin = MeshBuilder.CreateLines("axisSpin", { points: [Vector3.Zero(), Vector3.One()], updatable: true }, scene); axisSpin.color = new Color3(1, 1, 1);
const axisDip = MeshBuilder.CreateLines("axisDip", { points: [Vector3.Zero(), Vector3.One()], updatable: true }, scene); axisDip.color = new Color3(1, 0.4, 0.75);
const magnet = new TransformNode("magnet", scene);
const emi = (c: string) => { const m = new StandardMaterial("e" + c, scene); m.emissiveColor = Color3.FromHexString(c); m.diffuseColor = Color3.FromHexString(c).scale(0.5); return m; };
{
  const n = MeshBuilder.CreateBox("magN", { width: 0.2, height: 0.6, depth: 0.2 }, scene); n.parent = magnet; n.position.y = -0.3; n.material = emi("#e8423a");
  const s = MeshBuilder.CreateBox("magS", { width: 0.2, height: 0.6, depth: 0.2 }, scene); s.parent = magnet; s.position.y = 0.3; s.material = emi("#3a7be8");
}
const needles: { mesh: Mesh; lat: number; lon: number }[] = [];
{
  const red = emi("#ff4a3a"), white = emi("#f0f4ff");
  for (let lat = -60; lat <= 60; lat += 30) for (let lon = -180; lon < 180; lon += 45) {
    const root = new Mesh("needle", scene);
    const a = MeshBuilder.CreateCylinder("na", { diameterTop: 0, diameterBottom: 0.035, height: 0.09, tessellation: 4 }, scene); a.parent = root; a.position.y = 0.045; a.material = red;
    const b = MeshBuilder.CreateCylinder("nb", { diameterTop: 0.035, diameterBottom: 0, height: 0.09, tessellation: 4 }, scene); b.parent = root; b.position.y = -0.045; b.material = white;
    needles.push({ mesh: root, lat, lon });
  }
}
const sites = {
  tromso: { name: "트롬쇠", lat: 69.65, lon: 18.96, yaw: 0, pitch: 38 },
  yellowknife: { name: "옐로나이프", lat: 62.45, lon: -114.37, yaw: 10, pitch: 40 },
  seoul: { name: "서울", lat: 37.57, lon: 126.98, yaw: 0, pitch: 14 },
} as const;
type SiteKey = keyof typeof sites;
const SAA = { lat: -26, lon: -50 };

/* ── 상태 ── */
const st = {
  tab: 0, playing: true, rate: 600, date: Date.now(), t: 0,
  sw: { v: 400, n: 5, bz: -3, by: 2 }, live: null as Live | null, liveErr: "",
  show: { mp: true, bs: true, lines: true, wind: true, imf: true, ps: true, cut: false, ghost: false, needles: true, belts: true, inner: true, outer: true, orbits: true, parts: true, aurora: true, precip: true, rc: true, linesAur: false, poles: true, fmap: false, sep: true, glow: true, bcut: true },
  kp: 4, hScale: 3, beltSpeed: 3, pL: 4, pAlpha: 35,
  storm: { idx: 0, h: 5.2, rate: 0.5 },
  flare: { h: 0.6, speed: 1 }, magMode: 0,
  ground: null as SiteKey | null, yaw: 0, pitch: 30, curCam: "",
};
const mode = (): Mode => SCENES[st.tab].mode;
const HW = STORMS.findIndex(s => s.name.includes("핼러윈"));
/** 폭풍 · 플레어 장면이 따르는 시계열과 그 시각 */
const curStorm = () => STORMS[mode() === "flare" ? HW : st.storm.idx];
const curH = () => (mode() === "flare" ? st.flare.h : st.storm.h);
const stormy = (m: Mode) => m === "storm" || m === "flare";
let frame: Frame = frameAt(new Date(st.date));

/* ── 지금 장면에 필요한 태양풍 · 자기장 값 ── */
function env() {
  const m = mode();
  if (stormy(m)) {
    const S = curStorm(), h = curH();
    const v = sample(S, h, "v"), n = sample(S, h, "n"), bz = sample(S, h, "bz");
    return { v, n, bz, by: 0, P: sample(S, h, "P"), R0: sample(S, h, "R0"), kp: sample(S, h, "kp"), dst: sample(S, h, "dst"), tail: sample(S, h, "tail") };
  }
  const { v, n, bz, by } = st.sw, P = pdyn(n, v), VBs = (v * Math.max(0, -bz)) / 1000;
  const kp = m === "aurora" ? st.kp : Math.min(9, Math.max(0, 0.7 + 1.45 * Math.sqrt(VBs) + 0.25 * Math.sqrt(P)));
  return { v, n, bz, by, P, R0: shueR0(P, bz), kp, dst: st.live?.dst ?? null, tail: 20 + Math.min(40, VBs * 1.4) };
}
function fieldCfg(): FieldCfg {
  const m = mode(), e = env();
  const ig = { gh: frame.gh, M: frame.M };                    // 지구 내부: IGRF-14
  if (m === "dipole" || m === "belts") return { psi: frame.psi, vacuum: true, R0: 10, tail: 0, imfBy: 0, imfBz: 0, pen: 0, tailLen: 60, ...ig };
  return { psi: frame.psi, vacuum: false, R0: e.R0, tail: e.tail, imfBy: e.by, imfBz: e.bz, pen: 0.1, tailLen: 60, ...ig, nmax: 4 };
}

/* ── 자기력선 다시 그리기 (값이 바뀔 때만, 너무 자주는 말고) ── */
let lineKey = "", lineAt = 0, lastLines: LineSet | null = null, shapeR0 = -1;
function updateLines(force = false) {
  const m = mode(), c = fieldCfg();
  const rot = Math.round(frame.subsolar.lon / (m === "dipole" || m === "belts" ? 2 : 12));   // IGRF 는 지구와 함께 돈다
  const key = [m, rot, (c.psi * 180 / Math.PI).toFixed(m === "dipole" || m === "belts" ? 1 : 0), c.R0.toFixed(1), c.tail.toFixed(0), c.imfBz.toFixed(0), c.imfBy.toFixed(0)].join("|");
  const now = performance.now();
  if (!force && (key === lineKey || now - lineAt < 220)) return;
  lineKey = key; lineAt = now;
  let lats: number[], mlt: number;
  if (m === "dipole") { lats = [20, 35, 45, 52, 58, 63, 67, 70]; mlt = 10; }
  else if (m === "belts") { lats = [1.5, 2, 3, 4, 5, 6.6].map(L => (Math.acos(Math.sqrt(1 / L)) * 180) / Math.PI); mlt = 8; }
  else { lats = [55, 60, 64, 67, 70, 72, 74, 76, 78, 80, 83, 86]; mlt = 12; }
  lastLines = traceAll(c, { lats, mlt });
  mag.setLines(lastLines, c);
  if (!c.vacuum && Math.abs(c.R0 - shapeR0) > 0.04) { shapeR0 = c.R0; mag.setShape(c.R0, 60); }
  applyVis();
}

/* ── 무엇을 보일까 ── */
function applyVis() {
  const m = mode(), s = st.show, e = env();
  // 폭풍 장면의 가까운 시점에서는 그 시점의 주인공만 보인다
  const near = nearView(), pole = stormy(m) && st.curCam === "pole", fl = m === "flare";
  const mag3 = (m === "magneto" || stormy(m)) && !near;
  const lines = m === "aurora" ? s.linesAur : pole ? false : s.lines;
  mag.cut = s.cut && mag3;
  mag.setLineAlpha(m === "aurora" ? 0.45 : m === "belts" || near ? 0.35 : 1);
  mag.show({ mp: mag3 && s.mp, bs: mag3 && s.bs, lines, wind: mag3 && s.wind, imf: mag3 && s.imf, ps: mag3 && s.ps, rc: stormy(m) && !pole && !(fl && st.curCam === "day") ? s.rc : false, cme: false, xline: mag3 && e.bz < -1 && s.lines });
  belts.mesh.setEnabled((m === "belts" || (m === "storm" && !pole) || (fl && st.curCam === "magneto")) && s.belts && belts.ready);
  belts.showParticles(m === "belts" && s.parts);
  const showAur = m === "aurora" || stormy(m) || (m === "magneto" && e.kp > 3);
  aur.curtain.setEnabled(showAur && s.aurora); aur.precip.setEnabled((m === "aurora" || stormy(m)) && s.precip && s.aurora);
  const dip = m === "dipole";
  poleLines.forEach(l => l.setEnabled(dip && s.poles));
  axisSpin.setEnabled(dip); axisDip.setEnabled(dip); magnet.setEnabled(dip && s.ghost); needles.forEach(n => n.mesh.setEnabled(dip && s.needles));
  world.earthMat.alpha = dip && s.ghost ? 0.35 : 1; world.earthMat.setFloat("ghost", dip && s.ghost ? 0.62 : 0);
  belts.setOrbits(frame.spin, 0, (m === "belts" || (m === "storm" && !pole) || (fl && st.curCam === "magneto")) && s.orbits);
}
/** 가까운 시점: 자기권 전체 구조는 숨기고 그 시점의 주인공만 */
function nearView() {
  const m = mode(), k = st.curCam;
  return (m === "storm" && (k === "pole" || k === "belts")) || (m === "flare" && (k === "pole" || k === "day" || k === "sun"));
}

/* ── 이름표 ── */
const tags: { el: HTMLElement; at: () => Vector3 | null; near: boolean }[] = [];
function tag(text: string, cls: string, at: () => Vector3 | null, near = false) { const el = document.createElement("div"); el.className = "tag " + cls; el.textContent = text; $("tags").appendChild(el); tags.push({ el, at, near }); return el; }
const G = (x: number, y: number, z: number) => W([x, y, z]);
/** 폭풍의 가까운 시점(극 · 벤 앨런대)에서는 자기권 전체 구조를 숨긴다 → 이름표도 숨김 */
const far = () => !nearView();
function buildTags() {
  $("tags").innerHTML = ""; tags.length = 0;
  const m = mode(), basis = () => dipoleBasis(frame.psi);
  const along = (v: V3, r: number) => W([v[0] * r, v[1] * r, v[2] * r]);
  if ((m !== "aurora" || !st.ground) && m !== "flare") tag("☀ 태양 쪽", "sun", () => (st.ground ? null : G(m === "dipole" || m === "belts" ? 4.5 : 26, 0, 0)));
  if (m === "dipole") {
    tag("지리 북극 (자전축)", "dim", () => along(frame.spin, 1.85));
    tag("지자기 북극 — 자석으로는 S극", "pink", () => along(basis().p, 2.05));
    tag("지자기 남극 — 자석으로는 N극", "pink", () => along(basis().p, -2.05));
    tag("서울", "dim", () => world.site(37.57, 126.98, 0.02));
    if (shell) {
      const sh = shell;
      tag(`자북극 (복각 90°) ${f1(sh.dipN.lat)}°N`, "val", () => (st.show.poles ? world.site(sh.dipN.lat, sh.dipN.lon, 0.03) : null));
      tag("자남극", "val", () => (st.show.poles ? world.site(sh.dipS.lat, sh.dipS.lon, 0.03) : null));
      const p0 = sh.poles[0];
      tag(`자북극 ${p0.year}년`, "dim", () => (st.show.poles ? world.site(p0.n.lat, p0.n.lon, 0.02) : null), true);
      for (const yy of [1950, 2000]) { const q = sh.poles.find(x => x.year === yy); if (q) tag(`${yy}`, "dim", () => (st.show.poles ? world.site(q.n.lat, q.n.lon, 0.02) : null), true); }
      tag(`가장 약한 곳 ${(sh.saa.F / 1000).toFixed(1)} 천 nT`, "orange", () => world.site(sh.saa.lat, sh.saa.lon, 0.03));
      tag(`가장 센 곳 ${(sh.fmax.F / 1000).toFixed(1)} 천 nT`, "dim", () => world.site(sh.fmax.lat, sh.fmax.lon, 0.03));
    }
  }
  if (m === "magneto" || stormy(m)) {
    const onS = (R: number, deg: number): Vector3 => { const c = Math.cos((deg * Math.PI) / 180), r = mpR(R, c); return G(r * c, 0, r * Math.sin((deg * Math.PI) / 180)); };
    tag("활 모양 충격파", "pink", () => (far() ? (st.show.bs ? onS(mag.R0 * BS_RATIO, 58) : null) : null));
    tag("자기권계면", "cyan", () => (far() ? (st.show.mp ? onS(mag.R0, 112) : null) : null));
    tag("자기권덮개 (느려진 · 뜨거운 태양풍)", "orange", () => (far() ? (st.show.wind ? G(mag.R0 * 0.95, 0, -mag.R0 * 1.25) : null) : null));
    tag("북쪽 꼬리 엽 (열린 자기력선)", "pink", () => (far() ? G(-32, 0, 9) : null));
    tag("플라스마 판", "orange", () => (far() ? (st.show.ps ? G(-26, 0, sheetZ({ psi: frame.psi } as FieldCfg, -26) + 0.6) : null) : null));
    tag("자기 재결합", "val", () => (far() ? (mode() !== "dipole" && env().bz < -1 && st.show.lines ? G(mag.R0 + 0.6, 0, 1.2) : null) : null));
    tag("꼬리 재결합", "val", () => (far() ? (env().bz < -1 && st.show.lines ? G(-Math.min(28, 27) , 0, 1.5) : null) : null));
    tag("IMF (행성간 자기장)", "dim", () => (far() ? (st.show.imf ? G(36, 0, 14) : null) : null));
  }
  if (stormy(m)) {
    tag(m === "flare" ? "CME (자기 구름 · 앞에 충격파)" : "CME", "orange", () => { if (mode() === "flare") return st.curCam === "chain" || st.curCam === "sun" ? flare.cmeTag : null; const x = cmeX(); return x === null || !far() ? null : G(x + 2, 0, 16); });
    tag("고리 전류", "orange", () => (st.show.rc ? G(0, -4.5, 0.3) : null));
    tag("정지 궤도", "dim", () => (st.show.orbits ? belts.orbits.sats[2]?.mesh.position ?? null : null));
  }
  if (m === "flare") {
    const sunP = new Vector3(FLARE.sunX, 0, 0);
    tag("☀ 태양 — 활동 영역 10486 (S16 E08)", "sun", () => (st.curCam === "sun" ? sunP.add(new Vector3(0, -9, 0)) : sunP.add(new Vector3(0, 18, 0))));
    tag("빛의 앞면 (X선 · 8 분 19 초)", "cyan", () => { const R = (FLARE.sunX * (st.flare.h - (FLARE.peak - FLARE.light))) / FLARE.light; return R > 1 && R < FLARE.sunX ? new Vector3(FLARE.sunX - R, 6, 0) : null; });
    tag("고에너지 양성자 (파커 나선을 따라)", "orange", () => { if (!st.show.sep || st.flare.h < FLARE.sepOnset - 0.3 || nearView()) return null; const c = flare.ctrl, A = new Vector3(FLARE.sunX, 0, 0); return A.scale(0.25).add(c.scale(0.5)).add(new Vector3(0, 6, 0)); });
    tag("낮 쪽 단파 통신 두절", "orange", () => (haf0(xray(st.flare.h)) > 8 && st.curCam !== "sun" && st.curCam !== "chain" ? world.site(frame.subsolar.lat, frame.subsolar.lon, 0.08) : null));
    tag("극관 흡수 (양성자 비)", "pink", () => (protons(st.flare.h) > 10 && (st.curCam === "pole" || st.curCam === "day") ? along(basis().p, 1.12) : null));
  }
  if (m === "aurora" || m === "storm" || m === "flare") {
    tag("오로라 타원", "green", () => { if (st.ground) return null; const b = basis(), ov = ovalLat(env().kp), la = (ov.night * Math.PI) / 180; return along([b.p[0] * Math.sin(la) - b.e1[0] * Math.cos(la), 0, b.p[2] * Math.sin(la) - b.e1[2] * Math.cos(la)], 1.06); }, true);
    tag("지자기 북극", "pink", () => (st.ground ? null : along(basis().p, 1.04)), true);
    for (const k of Object.keys(sites) as SiteKey[]) tag(sites[k].name, "dim", () => (st.ground ? null : world.site(sites[k].lat, sites[k].lon, 0.004)), true);
  }
  if (m === "belts") {
    const eqAt = (L: number, phi: number) => { const b = basis(); return W([L * (Math.cos(phi) * b.e1[0] + Math.sin(phi) * b.e2[0]), L * Math.sin(phi), L * (Math.cos(phi) * b.e1[2])]); };
    tag("안쪽 띠 — 양성자", "orange", () => eqAt(1.7, 1.9));
    tag("바깥 띠 — 전자", "cyan", () => eqAt(4.8, 2.2));
    tag("틈 (슬롯)", "dim", () => eqAt(2.9, 2.05));
    tag("남대서양 이상대", "val", () => world.site(SAA.lat, SAA.lon, 0.08));
    tag("전자 (동쪽으로 표류)", "cyan", () => (st.show.parts ? belts.particles[0].ball.position : null));
    tag("양성자 (서쪽으로 표류)", "orange", () => (st.show.parts ? belts.particles[1].ball.position : null));
    const names = ["ISS", "GPS", "정지 궤도"];
    names.forEach((n, i) => tag(n, "dim", () => (st.show.orbits ? belts.orbits.sats[i]?.mesh.position ?? null : null)));
  }
}
function placeTags() {
  const camA = scene.activeCamera!, w = engine.getRenderWidth(), h = engine.getRenderHeight(), vp = camA.viewport.toGlobal(w, h), M = scene.getTransformMatrix();
  const sx = canvas.clientWidth / w, sy = canvas.clientHeight / h, fwd = camA.getForwardRay().direction;
  for (const t of tags) {
    const p = t.near && scene.activeCamera === cam && (cam.radius > 14 || st.curCam === "iss") ? null : t.at();
    if (!p || Vector3.Dot(p.subtract(camA.globalPosition), fwd) < 0) { t.el.style.display = "none"; continue; }
    // 지구 뒤에 숨은 것은 가린다
    const d = p.subtract(camA.globalPosition), L = d.length(), u = d.scale(1 / L), b = Vector3.Dot(camA.globalPosition.scale(-1), u);
    const c2 = camA.globalPosition.lengthSquared() - b * b;
    if (b > 0 && b < L - 0.02 && c2 < 0.995) { t.el.style.display = "none"; continue; }
    const s = Vector3.Project(p, Matrix.Identity(), M, vp);
    t.el.style.display = ""; t.el.style.transform = `translate(${s.x * sx - t.el.offsetWidth / 2}px, ${s.y * sy - t.el.offsetHeight / 2}px)`;
  }
}

/* ── 사진기 ── */
const fromDir = (d: Vector3, r: number, target = Vector3.Zero()) => { const n = d.normalizeToNew(); cam.target = target; cam.alpha = Math.atan2(n.z, n.x); cam.beta = Math.acos(Math.max(-1, Math.min(1, n.y))); cam.radius = r; };
/* 플레어 장면의 자동 연출: 그 순간의 주인공을 따라 사진기가 부드럽게 옮겨 간다 */
let director = false;
let camGoal: { a: number; b: number; r: number; t: Vector3 } | null = null;
function autoShot(h: number) {
  return h < 1.19 ? "sun" : h < 1.3 ? "chain" : h < 1.75 ? "day" : h < 3 ? "pole" : h < 19.6 ? "chain" : h < 26 ? "magneto" : h < 34.4 ? "pole" : h < 36 ? "sun" : "magneto";
}

/* 자기 폭풍 장면의 자동 연출 · 사건 자막: 시나리오의 시계열에서 사건 시각을 찾아 만든다 */
type Ev = { a: number; b: number; t: string; s: string; cls: string };
const stormCache = new Map<number, { ev: Ev[]; tmin: number }>();
function stormInfo() {
  const idx = st.storm.idx, hit = stormCache.get(idx); if (hit) return hit;
  const S = STORMS[idx], N = S.dst.length, T = (i: number) => i * S.dt, i0 = Math.round(S.shock / S.dt);
  const first = (f: (i: number) => boolean, from = i0) => { for (let i = from; i < N; i++) if (f(i)) return i; return -1; };
  let vmax = 0, r0min = 99, im = 0;
  for (let i = i0; i < Math.min(N, i0 + 60); i++) vmax = Math.max(vmax, S.v[i]);
  for (let i = i0; i < Math.min(N, i0 + 30); i++) r0min = Math.min(r0min, S.R0[i]);
  for (let i = 0; i < N; i++) if (S.dst[i] < S.dst[im]) im = i;
  const r0pre = S.R0[Math.max(0, i0 - 4)], ev: Ev[] = [];
  ev.push({ a: S.shock - 2.6, b: S.shock - 0.6, t: "☄ CME 접근", s: `앞의 충격파가 초속 약 ${Math.round(vmax / 50) * 50} km 로 다가온다 — 수십억 톤의 자기 구름`, cls: "hot" });
  ev.push({ a: S.shock - 0.03, b: S.shock + 0.9, t: "💢 CME 충돌 — 급시작!", s: `자기권계면이 지구 반지름 ${r0pre.toFixed(1)} 배 → ${r0min.toFixed(1)} 배 거리까지 눌렸다`, cls: "hot" });
  const iS = first(i => S.bz[i] < -15);
  if (iS >= 0) ev.push({ a: T(iS), b: T(iS) + 1.6, t: "🧲 남쪽 IMF — 문이 열렸다", s: `Bz ${S.bz[iS].toFixed(0)} nT: 태양풍 자기장이 지구 자기장과 재결합해 에너지가 쏟아져 들어온다`, cls: "pink" });
  const iG = first(i => S.R0[i] < 6.6);
  if (iG >= 0) ev.push({ a: T(iG), b: T(iG) + 1.6, t: "🛰 정지 궤도가 자기권 밖으로", s: "자기권계면이 6.6 Re 안쪽까지 — 위성이 태양풍에 그대로 드러난다", cls: "hot" });
  const iO = first(i => S.outer[i] < 0.2);
  if (iO >= 0) ev.push({ a: T(iO), b: T(iO) + 1.6, t: "⚠ 바깥 밴 앨런대가 비었다", s: "눌린 자기권계면 밖으로 전자가 빠져나갔다 (자기권계면 그림자 손실)", cls: "cyan" });
  const iK = first(i => S.kp[i] >= 8.6);
  if (iK >= 0) ev.push({ a: T(iK), b: T(iK) + 1.8, t: "🌌 오로라가 낮은 위도까지", s: `Kp ${S.kp[iK].toFixed(1)} — 오로라 타원이 지자기 위도 ${ovalLat(S.kp[iK]).night.toFixed(0)}° 까지 내려왔다`, cls: "green" });
  ev.push({ a: T(im) - 0.5, b: T(im) + 1.8, t: `🔥 폭풍 절정 — Dst ${Math.round(S.dst[im])} nT`, s: "고리 전류가 가장 세다: 그만큼 지표 자기장이 약해졌다", cls: "hot" });
  const iR = first(i => S.outer[i] > 1.3, im);
  if (iR >= 0) ev.push({ a: T(iR), b: T(iR) + 2, t: "⚡ 바깥 띠가 다시 찬다 — 더 세게", s: "파동이 전자를 가속해 ‘킬러 전자’가 늘어난다 (위성에 위험)", cls: "cyan" });
  ev.sort((p, q) => p.a - q.a);
  for (let k = 0; k < ev.length - 1; k++) if (ev[k + 1].a < ev[k].b) { const d = ev[k].b - ev[k + 1].a; ev[k + 1].a += d; ev[k + 1].b += d; }
  const info = { ev, tmin: T(im) }; stormCache.set(idx, info); return info;
}
function stormShot(h: number) {
  const S = STORMS[st.storm.idx], tm = stormInfo().tmin, mid = S.shock + (tm - S.shock) * 0.5;
  return h < S.shock - 1.4 ? "approach" : h < S.shock + 1.4 ? "impact" : h < mid ? "wide" : h < tm - 0.8 ? "pole" : h < tm + 5 ? "belts" : h < tm + 14 ? "pole" : "wide";
}
/** 시점 단추: "auto" 는 자동 연출 */
function pickCam(k: string) {
  director = k === "auto";
  if (director) setCam(mode() === "storm" ? stormShot(st.storm.h) : autoShot(st.flare.h), true); else { camGoal = null; setCam(k); }
}
function stopDirector() {
  if (!director && !camGoal) return;
  director = false; camGoal = null;
  document.querySelectorAll<HTMLButtonElement>("#cams button").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.k === st.curCam)));
}
canvas.addEventListener("pointerdown", stopDirector);
canvas.addEventListener("wheel", stopDirector, { passive: true });
function followGoal(dt: number) {
  if (!camGoal) return;
  const g = camGoal, k = 1 - Math.exp(-dt * 1.5);
  const da = Math.atan2(Math.sin(g.a - cam.alpha), Math.cos(g.a - cam.alpha));
  const a = cam.alpha + da * k, b = cam.beta + (g.b - cam.beta) * k, r = Math.exp(Math.log(cam.radius) + (Math.log(g.r) - Math.log(cam.radius)) * k);
  cam.target = Vector3.Lerp(cam.target, g.t, k);                     // target 을 먼저: 바꾸면 각도가 다시 계산된다
  cam.alpha = a; cam.beta = b; cam.radius = r;
  if (Math.abs(da) < 0.002 && Math.abs(g.b - cam.beta) < 0.002 && Math.abs(Math.log(g.r / cam.radius)) < 0.003 && Vector3.Distance(cam.target, g.t) < 0.01 * g.r) camGoal = null;
}
function setCam(k: string, smooth = false) {
  st.curCam = k;
  const was = smooth ? { a: cam.alpha, b: cam.beta, r: cam.radius, t: cam.target.clone() } : null;
  const m = mode(), b = dipoleBasis(frame.psi), P = W(b.p), E1 = W(b.e1);
  st.ground = (m === "aurora" && k in sites) ? k as SiteKey : null;
  scene.activeCamera = st.ground ? gcam : cam;
  if (st.ground) { const a = aimAurora(st.ground); st.yaw = a.yaw; st.pitch = a.pitch; gcam.fov = 1.3; }
  st.show.cut = m === "magneto" && k === "cut" ? true : m === "magneto" ? st.show.cut && k !== "wide" ? st.show.cut : false : st.show.cut;
  cam.lowerRadiusLimit = 1.15;
  const T0 = Vector3.Zero();
  switch (`${m}:${k}`) {
    case "dipole:oblique": cam.target = T0; cam.alpha = 0.95; cam.beta = 1.15; cam.radius = 10; break;
    case "dipole:side": cam.target = T0; cam.alpha = Math.PI / 2; cam.beta = Math.PI / 2 - 0.01; cam.radius = 11; break;
    case "dipole:north": fromDir(world.site(86, -150), 3.3); break;
    case "dipole:south": fromDir(world.site(-78, 140), 3.4); break;
    case "dipole:saa": fromDir(world.site(-22, -48), 3.3); if (!st.magMode) st.magMode = 1; break;
    case "dipole:korea": fromDir(world.site(37.57, 126.98), 4.2); break;
    case "magneto:wide": case "storm:wide": cam.target = new Vector3(-14, 0, 0); cam.alpha = Math.PI / 2 + 0.62; cam.beta = 1.12; cam.radius = 105; break;
    case "magneto:cut": cam.target = new Vector3(-14, 0, 0); cam.alpha = Math.PI / 2 + 0.06; cam.beta = Math.PI / 2 - 0.08; cam.radius = 92; st.show.cut = true; break;
    case "magneto:sun": cam.target = T0; cam.alpha = 0.32; cam.beta = 1.3; cam.radius = 62; break;
    case "magneto:tail": cam.target = new Vector3(-10, 0, 0); cam.alpha = Math.PI - 0.42; cam.beta = 1.2; cam.radius = 78; break;
    case "storm:approach": fromDir(new Vector3(0.12, 0.42, 1), 178, new Vector3(68, 0, 0)); break;
    case "storm:impact": fromDir(new Vector3(0.62, 0.34, 1), 50, new Vector3(5, 0, 0)); break;
    case "storm:near": cam.target = T0; cam.alpha = Math.PI / 2 + 0.5; cam.beta = 1.1; cam.radius = 30; break;
    case "aurora:space": case "storm:pole": fromDir(P.scale(Math.cos(0.5)).subtract(E1.scale(Math.sin(0.5))), 3.7); break;
    case "aurora:iss": {
      // 자정 쪽 타원 바로 남쪽 궤도에서 극 쪽을 비스듬히 본다: 커튼이 지평선 위로 선다
      const la = ((ovalLat(st.kp).night + 4) * Math.PI) / 180, Pv = new Vector3(P.x, P.y, P.z), Ev = new Vector3(E1.x, E1.y, E1.z);
      const T = Ev.scale(-Math.cos(la)).add(Pv.scale(Math.sin(la))).normalize().scale(1.04);
      const up = T.normalizeToNew(), eq = Ev.scale(-Math.sin(la)).subtract(Pv.scale(Math.cos(la))).normalize();
      cam.lowerRadiusLimit = 0.05;
      fromDir(eq.scale(0.5).add(up.scale(0.2)), 0.55, T);
      break;
    }
    case "aurora:south": fromDir(P.scale(-Math.cos(0.5)).subtract(E1.scale(Math.sin(0.5))), 3.7); break;
    case "flare:chain": fromDir(new Vector3(-0.12, 0.8, 0.6), 270, new Vector3(68, 0, -30)); break;
    case "flare:sun": fromDir(new Vector3(-1, 0.22, 0.12), 78, new Vector3(FLARE.sunX, 0, 0)); break;
    case "flare:day": fromDir(new Vector3(1, 0.32, 0.2), 3.3); break;
    case "flare:pole": fromDir(P.scale(Math.cos(0.45)).subtract(E1.scale(Math.sin(0.45))), 3.6); break;
    case "flare:magneto": cam.target = new Vector3(-6, 0, 0); cam.alpha = Math.PI / 2 + 0.62; cam.beta = 1.12; cam.radius = 80; break;
    case "belts:oblique": case "storm:belts": cam.target = T0; cam.alpha = Math.PI / 2 + 0.7; cam.beta = 1.02; cam.radius = 21; break;
    case "belts:equator": fromDir(P, 20); break;
    case "belts:side": cam.target = T0; cam.alpha = Math.PI / 2; cam.beta = Math.PI / 2 - 0.01; cam.radius = 17; st.show.cut = false; break;
    case "belts:follow": cam.target = belts.particles[0].ball.position.clone(); cam.radius = 4; break;
    case "belts:saa": fromDir(world.site(SAA.lat, SAA.lon), 3.6); break;                    // GPS 궤도(4.17) 고리 안에 들어가지 않게
  }
  if (was) {
    camGoal = { a: cam.alpha, b: cam.beta, r: cam.radius, t: cam.target.clone() };
    cam.target = was.t; cam.alpha = was.a; cam.beta = was.b; cam.radius = was.r;
  }
  document.querySelectorAll<HTMLButtonElement>("#cams button").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.k === (director ? "auto" : k))));
  $("hint").textContent = st.ground ? "드래그: 하늘 둘러보기 · 휠: 넓게/좁게 · 스페이스: 멈춤" : "왼쪽 드래그: 회전 · 휠: 확대 · 오른쪽 드래그: 이동 · 스페이스: 멈춤";
  applyVis(); buildTags(); drawControls();
}
/** 지상에서 오로라 띠가 가장 잘 보이는 방향: 지자기 극 쪽(또는 반대쪽) 방위와, 띠(높이 ~150 km)의 올려본각 */
function aimAurora(k: SiteKey) {
  const s = sites[k], D = Math.PI / 180, ml = magLat(s.lat, s.lon), o = ovalAt(env().kp, magLocalTime(frame, s.lat, s.lon));
  const target = o.eq + 0.34 * (o.pole - o.eq), dLat = target - ml;
  const la1 = s.lat * D, la2 = GEOMAG_POLE.lat * D, dl = (GEOMAG_POLE.lon - s.lon) * D;
  const toPole = Math.atan2(Math.sin(dl) * Math.cos(la2), Math.cos(la1) * Math.sin(la2) - Math.sin(la1) * Math.cos(la2) * Math.cos(dl)) / D;
  if (Math.abs(dLat) < 2.5) return { yaw: toPole, pitch: 62 };                       // 머리 위
  const d = Math.abs(dLat) * D, elev = Math.atan2(Math.cos(d) - RE_KM / (RE_KM + 150), Math.sin(d)) / D;
  return { yaw: dLat > 0 ? toPole : toPole + 180, pitch: Math.max(8, Math.min(70, elev + 14)) };
}
// 지상 시점 둘러보기
let drag: { x: number; y: number } | null = null;
canvas.addEventListener("pointerdown", e => { if (st.ground) { drag = { x: e.clientX, y: e.clientY }; canvas.setPointerCapture(e.pointerId); } });
canvas.addEventListener("pointermove", e => { if (st.ground && drag) { st.yaw -= (e.clientX - drag.x) * 0.15 * gcam.fov; st.pitch = Math.max(-5, Math.min(89, st.pitch + (e.clientY - drag.y) * 0.15 * gcam.fov)); drag = { x: e.clientX, y: e.clientY }; } });
canvas.addEventListener("pointerup", () => { drag = null; });
canvas.addEventListener("wheel", e => { if (st.ground) { e.preventDefault(); gcam.fov = Math.max(0.35, Math.min(2.2, gcam.fov * (1 + Math.sign(e.deltaY) * 0.08))); } }, { passive: false });
function groundCam() {
  if (!st.ground) return;
  const s = sites[st.ground], h = 1.2 / RE_KM;
  const p = world.site(s.lat, s.lon, h), up = p.normalizeToNew();
  const north = world.site(s.lat + 0.01, s.lon, h).subtract(p).normalize(), east = world.site(s.lat, s.lon + 0.01, h).subtract(p).normalize();
  const y = (st.yaw * Math.PI) / 180, pt = (st.pitch * Math.PI) / 180;
  const dir = north.scale(Math.cos(y) * Math.cos(pt)).add(east.scale(Math.sin(y) * Math.cos(pt))).add(up.scale(Math.sin(pt)));
  gcam.position.copyFrom(p); gcam.upVector = up; gcam.setTarget(p.add(dir));
}

/* ── 매 화면 ── */
/** 플레어 장면의 재생 빠르기 (시간/초): 빛이 오는 8 분은 천천히, CME 가 오는 19 시간은 빠르게 */
function flareRate(h: number) {
  return h < FLARE.peak - FLARE.light - 0.1 ? 0.06 : h < FLARE.sepOnset ? 1 / 60 : h < 4 ? 0.12 : h < FLARE.shock - 0.6 ? 0.9 : h < FLARE.shock + 1.5 ? 0.15 : 0.5;
}
/* ── 화면 효과: X선 도착 섬광 · 충격파 섬광 · SOHO 사진기의 ‘양성자 눈보라’ · 사건 자막 ── */
let fxState: { flash: number; shock: number; snow: number; alarm?: number } | null = null;
const fx = $<HTMLCanvasElement>("fx"), fxc = fx.getContext("2d")!;
const EVENTS: { a: number; b: number; t: string; s: string; cls: string }[] = [
  { a: FLARE.peak - FLARE.light - 0.03, b: FLARE.peak - 0.01, t: "💥 X17.2 플레어 폭발", s: "활동 영역 10486 — GOES 관측 사상 손꼽히는 대형 플레어. 빛은 8 분 19 초 뒤 지구에", cls: "hot" },
  { a: FLARE.peak - 0.005, b: FLARE.peak + 0.1, t: "⚡ 8 분 19 초 뒤, X선 도착", s: "낮 쪽 전리층 D 층이 짙어져 단파 통신 두절 (R4)", cls: "cyan" },
  { a: FLARE.sepOnset + 0.1, b: FLARE.sepOnset + 0.9, t: "☢ 양성자 폭풍 S4", s: "빛에 가까운 속도의 양성자가 자기력선을 따라 극관으로 쏟아진다 (지상 중성자 관측소까지 반응)", cls: "pink" },
  { a: 4, b: 7.2, t: "☄ CME 출발 — 초속 약 2000 km", s: "수십억 톤의 자기 구름이 1억 5천만 km 를 19 시간에", cls: "hot" },
  { a: FLARE.shock - 0.04, b: FLARE.shock + 0.9, t: "💢 CME 충돌!", s: "자기권계면이 지구 반지름 10 배 → 4.3 배까지 밀려 들어왔다", cls: "hot" },
  { a: FLARE.second - 0.15, b: FLARE.second + 0.6, t: "💥 두 번째 플레어 X10", s: "10월 29일 20:49 UT — 같은 활동 영역에서 또", cls: "hot" },
  { a: 36.3, b: 38.8, t: "🌌 G5 대폭풍 — Dst −353 nT", s: "오로라가 미국 남부 · 지중해까지 내려왔다. 이튿날 스웨덴 말뫼 정전", cls: "green" },
];
let bannerKey = -1;
function drawFx() {
  const w = fx.clientWidth, h = fx.clientHeight, dpr = Math.min(2, devicePixelRatio || 1);
  if (fx.width !== Math.round(w * dpr) || fx.height !== Math.round(h * dpr)) { fx.width = Math.round(w * dpr); fx.height = Math.round(h * dpr); }
  fxc.setTransform(dpr, 0, 0, dpr, 0, 0); fxc.clearRect(0, 0, w, h);
  const ban = $("banner");
  if (!fxState) { if (bannerKey !== -1) { ban.classList.remove("on"); bannerKey = -1; } return; }
  const f = fxState;
  if (f.flash > 0.01) {
    const g = fxc.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, Math.max(w, h) * 0.7);
    g.addColorStop(0, `rgba(235,245,255,${f.flash})`); g.addColorStop(1, `rgba(150,190,255,${f.flash * 0.5})`);
    fxc.fillStyle = g; fxc.fillRect(0, 0, w, h);
  }
  if (f.shock > 0.02) {
    const g = fxc.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.2, w / 2, h / 2, Math.max(w, h) * 0.75);
    g.addColorStop(0, "rgba(255,140,60,0)"); g.addColorStop(1, `rgba(255,120,40,${f.shock * 0.35})`);
    fxc.fillStyle = g; fxc.fillRect(0, 0, w, h);
  }
  if (f.alarm && f.alarm > 0.01) {
    // 큰 폭풍의 주상: 화면 가장자리가 붉게 맥박친다
    const p = f.alarm * (0.55 + 0.45 * Math.sin(st.t * 3.2)), g = fxc.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.38, w / 2, h / 2, Math.max(w, h) * 0.78);
    g.addColorStop(0, "rgba(255,40,30,0)"); g.addColorStop(1, `rgba(255,40,30,${p * 0.32})`);
    fxc.fillStyle = g; fxc.fillRect(0, 0, w, h);
  }
  if (f.snow > 0) {
    // 2003-10-28 SOHO/LASCO 사진: 양성자가 사진기 센서에 부딪쳐 흰 점 · 짧은 줄이 눈보라처럼 찍혔다
    const n = Math.round(f.snow * 900);
    fxc.fillStyle = "rgba(255,255,255,0.85)"; fxc.strokeStyle = "rgba(255,255,255,0.7)"; fxc.lineWidth = 1;
    for (let i = 0; i < n; i++) {
      const x = Math.random() * w, y = Math.random() * h;
      if (Math.random() < 0.8) fxc.fillRect(x, y, 1 + Math.random() * 1.5, 1 + Math.random() * 1.5);
      else { const a = Math.random() * Math.PI, L = 3 + Math.random() * 9; fxc.beginPath(); fxc.moveTo(x, y); fxc.lineTo(x + Math.cos(a) * L, y + Math.sin(a) * L); fxc.stroke(); }
    }
    fxc.font = "600 13px system-ui, sans-serif"; fxc.fillStyle = "rgba(255,255,255,0.85)";
    fxc.fillText("SOHO 위성 사진기에 양성자가 부딪쳐 생긴 ‘눈보라’ (실제 2003-10-28 사진에 찍혔다)", 22, h - 92);
  }
  const evs = mode() === "flare" ? EVENTS : stormInfo().ev, fh = curH(), i = evs.findIndex(e => fh >= e.a && fh <= e.b);
  const key = i < 0 ? -1 : mode() === "flare" ? i : 1000 * (st.storm.idx + 1) + i;
  if (key !== bannerKey) {
    bannerKey = key;
    if (i >= 0) { const e = evs[i]; ban.className = "banner " + e.cls; ban.innerHTML = `<b>${e.t}</b><span>${e.s}</span>`; void ban.offsetWidth; ban.classList.add("on"); }
    else ban.classList.remove("on");
  }
}
let cmeXv: number | null = null;
const cmeX = () => cmeXv;
function updateScene(dt: number) {
  const m = mode();
  if (st.playing) {
    st.t += dt;
    if (m === "storm") { const S = STORMS[st.storm.idx], d = st.storm.h - S.shock, k = d > -0.35 && d < 0.6 ? 0.22 : d < -3 ? 2.5 : 1; st.storm.h = Math.min(S.hours, st.storm.h + dt * st.storm.rate * k); if (st.storm.h >= S.hours) st.storm.h = 0; }
    else if (m === "flare") { st.flare.h += dt * flareRate(st.flare.h) * st.flare.speed; if (st.flare.h >= FLARE.hours) st.flare.h = 0; }
    else st.date += dt * 1000 * st.rate;
  }
  if (m === "storm") st.date = STORMS[st.storm.idx].t0.getTime() + st.storm.h * 3600e3;
  if (m === "flare") st.date = FLARE.t0 + st.flare.h * 3600e3;
  requestShells();
  frame = frameAt(new Date(st.date));
  world.setFrame(frame);
  const e = env();
  const camPos = scene.activeCamera!.globalPosition;
  world.tick(camPos, st.t);
  // 자기권
  mag.wind = { v: e.v, n: e.n, by: e.by, bz: e.bz };
  mag.cmeK = null;
  if (m === "storm") {
    const S = STORMS[st.storm.idx], h = st.storm.h;
    mag.rcAmt = Math.min(1, Math.max(0, -(e.dst ?? 0) / 400));
    cmeXv = h < S.shock - 0.2 ? 13 + 147 * (1 - h / S.shock) : null;
    mag.hit = h < S.shock - 0.02 ? 0 : Math.exp(-(((h - S.shock) / 0.3) ** 2));
    mag.alarm = Math.max(0, Math.min(1, (7.2 - e.R0) / 1.4));
  } else if (m === "flare") {
    // CME: 11:0x UT 에 태양을 떠나 19 시간 뒤 지구에 — 멀어질수록 부풀어 오른다
    const h = st.flare.h, u = (h - FLARE.cmeLaunch) / (FLARE.shock - FLARE.cmeLaunch);
    mag.rcAmt = Math.min(1, Math.max(0, -(e.dst ?? 0) / 400));
    cmeXv = u > 0 && h < FLARE.shock + 0.5 ? FLARE.sunX * (1 - u) - 4 : null;
    mag.cmeK = 0.12 + 0.88 * Math.min(1, Math.max(0, u));
    mag.hit = h < FLARE.shock - 0.02 ? 0 : Math.exp(-(((h - FLARE.shock) / 0.3) ** 2));
    mag.alarm = Math.max(0, Math.min(1, (7.2 - e.R0) / 1.4));
  } else { cmeXv = null; mag.rcAmt = 0.15; mag.hit = 0; mag.alarm = 0; }
  mag.cmeX = cmeXv;
  updateLines();
  if (m === "magneto" || stormy(m)) mag.tick(st.playing ? Math.min(dt, 0.05) : 0, st.t, camPos);
  // 밴 앨런대
  const ecc = ecefToGsm(frame, llToEcef(ECC_DIPOLE.lat, ECC_DIPOLE.lon, ECC_DIPOLE.km / RE_KM));
  belts.setBasis(frame.psi, ecc); belts.setEcef(frame.M);
  if (stormy(m)) { const S = curStorm(), h = curH(); belts.amp = { inner: 1, outer: sample(S, h, "outer"), slot: sample(S, h, "slot") * 0.9 }; belts.lshift = sample(S, h, "lshift"); belts.speed = 2.5; }
  else { belts.amp = { inner: st.show.inner ? 1 : 0, outer: st.show.outer ? 1 : 0, slot: 0 }; belts.lshift = 0; belts.speed = st.beltSpeed; }
  belts.tick(st.t);
  belts.setVolume({ on: st.show.glow, camPos: scene.activeCamera!.globalPosition, cut: m === "belts" && st.show.bcut, amt: m === "belts" ? 1 : 0.6 });
  if (m === "belts" && st.show.parts && st.playing) belts.tickParticles(Math.min(dt, 0.05), st.beltSpeed);
  belts.setOrbits(frame.spin, st.date / 3600e3, (m === "belts" || (m === "storm" && st.curCam !== "pole") || (m === "flare" && st.curCam === "magneto")) && st.show.orbits);
  if (st.curCam === "follow" && m === "belts") cam.target = belts.particles[0].ball.position.clone();
  // 오로라
  aur.set({ psi: frame.psi, kp: e.kp, t: st.t, hScale: st.ground ? 1 : st.hScale, amt: m === "magneto" ? 0.6 : st.ground ? 2.0 : stormy(m) ? 1 + 0.8 * Math.max(0, Math.min(1, (e.kp - 6) / 3)) : 1, precip: 0.8, ground: !!st.ground, camPos: scene.activeCamera!.globalPosition });
  world.earthMat.setFloat("lights", st.ground ? 0.07 : 1); world.earthMat.setFloat("rim", st.ground ? 0 : 1);
  // 지표 자기장 지도 · 플레어의 전리층 효과
  const bas = dipoleBasis(frame.psi), Pw = W(bas.p);
  world.earthMat.setFloat("magMode", m === "dipole" ? st.magMode : m === "belts" && st.show.fmap ? 1 : 0);
  world.earthMat.setVector3("magP", Pw);
  const fl = m === "flare", fh = st.flare.h, pfu = fl ? protons(fh) : 0;
  const pcaLat = 63 - 11 * Math.min(1, Math.max(0, -(e.dst ?? 0) / 350));
  world.earthMat.setFloat("haf0", fl ? haf0(xray(fh)) : 0);
  world.earthMat.setFloat("pca", fl ? Math.max(0, Math.min(1, (Math.log10(pfu) - 1) / 2.4)) : 0); world.earthMat.setFloat("pcaLat", pcaLat);
  // 태양: 지구보다 8 분 19 초 먼저 플레어가 보인다
  const hs = fh + FLARE.light;                                         // 태양에서 본 시각
  const fs = fl ? Math.max(0, Math.min(1, Math.log10(xray(hs) / 3e-6) / Math.log10(1.72e-3 / 3e-6))) : 0;
  const ring = fl && fh > FLARE.cmeLaunch && fh < FLARE.cmeLaunch + 4 ? 1.1 + (fh - FLARE.cmeLaunch) * 0.75 : 0;
  // 모턴 · EIT 파: 플레어 자리에서 원반 위로 약 1000 km/s (태양 반지름을 시간당 5 배쯤)
  const wave = fl && hs > FLARE.peak - 0.06 && hs < FLARE.peak + 0.45 ? (hs - FLARE.peak + 0.06) * 4.5 : 0;
  const spike = fl ? Math.max(0, (fs - 0.6) / 0.4) ** 1.5 * (1 + 0.12 * Math.sin(st.t * 23) * Math.sin(st.t * 7.3)) : 0;
  world.setSun({ flare: fs ** 1.6, fpos: [-0.134, -0.276], cme: ring, band: fl ? 304 : 171, scale: fl ? 2.4 : 1, t: st.t, wave, spike });
  flare.set({ h: fh, t: st.t, camPos, P: Pw, E1: W(bas.e1), E2: W(bas.e2), cut: pcaLat, show: fl, showSep: st.show.sep, spiral: st.curCam === "chain" || st.curCam === "sun" || st.curCam === "magneto", near: st.curCam === "day" || st.curCam === "pole" ? 0.45 : st.curCam === "sun" ? 0.3 : 1 });
  if (fl) {
    if (flarePipe) { const wide = st.curCam === "sun" || st.curCam === "chain"; flarePipe.bloomWeight = wide ? 0.55 + 0.9 * spike : 0.35; flarePipe.bloomThreshold = wide ? 0.45 : 0.8; }
    if (director) { const s = autoShot(fh); if (s !== st.curCam) setCam(s, true); }
    // 충격파 도착: 사진기가 흔들린다
    const sk = Math.exp(-(((fh - FLARE.shock) / 0.06) ** 2)) * (st.playing ? 1 : 0);
    if (sk > 0.01) cam.targetScreenOffset.set((Math.random() - 0.5) * sk * cam.radius * 0.03, (Math.random() - 0.5) * sk * cam.radius * 0.03);
    else cam.targetScreenOffset.set(0, 0);
    fxState = { flash: Math.max(Math.exp(-(((fh - (st.curCam === "sun" ? FLARE.peak - FLARE.light : FLARE.peak)) / 0.022) ** 2)) * 0.55, 0), shock: sk, snow: st.curCam === "sun" ? Math.max(0, Math.min(1, (Math.log10(pfu) - 1) / 2.6)) : 0 };
  } else if (m === "storm") {
    const S = STORMS[st.storm.idx], h = st.storm.h, near = st.curCam === "pole" || st.curCam === "belts" || st.curCam === "near";
    // CME 구름: 태양 자리(장면 x = 170)에서 앞면이 활 모양 충격파(≈13 Re)에 닿는 순간이 급시작. 지나간 뒤 2.5 시간에 걸쳐 흐려진다
    const front = 13 + 147 * (1 - h / S.shock), fade = Math.min(1, h / 0.4) * (h < S.shock ? 1 : Math.max(0, 1 - (h - S.shock) / 2.5));
    flare.stormCloud({ on: !near, lead: FLARE.sunX - front, amt: 0.85 * fade * (st.curCam === "impact" ? 0.55 : 1), t: st.t });
    if (flarePipe) { flarePipe.bloomWeight = near ? 0.28 : 0.4 + 0.6 * mag.hit; flarePipe.bloomThreshold = near ? 0.6 : 0.42; }
    if (director) { const s = stormShot(h); if (s !== st.curCam) setCam(s, true); }
    const sk = Math.exp(-(((h - S.shock) / 0.07) ** 2)) * (st.playing ? 1 : 0);
    if (sk > 0.01) cam.targetScreenOffset.set((Math.random() - 0.5) * sk * cam.radius * 0.035, (Math.random() - 0.5) * sk * cam.radius * 0.035);
    else cam.targetScreenOffset.set(0, 0);
    fxState = { flash: Math.exp(-(((h - S.shock) / 0.03) ** 2)) * 0.5, shock: sk, snow: 0, alarm: Math.max(0, Math.min(1, (-(e.dst ?? 0) - 150) / 250)) };
  } else { fxState = null; if (flarePipe && m === "aurora") { flarePipe.bloomWeight = 0.75; flarePipe.bloomThreshold = 0.3; } if (flarePipe && m === "belts") { flarePipe.bloomWeight = 0.6; flarePipe.bloomThreshold = 0.35; } }
  followGoal(dt);
  // ① 축 · 자석 · 나침반
  if (m === "dipole") {
    const s = W(frame.spin), p = W(dipoleBasis(frame.psi).p);
    MeshBuilder.CreateLines("axisSpin", { points: [s.scale(-1.7), s.scale(1.7)], instance: axisSpin });
    MeshBuilder.CreateLines("axisDip", { points: [p.scale(-1.9), p.scale(1.9)], instance: axisDip });
    magnet.rotationQuaternion = null; magnet.rotation = Vector3.Zero();
    const yAxis = p, xAxis = Vector3.Cross(yAxis, Math.abs(p.z) < 0.9 ? new Vector3(0, 0, 1) : new Vector3(1, 0, 0)).normalize(), zAxis = Vector3.Cross(xAxis, yAxis);
    magnet.rotation = Vector3.RotationFromAxis(xAxis, yAxis, zAxis);
    const c: FieldCfg = fieldCfg(), bv: V3 = [0, 0, 0];                 // IGRF 방향
    for (const n of needles) {
      const pos = world.site(n.lat, n.lon, 0.03);
      field(c, pos.x, pos.z, pos.y, bv);
      const bw = W(bv).normalize(), ax = Vector3.Cross(bw, pos).normalize(), az = Vector3.Cross(ax, bw);
      n.mesh.position = pos; n.mesh.rotation = Vector3.RotationFromAxis(ax, bw, az);
    }
  }
  groundCam();
}

/* ── 그래프 · 읽은 값 ── */
const f1 = (v: number) => v.toFixed(1), f0 = (v: number) => v.toFixed(0);
function axesBox(c: CanvasRenderingContext2D, w: number, h: number) { c.clearRect(0, 0, w, h); c.font = "12px system-ui, sans-serif"; c.textBaseline = "middle"; return { L: 46, R: w - 12, T: 14, B: h - 24 }; }
function grid(c: CanvasRenderingContext2D, A: { L: number; R: number; T: number; B: number }, x0: number, x1: number, y0: number, y1: number, xs: number[], ys: number[], fx: (v: number) => string, fy: (v: number) => string) {
  const X = (v: number) => A.L + ((v - x0) / (x1 - x0)) * (A.R - A.L), Y = (v: number) => A.B - ((v - y0) / (y1 - y0)) * (A.B - A.T);
  c.strokeStyle = "rgba(255,255,255,.12)"; c.fillStyle = "rgba(220,240,255,.65)"; c.lineWidth = 1;
  c.textAlign = "center"; for (const v of xs) { c.beginPath(); c.moveTo(X(v), A.T); c.lineTo(X(v), A.B); c.stroke(); c.fillText(fx(v), X(v), A.B + 12); }
  c.textAlign = "right"; for (const v of ys) { c.beginPath(); c.moveTo(A.L, Y(v)); c.lineTo(A.R, Y(v)); c.stroke(); c.fillText(fy(v), A.L - 5, Y(v)); }
  return { X, Y };
}
function curve(c: CanvasRenderingContext2D, X: (v: number) => number, Y: (v: number) => number, xs: number[], f: (x: number) => number, col: string, wdt = 2) {
  c.strokeStyle = col; c.lineWidth = wdt; c.beginPath(); xs.forEach((x, i) => { const y = Y(f(x)); i ? c.lineTo(X(x), y) : c.moveTo(X(x), y); }); c.stroke();
}
const range = (a: number, b: number, n: number) => Array.from({ length: n + 1 }, (_, i) => a + ((b - a) * i) / n);

function readouts(): [string, string, string?][] {
  const m = mode(), e = env(), psiDeg = (frame.psi * 180) / Math.PI;
  const ss = frame.subsolar;
  if (m === "dipole") {
    const tilt = (Math.acos(Math.max(-1, Math.min(1, Vector3.Dot(W(frame.spin), W(dipoleBasis(frame.psi).p))))) * 180) / Math.PI;
    const ml = magLat(37.57, 126.98), se = elements(frame.gh, 37.57, 126.98), dp = dipoleOf(frame.gh);
    const LL = (la: number, lo: number) => `${f1(Math.abs(la))}°${la >= 0 ? "N" : "S"}, ${f1(Math.abs(lo))}°${lo >= 0 ? "E" : "W"}`;
    return [["IGRF-14 연도", decimalYear(new Date(st.date)).toFixed(2)], ["쌍극자 세기 B₀ (1차 항)", `${f0(dp.B0)} nT`],
      ["지자기 북극 (쌍극자 축)", LL(dp.lat, dp.lon)], ["자북극 (복각 90°)", shell ? LL(shell.dipN.lat, shell.dipN.lon) : "계산 중…", "good"],
      ["서울 F · 복각 I · 편각 D", `${f0(se.F)} nT · ${f1(se.I)}° · ${f1(se.D)}°`], ["서울의 지자기 위도", `${f1(ml)}°`],
      ["가장 약한 곳 (남대서양)", shell ? `${f0(shell.saa.F)} nT · ${LL(shell.saa.lat, shell.saa.lon)}` : "계산 중…", "warn"], ["가장 센 곳", shell ? `${f0(shell.fmax.F)} nT · ${LL(shell.fmax.lat, shell.fmax.lon)}` : "…"],
      ["쌍극자 기울기 ψ (태양 쪽으로)", `${f1(psiDeg)}°`], ["자전축 ↔ 자기 축", `${f1(tilt)}°`], ["태양이 머리 위인 곳", `${f1(ss.lat)}°, ${f1(ss.lon)}°`]];
  }
  if (m === "magneto") {
    const L = lastLines;
    return [["태양풍 속력 · 밀도", `${f0(e.v)} km/s · ${f1(e.n)} /cm³`], ["동압 P", `${e.P.toFixed(2)} nPa`], ["IMF Bz (GSM)", `${f1(e.bz)} nT ${e.bz < 0 ? "(남쪽: 재결합)" : "(북쪽)"}`, e.bz < -5 ? "warn" : ""],
      ["자기권계면 거리 R₀", `${f1(e.R0)} Re`, e.R0 < 6.6 ? "bad" : ""], ["충격파 거리", `${f1(e.R0 * BS_RATIO)} Re`], ["쌍극자 기울기 ψ", `${f1(psiDeg)}°`],
      ["열린 / 닫힌 자기력선", L ? `${L.nOpen} / ${L.nClosed}` : "—"], ["추정 Kp", f1(e.kp)],
      ...(st.live ? [["실시간 자료 시각 (UTC)", st.live.time.replace("T", " ").slice(0, 16), "good"] as [string, string, string], ["실시간 Kp · Dst", `${st.live.kp ?? "—"} · ${st.live.dst ?? "—"} nT`] as [string, string]] : [])];
  }
  if (m === "aurora") {
    const ov = ovalLat(e.kp);
    const rows: [string, string, string?][] = [["Kp 지수", f1(e.kp), e.kp >= 7 ? "bad" : e.kp >= 5 ? "warn" : ""], ["오로라 타원 (자정 쪽)", `지자기 위도 ${f0(ov.night)}° ~ ${f0(ov.nightP)}°`], ["오로라 타원 (정오 쪽)", `지자기 위도 ${f0(ov.day)}° ~ ${f0(ov.dayP)}°`]];
    for (const k of Object.keys(sites) as SiteKey[]) {
      const s = sites[k], ml = magLat(s.lat, s.lon), alt = sunAltitude(frame, s.lat, s.lon), mlt = magLocalTime(frame, s.lat, s.lon);
      const o = ovalAt(e.kp, mlt);
      const see = alt > -6 ? "낮·박명 — 안 보임" : ml >= o.eq - 1 && ml <= o.pole + 1 ? "머리 위 가능" : ml > o.pole ? "남쪽 하늘에" : o.eq - ml < 9 ? "북쪽 하늘 낮게" : o.eq - ml < 20 ? "북쪽 지평선에 붉게 걸침" : "어려움";
      rows.push([`${s.name} (지자기 ${f0(ml)}°)`, `해 고도 ${f0(alt)}° · MLT ${f1(mlt)} h · ${see}`]);
    }
    return rows;
  }
  if (m === "belts") {
    const p = belts.particles;
    const row = (q: typeof p[0], n: string): [string, string] => [`${n} 주기 (회전 · 되튐 · 표류)`, `${q.gyroT ? q.gyroT.toFixed(2) : "—"} · ${q.bounceT ? q.bounceT.toFixed(1) : "…"} · ${q.driftT ? q.driftT.toFixed(0) : "…"} s`];
    return [["쌍극자 기울기 ψ", `${f1(psiDeg)}°`], ["편심 쌍극자 중심 (IGRF)", `${f0(ECC_DIPOLE.km)} km · ${f1(ECC_DIPOLE.lat)}°N ${f1(ECC_DIPOLE.lon)}°E 쪽`],
      ["표류 껍질 (IGRF 자기력선)", shell ? `${SH.NL * SH.NLON} 개 · ${(shell.ms / 1000).toFixed(1)} 초 계산` : "계산 중…", shell ? "good" : ""], row(p[0], "전자"), row(p[1], "양성자"), ["표류 바퀴 수 (전자 · 양성자)", `${p[0].laps ?? 0} · ${p[1].laps ?? 0}`], ["시험 입자 L · 피치각", `${st.pL} · ${st.pAlpha}°`]];
  }
  if (m === "flare") {
    const h = st.flare.h, F = xray(h), pf = protons(h), dst = e.dst ?? 0, r = rScale(F), sc = sScale(pf), u = (h - FLARE.cmeLaunch) / (FLARE.shock - FLARE.cmeLaunch);
    const ph = h < FLARE.peak - 0.4 ? "플레어 시작 — X선이 늘어난다" : h < FLARE.peak + 0.05 ? "충격 단계 — X17.2 최고 (11:10 UT)" : h < FLARE.sepOnset ? "빛 도착 · 양성자 출발" : h < 4 ? "양성자 비 도착 (GLE 11:22 UT) · 극관 흡수"
      : h < FLARE.shock ? "CME 가 오는 중 (1 AU 를 19 시간에)" : h < FLARE.shock + 1.2 ? "CME 도착 — 급시작 (자기권 압축)" : Math.abs(h - FLARE.second) < 1 ? "두 번째 플레어 X10 (29일 20:49 UT)" : sample(curStorm(), Math.min(FLARE.hours, h + 0.5), "dst") < dst - 0.5 ? "자기 폭풍 주상 (Dst 하강)" : "회복기";
    const eta = u <= 0 ? "아직 출발 전" : u < 1 ? `태양에서 ${f0(u * 15)} 천만 km · 도착까지 ${f1(FLARE.shock - h)} h` : "도착 (충격파 통과)";
    return [["단계", ph, h > FLARE.peak - 0.4 ? "warn" : ""], ["GOES X선 (1–8 Å)", `${xClass(F)} · ${F.toExponential(1)} W/m²`, F >= 1e-4 ? "bad" : F >= 1e-5 ? "warn" : ""],
      ["전파 두절", r ? `R${r} · HF ${f0(haf0(F))} MHz 까지 흡수` : "없음", r >= 3 ? "bad" : r ? "warn" : ""], ["양성자 ≥ 10 MeV", `${pf < 10 ? f1(pf) : f0(pf)} pfu${sc ? ` · S${sc}` : ""}`, sc >= 3 ? "bad" : sc ? "warn" : ""],
      ["극관 흡수 경계", `지자기 위도 ${f0(63 - 11 * Math.min(1, Math.max(0, -dst / 350)))}°`], ["CME", eta, u >= 1 && u < 1.1 ? "bad" : ""],
      ["태양풍 v · Bz", `${f0(e.v)} km/s · ${f1(e.bz)} nT`, e.bz < -10 ? "bad" : ""], ["자기권계면 R₀", `${f1(e.R0)} Re`, e.R0 < 6.6 ? "bad" : ""], ["Dst · Kp", `${f0(dst)} nT · ${f1(e.kp)}`, dst < -200 ? "bad" : dst < -50 ? "warn" : ""]];
  }
  const S = STORMS[st.storm.idx], h = st.storm.h, dst = e.dst ?? 0, ph = h < S.shock ? "폭풍 전 (CME 가 오는 중)" : h < S.shock + 1.2 ? "급시작 (자기권 압축)" : sample(S, Math.min(S.hours, h + 0.5), "dst") < dst - 0.5 ? "주상 (Dst 하강)" : dst < -30 ? "회복기" : "거의 회복";
  return [["단계", ph, h >= S.shock ? "warn" : ""], ["태양풍 v · n", `${f0(e.v)} km/s · ${f1(e.n)} /cm³`], ["IMF Bz", `${f1(e.bz)} nT`, e.bz < -10 ? "bad" : ""], ["동압 · R₀", `${f1(e.P)} nPa · ${f1(e.R0)} Re`, e.R0 < 6.6 ? "bad" : ""],
    ["Dst (버튼 식)", `${f0(dst)} nT`, dst < -200 ? "bad" : dst < -50 ? "warn" : ""], ["Kp (어림)", f1(e.kp)], ["오로라 타원 밤 쪽", `지자기 위도 ${f1(ovalLat(e.kp).night)}°`], ["바깥 밴 앨런대", `${(sample(S, h, "outer") * 100).toFixed(0)} %`]];
}

function graph(c: CanvasRenderingContext2D, w: number, h: number) {
  const m = mode(), e = env();
  if (m === "dipole") {
    // 서울을 지나는 경선(127°E) 위: IGRF 실제 값(실선) 과 쌍극자(점선)
    const A = axesBox(c, w, h), { X, Y } = grid(c, A, -90, 90, -90, 90, [-90, -60, -30, 0, 30, 60, 90], [-90, -45, 0, 45, 90], v => `${v}°`, v => `${v}`);
    const xs = range(-89, 89, 89), gh = frame.gh, B0d = dipoleOf(gh).B0;
    const dipF = (la: number) => { const ml = (magLat(la, 127) * Math.PI) / 180; return (B0d * Math.sqrt(1 + 3 * Math.sin(ml) ** 2)) / 1000; };
    const dipI = (la: number) => (Math.atan(2 * Math.tan((magLat(la, 127) * Math.PI) / 180)) * 180) / Math.PI;
    c.setLineDash([4, 4]); curve(c, X, Y, xs, dipF, "rgba(255,122,184,.7)", 1.4); curve(c, X, Y, xs, dipI, "rgba(127,232,255,.7)", 1.4); c.setLineDash([]);
    curve(c, X, Y, xs, la => elements(gh, la, 127).F / 1000, "#ff7ab8"); curve(c, X, Y, xs, la => elements(gh, la, 127).I, "#7fe8ff");
    const se = elements(gh, 37.57, 126.98); c.fillStyle = "#ffd84a"; c.beginPath(); c.arc(X(37.57), Y(se.I), 4, 0, 7); c.fill(); c.beginPath(); c.arc(X(37.57), Y(se.F / 1000), 4, 0, 7); c.fill(); c.textAlign = "left"; c.fillText("서울", X(37.57) + 6, Y(se.I) + 10);
    c.fillStyle = "#ff7ab8"; c.fillText("세기 F (천 nT)", A.L + 6, A.T + 6); c.fillStyle = "#7fe8ff"; c.fillText("복각 I (°)", A.L + 96, A.T + 6); c.fillStyle = "rgba(255,255,255,.7)"; c.fillText("실선 IGRF · 점선 쌍극자", A.R - 150, A.B - 8);
    return "가로: 위도 (동경 127° 경선 위, 남극 → 북극). 실제 자기장(실선)은 쌍극자(점선)와 몇 천 nT 씩 다르다.";
  }
  if (m === "magneto" && st.live && st.live.series.length > 10) {
    const S = st.live.series, t0 = S[0].t, t1 = S[S.length - 1].t, hh = (h - 10) / 3;
    const rows: [keyof (typeof S)[0], string, number, number, string][] = [["v", "속력 km/s", 250, 900, "#ffd84a"], ["n", "밀도 /cm³", 0, 30, "#ff9a5a"], ["bz", "Bz nT", -20, 20, "#7fe8ff"]];
    c.clearRect(0, 0, w, h); c.font = "11px system-ui, sans-serif";
    rows.forEach(([k, lab, lo, hi, col], i) => {
      const T = 4 + i * (hh + 3), B = T + hh, X = (t: number) => 44 + ((t - t0) / (t1 - t0)) * (w - 56), Y = (v: number) => B - ((Math.max(lo, Math.min(hi, v)) - lo) / (hi - lo)) * (B - T);
      c.fillStyle = "rgba(255,255,255,.05)"; c.fillRect(44, T, w - 56, hh);
      if (k === "bz") { c.strokeStyle = "rgba(255,255,255,.3)"; c.beginPath(); c.moveTo(44, Y(0)); c.lineTo(w - 12, Y(0)); c.stroke(); }
      c.strokeStyle = col; c.lineWidth = 1.3; c.beginPath(); S.forEach((p, j) => { const y = Y(p[k] as number); j ? c.lineTo(X(p.t), y) : c.moveTo(X(p.t), y); }); c.stroke();
      c.fillStyle = col; c.textAlign = "right"; c.textBaseline = "middle"; c.fillText(lab.split(" ")[0], 40, T + hh / 2);
    });
    return "NOAA 실시간 1분 자료 (지난 24시간, L1 지점 — 지구에 닿기 약 40~60분 전).";
  }
  if (m === "magneto") {
    const A = axesBox(c, w, h), { X, Y } = grid(c, A, 0, 20, 4, 14, [0, 5, 10, 15, 20], [4, 6, 8, 10, 12, 14], v => `${v}`, v => `${v}`);
    const xs = range(0.2, 20, 120);
    curve(c, X, Y, xs, P => shueR0(P, 5), "#7dffb0", 1.5); curve(c, X, Y, xs, P => shueR0(P, -15), "#ff7a7a", 1.5); curve(c, X, Y, xs, P => shueR0(P, e.bz), "#7fe8ff", 2.5);
    c.strokeStyle = "rgba(255,216,74,.7)"; c.setLineDash([4, 4]); c.beginPath(); c.moveTo(A.L, Y(6.6)); c.lineTo(A.R, Y(6.6)); c.stroke(); c.setLineDash([]);
    c.fillStyle = "#ffd84a"; c.textAlign = "right"; c.fillText("정지 궤도 6.6 Re", A.R, Y(6.6) - 8);
    c.beginPath(); c.arc(X(Math.min(20, e.P)), Y(e.R0), 5, 0, 7); c.fill();
    c.textAlign = "left"; c.fillStyle = "#7dffb0"; c.fillText("Bz = +5", A.L + 6, A.T + 4); c.fillStyle = "#ff7a7a"; c.fillText("Bz = −15", A.L + 70, A.T + 4);
    return "가로: 태양풍 동압 P (nPa) · 세로: 자기권계면 거리 R₀ (Re). 압력이 64배가 되어도 R₀ 는 반쯤 줄 뿐 (P^−1/6.6).";
  }
  if (m === "aurora") {
    const A = axesBox(c, w, h), { X, Y } = grid(c, A, 0, 9, 20, 80, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], [20, 30, 40, 50, 60, 70, 80], v => `${v}`, v => `${v}°`);
    c.fillStyle = "rgba(80,255,140,.22)"; c.beginPath(); range(0, 9, 30).forEach((k, i) => (i ? c.lineTo(X(k), Y(ovalLat(k).nightP)) : c.moveTo(X(k), Y(ovalLat(k).nightP)))); range(9, 0, 30).forEach(k => c.lineTo(X(k), Y(ovalLat(k).night))); c.closePath(); c.fill();
    curve(c, X, Y, range(0, 9, 30), k => ovalLat(k).night, "#5dff8a"); curve(c, X, Y, range(0, 9, 30), k => ovalLat(k).night - 15, "rgba(255,120,130,.8)", 1.2);
    c.fillStyle = "rgba(255,140,150,.9)"; c.textAlign = "right"; c.fillText("붉은 꼭대기가 지평선에 걸리는 한계 (어림)", A.R - 4, Y(ovalLat(9).night - 15) - 9);
    c.textAlign = "left";
    for (const k of Object.keys(sites) as SiteKey[]) { const ml = magLat(sites[k].lat, sites[k].lon); c.strokeStyle = "rgba(255,255,255,.5)"; c.setLineDash([3, 4]); c.beginPath(); c.moveTo(A.L, Y(ml)); c.lineTo(A.R, Y(ml)); c.stroke(); c.setLineDash([]); c.fillStyle = "#fff"; c.fillText(sites[k].name, A.L + 4, Y(ml) - 7); }
    c.fillStyle = "#ffd84a"; c.beginPath(); c.arc(X(e.kp), Y(ovalLat(e.kp).night), 5, 0, 7); c.fill();
    return "가로: Kp · 세로: 지자기 위도. 초록 띠 = 자정 쪽 오로라 타원. 높이 300~400 km 의 붉은 오로라 꼭대기는 그보다 15° 쯤 남쪽에서도 북쪽 지평선에 걸려 보일 수 있다 (2024년 5월 우리나라).";
  }
  if (m === "belts" && shell) {
    // 같은 Bm 을 지키는 입자의 거울점 고도 (낮은 쪽 끝) — 자기 경도를 돌며
    const A = axesBox(c, w, h), { X, Y } = grid(c, A, -180, 180, 0, 3000, [-180, -120, -60, 0, 60, 120, 180], [0, 1000, 2000, 3000], v => `${v}°`, v => `${v}`);
    const sh = shell, lnr = Math.log(SH.Lmax / SH.Lmin);
    const cases: [number, number, string][] = [[1.25, 0.18, "#ff7a4a"], [1.4, 0.3, "#ffb347"], [1.7, 0.42, "#ffe08a"]];
    for (const [L, jf, col] of cases) {
      const li = Math.round((Math.log(L / SH.Lmin) / lnr) * (SH.NL - 1)), jl = Math.round(jf * (SH.NM - 1)), pts: [number, number][] = [];
      for (let k = 0; k < SH.NLON; k++) {
        const r = li * SH.NLON + k, o = (r * SH.NM + jl) * 4; if (sh.mir[o + 2] > 1.5) continue;
        let best = 1e9, lon = 0;
        for (const sIdx of [sh.mir[o], sh.mir[o + 1]]) { const i = Math.round(sIdx), q = (r * SH.NS + i) * 4, x = sh.pos[q], y = sh.pos[q + 1], z = sh.pos[q + 2], alt = (Math.hypot(x, y, z) - 1) * RE_KM; if (alt < best) { best = alt; lon = (Math.atan2(y, x) * 180) / Math.PI; } }
        pts.push([lon, Math.max(0, best)]);
      }
      pts.sort((a, b) => a[0] - b[0]);
      c.fillStyle = col; for (const [lo, al] of pts) { c.beginPath(); c.arc(X(lo), Y(Math.min(3000, al)), 2.6, 0, 7); c.fill(); }
      c.textAlign = "left"; c.fillText(`L ${L}`, A.R - 46, Y(Math.min(2900, pts.reduce((a, b) => Math.max(a, b[1]), 0))) + 2);
    }
    c.strokeStyle = "rgba(255,90,90,.8)"; c.setLineDash([4, 4]); c.beginPath(); c.moveTo(A.L, Y(100)); c.lineTo(A.R, Y(100)); c.stroke(); c.setLineDash([]);
    c.strokeStyle = "rgba(255,255,255,.55)"; c.beginPath(); c.moveTo(A.L, Y(420)); c.lineTo(A.R, Y(420)); c.stroke(); c.fillStyle = "#fff"; c.textAlign = "left"; c.fillText("ISS 420 km", A.L + 4, Y(420) - 8);
    c.fillStyle = "rgba(255,120,120,.95)"; c.fillText("대기 100 km", A.L + 4, Y(100) + 9);
    return "가로: 거울점의 지리 경도 · 세로: 거울점 고도 (km). 같은 입자라도 남아메리카(−60° 근처) 위에서 가장 깊이 내려온다 = 남대서양 이상대 (IGRF 추적).";
  }
  if (m === "belts") {
    const A = axesBox(c, w, h), { X, Y } = grid(c, A, 1, 8, 0, 1.05, [1, 2, 3, 4, 5, 6, 7, 8], [0, 0.5, 1], v => `${v}`, v => v.toFixed(1));
    const gss = (L: number, m0: number, s: number) => Math.exp(-((L - m0) ** 2) / (2 * s * s));
    curve(c, X, Y, range(1.1, 8, 200), L => gss(L, 1.55, 0.32) * (st.show.inner ? 1 : 0.02), "#ff7a4a");
    curve(c, X, Y, range(1.1, 8, 200), L => gss(L, 4.6, 0.95) * 0.85 * (st.show.outer ? 1 : 0.02), "#6fb2ff");
    const sat: [string, number][] = [["ISS", 1 + 420 / 6371], ["GPS", 4.17], ["정지", 6.62]];
    c.textAlign = "center"; for (const [n, L] of sat) { c.strokeStyle = "rgba(255,255,255,.55)"; c.setLineDash([3, 3]); c.beginPath(); c.moveTo(X(L), A.T); c.lineTo(X(L), A.B); c.stroke(); c.setLineDash([]); c.fillStyle = "#fff"; c.fillText(n, X(L), A.T + 2); }
    return "가로: L (자기 적도면에서 지구 중심까지 거리, Re) · 세로: 상대적인 입자 수 (어림). 둘 사이 L ≈ 2.5~3 이 틈(슬롯)이다.";
  }
  if (m === "flare") {
    // 세 줄: GOES X선 (로그) · 양성자 (로그) · Dst
    c.clearRect(0, 0, w, h); c.font = "11px system-ui, sans-serif"; c.textBaseline = "middle";
    const H = FLARE.hours, L0 = 44, R0x = w - 10, hh = (h - 22) / 3, Xh = (t: number) => L0 + (t / H) * (R0x - L0);
    const rows: { lab: string; f: (t: number) => number; lo: number; hi: number; col: string; log: boolean; ticks: [number, string][] }[] = [
      { lab: "X선", f: xray, lo: -7, hi: -2, col: "#ffd84a", log: true, ticks: [[-6, "C"], [-5, "M"], [-4, "X"], [-3, "X10"]] },
      { lab: "양성자", f: protons, lo: -1, hi: 5, col: "#ff9ae0", log: true, ticks: [[1, "S1"], [2, "S2"], [3, "S3"], [4, "S4"]] },
      { lab: "Dst", f: t => sample(curStorm(), t, "dst"), lo: -400, hi: 60, col: "#7fe8ff", log: false, ticks: [[0, "0"], [-200, "−200"], [-400, "−400"]] },
    ];
    const ts = range(0, H, 520);
    rows.forEach((r, i) => {
      const T = 4 + i * (hh + 4), B = T + hh, Yv = (v: number) => B - ((Math.max(r.lo, Math.min(r.hi, r.log ? Math.log10(v) : v)) - r.lo) / (r.hi - r.lo)) * (B - T);
      c.fillStyle = "rgba(255,255,255,.05)"; c.fillRect(L0, T, R0x - L0, hh);
      c.strokeStyle = "rgba(255,255,255,.14)"; c.fillStyle = "rgba(220,240,255,.6)"; c.textAlign = "left";
      for (const [v, n] of r.ticks) { const y = B - ((v - r.lo) / (r.hi - r.lo)) * (B - T); c.beginPath(); c.moveTo(L0, y); c.lineTo(R0x, y); c.stroke(); c.fillText(n, R0x - 26, y - 6); }
      c.strokeStyle = r.col; c.lineWidth = 1.5; c.beginPath(); ts.forEach((t, j) => { const y = Yv(r.f(t)); j ? c.lineTo(Xh(t), y) : c.moveTo(Xh(t), y); }); c.stroke();
      c.fillStyle = r.col; c.textAlign = "right"; c.fillText(r.lab, L0 - 4, T + hh / 2);
    });
    c.strokeStyle = "rgba(255,255,255,.9)"; c.lineWidth = 1; c.beginPath(); c.moveTo(Xh(st.flare.h), 2); c.lineTo(Xh(st.flare.h), h - 18); c.stroke();
    c.fillStyle = "rgba(220,240,255,.65)"; c.textAlign = "center"; for (const t of [0, 12, 24, 36, 48]) c.fillText(`${t} h`, Xh(t), h - 9);
    c.strokeStyle = "rgba(255,160,80,.7)"; c.setLineDash([3, 3]); c.beginPath(); c.moveTo(Xh(FLARE.shock), 2); c.lineTo(Xh(FLARE.shock), h - 18); c.stroke(); c.setLineDash([]);
    return "가로: 2003-10-28 09:51 UT 부터 시간 (주황 점선: CME 도착). 위부터 GOES X선 (W/m², 로그) · ≥10 MeV 양성자 (pfu, 로그) · Dst (nT).";
  }
  // 폭풍
  const S = STORMS[st.storm.idx], A = axesBox(c, w, h), lo = Math.min(-100, Math.floor(Math.min(...S.dst) / 100) * 100);
  const { X, Y } = grid(c, A, 0, S.hours, lo, 100, range(0, S.hours, S.hours / 12).map(Math.round), range(lo, 100, (100 - lo) / 100), v => `${v}`, v => `${v}`);
  const Yk = (k: number) => A.B - (k / 9) * (A.B - A.T) * 0.45;
  for (let i = 0; i < S.kp.length; i += Math.round(3 / S.dt)) { const k = S.kp[i]; c.fillStyle = k >= 7 ? "rgba(255,90,90,.45)" : k >= 5 ? "rgba(255,180,70,.4)" : "rgba(120,255,160,.3)"; c.fillRect(X(i * S.dt) + 1, Yk(k), X(3) - X(0) - 2, A.B - Yk(k)); }
  curve(c, X, Y, S.dst.map((_, i) => i * S.dt), t => S.dst[Math.round(t / S.dt)], "#ffd84a", 2);
  c.strokeStyle = "rgba(255,255,255,.85)"; c.beginPath(); c.moveTo(X(st.storm.h), A.T); c.lineTo(X(st.storm.h), A.B); c.stroke();
  c.fillStyle = "#ffd84a"; c.textAlign = "left"; c.fillText("Dst (nT)", A.L + 6, A.T + 6); c.fillStyle = "rgba(255,180,70,.9)"; c.fillText("막대: Kp (3 시간)", A.L + 70, A.T + 6);
  return `가로: 시간 (h, ${S.t0.toISOString().slice(0, 16).replace("T", " ")} UT 부터). 흰 선이 지금.`;
}

let panelDirty = true, panelClock = 0;
function drawPanel() {
  $("readouts").innerHTML = readouts().map(([k, v, cl], i) => `<div class="ro ${cl ?? ""} ${i === 0 && stormy(mode()) ? "wide" : ""}"><dt>${k}</dt><dd>${v}</dd></div>`).join("");
  const gc = $<HTMLCanvasElement>("graph"), dpr = Math.min(2, devicePixelRatio || 1), w = gc.clientWidth, h = gc.clientHeight;
  if (gc.width !== Math.round(w * dpr) || gc.height !== Math.round(h * dpr)) { gc.width = Math.round(w * dpr); gc.height = Math.round(h * dpr); }
  const c = gc.getContext("2d")!; c.setTransform(dpr, 0, 0, dpr, 0, 0);
  $("graph-note").textContent = graph(c, w, h);
  const d = new Date(st.date), kst = new Date(st.date + 9 * 3600e3);
  $("clock").innerHTML = `${d.toISOString().slice(0, 16).replace("T", " ")} UTC<small>한국 ${kst.toISOString().slice(5, 16).replace("T", " ")} · ${st.playing ? "▶" : "❚❚"}</small>`;
  const di = $<HTMLInputElement>("date"); if (document.activeElement !== di) di.value = d.toISOString().slice(0, 16);
  if (stormy(mode())) {
    const fl = mode() === "flare", H = fl ? FLARE.hours : STORMS[st.storm.idx].hours, hv = curH(), inp = $<HTMLInputElement>("storm-h");
    inp.max = String(H); if (document.activeElement !== inp) inp.value = String(hv);
    $("storm-out").textContent = fl && hv < 4 ? `${Math.floor(hv)} h ${String(Math.floor((hv % 1) * 60)).padStart(2, "0")} 분` : `${hv.toFixed(1)} h`;
    ($("storm-box").querySelector("label") as HTMLElement).textContent = fl ? "플레어 후" : "폭풍 시각";
  }
}

/* ── 조작판 ── */
type Ctl = { kind: "slider"; key: string; label: string; min: number; max: number; step: number; get: () => number; set: (v: number) => void; fmt: (v: number) => string; note?: string }
  | { kind: "check"; label: string; get: () => boolean; set: (v: boolean) => void; color?: string }
  | { kind: "html"; html: string; bind?: (box: HTMLElement) => void };
function controlsFor(m: Mode): Ctl[] {
  const S = st.show, chk = (label: string, k: keyof typeof S, color?: string): Ctl => ({ kind: "check", label, get: () => S[k], set: v => { S[k] = v; applyVis(); }, color });
  if (m === "dipole") return [
    { kind: "html", html: `<div class="sel"><label for="mapsel">지표 자기장 지도 (IGRF)</label><select id="mapsel">${["끔", "세기 F (nT)", "복각 I (°)", "편각 D (°)"].map((n, i) => `<option value="${i}" ${i === st.magMode ? "selected" : ""}>${n}</option>`).join("")}</select></div>
      <p class="note">${["", "4 000 nT 간격 등치선. 파랑 = 약함 · 빨강 = 셈", "10° 간격. 노란 선 = 자기 적도 (I = 0) · 빨강 아래로 · 파랑 위로", "10° 간격. 노란 선 = 무편각선 (D = 0) · 주황 동쪽 · 초록 서쪽"][st.magMode]}</p>`,
      bind: box => box.querySelector("#mapsel")?.addEventListener("change", e => { st.magMode = +(e.target as HTMLSelectElement).value; drawControls(); }) },
    chk("나침반 바늘 (IGRF 방향)", "needles", "#ff4a3a"), chk("자북극 · 지자기 극 이동 (1900 →)", "poles", "#ffd84a"), chk("지구 속 보기 (막대자석)", "ghost", "#3a7be8"), chk("자기력선", "lines", "#7fe8ff"),
    { kind: "html", html: `<p class="note">시간 흐름을 ‘1 초 = 1 시간’으로 두면 자전에 따라 자기 축이 하루에 한 번 원뿔을 그리며 돈다. 날짜를 6월·12월로 바꾸면 계절에 따라 기울기 ψ 가 달라진다.</p>` }];
  if (m === "magneto") return [
    { kind: "slider", key: "v", label: "태양풍 속력 v", min: 250, max: 1000, step: 10, get: () => st.sw.v, set: v => { st.sw.v = v; }, fmt: v => `${v} km/s` },
    { kind: "slider", key: "n", label: "태양풍 밀도 n", min: 1, max: 60, step: 0.5, get: () => st.sw.n, set: v => { st.sw.n = v; }, fmt: v => `${v} /cm³` },
    { kind: "slider", key: "bz", label: "IMF Bz (남 − / 북 +)", min: -30, max: 20, step: 0.5, get: () => st.sw.bz, set: v => { st.sw.bz = v; applyVis(); }, fmt: v => `${v} nT`, note: "남쪽(−)이면 낮 쪽에서 재결합해 열린 자기력선(분홍)이 늘고 꼬리가 더 늘어난다" },
    { kind: "slider", key: "by", label: "IMF By (새벽 − / 저녁 +)", min: -20, max: 20, step: 0.5, get: () => st.sw.by, set: v => { st.sw.by = v; }, fmt: v => `${v} nT` },
    { kind: "html", html: `<div class="btn-row"><button class="tb" data-p="quiet">조용한 날</button><button class="tb" data-p="south">남쪽 IMF</button><button class="tb" data-p="cme">CME 충돌</button></div>
      <div class="live"><button class="btn" id="live">📡 실시간 태양풍 (NOAA)</button><span id="live-msg">${st.live ? `받음: ${st.live.time.replace("T", " ").slice(0, 16)} UTC` : st.liveErr}</span></div>`,
      bind: box => {
        box.querySelectorAll<HTMLButtonElement>("[data-p]").forEach(b => b.addEventListener("click", () => {
          st.live = null;
          st.sw = b.dataset.p === "quiet" ? { v: 380, n: 4, bz: 3, by: 2 } : b.dataset.p === "south" ? { v: 450, n: 6, bz: -12, by: 3 } : { v: 850, n: 35, bz: -28, by: 8 };
          drawControls(); applyVis(); buildTags();
        }));
        box.querySelector("#live")?.addEventListener("click", async () => {
          $("live-msg").textContent = "받는 중… (약 5 MB)";
          try { const L = await fetchLive(); st.live = L; st.sw = { v: L.v, n: L.n, bz: L.bz, by: L.by }; st.date = Date.now(); drawControls(); applyVis(); }
          catch (err) { st.liveErr = "받지 못함: " + (err as Error).message; $("live-msg").textContent = st.liveErr; }
        });
      } },
    chk("자기권계면", "mp", "#40c0ff"), chk("활 모양 충격파", "bs", "#ff8cd9"), chk("자기력선", "lines", "#7fe8ff"), chk("태양풍 입자", "wind", "#ffe9a0"), chk("IMF 선 (얼어붙은 자기력선)", "imf", "#ff7a6a"), chk("플라스마 판", "ps", "#ff9a4a"), chk("반으로 잘라 보기", "cut"),
  ];
  if (m === "aurora") return [
    { kind: "slider", key: "kp", label: "Kp 지수 (지자기 교란)", min: 0, max: 9, step: 0.33, get: () => st.kp, set: v => { st.kp = v; }, fmt: v => v.toFixed(1), note: "5 이상: 폭풍 (G1) · 7: G3 · 9: G5 — 타원이 적도 쪽으로 넓어지고 빨강·보라가 짙어진다" },
    { kind: "slider", key: "hs", label: "커튼 높이 과장 (우주 시점)", min: 1, max: 8, step: 1, get: () => st.hScale, set: v => { st.hScale = v; }, fmt: v => `× ${v}` },
    { kind: "html", html: `<div class="btn-row"><button class="tb" id="night">🌙 이곳을 밤으로 (현지 자정)</button><button class="tb" id="nowbtn">지금 시각</button></div>`,
      bind: box => {
        box.querySelector("#night")?.addEventListener("click", () => {
          const s = sites[st.ground ?? "tromso"], d = new Date(st.date);
          let ut = (24 - s.lon / 15 + 24) % 24; d.setUTCHours(Math.floor(ut), Math.round((ut % 1) * 60), 0, 0); st.date = d.getTime(); st.rate = 60; ($("rate") as HTMLSelectElement).value = "60"; if (st.ground) { frame = frameAt(new Date(st.date)); const g = aimAurora(st.ground); st.yaw = g.yaw; st.pitch = g.pitch; }
        });
        box.querySelector("#nowbtn")?.addEventListener("click", () => { st.date = Date.now(); });
      } },
    chk("오로라", "aurora", "#5dff8a"), chk("쏟아지는 전자", "precip", "#a0ffc8"), chk("자기력선", "linesAur", "#7fe8ff"),
  ];
  if (m === "belts") return [
    { kind: "slider", key: "bs", label: "입자 운동 빠르기", min: 0.5, max: 12, step: 0.5, get: () => st.beltSpeed, set: v => { st.beltSpeed = v; }, fmt: v => `× ${v}` },
    { kind: "slider", key: "pl", label: "시험 전자의 L", min: 2.5, max: 6.5, step: 0.1, get: () => st.pL, set: v => { st.pL = v; belts.resetParticles(st.pL, st.pAlpha); }, fmt: v => v.toFixed(1) },
    { kind: "slider", key: "pa", label: "적도 피치각 α₀", min: 12, max: 85, step: 1, get: () => st.pAlpha, set: v => { st.pAlpha = v; belts.resetParticles(st.pL, st.pAlpha); }, fmt: v => `${v}°`, note: "작으면 극 가까이까지 가서 되튄다 · 너무 작으면(손실 원뿔) 대기에 부딪혀 사라진다" },
    chk("지표 자기장 세기 지도", "fmap", "#ffb347"), chk("안쪽 띠 (양성자)", "inner", "#ff7a4a"), chk("바깥 띠 (전자)", "outer", "#6fb2ff"), chk("빛나는 띠 (부피)", "glow", "#c9a0ff"), chk("단면 잘라 보기", "bcut", "#e8eef8"), chk("시험 입자 (회전·되튐·표류)", "parts", "#9fe0ff"), chk("위성 궤도", "orbits", "#ffd84a"), chk("자기력선", "lines", "#7fe8ff"),
  ];
  if (m === "flare") return [
    { kind: "slider", key: "fs", label: "재생 빠르기", min: 0.25, max: 4, step: 0.25, get: () => st.flare.speed, set: v => { st.flare.speed = v; }, fmt: v => `× ${v}`, note: "빛이 오는 8 분은 1 초 = 1 분, CME 가 오는 동안은 1 초 = 1 시간 쯤으로 저절로 바뀐다" },
    { kind: "html", html: `<div class="btn-row"><button class="tb" data-f="0.6">플레어 시작</button><button class="tb" data-f="1.17">X선 최고 직전</button><button class="tb" data-f="1.6">양성자 비</button><button class="tb" data-f="10">CME 비행</button><button class="tb" data-f="20.1">CME 도착</button><button class="tb" data-f="34.8">둘째 플레어</button><button class="tb" data-f="37.3">Dst 최저</button></div>`,
      bind: box => box.querySelectorAll<HTMLButtonElement>("[data-f]").forEach(b => b.addEventListener("click", () => { st.flare.h = +b.dataset.f!; panelDirty = true; })) },
    chk("양성자 (나선 · 극관)", "sep", "#ffcf6a"), chk("자기권계면 · 충격파", "mp", "#40c0ff"), chk("자기력선", "lines", "#7fe8ff"), chk("태양풍 · IMF", "wind", "#ffe9a0"), chk("밴 앨런대", "belts", "#6fb2ff"), chk("오로라", "aurora", "#5dff8a"), chk("위성 궤도", "orbits", "#ffd84a"),
  ];
  return [
    { kind: "html", html: `<div class="sel"><label for="storm-sel">시나리오</label><select id="storm-sel">${STORMS.map((s, i) => `<option value="${i}" ${i === st.storm.idx ? "selected" : ""}>${s.name}</option>`).join("")}</select></div><p class="note">${STORMS[st.storm.idx].note}</p>`,
      bind: box => box.querySelector("#storm-sel")?.addEventListener("change", e => { st.storm.idx = +(e.target as HTMLSelectElement).value; st.storm.h = 0; drawControls(); }) },
    { kind: "slider", key: "sr", label: "재생 속도", min: 0.1, max: 4, step: 0.1, get: () => st.storm.rate, set: v => { st.storm.rate = v; }, fmt: v => `1 초 = ${v.toFixed(1)} 시간` },
    { kind: "html", html: `<div class="btn-row"><button class="tb" data-j="0">처음</button><button class="tb" data-j="shock">충격파 도착</button><button class="tb" data-j="main">주상 한가운데</button><button class="tb" data-j="min">Dst 최저</button><button class="tb" data-j="rec">회복기</button></div>`,
      bind: box => box.querySelectorAll<HTMLButtonElement>("[data-j]").forEach(b => b.addEventListener("click", () => {
        const S = STORMS[st.storm.idx], j = b.dataset.j!; let mi = 0, at = 0; S.dst.forEach((d, i) => { if (d < mi) { mi = d; at = i * S.dt; } });
        st.storm.h = j === "0" ? 0 : j === "shock" ? S.shock + 0.15 : j === "main" ? (S.shock + at) / 2 + 1 : j === "min" ? at : Math.min(S.hours, at + 14);
      })) },
    chk("자기권계면 · 충격파", "mp", "#40c0ff"), chk("자기력선", "lines", "#7fe8ff"), chk("태양풍 · IMF", "wind", "#ffe9a0"), chk("고리 전류", "rc", "#ff9a4a"), chk("밴 앨런대", "belts", "#6fb2ff"), chk("오로라", "aurora", "#5dff8a"), chk("위성 궤도", "orbits", "#ffd84a"),
  ];
}
function drawControls() {
  const box = $("controls"), ctl = controlsFor(mode());
  let h = ""; const checks: string[] = [];
  ctl.forEach((c, i) => {
    if (c.kind === "slider") h += `<div class="slider"><div class="slider-top"><label for="c${i}">${c.label}</label><output id="o${i}">${c.fmt(c.get())}</output></div><input id="c${i}" data-i="${i}" type="range" min="${c.min}" max="${c.max}" step="${c.step}" value="${c.get()}">${c.note ? `<small>${c.note}</small>` : ""}</div>`;
    else if (c.kind === "check") checks.push(`<label class="check"><input type="checkbox" data-i="${i}" ${c.get() ? "checked" : ""}>${c.color ? `<span class="sw-dot" style="background:${c.color}"></span>` : ""}${c.label}</label>`);
    else h += `<div data-h="${i}">${c.html}</div>`;
  });
  if (checks.length) h += `<div class="checks">${checks.join("")}</div>`;
  box.innerHTML = h;
  box.querySelectorAll<HTMLInputElement>("input[data-i]").forEach(inp => inp.addEventListener("input", () => {
    const c = ctl[+inp.dataset.i!];
    if (c.kind === "slider") { c.set(+inp.value); $("o" + inp.dataset.i).textContent = c.fmt(+inp.value); if (mode() === "magneto") st.live = null; }
    else if (c.kind === "check") c.set(inp.checked);
    panelDirty = true;
  }));
  box.querySelectorAll<HTMLElement>("[data-h]").forEach(el => { const c = ctl[+el.dataset.h!]; if (c.kind === "html") c.bind?.(el); });
}

/* ── 탭 ── */
function tabs() { $("tabs").innerHTML = SCENES.map((s, i) => `<button type="button" role="tab" aria-selected="${i === st.tab}" data-i="${i}"><span class="ico">${s.icon}</span>${s.tab}</button>`).join(""); }
function enter() {
  const d = SCENES[st.tab], m = d.mode;
  $("p-title").textContent = d.title; $("p-sub").textContent = d.sub; $("explain").innerHTML = d.explain;
  $("chain").innerHTML = d.chain.map((c, i) => `<span class="chip">${c}</span>${i < d.chain.length - 1 ? '<span class="arrow">→</span>' : ""}`).join("");
  $("cams").innerHTML = d.cams.map(c => `<button type="button" data-k="${c.k}">${c.label}</button>`).join("");
  $("storm-box").hidden = !stormy(m); $("rate-box").hidden = stormy(m); $("date-box").hidden = stormy(m);
  if (m === "belts") belts.resetParticles(st.pL, st.pAlpha);
  if (stormy(m)) { st.show.rc = true; st.show.belts = true; }
  if (m === "magneto" || stormy(m)) st.show.lines = true;
  frame = frameAt(new Date(m === "storm" ? STORMS[st.storm.idx].t0.getTime() + st.storm.h * 3600e3 : m === "flare" ? FLARE.t0 + st.flare.h * 3600e3 : st.date));
  world.setFrame(frame);
  lineKey = ""; updateLines(true);
  setFlarePipe(m === "flare" || m === "aurora" || m === "belts" || m === "storm");
  director = false; camGoal = null; cam.targetScreenOffset.set(0, 0);
  pickCam(d.cams[0].k);
  if (camGoal) { const g = camGoal as { a: number; b: number; r: number; t: Vector3 }; cam.target = g.t; cam.alpha = g.a; cam.beta = g.b; cam.radius = g.r; camGoal = null; }
  panelDirty = true;
}
$("tabs").addEventListener("click", e => { const b = (e.target as HTMLElement).closest("button"); if (!b) return; st.tab = +b.dataset.i!; location.hash = SCENES[st.tab].id; tabs(); enter(); });
$("cams").addEventListener("click", e => { const b = (e.target as HTMLElement).closest("button"); if (b) pickCam(b.dataset.k!); });
function setPlaying(v: boolean) { st.playing = v; $("pause").setAttribute("aria-pressed", String(!v)); $("pause").textContent = v ? "❚❚ 멈춤" : "▶ 계속"; }
$("pause").addEventListener("click", () => setPlaying(!st.playing));
$("rate").addEventListener("change", e => { st.rate = +(e.target as HTMLSelectElement).value; });
$("date").addEventListener("change", e => { const v = (e.target as HTMLInputElement).value; if (v) { st.date = Date.parse(v + ":00Z"); panelDirty = true; } });
$("now").addEventListener("click", () => { st.date = Date.now(); });
$("storm-h").addEventListener("input", e => { const v = +(e.target as HTMLInputElement).value; if (mode() === "flare") st.flare.h = v; else st.storm.h = v; panelDirty = true; });
$("fullscreen").addEventListener("click", () => { document.fullscreenElement ? document.exitFullscreen() : $("stage").requestFullscreen(); });
addEventListener("keydown", e => { const tg = (e.target as HTMLElement).tagName; if (tg === "INPUT" || tg === "SELECT") return; if (e.code === "Space") { e.preventDefault(); setPlaying(!st.playing); } });
addEventListener("resize", () => engine.resize());

/* ── 고리 ── */
scene.executeWhenReady(() => { $("loading").hidden = true; });
engine.runRenderLoop(() => {
  const dt = Math.min(0.05, engine.getDeltaTime() / 1000);
  updateScene(dt);
  panelClock += dt;
  if (panelClock > 0.25 || panelDirty) { panelClock = 0; panelDirty = false; drawPanel(); }
  scene.render();
  placeTags();
  drawFx();
});
const hi = SCENES.findIndex(s => "#" + s.id === location.hash);
if (hi >= 0) st.tab = hi;
tabs(); enter(); setPlaying(true);
(window as any).MagApp = { st, scene, engine, setCam, pickCam, enter, cam, gcam, world, mag, belts, aur, flare, get shell() { return shell; }, get frame() { return frame; }, LinesMeshType: null as unknown as LinesMesh };
