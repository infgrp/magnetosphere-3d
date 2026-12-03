/* IGRF-14 지구 내부 자기장 (구면조화 13차) — 실제 측정으로 만든 국제 표준 모형
 *
 *  V(r, θ, φ) = a Σₙ (a/r)ⁿ⁺¹ Σₘ (gₙᵐ cos mφ + hₙᵐ sin mφ) Pₙᵐ(cos θ)       B = −∇V
 *  a = 6371.2 km, Pₙᵐ: 슈미트 준정규화 르장드르 함수, θ: 여위도, φ: 경도
 *  날짜 사이 값은 5년 간격 계수를 선형 보간, 2025 이후는 연 변화율(SV)로 늘인다.
 *  지구는 반지름 a 인 구로 다룬다 (측지 위도와의 차이 ≤ 0.2°). */
import { IGRF_EPOCHS, IGRF_ROWS } from "./igrfData";
import type { V3 } from "./geo";

export const NMAX = 13;
export interface GH { g: Float64Array; h: Float64Array; year: number }
const ix = (n: number, m: number) => n * (NMAX + 1) + m;

export function decimalYear(d: Date) {
  const y = d.getUTCFullYear(), a = Date.UTC(y, 0, 1), b = Date.UTC(y + 1, 0, 1);
  return y + (d.getTime() - a) / (b - a);
}

/** 그 날짜의 계수 (1900 이전은 1900 값) */
export function coeffsAt(year: number): GH {
  const g = new Float64Array((NMAX + 1) ** 2), h = new Float64Array((NMAX + 1) ** 2);
  const E = IGRF_EPOCHS, last = E.length - 1;
  const y = Math.max(E[0], year);
  for (const row of IGRF_ROWS) {
    const [isH, n, m] = row, vals = row.slice(3);
    let v: number;
    if (y >= E[last]) v = vals[last] + vals[last + 1] * (y - E[last]);
    else { const k = Math.min(last - 1, Math.floor((y - E[0]) / 5)), u = (y - E[k]) / 5; v = vals[k] + (vals[k + 1] - vals[k]) * u; }
    (isH ? h : g)[ix(n, m)] = v;
  }
  return { g, h, year };
}

/* 르장드르 표 (재사용 버퍼) */
const P = new Float64Array((NMAX + 1) ** 2), dP = new Float64Array((NMAX + 1) ** 2);
const cm = new Float64Array(NMAX + 1), sm = new Float64Array(NMAX + 1);
const SQ: number[] = []; for (let n = 0; n <= NMAX; n++) for (let m = 0; m <= NMAX; m++) SQ[ix(n, m)] = Math.sqrt(Math.max(0, n * n - m * m));

/** 지구 중심 구면좌표의 (Br, Bθ, Bφ) [nT] — r 은 a 단위 */
export function igrfSph(c: GH, r: number, th: number, ph: number, nmax = NMAX, out: V3 = [0, 0, 0]): V3 {
  const ct = Math.cos(th), st = Math.max(1e-10, Math.sin(th));
  P[0] = 1; dP[0] = 0;
  for (let n = 1; n <= nmax; n++) {
    for (let m = 0; m < n; m++) {
      const k = ix(n, m), a = SQ[k], b = n >= 2 ? SQ[ix(n - 1, m)] : 0;
      const p1 = P[ix(n - 1, m)], d1 = dP[ix(n - 1, m)], p2 = n - 2 >= m ? P[ix(n - 2, m)] : 0, d2 = n - 2 >= m ? dP[ix(n - 2, m)] : 0;
      P[k] = ((2 * n - 1) * ct * p1 - b * p2) / a;
      dP[k] = ((2 * n - 1) * (ct * d1 - st * p1) - b * d2) / a;
    }
    const k = ix(n, n), f = n === 1 ? 1 : Math.sqrt((2 * n - 1) / (2 * n)), q = ix(n - 1, n - 1);
    P[k] = f * st * P[q]; dP[k] = f * (ct * P[q] + st * dP[q]);
  }
  for (let m = 0; m <= nmax; m++) { cm[m] = Math.cos(m * ph); sm[m] = Math.sin(m * ph); }
  let Br = 0, Bt = 0, Bp = 0, rr = 1 / (r * r);              // (a/r)^(n+2), n = 0 에서 시작
  for (let n = 1; n <= nmax; n++) {
    rr /= r;
    let sr = 0, stt = 0, sp = 0;
    for (let m = 0; m <= n; m++) {
      const k = ix(n, m), gg = c.g[k], hh = c.h[k];
      const a = gg * cm[m] + hh * sm[m];
      sr += a * P[k]; stt += a * dP[k]; sp += m * (gg * sm[m] - hh * cm[m]) * P[k];
    }
    Br += (n + 1) * rr * sr; Bt -= rr * stt; Bp += rr * sp;
  }
  out[0] = Br; out[1] = Bt; out[2] = Bp / st;
  return out;
}

