/**
 * AI 3D model generator (BUI-11, 2026-11-26; BUI-12 building improvements; BUI-25 Gemini-first).
 * POST /api/model3d/generate (BUI-25): Gemini designs the model FIRST (Neon -> Hydrogen -> Argon -> Flash 3.8, then
 * the Pro / Flash previews and Flash-Lite as a last Gemini tail; text prompt or a reference photo via vision).
 * Only if Gemini is unavailable or returns nothing usable does the old pipeline run: the realistic image-to-3D chain
 * (model3dReal.ts), then the Gemini-then-Stark part designer, then a procedural fallback.
 * The part design is turned into files locally:
 *   - .obj + .mtl mesh (triangulated primitives with materials)
 *   - Blender Python script that rebuilds the scene and exports .blend / .fbx / .glb
 *   - a vertex-colored .glb so the orbit viewer can show Craft fallbacks
 *   - an isometric shaded SVG preview
 * If the realistic chain fails, Craft still answers in the same viewer payload (GLB first).
 * A thin or unusable AI part list for a building prompt is replaced with a procedural house.
 */
import type express from 'express';
import { callGeminiThenStark } from './geminiChain.ts';
import { GEMINI_CHAIN_IDS } from './geminiModels.ts';
import { streamKeyedAiChain } from './aiKeyChain.ts';
import { tryRealModel3d, extractRequestImage, LOKIZEN_MESH } from './model3dReal.ts';

type Vec3 = [number, number, number];
type Shape = 'box' | 'sphere' | 'cylinder' | 'cone' | 'torus' | 'wedge' | 'hiproof';
interface Part { name: string; shape: Shape; size: Vec3; position: Vec3; rotation: Vec3; color: string }

const SHAPES: Shape[] = ['box', 'sphere', 'cylinder', 'cone', 'torus', 'wedge', 'hiproof'];

const SYS = `You are a 3D modeling engine. Design the requested object as 8 to 150 primitive parts that touch or overlap so the model is one connected whole (ground, flags and trees may stand slightly apart).
Units are meters, Z is up, the object stands on Z=0 and is centered on X=0,Y=0. Return ONLY JSON:
{"title":"short name","parts":[{"name":"part name","shape":"box|sphere|cylinder|cone|torus|wedge|hiproof","size":[sx,sy,sz],"position":[x,y,z],"rotation":[rx,ry,rz],"color":"#rrggbb"}]}
size = full extents along X,Y,Z.
- box / sphere: full width, depth, height.
- cylinder / cone: diameter, diameter, height.
- torus: outer diameter, outer diameter, tube thickness.
- wedge: a right-triangular prism (vertical face on the -Y side, slope falling toward +Y). size = [length X, depth Y, height Z]. Use for single roof slopes or ramps.
- hiproof: a solid hipped roof (rectangular base, four sloping faces, a ridge along the longer plan axis). size = [length X, width Y, height Z] of the roof's bounding box. The ridge automatically shortens by the width so the end faces are proper hips. Place its center so the base sits on the eaves (position z = eaves_z + height/2). Make it slightly larger than the walls in X and Y for a 0.2-0.3m overhang.
position = part center. rotation in degrees (XYZ euler).
Use realistic proportions and colors. No prose, no markdown.

OTHER OBJECTS (vehicles, animals, characters, furniture, props): build the recognizable silhouette first from large primitives (body, head, limbs, wheels), then add the details the user named (eyes, lights, handles, patterns) as small parts; use spheres/cylinders/cones for rounded forms, 3-10 distinct colors, symmetric left/right parts, every part touching its neighbour. Use 25-70 parts so the shape is detailed (a car: lower body, cabin, hood, trunk, glass, bumpers, 4 wheels with rims, lights, mirrors, spoiler). Do NOT add a ground plane, base slab or backdrop for these objects: the model itself must be the only thing in the scene, standing on Z=0. A cylinder's axis is Z: wheels and round windows need rotation [90,0,0] (axis along Y) or [0,90,0] (axis along X). Keep the long axis of vehicles along X, glass panes thin (0.03-0.05 m) and flush with the body, and rotate only parts that must be tilted (windscreen, wings).

BUILDINGS — required structure, do not skip features the user named:
- Walls: individual thin wall segments with real modelled openings, not one solid box. When there is an interior or user requests entry, leave walkable doorways with no filler behind them and use separate floor, walls and ceiling. Build named rooms with separate partitions and doors; prioritize the requested layout over decoration. Add projecting brick courses, ashlar blocks or trim as geometry where visible; never put bricks across doors or windows. Use a separate base under the walls only when appropriate.
- Corners: stone quoins as either one tall slightly-proud box strip per corner (0.3x0.3 x wall height) OR 6-8 stacked blocks. All four corners.
- Roof: prefer a single hiproof part in terracotta/salmon/slate, overhang 0.2-0.35m, height ~1.6-2.2m for a house. Do NOT approximate a hip roof with four rotated boxes — they will not meet.
- Windows: EVERY window is THREE parts: (1) white or off-white frame box flush with or 1-2cm proud of the wall, (2) a slightly smaller, slightly protruding or recessed dark glass pane (#4a6578 or similar), (3) a light-grey stone sill under it, a bit wider than the frame. Typical sash: frame ~0.9 x 0.08 x 1.5m. Place windows ON the facade (half in the wall), not floating. Front long wall: the number of bays the user asked for. Each short side too. Blind/bricked panels: darker brick inset + sill, no glass.
- Door: darker wood door on the facade, light-grey stone surround (lintel + two jambs, or one surround box), and 2-3 stone steps in front, each a thin box, stacked, the lower step slightly larger. Put the door where the user said (often near one front corner, not the center).
- Ground: a thin green grass box larger than the building, top at z=0 or just under the plinth. A few pale rocks (small boxes/spheres) and dark-green shrubs (spheres or short cylinders) on the grass, not blocking the facade.
- Flag: a tall thin cylinder pole planted in the grass IN FRONT of the house (its Y must be outside the wall footprint, typically y <= -2.6 if the front is -Y), height 6-7m (size [0.08, 0.08, 6.5], position z = 3.25). The flag is a VERTICAL thin box: size [width, thickness, height] e.g. [1.5, 0.04, 0.9], thickness along Y, height along Z, center near the top of the pole (z ≈ 6.0). It must not be a horizontal slab (never give it a tiny Z). For a Union Jack use a blue field (#012169) plus overlapping thin white (#ffffff) and red (#c8102e) cross/saltire strips with the SAME vertical orientation. The flag flies to the side, clear of the building.
- Short-side windows sit on the X end walls, not the front or back. Each is rotated in size: thin in X, e.g. size [0.08, 0.9, 1.55], position x ≈ ±(wall_length/2 + 0.02). Put TWO sash windows on EACH short side.
- Steps are stacked in Z (each step higher than the one below by its thickness), getting slightly smaller as they rise, coming out in front of the door. The door sits on the plinth (bottom near z=0.35) with its lintel directly on top of the door, and jambs at the left and right edges of the door (not both in the middle).
- No giant slabs, no roof parts exploding outward, no missing named features. 30-70 parts is normal for a house.

Example of a small brick house (adapt sizes, window count, door side, flag and extras to the user's brief — this is structure, not the final model):
{"title":"Brick House","parts":[
{"name":"grass","shape":"box","size":[16,11,0.08],"position":[0,0,-0.04],"rotation":[0,0,0],"color":"#4f8f3a"},
{"name":"plinth","shape":"box","size":[8.2,4.2,0.35],"position":[0,0,0.175],"rotation":[0,0,0],"color":"#c9c6bf"},
{"name":"walls","shape":"box","size":[8,4,3.2],"position":[0,0,1.95],"rotation":[0,0,0],"color":"#c24e3c"},
{"name":"quoin_fl","shape":"box","size":[0.34,0.34,3.2],"position":[-3.92,-1.92,1.95],"rotation":[0,0,0],"color":"#d4d1c9"},
{"name":"quoin_fr","shape":"box","size":[0.34,0.34,3.2],"position":[3.92,-1.92,1.95],"rotation":[0,0,0],"color":"#d4d1c9"},
{"name":"quoin_bl","shape":"box","size":[0.34,0.34,3.2],"position":[-3.92,1.92,1.95],"rotation":[0,0,0],"color":"#d4d1c9"},
{"name":"quoin_br","shape":"box","size":[0.34,0.34,3.2],"position":[3.92,1.92,1.95],"rotation":[0,0,0],"color":"#d4d1c9"},
{"name":"roof","shape":"hiproof","size":[8.56,4.56,2.0],"position":[0,0,4.55],"rotation":[0,0,0],"color":"#d07a62"}
]}
Then add every window (frame+glass+sill), the door, surround, steps, flagpole, flag, rocks and shrubs as more parts in the same JSON.`;

