/* 지구 자기권의 자기장 모형과 자기력선 추적 (GSM 좌표, 단위: 지구 반지름 Re, nT)
 *
 *  B = 지구 내부 자기장 + 영상 쌍극자 + 꼬리 전류판 (+ 스며든 행성간 자기장 일부)
 *   · 지구 내부: IGRF-14 구면조화 13차 (실제 측정 모형 — 남대서양 이상대 · 자북극 위치까지) 또는 단순 쌍극자
 *   · 영상 쌍극자 (채프먼–페라로): 태양풍이 낮 쪽 자기장을 눌러 생기는 자기권계면 전류의 효과를
 *     표준 거리 R₀ 의 두 배 거리에 놓은 같은 크기의 쌍극자로 나타낸다 → 낮 쪽이 눌리고 커스프가 생긴다
 *   · 꼬리 전류판: 밤 쪽에서 위(북쪽 엽)는 지구 쪽, 아래(남쪽 엽)는 반대쪽으로 늘어나는 장
 *  자기권계면 모양: r = R₀ √(2 / (1 + cos θ))  (Shue 모형에서 α = 0.5 — 아래 태양풍 흐름과 같은 모양)
 *  태양풍 흐름: 균일한 흐름 + 원점의 샘 (랭킨 반물체의 퍼텐셜 흐름) — 경계면이 바로 위 자기권계면이다. */
import type { V3 } from "./geo";
import { igrfEcef, type GH } from "./igrf";

export const B0 = 30000;

export interface FieldCfg {
  psi: number;          // 쌍극자 기울기 (rad)
  vacuum: boolean;      // true: 태양풍 없는 쌍극자 하나
  R0: number;           // 자기권계면 표준 거리 (Re)
  tail: number;         // 꼬리 엽 자기장 (nT)
  imfBy: number; imfBz: number;   // 행성간 자기장 (nT)
  pen: number;          // 자기권 안으로 스며드는 IMF 비율 (0 ~ 0.3)
  tailLen: number;      // 그릴 꼬리 길이 (Re)
  /** 있으면 지구 내부 장을 IGRF 로 (M: ECEF → GSM 회전) */
  gh?: GH; M?: V3[];
  /** IGRF 최고 차수 (자기권 전체 장면은 4 면 충분 — 높은 차수는 지표 가까이에서만 보인다) */
  nmax?: number;
}
const be: V3 = [0, 0, 0];
/** GSM 위치에서 IGRF 장을 GSM 성분으로 더한다 */
function addIgrf(out: V3, gh: GH, M: V3[], x: number, y: number, z: number, cap = 13) {
  const ex = M[0][0] * x + M[1][0] * y + M[2][0] * z, ey = M[0][1] * x + M[1][1] * y + M[2][1] * z, ez = M[0][2] * x + M[1][2] * y + M[2][2] * z;
  igrfEcef(gh, ex, ey, ez, be, undefined, cap);
  out[0] += M[0][0] * be[0] + M[0][1] * be[1] + M[0][2] * be[2];
  out[1] += M[1][0] * be[0] + M[1][1] * be[1] + M[1][2] * be[2];
  out[2] += M[2][0] * be[0] + M[2][1] * be[1] + M[2][2] * be[2];
}

/** 쌍극자 하나의 장 (모멘트 단위 벡터 m, 세기 B0, 중심 c) */
function addDipole(out: V3, x: number, y: number, z: number, mx: number, my: number, mz: number, k: number) {
  const r2 = x * x + y * y + z * z, r = Math.sqrt(r2), r5 = r2 * r2 * r;
  const md = mx * x + my * y + mz * z;
  out[0] += k * (3 * md * x - mx * r2) / r5;
  out[1] += k * (3 * md * y - my * r2) / r5;
  out[2] += k * (3 * md * z - mz * r2) / r5;
}

export const sheetZ = (c: FieldCfg, x: number) => (x < 0 ? Math.sin(c.psi) * 8 * Math.tanh(-x / 8) : 0);

export function field(c: FieldCfg, x: number, y: number, z: number, out: V3): V3 {
  out[0] = out[1] = out[2] = 0;
  const mx = -Math.sin(c.psi), mz = -Math.cos(c.psi);           // 지구 쌍극자는 남쪽을 향한다
  if (c.gh && c.M) addIgrf(out, c.gh, c.M, x, y, z, c.nmax); else addDipole(out, x, y, z, mx, 0, mz, B0);
  if (c.vacuum) return out;
  addDipole(out, x - 2 * c.R0, y, z, -mx, 0, mz, B0);             // 영상 쌍극자 (법선 성분 반전)
  if (x < -2) {
    const s = Math.min(1, (-x - 2) / 8), sm = s * s * (3 - 2 * s);
    const bt = c.tail * sm * Math.pow(10 / Math.max(10, -x), 0.45);
    out[0] += bt * Math.tanh((z - sheetZ(c, x)) / 1.6);
  }
  out[1] += c.pen * c.imfBy; out[2] += c.pen * c.imfBz;
  return out;
}

/** 자기권계면 안쪽인가: r(r + x) < 2 R₀² */
export const insideMP = (R0: number, x: number, y: number, z: number) => { const r = Math.sqrt(x * x + y * y + z * z); return r * (r + x) < 2 * R0 * R0; };
/** 자기권계면 · 충격파 반지름 (태양-지구 선과 이루는 각 θ) */
export const mpR = (R0: number, cosT: number) => R0 * Math.sqrt(2 / Math.max(1e-6, 1 + cosT));
export const BS_RATIO = 1.32;

