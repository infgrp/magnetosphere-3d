/* 지구(실제 위성 영상) · 대기 · 태양(SDO 사진) · 별
 *  지구 텍스처: NASA Blue Marble(낮), Black Marble(밤 불빛), 구름 · 바다/육지 구분 (three.js 예제 저장소 판)
 *  태양: NASA SDO/AIA 171 Å 실제 사진 */
import { Color3, Effect, Matrix, Mesh, Quaternion, Scene, ShaderMaterial, Texture, TransformNode, Vector3, VertexData, Constants } from "@babylonjs/core";
import type { Frame, V3 } from "./geo";

/** GSM(오른손) → Babylon(왼손, y 위): (x, y, z) → (x, z, y) */
export const W = (v: V3 | number[]) => new Vector3(v[0], v[2], v[1]);
const BASE = import.meta.env.BASE_URL;

Effect.ShadersStore.earthVertexShader = `
precision highp float;
attribute vec3 position; attribute vec3 normal; attribute vec2 uv;
uniform mat4 world; uniform mat4 worldViewProjection;
varying vec3 vN; varying vec3 vP; varying vec2 vUV;
void main() { vec4 p = world * vec4(position, 1.0); vP = p.xyz; vN = normalize(mat3(world) * normal); vUV = uv; gl_Position = worldViewProjection * vec4(position, 1.0); }`;
Effect.ShadersStore.earthFragmentShader = `
precision highp float;
varying vec3 vN; varying vec3 vP; varying vec2 vUV;
uniform sampler2D dayTex; uniform sampler2D nightTex; uniform sampler2D brcTex;
uniform vec3 sunDir; uniform vec3 camPos; uniform float cloudShift; uniform float cloudAmt; uniform float lights; uniform float ghost; uniform vec3 aurora; uniform float rim;
void main() {
  vec3 n = normalize(vN), v = normalize(camPos - vP);
  float ndl = dot(n, sunDir);
  vec3 day = texture2D(dayTex, vUV).rgb;
  vec4 brc = texture2D(brcTex, vUV);
  float cloud = texture2D(brcTex, vec2(vUV.x + cloudShift, vUV.y)).b * cloudAmt;
  float ocean = 1.0 - smoothstep(0.3, 0.7, brc.g);
  // 낮: 람베르트 + 바다의 햇빛 반사
  float lit = clamp(ndl * 1.15 + 0.05, 0.0, 1.0);
  vec3 col = day * (0.02 + lit * 1.12);
  vec3 h = normalize(sunDir + v);
  col += ocean * pow(max(dot(n, h), 0.0), 70.0) * vec3(1.0, 0.92, 0.8) * 0.75 * smoothstep(0.0, 0.15, ndl);
  // 낮밤 경계의 붉은 빛
  float twi = exp(-pow((ndl - 0.02) / 0.1, 2.0));
  col *= mix(vec3(1.0), vec3(1.25, 0.82, 0.62), twi * 0.6);
  // 구름
  vec3 cloudCol = vec3(1.0) * (0.03 + lit * 1.05) * mix(vec3(1.0), vec3(1.2, 0.75, 0.55), twi * 0.7);
  col = mix(col, cloudCol, cloud * 0.9);
  // 밤: 도시 불빛
  vec3 night = texture2D(nightTex, vUV).rgb;
  float dark = smoothstep(0.08, -0.12, ndl);
  col += night * night * vec3(2.4, 2.0, 1.4) * dark * (1.0 - cloud * 0.75) * lights;
  // 오로라 띠가 지표·구름을 비추는 빛
  col += aurora * dark;
  // 가장자리 대기
  float fr = pow(1.0 - max(dot(n, v), 0.0), 3.0);
  col += fr * vec3(0.30, 0.55, 1.0) * smoothstep(-0.25, 0.3, ndl) * 0.7 * rim;
  gl_FragColor = vec4(col, 1.0 - ghost);
}`;

/* 대기: 한 겹 큰 껍질의 뒷면을 그리며, 시선과 지구 중심 사이 거리로 빛의 세기를 셈한다 */
Effect.ShadersStore.atmoVertexShader = `
precision highp float; attribute vec3 position; uniform mat4 world; uniform mat4 worldViewProjection; varying vec3 vP;
void main() { vP = (world * vec4(position, 1.0)).xyz; gl_Position = worldViewProjection * vec4(position, 1.0); }`;
Effect.ShadersStore.atmoFragmentShader = `
precision highp float; varying vec3 vP; uniform vec3 camPos; uniform vec3 sunDir; uniform float amt;
void main() {
  vec3 d = normalize(vP - camPos), oc = -camPos;
  float tca = max(dot(oc, d), 0.0);
  vec3 c = camPos + d * tca;
  float b = length(c);
  float hitEarth = step(b, 1.0) * step(0.0, dot(oc, d));
  float g;
  vec3 at;
  if (hitEarth > 0.5) { float th = sqrt(max(1.0 - b * b, 0.0)); at = camPos + d * (tca - th); g = 0.55 * exp(-(1.0 - b) / 0.07) * 0.5; }
  else { at = c; g = exp(-(b - 1.0) / 0.018); }
  float s = dot(normalize(at), sunDir);
  vec3 col = mix(vec3(1.0, 0.45, 0.18), vec3(0.32, 0.6, 1.0), smoothstep(-0.12, 0.25, s));
  float light = smoothstep(-0.3, 0.12, s);
  gl_FragColor = vec4(col * g * light * amt, 1.0);
}`;