const num = (v: any, d = 0) => (Number.isFinite(Number(v)) ? Number(v) : d);
const v3 = (a: any, d: number): Vec3 => (Array.isArray(a) ? [num(a[0], d), num(a[1], d), num(a[2], d)] : [d, d, d]);
const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));

function parseJsonObject(text: string): any | null {
  const raw = String(text || '').trim();
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const body = fenced ? fenced[1] : raw;
  const start = body.indexOf('{');
  if (start < 0) return null;
  // Try the largest likely object, then shrink if needed.
  for (let end = body.lastIndexOf('}'); end > start; end = body.lastIndexOf('}', end - 1)) {
    const slice = body.slice(start, end + 1);
    for (const candidate of [slice, slice.replace(/,\s*([}\]])/g, '$1')]) {
      try { return JSON.parse(candidate); } catch { /* try next */ }
    }
    if (end < start + 20) break;
  }
  return null;
}

function parseParts(text: string): { title: string; parts: Part[] } | null {
  const j = parseJsonObject(text);
  if (!j) return null;
  const parts: Part[] = (Array.isArray(j?.parts) ? j.parts : []).slice(0, 150).map((p: any, i: number) => ({
    name: String(p?.name || `part_${i + 1}`).replace(/[^\w\- ]+/g, '').slice(0, 40) || `part_${i + 1}`,
    shape: (SHAPES.includes(p?.shape) ? p.shape : 'box') as Shape,
    size: v3(p?.size, 1).map((x) => clamp(Math.abs(x), 0.005, 200)) as Vec3,
    position: v3(p?.position, 0).map((x) => clamp(x, -500, 500)) as Vec3,
    rotation: v3(p?.rotation, 0).map((x) => clamp(x, -720, 720)) as Vec3,
    color: /^#[0-9a-f]{6}$/i.test(String(p?.color || '')) ? String(p.color) : '#9aa4b2',
  }));
  if (!parts.length) return null;
  return { title: String(j?.title || '').slice(0, 60), parts };
}