/** Shue (1998) 자기권계면 표준 거리 (Re) — Pdyn [nPa], Bz [nT] */
export const shueR0 = (P: number, Bz: number) => (10.22 + 1.29 * Math.tanh(0.184 * (Bz + 8.14))) * Math.pow(Math.max(0.05, P), -1 / 6.6);
/** 동압 [nPa] = 1.6726×10⁻⁶ · n[cm⁻³] · v²[km/s] */
export const pdyn = (n: number, v: number) => 1.6726e-6 * n * v * v;

export type LineEnd = "earth" | "mp" | "tail" | "far";
export interface Traced { pts: number[]; end: LineEnd; apex: number; minX: number }

/** RK4 로 자기력선을 따라간다. dir = +1: B 방향, −1: 반대 */
export function trace(c: FieldCfg, start: V3, dir: number, maxSteps = 5000): Traced {
  const pts: number[] = [start[0], start[1], start[2]];
  let [x, y, z] = start, apex = 0, minX = x;
  const b: V3 = [0, 0, 0];
  const f = (px: number, py: number, pz: number): V3 => { field(c, px, py, pz, b); const l = Math.hypot(b[0], b[1], b[2]) || 1; return [dir * b[0] / l, dir * b[1] / l, dir * b[2] / l]; };
  let end: LineEnd = "far";
  for (let i = 0; i < maxSteps; i++) {
    const r = Math.hypot(x, y, z);
    const h = Math.min(0.7, 0.012 + 0.025 * r);
    const k1 = f(x, y, z);
    const k2 = f(x + 0.5 * h * k1[0], y + 0.5 * h * k1[1], z + 0.5 * h * k1[2]);
    const k3 = f(x + 0.5 * h * k2[0], y + 0.5 * h * k2[1], z + 0.5 * h * k2[2]);
    const k4 = f(x + h * k3[0], y + h * k3[1], z + h * k3[2]);
    const nx = x + (h / 6) * (k1[0] + 2 * k2[0] + 2 * k3[0] + k4[0]);
    const ny = y + (h / 6) * (k1[1] + 2 * k2[1] + 2 * k3[1] + k4[1]);
    const nz = z + (h / 6) * (k1[2] + 2 * k2[2] + 2 * k3[2] + k4[2]);
    const nr = Math.hypot(nx, ny, nz);
    if (nr < 1 && i > 3) {                                    // 지표에 닿음: 경계까지 보간
      const u = (r - 1) / Math.max(1e-9, r - nr);
      pts.push(x + (nx - x) * u, y + (ny - y) * u, z + (nz - z) * u); end = "earth"; break;
    }
    x = nx; y = ny; z = nz; pts.push(x, y, z);
    apex = Math.max(apex, nr); minX = Math.min(minX, x);
    if (c.vacuum) { if (nr > 40) { end = "far"; break; } continue; }
    if (x < -c.tailLen) { end = "tail"; break; }
    if (!insideMP(c.R0, x, y, z)) { end = "mp"; break; }
  }
  return { pts, end, apex, minX };
}

export interface LineSet { closedIn: number[][]; closedMid: number[][]; closedOut: number[][]; open: number[][]; nClosed: number; nOpen: number; capLat: number }

/** 북·남 반구 지표의 여러 발자국에서 자기력선을 그린다 */
export function traceAll(c: FieldCfg, opt: { lats: number[]; mlt: number; southOpen?: boolean }): LineSet {
  const { p, e1, e2 } = { p: [Math.sin(c.psi), 0, Math.cos(c.psi)], e1: [Math.cos(c.psi), 0, -Math.sin(c.psi)], e2: [0, 1, 0] };
  const at = (lat: number, phi: number, s: number): V3 => {
    const la = (lat * Math.PI) / 180, cl = Math.cos(la), sl = Math.sin(la) * s;
    return [1.0005 * (cl * Math.cos(phi) * e1[0] + cl * Math.sin(phi) * e2[0] + sl * p[0]), 1.0005 * (cl * Math.cos(phi) * e1[1] + cl * Math.sin(phi) * e2[1] + sl * p[1]), 1.0005 * (cl * Math.cos(phi) * e1[2] + cl * Math.sin(phi) * e2[2] + sl * p[2])];
  };
  const out: LineSet = { closedIn: [], closedMid: [], closedOut: [], open: [], nClosed: 0, nOpen: 0, capLat: 90 };
  const put = (t: Traced) => {
    if (t.end === "earth") {
      out.nClosed++;
      (t.apex < 4.2 ? out.closedIn : t.apex < 8.5 && t.minX > -9 ? out.closedMid : out.closedOut).push(t.pts);
    } else { out.nOpen++; out.open.push(t.pts); }
  };
  for (let k = 0; k < opt.mlt; k++) {
    const phi = (k / opt.mlt) * 2 * Math.PI;
    for (const lat of opt.lats) {
      const t = trace(c, at(lat, phi, 1), -1);                // 북반구: 장이 지표로 들어간다 → 바깥으로는 −B
      put(t);
      if (t.end !== "earth" && Math.abs(Math.cos(phi)) > 0.2 && Math.cos(phi) < 0) out.capLat = Math.min(out.capLat, lat);
      if (!c.vacuum && opt.southOpen !== false && t.end !== "earth") {
        const s = trace(c, at(lat, phi, -1), +1);
        if (s.end !== "earth") put(s);
      }
    }
  }
  return out;
}
