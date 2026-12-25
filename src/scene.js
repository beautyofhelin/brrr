// The machine room: a press prints, a furnace burns, a portal moves money between chains.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { toNumber, short } from './ledger.js';

export const COLORS = { print: 0x4dff9a, in: 0x45d4ff, out: 0x45d4ff, burn: 0xff8a2a, destroy: 0xff3b5c, freeze: 0xbfe9ff, unfreeze: 0xbfe9ff };
const CSS = (c) => '#' + c.toString(16).padStart(6, '0');
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const clamp = THREE.MathUtils.clamp;
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
export const billCount = (units) => Math.round(clamp(Math.pow(toNumber(units) / 1000, 0.36) * 1.2, 1, 150));

function canvasTex(w, h, draw) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}
function drawBill(g, x, y, w, h) {
  g.fillStyle = '#e9f3ec'; g.fillRect(x, y, w, h);
  g.strokeStyle = '#5d7a69'; g.lineWidth = h * 0.06; g.strokeRect(x + h * 0.07, y + h * 0.07, w - h * 0.14, h * 0.86);
  g.lineWidth = h * 0.012;
  for (let i = 0; i < 9; i++) { g.beginPath(); g.ellipse(x + w / 2, y + h / 2, h * (0.2 + i * 0.035), h * 0.34, 0, 0, Math.PI * 2); g.stroke(); }
  g.fillStyle = '#e9f3ec'; g.beginPath(); g.arc(x + w / 2, y + h / 2, h * 0.27, 0, Math.PI * 2); g.fill();
  g.fillStyle = '#173b2a'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.font = '800 ' + h * 0.44 + 'px Bricolage, system-ui, sans-serif'; g.fillText('$', x + w / 2, y + h * 0.53);
  g.font = '700 ' + h * 0.1 + 'px Bricolage, system-ui, sans-serif';
  g.fillText('DIGITAL', x + w * 0.19, y + h * 0.5); g.fillText('DOLLAR', x + w * 0.81, y + h * 0.5);
}

function glowTex() {
  return canvasTex(128, 128, (g) => {
    const r = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    r.addColorStop(0, 'rgba(255,255,255,1)'); r.addColorStop(0.35, 'rgba(255,255,255,0.45)'); r.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = r; g.fillRect(0, 0, 128, 128);
  });
}

