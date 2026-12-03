/* 날짜·시각 → 지구의 자세 (실제 천문 계산: astronomy-engine)
 *
 *  장면 좌표는 GSM(지구 중심 태양 자기권 좌표계)이다.
 *    x : 지구 → 태양,  z : 지자기 쌍극자 축(북쪽)을 x 에 수직인 면에 투영한 방향,  y = z × x (저녁 쪽)
 *  태양은 언제나 +x 쪽에 있고, 지구는 이 틀 안에서 실제 시각에 맞게 자전한다.
 *  쌍극자 기울기 ψ : 자기 북극 축이 태양 쪽으로 기운 각 (하루·한 해 동안 ±35° 안에서 변한다). */
import * as A from "astronomy-engine";

export type V3 = [number, number, number];
const D2R = Math.PI / 180;

/** 지자기 북극(쌍극자 축이 북반구 지표와 만나는 점) — IGRF-14, 2025년 값 */
export const GEOMAG_POLE = { lat: 80.85, lon: -72.68 };
/** 편심 쌍극자: 쌍극자 중심이 지구 중심에서 약 570 km 떨어져 있다 (태평양 서쪽) → 남대서양 이상대(SAA) */
export const ECC_DIPOLE = { km: 570, lat: 22.5, lon: 141 };
export const RE_KM = 6371.2;

export const llToEcef = (latDeg: number, lonDeg: number, r = 1): V3 => {
  const la = latDeg * D2R, lo = lonDeg * D2R;
  return [r * Math.cos(la) * Math.cos(lo), r * Math.cos(la) * Math.sin(lo), r * Math.sin(la)];
};
export const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const norm = (a: V3): V3 => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

export interface Frame {
  /** ECEF(지구 고정) → GSM 회전 행렬 (행 우선, gsm = M · ecef) */
  M: V3[];
  /** 쌍극자 기울기 (라디안) */
  psi: number;
  /** 지리 북극(자전축) 방향 (GSM) */
  spin: V3;
  /** 태양이 머리 위에 있는 곳 */
  subsolar: { lat: number; lon: number };
  date: Date;
}

export function frameAt(date: Date): Frame {
  const t = A.MakeTime(date);
  const gast = A.SiderealTime(t) * 15 * D2R;                       // 그리니치 시태양시 각
  const eqd2eqj = A.Rotation_EQD_EQJ(t);
  const ecef2eqj = (v: V3): V3 => {
    const c = Math.cos(gast), s = Math.sin(gast);
    const r = A.RotateVector(eqd2eqj, new A.Vector(c * v[0] - s * v[1], s * v[0] + c * v[1], v[2], t));
    return [r.x, r.y, r.z];
  };
  const sv = A.GeoVector(A.Body.Sun, t, true);
  const xg = norm([sv.x, sv.y, sv.z]);
  const p = ecef2eqj(llToEcef(GEOMAG_POLE.lat, GEOMAG_POLE.lon));     // 자기 북극 축 (적도 좌표)
  const pd = dot(p, xg);
  const zg = norm([p[0] - pd * xg[0], p[1] - pd * xg[1], p[2] - pd * xg[2]]);
  const yg = cross(zg, xg);
  const E: V3[] = [ecef2eqj([1, 0, 0]), ecef2eqj([0, 1, 0]), ecef2eqj([0, 0, 1])];
  const M = [xg, yg, zg].map(b => E.map(e => dot(b, e)) as V3);
  const spin: V3 = [M[0][2], M[1][2], M[2][2]];
  const sun: V3 = [M[0][0], M[0][1], M[0][2]];                      // 태양 방향 (지구 고정 좌표)
  return { M, psi: Math.asin(Math.max(-1, Math.min(1, pd))), spin, subsolar: { lat: Math.asin(sun[2]) / D2R, lon: Math.atan2(sun[1], sun[0]) / D2R }, date };
}

export const ecefToGsm = (f: Frame, v: V3): V3 => [dot(f.M[0], v), dot(f.M[1], v), dot(f.M[2], v)];
export const gsmToEcef = (f: Frame, v: V3): V3 => [f.M[0][0] * v[0] + f.M[1][0] * v[1] + f.M[2][0] * v[2], f.M[0][1] * v[0] + f.M[1][1] * v[1] + f.M[2][1] * v[2], f.M[0][2] * v[0] + f.M[1][2] * v[1] + f.M[2][2] * v[2]];

/** 쌍극자 틀 (GSM): p = 자기 북극 축, e1 = 자기 적도면에서 정오(태양) 쪽, e2 = 저녁 쪽 */
export function dipoleBasis(psi: number) {
  const p: V3 = [Math.sin(psi), 0, Math.cos(psi)], e1: V3 = [Math.cos(psi), 0, -Math.sin(psi)], e2: V3 = [0, 1, 0];
  return { p, e1, e2 };
}

/** 지자기 위도 (지표의 한 점, ECEF) */
export function magLat(latDeg: number, lonDeg: number) {
  return Math.asin(dot(llToEcef(latDeg, lonDeg), llToEcef(GEOMAG_POLE.lat, GEOMAG_POLE.lon))) / D2R;
}
/** 자기 지방시 (시) — 정오 0 → 12 시가 태양 쪽 */
export function magLocalTime(f: Frame, latDeg: number, lonDeg: number) {
  const g = ecefToGsm(f, llToEcef(latDeg, lonDeg)), { e1, e2 } = dipoleBasis(f.psi);
  const a = Math.atan2(dot(g, e2), dot(g, e1));
  return ((a / (2 * Math.PI)) * 24 + 12 + 24) % 24;
}
/** 지표 한 점에서 태양 고도 (도) */
export function sunAltitude(f: Frame, latDeg: number, lonDeg: number) {
  return Math.asin(ecefToGsm(f, llToEcef(latDeg, lonDeg))[0]) / D2R;
}
