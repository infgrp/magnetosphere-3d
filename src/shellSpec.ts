/* 표류 껍질 표의 크기 · 워커 결과 모양 (본 스레드와 워커가 같이 쓴다) */
import type { V3 } from "./geo";

export const SH = { NL: 44, NLON: 48, NS: 64, NM: 48, Lmin: 1.08, Lmax: 7.6, hStop: 100 };
export interface ShellResult {
  year: number; pos: Float32Array; mir: Float32Array; Blo: number[]; Bhi: number[];
  map: Float32Array; poles: { year: number; n: { lat: number; lon: number }; s: { lat: number; lon: number }; g: { lat: number; lon: number } }[];
  saa: { lat: number; lon: number; F: number }; fmax: { lat: number; lon: number; F: number };
  dipN: { lat: number; lon: number }; dipS: { lat: number; lon: number }; ecc: V3; axis: V3; ms: number;
}