export function createScene(canvas, { reduced = false, quality = 'auto', onDegrade } = {}) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.98;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x05070f);
  scene.fog = new THREE.FogExp2(0x05070f, 0.011);
  const camera = new THREE.PerspectiveCamera(40, 1, 0.5, 600);

  const small = Math.min(window.innerWidth, window.innerHeight) < 600;
  let level = quality === 'auto' ? (small ? 1 : 2) : { low: 0, mid: 1, high: 2 }[quality] ?? 2;
  const fixed = quality !== 'auto';

  const glow = glowTex();
  const std = (color, extra = {}) => new THREE.MeshStandardMaterial({ color, metalness: 0.55, roughness: 0.42, ...extra });
  const lit = (color, i = 1.4) => new THREE.MeshStandardMaterial({ color: 0x0a0d14, emissive: color, emissiveIntensity: i });
  const box = (w, h, d, mat, x, y, z, parent) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat); m.position.set(x, y, z); parent.add(m); return m; };
  const sprite = (tex, color, size, x, y, z, parent, opacity = 1) => {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, color, transparent: true, opacity, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
    s.scale.set(size, size, 1); s.position.set(x, y, z); parent.add(s); return s;
  };

  // ---------- sky, floor, light ----------
  scene.add(new THREE.HemisphereLight(0x8ea6ff, 0x140c1c, 1.1));
  const sun = new THREE.DirectionalLight(0xbfd0ff, 1.5); sun.position.set(-8, 18, 14); scene.add(sun);
  const rim = new THREE.DirectionalLight(0xff5fd0, 0.7); rim.position.set(14, 6, -18); scene.add(rim);

  const floorMat = new THREE.ShaderMaterial({
    fog: false,
    transparent: true,
    depthWrite: false, // nothing lives below it, and glows must not be cut off where they meet it
    uniforms: { time: { value: 0 } },
    vertexShader: 'varying vec3 p; void main(){ p=(modelMatrix*vec4(position,1.0)).xyz; gl_Position=projectionMatrix*viewMatrix*vec4(p,1.0); }',
    fragmentShader: [
      'varying vec3 p; uniform float time;',
      'float line(float v){ float f=abs(fract(v-0.5)-0.5)/max(fwidth(v),0.0001); return 1.0-min(f,1.0); }',
      'void main(){ float d=length(p.xz);',
      ' float g=max(line(p.x/2.0),line(p.z/2.0));',
      ' float wave=smoothstep(0.9,1.0,sin(d*0.45-time*1.6));',
      ' vec3 base=mix(vec3(0.022,0.028,0.062),vec3(0.0012,0.002,0.0048),smoothstep(6.0,55.0,d));',
      ' vec3 c=base+vec3(0.05,0.11,0.26)*g*(0.45+0.9*wave)*exp(-d*0.055);',
      // Fade into the sky itself, so there is no hard edge at the horizon at any quality level.
      ' gl_FragColor=vec4(c,1.0-smoothstep(24.0,90.0,d));',
      ' #include <colorspace_fragment>',
      '}'].join('\n'),
  });
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(500, 500), floorMat);
  floor.rotation.x = -Math.PI / 2; floor.renderOrder = -10; scene.add(floor);

  // A soft band of light along the horizon.
  const horizon = new THREE.Mesh(new THREE.CylinderGeometry(160, 160, 100, 48, 1, true), new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.BackSide, blending: THREE.AdditiveBlending,
    vertexShader: 'varying float h; void main(){ h=position.y+14.0; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
    fragmentShader: 'varying float h; void main(){ float a=exp(-abs(h)/(h<0.0?5.0:13.0)); gl_FragColor=vec4(vec3(0.028,0.03,0.085)*a,1.0); }',
  }));
  horizon.position.y = 14; horizon.renderOrder = -9; scene.add(horizon);

  const starGeo = new THREE.BufferGeometry();
  const stars = new Float32Array(900 * 3);
  let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 900; i++) { const a = rnd() * Math.PI * 2, h = 4 + rnd() * 90; stars.set([Math.cos(a) * 170, h, Math.sin(a) * 170], i * 3); }
  starGeo.setAttribute('position', new THREE.BufferAttribute(stars, 3));
  scene.add(new THREE.Points(starGeo, new THREE.PointsMaterial({ color: 0x9fb6ff, size: 1.4, sizeAttenuation: false, fog: false, transparent: true, opacity: 0.7 })));

  const pool = (color, size, parent, opacity) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(size, size), new THREE.MeshBasicMaterial({ map: glow, color, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false }));
    m.rotation.x = -Math.PI / 2; m.position.y = 0.03; parent.add(m); return m;
  };

  // ---------- the press ----------
  const press = new THREE.Group(); press.userData.pick = { type: 'machine', kind: 'print' }; scene.add(press);
  const steel = std(0x39435c), dark = std(0x171c2b), brass = std(0xd6a84a, { metalness: 0.9, roughness: 0.28 });
  box(8, 0.5, 4, dark, 0, 0.25, 0, press);
  box(6.6, 1.3, 3.2, steel, 0, 1.15, -0.2, press);
  box(6.4, 0.09, 0.09, lit(COLORS.print, 2.2), 0, 1.5, 1.44, press);
  box(6.4, 0.09, 0.09, lit(COLORS.print, 1.2), 0, 0.55, 2.02, press);
  for (const x of [-3.35, 3.35]) {
    box(0.75, 3.7, 2.5, steel, x, 3.3, -0.3, press);
    box(0.09, 3.3, 0.09, lit(COLORS.print, 1.8), x, 3.3, 0.98, press);
    box(0.95, 0.3, 2.7, brass, x, 5.25, -0.3, press);
  }
  box(7.45, 0.55, 2.0, dark, 0, 5.65, -0.5, press);
  const rollerTex = canvasTex(256, 64, (g, w2, h2) => {
    g.fillStyle = '#8b96b5'; g.fillRect(0, 0, w2, h2);
    for (let i = 0; i < 8; i++) { g.fillStyle = '#39425e'; g.fillRect(i * 32, 0, 9, h2); g.fillStyle = '#c8d2ee'; g.fillRect(i * 32 + 9, 0, 3, h2); }
  });
  rollerTex.wrapS = rollerTex.wrapT = THREE.RepeatWrapping;
  const rollers = [2.55, 3.95].map((y, i) => {
    const g = new THREE.Group(); g.position.set(0, y, 0); press.add(g);
    const r = new THREE.Mesh(new THREE.CylinderGeometry(0.66, 0.66, 5.9, 28), std(0xffffff, { map: rollerTex, metalness: 0.8, roughness: 0.3 }));
    r.rotation.z = Math.PI / 2; g.add(r);
    for (const x of [-3.78, 3.78]) {
      const gear = new THREE.Mesh(new THREE.TorusGeometry(0.55, 0.14, 8, 10), brass); gear.position.x = x; gear.rotation.y = Math.PI / 2; g.add(gear);
      box(0.12, 1.1, 0.12, brass, x, 0, 0, g); box(0.12, 0.12, 1.1, brass, x, 0, 0, g);
    }
    g.userData.dir = i ? 1 : -1;
    return g;
  });
  const sheetTex = canvasTex(512, 512, (g, w2, h2) => {
    for (let y = 0; y < 4; y++) for (let x = 0; x < 2; x++) drawBill(g, x * w2 / 2 + 4, y * h2 / 4 + 4, w2 / 2 - 8, h2 / 4 - 8);
  });
  sheetTex.wrapS = sheetTex.wrapT = THREE.RepeatWrapping; sheetTex.repeat.set(2, 1);
  const curve = new THREE.CatmullRomCurve3([V(0, 3.25, 0.1), V(0, 3.0, 1.1), V(0, 1.9, 1.75), V(0, 1.0, 2.5), V(0, 0.55, 3.3)]);
  const sheetGeo = new THREE.PlaneGeometry(5.4, 1, 1, 30);
  {
    const p = sheetGeo.attributes.position;
    for (let i = 0; i < p.count; i++) { const t = 0.5 - p.getY(i); const c = curve.getPoint(clamp(t, 0, 1)); p.setXYZ(i, p.getX(i), c.y, c.z); }
    sheetGeo.computeVertexNormals();
  }
  press.add(new THREE.Mesh(sheetGeo, new THREE.MeshStandardMaterial({ map: sheetTex, emissive: 0x3fae72, emissiveMap: sheetTex, emissiveIntensity: 0.16, color: 0xcfd8d2, side: THREE.DoubleSide, roughness: 0.8 })));
  const siren = new THREE.Group(); siren.position.set(0, 6.2, -0.5); press.add(siren);
  const dome = new THREE.Mesh(new THREE.SphereGeometry(0.34, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2), lit(COLORS.print, 1.5)); dome.position.y = -0.27; siren.add(dome);
  const beams = new THREE.Group(); siren.add(beams);
  for (const s of [-1, 1]) {
    // Brightest at the lamp, gone before the far end, and soft where the cone turns away: a light, not a solid.
    const cone = new THREE.Mesh(new THREE.ConeGeometry(0.9, 6, 32, 1, true), new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: { color: { value: new THREE.Color(COLORS.print) }, strength: { value: 0 } },
      vertexShader: 'varying float k; varying vec3 n; varying vec3 v; void main(){ k=clamp(position.y/6.0+0.5,0.0,1.0); vec4 p=modelViewMatrix*vec4(position,1.0); n=normalize(normalMatrix*normal); v=-p.xyz; gl_Position=projectionMatrix*p; }',
      fragmentShader: 'uniform vec3 color; uniform float strength; varying float k; varying vec3 n; varying vec3 v; void main(){ float face=abs(dot(normalize(n),normalize(v))); gl_FragColor=vec4(color, strength*pow(k,1.4)*face*face);\n#include <colorspace_fragment>\n}',
    }));
    cone.rotation.z = s * Math.PI / 2; cone.position.x = s * 3; beams.add(cone);
  }
  const pressLight = new THREE.PointLight(COLORS.print, 12, 18, 1.8); pressLight.position.set(0, 2.5, 4); press.add(pressLight);
  pool(COLORS.print, 15, press, 0.12);

  // ---------- the furnace ----------
  const furnace = new THREE.Group(); furnace.userData.pick = { type: 'machine', kind: 'burn' }; scene.add(furnace);
  const brickTex = canvasTex(256, 256, (g) => {
    g.fillStyle = '#1b0d0b'; g.fillRect(0, 0, 256, 256);
    for (let r = 0; r < 12; r++) for (let c = -1; c < 6; c++) { g.fillStyle = ['#5a2a1e', '#6a3122', '#4c221b'][(r * 7 + c * 3 + 9) % 3]; g.fillRect(c * 48 + (r % 2) * 24 + 2, r * 22 + 2, 44, 18); }
  });
  const brick = std(0xffffff, { map: brickTex, metalness: 0.1, roughness: 0.9 });
  box(3.9, 3.4, 2.8, brick, 0, 1.7, 0, furnace);
  box(4.3, 0.35, 3.2, dark, 0, 3.55, 0, furnace);
  box(1.1, 2.6, 1.1, brick, 0.9, 5.0, -0.5, furnace);
  box(1.35, 0.22, 1.35, dark, 0.9, 6.4, -0.5, furnace);
  const mouthShape = new THREE.Shape();
  mouthShape.moveTo(-1.15, 0); mouthShape.lineTo(-1.15, 1.25); mouthShape.absarc(0, 1.25, 1.15, Math.PI, 0, true); mouthShape.lineTo(1.15, 0); mouthShape.closePath();
  const mouth = new THREE.Mesh(new THREE.ShapeGeometry(mouthShape, 24), new THREE.MeshBasicMaterial({ color: 0x8c2a05 }));
  mouth.position.set(0, 0.35, 1.41); furnace.add(mouth);
  const frame = new THREE.Mesh(new THREE.TorusGeometry(1.2, 0.11, 8, 30, Math.PI), lit(COLORS.burn, 1.6)); frame.position.set(0, 1.6, 1.45); furnace.add(frame);
  for (const x of [-1.2, 1.2]) box(0.22, 1.3, 0.14, lit(COLORS.burn, 1.6), x, 0.98, 1.45, furnace);
  for (let i = -2; i <= 2; i++) box(0.07, 0.95, 0.07, dark, i * 0.42, 0.8, 1.52, furnace);
  const flames = [];
  for (let i = 0; i < 46; i++) flames.push(sprite(glow, 0xff7a1e, 0.8, 0, 0, 1.6, furnace, 0.8));
  const smoke = [];
  for (let i = 0; i < 14; i++) smoke.push(sprite(glow, 0x6a4a5e, 1, 0.9, 7, -0.5, furnace, 0.25));
  const fireLight = new THREE.PointLight(0xff7020, 40, 20, 1.8); fireLight.position.set(0, 1.6, 3); furnace.add(fireLight);
  const firePool = pool(0xff6a10, 10, furnace, 0.28); firePool.position.z = 2;

  // ---------- the portal ----------
  const portal = new THREE.Group(); portal.userData.pick = { type: 'machine', kind: 'in' }; scene.add(portal);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(2.25, 0.2, 14, 60), lit(COLORS.in, 1.8)); ring.position.y = 2.75; portal.add(ring);
  const ring2 = new THREE.Mesh(new THREE.TorusGeometry(2.62, 0.07, 8, 8), brass); ring2.position.y = 2.75; portal.add(ring2);
  const swirlMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
    uniforms: { time: { value: 0 } },
    vertexShader: 'varying vec2 u; void main(){ u=uv*2.0-1.0; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
    fragmentShader: 'varying vec2 u; uniform float time; void main(){ float r=length(u); float a=atan(u.y,u.x); float s=sin(a*3.0+r*11.0-time*3.0)*0.5+0.5; float s2=sin(a*5.0-r*7.0+time*2.0)*0.5+0.5; vec3 c=mix(vec3(0.02,0.1,0.35),vec3(0.2,0.8,1.0),s*s2); float al=smoothstep(1.0,0.86,r)*(0.35+0.65*s); gl_FragColor=vec4(c*al*1.2+vec3(0.6,0.9,1.0)*pow(max(0.0,1.0-r),3.0)*0.5,al); }',
  });
  const disc = new THREE.Mesh(new THREE.CircleGeometry(2.18, 60), swirlMat); disc.position.y = 2.75; portal.add(disc);
  box(3.2, 0.45, 1.3, dark, 0, 0.22, 0, portal);
  box(2.9, 0.08, 0.08, lit(COLORS.in, 1.5), 0, 0.46, 0.67, portal);
  const portalLight = new THREE.PointLight(COLORS.in, 30, 18, 1.8); portalLight.position.set(0, 2.7, 2); portal.add(portalLight);
  pool(COLORS.in, 10, portal, 0.2);

  // Without the bloom pass, plain glow sprites stand in for it.
  const halos = [
    sprite(glow, COLORS.print, 17, 0, 3.6, -2.4, press, 0.5),
    sprite(glow, COLORS.burn, 12, 0, 2.6, -1.8, furnace, 0.6),
    sprite(glow, COLORS.in, 11, 0, 2.75, -0.8, portal, 0.65),
  ];

  // Unseen solid boxes, so a tap between the rollers or beside the chimney still counts.
  const unseen = new THREE.MeshBasicMaterial({ visible: false });
  box(7.6, 5.9, 2.8, unseen, 0, 2.95, 0, press);
  box(4.3, 3.8, 3.1, unseen, 0, 1.9, 0.05, furnace);
  box(4.8, 5.3, 0.9, unseen, 0, 2.65, 0, portal);

  // ---------- signs ----------
  function makeSign(title, color, parent, y) {
    const c = document.createElement('canvas'); c.width = 640; c.height = 232;
    const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, depthTest: false, fog: false, toneMapped: false }));
    s.position.y = y; s.renderOrder = 5; parent.add(s);
    let shown;
    return {
      sprite: s,
      set(line) {
        if (line === shown) return; shown = line;
        const g = c.getContext('2d'); g.clearRect(0, 0, 640, 232);
        g.textAlign = 'center'; g.textBaseline = 'middle';
        g.shadowColor = CSS(color); g.shadowBlur = 24; g.fillStyle = CSS(color);
        g.font = '800 104px Bricolage, system-ui, sans-serif'; g.fillText(title, 320, 74, 620);
        g.shadowColor = '#000'; g.shadowBlur = 14; g.fillStyle = '#ffffff';
        g.font = '700 60px Bricolage, system-ui, sans-serif'; g.fillText(line, 320, 176, 620);
        tex.needsUpdate = true;
      },
    };
  }
  const signs = {
    press: makeSign('PRINT', COLORS.print, press, 7.9),
    furnace: makeSign('BURN', COLORS.burn, furnace, 8.0),
    portal: makeSign('BRIDGE', COLORS.in, portal, 6.7),
  };

  // ---------- the money ----------
  const CAP = 1500;
  const billTex = canvasTex(256, 128, (g, w2, h2) => drawBill(g, 0, 0, w2, h2));
  const sideMat = new THREE.MeshBasicMaterial({ color: 0x4d6b5c });
  const faceMat = new THREE.MeshBasicMaterial({ map: billTex });
  const bills = new THREE.InstancedMesh(new THREE.BoxGeometry(0.92, 0.075, 0.46), [sideMat, sideMat, faceMat, faceMat, sideMat, sideMat], CAP);
  bills.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  bills.frustumCulled = false;
  scene.add(bills);
  const dummy = new THREE.Object3D(), tint = new THREE.Color();
  const zero = new THREE.Matrix4().makeScale(0, 0, 0);
  for (let i = 0; i < CAP; i++) { bills.setMatrixAt(i, zero); bills.setColorAt(i, tint.set(0xffffff)); }
  const slotMove = new Array(CAP).fill(null);
  const free = Array.from({ length: CAP }, (_, i) => CAP - 1 - i);
  const flying = new Map(); // slot -> flight
  let stacks = [], layout = 'wide';
  const STACK_MAX = 18;
  const limit = () => (level === 0 ? 650 : CAP);

  const spots = () => {
    const cols = layout === 'wide' ? 8 : 4, rows = layout === 'wide' ? 4 : 7;
    const out = [];
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) out.push(V((c - (cols - 1) / 2) * 1.14, 0.04, (layout === 'wide' ? 4.4 : 3.6) + r * 0.72));
    return out;
  };
  let grid = spots();
  stacks = grid.map(() => []);
  const restPos = (stack, h) => V(grid[stack].x + Math.sin(stack * 12.9 + h * 4.1) * 0.035, 0.04 + h * 0.082, grid[stack].z + Math.cos(stack * 7.7 + h * 2.3) * 0.03);

  function place(slot, pos, ry = 0, rx = 0, s = 1) {
    dummy.position.copy(pos); dummy.rotation.set(rx, ry, 0); dummy.scale.setScalar(s); dummy.updateMatrix();
    bills.setMatrixAt(slot, dummy.matrix); bills.instanceMatrix.needsUpdate = true;
  }
  function paint(slot, color, amount = 0.55) {
    bills.setColorAt(slot, tint.set(0xffffff).lerp(new THREE.Color(color), amount));
    bills.instanceColor.needsUpdate = true;
  }
  function takeSlot() {
    if (free.length && CAP - free.length < limit()) return free.pop();
    let tallest = -1;
    for (let i = 0; i < stacks.length; i++) if (stacks[i].length && (tallest < 0 || stacks[i].length > stacks[tallest].length)) tallest = i;
    if (tallest < 0) return free.length ? free.pop() : -1;
    return stacks[tallest].pop();
  }
  function release(slot) { bills.setMatrixAt(slot, zero); bills.instanceMatrix.needsUpdate = true; slotMove[slot] = null; flying.delete(slot); free.push(slot); }
  const tallness = (i) => STACK_MAX - ((i * 7919) % 11);
  function pickStack() {
    let best = 0, score = 1e9;
    // Front rows fill lower so the piles behind stay visible.
    const cols = layout === 'wide' ? 8 : 4;
    for (let k = 0; k < 6; k++) {
      const i = Math.floor(Math.random() * stacks.length);
      const s = stacks[i].length + Math.floor(i / cols) * 2.2;
      if (s < score && stacks[i].length < tallness(i)) { score = s; best = i; }
    }
    if (stacks[best].length >= tallness(best)) release(stacks[best].shift()), restack(best);
    return best;
  }
  function restack(i) { stacks[i].forEach((slot, h) => { if (!flying.has(slot)) place(slot, restPos(i, h)); }); }

  const world = (group, x, y, z) => group.localToWorld(V(x, y, z));
  const spread = () => Math.random() - 0.5;
  function sourceOf(kind) {
    if (kind === 'print') return world(press, spread() * 4.6, 1.5, 2.3);
    if (kind === 'in') return world(portal, spread() * 1.6, 2.75 + spread() * 1.6, 0.2);
    return V(spread() * 3, 0.6, 5);
  }
  const sinkOf = (kind) => (kind === 'out' ? world(portal, spread() * 1.2, 2.75 + spread() * 1.2, 0) : world(furnace, spread() * 1.4, 1.2 + spread() * 0.8, 1.3));

  function addBill(move, delay, quick) {
    const slot = takeSlot(); if (slot < 0) return;
    const i = pickStack(), h = stacks[i].length;
    stacks[i].push(slot); slotMove[slot] = move;
    paint(slot, COLORS[move.kind]);
    const to = restPos(i, h);
    if (quick) return place(slot, to);
    const from = sourceOf(move.kind);
    const mid = from.clone().lerp(to, 0.45); mid.y += 2.2 + Math.random() * 2.4;
    bills.setMatrixAt(slot, zero);
    flying.set(slot, { from, mid, to, start: clock + delay, dur: 0.95 + Math.random() * 0.4, end: 'rest', spin: spread() * 7 });
  }
  function removeBill(move, delay, quick) {
    let i = -1;
    for (let k = 0; k < stacks.length; k++) { const top = stacks[k][stacks[k].length - 1]; if (top !== undefined && !flying.has(top) && (i < 0 || stacks[k].length + Math.random() * 2 > stacks[i].length + 1)) i = k; }
    let slot, from;
    if (i >= 0) { from = restPos(i, stacks[i].length - 1); slot = stacks[i].pop(); }
    else { if (quick) return; slot = takeSlot(); if (slot < 0) return; from = sourceOf(move.kind); }
    if (quick) return release(slot);
    slotMove[slot] = move;
    paint(slot, COLORS[move.kind], 0.8);
    const to = sinkOf(move.kind);
    const mid = from.clone().lerp(to, 0.5); mid.y += 3 + Math.random() * 2;
    place(slot, from);
    flying.set(slot, { from, mid, to, start: clock + delay, dur: 1.0 + Math.random() * 0.4, end: 'vanish', spin: spread() * 9, ember: move.kind !== 'out' });
  }

  // ---------- big-event effects ----------
  const effects = [];
  function shockwave(pos, color) {
    const m = new THREE.Mesh(new THREE.RingGeometry(0.92, 1, 64), new THREE.MeshBasicMaterial({ color, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
    m.rotation.x = -Math.PI / 2; m.position.set(pos.x, 0.08, pos.z); scene.add(m);
    effects.push({ t: 0, life: 1.6, tick: (k) => { m.scale.setScalar(1 + k * 15); m.material.opacity = 0.9 * (1 - k); }, done: () => { scene.remove(m); m.geometry.dispose(); m.material.dispose(); } });
  }
  function floatText(text, color, pos, big) {
    // One price tag per machine at a time, or they pile up into mush.
    if (effects.some((e) => e.text === color && e.t < e.life * 0.75)) return;
    const tex = canvasTex(768, 160, (g) => {
      g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = '800 108px Bricolage, system-ui, sans-serif';
      g.lineWidth = 14; g.strokeStyle = 'rgba(2,4,10,0.85)'; g.strokeText(text, 384, 84, 750);
      g.fillStyle = CSS(color); g.fillText(text, 384, 84, 750);
    });
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, depthTest: false, fog: false, toneMapped: false }));
    s.renderOrder = 8; scene.add(s);
    const tall = layout === 'tall';
    const w2 = (big ? 7 : 4.4) * (tall ? 0.68 : 1);
    // On narrow screens keep the tag inside the frame and under the signs.
    const x = tall ? pos.x * 0.45 : pos.x + spread() * 1.6, y = tall ? Math.min(pos.y, 1.9) : pos.y;
    effects.push({ text: color, t: 0, life: big ? 2.6 : 1.8, tick: (k) => { s.position.set(x, y + k * (tall ? 1.3 : 2.2), pos.z + 2.2); const pop = Math.min(1, k * 7); s.scale.set(w2 * pop, w2 * pop * 160 / 768, 1); keepInFrame(s.position, w2 / 2); s.material.opacity = k < 0.7 ? 1 : (1 - k) / 0.3; }, done: () => { scene.remove(s); tex.dispose(); s.material.dispose(); } });
  }
  // Slide a tag sideways when it would run past either edge of the screen.
  const onScreen = V(0, 0, 0);
  function keepInFrame(at, half) {
    onScreen.copy(at).applyMatrix4(camera.matrixWorldInverse);
    const reach = half / (-onScreen.z * Math.tan(camera.fov * Math.PI / 360) * camera.aspect);
    onScreen.copy(at).project(camera);
    const limit = Math.max(0, 0.96 - reach);
    if (Math.abs(onScreen.x) <= limit) return;
    onScreen.x = Math.sign(onScreen.x) * limit;
    at.copy(onScreen.unproject(camera));
  }
  const ices = [];
  // Tall screens keep the cubes small and near the middle so they never sit over the furnace.
  const iceSpot = (i) => (layout === 'wide' ? [5.6 + (i % 2) * 1.05, 4.6 + Math.floor(i / 2) * 1.05, 1] : [2.55 + (i % 2) * 0.7, 6.7 + Math.floor(i / 2) * 0.72, 0.62]);
  const iceMat = new THREE.MeshStandardMaterial({ color: 0xcdefff, emissive: 0x2a6f9a, emissiveIntensity: 0.7, transparent: true, opacity: 0.55, roughness: 0.1, metalness: 0.2 });
  function iceCube(move, quick) {
    if (ices.length >= 6) { const old = ices.shift(); scene.remove(old); old.geometry.dispose(); }
    const m = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.95, 0.95), iceMat);
    const i = ices.length;
    const [x, z, size] = iceSpot(i);
    m.scale.setScalar(size);
    const frozen = new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.06, 0.34), faceMat); frozen.rotation.set(0.5, 0.4, 0.5); m.add(frozen);
    m.add(new THREE.LineSegments(new THREE.EdgesGeometry(m.geometry), new THREE.LineBasicMaterial({ color: 0xbfe9ff })));
    m.userData = { pick: { type: 'move', move }, y: 0.5 * size };
    m.position.set(x, quick ? 0.5 * size : 9, z); m.rotation.y = i * 0.5; scene.add(m); ices.push(m);
  }

  let heat = 0, printing = 0, warp = 0, shake = 0, alarm = 0, punch = 0, punchAt = V(0, 0, 0);

  function fire(move, { quick = false, scale = 1, loud = true } = {}) {
    quick = quick || reduced;
    if (move.kind === 'freeze' || move.kind === 'unfreeze') {
      if (move.kind === 'freeze') { iceCube(move, quick); if (!quick && loud) floatText('FROZEN', COLORS.freeze, V(ices[ices.length - 1].position.x, 1.5, ices[ices.length - 1].position.z - 2), false); }
      return;
    }
    const n = Math.max(1, Math.round(billCount(move.amount) * scale * (level === 0 ? 0.5 : 1)));
    const adds = move.kind === 'print' || move.kind === 'in';
    const span = Math.min(1.4, n * 0.02);
    for (let i = 0; i < n; i++) (adds ? addBill : removeBill)(move, (i / n) * span, quick);
    if (quick) return;
    if (move.kind === 'print') printing = Math.min(3, printing + 0.6 + n / 40);
    if (move.kind === 'burn' || move.kind === 'destroy') heat = Math.min(2.2, heat + 0.35 + n / 50);
    if (move.kind === 'in' || move.kind === 'out') warp = Math.min(2.5, warp + 0.3 + n / 60);
    const value = toNumber(move.amount);
    if (loud && value >= 1e6) {
      const g = adds ? (move.kind === 'print' ? press : portal) : (move.kind === 'out' ? portal : furnace);
      const at = world(g, 0, move.kind === 'print' ? 3.4 : 2.4, 0);
      const sign = adds ? '+' : '−';
      floatText(sign + short(move.amount) + ' ' + move.token, COLORS[move.kind], at, value >= 2e7);
      if (value >= 1e7) { shockwave(at, COLORS[move.kind]); shake = Math.min(1, shake + Math.min(0.8, value / 2e8)); }
      if (value >= 2e7) { if (move.kind === 'print') alarm = 3.2; punch = 1; punchAt = at; }
    }
  }

  // Lay out a standing pile without animation (first paint and reduced motion).
  function setPile(moves) {
    for (let s = 0; s < CAP; s++) if (slotMove[s]) release(s);
    stacks = grid.map(() => []);
    for (const m of moves) fire(m, { quick: true });
    render();
  }

  // ---------- 24 hour skyline ----------
  const sky = new THREE.Group(); scene.add(sky);
  const towerGeo = new THREE.BoxGeometry(1, 1, 1); towerGeo.translate(0, 0.5, 0);
  const winTex = canvasTex(64, 128, (g) => {
    g.fillStyle = '#56607a'; g.fillRect(0, 0, 64, 128);
    for (let y = 4; y < 128; y += 9) for (let x = 5; x < 64; x += 13) { g.fillStyle = (x * 7 + y * 3) % 5 < 2 ? '#ffffff' : '#8f9bc0'; g.fillRect(x, y, 7, 4); }
  });
  const upMesh = new THREE.InstancedMesh(towerGeo, new THREE.MeshBasicMaterial({ color: 0x1f9e63, map: winTex }), 24);
  const downMesh = new THREE.InstancedMesh(towerGeo, new THREE.MeshBasicMaterial({ color: 0xb8561c, map: winTex }), 24);
  upMesh.userData.pick = { type: 'hour' }; downMesh.userData.pick = { type: 'hour' };
  upMesh.frustumCulled = downMesh.frustumCulled = false;
  sky.add(upMesh, downMesh);
  const skyLabel = (() => {
    const tex = canvasTex(1024, 96, (g) => {
      g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = '700 54px Bricolage, system-ui, sans-serif'; g.fillStyle = '#9fb0da';
      g.fillText('24 HOURS  ·  GREEN IN, ORANGE OUT', 512, 50, 1000);
    });
    const m = new THREE.Mesh(new THREE.PlaneGeometry(16, 1.5), new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false }));
    m.rotation.x = -Math.PI / 2; m.position.set(0, 0.06, 2.4); sky.add(m); return m;
  })();
  let towers = Array.from({ length: 24 }, () => ({ up: 0, down: 0, u: 0, d: 0 }));
  function drawSky() {
    const wide = layout === 'wide', step = wide ? 1.5 : 0.66;
    towers.forEach((t, i) => {
      const x = (i - 11.5) * step, z = -Math.pow((i - 11.5) / 11.5, 2) * (wide ? -3 : -1);
      dummy.rotation.set(0, 0, 0);
      dummy.position.set(x - step * 0.2, 0, z); dummy.scale.set(step * 0.36, Math.max(0.05, t.u), step * 0.36); dummy.updateMatrix(); upMesh.setMatrixAt(i, dummy.matrix);
      dummy.position.set(x + step * 0.2, 0, z); dummy.scale.set(step * 0.36, Math.max(0.05, t.d), step * 0.36); dummy.updateMatrix(); downMesh.setMatrixAt(i, dummy.matrix);
    });
    upMesh.instanceMatrix.needsUpdate = downMesh.instanceMatrix.needsUpdate = true;
    upMesh.computeBoundingSphere(); downMesh.computeBoundingSphere();
  }
  function setSkyline(buckets, instant) {
    const max = buckets.reduce((m, b) => Math.max(m, toNumber(b.up), toNumber(b.down)), 1);
    buckets.forEach((b, i) => {
      towers[i].up = Math.sqrt(toNumber(b.up) / max) * 9; towers[i].down = Math.sqrt(toNumber(b.down) / max) * 9;
      if (instant || reduced) { towers[i].u = towers[i].up; towers[i].d = towers[i].down; }
    });
    drawSky();
  }

  // ---------- camera ----------
  const view = { w: 1, h: 1, top: 0, bottom: 0, dist: 30, azim: 0, elev: 0.28, target: V(0, 3, 0), baseElev: 0.28 };
  let userAz = 0, userEl = 0, zoom = 1, intro = null;
  function arrange() {
    const wide = view.w > view.h * 1.05;
    const next = wide ? 'wide' : 'tall';
    const changed = next !== layout; layout = next;
    if (wide) {
      press.position.set(0, 0, -2.2); press.scale.setScalar(1);
      portal.position.set(-9, 0, 0.8); portal.rotation.y = 0.45; portal.scale.setScalar(1);
      furnace.position.set(9, 0, 0.4); furnace.rotation.y = -0.45; furnace.scale.setScalar(1);
      sky.position.set(0, 0, -17); skyLabel.position.z = 3.4; skyLabel.visible = false;
      signs.press.sprite.position.y = 8.0;
      signs.furnace.sprite.position.set(0, 8, 0);
      signs.portal.sprite.position.set(0, 6.7, 0);
    } else {
      press.position.set(0, 0, -3.6); press.scale.setScalar(0.92);
      portal.position.set(-4.05, 0, 3.4); portal.rotation.y = 0.5; portal.scale.setScalar(0.76);
      furnace.position.set(4.05, 0, 3.2); furnace.rotation.y = -0.5; furnace.scale.setScalar(0.76);
      sky.position.set(0, 0, -13); skyLabel.visible = false;
      signs.press.sprite.position.y = 8.3;
      // The side machines are turned inwards here, so their signs step outwards to stay off the press.
      const nudge = (sign, group, y, out) => sign.sprite.position.copy(out.applyAxisAngle(V(0, 1, 0), -group.rotation.y).divideScalar(group.scale.x)).add(V(0, y, 0));
      nudge(signs.furnace, furnace, 8, V(0.5, 0.2, -0.5));
      nudge(signs.portal, portal, 6.7, V(-0.55, -0.6, -1));
    }
    for (const s of Object.values(signs)) s.sprite.scale.set(5.6, 2.03, 1);
    // Its two totals make the widest line; a little smaller, it clears both the screen edge and the press on a phone.
    if (!wide) signs.portal.sprite.scale.multiplyScalar(0.8);
    scene.updateMatrixWorld(true);
    if (changed) {
      const keep = slotMove.map((m, s) => m).filter(Boolean);
      const uniq = [...new Set(keep)];
      grid = spots();
      for (let s = 0; s < CAP; s++) if (slotMove[s]) release(s);
      stacks = grid.map(() => []);
      for (const m of uniq) if (m.kind === 'print' || m.kind === 'in') fire(m, { quick: true });
      ices.forEach((c, i) => { const [x, z, size] = iceSpot(i); c.scale.setScalar(size); c.userData.y = 0.5 * size; c.position.set(x, 0.5 * size, z); });
    }
    drawSky();
  }
  function keyPoints() {
    return layout === 'wide'
      ? [V(-12, 0, 1.5), V(12, 0, 1), V(-9, 7.7, 0.8), V(9, 9, 0.4), V(0, 9.2, -2.2), V(-4.6, 0, 7.6), V(4.6, 0, 7.6)]
      : [V(-5.9, 0.4, 3.6), V(5.9, 0.4, 3.4), V(-4.1, 6, 3.4), V(4.1, 7, 3.2), V(0, 9, -3.6), V(-2.4, 0, 8.2), V(2.4, 0, 8.2)];
  }
  const probe = new THREE.PerspectiveCamera();
  function fit() {
    const free = Math.max(160, view.h - view.top - view.bottom);
    view.baseElev = layout === 'wide' ? 0.27 : clamp(0.3 + (free / view.w - 1) * 0.5, 0.3, 0.72);
    view.target.set(0, 2.8, layout === 'wide' ? 0 : 0.6);
    const dirv = V(0, Math.sin(view.baseElev), Math.cos(view.baseElev));
    probe.fov = camera.fov; probe.aspect = view.w / view.h; probe.near = 0.5; probe.far = 800;
    probe.setViewOffset(view.w, view.h, 0, (view.bottom - view.top) / 2, view.w, view.h);
    const inside = (d, ty) => {
      view.target.y = ty;
      probe.position.copy(view.target).addScaledVector(dirv, d); probe.lookAt(view.target); probe.updateMatrixWorld(); probe.updateProjectionMatrix();
      let lo = 1e9, hi = -1e9, wx = 0;
      for (const p of keyPoints()) { const q = p.clone().project(probe); const py = (1 - q.y) / 2 * view.h; lo = Math.min(lo, py); hi = Math.max(hi, py); wx = Math.max(wx, Math.abs(q.x)); }
      return { ok: wx <= 0.97 && hi - lo <= free * 0.98, lo, hi };
    };
    let a = 6, b = 260;
    for (let i = 0; i < 30; i++) { const m = (a + b) / 2; if (inside(m, 2.8).ok) b = m; else a = m; }
    view.dist = b;
    // Centre what was fitted inside the space the panels leave free.
    for (let i = 0; i < 8; i++) {
      const r = inside(view.dist, view.target.y);
      const off = (r.lo + r.hi) / 2 - (view.top + free / 2);
      view.target.y -= off / view.h * 2 * view.dist * Math.tan(camera.fov * Math.PI / 360) * 0.9;
    }
  }
  function aim(time) {
    let d = view.dist * zoom, az = userAz, el = view.baseElev + userEl;
    const tgt = view.target.clone();
    // A phone has no spare width, so there the camera barely sways and never leans towards a big event.
    const roomy = layout === 'wide';
    if (!reduced) { az += Math.sin(time * 0.11) * (roomy ? 0.09 : 0.015); el += Math.sin(time * 0.073) * 0.02; }
    if (intro) {
      const k = ease(clamp((performance.now() - intro.start) / intro.dur, 0, 1));
      const near = layout === 'wide' ? 0.52 : 0.74;
      d = THREE.MathUtils.lerp(d * near, d, k); az += (1 - k) * (layout === 'wide' ? -0.55 : -0.3); el = THREE.MathUtils.lerp(layout === 'wide' ? 0.12 : 0.24, el, k);
      for (const s of Object.values(signs)) s.sprite.material.opacity = layout === 'wide' ? clamp((k - 0.55) * 2.4, 0, 1) : clamp((k - 0.9) * 10, 0, 1);
      tgt.lerp(V(press.position.x, 3.2, press.position.z + 1), 1 - k);
      if (k >= 1) { intro = null; for (const s of Object.values(signs)) s.sprite.material.opacity = 1; }
    }
    if (punch > 0 && !intro && roomy) { d *= 1 - punch * 0.07; tgt.lerp(punchAt, punch * 0.14); }
    camera.position.set(tgt.x + d * Math.sin(az) * Math.cos(el), tgt.y + d * Math.sin(el), tgt.z + d * Math.cos(az) * Math.cos(el));
    if (shake > 0) camera.position.add(V(spread(), spread(), spread()).multiplyScalar(shake * (roomy ? 0.35 : 0.08)));
    camera.lookAt(tgt);
  }

  // ---------- rendering ----------
  let composer = null, bloom = null;
  function setup() {
    const dpr = window.devicePixelRatio || 1;
    renderer.setPixelRatio(level === 2 ? Math.min(dpr, 1.6) : level === 1 ? Math.min(dpr, 1.5) : 1);
    renderer.setSize(view.w, view.h, false);
    if (level === 2) {
      if (!composer) {
        composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 }));
        composer.addPass(new RenderPass(scene, camera));
        bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.42, 0.42, 0.9);
        composer.addPass(bloom); composer.addPass(new OutputPass());
      }
      composer.setPixelRatio(renderer.getPixelRatio()); composer.setSize(view.w, view.h);
    } else if (composer) { composer.renderTarget1.dispose(); composer.renderTarget2.dispose(); bloom.dispose(); composer = bloom = null; }
    for (const h of halos) h.visible = level < 2;
    renderer.toneMappingExposure = level < 2 ? 1.12 : 0.98;
    camera.aspect = view.w / view.h;
    camera.setViewOffset(view.w, view.h, 0, (view.bottom - view.top) / 2, view.w, view.h);
    camera.updateProjectionMatrix();
  }
  function resize(w2, h2, top, bottom) {
    Object.assign(view, { w: Math.max(1, w2), h: Math.max(1, h2), top, bottom });
    arrange(); setup(); fit(); render();
  }

  let clock = 0, last = 0, running = false, raf = 0, frames = 0, spent = 0, fps = 0, warmup = 3;
  function step(dt) {
    clock += dt;
    floorMat.uniforms.time.value = reduced ? 0 : clock;
    swirlMat.uniforms.time.value = reduced ? 0 : clock * (1 + warp * 1.5);
    printing = Math.max(0, printing - dt * 0.8); heat = Math.max(0, heat - dt * 0.55); warp = Math.max(0, warp - dt * 0.7);
    shake = Math.max(0, shake - dt * 1.6); alarm = Math.max(0, alarm - dt); punch = Math.max(0, punch - dt * 0.6);
    if (!reduced) {
      for (const r of rollers) r.rotation.x += r.userData.dir * dt * (0.5 + printing * 4);
      sheetTex.offset.y += dt * (0.06 + printing * 0.55);
      ring2.rotation.z += dt * (0.2 + warp);
      beams.rotation.y += dt * 5;
      flames.forEach((f, i) => {
        const k = (clock * (0.55 + (i % 7) * 0.09) + i * 0.137) % 1;
        f.position.set(Math.sin(i * 7.3 + clock * 2) * 0.75 * (1 - k * 0.6), 0.55 + k * (1.5 + heat * 0.5), 1.55 + Math.sin(i * 3.1) * 0.08);
        f.scale.setScalar((1 - k) * (0.65 + heat * 0.3) + 0.1);
        f.material.opacity = (1 - k) * 0.5;
      });
      smoke.forEach((s, i) => {
        const k = (clock * 0.12 + i / smoke.length) % 1;
        s.position.set(0.9 + Math.sin(i + clock * 0.4) * k, 6.6 + k * 4, -0.5); s.scale.setScalar(0.6 + k * 2.4); s.material.opacity = (1 - k) * (0.12 + heat * 0.12);
      });
    } else flames.forEach((f, i) => { const k = (i % 9) / 9; f.position.set(Math.sin(i * 7.3) * 0.7 * (1 - k * 0.6), 0.55 + k * 1.4, 1.56); f.scale.setScalar((1 - k) * 0.7 + 0.1); f.material.opacity = 0.4 * (1 - k); });
    fireLight.intensity = 34 + heat * 40 + (reduced ? 0 : Math.sin(clock * 17) * 5);
    pressLight.intensity = 12 + printing * 7;
    portalLight.intensity = 24 + warp * 20;
    const flash = Math.min(1, alarm);
    for (const c of beams.children) c.material.uniforms.strength.value = flash * 0.75;

    let movedIce = false;
    for (const c of ices) if (c.position.y > c.userData.y) { c.position.y = Math.max(c.userData.y, c.position.y - dt * 14); movedIce = true; }

    for (const [slot, f] of flying) {
      const k = (clock - f.start) / f.dur;
      if (k < 0) continue;
      if (k >= 1) {
        if (f.end === 'vanish') { release(slot); continue; }
        place(slot, f.to); flying.delete(slot); continue;
      }
      const e = f.end === 'vanish' ? k * k * (3 - 2 * k) : k;
      const a = 1 - e;
      dummy.position.set(a * a * f.from.x + 2 * a * e * f.mid.x + e * e * f.to.x, a * a * f.from.y + 2 * a * e * f.mid.y + e * e * f.to.y, a * a * f.from.z + 2 * a * e * f.mid.z + e * e * f.to.z);
      const s = f.end === 'vanish' && k > 0.75 ? Math.max(0.05, 1 - (k - 0.75) * 3.6) : 1;
      place(slot, dummy.position, a * f.spin, Math.sin(k * Math.PI) * f.spin * 0.25, s);
      if (f.ember && k > 0.7) paint(slot, 0xff5a10, 1);
    }

    for (let i = 0; i < 24; i++) { const t = towers[i]; t.u += (t.up - t.u) * Math.min(1, dt * 5); t.d += (t.down - t.d) * Math.min(1, dt * 5); }
    drawSky();

    for (let i = effects.length - 1; i >= 0; i--) {
      const e = effects[i]; e.t += dt;
      if (e.t >= e.life) { e.done(); effects.splice(i, 1); } else e.tick(e.t / e.life);
    }
    aim(clock);
  }
  function render() { if (view.w <= 1) return; aim(clock); if (composer) composer.render(); else renderer.render(scene, camera); }
  function loop(t) {
    raf = requestAnimationFrame(loop);
    const dt = Math.min(0.1, (t - last) / 1000 || 0.016);
    last = t;
    step(dt);
    if (composer) composer.render(); else renderer.render(scene, camera);
    // Frame-time watch: step quality down, never up.
    if (warmup > 0) { warmup -= dt; return; }
    frames++; spent += dt;
    if (spent >= 2.5) {
      fps = frames / spent; frames = 0; spent = 0;
      if (!fixed && fps < 30 && level > 0 && !document.hidden) { level--; setup(); warmup = 2; onDegrade?.(level); }
    }
  }
  function start() { if (running) return; running = true; last = performance.now(); raf = requestAnimationFrame(loop); }
  function stop() { running = false; cancelAnimationFrame(raf); frames = 0; spent = 0; }

  // ---------- picking ----------
  const ray = new THREE.Raycaster();
  function pickAt(x, y) {
    ray.setFromCamera(new THREE.Vector2((x / view.w) * 2 - 1, -(y / view.h) * 2 + 1), camera);
    scene.updateMatrixWorld();
    bills.computeBoundingSphere();
    // Glows and the unlit siren beams are not things you can touch.
    const hits = ray.intersectObjects([bills, ...ices, upMesh, downMesh, press, furnace, portal], true)
      .filter((h) => !h.object.isSprite && !h.object.isLine && h.object.parent !== beams);
    let hit = hits[0];
    // A note flying past, or an ice cube still dropping, must not steal the tap from the machine behind it.
    const passing = hit && (hit.object === bills ? flying.has(hit.instanceId) : ices.some((c) => c.position.y > c.userData.y && (hit.object === c || hit.object.parent === c)));
    if (passing) hit = hits.find((h) => machineOf(h.object)) || hit;
    if (!hit) return null;
    if (hit.object === bills) return slotMove[hit.instanceId] ? { type: 'move', move: slotMove[hit.instanceId] } : null;
    if (hit.object === upMesh || hit.object === downMesh) return { type: 'hour', i: hit.instanceId };
    const machine = machineOf(hit.object);
    if (machine) return machine;
    let o = hit.object;
    while (o && !o.userData.pick) o = o.parent;
    return o ? o.userData.pick : null;
  }
  function machineOf(o) {
    while (o && o.userData.pick?.type !== 'machine') o = o.parent;
    return o ? o.userData.pick : null;
  }

  return {
    fire, setPile, setSkyline, resize, render, start, stop, pickAt, signs,
    playIntro(dur = 6.5) { if (!reduced) intro = { start: performance.now(), dur: dur * 1000 }; },
    orbit(dx, dy) { userAz = clamp(userAz - dx * 0.005, -0.85, 0.85); userEl = clamp(userEl + dy * 0.003, -0.15, 0.5); if (!running) render(); },
    zoomBy(f) { zoom = clamp(zoom * f, 0.55, 1.5); if (!running) render(); },
    resetView() { userAz = 0; userEl = 0; zoom = 1; },
    stats() { return { fps, level, layout, bills: CAP - free.length, flying: flying.size, calls: renderer.info.render.calls, textures: renderer.info.memory.textures, geometries: renderer.info.memory.geometries, effects: effects.length }; },
    // Screen position of something clickable, so tests (and keyboard focus) can find it.
    screenOf(kind) {
      const g = kind === 'print' ? press : kind === 'burn' ? furnace : portal;
      const p = world(g, 0, kind === 'print' ? 4.6 : kind === 'burn' ? 2.4 : 2.7, kind === 'print' ? 1 : 1.4).project(camera);
      return { x: (p.x + 1) / 2 * view.w, y: (1 - p.y) / 2 * view.h };
    },
  };
}