/* ---- mesh building ---- */
function unitMesh(shape: Shape, seg = 20): { v: Vec3[]; f: number[][] } {
  const v: Vec3[] = [];
  const f: number[][] = [];
  if (shape === 'box') {
    for (const x of [-0.5, 0.5]) for (const y of [-0.5, 0.5]) for (const z of [-0.5, 0.5]) v.push([x, y, z]);
    const q = [[0, 1, 3, 2], [4, 6, 7, 5], [0, 4, 5, 1], [2, 3, 7, 6], [0, 2, 6, 4], [1, 5, 7, 3]];
    for (const [a, b, c, d] of q) { f.push([a, b, c]); f.push([a, c, d]); }
    return { v, f };
  }
  if (shape === 'sphere') {
    const rings = Math.max(6, seg >> 1);
    for (let i = 0; i <= rings; i++) {
      const th = (Math.PI * i) / rings;
      for (let j = 0; j < seg; j++) {
        const ph = (2 * Math.PI * j) / seg;
        v.push([0.5 * Math.sin(th) * Math.cos(ph), 0.5 * Math.sin(th) * Math.sin(ph), 0.5 * Math.cos(th)]);
      }
    }
    for (let i = 0; i < rings; i++) for (let j = 0; j < seg; j++) {
      const a = i * seg + j, b = i * seg + ((j + 1) % seg), c = (i + 1) * seg + ((j + 1) % seg), d = (i + 1) * seg + j;
      if (i > 0) f.push([a, b, c]);
      if (i < rings - 1) f.push([a, c, d]);
    }
    return { v, f };
  }
  if (shape === 'torus') {
    const R = 0.375, r = 0.125, tseg = Math.max(8, seg >> 1);
    for (let i = 0; i < seg; i++) for (let j = 0; j < tseg; j++) {
      const u = (2 * Math.PI * i) / seg, w = (2 * Math.PI * j) / tseg;
      v.push([(R + r * Math.cos(w)) * Math.cos(u), (R + r * Math.cos(w)) * Math.sin(u), 0.5 * Math.sin(w)]);
    }
    for (let i = 0; i < seg; i++) for (let j = 0; j < tseg; j++) {
      const a = i * tseg + j, b = ((i + 1) % seg) * tseg + j, c = ((i + 1) % seg) * tseg + ((j + 1) % tseg), d = i * tseg + ((j + 1) % tseg);
      f.push([a, b, c]); f.push([a, c, d]);
    }
    return { v, f };
  }
  if (shape === 'wedge') {
    // Right-triangular prism: vertical face at y=-0.5, slope down to y=+0.5,z=-0.5.
    // verts: 0(-x,-y,-z), 1(-x,-y,+z), 2(-x,+y,-z), 3(+x,-y,-z), 4(+x,-y,+z), 5(+x,+y,-z)
    v.push([-0.5, -0.5, -0.5], [-0.5, -0.5, 0.5], [-0.5, 0.5, -0.5], [0.5, -0.5, -0.5], [0.5, -0.5, 0.5], [0.5, 0.5, -0.5]);
    f.push([0, 2, 1], [3, 4, 5], [0, 1, 4], [0, 4, 3], [1, 2, 5], [1, 5, 4], [0, 3, 5], [0, 5, 2]);
    return { v, f };
  }
  // cylinder / cone / hiproof fallback to cylinder unit (hiproof is built sized)
  const top = shape === 'cone' ? 0 : 0.5;
  for (let j = 0; j < seg; j++) {
    const ph = (2 * Math.PI * j) / seg;
    v.push([0.5 * Math.cos(ph), 0.5 * Math.sin(ph), -0.5]);
    v.push([top * Math.cos(ph), top * Math.sin(ph), 0.5]);
  }
  const cb = v.length; v.push([0, 0, -0.5]);
  const ct = v.length; v.push([0, 0, 0.5]);
  for (let j = 0; j < seg; j++) {
    const a = 2 * j, b = 2 * ((j + 1) % seg);
    f.push([a, b, b + 1]); f.push([a, b + 1, a + 1]);
    f.push([cb, b, a]); f.push([ct, a + 1, b + 1]);
  }
  return { v, f };
}

function hipRoofMesh(size: Vec3): { v: Vec3[]; f: number[][] } {
  const [sx, sy, sz] = size;
  const hx = sx / 2, hy = sy / 2, hz = sz / 2;
  // Ridge along the longer plan axis, shortened by the half-width so hips are 45-ish in plan.
  const alongX = sx >= sy;
  const ridge = alongX ? Math.max(0, hx - hy) : Math.max(0, hy - hx);
  const v: Vec3[] = alongX
    ? [
        [-hx, -hy, -hz], [hx, -hy, -hz], [hx, hy, -hz], [-hx, hy, -hz], // 0-3 base
        [-ridge, 0, hz], [ridge, 0, hz], // 4-5 ridge
      ]
    : [
        [-hx, -hy, -hz], [hx, -hy, -hz], [hx, hy, -hz], [-hx, hy, -hz],
        [0, -ridge, hz], [0, ridge, hz],
      ];
  const f: number[][] = alongX
    ? [
        [0, 1, 2], [0, 2, 3], // base
        [0, 1, 5], [0, 5, 4], // front long slope
        [3, 4, 5], [3, 5, 2], // back long slope
        [0, 4, 3], // left hip (triangle; if ridge>0 this is the end)
        [1, 2, 5], // right hip
      ]
    : [
        [0, 1, 2], [0, 2, 3],
        [0, 1, 4], // front hip
        [3, 5, 2], // back hip
        [0, 4, 5], [0, 5, 3], // left long slope
        [1, 2, 5], [1, 5, 4], // right long slope
      ];
  return { v, f };
}

function localMesh(p: Part): { v: Vec3[]; f: number[][] } {
  if (p.shape === 'hiproof') return hipRoofMesh(p.size);
  const mesh = unitMesh(p.shape);
  return { v: mesh.v.map(([x, y, z]) => [x * p.size[0], y * p.size[1], z * p.size[2]] as Vec3), f: mesh.f };
}

function rotateTranslate(p: Part, pt: Vec3): Vec3 {
  let [x, y, z] = pt;
  const [rx, ry, rz] = p.rotation.map((d) => (d * Math.PI) / 180);
  // XYZ euler (Blender default)
  let c = Math.cos(rx), s = Math.sin(rx); [y, z] = [y * c - z * s, y * s + z * c];
  c = Math.cos(ry); s = Math.sin(ry); [x, z] = [x * c + z * s, -x * s + z * c];
  c = Math.cos(rz); s = Math.sin(rz); [x, y] = [x * c - y * s, x * s + y * c];
  return [x + p.position[0], y + p.position[1], z + p.position[2]];
}

function buildObj(title: string, parts: Part[], mtlName: string) {
  const lines = [`# ${title} - generated by Lokizenith`, `mtllib ${mtlName}`];
  const mtl: string[] = [];
  const tris: Array<{ pts: Vec3[]; color: string }> = [];
  let base = 1;
  let triCount = 0;
  const mats = new Map<string, string>();
  for (const p of parts) {
    const mesh = localMesh(p);
    const world = mesh.v.map((pt) => rotateTranslate(p, pt));
    const matName = mats.get(p.color) || `mat_${mats.size + 1}`;
    if (!mats.has(p.color)) {
      mats.set(p.color, matName);
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(p.color.slice(i, i + 2), 16) / 255);
      mtl.push(`newmtl ${matName}`, `Kd ${r.toFixed(4)} ${g.toFixed(4)} ${b.toFixed(4)}`, 'Ka 0 0 0', 'Ks 0.2 0.2 0.2', 'Ns 40', '');
    }
    lines.push(`o ${p.name.replace(/\s+/g, '_')}`, `usemtl ${matName}`);
    for (const w of world) lines.push(`v ${w[0].toFixed(4)} ${w[2].toFixed(4)} ${(-w[1]).toFixed(4)}`); // OBJ is Y-up
    for (const t of mesh.f) {
      lines.push(`f ${t[0] + base} ${t[1] + base} ${t[2] + base}`);
      tris.push({ pts: [world[t[0]], world[t[1]], world[t[2]]], color: p.color });
      triCount++;
    }
    base += world.length;
  }
  return { obj: lines.join('\n') + '\n', mtl: mtl.join('\n'), tris, triCount };
}

