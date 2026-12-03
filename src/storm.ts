/* 자기 폭풍(교란) 시나리오 · 실시간 우주 기상 자료
 *
 *  태양풍 (속력 v, 밀도 n, 행성간 자기장 Bz) 시계열을 넣으면
 *   · 동압 P = 1.67×10⁻⁶ n v² → 자기권계면 거리 R₀ (Shue 1998)
 *   · Dst 지수: 버튼(Burton, 1975) 식  dDst*／dt = Q(VBs) − Dst*／τ,  Dst = Dst* + b√P − c
 *       Q = −4.4 (VBs − 0.5) nT/h (VBs > 0.5 mV/m),  τ = 7.7 h,  b = 15.8 nT/√nPa,  c = 20 nT
 *     (VBs = v · 남쪽 성분 Bs × 10⁻³ mV/m — 남쪽 IMF 가 지구 자기장과 재결합하는 비율)
 *   · Kp: 태양풍 전기장으로 어림
 *   · 외부 밴 앨런대: 주상(main phase)에 사라졌다가(자기권계면 그림자 손실) 회복기에 안쪽에서 더 세게 채워진다 (정성적 모형) */
import { pdyn, shueR0 } from "./field";

export interface SWPoint { v: number; n: number; bz: number; by: number }
export interface StormSeries {
  name: string; t0: Date; hours: number; dt: number;
  v: number[]; n: number[]; bz: number[]; P: number[]; R0: number[]; dst: number[]; kp: number[]; outer: number[]; lshift: number[]; slot: number[]; tail: number[];
  shock: number; note: string;
}

const lerp = (a: number, b: number, u: number) => a + (b - a) * Math.max(0, Math.min(1, u));
const sm = (u: number) => { const x = Math.max(0, Math.min(1, u)); return x * x * (3 - 2 * x); };

/** 시각 τ(시) 에서 태양풍 — 미리 정한 이야기 */
type Prof = (h: number) => SWPoint;

const gannon: Prof = h => {
  // 2024-05-10 11:00 UT 를 0 시로. 17:05 UT(τ≈6.1)에 CME 충격파 도착, 11일 02 UT 무렵 Dst 최저 −412 nT
  const s = 6.1;
  if (h < s) return { v: 430, n: 4 + 0.3 * Math.sin(h), bz: 1 + Math.sin(h * 1.3), by: 2 };
  const a = h - s;
  const v = a < 1 ? lerp(430, 720, a) : a < 10 ? lerp(720, 880, (a - 1) / 9) : lerp(880, 560, (a - 10) / 50);
  const n = a < 0.3 ? lerp(4, 32, a / 0.3) : a < 4 ? 32 + 10 * Math.sin(a * 2.2) : lerp(28, 4, (a - 4) / 18);
  let bz: number;
  if (a < 1.6) bz = 8 * Math.sin(a * 5);
  else if (a < 8.6) bz = -31 + 8 * Math.sin(a * 1.7) + 6 * Math.sin(a * 4.1);
  else if (a < 12) bz = lerp(-22, -3, (a - 8.6) / 3.4) + 3 * Math.sin(a * 2.3);
  else bz = -1 + 3 * Math.sin(a * 0.9) * Math.exp(-(a - 12) / 20);
  return { v, n, bz, by: 10 * Math.sin(a * 0.7) };
};
const moderate: Prof = h => {
  const s = 6;
  if (h < s) return { v: 380, n: 5, bz: 0.5 * Math.sin(h), by: 1 };
  const a = h - s;
  const v = a < 1 ? lerp(380, 560, a) : lerp(560, 420, (a - 1) / 40);
  const n = a < 0.3 ? lerp(5, 18, a / 0.3) : lerp(18, 5, (a - 0.3) / 12);
  const bz = a < 1 ? 5 * Math.sin(a * 6) : a < 7 ? -14 + 3 * Math.sin(a * 2) : lerp(-8, 0, (a - 7) / 6);
  return { v, n, bz, by: 4 * Math.sin(a) };
};

/* 2003-10-28 09:51 UT (X17.2 플레어 시작)을 0 시로. 10-29 06:11 UT(τ = 20.33) CME 충격파 도착 — 태양에서 19 시간 만에 (약 2000 km/s).
   ACE 관측: 충격파 뒤 속력 1800~1900 km/s, IMF Bz 가 −30 nT 아래로 몇 시간씩 두 번. Dst: 29일 23 UT 무렵 −353 nT */
