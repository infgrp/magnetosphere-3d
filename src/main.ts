import "./styles.css";
import { ArcRotateCamera, Color3, Color4, Engine, Matrix, Mesh, MeshBuilder, Scene, StandardMaterial, TransformNode, UniversalCamera, Vector3, type LinesMesh } from "@babylonjs/core";
import { ECC_DIPOLE, RE_KM, dipoleBasis, ecefToGsm, frameAt, llToEcef, magLat, magLocalTime, sunAltitude, type Frame, type V3 } from "./geo";
import { B0, BS_RATIO, field, mpR, pdyn, sheetZ, shueR0, traceAll, type FieldCfg, type LineSet } from "./field";
import { makeWorld, W } from "./world";
import { makeMagneto } from "./magneto";
import { makeBelts } from "./belts";
import { makeAurora, ovalAt, ovalLat } from "./aurora";
import { STORMS, fetchLive, sample, type Live } from "./storm";
import { SCENES, type Mode } from "./scenes";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = $<HTMLCanvasElement>("canvas");
const engine = new Engine(canvas, true, { preserveDrawingBuffer: true, stencil: false, antialias: true });
engine.useReverseDepthBuffer = true;
const scene = new Scene(engine);
scene.clearColor = new Color4(0, 0, 0, 1);

const cam = new ArcRotateCamera("cam", Math.PI / 2 + 0.5, 1.1, 9, Vector3.Zero(), scene);
cam.attachControl(canvas, true);
cam.minZ = 0.01; cam.maxZ = 4000; cam.lowerRadiusLimit = 1.15; cam.upperRadiusLimit = 400; cam.wheelDeltaPercentage = 0.02; cam.panningSensibility = 300; cam.fov = 0.8;
const gcam = new UniversalCamera("gcam", new Vector3(2, 0, 0), scene);
gcam.inputs.clear(); gcam.minZ = 0.00008; gcam.maxZ = 4000; gcam.fov = 1.25;
scene.activeCamera = cam;

const world = makeWorld(scene);
const mag = makeMagneto(scene);
const belts = makeBelts(scene);
const aur = makeAurora(scene);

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
  show: { mp: true, bs: true, lines: true, wind: true, imf: true, ps: true, cut: false, ghost: false, needles: true, belts: true, inner: true, outer: true, orbits: true, parts: true, aurora: true, precip: true, rc: true, linesAur: false },
  kp: 4, hScale: 3, beltSpeed: 3, pL: 4, pAlpha: 35,
  storm: { idx: 0, h: 5.2, rate: 0.5 },
  ground: null as SiteKey | null, yaw: 0, pitch: 30, curCam: "",
};
const mode = (): Mode => SCENES[st.tab].mode;
let frame: Frame = frameAt(new Date(st.date));

/* ── 지금 장면에 필요한 태양풍 · 자기장 값 ── */
function env() {
  const m = mode();
  if (m === "storm") {
    const S = STORMS[st.storm.idx], h = st.storm.h;
    const v = sample(S, h, "v"), n = sample(S, h, "n"), bz = sample(S, h, "bz");
    return { v, n, bz, by: 0, P: sample(S, h, "P"), R0: sample(S, h, "R0"), kp: sample(S, h, "kp"), dst: sample(S, h, "dst"), tail: sample(S, h, "tail") };
  }
  const { v, n, bz, by } = st.sw, P = pdyn(n, v), VBs = (v * Math.max(0, -bz)) / 1000;
  const kp = m === "aurora" ? st.kp : Math.min(9, Math.max(0, 0.7 + 1.45 * Math.sqrt(VBs) + 0.25 * Math.sqrt(P)));
  return { v, n, bz, by, P, R0: shueR0(P, bz), kp, dst: st.live?.dst ?? null, tail: 20 + Math.min(40, VBs * 1.4) };
}
function fieldCfg(): FieldCfg {
  const m = mode(), e = env();
  if (m === "dipole" || m === "belts") return { psi: frame.psi, vacuum: true, R0: 10, tail: 0, imfBy: 0, imfBz: 0, pen: 0, tailLen: 60 };
  return { psi: frame.psi, vacuum: false, R0: e.R0, tail: e.tail, imfBy: e.by, imfBz: e.bz, pen: 0.1, tailLen: 60 };
}