function previewSvg(title: string, tris: Array<{ pts: Vec3[]; color: string }>): string {
  const W = 640, H = 480;
  const iso = (p: Vec3) => [(p[0] - p[1]) * Math.cos(Math.PI / 6), (p[0] + p[1]) * Math.sin(Math.PI / 6) - p[2]];
  const projected = tris.map((t) => {
    const pts = t.pts.map(iso);
    const depth = t.pts.reduce((a, p) => a + p[0] + p[1] - p[2] * 0.35, 0) / 3;
    const [a, b, c] = t.pts;
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const len = Math.hypot(n[0], n[1], n[2]) || 1;
    const light = Math.abs((n[0] * 0.45 + n[1] * 0.25 + n[2] * 0.86) / len);
    return { pts, depth, color: t.color, light };
  });
  const all = projected.flatMap((t) => t.pts);
  if (!all.length) return '';
  const xs = all.map((p) => p[0]), ys = all.map((p) => p[1]);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  const sc = Math.min((W - 80) / (maxX - minX || 1), (H - 110) / (maxY - minY || 1));
  const ox = (W - (maxX - minX) * sc) / 2 - minX * sc, oy = 40 + (H - 110 - (maxY - minY) * sc) / 2 - minY * sc;
  projected.sort((a, b) => b.depth - a.depth);
  const shade = (hex: string, k: number) => {
    const c = [1, 3, 5].map((i) => Math.round(clamp(parseInt(hex.slice(i, i + 2), 16) * (0.45 + 0.65 * k), 0, 255)));
    return `rgb(${c[0]},${c[1]},${c[2]})`;
  };
  const polys = projected
    .map((t) => `<polygon points="${t.pts.map((p) => `${(p[0] * sc + ox).toFixed(1)},${(p[1] * sc + oy).toFixed(1)}`).join(' ')}" fill="${shade(t.color, t.light)}" stroke="${shade(t.color, t.light)}" stroke-width="0.6"/>`)
    .join('');
  const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] as string));
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}"><defs><radialGradient id="bg" cx="50%" cy="40%" r="75%"><stop offset="0" stop-color="#1d2433"/><stop offset="1" stop-color="#0b0e14"/></radialGradient></defs><rect width="${W}" height="${H}" fill="url(#bg)"/>${polys}<text x="20" y="${H - 20}" fill="#9fb0c8" font-family="system-ui,sans-serif" font-size="15">${esc(title)} · ${tris.length} triangles</text></svg>`;
}

function blenderScript(title: string, parts: Part[], slug: string): string {
  const data = JSON.stringify(parts.map((p) => ({ n: p.name, s: p.shape, d: p.size, p: p.position, r: p.rotation, c: p.color })));
  return `# ${title} - Blender scene builder (generated by Lokizenith)
# Run in Blender: Scripting tab > Open > Run Script. Saves ${slug}.blend and exports .fbx and .glb next to it.
import bpy, json, math, os
PARTS = json.loads(${JSON.stringify(data)})

def hip_verts(sx, sy, sz):
    hx, hy, hz = sx/2, sy/2, sz/2
    if sx >= sy:
        ridge = max(0.0, hx - hy)
        v = [(-hx,-hy,-hz),(hx,-hy,-hz),(hx,hy,-hz),(-hx,hy,-hz),(-ridge,0,hz),(ridge,0,hz)]
        f = [(0,1,2),(0,2,3),(0,1,5),(0,5,4),(3,4,5),(3,5,2),(0,4,3),(1,2,5)]
    else:
        ridge = max(0.0, hy - hx)
        v = [(-hx,-hy,-hz),(hx,-hy,-hz),(hx,hy,-hz),(-hx,hy,-hz),(0,-ridge,hz),(0,ridge,hz)]
        f = [(0,1,2),(0,2,3),(0,1,4),(3,5,2),(0,4,5),(0,5,3),(1,2,5),(1,5,4)]
    return v, f

def wedge_verts(sx, sy, sz):
    hx, hy, hz = sx/2, sy/2, sz/2
    v = [(-hx,-hy,-hz),(-hx,-hy,hz),(-hx,hy,-hz),(hx,-hy,-hz),(hx,-hy,hz),(hx,hy,-hz)]
    f = [(0,2,1),(3,4,5),(0,1,4),(0,4,3),(1,2,5),(1,5,4),(0,3,5),(0,5,2)]
    return v, f

bpy.ops.wm.read_factory_settings(use_empty=True)
def mat(hexc):
    m = bpy.data.materials.get(hexc) or bpy.data.materials.new(hexc)
    m.use_nodes = True
    r, g, b = (int(hexc[i:i+2], 16) / 255 for i in (1, 3, 5))
    m.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = (r, g, b, 1)
    return m
def from_mesh(name, verts, faces, loc, rot, color):
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(verts, [], faces)
    mesh.update()
    o = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(o)
    o.location = loc
    o.rotation_euler = [math.radians(a) for a in rot]
    o.data.materials.append(mat(color))
    return o
objs = []
for p in PARTS:
    sx, sy, sz = p['d']
    if p['s'] == 'hiproof':
        v, f = hip_verts(sx, sy, sz)
        o = from_mesh(p['n'], v, f, p['p'], p['r'], p['c'])
    elif p['s'] == 'wedge':
        v, f = wedge_verts(sx, sy, sz)
        o = from_mesh(p['n'], v, f, p['p'], p['r'], p['c'])
    else:
        if p['s'] == 'box': bpy.ops.mesh.primitive_cube_add(size=1)
        elif p['s'] == 'sphere': bpy.ops.mesh.primitive_uv_sphere_add(radius=0.5, segments=32, ring_count=16)
        elif p['s'] == 'cylinder': bpy.ops.mesh.primitive_cylinder_add(radius=0.5, depth=1, vertices=32)
        elif p['s'] == 'cone': bpy.ops.mesh.primitive_cone_add(radius1=0.5, radius2=0, depth=1, vertices=32)
        else: bpy.ops.mesh.primitive_torus_add(major_radius=0.375, minor_radius=0.125)
        o = bpy.context.active_object
        o.name = p['n']
        o.scale = (sx, sy, sz if p['s'] != 'torus' else sz * 4)
        o.location = p['p']
        o.rotation_euler = [math.radians(a) for a in p['r']]
        o.data.materials.append(mat(p['c']))
    objs.append(o)
bpy.ops.object.light_add(type='SUN', location=(4, -4, 8))
bpy.ops.object.camera_add(location=(6, -6, 4.5), rotation=(math.radians(65), 0, math.radians(45)))
bpy.context.scene.camera = bpy.context.active_object
out = os.path.join(os.path.dirname(bpy.data.filepath) or os.getcwd(), ${JSON.stringify(slug)})
bpy.ops.wm.save_as_mainfile(filepath=out + '.blend')
bpy.ops.export_scene.fbx(filepath=out + '.fbx')
bpy.ops.export_scene.gltf(filepath=out + '.glb', export_format='GLB')
print('Saved', out + '.blend / .fbx / .glb')
`;
}


