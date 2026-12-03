/* 무거운 계산은 따로 (웹 워커): IGRF 로
 *  ① 밴 앨런대 표류 껍질 — 편심 쌍극자 적도의 L 거리에서 출발해 실제 자기력선을 남·북 끝(고도 100 km)까지 추적,
 *     자기력선을 따라 B 를 재고, 거울점 세기 Bm 마다 남·북 거울점 위치를 표로 만든다.
 *     (입자는 표류하는 동안 Bm 을 지킨다 → 자기장이 약한 남대서양 위에서는 거울점이 낮아져 대기에 닿는다)
 *  ② 지표 자기장 지도 (1° 격자): F, 복각 I, 편각 D, 수평 H
 *  ③ 자북극 · 지자기 극의 이동 (1900 → 지금) */
import { coeffsAt, dipPole, dipoleOf, eccentricCenter, elements, igrfEcef, type GH } from "./igrf";
import { IGRF_EPOCHS } from "./igrfData";
import type { V3 } from "./geo";
import { SH, type ShellResult } from "./shellSpec";

const RS = 1 + SH.hStop / 6371.2;
const norm = (a: V3): V3 => { const l = Math.hypot(a[0], a[1], a[2]); return [a[0] / l, a[1] / l, a[2] / l]; };
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** 한 방향(+1: B 쪽 = 북쪽, −1: 남쪽)으로 지표 100 km 까지 */
function traceHalf(c: GH, s: V3, dir: number): number[] {
  const out: number[] = [];
  let [x, y, z] = s;
  const b: V3 = [0, 0, 0];
  const f = (px: number, py: number, pz: number): V3 => { igrfEcef(c, px, py, pz, b); const l = Math.hypot(b[0], b[1], b[2]) || 1; return [dir * b[0] / l, dir * b[1] / l, dir * b[2] / l]; };
  for (let i = 0; i < 6000; i++) {
    const r = Math.hypot(x, y, z), h = 0.003 + 0.035 * Math.max(0, r - 0.97);
    const k1 = f(x, y, z), k2 = f(x + 0.5 * h * k1[0], y + 0.5 * h * k1[1], z + 0.5 * h * k1[2]);
    const k3 = f(x + 0.5 * h * k2[0], y + 0.5 * h * k2[1], z + 0.5 * h * k2[2]), k4 = f(x + h * k3[0], y + h * k3[1], z + h * k3[2]);
    const nx = x + (h / 6) * (k1[0] + 2 * k2[0] + 2 * k3[0] + k4[0]), ny = y + (h / 6) * (k1[1] + 2 * k2[1] + 2 * k3[1] + k4[1]), nz = z + (h / 6) * (k1[2] + 2 * k2[2] + 2 * k3[2] + k4[2]);
    const nr = Math.hypot(nx, ny, nz);
    if (nr < RS) { const u = (r - RS) / Math.max(1e-12, r - nr); out.push(x + (nx - x) * u, y + (ny - y) * u, z + (nz - z) * u); return out; }
    x = nx; y = ny; z = nz; out.push(x, y, z);
    if (nr > 14) break;
  }
  return out;
}