/* ── 자기력선 다시 그리기 (값이 바뀔 때만, 너무 자주는 말고) ── */
let lineKey = "", lineAt = 0, lastLines: LineSet | null = null, shapeR0 = -1;
function updateLines(force = false) {
  const m = mode(), c = fieldCfg();
  const key = [m, (c.psi * 180 / Math.PI).toFixed(m === "dipole" || m === "belts" ? 1 : 0), c.R0.toFixed(1), c.tail.toFixed(0), c.imfBz.toFixed(0), c.imfBy.toFixed(0)].join("|");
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
  const near = m === "storm" && (st.curCam === "pole" || st.curCam === "belts"), pole = m === "storm" && st.curCam === "pole";
  const mag3 = (m === "magneto" || m === "storm") && !near;
  const lines = m === "aurora" ? s.linesAur : pole ? false : s.lines;
  mag.cut = s.cut && mag3;
  mag.setLineAlpha(m === "aurora" ? 0.45 : m === "belts" || near ? 0.35 : 1);
  mag.show({ mp: mag3 && s.mp, bs: mag3 && s.bs, lines, wind: mag3 && s.wind, imf: mag3 && s.imf, ps: mag3 && s.ps, rc: m === "storm" && !pole ? s.rc : false, cme: m === "storm" && !near, xline: mag3 && e.bz < -1 && s.lines });
  belts.mesh.setEnabled((m === "belts" || (m === "storm" && !pole)) && s.belts);
  belts.showParticles(m === "belts" && s.parts);
  const showAur = m === "aurora" || m === "storm" || (m === "magneto" && e.kp > 3);
  aur.curtain.setEnabled(showAur && s.aurora); aur.precip.setEnabled((m === "aurora" || m === "storm") && s.precip && s.aurora);
  const dip = m === "dipole";
  axisSpin.setEnabled(dip); axisDip.setEnabled(dip); magnet.setEnabled(dip && s.ghost); needles.forEach(n => n.mesh.setEnabled(dip && s.needles));
  world.earthMat.alpha = dip && s.ghost ? 0.35 : 1; world.earthMat.setFloat("ghost", dip && s.ghost ? 0.62 : 0);
  belts.setOrbits(frame.spin, 0, (m === "belts" || (m === "storm" && !pole)) && s.orbits);
}