function repairBuildingParts(parts: Part[]): Part[] {
  const walls = parts.find((p) => /wall/i.test(p.name) && p.shape === 'box');
  const wx = walls ? walls.size[0] / 2 : 4;
  const wy = walls ? walls.size[1] / 2 : 2;
  const out = parts.map((p) => ({ ...p, size: [...p.size] as Vec3, position: [...p.position] as Vec3, rotation: [...p.rotation] as Vec3 }));

  const pole = out.find((p) => /flagpole|flag_pole|pole/i.test(p.name) && p.shape === 'cylinder');
  if (pole) {
    if (pole.size[2] < 4.5) {
      pole.size = [Math.max(pole.size[0], 0.06), Math.max(pole.size[1], 0.06), 6.5];
    }
    // Plant in front of the facade ( -Y ), clear of the walls.
    if (pole.position[1] > -wy - 0.4) pole.position[1] = -(wy + 1.1);
    pole.position[2] = pole.size[2] / 2;
  }

  for (const p of out) {
    if (!/flag/i.test(p.name) || /pole/i.test(p.name)) continue;
    const [sx, sy, sz] = p.size;
    // Lying in XY (tiny Z) or in XZ with huge Y — force vertical thin-in-Y flag.
    if (sz < 0.2 && Math.max(sx, sy) > 0.4) {
      const width = Math.max(sx, sy);
      const height = Math.min(sx, sy) > 0.2 ? Math.min(sx, sy) : Math.max(0.8, width * 0.6);
      p.size = [width, Math.max(0.03, Math.min(sx, sy, sz, 0.06)), height];
    } else if (sy > 0.25 && sy >= sz * 0.5 && sz >= 0.3) {
      // thickness ended up along Z, height along Y
      p.size = [sx, Math.min(sy, 0.05), Math.max(sy, sz)];
    }
    if (pole) {
      const fly = Math.sign(pole.position[0] || 1) || 1;
      p.position[0] = pole.position[0] + fly * (p.size[0] / 2 + 0.02);
      p.position[1] = pole.position[1];
      p.position[2] = pole.position[2] + pole.size[2] / 2 - p.size[2] / 2 - 0.1;
    }
  }

  const steps = out.filter((p) => /step/i.test(p.name)).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  if (steps.length >= 2) {
    const zs = steps.map((p) => p.position[2]);
    if (Math.max(...zs) - Math.min(...zs) < 0.08) {
      let z = 0.04;
      for (let i = 0; i < steps.length; i++) {
        const st = steps[steps.length - 1 - i]; // lowest first if named step1..n as largest
        const thick = Math.max(st.size[2], 0.08);
        st.size[2] = thick;
        st.position[2] = z + thick / 2;
        z += thick;
      }
    }
  }

  const door = out.find((p) => /door/i.test(p.name) && !/lintel|jamb|sill|step|surround/i.test(p.name));
  if (door) {
    const plinth = out.find((p) => /plinth|base/i.test(p.name));
    const plinthTop = plinth ? plinth.position[2] + plinth.size[2] / 2 : 0.35;
    if (door.position[2] - door.size[2] / 2 < plinthTop - 0.2 || door.position[2] + door.size[2] / 2 < 1.6) {
      const h = Math.max(door.size[2], 2.1);
      door.size[2] = h;
      door.position[2] = plinthTop + h / 2;
    }
    const lintel = out.find((p) => /lintel/i.test(p.name));
    if (lintel) {
      lintel.position[0] = door.position[0];
      lintel.position[1] = door.position[1];
      lintel.size[0] = Math.max(lintel.size[0], door.size[0] + 0.16);
      lintel.position[2] = door.position[2] + door.size[2] / 2 + lintel.size[2] / 2;
    }
    const jambs = out.filter((p) => /jamb/i.test(p.name));
    if (jambs.length >= 2) {
      const xs = jambs.map((j) => j.position[0]).sort((a, b) => a - b);
      if (xs[xs.length - 1] - xs[0] < door.size[0] * 0.4) {
        jambs[0].position[0] = door.position[0] - door.size[0] / 2;
        jambs[1].position[0] = door.position[0] + door.size[0] / 2;
        for (const j of jambs) {
          j.position[1] = door.position[1];
          j.position[2] = door.position[2];
          j.size[2] = door.size[2];
        }
      }
    }
  }
  return out;
}


