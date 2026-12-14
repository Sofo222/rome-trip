/* Rome 3D cinematic tour. CesiumJS + Google Photorealistic 3D Tiles. */
(() => {
"use strict";
const C = Cesium;
const { PTS, DAYS, ROUTES } = window.TRIP;
const X = window.EXTRAS;
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const store = { get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }, set(k, v) { try { localStorage.setItem(k, v); } catch (e) {} } };
const DEMO = new URLSearchParams(location.search).has("demo");
const FORCEGROUND = new URLSearchParams(location.search).has("ground"); // test: drape lines on the globe
const DAYCOL = ["#1f9d6b", "#1f9d6b", "#1f9d6b", "#1f9d6b", "#1f9d6b"]; // travelled part: the site's green
const MODE = { walk: "🚶", metro: "🚇", taxi: "🚕", visit: "🏛" };
const LEAD = "#29b6ff"; // the glowing blue "road ahead"
const GROUND = DEMO ? 0 : 72; // ellipsoid height estimate for Rome streets (geoid ≈ 48 m + ground)

/* ---------------- data: days → stops, legs, paths ---------------- */
// Day 22 has only a departure list; give it a hotel → airport flight.
const D22 = DAYS[4];
if (!D22.seq) {
  D22.seq = [
    { k: "H", t: "3 שעות לפני", n: "יוצאים מהמלון לשדה", m: "המלון", dep: D22.dep },
    { mode: "taxi", g: "31.9 ק\"מ · 43 דק' נסיעה", x: "במחיר קבוע של כ־€55.", from: "The Code Hotel, Via Sistina 79, Roma", to: "Fiumicino Airport" },
    { k: "FCO", t: "טיסה", n: "טסים הביתה", m: "פיומיצ'ינו", s: "להתראות, רומא.", far: 1 },
  ];
}
const ll = (k) => PTS[k];
const dist = (a, b) => { const dy = (a[0] - b[0]) * 111320, dx = (a[1] - b[1]) * 111320 * Math.cos(a[0] * Math.PI / 180); return Math.hypot(dx, dy); };
const bearing = (a, b) => Math.atan2((b[1] - a[1]) * Math.cos(a[0] * Math.PI / 180), b[0] - a[0]); // radians, 0 = north
const parseM = (g) => { const km = g && g.match(/([\d.]+) ק"מ/), m = g && g.match(/(\d+) מ'/); return km ? parseFloat(km[1]) * 1000 : m ? +m[1] : 0; };

function buildDay(d, di) {
  const stops = [], legs = [];
  d.seq.forEach((x, i) => {
    if (x.k) stops.push({ ...x, si: i, ll: ll(x.k) });
  });
  for (let s = 0; s < stops.length - 1; s++) {
    const a = stops[s], b = stops[s + 1];
    const leg = d.seq[a.si + 1];
    const L = leg && !leg.k ? leg : { mode: "walk", g: "" };
    const parts = []; // [{pts:[[lat,lng]..], kind:'ground'|'arc'}]
    const r = L.r && ROUTES[L.r];
    if (r) {
      if (dist(a.ll, r[0]) > 300) parts.push({ kind: L.mode === "metro" ? "metro" : "arc", pts: [a.ll, r[0]] });
      const g = r.slice();
      if (dist(a.ll, g[0]) <= 300 && dist(a.ll, g[0]) > 3) g.unshift(a.ll);
      if (dist(b.ll, g[g.length - 1]) > 3) g.push(b.ll);
      parts.push({ kind: "ground", pts: g });
    } else if (L.mode === "metro") {
      parts.push({ kind: "metro", pts: [a.ll, b.ll] });
    } else if (L.mode === "taxi") {
      parts.push({ kind: "arc", pts: [a.ll, b.ll] }); // replaced by the real road when the routing service answers
    } else {
      parts.push({ kind: "ground", pts: [a.ll, b.ll] });
    }
    let len = 0;
    parts.forEach((p) => { p.len = 0; for (let i = 1; i < p.pts.length; i++) p.len += dist(p.pts[i - 1], p.pts[i]); p.len = Math.max(p.len, 1); len += p.len; });
    legs.push({ ...L, a, b, parts, len, walkM: L.mode === "walk" ? parseM(L.g) : 0 });
  }
  // cumulative positions along the whole day (for the scrubber)
  let acc = 0;
  stops.forEach((s, i) => { s.at = acc; if (legs[i]) { legs[i].at = acc; acc += legs[i].len; } });
  const total = acc || 1;
  // scrubber runs on the clock of the plan (by stop times), falling back to even spacing
  const mins = stops.map((s) => /^\d\d:\d\d$/.test(s.t) ? +s.t.slice(0, 2) * 60 + +s.t.slice(3) : null);
  const timed = mins.every((m, i) => m !== null && (i === 0 || m > mins[i - 1]));
  stops.forEach((s, i) => (s.f = timed ? (mins[i] - mins[0]) / Math.max(1, mins[mins.length - 1] - mins[0]) : i / Math.max(1, stops.length - 1)));
  legs.forEach((l, i) => { l.f0 = stops[i].f; l.f1 = stops[i + 1].f; });
  const walkTotal = legs.reduce((m, l) => m + l.walkM, 0);
  return { d, di, stops, legs, total, walkTotal, col: DAYCOL[di] };
}
const PLAN = DAYS.map(buildDay);

// point at distance u (0..1) along a leg; returns [lat,lng,heading,partKind,partU]
function legPoint(leg, u) {
  let t = u * leg.len;
  for (const p of leg.parts) {
    if (t <= p.len || p === leg.parts[leg.parts.length - 1]) {
      let walked = 0;
      for (let i = 1; i < p.pts.length; i++) {
        const sl = dist(p.pts[i - 1], p.pts[i]);
        if (walked + sl >= t || i === p.pts.length - 1) {
          const k = sl ? Math.min(1, Math.max(0, (t - walked) / sl)) : 0;
          const A = p.pts[i - 1], B = p.pts[i];
          return [A[0] + (B[0] - A[0]) * k, A[1] + (B[1] - A[1]) * k, bearing(A, B), p.kind, Math.min(1, t / p.len)];
        }
        walked += sl;
      }
    }
    t -= p.len;
  }
  const s = leg.b.ll; return [s[0], s[1], 0, "ground", 1];
}

/* ---------------- roads for taxi legs ---------------- */
async function roadFor(a, b) {
  const key = "rome3d-road-" + a.join(",") + ";" + b.join(",");
  const c = store.get(key); if (c) try { return JSON.parse(c); } catch (e) {}
  const url = `https://routing.openstreetmap.de/routed-car/route/v1/driving/${a[1]},${a[0]};${b[1]},${b[0]}?overview=full&geometries=geojson`;
  const j = await (await fetch(url)).json();
  const pts = j.routes[0].geometry.coordinates.map((q) => [+q[1].toFixed(6), +q[0].toFixed(6)]);
  store.set(key, JSON.stringify(pts));
  return pts;
}
async function upgradeTaxis(P) {
  let changed = false;
  for (const l of P.legs) {
    if (l.mode !== "taxi" || l.road) continue;
    try {
      const pts = await roadFor(l.a.ll, l.b.ll);
      if (pts.length < 2) continue;
      pts.unshift(l.a.ll); pts.push(l.b.ll);
      let len = 0; for (let i = 1; i < pts.length; i++) len += dist(pts[i - 1], pts[i]);
      l.parts = [{ kind: "ground", pts, len }]; l.len = len; l.road = true; changed = true;
    } catch (e) { console.warn("[rome3d] road", e); }
  }
  return changed;
}

/* ---------------- viewer ---------------- */
let viewer, scene, camera, tileset = null;
const heights = {}; // stop key → sampled ellipsoid height

function hOf(k) { return heights[k] ?? GROUND; }
function cart(lat, lng, h) { return C.Cartesian3.fromDegrees(lng, lat, h); }

// weak connection (or data saver on): stream coarser tiles
const PHONE = matchMedia("(max-width: 900px)").matches || /iPhone|iPad|Android/.test(navigator.userAgent);
const SLOWNET = (() => { const c = navigator.connection; return !!(c && (c.saveData || /(^|-)2g|3g/.test(c.effectiveType || ""))); })();
async function initViewer(token) {
  if (token) {
    if (/^AIza/.test(token)) C.GoogleMaps.defaultApiKey = token;
    else C.Ion.defaultAccessToken = token;
  }
  viewer = new C.Viewer("globe", {
    globe: DEMO ? undefined : false,
    baseLayer: DEMO ? C.ImageryLayer.fromProviderAsync(C.TileMapServiceImageryProvider.fromUrl(C.buildModuleUrl("Assets/Textures/NaturalEarthII"))) : false,
    baseLayerPicker: false, geocoder: false, homeButton: false, sceneModePicker: false, navigationHelpButton: false,
    animation: false, timeline: false, fullscreenButton: false, infoBox: false, selectionIndicator: false,
    skyAtmosphere: new C.SkyAtmosphere(), msaaSamples: 1,
  });
  scene = viewer.scene; camera = viewer.camera;
  scene.renderError.addEventListener((sc, e) => reportError(e));
  scene.screenSpaceCameraController.enableCollisionDetection = true;
  // mouse like the city map: left-drag spins and tilts around the point under the cursor,
  // right-drag (or Shift+left) slides the map, wheel / pinch zooms
  { const ssc = scene.screenSpaceCameraController, T = C.CameraEventType, K = C.KeyboardEventModifier;
    ssc.tiltEventTypes = [T.LEFT_DRAG, T.MIDDLE_DRAG, T.PINCH, { eventType: T.LEFT_DRAG, modifier: K.CTRL }];
    ssc.rotateEventTypes = [T.RIGHT_DRAG, { eventType: T.LEFT_DRAG, modifier: K.SHIFT }];
    ssc.zoomEventTypes = [T.WHEEL, T.PINCH];
    ssc.lookEventTypes = [];
    viewer.canvas.addEventListener("contextmenu", (e) => e.preventDefault()); }
  if (DEMO) { scene.globe.baseColor = C.Color.fromCssColorString("#dfe6ee"); scene.globe.depthTestAgainstTerrain = false; }
  scene.postProcessStages.fxaa.enabled = true;
  // high-DPI screens: render at most 1.25× instead of the full pixel ratio
  viewer.useBrowserRecommendedResolution = false;
  viewer.resolutionScale = Math.min(window.devicePixelRatio || 1, 1.25);
  scene.fog.enabled = true; scene.fog.density = 0.0006;
  await C.GroundPolylinePrimitive.initializeTerrainHeights();
  if (!DEMO) {
    tileset = await C.createGooglePhotorealistic3DTileset({ onlyUsingWithGoogleGeocoder: true }, {
      maximumScreenSpaceError: SLOWNET ? 40 : 24,          // a bit less detail per tile → far fewer tiles to stream
      dynamicScreenSpaceError: true, dynamicScreenSpaceErrorDensity: 0.0012, dynamicScreenSpaceErrorFactor: 30, // far-away city (near the horizon) loads coarse
      foveatedScreenSpaceError: true, cullRequestsWhileMoving: true, cullRequestsWhileMovingMultiplier: 30,
      preloadFlightDestinations: true,
      // skip in-between levels: reach a sharp view with far fewer downloads
      // desktop: skip in-between levels and keep a big cache. Phones: Cesium defaults (skipping leaves blurry, stretched tiles there)
      ...(PHONE ? {} : { skipLevelOfDetail: true, baseScreenSpaceError: 1024, skipScreenSpaceErrorFactor: 16, skipLevels: 1,
        immediatelyLoadDesiredLevelOfDetail: false, loadSiblings: false,
        cacheBytes: 1536 * 1024 * 1024, maximumCacheOverflowBytes: 512 * 1024 * 1024 }),
    });
    scene.primitives.add(tileset);
  }
  camera.setView({ destination: C.Cartesian3.fromDegrees(12.4823, 41.8760, 2600), orientation: { heading: 0, pitch: C.Math.toRadians(-55), roll: 0 } }); // start over Rome, not from space: far fewer tiles
  scene.preRender.addEventListener(tick);
  // the user grabs the camera → stop orbit + autoplay
  const el = viewer.canvas;
  const grab = () => { if (S.mode === "orbit" || S.mode === "fly") userTakeover(); else if (S.mode === "street" && S.street) S.street.ready = false; };
  el.addEventListener("pointerdown", grab); el.addEventListener("wheel", grab, { passive: true });
  S.grab = grab;
}


async function sampleHeights(P) {
  if (DEMO || !tileset) return;
  const todo = P.stops.filter((s) => heights[s.k] === undefined);
  if (!todo.length) return;
  try {
    const cs = todo.map((s) => C.Cartographic.fromDegrees(s.ll[1], s.ll[0]));
    const res = await scene.sampleHeightMostDetailed(cs, [], 2);
    res.forEach((c, i) => { if (c && isFinite(c.height) && c.height > 20 && c.height < 250) heights[todo[i].k] = c.height; });
  } catch (e) { /* keep estimate */ }
}

/* ---------------- neon route material ---------------- */
const NEON = `
uniform vec4 color; uniform vec4 lead; uniform float progress; uniform float ahead; uniform float time; uniform float len; uniform float dash;
czm_material czm_getMaterial(czm_materialInput mi){
  czm_material m = czm_getDefaultMaterial(mi);
  float s = mi.st.s, t = mi.st.t;
  float reach = max(progress, ahead);
  if (s > reach) discard;
  float d = s * len;
  bool future = s > progress;
  if (dash > 0.5 && fract(d / 45.0) > 0.62) discard;
  float core = 1.0 - abs(t - 0.5) * 2.0;
  float glow = pow(core, 1.6);
  float hot = pow(core, 7.0);
  float head = (reach < 0.999) ? smoothstep(reach - 60.0/len, reach, s) : 0.0;
  float flow = 0.5 + 0.5 * sin(d / 9.0 - time * 5.0);
  vec3 base = future ? lead.rgb : color.rgb;
  float pulse = future ? pow(0.5 + 0.5 * sin(d / 14.0 - time * 7.0), 3.0) : 0.0;  // light running forward
  float wide = future ? pow(core, 0.9) : glow;                                    // the blue road glows wider
  vec3 c = mix(base, vec3(1.0), clamp(hot * 0.85 + head * 0.7 + flow * hot * 0.25 + pulse * 0.45, 0.0, 1.0));
  m.diffuse = c * 0.2;
  m.emission = c;
  m.alpha = clamp(wide * (future ? 0.85 + 0.15 * pulse : 0.95) + head * 0.4, 0.0, 1.0);
  return m;
}`;
let matId = 0;
function neonMaterial(col, len, dash) {
  return new C.Material({
    fabric: { type: "Neon" + (matId++), uniforms: { color: C.Color.fromCssColorString(col), lead: C.Color.fromCssColorString(LEAD), progress: 0, ahead: 0, time: 0, len, dash: dash ? 1 : 0 }, source: NEON },
    translucent: true,
  });
}

let routePrims = []; // per leg: [{prim, mat, part}]
function clearRoutes() { routePrims.flat().forEach((r) => scene.primitives.remove(r.prim)); routePrims = []; }
function densify(pts, step) {
  const out = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const A = pts[i - 1], B = pts[i], d = dist(A, B), n = Math.max(1, Math.round(d / step));
    for (let k = 1; k <= n; k++) out.push([A[0] + (B[0] - A[0]) * k / n, A[1] + (B[1] - A[1]) * k / n]);
  }
  return out;
}
// street heights along the route, sampled once per day from the 3D tiles (roof hits filtered out)
async function sampleRouteHeights(P) {
  if (DEMO || !tileset) return false;
  const parts = []; P.legs.forEach((l) => l.parts.forEach((p) => { if (p.kind !== "arc" && !p.hs) parts.push(p); }));
  if (!parts.length) return false;
  const jobs = [];
  parts.forEach((p) => { p.dense = p.dense || densify(p.pts, 6); for (let i = 0; i < p.dense.length; i += 4) jobs.push([p, i]); const L = p.dense.length - 1; if (L % 4) jobs.push([p, L]); });
  try {
    const res = await scene.sampleHeightMostDetailed(jobs.map(([p, i]) => C.Cartographic.fromDegrees(p.dense[i][1], p.dense[i][0])), [], 1);
    const per = new Map();
    jobs.forEach(([p, i], k) => { const c = res[k]; if (!per.has(p)) per.set(p, []); if (c && isFinite(c.height) && c.height > 15 && c.height < 250) per.get(p).push([i, c.height]); });
    per.forEach((arr, p) => {
      if (!arr.length) return;
      const raw = arr.map((x) => x[1]);
      const lo = raw.map((h, k) => Math.min(...raw.slice(Math.max(0, k - 2), k + 3))); // street level, not roofs
      const hs = new Array(p.dense.length);
      for (let k = 0; k < arr.length; k++) {
        const [i0, h0] = [arr[k][0], lo[k]], nx = arr[k + 1];
        if (!nx) { for (let i = i0; i < hs.length; i++) hs[i] = h0; break; }
        const [i1, h1] = [nx[0], lo[k + 1]];
        for (let i = i0; i < i1; i++) hs[i] = h0 + (h1 - h0) * (i - i0) / (i1 - i0);
      }
      for (let i = 0; i < arr[0][0]; i++) hs[i] = lo[0];
      p.hs = hs;
    });
    return true;
  } catch (e) { console.warn("[rome3d] route heights", e); return false; }
}
// routes are drawn on top of everything (no depth test), like a navigation line,
// so buildings never hide them
const ONTOP = { depthTest: { enabled: false }, depthMask: false, blending: C.BlendingState.ALPHA_BLEND };
function drawRoutes(P) {
  clearRoutes();
  P.legs.forEach((leg) => {
    const list = [];
    leg.parts.forEach((p) => {
      const mat = neonMaterial(P.col, p.len, p.kind !== "ground");
      const pts = [];
      if (p.kind === "arc") {
        const A = p.pts[0], B = p.pts[p.pts.length - 1], n = 64, H = Math.min(1600, Math.max(120, p.len * 0.18));
        const ha = hOf(leg.a.k), hb = hOf(leg.b.k);
        for (let i = 0; i <= n; i++) { const u = i / n; pts.push(cart(A[0] + (B[0] - A[0]) * u, A[1] + (B[1] - A[1]) * u, ha + (hb - ha) * u + 20 + Math.sin(Math.PI * u) * H)); }
      } else {
        p.dense = p.dense || densify(p.pts, 6);
        p.dense.forEach((q, i) => pts.push(cart(q[0], q[1], (p.hs ? p.hs[i] : GROUND) + 2)));
      }
      const prim = new C.Primitive({
        geometryInstances: new C.GeometryInstance({ geometry: new C.PolylineGeometry({ positions: pts, width: p.kind === "arc" ? 8 : 12, vertexFormat: C.PolylineMaterialAppearance.VERTEX_FORMAT, arcType: C.ArcType.NONE }) }),
        appearance: new C.PolylineMaterialAppearance({ material: mat, translucent: true, renderState: ONTOP }), asynchronous: false,
      });
      scene.primitives.add(prim);
      list.push({ prim, mat, part: p });
    });
    routePrims.push(list);
  });
}
// set how much of leg i is drawn (0..1)
function setLegProgress(i, u, ahead) {
  const list = routePrims[i]; if (!list) return;
  const leg = S.P.legs[i]; let t = u * leg.len, a = (ahead ?? u) * leg.len;
  const cl = (x) => Math.max(0, Math.min(1, x));
  list.forEach((r) => { r.mat.uniforms.progress = cl(t / r.part.len); r.mat.uniforms.ahead = cl(a / r.part.len); t -= r.part.len; a -= r.part.len; });
}

/* ---------------- HTML overlay: pins, chips, dot ---------------- */
const overlay = $("overlay");
let pins = [], chips = [], dot = null, couple = null;
function buildOverlay(P) {
  overlay.innerHTML = "";
  const seen = {};
  pins = P.stops.map((s, i) => {
    const el = document.createElement("div");
    el.className = "pin" + (s.star ? " fav" : "");
    el.innerHTML = `<i>${s.k === "H" ? "⌂" : i + 1}</i><span>${esc(s.m || s.n)}</span>`;
    el.onclick = () => { if (i === S.i && S.mode !== "fly") return toggleStreet(); wantI = i; wantT = performance.now(); ignoreUntil = performance.now() + 2500; markActive(i); goTo(i, true); if (cards[i]) focusCard(cards[i]); };
    el.title = "לחיצה על המקום הנוכחי: מבט מהרחוב";
    // repeated stop (hotel at start and end): show only one pin, the later one takes over when current
    const dup = seen[s.k] !== undefined; seen[s.k] = i;
    overlay.appendChild(el);
    return { el, s, dup, pos: cart(s.ll[0], s.ll[1], hOf(s.k) + 12), w: 0 };
  });
  chips = P.legs.map((l) => {
    const el = document.createElement("div");
    el.className = "chip";
    el.textContent = `${MODE[l.mode] || "🚶"} ${l.g || ""}`.trim();
    overlay.appendChild(el);
    const m = legPoint(l, 0.5);
    return { el, pos: cart(m[0], m[1], (hOf(l.a.k) + hOf(l.b.k)) / 2 + (l.parts.some((p) => p.kind === "arc") ? 60 : 8)), leg: l };
  });
  dot = document.createElement("div"); dot.className = "dot"; overlay.appendChild(dot);
  // the two of us, walking the blue road (and waiting next to the stop)
  couple = document.createElement("div"); couple.className = "couple";
  couple.innerHTML = '<div class="cp"><img class="f0" src="img/couple0.svg" alt=""><img class="f1" src="img/couple1.svg" alt=""><img class="f2" src="img/couple2.svg" alt=""></div>';
  overlay.appendChild(couple);
}
const scratch = new C.Cartesian2();
function place(el, pos, dy) {
  const w = scene.cartesianToCanvasCoordinates(pos, scratch);
  const cw = viewer.canvas.clientWidth, chh = viewer.canvas.clientHeight;
  if (!w || w.x < -200 || w.y < -100 || w.x > cw + 200 || w.y > chh + 100) { el.style.visibility = "hidden"; return null; }
  // behind the camera?
  const v = C.Cartesian3.subtract(pos, camera.positionWC, new C.Cartesian3());
  if (C.Cartesian3.dot(v, camera.directionWC) < 0) { el.style.visibility = "hidden"; return null; }
  el.style.visibility = "visible";
  el.style.transform = `translate(${Math.round(w.x)}px,${Math.round(w.y)}px)` + (dy === null ? "" : ` translate(-50%,${dy})`);
  return w;
}
let frame = 0;
function updateOverlay() {
  if (!S.P) return;
  frame++;
  // refine pin heights from the rendered 3D tiles now and then
  if (false) pins.forEach((p) => {
    if (heights[p.s.k] !== undefined) return;
    const c = scene.clampToHeight(cart(p.s.ll[0], p.s.ll[1], 400));
    if (c) { const h = C.Cartographic.fromCartesian(c).height; if (h > 20 && h < 250) { heights[p.s.k] = h; p.pos = cart(p.s.ll[0], p.s.ll[1], h + 12); } }
  });
  const boxes = [];
  const cw = viewer.canvas.clientWidth, top = PHONE ? 104 : 112; // keep clear of the map header and switch
  // the photo card counts as taken space
  if (!$("polaroid").hidden && phBox) boxes.push(phBox);
  // current pin first, then stars, then the rest: simple collision hiding
  const order = pins.map((p, i) => i).sort((a, b) => (b === S.i) - (a === S.i) || (pins[b].s.star ? 1 : 0) - (pins[a].s.star ? 1 : 0) || a - b);
  order.forEach((i) => {
    const p = pins[i];
    const isCur = i === S.i;
    const hideDup = pins.some((q, j) => j !== i && q.s.k === p.s.k && (j === S.i || (!isCur && j > i && S.i !== i)));
    p.el.classList.toggle("cur", isCur);
    p.el.classList.toggle("done", i < S.i);
    if (hideDup && !isCur) { p.el.classList.add("hid"); return; }
    const w = place(p.el, p.pos, "calc(-100% - 8px)");
    if (!w) return;
    if (!p.bw || p.cw !== isCur) { p.bw = p.el.offsetWidth || 120; p.bh = p.el.offsetHeight || 34; p.cw = isCur; }
    const bw = p.bw, bh = p.bh;
    let box = [w.x - bw / 2, w.y - bh - 8, w.x + bw / 2, w.y - 8];
    if (!isCur && (box[1] < top || box[0] < 4 || box[2] > cw - 4)) { p.el.classList.add("hid"); return; } // cut by the edge or under the header
    if (isCur) { // the current stop: nudge it inside the map instead of letting it be cut
      const dx = Math.max(6 - box[0], 0) + Math.min(cw - 6 - box[2], 0), dy = Math.max(top - box[1], 0);
      if (dx || dy) { p.el.style.transform += ` translate(${Math.round(dx)}px,${Math.round(dy)}px)`; box = [box[0] + dx, box[1] + dy, box[2] + dx, box[3] + dy]; }
    }
    const hit = boxes.some((b) => !(box[2] < b[0] || box[0] > b[2] || box[3] < b[1] || box[1] > b[3]));
    p.el.classList.toggle("hid", hit && !isCur);
    if (!hit || isCur) boxes.push(box);
  });
  chips.forEach((c, i) => {
    const on = S.legDrawn[i] > 0.55;
    c.el.classList.toggle("on", on);
    if (on) place(c.el, c.pos, "-50%");
  });
  dot.classList.remove("on");
  const st = S.P.stops[S.i];
  // only touch the class when it changes: rewriting it every frame forces a style pass on iPhone
  let cc = "couple";
  if (S.dotPos) { cc = "couple on walk"; place(couple, S.dotPos, null); }
  else if ((S.mode === "orbit" || S.mode === "free") && st) {
    if (!st._cp) st._cp = cart(st.ll[0], st.ll[1], hOf(st.k));
    cc = "couple on stand"; place(couple, st._cp, null);
  }
  if (couple.className !== cc) couple.className = cc;
}

// (pin heights come from one sampleHeightMostDetailed call per day: no picking in the render loop)

/* ---------------- tour state machine ---------------- */
const S = { P: null, i: 0, mode: "idle", playing: false, orbit: null, flight: null, legDrawn: [], dotPos: null, dwellUntil: 0, scrub: null };
let last = performance.now();
let walkedShown = 0;

function tick() {
  try { tickInner(); } catch (e) { reportError(e); }
}
let errShown = false;
function reportError(e) {
  console.error("[rome3d]", e);
  if (errShown) return; errShown = true;
  const m = document.createElement("div");
  m.style.cssText = "position:fixed;left:16px;bottom:140px;z-index:30;max-width:420px;background:#fff;border-radius:14px;padding:10px 14px;box-shadow:0 6px 24px rgba(0,0,0,.2);font-size:13px;direction:ltr;text-align:left";
  m.textContent = "Rome3D error: " + (e && (e.stack || e.message) || e);
  document.body.appendChild(m);
}
function tickInner() {
  const now = performance.now(), dt = Math.min(0.1, (now - last) / 1000); last = now;
  // while the camera travels, ask for coarser tiles: less work per frame, smoother motion; full detail on arrival
  if (tileset) { const moving = S.mode === "fly"; if (moving !== S.wasMoving) { S.wasMoving = moving; tileset.maximumScreenSpaceError = (SLOWNET ? 40 : 24) * (moving && !PHONE ? 1.5 : 1); } }
  const t = now / 1000;
  routePrims.forEach((l) => l.forEach((r) => (r.mat.uniforms.time = t)));
  if (S.mode === "fly" && S.flight && S.flight.chase) {
    chaseTick(now);
  } else if (S.mode === "fly" && S.flight) {
    const f = S.flight, u = Math.min(1, (now - f.t0) / f.ms);
    const e = u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2; // ease in-out cubic
    const lu = Math.min(1, Math.max(0, (e - 0.05) / 0.85));
    if (f.leg !== undefined) {
      setLegProgress(f.leg, lu, Math.min(1, u / 0.3)); S.legDrawn[f.leg] = lu;
      const lp = legPoint(S.P.legs[f.leg], lu);
      const L = S.P.legs[f.leg];
      const hh = lp[3] === "arc" ? hOf(L.a.k) + 20 + Math.sin(Math.PI * lp[4]) * Math.min(1600, Math.max(120, L.parts[0].len * 0.18)) : hOf(L.a.k) + (hOf(L.b.k) - hOf(L.a.k)) * lu + 3;
      S.dotPos = lu > 0 && lu < 1 ? cart(lp[0], lp[1], hh) : null;
    }
  } else if (S.mode === "street" && S.street && S.street.ready) {
    const st = S.street; st.t += dt;
    camera.setView({ destination: st.pos, orientation: { heading: st.h + Math.sin(st.t * 0.22) * 0.16, pitch: st.p + Math.sin(st.t * 0.13) * 0.03, roll: 0 } });
  } else if (S.mode === "orbit" && S.orbit) {
    const o = S.orbit;
    o.h += o.rate * dt;
    o.r += (o.r1 - o.r) * Math.min(1, dt * 0.4);
    camera.lookAt(o.center, new C.HeadingPitchRange(o.h, o.p, o.r));
    if (S.playing && now > S.dwellUntil) next();
  } else if (S.mode === "scrub" && S.scrub) {
    const s = S.scrub;
    s.cur = s.cur ? C.Cartesian3.lerp(s.cur, s.target, Math.min(1, dt * 6), new C.Cartesian3()) : s.target;
    let dh = s.heading - s.h; dh = Math.atan2(Math.sin(dh), Math.cos(dh)); s.h += dh * Math.min(1, dt * 3);
    camera.lookAt(s.cur, new C.HeadingPitchRange(s.h, -0.62, 420));
  }
  updateWalked(dt);
  updateOverlay();
}

function walkedAt(stopIdx, legU) {
  const P = S.P; let m = 0;
  for (let i = 0; i < stopIdx && i < P.legs.length; i++) m += P.legs[i].walkM;
  if (legU && P.legs[stopIdx]) m += P.legs[stopIdx].walkM * legU;
  return m;
}
function updateWalked(dt) {
  if (!S.P) return;
  let target = walkedAt(S.i, 0);
  if (S.mode === "fly" && S.flight && S.flight.leg !== undefined) target = walkedAt(S.flight.leg, S.legDrawn[S.flight.leg] || 0);
  if (S.mode === "scrub" && S.scrubWalk !== undefined) target = S.scrubWalk;
  walkedShown += (target - walkedShown) * Math.min(1, dt * 5);
  if ($("km")) $("km").textContent = (walkedShown / 1000).toFixed(1);
}

function stopView(i) {
  const P = S.P, s = P.stops[i];
  const prev = P.stops[i - 1], nxt = P.stops[i + 1];
  // look in the direction we arrived from, so the camera feels like it travelled
  let h = prev ? bearing(prev.ll, s.ll) : nxt ? bearing(s.ll, nxt.ll) : 0.6;
  if (prev && dist(prev.ll, s.ll) < 60 && nxt) h = bearing(s.ll, nxt.ll);
  const far = s.k === "FCO";
  return {
    center: cart(s.ll[0], s.ll[1], hOf(s.k)),
    h, p: far ? -0.55 : s.star ? -0.2 : -0.26,
    r: far ? 2600 : s.star ? 190 : 240,
    rate: s.star ? 0.075 : 0.045,
  };
}

function freeCam() { camera.lookAtTransform(C.Matrix4.IDENTITY); }

function goTo(i, user) {
  const P = S.P; if (!P) return;
  i = Math.max(0, Math.min(P.stops.length - 1, i));
  if (user) { /* tapping a stop keeps play state */ }
  if (!viewer) { S.i = i; updateDock(); return; }
  const from = S.i, adjacent = i === from + 1, settled = S.mode === "orbit" && S.orbit;
  hideTitle(); hideCard();
  freeCam();
  camera.cancelFlight();
  // legs: everything before i fully drawn, after i hidden, except the leg we fly along
  P.legs.forEach((l, k) => { const v = k < i ? 1 : 0; if (!(adjacent && k === from)) { setLegProgress(k, v); S.legDrawn[k] = v; } });
  S.i = i; S.started = true;
  const v = stopView(i);
  const d = adjacent ? P.legs[from].len : 800;
  exitStreetUI();
  const L = adjacent ? P.legs[from] : null;
  if (settled && L && L.parts.every((p) => p.kind !== "arc") && L.len > 15) {
    // follow the route itself: the blue road runs ahead, the camera travels along it
    const startPose = { c: S.orbit.center, h: S.orbit.h, p: S.orbit.p, r: S.orbit.r };
    const ms = Math.round(Math.min(L.len > 3000 ? 16000 : 11500, Math.max(5200, 3600 + Math.sqrt(L.len) * 150)));
    S.mode = "fly";
    S.flight = { t0: performance.now(), ms, leg: from, chase: true, startPose, endPose: { c: v.center, h: v.h - 0.35, p: v.p, r: v.r * 1.35 }, v, i, ch: null };
    S.dotPos = null; updateDock();
    return;
  }
  const ms = Math.round(Math.min(10000, Math.max(3600, 2400 + Math.sqrt(d) * 110)));
  S.mode = "fly";
  S.flight = { t0: performance.now(), ms, leg: adjacent ? from : undefined };
  S.dotPos = null;
  updateDock();
  const hp = new C.HeadingPitchRange(v.h - 0.35, v.p, v.r * 1.35);
  camera.flyToBoundingSphere(new C.BoundingSphere(v.center, 1), {
    offset: hp, duration: ms / 1000,
    maximumHeight: adjacent ? Math.max(v.r * 1.4, Math.min(2200, d * 0.55 + 350)) : Math.max(v.r * 1.6, Math.min(2800, C.Cartesian3.distance(camera.position, v.center) * 0.45 + 400)), // stay low: a high arc streams the whole city
    easingFunction: C.EasingFunction.CUBIC_IN_OUT,
    complete: () => arrive(i, v),
    cancel: () => {},
  });
}

const smooth = (x) => { x = Math.max(0, Math.min(1, x)); return x * x * (3 - 2 * x); };
const angLerp = (a, b, w) => { let d = b - a; d = Math.atan2(Math.sin(d), Math.cos(d)); return a + d * w; };
function poseFromCamera(stop) {
  const c = cart(stop.ll[0], stop.ll[1], hOf(stop.k));
  return { c, h: camera.heading, p: Math.min(-0.2, camera.pitch), r: Math.max(150, Math.min(3000, C.Cartesian3.distance(camera.positionWC, c))) };
}
function chaseTick(now) {
  const f = S.flight, L = S.P.legs[f.leg];
  const T = Math.min(1, (now - f.t0) / f.ms);
  // 1) the blue road shoots ahead to the next place
  const ahead = smooth(T / 0.28);
  // 2) the camera travels along it, the day colour fills in behind
  const su = smooth((T - 0.14) / 0.74);
  setLegProgress(f.leg, su, ahead); S.legDrawn[f.leg] = su;
  const lp = legPoint(L, su), la = legPoint(L, Math.min(1, su + 0.12));
  const hh = hOf(L.a.k) + (hOf(L.b.k) - hOf(L.a.k)) * su;
  const pc = cart(lp[0], lp[1], hh);
  const hd = su < 0.999 ? bearing([lp[0], lp[1]], [la[0], la[1]]) : f.ch ? f.ch.h : lp[2];
  // smoothed heading of the chase camera
  // smooth heading and target by time, not by frame: same glide at 20 or 60 fps, corners get rounded off
  const dt = f.lt ? Math.min(0.1, (now - f.lt) / 1000) : 0; f.lt = now;
  if (!f.ch) f.ch = { h: f.startPose.h, c: C.Cartesian3.clone(pc) };
  f.ch.h = angLerp(f.ch.h, hd, 1 - Math.exp(-dt * 1.6));
  C.Cartesian3.lerp(f.ch.c, pc, 1 - Math.exp(-dt * 3.5), f.ch.c);
  const chase = { c: f.ch.c, h: f.ch.h, p: L.len > 3000 ? -0.6 : -0.36, r: Math.min(1400, 210 + L.len * 0.03) };
  const w1 = smooth(T / 0.2), w2 = smooth((T - 0.8) / 0.2);
  const A = f.startPose, B = f.endPose;
  const mix = (P, Q, w) => ({ c: C.Cartesian3.lerp(P.c, Q.c, w, new C.Cartesian3()), h: angLerp(P.h, Q.h, w), p: P.p + (Q.p - P.p) * w, r: P.r + (Q.r - P.r) * w });
  const pose = mix(mix(A, chase, w1), B, w2);
  camera.lookAt(pose.c, new C.HeadingPitchRange(pose.h, pose.p, pose.r));
  S.dotPos = su > 0.01 && su < 0.995 ? cart(lp[0], lp[1], hh + 3) : null;
  if (T >= 1) arrive(f.i, f.v);
}

/* ---- street view: drop to eye level and look up at the place ---- */
let streetBtn;
function exitStreetUI() { if (streetBtn) streetBtn.hidden = true; S.street = null; }
async function streetView() {
  const P = S.P, s = P.stops[S.i];
  if (!s || s.k === "FCO") return;
  setPlaying(false);
  const prevMode = S.mode;
  S.mode = "street"; S.street = { ready: false, t: 0, back: S.orbit };
  hideCard(); hideTitle();
  // candidates around the place: the lowest one is open street or piazza
  const cands = [];
  for (let k = 0; k < 16; k++) for (const dd of [28, 45, 65]) {
    const a = k * Math.PI / 8, dy = Math.cos(a) * dd, dx = Math.sin(a) * dd;
    cands.push([s.ll[0] + dy / 111320, s.ll[1] + dx / (111320 * Math.cos(s.ll[0] * Math.PI / 180)), dd]);
  }
  let best = null;
  if (!DEMO && tileset) {
    try {
      const res = await scene.sampleHeightMostDetailed(cands.map((c) => C.Cartographic.fromDegrees(c[1], c[0])), [], 1);
      res.forEach((c, k) => { if (c && isFinite(c.height) && (!best || c.height < best.h - 0.5 || (Math.abs(c.height - best.h) < 0.5 && cands[k][2] > best.c[2]))) best = { h: c.height, c: cands[k] }; });
    } catch (e) { /* fall back below */ }
  }
  if (S.mode !== "street") return; // the user moved on meanwhile
  if (!best) { const o = S.orbit; const a = (o ? o.h : 0) + Math.PI; best = { h: DEMO ? 0 : GROUND - 15, c: [s.ll[0] + Math.cos(a) * 90 / 111320, s.ll[1] + Math.sin(a) * 90 / 83000, 90] }; }
  const eye = best.h + 1.6;
  const top = Math.max(hOf(s.k), best.h + 18) + 8;
  const d = dist(best.c, s.ll);
  const h = bearing(best.c, s.ll);
  const p = Math.max(0.15, Math.min(0.8, Math.atan2(top - eye, d) * 0.85));
  const pos = cart(best.c[0], best.c[1], eye);
  freeCam();
  camera.flyTo({ destination: pos, orientation: { heading: h, pitch: p, roll: 0 }, duration: 4.2, easingFunction: C.EasingFunction.CUBIC_IN_OUT,
    complete: () => { if (S.mode === "street" && S.street) { Object.assign(S.street, { ready: true, pos, h, p }); } } });
  if (!streetBtn) {
    streetBtn = document.createElement("button");
    streetBtn.id = "streetBtn"; streetBtn.className = "play";
    streetBtn.innerHTML = "<span>⬆</span><b>חזרה למעלה</b>";
    streetBtn.onclick = leaveStreet;
    $("mapbox").appendChild(streetBtn);
  }
  streetBtn.hidden = false;
}
function leaveStreet() {
  if (S.mode !== "street") return;
  const i = S.i, v = stopView(i);
  exitStreetUI();
  S.mode = "fly"; S.flight = { t0: performance.now(), ms: 3500 }; S.back = true;
  camera.flyToBoundingSphere(new C.BoundingSphere(v.center, 1), { offset: new C.HeadingPitchRange(v.h - 0.35, v.p, v.r * 1.35), duration: 3.5, easingFunction: C.EasingFunction.CUBIC_IN_OUT, complete: () => arrive(i, v) });
}
function toggleStreet() { if (S.mode === "street") leaveStreet(); else if (S.mode === "orbit" || S.mode === "free") streetView(); }

function arrive(i, v) {
  if (S.i !== i) return;
  if (S.flight && S.flight.leg !== undefined) { setLegProgress(S.flight.leg, 1); S.legDrawn[S.flight.leg] = 1; }
  S.flight = null; S.dotPos = null;
  S.orbit = { center: v.center, h: v.h - 0.35, p: v.p, r: v.r * 1.35, r1: v.r, rate: v.rate };
  S.mode = "orbit";
  const s = S.P.stops[i];
  S.dwellUntil = performance.now() + (S.back ? 3000 : s.star ? 10500 : 8000); S.back = false;
  showTitle(s);
  updateDock();
}

function next() { if (!S.P) return; if (S.i >= S.P.stops.length - 1) { setPlaying(false); finale(); return; } goTo(S.i + 1); }
function prev() { if (!S.P) return; goTo(S.i - 1); }

function finale() {
  // pull back to see the whole day's neon line
  freeCam(); S.mode = "idle";
  const P = S.P;
  const pts = []; P.legs.forEach((l) => l.parts.forEach((p) => p.pts.forEach((q) => pts.push(cart(q[0], q[1], GROUND)))));
  if (!pts.length) return;
  const bs = C.BoundingSphere.fromPoints(pts);
  camera.flyToBoundingSphere(bs, { offset: new C.HeadingPitchRange(0.3, -0.75, bs.radius * 2.6 + 400), duration: 3.5, easingFunction: C.EasingFunction.CUBIC_IN_OUT });
}

function userTakeover() {
  if (S.mode === "fly") { camera.cancelFlight(); const f = S.flight; if (f && f.leg !== undefined) { setLegProgress(f.leg, 1); S.legDrawn[f.leg] = 1; } S.flight = null; S.dotPos = null; }
  freeCam(); S.mode = "free"; setPlaying(false);
}

function setPlaying(on) {
  S.playing = on;
  $("playIc").textContent = on ? "❚❚" : "▶";
  $("playTx").textContent = on ? "עצירה" : "סיור אוטומטי";
  if (on && S.mode === "street") { leaveStreet(); return; }
  if (on && S.mode !== "fly") { if (S.mode === "orbit") S.dwellUntil = performance.now() + 2500; else goTo(S.i); }
}

const gmaps = (l) => "https://www.google.com/maps/dir/?api=1&travelmode=" + (l.mode === "taxi" ? "driving" : l.mode === "metro" ? "transit" : "walking") + "&origin=" + encodeURIComponent(l.from) + "&destination=" + encodeURIComponent(l.to);
const gearth = (s) => `https://earth.google.com/web/@${s.ll[0]},${s.ll[1]},60a,450d,35y,0h,60t,0r`;
const photoCache = {};
async function photo(k) {
  const title = X.wiki[k]; if (!title) return null;
  if (photoCache[title] !== undefined) return photoCache[title];
  try {
    // pageimages returns a thumbnail in a size Wikimedia actually serves
    const u = "https://en.wikipedia.org/w/api.php?action=query&format=json&origin=*&redirects=1&prop=pageimages|info&inprop=url&piprop=thumbnail&pithumbsize=960&titles=" + encodeURIComponent(title);
    const j = await (await fetch(u)).json();
    const pg = Object.values((j.query && j.query.pages) || {})[0] || {};
    const src = pg.thumbnail && pg.thumbnail.source;
    photoCache[title] = src ? { src, page: pg.fullurl } : null;
  } catch (e) { photoCache[title] = null; }
  return photoCache[title];
}
function snapshot() {
  // a still from the 3D view, used when Wikipedia has no photo for the place
  return new Promise((res) => {
    const off = scene.postRender.addEventListener(() => { off(); try { res(viewer.canvas.toDataURL("image/jpeg", 0.82)); } catch (e) { res(null); } });
    scene.requestRender();
  });
}


/* ================= scroll-driven page ================= */
const listEl = $("panel");
let io = null, cards = [], ignoreUntil = 0;

function walkTotals(d) {
  let m = 0, t = 0;
  (d.seq || []).forEach((x) => { if (x.mode !== "walk") return; m += parseM(x.g); const mi = x.g.match(/(\d+) דק'/); t += mi ? +mi[1] : 0; });
  return { km: (m / 1000).toFixed(1), min: t };
}

const TAGS = {
  "18": ["venerdì", "נחיתה וערב ראשון ליד המלון"],
  "19": ["sabato", "הוותיקן, ובערב שוק נבונה"],
  "20": ["domenica", "הגטו, טרסטוורה וסדנת פסטה"],
  "21": ["lunedì", "מהקולוסיאום ועד טרווי"],
  "22": ["martedì", "בוקר טיסה, arrivederci"],
};
function renderTabs() {
  $("days").innerHTML = PLAN.map((P, i) => { const t = TAGS[P.d.d] || ["", P.d.title];
    return `<button class="day-btn tagb" role="tab" aria-selected="${P === S.P}" tabindex="${P === S.P ? 0 : -1}" style="--rot:${[-2, 1.5, -1, 2, -1.5][i % 5]}deg"><span class="tagin"><span class="tri"></span><b>${P.d.d}.12</b><small><span lang="it">${t[0]}</span> · ${esc(P.d.w)}</small><em>${esc(t[1])}</em></span></button>`; }).join("");
  const bs = [...$("days").querySelectorAll("button")];
  bs.forEach((b, i) => {
    b.onclick = () => { if (PLAN[i] !== S.P) { selectDay(i); $("plan").scrollIntoView({ behavior: "smooth" }); } };
    b.onkeydown = (e) => { const d = e.key === "ArrowLeft" ? 1 : e.key === "ArrowRight" ? -1 : 0; if (d) { e.preventDefault(); const j = (i + d + bs.length) % bs.length; selectDay(j); $("days").querySelectorAll("button")[j].focus(); } };
  });
  const sel = bs.find((b) => b.getAttribute("aria-selected") === "true");
  if (sel && innerWidth <= 900) sel.scrollIntoView({ block: "nearest", inline: "center" });
}

const narrow = () => innerWidth <= 900;
// bring a card to the reading line (below the sticky map on phones)
function focusCard(c) {
  if (!c) return;
  if (narrow()) { const mb = $("mapbox").getBoundingClientRect(); scrollTo({ top: c.getBoundingClientRect().top + scrollY - (Math.max(mb.bottom, 0) + 18), behavior: "smooth" }); }
  else c.scrollIntoView({ behavior: "smooth", block: "center" });
}
function renderList(P) {
  const d = P.d;
  let h = `<div class="dayhead"><h2>${esc(d.w)} ${d.d} בדצמבר</h2><p class="dayl">${esc(d.title)}</p>`;
  if (d.wx) h += `<p class="wx">${esc(d.wx)}</p>`;
  h += `<p class="note">${esc(d.note)}</p>`;
  if (X.dayFriend[d.d]) h += `<div class="friend"><span class="av">ח</span><span class="bb"><small>החבר</small>${esc(X.dayFriend[d.d])}</span></div>`;
  if (P.walkTotal) { const w = walkTotals(d); h += `<div class="totals"><span>סה"כ הליכה: ${w.km} ק"מ</span><span>כ־${Math.floor(w.min / 60)} שעות ו־${w.min % 60} דק' הליכה</span></div>`; }
  h += `<p class="howto">גוללים, והמצלמה טסה לכל תחנה לאורך הדרך.</p></div><div class="tlwrap"><div class="rail"><i id="railDone"></i><em id="railNext"></em></div>`;
  P.stops.forEach((s, i) => {
    const fr = X.friend[s.k];
    h += `<article class="sc${s.k === "H" ? " home" : ""}" data-i="${i}" tabindex="0">
      <span class="num">${s.k === "H" ? "⌂" : i + 1}</span>
      <div class="st"><time>${esc(s.t)}</time>${s.star ? '<span class="star">⭐ החבר</span>' : ""}</div>
      <h3>${esc(s.n)}</h3>
      ${s.s ? `<p class="s">${esc(s.s)}</p>` : ""}
      ${s.dep ? `<ul class="dep">${s.dep.map((x) => `<li><b>${esc(x[0])}</b> ${esc(x[1])}</li>`).join("")}</ul>` : ""}
      ${fr ? `<div class="friend"><span class="av">ח</span><span class="bb"><small>מהרשימה של החבר</small>${esc(fr)}</span></div>` : ""}
      ${s.todo ? `<span class="todo">📌 ${esc(s.todo)}</span>` : ""}
      <div class="acts">${s.k !== "FCO" ? `<button class="sv" type="button">🏛 מבט מהרחוב</button>` : ""}<a href="${gearth(s)}" target="_blank" rel="noopener">Google Earth</a></div>
    </article>`;
    const l = P.legs[i];
    if (l) {
      const md = { walk: "🚶 הליכה", metro: "🚇 מטרו", taxi: "🚕 מונית", visit: "🏛 בתוך האתר" }[l.mode] || "🚶 הליכה";
      h += `<div class="leg" data-l="${i}"><span class="g"><span class="md ${l.mode || "walk"}">${md}</span>${esc(l.g || "")}</span>${l.x ? `<span>${esc(l.x)}</span>` : ""}${l.from ? `<a href="${gmaps(l)}" target="_blank" rel="noopener">לבדוק ב־Google Maps</a>` : ""}</div>`;
    }
  });
  h += `</div><div class="tail"></div>`;
  listEl.innerHTML = h;
  cards = [...listEl.querySelectorAll(".sc")];
  cards.forEach((c) => {
    const i = +c.dataset.i;
    c.addEventListener("click", (e) => { if (e.target.closest("a,button")) return; focusCard(c); });
    c.addEventListener("keydown", (e) => { if (e.key === "Enter") focusCard(c); });
    const sv = c.querySelector(".sv");
    if (sv) sv.onclick = () => { if (VIEW !== "3d") { wantI = i; setView("3d", true); toggleStreetWhenReady(i); return; } if (S.i !== i) { want(i, true); setTimeout(() => toggleStreetWhenReady(i), 50); } else toggleStreet(); };
  });
  // the card crossing the middle of the screen is the active stop
  if (io) io.disconnect();
  io = new IntersectionObserver((ents) => {
    ents.forEach((e) => { if (e.isIntersecting) want(+e.target.dataset.i); });
  }, { rootMargin: narrow() ? "-58% 0px -36% 0px" : "-42% 0px -52% 0px" });
  cards.forEach((c) => io.observe(c));
}
function toggleStreetWhenReady(i) {
  const t = setInterval(() => { if (S.i !== i) return clearInterval(t); if (S.mode === "orbit") { clearInterval(t); streetView(); } }, 300);
  setTimeout(() => clearInterval(t), 20000);
}

// which map is showing: the city map (2D, default) or the real world (3D)
let VIEW = store.get("rome3d-view") === "3d" ? "3d" : "2d";
function setView(v, user) {
  VIEW = v; if (user) store.set("rome3d-view", v);
  const mb = $("mapbox"); mb.classList.toggle("v2d", v === "2d"); mb.classList.toggle("v3d", v === "3d");
  document.querySelectorAll(".viewsw button").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.v === v)));
  Map2D.active = v === "2d";
  try { applyView(v); } catch (e) { console.error("[rome3d] view switch", e); }
}
function applyView(v) {
  if (S.P && !(wantI >= 0 && wantI < S.P.stops.length)) wantI = 0;
  if (v === "2d") {
    if (S.playing) setPlaying(false);
    if (viewer) viewer.useDefaultRenderLoop = false;
    Map2D.init(); Map2D.resize();
    if (Map2D.day !== S.P.d.d) { Map2D.setDay(PLAN.indexOf(S.P)); Map2D.day = S.P.d.d; }
    Map2D.select(S.P.stops[wantI].si);
    $("playTx").textContent = Map2D.playing() ? "עצירה" : "ללכת את המסלול"; $("playIc").textContent = Map2D.playing() ? "❚❚" : "▶";
  } else {
    Map2D.stop();
    $("playTx").textContent = "סיור אוטומטי"; $("playIc").textContent = "▶";
    if (viewer) { viewer.useDefaultRenderLoop = true; if (S.mode !== "fly") { S.i = -99; goTo(wantI); } updateDock(); }
    else { const saved = cleanToken(window.ROME3D_TOKEN || store.get("rome3d-token") || ""); if (DEMO || saved) start3D(DEMO ? null : saved); else $("gate").hidden = false; }
  }
}
document.querySelectorAll(".viewsw button").forEach((b) => (b.onclick = (e) => { e.stopPropagation(); if (b.dataset.v !== VIEW || !$("mapbox").classList.contains("v" + VIEW)) setView(b.dataset.v, true); }));
Map2D.onPlay = (on) => { if (VIEW !== "2d") return; $("playTx").textContent = on ? "עצירה" : "ללכת את המסלול"; $("playIc").textContent = on ? "❚❚" : "▶"; };
// the 2D walker reached a new leg: follow it in the list (destination stop)
Map2D.onWalk = (seqI) => { const k = S.P.stops.findIndex((s) => s.si > seqI); if (k >= 0 && cards[k]) { ignoreUntil = performance.now() + 1500; wantI = k; markActive(k); focusCard(cards[k]); } };

// scrolling asks for a stop; the camera follows once things settle
let wantI = 0, wantT = 0;
function want(i, now) {
  if (performance.now() < ignoreUntil && i !== S.i) return;
  const changed = wantI !== i;
  wantI = i; wantT = performance.now() - (now ? 1000 : 0);
  markActive(i);
  if (VIEW === "2d" && S.P) { if (changed || now) { Map2D.select(S.P.stops[i].si); showTitle(S.P.stops[i]); } }
}
setInterval(() => {
  if (VIEW !== "3d" || !S.P || !viewer || wantI === S.i && S.mode !== "idle") return;
  if (performance.now() - wantT < 450) return; // still scrolling
  if (S.mode === "fly" && S.flight && S.flight.chase && wantI === S.i) return;
  if (S.playing && wantI !== S.i) setPlaying(false);
  if (wantI !== S.i || S.mode === "idle") goTo(wantI);
}, 120);

function markActive(i) {
  cards.forEach((c, k) => { c.classList.toggle("on", k === i); c.classList.toggle("done", k < i); });
  listEl.querySelectorAll(".leg").forEach((l) => { const k = +l.dataset.l; l.classList.toggle("next", k === i); l.classList.toggle("done", k < i); });
  // rail: green up to the active stop, blue glow to the next one
  const c = cards[i], n = cards[i + 1], wrap = listEl.querySelector(".tlwrap");
  if (c && wrap) {
    const top = (el) => el.offsetTop + 20;
    $("railDone").style.height = top(c) + "px";
    $("railNext").style.top = top(c) + "px";
    $("railNext").style.height = n ? top(n) - top(c) + "px" : "0px";
  }
}

// engine hooks
function hideTitle() {}
function hideCard() {}
function updateDock() {
  const P = S.P; if (!P) return;
  markActive(S.i);
  const s = P.stops[S.i]; if (!s || VIEW !== "3d") return;
  $("mapHead").innerHTML = `<b>${P.d.d}.12</b> · תחנה ${S.i + 1} מתוך ${P.stops.length} · <span dir="auto">${esc(s.t)}</span> · <span dir="auto">${esc(s.m || s.n)}</span>`;
  // keep the list in step when the tour moves by itself
  if (S.playing) {
    const c = cards[S.i];
    if (c) { ignoreUntil = performance.now() + 2500; wantI = S.i; focusCard(c); }
  }
}
let photoTok = 0;
function showTitle(s) {
  const tok = ++photoTok, ph = $("polaroid");
  ph.hidden = true;
  photo(s.k).then((p) => {
    if (tok !== photoTok || !p) return;
    const img = new Image();
    img.onload = () => { if (tok !== photoTok) return; ph.innerHTML = ""; ph.append(img); ph.insertAdjacentHTML("beforeend", `<span>${esc(s.m || s.n)}</span>`); ph.hidden = false; measurePhoto(); };
    img.src = p.src;
  });
}

// the photo card: tap to enlarge / shrink; its box keeps stop labels from hiding under it
let phBox = null;
function measurePhoto() {
  const ph = $("polaroid"); if (ph.hidden || !viewer) { phBox = null; return; }
  const r = ph.getBoundingClientRect(), g = viewer.canvas.getBoundingClientRect();
  phBox = [r.left - g.left - 4, r.top - g.top - 4, r.right - g.left + 4, r.bottom - g.top + 4];
}
$("polaroid").addEventListener("click", () => { $("polaroid").classList.toggle("big"); setTimeout(measurePhoto, 340); });
addEventListener("resize", () => setTimeout(measurePhoto, 200));
function selectDay(di) {
  const P = PLAN[di]; S.P = P; S.i = 0; S.started = true; S.legDrawn = P.legs.map(() => 0); walkedShown = 0;
  store.set("rome3d-day", di);
  renderTabs(); renderList(P);
  wantI = 0; wantT = performance.now();
  $("polaroid").hidden = true;
  Map2D.setDay(di); Map2D.day = P.d.d;
  if (VIEW === "2d") { Map2D.fit(); }
  updateDock();
  if (!viewer) return;
  exitStreetUI(); camera.cancelFlight();
  drawRoutes(P); buildOverlay(P);
  setPlaying(false);
  Promise.all([sampleHeights(P), upgradeTaxis(P)]).then(() => sampleRouteHeights(P)).then(() => { if (S.P === P) { buildOverlay(P); drawRoutes(P); P.legs.forEach((l, k) => setLegProgress(k, S.legDrawn[k])); } });
  freeCam(); S.mode = "fly"; S.flight = { t0: performance.now(), ms: 3000 };
  const v = stopView(0);
  camera.flyToBoundingSphere(new C.BoundingSphere(v.center, 1), {
    offset: new C.HeadingPitchRange(v.h - 0.35, v.p, v.r * 1.35), duration: 3,
    easingFunction: C.EasingFunction.CUBIC_IN_OUT, complete: () => { if (S.P === P) arrive(S.i === 0 ? 0 : S.i, stopView(S.i)); },
  });
}

$("play").onclick = () => { if (VIEW === "2d") Map2D.play(); else setPlaying(!S.playing); };
$("allDay").onclick = () => { if (VIEW === "2d") { Map2D.stop(); Map2D.fit(); } else { setPlaying(false); finale(); } };

/* ---------------- 3D start (token) ---------------- */
// remember which network requests failed (host + path only, never the query with the key)
const failedReq = [];
(function () {
  const note = (st, u) => { try { const x = new URL(u, location.href); if (st >= 400 || st === 0) failedReq.push(st + " " + x.host + x.pathname.slice(0, 40)); } catch (e) {} };
  const op = XMLHttpRequest.prototype.open, sd = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (m, u) { this.__u = u; return op.apply(this, arguments); };
  XMLHttpRequest.prototype.send = function () { this.addEventListener("readystatechange", () => { if (this.readyState === 4) note(this.status, this.__u); }); return sd.apply(this, arguments); };
  const f = window.fetch; if (f) window.fetch = function (u) { return f.apply(this, arguments).then((r) => { note(r.status, r.url || String(u && u.url || u)); return r; }); };
})();
// ask Cesium ion directly what it thinks of the token, and say it in plain words
async function diagnoseToken(token) {
  if (!token) return "לא הודבק טוקן.";
  if (/^AIza/.test(token)) return "מפתח Google נדחה או שהתלת־ממד לא נטען. כדאי לבדוק שב־Google Cloud מופעל Map Tiles API, ושאם יש הגבלת אתרים היא כוללת " + location.origin + "/*";
  if (!/^eyJ/.test(token)) return "זה לא נראה כמו טוקן של Cesium ion (טוקן תקין מתחיל ב־eyJ). אורך שהודבק: " + token.length + " תווים.";
  try {
    const r = await fetch("https://api.cesium.com/v1/assets/2275207/endpoint?access_token=" + encodeURIComponent(token));
    let j = {}; try { j = await r.json(); } catch (x) {}
    if (r.ok) return "הטוקן תקין וה־Google 3D Tiles זמינים, אבל התלת־ממד לא נטען במכשיר הזה (כנראה זיכרון או WebGL).";
    const m = (j.code || "") + " " + (j.message || "");
    if (r.status === 404) return "הטוקן תקין, אבל Google Photorealistic 3D Tiles לא נוסף לחשבון: ב־Cesium ion, Asset Depot, מחפשים Google Photorealistic 3D Tiles ולוחצים Add to my assets. (" + m.trim() + ")";
    if (r.status === 401 || r.status === 403) return "Cesium ion דחה את הטוקן (" + r.status + " " + m.trim() + "). אורך שהודבק: " + token.length + " תווים.";
    return "תשובה לא צפויה מ־Cesium ion: " + r.status + " " + m.trim();
  } catch (x) { return "אין חיבור ל־Cesium ion מהמכשיר הזה (" + (x && x.message || x) + ")."; }
}
// pasted text can hold the token several times, or extra words around it: keep one clean token
function cleanToken(t) {
  t = String(t || "").replace(/[^\x21-\x7E]/g, "");
  if (/^AIza/.test(t)) return t.slice(0, 39);
  const m = t.match(/eyJhbGciOi[\w-]*\.[\w-]+\.[\w-]{43}/g) || t.match(/eyJ[\w-]+\.[\w-]+\.[\w-]{43}/g);
  return m ? m[m.length - 1] : t;
}
$("token").addEventListener("focus", (e) => e.target.select());
$("token").addEventListener("paste", (e) => { const d = e.clipboardData && e.clipboardData.getData("text"); if (d) { e.preventDefault(); e.target.value = cleanToken(d); } });
async function start3D(token) {
  $("gate").hidden = true; $("loading").hidden = false;
  try { await initViewer(token); }
  catch (e) {
    console.error(e);
    if (viewer) { viewer.destroy(); viewer = null; }
    $("loading").hidden = true; $("gate").hidden = false;
    const raw = String((e && (e.message || e.statusCode)) || e || "");
    $("gateMsg").textContent = "בודק את הטוקן…";
    const fails = failedReq.slice(-3).join(" | ");
    diagnoseToken(token).then((why) => { $("gateMsg").textContent = why + (raw ? "  [" + raw.slice(0, 120) + "]" : "") + (fails ? "  {" + fails + "}" : ""); });
    return false;
  }
  $("loading").hidden = true; $("mapbox").classList.add("ready3d");
  if (VIEW !== "3d") viewer.useDefaultRenderLoop = false;
  selectDay(PLAN.indexOf(S.P));
  return true;
}
let d0 = +(store.get("rome3d-day") ?? 0); if (!(d0 >= 0 && d0 < PLAN.length)) d0 = 0;
$("gate").hidden = true;
selectDay(d0);
setView(VIEW);
$("gate").onsubmit = async (e) => {
  e.preventDefault(); const v = cleanToken($("token").value); $("token").value = v; if (!v) return;
  store.set("rome3d-token", v);
  if (!(await start3D(v))) store.set("rome3d-token", "");
};
addEventListener("error", (e) => reportError(e.error || e.message));
addEventListener("unhandledrejection", (e) => reportError(e.reason));
window.__tour = { S, PLAN, goTo, selectDay, setPlaying, want, get viewer() { return viewer; } };
// countdown in the header
(function () { const t = new Date("2026-12-18T00:00:00+01:00"), n = new Date(); const d = Math.ceil((t - n) / 864e5); const el = $("countdown"); if (el) el.textContent = d > 1 ? `עוד ${d} ימים` : d === 1 ? "מחר טסים!" : d > -5 ? "אתם ברומא!" : "היה כיף!"; })();
})();