/* ── 이름표 ── */
const tags: { el: HTMLElement; at: () => Vector3 | null; near: boolean }[] = [];
function tag(text: string, cls: string, at: () => Vector3 | null, near = false) { const el = document.createElement("div"); el.className = "tag " + cls; el.textContent = text; $("tags").appendChild(el); tags.push({ el, at, near }); return el; }
const G = (x: number, y: number, z: number) => W([x, y, z]);
/** 폭풍의 가까운 시점(극 · 벤 앨런대)에서는 자기권 전체 구조를 숨긴다 → 이름표도 숨김 */
const far = () => !(mode() === "storm" && (st.curCam === "pole" || st.curCam === "belts"));
function buildTags() {
  $("tags").innerHTML = ""; tags.length = 0;
  const m = mode(), basis = () => dipoleBasis(frame.psi);
  const along = (v: V3, r: number) => W([v[0] * r, v[1] * r, v[2] * r]);
  if (m !== "aurora" || !st.ground) tag("☀ 태양 쪽", "sun", () => (st.ground ? null : G(m === "dipole" || m === "belts" ? 4.5 : 26, 0, 0)));
  if (m === "dipole") {
    tag("지리 북극 (자전축)", "dim", () => along(frame.spin, 1.85));
    tag("지자기 북극 — 자석으로는 S극", "pink", () => along(basis().p, 2.05));
    tag("지자기 남극 — 자석으로는 N극", "pink", () => along(basis().p, -2.05));
    tag("서울", "dim", () => world.site(37.57, 126.98, 0.02));
  }
  if (m === "magneto" || m === "storm") {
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
  if (m === "storm") {
    tag("CME", "orange", () => { const x = cmeX(); return x === null || !far() ? null : G(x + 2, 0, 16); });
    tag("고리 전류", "orange", () => (st.show.rc ? G(0, -4.5, 0.3) : null));
    tag("정지 궤도", "dim", () => (st.show.orbits ? belts.orbits.sats[2]?.mesh.position ?? null : null));
  }
  if (m === "aurora" || m === "storm") {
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
    const p = t.near && scene.activeCamera === cam && cam.radius > 14 ? null : t.at();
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
function setCam(k: string) {
  st.curCam = k;
  const m = mode(), b = dipoleBasis(frame.psi), P = W(b.p), E1 = W(b.e1);
  st.ground = (m === "aurora" && k in sites) ? k as SiteKey : null;
  scene.activeCamera = st.ground ? gcam : cam;
  if (st.ground) { const s = sites[st.ground]; st.yaw = s.yaw; st.pitch = s.pitch; gcam.fov = 1.25; }
  st.show.cut = m === "magneto" && k === "cut" ? true : m === "magneto" ? st.show.cut && k !== "wide" ? st.show.cut : false : st.show.cut;
  cam.lowerRadiusLimit = 1.15;
  const T0 = Vector3.Zero();
  switch (`${m}:${k}`) {
    case "dipole:oblique": cam.target = T0; cam.alpha = 0.95; cam.beta = 1.15; cam.radius = 10; break;
    case "dipole:side": cam.target = T0; cam.alpha = Math.PI / 2; cam.beta = Math.PI / 2 - 0.01; cam.radius = 11; break;
    case "dipole:north": fromDir(new Vector3(0.02, 1, 0.01), 7.5); break;
    case "dipole:korea": fromDir(world.site(37.57, 126.98), 4.2); break;
    case "magneto:wide": case "storm:wide": cam.target = new Vector3(-14, 0, 0); cam.alpha = Math.PI / 2 + 0.62; cam.beta = 1.12; cam.radius = 105; break;
    case "magneto:cut": cam.target = new Vector3(-14, 0, 0); cam.alpha = Math.PI / 2 + 0.06; cam.beta = Math.PI / 2 - 0.08; cam.radius = 92; st.show.cut = true; break;
    case "magneto:sun": cam.target = T0; cam.alpha = 0.32; cam.beta = 1.3; cam.radius = 62; break;
    case "magneto:tail": cam.target = new Vector3(-10, 0, 0); cam.alpha = Math.PI - 0.42; cam.beta = 1.2; cam.radius = 78; break;
    case "storm:near": cam.target = T0; cam.alpha = Math.PI / 2 + 0.5; cam.beta = 1.1; cam.radius = 30; break;
    case "aurora:space": case "storm:pole": fromDir(P.scale(Math.cos(0.5)).subtract(E1.scale(Math.sin(0.5))), 3.7); break;
    case "aurora:south": fromDir(P.scale(-Math.cos(0.5)).subtract(E1.scale(Math.sin(0.5))), 3.7); break;
    case "belts:oblique": case "storm:belts": cam.target = T0; cam.alpha = Math.PI / 2 + 0.7; cam.beta = 1.02; cam.radius = 21; break;
    case "belts:equator": fromDir(P, 20); break;
    case "belts:side": cam.target = T0; cam.alpha = Math.PI / 2; cam.beta = Math.PI / 2 - 0.01; cam.radius = 17; st.show.cut = false; break;
    case "belts:follow": cam.target = belts.particles[0].ball.position.clone(); cam.radius = 4; break;
    case "belts:saa": fromDir(world.site(SAA.lat, SAA.lon), 4.2); break;
  }
  document.querySelectorAll<HTMLButtonElement>("#cams button").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.k === k)));
  $("hint").textContent = st.ground ? "드래그: 하늘 둘러보기 · 휠: 넓게/좁게 · 스페이스: 멈춤" : "왼쪽 드래그: 회전 · 휠: 확대 · 오른쪽 드래그: 이동 · 스페이스: 멈춤";
  applyVis(); buildTags(); drawControls();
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
let cmeXv: number | null = null;
const cmeX = () => cmeXv;
function updateScene(dt: number) {
  const m = mode();
  if (st.playing) {
    st.t += dt;
    if (m === "storm") { const S = STORMS[st.storm.idx]; st.storm.h = Math.min(S.hours, st.storm.h + dt * st.storm.rate); if (st.storm.h >= S.hours) st.storm.h = 0; }
    else st.date += dt * 1000 * st.rate;
  }
  if (m === "storm") st.date = STORMS[st.storm.idx].t0.getTime() + st.storm.h * 3600e3;
  frame = frameAt(new Date(st.date));
  world.setFrame(frame);
  const e = env();
  const camPos = scene.activeCamera!.globalPosition;
  world.tick(camPos, st.t);
  // 자기권
  mag.wind = { v: e.v, n: e.n, by: e.by, bz: e.bz };
  if (m === "storm") {
    const S = STORMS[st.storm.idx], h = st.storm.h;
    mag.rcAmt = Math.min(1, Math.max(0, -(e.dst ?? 0) / 400));
    cmeXv = h < S.shock + 0.5 ? 160 * (1 - h / S.shock) : null;
  } else { cmeXv = null; mag.rcAmt = 0.15; }
  mag.cmeX = cmeXv;
  updateLines();
  if (m === "magneto" || m === "storm") mag.tick(st.playing ? Math.min(dt, 0.05) : 0, st.t, camPos);
  // 밴 앨런대
  const ecc = ecefToGsm(frame, llToEcef(ECC_DIPOLE.lat, ECC_DIPOLE.lon, ECC_DIPOLE.km / RE_KM));
  belts.setBasis(frame.psi, ecc);
  if (m === "storm") { const S = STORMS[st.storm.idx], h = st.storm.h; belts.amp = { inner: 1, outer: sample(S, h, "outer"), slot: sample(S, h, "slot") * 0.9 }; belts.lshift = sample(S, h, "lshift"); belts.speed = 2.5; }
  else { belts.amp = { inner: st.show.inner ? 1 : 0, outer: st.show.outer ? 1 : 0, slot: 0 }; belts.lshift = 0; belts.speed = st.beltSpeed; }
  belts.tick(st.t);
  if (m === "belts" && st.show.parts && st.playing) belts.tickParticles(Math.min(dt, 0.05), st.beltSpeed);
  belts.setOrbits(frame.spin, st.date / 3600e3, (m === "belts" || (m === "storm" && st.curCam !== "pole")) && st.show.orbits);
  if (st.curCam === "follow" && m === "belts") cam.target = belts.particles[0].ball.position.clone();
  // 오로라
  aur.set({ psi: frame.psi, kp: e.kp, t: st.t, hScale: st.ground ? 1 : st.hScale, amt: m === "magneto" ? 0.6 : st.ground ? 1.5 : 1, precip: 0.8 });
  world.earthMat.setFloat("lights", st.ground ? 0.07 : 1); world.earthMat.setFloat("rim", st.ground ? 0 : 1);
  // ① 축 · 자석 · 나침반
  if (m === "dipole") {
    const s = W(frame.spin), p = W(dipoleBasis(frame.psi).p);
    MeshBuilder.CreateLines("axisSpin", { points: [s.scale(-1.7), s.scale(1.7)], instance: axisSpin });
    MeshBuilder.CreateLines("axisDip", { points: [p.scale(-1.9), p.scale(1.9)], instance: axisDip });
    magnet.rotationQuaternion = null; magnet.rotation = Vector3.Zero();
    const yAxis = p, xAxis = Vector3.Cross(yAxis, Math.abs(p.z) < 0.9 ? new Vector3(0, 0, 1) : new Vector3(1, 0, 0)).normalize(), zAxis = Vector3.Cross(xAxis, yAxis);
    magnet.rotation = Vector3.RotationFromAxis(xAxis, yAxis, zAxis);
    const c: FieldCfg = { psi: frame.psi, vacuum: true, R0: 10, tail: 0, imfBy: 0, imfBz: 0, pen: 0, tailLen: 60 }, bv: V3 = [0, 0, 0];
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
    const ml = magLat(37.57, 126.98), bs = B0 * Math.sqrt(1 + 3 * Math.sin((ml * Math.PI) / 180) ** 2), inc = (Math.atan(2 * Math.tan((ml * Math.PI) / 180)) * 180) / Math.PI;
    return [["쌍극자 기울기 ψ (태양 쪽으로)", `${f1(psiDeg)}°`], ["자전축 ↔ 자기 축", `${f1(tilt)}°`], ["태양이 머리 위인 곳", `${f1(ss.lat)}°, ${f1(ss.lon)}°`], ["지자기 북극", "80.9°N, 72.7°W"],
      ["서울의 지자기 위도", `${f1(ml)}°`], ["서울 지표 자기장 (쌍극자)", `${(bs / 1000).toFixed(1)} 천 nT · 복각 ${f0(inc)}°`]];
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
    return [["쌍극자 기울기 ψ", `${f1(psiDeg)}°`], ["쌍극자 중심 비킴", `${ECC_DIPOLE.km} km (서태평양 쪽)`], row(p[0], "전자"), row(p[1], "양성자"), ["표류 바퀴 수 (전자 · 양성자)", `${p[0].laps ?? 0} · ${p[1].laps ?? 0}`], ["시험 입자 L · 피치각", `${st.pL} · ${st.pAlpha}°`]];
  }
  const S = STORMS[st.storm.idx], h = st.storm.h, dst = e.dst ?? 0, ph = h < S.shock ? "폭풍 전 (CME 가 오는 중)" : h < S.shock + 1.2 ? "급시작 (자기권 압축)" : sample(S, Math.min(S.hours, h + 0.5), "dst") < dst - 0.5 ? "주상 (Dst 하강)" : dst < -30 ? "회복기" : "거의 회복";
  return [["단계", ph, h >= S.shock ? "warn" : ""], ["태양풍 v · n", `${f0(e.v)} km/s · ${f1(e.n)} /cm³`], ["IMF Bz", `${f1(e.bz)} nT`, e.bz < -10 ? "bad" : ""], ["동압 · R₀", `${f1(e.P)} nPa · ${f1(e.R0)} Re`, e.R0 < 6.6 ? "bad" : ""],
    ["Dst (버튼 식)", `${f0(dst)} nT`, dst < -200 ? "bad" : dst < -50 ? "warn" : ""], ["Kp (어림)", f1(e.kp)], ["오로라 타원 밤 쪽", `지자기 위도 ${f1(ovalLat(e.kp).night)}°`], ["바깥 밴 앨런대", `${(sample(S, h, "outer") * 100).toFixed(0)} %`]];
}

function graph(c: CanvasRenderingContext2D, w: number, h: number) {
  const m = mode(), e = env();
  if (m === "dipole") {
    const A = axesBox(c, w, h), { X, Y } = grid(c, A, 0, 90, 0, 90, [0, 15, 30, 45, 60, 75, 90], [0, 30, 60, 90], v => `${v}°`, v => `${v}`);
    const xs = range(0, 90, 90);
    curve(c, X, Y, xs, l => (B0 * Math.sqrt(1 + 3 * Math.sin((l * Math.PI) / 180) ** 2)) / 1000 * 1.4, "#ff7ab8");
    curve(c, X, Y, xs, l => (Math.atan(2 * Math.tan((l * Math.PI) / 180)) * 180) / Math.PI, "#7fe8ff");
    const ml = magLat(37.57, 126.98); c.fillStyle = "#ffd84a"; c.beginPath(); c.arc(X(ml), Y((Math.atan(2 * Math.tan((ml * Math.PI) / 180)) * 180) / Math.PI), 4, 0, 7); c.fill(); c.textAlign = "left"; c.fillText("서울", X(ml) + 6, Y((Math.atan(2 * Math.tan((ml * Math.PI) / 180)) * 180) / Math.PI) - 8);
    c.fillStyle = "#ff7ab8"; c.fillText("지표 자기장 (×1000 nT, 눈금 ÷1.4)", A.L + 6, A.T + 6); c.fillStyle = "#7fe8ff"; c.fillText("복각 I (°)", A.L + 6, A.T + 22);
    return "가로: 지자기 위도. 극으로 갈수록 자기장이 두 배로 세지고 나침반 바늘이 땅으로 기운다.";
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
  if (m === "belts") {
    const A = axesBox(c, w, h), { X, Y } = grid(c, A, 1, 8, 0, 1.05, [1, 2, 3, 4, 5, 6, 7, 8], [0, 0.5, 1], v => `${v}`, v => v.toFixed(1));
    const gss = (L: number, m0: number, s: number) => Math.exp(-((L - m0) ** 2) / (2 * s * s));
    curve(c, X, Y, range(1.1, 8, 200), L => gss(L, 1.55, 0.32) * (st.show.inner ? 1 : 0.02), "#ff7a4a");
    curve(c, X, Y, range(1.1, 8, 200), L => gss(L, 4.6, 0.95) * 0.85 * (st.show.outer ? 1 : 0.02), "#6fb2ff");
    const sat: [string, number][] = [["ISS", 1 + 420 / 6371], ["GPS", 4.17], ["정지", 6.62]];
    c.textAlign = "center"; for (const [n, L] of sat) { c.strokeStyle = "rgba(255,255,255,.55)"; c.setLineDash([3, 3]); c.beginPath(); c.moveTo(X(L), A.T); c.lineTo(X(L), A.B); c.stroke(); c.setLineDash([]); c.fillStyle = "#fff"; c.fillText(n, X(L), A.T + 2); }
    return "가로: L (자기 적도면에서 지구 중심까지 거리, Re) · 세로: 상대적인 입자 수 (어림). 둘 사이 L ≈ 2.5~3 이 틈(슬롯)이다.";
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
  $("readouts").innerHTML = readouts().map(([k, v, cl], i) => `<div class="ro ${cl ?? ""} ${i === 0 && mode() === "storm" ? "wide" : ""}"><dt>${k}</dt><dd>${v}</dd></div>`).join("");
  const gc = $<HTMLCanvasElement>("graph"), dpr = Math.min(2, devicePixelRatio || 1), w = gc.clientWidth, h = gc.clientHeight;
  if (gc.width !== Math.round(w * dpr) || gc.height !== Math.round(h * dpr)) { gc.width = Math.round(w * dpr); gc.height = Math.round(h * dpr); }
  const c = gc.getContext("2d")!; c.setTransform(dpr, 0, 0, dpr, 0, 0);
  $("graph-note").textContent = graph(c, w, h);
  const d = new Date(st.date), kst = new Date(st.date + 9 * 3600e3);
  $("clock").innerHTML = `${d.toISOString().slice(0, 16).replace("T", " ")} UTC<small>한국 ${kst.toISOString().slice(5, 16).replace("T", " ")} · ${st.playing ? "▶" : "❚❚"}</small>`;
  const di = $<HTMLInputElement>("date"); if (document.activeElement !== di) di.value = d.toISOString().slice(0, 16);
  if (mode() === "storm") { const S = STORMS[st.storm.idx]; ($("storm-h") as HTMLInputElement).max = String(S.hours); ($("storm-h") as HTMLInputElement).value = String(st.storm.h); $("storm-out").textContent = `${st.storm.h.toFixed(1)} h`; }
}

/* ── 조작판 ── */
type Ctl = { kind: "slider"; key: string; label: string; min: number; max: number; step: number; get: () => number; set: (v: number) => void; fmt: (v: number) => string; note?: string }
  | { kind: "check"; label: string; get: () => boolean; set: (v: boolean) => void; color?: string }
  | { kind: "html"; html: string; bind?: (box: HTMLElement) => void };
function controlsFor(m: Mode): Ctl[] {
  const S = st.show, chk = (label: string, k: keyof typeof S, color?: string): Ctl => ({ kind: "check", label, get: () => S[k], set: v => { S[k] = v; applyVis(); }, color });
  if (m === "dipole") return [chk("나침반 바늘 (자기장 방향)", "needles", "#ff4a3a"), chk("지구 속 보기 (막대자석)", "ghost", "#3a7be8"), chk("자기력선", "lines", "#7fe8ff"),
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
          let ut = (24 - s.lon / 15 + 24) % 24; d.setUTCHours(Math.floor(ut), Math.round((ut % 1) * 60), 0, 0); st.date = d.getTime(); st.rate = 60; ($("rate") as HTMLSelectElement).value = "60";
        });
        box.querySelector("#nowbtn")?.addEventListener("click", () => { st.date = Date.now(); });
      } },
    chk("오로라", "aurora", "#5dff8a"), chk("쏟아지는 전자", "precip", "#a0ffc8"), chk("자기력선", "linesAur", "#7fe8ff"),
  ];
  if (m === "belts") return [
    { kind: "slider", key: "bs", label: "입자 운동 빠르기", min: 0.5, max: 12, step: 0.5, get: () => st.beltSpeed, set: v => { st.beltSpeed = v; }, fmt: v => `× ${v}` },
    { kind: "slider", key: "pl", label: "시험 전자의 L", min: 2.5, max: 6.5, step: 0.1, get: () => st.pL, set: v => { st.pL = v; belts.resetParticles(st.pL, st.pAlpha); }, fmt: v => v.toFixed(1) },
    { kind: "slider", key: "pa", label: "적도 피치각 α₀", min: 12, max: 85, step: 1, get: () => st.pAlpha, set: v => { st.pAlpha = v; belts.resetParticles(st.pL, st.pAlpha); }, fmt: v => `${v}°`, note: "작으면 극 가까이까지 가서 되튄다 · 너무 작으면(손실 원뿔) 대기에 부딪혀 사라진다" },
    chk("안쪽 띠 (양성자)", "inner", "#ff7a4a"), chk("바깥 띠 (전자)", "outer", "#6fb2ff"), chk("시험 입자 (회전·되튐·표류)", "parts", "#9fe0ff"), chk("위성 궤도", "orbits", "#ffd84a"), chk("자기력선", "lines", "#7fe8ff"),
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
  $("storm-box").hidden = m !== "storm"; $("rate-box").hidden = m === "storm"; $("date-box").hidden = m === "storm";
  if (m === "belts") belts.resetParticles(st.pL, st.pAlpha);
  if (m === "storm") { st.show.rc = true; st.show.belts = true; }
  if (m === "magneto" || m === "storm") st.show.lines = true;
  frame = frameAt(new Date(m === "storm" ? STORMS[st.storm.idx].t0.getTime() + st.storm.h * 3600e3 : st.date));
  world.setFrame(frame);
  lineKey = ""; updateLines(true);
  setCam(d.cams[0].k);
  panelDirty = true;
}
$("tabs").addEventListener("click", e => { const b = (e.target as HTMLElement).closest("button"); if (!b) return; st.tab = +b.dataset.i!; location.hash = SCENES[st.tab].id; tabs(); enter(); });
$("cams").addEventListener("click", e => { const b = (e.target as HTMLElement).closest("button"); if (b) setCam(b.dataset.k!); });
function setPlaying(v: boolean) { st.playing = v; $("pause").setAttribute("aria-pressed", String(!v)); $("pause").textContent = v ? "❚❚ 멈춤" : "▶ 계속"; }
$("pause").addEventListener("click", () => setPlaying(!st.playing));
$("rate").addEventListener("change", e => { st.rate = +(e.target as HTMLSelectElement).value; });
$("date").addEventListener("change", e => { const v = (e.target as HTMLInputElement).value; if (v) { st.date = Date.parse(v + ":00Z"); panelDirty = true; } });
$("now").addEventListener("click", () => { st.date = Date.now(); });
$("storm-h").addEventListener("input", e => { st.storm.h = +(e.target as HTMLInputElement).value; panelDirty = true; });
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
});
const hi = SCENES.findIndex(s => "#" + s.id === location.hash);
if (hi >= 0) st.tab = hi;
tabs(); enter(); setPlaying(true);
(window as any).MagApp = { st, scene, engine, setCam, enter, cam, gcam, world, mag, belts, aur, get frame() { return frame; }, LinesMeshType: null as unknown as LinesMesh };