function buildGlb(title: string, tris: Array<{ pts: Vec3[]; color: string }>): Buffer {
  const toY = (p: Vec3): Vec3 => [p[0], p[2], -p[1]];
  const pos: number[] = [];
  const col: number[] = [];
  const nor: number[] = [];
  const idx: number[] = [];
  let vi = 0;
  for (const t of tris) {
    if (!t.pts || t.pts.length < 3) continue;
    const p0 = toY(t.pts[0]), p1 = toY(t.pts[1]), p2 = toY(t.pts[2]);
    const ux = p1[0] - p0[0], uy = p1[1] - p0[1], uz = p1[2] - p0[2];
    const vx = p2[0] - p0[0], vy = p2[1] - p0[1], vz = p2[2] - p0[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len; ny /= len; nz /= len;
    const hex = /^#[0-9a-f]{6}$/i.test(t.color) ? t.color : '#9aa4b2';
    const n = parseInt(hex.slice(1), 16);
    const r = ((n >> 16) & 255) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
    for (const p of [p0, p1, p2]) {
      pos.push(p[0], p[1], p[2]);
      col.push(r, g, b, 1);
      nor.push(nx, ny, nz);
    }
    idx.push(vi, vi + 1, vi + 2);
    vi += 3;
  }
  if (!vi) throw new Error('no triangles for glb');
  const f32 = (arr: number[]) => {
    const buf = Buffer.alloc(arr.length * 4);
    for (let i = 0; i < arr.length; i++) buf.writeFloatLE(arr[i], i * 4);
    return buf;
  };
  const u32 = (arr: number[]) => {
    const buf = Buffer.alloc(arr.length * 4);
    for (let i = 0; i < arr.length; i++) buf.writeUInt32LE(arr[i], i * 4);
    return buf;
  };
  const u16 = (arr: number[]) => {
    const buf = Buffer.alloc(arr.length * 2);
    for (let i = 0; i < arr.length; i++) buf.writeUInt16LE(arr[i], i * 2);
    return buf;
  };
  const align = (buf: Buffer) => {
    const n = (4 - (buf.length % 4)) % 4;
    return n ? Buffer.concat([buf, Buffer.alloc(n)]) : buf;
  };
  const bPos = align(f32(pos));
  const bCol = align(f32(col));
  const bNor = align(f32(nor));
  const shortIdx = vi <= 65535;
  const bIdx = align(shortIdx ? u16(idx) : u32(idx));
  const bin = Buffer.concat([bPos, bCol, bNor, bIdx]);
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < pos.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      const v = pos[i + k];
      if (v < min[k]) min[k] = v;
      if (v > max[k]) max[k] = v;
    }
  }
  const json = JSON.stringify({
    asset: { version: '2.0', generator: 'Lokizen Craft' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, name: String(title || 'model').slice(0, 60) }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, COLOR_0: 1, NORMAL: 2 }, indices: 3, material: 0 }] }],
    materials: [{
      name: 'vertex-colors',
      pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1], metallicFactor: 0, roughnessFactor: 0.72 },
    }],
    accessors: [
      { bufferView: 0, componentType: 5126, count: vi, type: 'VEC3', min, max },
      { bufferView: 1, componentType: 5126, count: vi, type: 'VEC4' },
      { bufferView: 2, componentType: 5126, count: vi, type: 'VEC3' },
      { bufferView: 3, componentType: shortIdx ? 5123 : 5125, count: idx.length, type: 'SCALAR' },
    ],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: pos.length * 4, target: 34962 },
      { buffer: 0, byteOffset: bPos.length, byteLength: col.length * 4, target: 34962 },
      { buffer: 0, byteOffset: bPos.length + bCol.length, byteLength: nor.length * 4, target: 34962 },
      { buffer: 0, byteOffset: bPos.length + bCol.length + bNor.length, byteLength: idx.length * (shortIdx ? 2 : 4), target: 34963 },
    ],
    buffers: [{ byteLength: bin.length }],
  });
  const jsonPad = Buffer.from(json + ' '.repeat((4 - (Buffer.byteLength(json) % 4)) % 4), 'utf8');
  const header = Buffer.alloc(12 + 8);
  header.writeUInt32LE(0x46546C67, 0);
  header.writeUInt32LE(2, 4);
  const total = 12 + 8 + jsonPad.length + 8 + bin.length;
  header.writeUInt32LE(total, 8);
  header.writeUInt32LE(jsonPad.length, 12);
  header.writeUInt32LE(0x4E4F534A, 16);
  const binHead = Buffer.alloc(8);
  binHead.writeUInt32LE(bin.length, 0);
  binHead.writeUInt32LE(0x004E4942, 4);
  return Buffer.concat([header, jsonPad, binHead, bin]);
}

function isBuildingPrompt(prompt: string): boolean {
  return /\b(house|home|cottage|bungalow|villa|cabin|chalet|building|museum|palace|castle|farmhouse|maison|casa|haus|interior|rooms?)\b|בית|קוטג|מבנה|וילה|ארמון|מוזיאון|טירה|חדר/i.test(prompt);
}

function part(name: string, shape: Shape, size: Vec3, position: Vec3, color: string, rotation: Vec3 = [0, 0, 0]): Part {
  return { name, shape, size, position, rotation, color };
}