const tmp: V3 = [0, 0, 0];
/** 지구 고정 직교좌표(ECEF, a 단위) → B (ECEF 성분, nT). 멀수록 높은 차수는 r^−(n+2) 로 줄어 생략한다 */
export function igrfEcef(c: GH, x: number, y: number, z: number, out: V3 = [0, 0, 0], nmax?: number, cap = NMAX): V3 {
  const r = Math.hypot(x, y, z), th = Math.acos(Math.max(-1, Math.min(1, z / r))), ph = Math.atan2(y, x);
  const N = Math.min(cap, nmax ?? (r < 1.6 ? NMAX : r < 2.5 ? 9 : r < 4 ? 6 : 4));
  const [Br, Bt, Bp] = igrfSph(c, r, th, ph, N, tmp);
  const st = Math.sin(th), ct = Math.cos(th), sp = Math.sin(ph), cp = Math.cos(ph);
  out[0] = Br * st * cp + Bt * ct * cp - Bp * sp;
  out[1] = Br * st * sp + Bt * ct * sp + Bp * cp;
  out[2] = Br * ct - Bt * st;
  return out;
}

/** 지표(높이 h km)의 요소: X 북 · Y 동 · Z 아래, H 수평, F 전체, I 복각, D 편각 (도) */
export function elements(c: GH, latDeg: number, lonDeg: number, hKm = 0) {
  const th = ((90 - latDeg) * Math.PI) / 180, ph = (lonDeg * Math.PI) / 180, r = 1 + hKm / 6371.2;
  const [Br, Bt, Bp] = igrfSph(c, r, th, ph, NMAX, tmp);
  const X = -Bt, Y = Bp, Z = -Br, H = Math.hypot(X, Y), F = Math.hypot(H, Z);
  return { X, Y, Z, H, F, I: (Math.atan2(Z, H) * 180) / Math.PI, D: (Math.atan2(Y, X) * 180) / Math.PI };
}

/** 1차 항(쌍극자): 세기 B₀ 와 지자기 북극(쌍극자 축이 북반구 지표를 뚫는 곳) */
export function dipoleOf(c: GH) {
  const g10 = c.g[ix(1, 0)], g11 = c.g[ix(1, 1)], h11 = c.h[ix(1, 1)], B0 = Math.hypot(g10, g11, h11);
  const lat = 90 - (Math.acos(-g10 / B0) * 180) / Math.PI, lon = (Math.atan2(-h11, -g11) * 180) / Math.PI;
  return { B0, lat, lon };
}

/** 편심 쌍극자 (2차 항까지 맞춘 쌍극자) 의 중심 — 지구 중심에서 비킨 거리(ECEF, a 단위) */
export function eccentricCenter(c: GH): V3 {
  const g = (n: number, m: number) => c.g[ix(n, m)], h = (n: number, m: number) => c.h[ix(n, m)], s3 = Math.sqrt(3);
  const g10 = g(1, 0), g11 = g(1, 1), h11 = h(1, 1), B02 = g10 * g10 + g11 * g11 + h11 * h11;
  const L0 = 2 * g10 * g(2, 0) + s3 * (g11 * g(2, 1) + h11 * h(2, 1));
  const L1 = -g11 * g(2, 0) + s3 * (g10 * g(2, 1) + g11 * g(2, 2) + h11 * h(2, 2));
  const L2 = -h11 * g(2, 0) + s3 * (g10 * h(2, 1) - h11 * g(2, 2) + g11 * h(2, 2));
  const E = (L0 * g10 + L1 * g11 + L2 * h11) / (4 * B02);
  return [(L1 - g11 * E) / (3 * B02), (L2 - h11 * E) / (3 * B02), (L0 - g10 * E) / (3 * B02)];
}

/** 자북극(복각 ±90°: 나침반이 수직으로 서는 곳) — 수평 성분 H 가 0 인 점을 찾는다 */
export function dipPole(c: GH, north: boolean, start?: { lat: number; lon: number }) {
  let best = start ?? { lat: north ? 80 : -70, lon: north ? -100 : 140 }, bh = Infinity;
  if (!start) {
    for (let la = north ? 60 : -88; la <= (north ? 89.5 : -55); la += 1.5) for (let lo = -180; lo < 180; lo += 3) {
      const H = elements(c, la, lo).H; if (H < bh) { bh = H; best = { lat: la, lon: lo }; }
    }
  } else bh = elements(c, best.lat, best.lon).H;
  for (let step = 1.5; step > 0.004; step *= 0.5) {
    let moved = true;
    while (moved) {
      moved = false;
      for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const la = Math.max(-89.99, Math.min(89.99, best.lat + a * step)), lo = best.lon + (b * step) / Math.max(0.05, Math.cos((best.lat * Math.PI) / 180));
        const H = elements(c, la, lo).H;
        if (H < bh) { bh = H; best = { lat: la, lon: ((lo + 540) % 360) - 180 }; moved = true; }
      }
    }
  }
  return best;
}