Effect.ShadersStore.sunVertexShader = `
precision highp float; attribute vec3 position; attribute vec2 uv; uniform mat4 worldViewProjection; varying vec2 vUV;
void main() { vUV = uv; gl_Position = worldViewProjection * vec4(position, 1.0); }`;
Effect.ShadersStore.sunFragmentShader = `
precision highp float; varying vec2 vUV; uniform sampler2D tex; uniform float glow;
void main() {
  vec2 q = vUV - 0.5; float r = length(q);
  // 사진 영역(가운데 0.62 배)과 그 바깥 후광
  vec2 st = q / 0.62 + 0.5;
  vec3 img = texture2D(tex, st).rgb * smoothstep(0.5, 0.46, length(st - 0.5));
  vec3 halo = vec3(1.0, 0.72, 0.35) * glow * (0.35 * exp(-r * 9.0) + 0.12 * exp(-r * 3.5));
  gl_FragColor = vec4(img * 1.25 + halo, 1.0);
}`;

Effect.ShadersStore.starsVertexShader = `
precision highp float; attribute vec3 position; attribute vec4 color; uniform mat4 worldViewProjection; uniform float px; varying vec4 vC;
void main() { vC = color; gl_Position = worldViewProjection * vec4(position, 1.0); gl_PointSize = px * (0.6 + color.a * 2.2); }`;
Effect.ShadersStore.starsFragmentShader = `
precision highp float; varying vec4 vC; uniform float amt;
void main() { vec2 q = gl_PointCoord - 0.5; float a = smoothstep(0.5, 0.0, length(q)); gl_FragColor = vec4(vC.rgb * a * amt * (0.35 + vC.a), 1.0); }`;

/** 위도·경도 격자 구 (지구 고정 좌표 → Babylon 좌표로 y, z 교환) */
function sphere(name: string, scene: Scene, nu = 256, nv = 128) {
  const pos: number[] = [], nor: number[] = [], uv: number[] = [], idx: number[] = [];
  for (let j = 0; j <= nv; j++) {
    const lat = -Math.PI / 2 + (j / nv) * Math.PI;
    for (let i = 0; i <= nu; i++) {
      const lon = -Math.PI + (i / nu) * 2 * Math.PI;
      const x = Math.cos(lat) * Math.cos(lon), y = Math.cos(lat) * Math.sin(lon), z = Math.sin(lat);
      pos.push(x, z, y); nor.push(x, z, y); uv.push(i / nu, j / nv);
    }
  }
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
    const a = j * (nu + 1) + i, b = a + nu + 1;
    idx.push(a, a + 1, b, a + 1, b + 1, b);
  }
  const m = new Mesh(name, scene), vd = new VertexData();
  vd.positions = pos; vd.normals = nor; vd.uvs = uv; vd.indices = idx; vd.applyToMesh(m);
  return m;
}

export interface World {
  earth: TransformNode; earthMesh: Mesh; earthMat: ShaderMaterial; atmo: Mesh; sun: Mesh; stars: Mesh;
  setFrame(f: Frame): void;
  /** 지구 고정 좌표(위도·경도·높이 Re) → 장면 좌표 */
  site(lat: number, lon: number, h?: number): Vector3;
  tick(camPos: Vector3, tSec: number): void;
}