export const HALLOWEEN_SHOCK = 20.33;
const halloween: Prof = h => {
  const s = HALLOWEEN_SHOCK;
  if (h < s) return { v: 470 + 20 * Math.sin(h * 0.4), n: 5 + Math.sin(h), bz: 2 * Math.sin(h * 0.9), by: 3 };
  const a = h - s;
  const v = a < 0.15 ? lerp(480, 1850, a / 0.15) : a < 12 ? lerp(1850, 1350, (a - 0.15) / 11.85) : lerp(1350, 1000, (a - 12) / 20);
  const n = a < 0.2 ? lerp(5, 22, a / 0.2) : a < 3 ? 22 - 4 * a + 4 * Math.sin(a * 3) : lerp(10, 4, (a - 3) / 20);
  let bz: number;
  if (a < 0.6) bz = 12 * Math.sin(a * 6);
  else if (a < 4) bz = -30 + 7 * Math.sin(a * 2.3) + 4 * Math.sin(a * 5.3);
  else if (a < 9.5) bz = lerp(-14, 2, (a - 4) / 3) + 6 * Math.sin(a * 1.9);
  else if (a < 17) bz = -33 + 6 * Math.sin(a * 1.4) + 4 * Math.sin(a * 4.4);
  else bz = lerp(-15, 1, (a - 17) / 5) + 3 * Math.sin(a * 1.2);
  return { v, n, bz, by: 15 * Math.sin(a * 0.6) };
};

/** sat: 태양풍 전기장의 포화 (mV/m) — 아주 센 폭풍에서는 자기권으로 들어가는 에너지가 VBs 에 비례하지 않고 포화된다 */
function build(name: string, t0: Date, hours: number, prof: Prof, shock: number, note: string, sat = Infinity): StormSeries {
  const dt = 0.05, N = Math.round(hours / dt) + 1;
  const S: StormSeries = { name, t0, hours, dt, v: [], n: [], bz: [], P: [], R0: [], dst: [], kp: [], outer: [], lshift: [], slot: [], tail: [], shock, note };
  let dstS = 0, outer = 1, lsh = 0, slot = 0, prevDst = 0, minDst = 0;
  for (let i = 0; i < N; i++) {
    const h = i * dt, w = prof(h), P = pdyn(w.n, w.v), R0 = shueR0(P, w.bz);
    const VBs0 = (w.v * Math.max(0, -w.bz)) / 1000, VBs = VBs0 / (1 + VBs0 / sat);
    const Q = VBs > 0.5 ? -4.4 * (VBs - 0.5) : 0;
    dstS += (Q - dstS / 7.7) * dt;
    const dst = dstS + 15.8 * Math.sqrt(Math.min(P, 25)) - 20;
    const kp = Math.min(9, Math.max(0, 0.7 + 1.45 * Math.sqrt(VBs) + 0.25 * Math.sqrt(P)));
    // 외부 띠: Dst 가 내려가는 동안(주상) 비고, 다시 오르는 회복기에 세게 차오른다
    const falling = dst < prevDst - 0.4 && dst < -30;
    minDst = Math.min(minDst, dst);
    if (falling || R0 < 6.6) outer += (0.08 - outer) * Math.min(1, dt / 0.8);
    else if (minDst < -50) outer += (1 + Math.min(1.2, -minDst / 300) - outer) * Math.min(1, dt / 6);
    else outer += (1 - outer) * Math.min(1, dt / 20);
    const tgtL = minDst < -50 ? Math.min(1, -minDst / 350) : 0;
    lsh += (tgtL - lsh) * Math.min(1, dt / (falling ? 3 : 30));
    const tgtSlot = !falling && minDst < -150 ? Math.min(1, -minDst / 400) : 0;
    slot += (tgtSlot - slot) * Math.min(1, dt / (tgtSlot > slot ? 4 : 60));
    prevDst = dst;
    S.v.push(w.v); S.n.push(w.n); S.bz.push(w.bz); S.P.push(P); S.R0.push(R0); S.dst.push(dst); S.kp.push(kp); S.outer.push(outer); S.lshift.push(lsh); S.slot.push(slot);
    S.tail.push(20 + Math.min(40, VBs * 1.4));
  }
  return S;
}