function shells(c: GH) {
  const { NL, NLON, NS, NM, Lmin, Lmax } = SH, rows = NL * NLON;
  const d = dipoleOf(c), la = (d.lat * Math.PI) / 180, lo = (d.lon * Math.PI) / 180;
  const p: V3 = [Math.cos(la) * Math.cos(lo), Math.cos(la) * Math.sin(lo), Math.sin(la)];
  const ecc = eccentricCenter(c);
  const u = norm(cross([0, 0, 1], p)), v = cross(p, u);      // u: 자기 경도 기준 (동쪽 90°), v
  const pos = new Float32Array(rows * NS * 4), mir = new Float32Array(rows * NM * 4);
  const Bs: Float64Array[] = [], ok: boolean[] = [], iMin: number[] = [];
  const bb: V3 = [0, 0, 0];
  for (let li = 0; li < NL; li++) {
    const L = Lmin * Math.pow(Lmax / Lmin, li / (NL - 1));
    for (let k = 0; k < NLON; k++) {
      const row = li * NLON + k, ph = (k / NLON) * 2 * Math.PI;
      const S: V3 = [ecc[0] + L * (Math.cos(ph) * u[0] + Math.sin(ph) * v[0]), ecc[1] + L * (Math.cos(ph) * u[1] + Math.sin(ph) * v[1]), ecc[2] + L * (Math.cos(ph) * u[2] + Math.sin(ph) * v[2])];
      const B = new Float64Array(NS); Bs[row] = B;
      if (Math.hypot(S[0], S[1], S[2]) < RS + 0.002) { ok[row] = false; iMin[row] = NS / 2; continue; }
      const north = traceHalf(c, S, +1), south = traceHalf(c, S, -1);
      // 남쪽 끝 → 출발점 → 북쪽 끝
      const pts: number[] = [];
      for (let i = south.length - 3; i >= 0; i -= 3) pts.push(south[i], south[i + 1], south[i + 2]);
      pts.push(S[0], S[1], S[2]); for (const q of north) pts.push(q);
      const n = pts.length / 3;
      const lastR = Math.hypot(pts[pts.length - 3], pts[pts.length - 2], pts[pts.length - 1]), firstR = Math.hypot(pts[0], pts[1], pts[2]);
      if (n < 4 || lastR > RS + 0.01 || firstR > RS + 0.01) { ok[row] = false; iMin[row] = NS / 2; continue; }
      ok[row] = true;
      const cum = [0]; for (let i = 1; i < n; i++) cum.push(cum[i - 1] + Math.hypot(pts[3 * i] - pts[3 * i - 3], pts[3 * i + 1] - pts[3 * i - 2], pts[3 * i + 2] - pts[3 * i - 1]));
      let j = 0, bmin = Infinity, im = 0;
      for (let s = 0; s < NS; s++) {
        const t = (s / (NS - 1)) * cum[n - 1];
        while (j < n - 2 && cum[j + 1] < t) j++;
        const f = (t - cum[j]) / Math.max(1e-12, cum[j + 1] - cum[j]);
        const x = pts[3 * j] + (pts[3 * j + 3] - pts[3 * j]) * f, y = pts[3 * j + 1] + (pts[3 * j + 4] - pts[3 * j + 1]) * f, z = pts[3 * j + 2] + (pts[3 * j + 5] - pts[3 * j + 2]) * f;
        igrfEcef(c, x, y, z, bb); const Bm = Math.hypot(bb[0], bb[1], bb[2]);
        const o = (row * NS + s) * 4; pos[o] = x; pos[o + 1] = y; pos[o + 2] = z; pos[o + 3] = Bm; B[s] = Bm;
        if (Bm < bmin) { bmin = Bm; im = s; }
      }
      iMin[row] = im;
    }
  }
  // 거울점 세기 단계: L 마다 같은 눈금 (표류해도 Bm 이 같으므로)
  const Blo: number[] = [], Bhi: number[] = [];
  for (let li = 0; li < NL; li++) {
    let lo = Infinity, hi = 0;
    for (let k = 0; k < NLON; k++) { const r = li * NLON + k; if (!ok[r]) continue; const B = Bs[r]; lo = Math.min(lo, B[iMin[r]]); hi = Math.max(hi, B[0], B[NS - 1]); }
    if (!isFinite(lo)) { const L = Lmin * Math.pow(Lmax / Lmin, li / (NL - 1)); lo = 30000 / L ** 3; hi = 60000; }
    Blo.push(lo * 0.995); Bhi.push(hi * 1.01);
  }
  for (let li = 0; li < NL; li++) for (let k = 0; k < NLON; k++) {
    const r = li * NLON + k, B = Bs[r], im = iMin[r];
    for (let jl = 0; jl < NM; jl++) {
      const o = (r * NM + jl) * 4;
      if (!ok[r]) { mir[o] = mir[o + 1] = im; mir[o + 2] = mir[o + 3] = 2; continue; }
      const Bm = Blo[li] * Math.pow(Bhi[li] / Blo[li], jl / (NM - 1));
      let sS = im, sN = im, lS = 0, lN = 0;
      if (Bm > B[im]) {
        let i = im; while (i > 0 && B[i - 1] < Bm) i--;
        if (i === 0) { sS = 0; lS = 1; } else sS = i - (Bm - B[i]) / (B[i - 1] - B[i]);
        i = im; while (i < NS - 1 && B[i + 1] < Bm) i++;
        if (i === NS - 1) { sN = NS - 1; lN = 1; } else sN = i + (Bm - B[i]) / (B[i + 1] - B[i]);
      }
      mir[o] = sS; mir[o + 1] = sN; mir[o + 2] = lS; mir[o + 3] = lN;
    }
  }
  return { pos, mir, Blo, Bhi, ecc, axis: p };
}

function surfaceMap(c: GH) {
  const W = 360, H = 180, m = new Float32Array(W * H * 4);
  let saa = { lat: 0, lon: 0, F: 1e9 }, fmax = { lat: 0, lon: 0, F: 0 };
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const lat = -89.5 + j, lon = -179.5 + i, e = elements(c, lat, lon), o = (j * W + i) * 4;
    m[o] = e.F; m[o + 1] = e.I; m[o + 2] = e.D; m[o + 3] = e.H;
    if (e.F < saa.F) saa = { lat, lon, F: e.F };
    if (e.F > fmax.F) fmax = { lat, lon, F: e.F };
  }
  return { map: m, saa, fmax };
}

function poleTrack(year: number) {
  const ys = IGRF_EPOCHS.filter(y => y < year - 0.5).concat([year]);
  const out: ShellResult["poles"] = [];
  let pn: { lat: number; lon: number } | undefined, ps: { lat: number; lon: number } | undefined;
  for (const y of ys) {
    const c = coeffsAt(y);
    pn = dipPole(c, true, pn); ps = dipPole(c, false, ps);
    const g = dipoleOf(c);
    out.push({ year: y, n: pn, s: ps, g: { lat: g.lat, lon: g.lon } });
  }
  return out;
}

self.onmessage = (ev: MessageEvent<{ year: number }>) => {
  const t0 = performance.now(), year = ev.data.year, c = coeffsAt(year);
  const sh = shells(c), mp = surfaceMap(c), poles = poleTrack(year), last = poles[poles.length - 1];
  const res: ShellResult = { year, ...sh, ...mp, poles, dipN: last.n, dipS: last.s, ms: performance.now() - t0 };
  (self as unknown as Worker).postMessage(res, [res.pos.buffer, res.mir.buffer, res.map.buffer]);
};