/** A connected procedural red-brick house used when Craft's AI part list is too thin. */
function proceduralHouse(title = 'British red-brick house'): Part[] {
  const brick = '#b5523a', plinthC = '#c5c0b5', roofC = '#d9775a', frameC = '#f4f1ea';
  const glassC = '#4a6578', sillC = '#d9d4c8', doorC = '#4a2c1a', grassC = '#3f7a3a';
  const quoinC = '#d6d1c4', trimC = '#e8e4d8', shrubC = '#2d5a32', rockC = '#c9c4ba';
  const wallW = 8, wallD = 5, wallH = 2.7, plinthH = 0.35;
  const wallZ = plinthH + wallH / 2;
  const eavesZ = plinthH + wallH;
  const parts: Part[] = [
    part('grass', 'box', [12, 10, 0.08], [0, 0, 0.04], grassC),
    part('plinth', 'box', [wallW + 0.4, wallD + 0.4, plinthH], [0, 0, plinthH / 2], plinthC),
    part('walls', 'box', [wallW, wallD, wallH], [0, 0, wallZ], brick),
    part('roof', 'hiproof', [wallW + 0.5, wallD + 0.5, 1.85], [0, 0, eavesZ + 1.85 / 2], roofC),
  ];
  const qx = wallW / 2 - 0.12, qy = wallD / 2 - 0.12;
  for (const [x, y, n] of [[-qx, -qy, 'sw'], [qx, -qy, 'se'], [-qx, qy, 'nw'], [qx, qy, 'ne']] as Array<[number, number, string]>) {
    parts.push(part(`quoin_${n}`, 'box', [0.32, 0.32, wallH], [x, y, wallZ], quoinC));
  }
  const window = (name: string, x: number, y: number, z: number, facing: 'y' | 'x') => {
    const frame: Vec3 = facing === 'y' ? [0.9, 0.08, 1.45] : [0.08, 0.9, 1.45];
    const glass: Vec3 = facing === 'y' ? [0.72, 0.04, 1.22] : [0.04, 0.72, 1.22];
    const sill: Vec3 = facing === 'y' ? [1.05, 0.14, 0.08] : [0.14, 1.05, 0.08];
    const gOut = facing === 'y' ? (y < 0 ? -0.03 : 0.03) : (x < 0 ? -0.03 : 0.03);
    const sOut = facing === 'y' ? (y < 0 ? -0.06 : 0.06) : (x < 0 ? -0.06 : 0.06);
    parts.push(part(`${name}_frame`, 'box', frame, [x, y, z], frameC));
    parts.push(part(`${name}_glass`, 'box', glass, [facing === 'y' ? x : x + gOut, facing === 'y' ? y + gOut : y, z], glassC));
    parts.push(part(`${name}_sill`, 'box', sill, [facing === 'y' ? x : x + sOut, facing === 'y' ? y + sOut : y, z - 0.76], sillC));
  };
  const frontY = -(wallD / 2);
  window('front_l', -2.35, frontY, plinthH + 1.55, 'y');
  window('front_r', 2.35, frontY, plinthH + 1.55, 'y');
  window('side_w', -(wallW / 2), -0.9, plinthH + 1.55, 'x');
  window('side_e', wallW / 2, -0.9, plinthH + 1.55, 'x');
  window('rear_l', -1.6, wallD / 2, plinthH + 1.55, 'y');
  window('rear_r', 1.6, wallD / 2, plinthH + 1.55, 'y');
  const doorZ = plinthH + 1.1;
  parts.push(
    part('door', 'box', [1.05, 0.08, 2.15], [0, frontY, doorZ], doorC),
    part('door_lintel', 'box', [1.3, 0.12, 0.16], [0, frontY - 0.02, doorZ + 1.15], trimC),
    part('door_jamb_l', 'box', [0.1, 0.1, 2.15], [-0.57, frontY - 0.01, doorZ], trimC),
    part('door_jamb_r', 'box', [0.1, 0.1, 2.15], [0.57, frontY - 0.01, doorZ], trimC),
    part('step1', 'box', [1.4, 0.45, 0.12], [0, frontY - 0.55, 0.06], plinthC),
    part('step2', 'box', [1.25, 0.35, 0.12], [0, frontY - 0.4, 0.18], plinthC),
    part('step3', 'box', [1.1, 0.25, 0.12], [0, frontY - 0.28, 0.3], plinthC),
  );
  const poleX = 3.9, poleY = frontY - 1.15;
  parts.push(
    part('flagpole', 'cylinder', [0.08, 0.08, 6.4], [poleX, poleY, 3.2], '#d8d4cc'),
    part('flag_blue', 'box', [1.15, 0.03, 0.7], [poleX + 0.62, poleY, 5.85], '#012169'),
    part('flag_cross_h', 'box', [1.15, 0.035, 0.12], [poleX + 0.62, poleY, 5.85], '#c8102e'),
    part('flag_cross_v', 'box', [0.12, 0.035, 0.7], [poleX + 0.62, poleY, 5.85], '#c8102e'),
    part('shrub_l', 'sphere', [0.9, 0.9, 0.7], [-4.4, frontY - 0.6, 0.4], shrubC),
    part('shrub_r', 'sphere', [0.8, 0.8, 0.6], [2.2, frontY - 1.5, 0.35], shrubC),
    part('rock_1', 'box', [0.45, 0.35, 0.25], [-3.2, frontY - 1.3, 0.16], rockC),
    part('rock_2', 'box', [0.35, 0.3, 0.2], [4.4, -0.4, 0.14], rockC),
  );
  void title;
  return parts;
}

function craftPayload(prompt: string, spec: { title: string; parts: Part[] }, t0: number, via = 'lokizen-craft') {
  const parts = repairBuildingParts(spec.parts);
  const title = spec.title || prompt.slice(0, 60) || '3D model';
  const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50) || 'model';
  const built = buildObj(title, parts, `${slug}.mtl`);
  const glb = buildGlb(title, built.tris);
  const svg = previewSvg(title, built.tris);
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const tr of built.tris) for (const p of tr.pts) for (let i=0;i<3;i++) {
    min[i] = Math.min(min[i], p[i]); max[i] = Math.max(max[i], p[i]);
  }
  const dims = min.map((value, i) => +(max[i] - value).toFixed(2));
  const py = blenderScript(title, parts, slug);
  console.log(`[model3d] ${parts.length} parts, ${built.triCount} tris, glb ${glb.length}B in ${Date.now() - t0}ms via ${via}/Lokizen Craft`);
  return {
    ok: true,
    title,
    preview: `data:image/svg+xml;base64,${b64(svg)}`,
    kind: 'craft',
    blueprint: { units: 'm', up: 'Z', parts },
    stats: { dims, objects: parts.length, triangles: built.triCount, format: 'glb', bytes: glb.length },
    model: 'Lokizen Craft',
    providerId: 'lokizen-craft',
    files: [
      { name: `${slug}.glb`, mime: 'model/gltf-binary', dataUrl: `data:model/gltf-binary;base64,${glb.toString('base64')}`, size: glb.length, desc: '3D model (.glb) — open in the viewer or in Blender' },
      { name: `${slug}.obj`, mime: 'text/plain', dataUrl: `data:text/plain;base64,${b64(built.obj)}`, size: Buffer.byteLength(built.obj), desc: 'Wavefront 3D mesh (.obj)' },
      { name: `${slug}.mtl`, mime: 'text/plain', dataUrl: `data:text/plain;base64,${b64(built.mtl)}`, size: Buffer.byteLength(built.mtl), desc: 'Materials for the .obj' },
      { name: `${slug}_blender.py`, mime: 'text/x-python', dataUrl: `data:text/x-python;base64,${b64(py)}`, size: Buffer.byteLength(py), desc: 'Blender script: rebuilds the scene and exports .blend, .fbx and .glb' },
    ],
  };
}