export const STORMS = [
  build("2024년 5월 10–11일 ‘개넌’ 대폭풍 (근사)", new Date(Date.UTC(2024, 4, 10, 11)), 72, gannon, 6.1,
    "G5(가장 센 단계). 실제 관측: 17:05 UT 충격파 도착, Kp 9, Dst 최저 −412 nT. 우리나라·일본·중국 남부에서도 붉은 오로라가 관측됐다."),
  build("2003년 10월 29일 ‘핼러윈’ 폭풍 — X17.2 플레어의 CME", new Date(Date.UTC(2003, 9, 28, 9, 51)), 52, halloween, HALLOWEEN_SHOCK,
    "10월 28일 X17.2 플레어 뒤 19 시간 만에 CME 가 도착 (역대 가장 빠른 축). 태양풍 약 1850 km/s, Kp 9, Dst 최저 −353 nT. 스웨덴 말뫼 정전, 위성 고장, 항공기 항로 변경.", 26),
  build("보통 폭풍 (G2 쯤)", new Date(Date.UTC(2025, 2, 21, 0)), 60, moderate, 6, "남쪽 IMF 가 몇 시간 이어지는 흔한 폭풍. Dst 최저 약 −100 nT."),
];

export function sample(S: StormSeries, h: number, key: keyof Pick<StormSeries, "v" | "n" | "bz" | "P" | "R0" | "dst" | "kp" | "outer" | "lshift" | "slot" | "tail">) {
  const a = S[key] as number[], f = Math.max(0, Math.min(a.length - 1, h / S.dt)), i = Math.floor(f);
  return i >= a.length - 1 ? a[a.length - 1] : a[i] + (a[i + 1] - a[i]) * (f - i);
}

/* ── 실시간 (NOAA SWPC: DSCOVR/ACE 1분 자료, Kp, Dst) ── */
export interface Live { time: string; v: number; n: number; bz: number; by: number; bt: number; kp: number | null; dst: number | null; series: { t: number; v: number; n: number; bz: number }[] }

export async function fetchLive(): Promise<Live> {
  const base = "https://services.swpc.noaa.gov/";
  const [wind, mag, kp, dst] = await Promise.all([
    fetch(base + "json/rtsw/rtsw_wind_1m.json").then(r => r.json()),
    fetch(base + "json/rtsw/rtsw_mag_1m.json").then(r => r.json()),
    fetch(base + "products/noaa-planetary-k-index.json").then(r => r.json()).catch(() => null),
    fetch(base + "products/kyoto-dst.json").then(r => r.json()).catch(() => null),
  ]);
  const ok = (x: any) => x.active && x.proton_speed != null && x.proton_density != null;
  const w = (wind as any[]).filter(ok), m = (mag as any[]).filter((x: any) => x.active && x.bz_gsm != null);
  if (!w.length || !m.length) throw new Error("자료 없음");
  const latestW = w[0], latestM = m[0];
  const t1 = Date.parse(latestW.time_tag + "Z");
  const mByMin = new Map<number, any>(); for (const x of m) mByMin.set(Math.round(Date.parse(x.time_tag + "Z") / 60000), x);
  const series: Live["series"] = [];
  for (const x of w) {
    const t = Date.parse(x.time_tag + "Z"); if (t1 - t > 24 * 3600e3) break;
    const mm = mByMin.get(Math.round(t / 60000)); if (!mm) continue;
    series.push({ t, v: x.proton_speed, n: x.proton_density, bz: mm.bz_gsm });
  }
  series.reverse();
  const k = Array.isArray(kp) && kp.length ? kp[kp.length - 1] : null, d = Array.isArray(dst) && dst.length ? dst[dst.length - 1] : null;
  return {
    time: latestW.time_tag, v: latestW.proton_speed, n: latestW.proton_density, bz: latestM.bz_gsm, by: latestM.by_gsm, bt: latestM.bt,
    kp: k ? +(k.Kp ?? k.kp_index ?? k[1]) : null, dst: d ? +(d.dst ?? d[1]) : null, series,
  };
}

export const pressureOf = (n: number, v: number) => pdyn(n, v);
export { sm };