export function makeWorld(scene: Scene): World {
  const earth = new TransformNode("earthNode", scene);
  const earthMesh = sphere("earth", scene); earthMesh.parent = earth;
  const tex = (f: string) => { const t = new Texture(BASE + "tex/" + f, scene, false, true, Texture.TRILINEAR_SAMPLINGMODE); t.anisotropicFilteringLevel = 8; t.wrapU = Texture.WRAP_ADDRESSMODE; t.wrapV = Texture.CLAMP_ADDRESSMODE; return t; };
  const earthMat = new ShaderMaterial("earthM", scene, { vertex: "earth", fragment: "earth" }, {
    attributes: ["position", "normal", "uv"], uniforms: ["world", "worldViewProjection", "sunDir", "camPos", "cloudShift", "cloudAmt", "lights", "ghost", "aurora", "rim"], samplers: ["dayTex", "nightTex", "brcTex"],
  });
  earthMat.setTexture("dayTex", tex("earth_day_4096.jpg")); earthMat.setTexture("nightTex", tex("earth_night_4096.jpg")); earthMat.setTexture("brcTex", tex("earth_brc_4096.jpg"));
  earthMat.setVector3("sunDir", new Vector3(1, 0, 0)); earthMat.setFloat("cloudAmt", 1); earthMat.setFloat("lights", 1); earthMat.setFloat("rim", 1); earthMat.setFloat("ghost", 0); earthMat.setColor3("aurora", Color3.Black());
  earthMesh.material = earthMat;

  const atmo = sphere("atmo", scene, 96, 48); atmo.scaling.setAll(1.07); atmo.isPickable = false;
  const am = new ShaderMaterial("atmoM", scene, { vertex: "atmo", fragment: "atmo" }, { attributes: ["position"], uniforms: ["world", "worldViewProjection", "camPos", "sunDir", "amt"], needAlphaBlending: true });
  am.alphaMode = Constants.ALPHA_ADD; am.disableDepthWrite = true; am.sideOrientation = Mesh.FRONTSIDE; am.backFaceCulling = true; am.cullBackFaces = false;
  am.setVector3("sunDir", new Vector3(1, 0, 0)); am.setFloat("amt", 1);
  atmo.material = am;

  // 태양 (축척 아님: 실제로는 23 500 Re 떨어져 있고 지름 218 Re)
  const sun = Mesh.CreatePlane("sun", 26, scene); sun.position.set(170, 0, 0); sun.billboardMode = Mesh.BILLBOARDMODE_ALL; sun.isPickable = false;
  const sm = new ShaderMaterial("sunM", scene, { vertex: "sun", fragment: "sun" }, { attributes: ["position", "uv"], uniforms: ["worldViewProjection", "glow"], samplers: ["tex"], needAlphaBlending: true });
  sm.alphaMode = Constants.ALPHA_ADD; sm.disableDepthWrite = true; sm.backFaceCulling = false; sm.setTexture("tex", tex("sun_aia171.jpg")); sm.setFloat("glow", 1);
  sun.material = sm;

  // 별: 밝기 분포가 실제처럼 (어두운 별이 훨씬 많다)
  const N = 6000, sp: number[] = [], sc: number[] = [];
  let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < N; i++) {
    const u = rnd() * 2 - 1, a = rnd() * Math.PI * 2, r = Math.sqrt(1 - u * u), R = 1500;
    sp.push(R * r * Math.cos(a), R * u, R * r * Math.sin(a));
    const mag = Math.pow(rnd(), 3.2), t = rnd();
    const col = t < 0.15 ? [1, 0.8, 0.6] : t < 0.35 ? [0.75, 0.85, 1] : [1, 1, 1];
    sc.push(col[0], col[1], col[2], mag);
  }
  const stars = new Mesh("stars", scene), svd = new VertexData(); svd.positions = sp; svd.colors = sc; svd.applyToMesh(stars);
  const stm = new ShaderMaterial("starsM", scene, { vertex: "stars", fragment: "stars" }, { attributes: ["position", "color"], uniforms: ["worldViewProjection", "px", "amt"], needAlphaBlending: true });
  stm.pointsCloud = true; stm.alphaMode = Constants.ALPHA_ADD; stm.disableDepthWrite = true; stm.setFloat("px", 1.6); stm.setFloat("amt", 1);
  stars.material = stm; stars.isUnIndexed = true; stars.alwaysSelectAsActiveMesh = true; stars.isPickable = false; stars.infiniteDistance = true;

  let frame: Frame | null = null;
  const w: World = {
    earth, earthMesh, earthMat, atmo, sun, stars,
    setFrame(f) {
      frame = f;
      // 회전 Q = S M S (S: y·z 교환), Babylon 행렬은 행벡터 규약이라 전치해서 넣는다
      const S = [0, 2, 1], Q = [0, 1, 2].map(i => [0, 1, 2].map(j => f.M[S[i]][S[j]]));
      const mb = Matrix.FromValues(Q[0][0], Q[1][0], Q[2][0], 0, Q[0][1], Q[1][1], Q[2][1], 0, Q[0][2], Q[1][2], Q[2][2], 0, 0, 0, 0, 1);
      earth.rotationQuaternion = Quaternion.FromRotationMatrix(mb);
      earth.computeWorldMatrix(true);
    },
    site(lat, lon, h = 0) {
      const la = (lat * Math.PI) / 180, lo = (lon * Math.PI) / 180, r = 1 + h;
      return Vector3.TransformCoordinates(new Vector3(r * Math.cos(la) * Math.cos(lo), r * Math.sin(la), r * Math.cos(la) * Math.sin(lo)), earth.getWorldMatrix());
    },
    tick(camPos, tSec) {
      earthMat.setVector3("camPos", camPos); am.setVector3("camPos", camPos);
      earthMat.setFloat("cloudShift", frame ? 0 : tSec * 0);
    },
  };
  return w;
}