/** BUI-25: Gemini models used for 3D design, best first. Override with LZ_3D_GEMINI_MODELS="id1,id2,...". */
const GEMINI_3D_MODELS: string[] = (() => {
  const env = String(process.env.LZ_3D_GEMINI_MODELS || '').split(/[\s,]+/).filter(Boolean);
  const list = env.length ? env : [...GEMINI_CHAIN_IDS, 'gemini-3.1-pro-preview', 'gemini-3-flash-preview', 'gemini-3.1-flash-lite'];
  return Array.from(new Set(list));
})();

/** Ask Gemini (only) to design the part list. Returns null when no Gemini model answered with a usable design. */
async function geminiDesign(prompt: string, image: { buf: Buffer; mime: string } | null): Promise<{ spec: { title: string; parts: Part[] }; model: string } | null> {
  if (process.env.LZ_3D_GEMINI === '0') return null;
  const ask = prompt || 'Model the main object shown in the reference photo.';
  const content: any = image
    ? [{ type: 'text', text: `${ask}\n\nA reference photo is attached: match its shape, proportions and colors.` }, { type: 'image_url', image_url: { url: `data:${image.mime || 'image/jpeg'};base64,${image.buf.toString('base64')}` } }]
    : ask;
  let text = '';
  try {
    const r = await streamKeyedAiChain({
      messages: [{ role: 'user', content }],
      systemInstruction: SYS,
      maxTokens: 16000,
      temperature: 0.25,
      purpose: image ? 'vision' : 'quality',
      chainName: '3d-model-gemini',
      providerOrder: ['gemini'],
      onlyProviders: ['gemini'],
      modelOverrides: { gemini: GEMINI_3D_MODELS },
      totalTimeoutMs: 75_000,
      onDelta: (d) => { text += d; },
    });
    const out = (r as any).text || text;
    const spec = (r as any).ok ? parseParts(out) : null;
    const min = isBuildingPrompt(prompt) ? 8 : 3;
    if (!spec || spec.parts.length < min) {
      console.warn(`[model3d] Gemini design unusable (${spec ? spec.parts.length + ' parts' : (r as any).ok ? 'unparsed' : 'failed'}), falling back`);
      return null;
    }
    return { spec, model: String((r as any).model || 'gemini') };
  } catch (e: any) {
    console.warn('[model3d] Gemini design threw', String(e?.message || e).slice(0, 160));
    return null;
  }
}

const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64');

export function registerModel3dAiRoutes(app: express.Express) {
  app.post('/api/model3d/generate', async (req, res, next) => {
    const prompt = String(req.body?.prompt || '').trim().slice(0, 2000);
    const uploaded = extractRequestImage(req.body);
    if (!prompt && !uploaded) return next();
    try {
      const t0 = Date.now();
      const detailed = req.body?.quality === 'detailed';
      const realisticFirst = detailed && (!isBuildingPrompt(prompt) || !!uploaded);
      if (realisticFirst) {
        try {
          const real = await tryRealModel3d({ prompt, image: uploaded, signal: AbortSignal.timeout(95_000), providerBudgetMs: 80_000 });
          if (real) return res.json(real);
        } catch (e: any) {
          console.warn('[model3d] detailed provider unavailable', String(e?.message || e).slice(0, 160));
        }
      }
      // A part plan retains separate walls, fixtures and room components for architecture.
      const gem = await geminiDesign(prompt, uploaded);
      if (gem) return res.json(craftPayload(prompt || gem.spec.title, gem.spec, t0, `gemini/${gem.model}`));
      try {
        const real = realisticFirst ? null : await tryRealModel3d({ prompt, image: uploaded });
        if (real) {
          console.log(`[model3d] realistic ${real.model} ${real.stats.bytes}B in ${Date.now() - t0}ms`);
          return res.json(real);
        }
      } catch (e: any) {
        console.warn('[model3d] realistic chain threw', String(e?.message || e).slice(0, 160));
      }
      if (!prompt) {
        if (detailed) return res.status(503).json({ ok: false, error: 'No usable model was produced from the reference. Try a clearer image or add a description.' });
        // Preserve legacy image-only behavior outside the studio.
        return res.json(craftPayload('3D model', { title: '3D model', parts: proceduralHouse() }, t0));
      }
      const r = await callGeminiThenStark({
        messages: [{ role: 'user', content: prompt }],
        systemInstruction: SYS,
        maxTokens: 8000,
        temperature: 0.25,
        chainName: '3d-model',
        startAt: 'neon',
        totalTimeoutMs: detailed ? 35_000 : 90_000,
      });
      let spec = r.ok ? parseParts(r.text) : null;
      const thin = !spec || spec.parts.length < (isBuildingPrompt(prompt) ? 8 : 2);
      if (thin) {
        if (detailed) return res.status(503).json({ ok: false, error: 'No detailed model passed checks. The local draft is still available.' });
        const why = !spec ? (r.ok ? 'unparsed' : 'llm-failed') : `${spec.parts.length}-parts`;
        const title = (spec?.title || prompt.slice(0, 60) || '3D model').trim();
        console.warn(`[model3d] Craft ${why}, using procedural ${isBuildingPrompt(prompt) ? 'house' : 'fallback'}`);
        spec = {
          title,
          parts: isBuildingPrompt(prompt) ? proceduralHouse(title) : (spec?.parts?.length ? spec.parts : proceduralHouse(title)),
        };
      }
      return res.json(craftPayload(prompt, spec as { title: string; parts: Part[] }, t0));
    } catch (e: any) {
      console.error('[model3d] AI build failed', String(e?.message || e).slice(0, 160));
      if (req.body?.quality === 'detailed') return res.status(503).json({ ok: false, error: 'Detailed model generation did not finish. The local draft is still available.' });
      try {
        const t0 = Date.now();
        const title = prompt.slice(0, 60) || '3D model';
        return res.json(craftPayload(prompt || title, { title, parts: proceduralHouse(title) }, t0));
      } catch {
        return next();
      }
    }
  });
}
