{
'use strict';

/* ================= Config ================= */
const PROFILES = {
  car:  { osrm: 'https://routing.openstreetmap.de/routed-car/',  gm: 'driving',   apple: 'd' },
  bike: { osrm: 'https://routing.openstreetmap.de/routed-bike/', gm: 'bicycling', apple: 'w' },
  foot: { osrm: 'https://routing.openstreetmap.de/routed-foot/', gm: 'walking',   apple: 'w' },
};
const PHOTON = 'https://photon.komoot.io/';
const NOMINATIM = 'https://nominatim.openstreetmap.org/';
const MAX_STOPS = 40;
const STORE = 'recorrido.v1';

/* ================= State ================= */
let S = { start: null, end: null, stops: [], endMode: 'fixed', mode: 'car', result: null, done: [] };
try { const raw = localStorage.getItem(STORE); if (raw) S = { ...S, ...JSON.parse(raw) }; } catch {}
const save = () => { try { localStorage.setItem(STORE, JSON.stringify(S)); } catch {} };
// Saved places: { id, label, name, sub, lat, lon }, kept on this phone only
const SAVED_KEY = 'recorrido.saved';
let SAVED = [];
try { SAVED = JSON.parse(localStorage.getItem(SAVED_KEY) || '[]'); } catch {}
const saveSaved = () => { try { localStorage.setItem(SAVED_KEY, JSON.stringify(SAVED)); } catch {} };
const near = (a, b) => Math.abs(a.lat - b.lat) < 0.0002 && Math.abs(a.lon - b.lon) < 0.0002; // ~20 m
const savedFor = p => p && SAVED.find(s => near(s, p));
const norm = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
let target = null;              // 'start' | 'stop' | 'end' while searching
let me = null;                  // last known position
let seq = 0;

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]));
const uid = () => Math.random().toString(36).slice(2, 9);

/* ================= Map ================= */
const dark = matchMedia('(prefers-color-scheme: dark)');
const map = L.map('map', { zoomControl: false, tapHold: true, zoomSnap: 0.25, attributionControl: true }).setView([-34.6037, -58.3816], 12);
// OpenStreetMap's own tiles: free, no key. Dark mode is drawn by inverting them in CSS.
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxZoom: 19,
  attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
}).addTo(map);

const markerLayer = L.layerGroup().addTo(map);
let lineLayer = null, meMarker = null;

const icon = (cls, txt = '') => L.divIcon({ className: '', html: `<div class="pin ${cls}">${esc(txt)}</div>`, iconSize: [30, 30], iconAnchor: [15, 15] });

function drawMarkers() {
  markerLayer.clearLayers();
  const sameEnd = S.endMode === 'loop';
  if (S.start) L.marker([S.start.lat, S.start.lon], { icon: icon(sameEnd && S.result ? 'start both' : 'start', ''), zIndexOffset: 1000 })
    .on('click', () => focusPlace(S.start)).addTo(markerLayer);
  if (S.end && S.endMode === 'fixed') L.marker([S.end.lat, S.end.lon], { icon: icon('end'), zIndexOffset: 900 })
    .on('click', () => focusPlace(S.end)).addTo(markerLayer);
  const order = S.result ? S.result.order : null;
  S.stops.forEach((p, i) => {
    const pos = order ? order.indexOf(p.id) : -1;
    const cls = pos >= 0 ? `ordered${S.done.includes(p.id) ? ' done' : ''}` : 'loose';
    L.marker([p.lat, p.lon], { icon: icon(cls, pos >= 0 ? pos + 1 : ''), zIndexOffset: 500 - i })
      .on('click', () => focusPlace(p)).addTo(markerLayer);
  });
}

function drawLine() {
  if (lineLayer) { lineLayer.remove(); lineLayer = null; }
  if (!S.result?.geometry) return;
  const ll = S.result.geometry.map(([x, y]) => [y, x]);
  lineLayer = L.layerGroup([
    L.polyline(ll, { color: getComputedStyle(document.documentElement).getPropertyValue('--paper').trim() || '#fff', weight: 9, opacity: .9, interactive: false }),
    L.polyline(ll, { color: dark.matches ? '#7d89ff' : '#3341f0', weight: 5, opacity: 1, interactive: false, className: 'route-line' }),
  ]).addTo(map);
}
// the one orchestrated moment: the new route draws itself once, after the map has settled
function animateLine() {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const p = document.querySelector('.route-line'); if (!p?.getTotalLength) return;
  const len = Math.ceil(p.getTotalLength()) + 2;
  p.style.transition = 'none'; p.style.strokeDasharray = len; p.style.strokeDashoffset = len;
  p.getBoundingClientRect();
  p.style.transition = 'stroke-dashoffset 1.1s cubic-bezier(.4,0,.2,1)'; p.style.strokeDashoffset = 0;
  const reset = () => { p.style.strokeDasharray = 'none'; p.style.transition = ''; };
  p.addEventListener('transitionend', reset, { once: true });
  map.once('zoomstart', reset);
}

function visiblePad() {
  if (innerWidth >= 900) return { tl: [420, 40], br: [40, 40] };
  // use where the sheet is going, not where it is mid-animation
  const shown = $('sheet').offsetHeight - snapY(snap);
  return { tl: [30, 70], br: [30, Math.max(40, shown + 20)] };
}
function fitAll() {
  const pts = [S.start, S.endMode === 'fixed' ? S.end : null, ...S.stops].filter(Boolean).map(p => [p.lat, p.lon]);
  if (S.result?.geometry) S.result.geometry.forEach(([x, y]) => pts.push([y, x]));
  if (!pts.length) return;
  const { tl, br } = visiblePad();
  if (pts.length === 1) { map.setView(pts[0], 15); return; }
  map.fitBounds(pts, { paddingTopLeft: tl, paddingBottomRight: br, maxZoom: 16 });
}
function focusPlace(p) {
  const { tl, br } = visiblePad();
  map.fitBounds([[p.lat, p.lon], [p.lat, p.lon]], { paddingTopLeft: tl, paddingBottomRight: br, maxZoom: 16 });
}

/* ================= Sheet (bottom drawer on phones) ================= */
const sheet = $('sheet');
let snap = 'half';
function snapY(name) {
  const h = sheet.offsetHeight;
  const peek = 214 + (parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--bot')) || 0);
  return { full: 0, half: Math.max(0, h - innerHeight * 0.52), peek: Math.max(0, h - peek) }[name];
}
function setSnap(name, anim = true) {
  snap = name;
  sheet.classList.toggle('anim', anim);
  sheet.style.setProperty('--y', snapY(name) + 'px');
}
const sheetGesture = {};
{
  // A touch on the handle or the search bar is a drag only once the finger moves more than a few
  // points: until then nothing happens, so a swipe that starts on the search field never opens it.
  let y0 = 0, start = 0, t0 = 0, dragging = false, moved = false;
  sheetGesture.moved = () => moved;
  const SLOP = 8;
  const down = e => {
    if (innerWidth >= 900 || e.target.closest('button')) return;
    dragging = true; moved = false; y0 = e.clientY; t0 = performance.now();
    start = parseFloat(sheet.style.getPropertyValue('--y')) || 0;
    sheet.classList.remove('anim');
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const move = e => {
    if (!dragging) return;
    if (!moved && Math.abs(e.clientY - y0) < SLOP) return;
    moved = true;
    const y = Math.max(0, Math.min(snapY('peek'), start + e.clientY - y0));
    sheet.style.setProperty('--y', y + 'px');
  };
  const up = e => {
    if (!dragging) return;
    dragging = false;
    const dy = e.clientY - y0, v = dy / Math.max(1, performance.now() - t0);
    const cur = parseFloat(sheet.style.getPropertyValue('--y')) || 0;
    if (!moved && e.target.closest?.('input')) return; // a tap on the search field: it opens on touchend
    if (!moved) { setSnap(snap === 'peek' ? 'half' : snap === 'half' ? 'full' : 'half'); return; }
    const names = ['full', 'half', 'peek'];
    let pick;
    if (Math.abs(v) > 0.5) { const i = names.indexOf(snap); pick = names[Math.max(0, Math.min(2, i + (v > 0 ? 1 : -1)))]; }
    else pick = names.reduce((a, b) => Math.abs(snapY(a) - cur) < Math.abs(snapY(b) - cur) ? a : b);
    setSnap(pick);
  };
  for (const el of [$('grab'), $('searchbar')]) {
    el.addEventListener('pointerdown', down);
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  }
  addEventListener('resize', () => setSnap(snap, false));
  // like Apple Maps: scrolling the list of a half-open sheet opens it fully
  $('body').addEventListener('scroll', e => { if (innerWidth < 900 && snap !== 'full' && e.target.scrollTop > 12) setSnap('full'); }, { passive: true });
}

/* ================= Toast ================= */
let toastT;
function toast(msg) {
  const t = $('toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 3200);
}

/* ================= Formatting ================= */
function fmtTime(s) {
  const m = Math.round(s / 60);
  if (m < 60) return `${Math.max(1, m)} min`;
  const h = Math.floor(m / 60), r = m % 60;
  return r ? `${h} h ${r} min` : `${h} h`;
}
const fmtKm = m => m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toLocaleString('es-AR', { maximumFractionDigits: m < 10000 ? 1 : 0 })} km`;

/* ================= Network ================= */
// Public map services occasionally answer 429/5xx or drop a request: retry with a short backoff
async function fetchJSON(url, { signal, tries = 3, body } = {}) {
  let last;
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, body ? { signal, method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : { signal });
      if (r.ok) return await r.json();
      last = new Error('http ' + r.status); last.status = r.status;
      if (r.status < 429 && r.status !== 408) break;
    } catch (e) { if (e.name === 'AbortError') throw e; last = e; }
    await new Promise(res => setTimeout(res, 600 * 2 ** i));
  }
  throw last;
}

/* ================= Search (Photon) ================= */
function placeFromFeature(f) {
  const p = f.properties, [lon, lat] = f.geometry.coordinates;
  const street = [p.street, p.housenumber].filter(Boolean).join(' ');
  const name = p.name || street || p.city || 'Punto en el mapa';
  const sub = [p.name ? street : '', p.district || p.locality, p.city, p.state].filter(Boolean)
    .filter((v, i, a) => a.indexOf(v) === i && v !== name).slice(0, 3).join(', ');
  return { id: uid(), name, sub, lat, lon };
}
let searchAbort;
// Photon is strict about every word matching, so when a query comes back empty we retry looser versions
function variants(q) {
  const words = q.replace(/[,;]+/g, ' ').split(/\s+/).filter(Boolean);
  const STOP = /^(de|del|la|las|el|los|y|en|av\.?|avenida|calle)$/i;
  const core = words.filter(w => !STOP.test(w));
  const out = [words.join(' '), core.join(' ')];
  for (let n = core.length - 1; n >= 1; n--) out.push(core.slice(0, n).join(' '));
  return [...new Set(out.filter(Boolean))].slice(0, 4);
}
async function search(q) {
  const my = ++seq;
  searchAbort?.abort(); searchAbort = new AbortController();
  const c = map.getCenter();
  try {
    for (const v of variants(q)) {
      const url = `${PHOTON}api/?q=${encodeURIComponent(v)}&limit=8&lat=${c.lat.toFixed(4)}&lon=${c.lng.toFixed(4)}&location_bias_scale=0.4`;
      const j = await fetchJSON(url, { signal: searchAbort.signal });
      if (my !== seq) return;
      if (j.features?.length) { renderHits(j.features.map(placeFromFeature)); return; }
    }
    renderHits([]);
  } catch (e) {
    if (e.name === 'AbortError') return;
    try { // backup geocoder, only used when Photon is down
      const vb = map.getBounds().pad(2);
      const j = await fetchJSON(`${NOMINATIM}search?format=jsonv2&addressdetails=1&limit=8&accept-language=es&viewbox=${vb.getWest()},${vb.getNorth()},${vb.getEast()},${vb.getSouth()}&q=${encodeURIComponent(q)}`, { signal: searchAbort.signal, tries: 1 });
      if (my !== seq) return;
      renderHits(j.map(r => {
        const a = r.address || {};
        const name = r.name || [a.road, a.house_number].filter(Boolean).join(' ') || r.display_name.split(',')[0];
        return { id: uid(), name, sub: r.display_name.split(',').slice(1, 4).join(',').trim(), lat: +r.lat, lon: +r.lon };
      }));
    } catch (e2) {
      if (e2.name !== 'AbortError') renderHits(null, 'No se pudo buscar. Revisá tu conexión e intentá de nuevo.');
    }
  }
}
async function reverse(lat, lon) {
  try {
    const j = await fetchJSON(`${PHOTON}reverse?lat=${lat}&lon=${lon}&limit=1`, { tries: 2 });
    if (j.features?.[0]) { const p = placeFromFeature(j.features[0]); p.lat = lat; p.lon = lon; return p; }
  } catch {}
  return { id: uid(), name: 'Punto en el mapa', sub: `${lat.toFixed(5)}, ${lon.toFixed(5)}`, lat, lon };
}

// Saved places that match what was typed: every word has to start a word of the label or the address
function savedMatches(q) {
  const words = norm(q).split(/[\s,]+/).filter(Boolean);
  const score = s => {
    const label = norm(s.label), all = `${label} ${norm(s.name)} ${norm(s.sub)}`.split(/[\s,]+/);
    if (!words.every(w => all.some(t => t.startsWith(w)))) return -1;
    return label.startsWith(words.join(' ')) ? 0 : words.every(w => label.split(/\s+/).some(t => t.startsWith(w))) ? 1 : 2;
  };
  return SAVED.map(s => [score(s), s]).filter(([n]) => n >= 0)
    .sort((a, b) => a[0] - b[0] || a[1].label.localeCompare(b[1].label, 'es')).map(([, s]) => s);
}
const fromSaved = s => ({ id: uid(), name: s.label, sub: [s.name !== s.label ? s.name : '', s.sub].filter(Boolean).join(', '), lat: s.lat, lon: s.lon });
const STAR = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M12 3.2l2.7 5.5 6 .9-4.4 4.2 1 6-5.3-2.8-5.3 2.8 1-6L3.3 9.6l6-.9z"/></svg>';

let hits = [], lastRemote = null;
// remote: results from the map search (null while nothing was searched). Saved matches always go first.
function renderHits(remote = lastRemote, err) {
  lastRemote = remote;
  const q = $('q').value.trim();
  const mine = q ? savedMatches(q) : [...SAVED].sort((a, b) => a.label.localeCompare(b.label, 'es'));
  hits = [...mine.map(fromSaved), ...(remote || [])];
  const out = [];
  if (mine.length) {
    out.push(`<li class="group">Guardados</li>`);
    mine.forEach((s, i) => out.push(`<li class="hit-saved"><button type="button" data-i="${i}"><span class="star on">${STAR}</span><span><b>${esc(s.label)}</b><small>${esc(fromSaved(s).sub)}</small></span></button><button type="button" class="row-act edit" data-edit="${esc(s.id)}" aria-label="Editar ${esc(s.label)}">Editar</button></li>`));
  }
  if (remote?.length) {
    if (mine.length) out.push(`<li class="group">En el mapa</li>`);
    remote.forEach((p, i) => out.push(`<li><button type="button" data-i="${mine.length + i}"><b>${esc(p.name)}</b><small>${esc(p.sub)}</small></button></li>`));
  }
  if (err) out.push(`<li class="empty">${esc(err)}</li>`);
  else if (remote && !remote.length && !mine.length) out.push(`<li class="empty">No encontramos ese lugar. Probá con la calle y la altura, o el nombre del barrio.</li>`);
  else if (!q && !mine.length) out.push(`<li class="empty">Tocá la estrella de una parada para guardarla con un nombre tuyo. Después la encontrás acá escribiendo ese nombre.</li>`);
  $('hits').innerHTML = out.join('');
}
const targetLabel = { start: 'el inicio', stop: 'una parada', end: 'el final' };
function renderTargetNote() {
  const opts = [['start', 'Inicio'], ['stop', 'Parada'], ['end', 'Final']].filter(([k]) => k !== 'end' || S.endMode === 'fixed');
  $('target-note').innerHTML = 'Agregar como ' + opts.map(([k, l]) => `<button type="button" data-t="${k}" aria-pressed="${k === target}">${l}</button>`).join('');
  $('q').placeholder = `Buscar ${targetLabel[target]}`;
}
function openSearch(t) {
  target = t || (!S.start ? 'start' : 'stop');
  document.body.classList.add('searching');
  $('results').hidden = false; $('cancel').hidden = false;
  renderTargetNote();
  if (!$('q').value) renderHits(null);
  if (innerWidth < 900) setSnap('full', false); // jump, so iOS never sees the field low on screen
}
function closeSearch() {
  target = null; seq++;
  document.body.classList.remove('searching');
  $('results').hidden = true; $('cancel').hidden = true;
  $('q').value = ''; $('q').placeholder = 'Buscar una parada'; $('q').blur();
  renderHits(null);
  if (innerWidth < 900) setSnap('half');
}

/* ================= Mutations ================= */
function invalidate() { S.result = null; S.done = []; }
function addPlace(p, as) {
  if (as === 'start') S.start = p;
  else if (as === 'end') { S.end = p; if (S.endMode !== 'fixed') S.endMode = 'fixed'; }
  else {
    if (S.stops.length >= MAX_STOPS) { toast(`Podés cargar hasta ${MAX_STOPS} paradas.`); return; }
    S.stops.push(p);
  }
  invalidate(); save(); render();
  const label = { start: 'Inicio', end: 'Final', stop: 'Parada' }[as] || 'Parada';
  toast(`${label}: ${p.name}`);
}
function removeStop(id) { S.stops = S.stops.filter(p => p.id !== id); invalidate(); save(); render(); }

/* ================= Rendering ================= */
function row({ cls, dot = '', place, ph, sub, act = '', data = '', liCls = '', key }) {
  const sv = key && place && savedFor(place);
  const star = key && place ? `<button type="button" class="row-act star${sv ? ' on' : ''}" data-save="${esc(key)}" aria-label="${sv ? `Guardado como ${esc(sv.label)}` : `Guardar ${esc(place.name)}`}">${STAR}</button>` : '';
  return `<li class="${liCls}">
    <button type="button" class="dot ${cls}" ${data} aria-label="${esc(ph || place?.name || '')}">${esc(dot)}</button>
    <button type="button" class="txt ${place ? '' : 'placeholder'}" ${data}><b>${esc(place ? place.name : ph)}</b>${sub ? `<small>${sub}</small>` : place?.sub ? `<small>${esc(place.sub)}</small>` : ''}</button>
    ${star}${act}
  </li>`;
}

function render() {
  const R = S.result;
  const ord = R ? R.order.map(id => S.stops.find(p => p.id === id)).filter(Boolean) : S.stops;
  const html = [];

  html.push(row({
    cls: 'start', place: S.start, ph: 'Elegí dónde arrancás', data: 'data-k="start"', key: 'start',
    act: S.start ? `<button type="button" class="row-act" data-rm="start" aria-label="Quitar inicio">×</button>` : `<button type="button" class="chip" data-me="1">Mi ubicación</button>`,
  }));

  ord.forEach((p, i) => {
    const leg = R?.legs?.[i];
    const done = R && S.done.includes(p.id);
    const sub = leg ? `<span class="leg">+${esc(fmtTime(leg.duration))}</span>${p.sub ? ' · ' + esc(p.sub) : ''}` : '';
    html.push(row({
      cls: `stop${done ? ' done' : ''}`, dot: R ? i + 1 : '', place: p, sub, key: p.id, data: `data-id="${esc(p.id)}"`, liCls: done ? 'done-row' : '',
      act: R ? `<a class="chip" href="${esc(appleLink(p))}" target="_blank" rel="noopener">Ir</a>` : `<button type="button" class="row-act" data-rm="${esc(p.id)}" aria-label="Quitar ${esc(p.name)}">×</button>`,
    }));
  });

  html.push(`<li><button type="button" class="dot add" data-add="stop" aria-label="Agregar parada">+</button><button type="button" class="txt placeholder" data-add="stop"><b>Agregar parada</b>${S.stops.length ? `<small>${S.stops.length} de ${MAX_STOPS}</small>` : ''}</button></li>`);

  if (S.endMode === 'fixed') {
    const leg = R?.legs?.[ord.length];
    html.push(row({
      cls: 'end', place: S.end, ph: 'Elegí dónde terminás', data: 'data-k="end"', key: 'end',
      sub: leg && S.end ? `<span class="leg">+${esc(fmtTime(leg.duration))}</span>${S.end.sub ? ' · ' + esc(S.end.sub) : ''}` : '',
      act: S.end ? `<button type="button" class="row-act" data-rm="end" aria-label="Quitar final">×</button>` : (S.start ? `<button type="button" class="chip" data-same="1">Igual al inicio</button>` : ''),
    }));
  } else if (S.endMode === 'loop' && S.start) {
    const leg = R?.legs?.[ord.length];
    html.push(row({ cls: 'start', place: { name: `Volver a ${S.start.name}` }, sub: leg ? `<span class="leg">+${esc(fmtTime(leg.duration))}</span>` : '<span>Mismo punto que el inicio</span>', data: 'data-k="start"' }));
  }

  $('route').innerHTML = html.join('');
  $('route').classList.toggle('solved', !!R);

  if (S.depart && !(new Date(S.depart) > Date.now())) S.depart = null; // a past time means "now"
  $('leave').hidden = S.mode !== 'car';
  $('depart').querySelectorAll('button').forEach(b => b.setAttribute('aria-checked', (b.dataset.v === 'later') === !!S.depart));
  $('departAt').hidden = !S.depart;
  if (S.depart) $('departAt').value = S.depart;
  $('departAt').min = localNow();
  const u = ttUsage();
  $('tt-status').textContent = ttKey()
    ? `Tránsito de TomTom activado. Este mes usaste ${u.matrix.toLocaleString('es-AR')} de ${MATRIX_FREE.toLocaleString('es-AR')} consultas gratis para ordenar paradas${u.tiles ? ` y ${u.tiles.toLocaleString('es-AR')} de ${TILES_FREE.toLocaleString('es-AR')} imágenes de tránsito en el mapa` : ''}.`
    : 'Sin tránsito: los tiempos son de calles libres. Configurá TomTom para tener en cuenta el tránsito y elegir la hora de salida.';
  $('tt-open').textContent = ttKey() ? 'Cambiar' : 'Configurar';
  syncTrafficLayer();
  for (const g of ['endmode', 'mode']) {
    const v = g === 'mode' ? S.mode : S.endMode;
    $(g).querySelectorAll('button').forEach(b => b.setAttribute('aria-checked', b.dataset.v === v));
  }

  renderSummary(ord);
  const ready = S.start && S.stops.length && (S.endMode !== 'fixed' || S.end);
  const go = $('go');
  go.disabled = !ready;
  $('cta').hidden = !!R;
  go.textContent = R ? 'Recalcular' : !S.start ? 'Elegí un inicio para empezar' : !S.stops.length ? 'Agregá al menos una parada' : (S.endMode === 'fixed' && !S.end) ? 'Elegí dónde terminás' : 'Calcular ruta óptima';
  $('clear').hidden = !(S.start || S.end || S.stops.length);

  drawMarkers();
  drawLine();
}

function trafficLine(R) {
  if (S.mode !== 'car') return '';
  if (!R.traffic) {
    const why = R.notes?.includes('key') ? 'la clave de TomTom no funciona' : R.notes?.includes('down') ? 'TomTom no respondió' : 'no configuraste TomTom';
    return `<p class="traffic off">Sin tránsito: ${esc(why)}.</p>`;
  }
  const t = R.traffic, parts = [];
  parts.push(R.depart ? `Salís ${esc(clock(t.departure))}, llegás ${esc(clock(t.arrival))}` : `Llegás ${esc(clock(t.arrival))}`);
  parts.push(t.delay >= 60 ? `incluye ${esc(fmtTime(t.delay))} de demora por tránsito` : 'sin demoras por tránsito');
  let txt = `<p class="traffic">${parts.join(', ')}.</p>`;
  if (!R.orderedWithTraffic && R.notes?.includes('quota')) txt += `<p class="traffic off">El orden se calculó sin tránsito porque se terminó el cupo mensual de TomTom; el tiempo sí lo incluye.</p>`;
  return txt;
}
function renderSummary(ord) {
  const R = S.result, el = $('summary');
  if (!R) { el.hidden = true; el.innerHTML = ''; return; }
  el.hidden = false;
  const saved = R.baseline - R.cost;
  const savedTxt = S.stops.length < 2 ? '' :
    saved >= 60 ? `<p class="saved">${esc(fmtTime(saved))} menos que en el orden en que cargaste las paradas.</p>`
               : `<p class="saved flat">El orden en que las cargaste ya era el mejor.</p>`;
  const next = ord.find(p => !S.done.includes(p.id));
  const chunks = googleLinks(ord);
  el.innerHTML = `
    <p class="total">${esc(fmtTime(R.duration))}</p>
    <p class="total-sub">${esc(fmtKm(R.distance))} · ${ord.length} ${ord.length === 1 ? 'parada' : 'paradas'} · ${esc({ car: 'en auto', bike: 'en bici', foot: 'a pie' }[S.mode])}</p>
    ${trafficLine(R)}
    ${savedTxt}
    <div class="nav">
      ${next ? `<a class="main" href="${esc(appleLink(next))}" target="_blank" rel="noopener">Ir a la parada ${ord.indexOf(next) + 1} en Apple Maps</a>`
             : `<a class="main" href="${esc(appleLink(S.endMode === 'fixed' ? S.end : S.start))}" target="_blank" rel="noopener">Ir al final en Apple Maps</a>`}
      <a href="${esc(chunks[0])}" target="_blank" rel="noopener">${chunks.length > 1 ? 'Google Maps, tramo 1' : 'Todo en Google Maps'}</a>
      <button type="button" id="copy">Copiar lista</button>
      ${chunks.length > 1 ? `<p class="chunks">Google Maps acepta 9 paradas por viaje: ${chunks.slice(1).map((u, i) => `<a href="${esc(u)}" target="_blank" rel="noopener">tramo ${i + 2}</a>`).join(', ')}.</p>` : ''}
    </div>`;
}

/* ================= Links to navigation apps ================= */
const ll = p => `${p.lat.toFixed(6)},${p.lon.toFixed(6)}`;
function appleLink(p) {
  return `https://maps.apple.com/?daddr=${ll(p)}&dirflg=${PROFILES[S.mode].apple}`;
}
function googleLinks(ord) {
  const pts = [S.start, ...ord];
  if (S.endMode === 'fixed') pts.push(S.end); else if (S.endMode === 'loop') pts.push(S.start);
  const out = [];
  for (let i = 0; i < pts.length - 1; i += 10) {
    const seg = pts.slice(i, i + 11);
    const u = new URL('https://www.google.com/maps/dir/');
    u.searchParams.set('api', '1');
    u.searchParams.set('origin', ll(seg[0]));
    u.searchParams.set('destination', ll(seg[seg.length - 1]));
    if (seg.length > 2) u.searchParams.set('waypoints', seg.slice(1, -1).map(ll).join('|'));
    u.searchParams.set('travelmode', PROFILES[S.mode].gm);
    out.push(u.toString());
  }
  return out;
}

/* ================= Traffic (TomTom) ================= */
// Only for "En auto". The key lives on this phone (localStorage), never in the repository.
const TT = 'https://api.tomtom.com/';
const TT_KEY = 'recorrido.tomtom', TT_USE = 'recorrido.tomtom.usage';
const MATRIX_FREE = 2500; // free Matrix Routing transactions per month
const ttKey = () => { try { return localStorage.getItem(TT_KEY) || ''; } catch { return ''; } };
const monthId = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };
function ttUsage() {
  let u = {}; try { u = JSON.parse(localStorage.getItem(TT_USE) || '{}'); } catch {}
  return u.month === monthId() ? u : { month: monthId(), matrix: 0, routing: 0 };
}
function addUsage(kind, n) { const u = ttUsage(); u[kind] = (u[kind] || 0) + n; try { localStorage.setItem(TT_USE, JSON.stringify(u)); } catch {} }
// TomTom bills a matrix by its size: 5 × the larger side when both sides are over 5, otherwise origins × destinations
const matrixCost = n => n > 5 ? 5 * n : n * n;

// Departure: 'now', or a local 'YYYY-MM-DDTHH:MM' that is still in the future
function departure() {
  if (!S.depart) return { at: 'now', live: true, when: null };
  const t = new Date(S.depart);
  if (!(t > Date.now() + 2 * 60e3)) return { at: 'now', live: true, when: null };
  // without an offset TomTom uses the time zone of the starting point, which is what "salgo a las 8" means
  return { at: `${S.depart}:00`, live: t - Date.now() < 60 * 60e3, when: t };
}
const ttPoint = p => ({ point: { latitude: +p.lat.toFixed(6), longitude: +p.lon.toFixed(6) } });

async function ttMatrix(pts, dep) {
  const j = await fetchJSON(`${TT}routing/matrix/2?key=${encodeURIComponent(ttKey())}`, {
    tries: 2,
    body: { origins: pts.map(ttPoint), destinations: pts.map(ttPoint),
      options: { departAt: dep.at, traffic: dep.live ? 'live' : 'historical', travelMode: 'car', routeType: 'fastest' } },
  });
  const n = pts.length, D = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, k) => i === k ? 0 : null));
  for (const c of j.data || []) if (c.routeSummary) D[c.originIndex][c.destinationIndex] = c.routeSummary.travelTimeInSeconds;
  if (D.some((r, i) => r.some((v, k) => v == null && i !== k))) {
    // a few cells failed: fill them with a slower straight-line guess so the order still works
    for (let i = 0; i < n; i++) for (let k = 0; k < n; k++) if (D[i][k] == null) {
      const km = Math.hypot((pts[i].lat - pts[k].lat) * 111, (pts[i].lon - pts[k].lon) * 111 * Math.cos(pts[i].lat * Math.PI / 180));
      D[i][k] = km * 1.4 / 20 * 3600; // 1.4× detour at 20 km/h
    }
  }
  return D;
}

async function ttRoute(seqPts, dep) {
  const path = seqPts.map(p => `${p.lat.toFixed(6)},${p.lon.toFixed(6)}`).join(':');
  const q = new URLSearchParams({ key: ttKey(), traffic: 'true', departAt: dep.at, routeType: 'fastest', travelMode: 'car', computeTravelTimeFor: 'all', routeRepresentation: 'polyline' });
  const j = await fetchJSON(`${TT}routing/1/calculateRoute/${path}/json?${q}`, { tries: 2 });
  const r = j.routes[0], s = r.summary;
  return {
    legs: r.legs.map(l => ({ duration: l.summary.travelTimeInSeconds, distance: l.summary.lengthInMeters })),
    duration: s.travelTimeInSeconds, distance: s.lengthInMeters,
    geometry: r.legs.flatMap(l => l.points.map(p => [p.longitude, p.latitude])),
    traffic: { delay: s.trafficDelayInSeconds || 0, free: s.noTrafficTravelTimeInSeconds ?? null, departure: s.departureTime, arrival: s.arrivalTime },
  };
}
// TomTom returns times with the place's own offset ("2026-12-16T09:12:00-03:00"): show them as written
const clock = iso => iso ? iso.slice(11, 16) : '';

/* ================= Traffic layer on the map ================= */
// TomTom's flow tiles colour each street by how slow it is. They cost quota per image, so:
// big 512 px tiles (4× fewer requests), load only once the map stops moving, and when the layer
// is hidden it is removed from the map, which cancels pending images and makes no more requests.
const TILES_FREE = 200000, LAYER_KEY = 'recorrido.trafficLayer';
map.createPane('traffic'); map.getPane('traffic').style.zIndex = 250; // above the streets, below the route; outside the dark-mode filter
let trafficLayer = null, trafficErrors = 0, trafficLoaded = 0;
let trafficOn = (() => { try { return localStorage.getItem(LAYER_KEY) === '1'; } catch { return false; } })();
function makeTrafficLayer() {
  const url = `${TT}maps/orbis/traffic/flow/raster/tile/{z}/{x}/{y}?apiVersion=2&style=${dark.matches ? 'dark' : 'light'}&tileSize=512&key=${encodeURIComponent(ttKey())}`;
  const l = L.tileLayer(url, { pane: 'traffic', tileSize: 512, zoomOffset: -1, minZoom: 3, maxZoom: 20, opacity: .85,
    updateWhenIdle: true, updateWhenZooming: false, keepBuffer: 1, attribution: 'Tránsito © TomTom' });
  trafficErrors = 0; trafficLoaded = 0;
  l.on('tileload', () => { trafficLoaded++; addUsage('tiles', 1); });
  l.on('tileerror', () => {
    // a bad key or a finished quota fails every tile: give up quickly instead of retrying all of them
    if (++trafficErrors >= 3 && !trafficLoaded) { setTrafficLayer(false); toast('No se pudo mostrar el tránsito en el mapa: revisá la clave de TomTom o el cupo del mes.'); }
  });
  return l;
}
function syncTrafficLayer() {
  const can = !!ttKey(), btn = $('traffic');
  btn.hidden = !can;
  btn.setAttribute('aria-pressed', can && trafficOn);
  if (can && trafficOn && !trafficLayer) trafficLayer = makeTrafficLayer().addTo(map);
  if ((!can || !trafficOn) && trafficLayer) { map.removeLayer(trafficLayer); trafficLayer = null; }
}
function setTrafficLayer(on) {
  trafficOn = on;
  try { localStorage.setItem(LAYER_KEY, on ? '1' : '0'); } catch {}
  syncTrafficLayer();
}
$('traffic').addEventListener('click', () => { setTrafficLayer(!trafficOn); toast(trafficOn ? 'Mostrando el tránsito en el mapa' : 'Tránsito oculto: no se piden más imágenes'); });
dark.addEventListener('change', () => { if (trafficLayer) { map.removeLayer(trafficLayer); trafficLayer = null; syncTrafficLayer(); } });

/* ================= Optimisation ================= */
// D: square matrix of travel cost. s: start index, mids: indices to visit, e: end index or null (open end).
function solve(D, s, mids, e) {
  const m = mids.length;
  const big = 1e12;
  const c = (a, b) => (D[a]?.[b] ?? big);
  const tail = j => e == null ? 0 : c(j, e);
  const pathCost = order => { let t = 0, prev = s; for (const j of order) { t += c(prev, j); prev = j; } return t + tail(prev); };

  if (m <= 1) return mids.slice();

  if (m <= 12) { // exact: Held–Karp dynamic programming
    const N = 1 << m;
    const dp = new Float64Array(N * m).fill(Infinity);
    const par = new Int8Array(N * m).fill(-1);
    for (let j = 0; j < m; j++) dp[(1 << j) * m + j] = c(s, mids[j]);
    for (let mask = 1; mask < N; mask++) {
      for (let j = 0; j < m; j++) {
        const cur = dp[mask * m + j];
        if (!(mask & (1 << j)) || cur === Infinity) continue;
        for (let k = 0; k < m; k++) {
          if (mask & (1 << k)) continue;
          const nm = mask | (1 << k), v = cur + c(mids[j], mids[k]);
          if (v < dp[nm * m + k]) { dp[nm * m + k] = v; par[nm * m + k] = j; }
        }
      }
    }
    const full = N - 1;
    let best = Infinity, last = 0;
    for (let j = 0; j < m; j++) { const v = dp[full * m + j] + tail(mids[j]); if (v < best) { best = v; last = j; } }
    const order = [];
    let mask = full, j = last;
    while (j >= 0) { order.push(mids[j]); const p = par[mask * m + j]; mask &= ~(1 << j); j = p; }
    return order.reverse();
  }

  // heuristic for many stops: nearest neighbour, then 2-opt and or-opt until no gain
  let left = mids.slice(), order = [], prev = s;
  while (left.length) {
    let bi = 0; for (let i = 1; i < left.length; i++) if (c(prev, left[i]) < c(prev, left[bi])) bi = i;
    prev = left[bi]; order.push(prev); left.splice(bi, 1);
  }
  let best = pathCost(order), improved = true, guard = 0;
  while (improved && guard++ < 200) {
    improved = false;
    for (let i = 0; i < m - 1; i++) for (let k = i + 1; k < m; k++) {
      const cand = order.slice(0, i).concat(order.slice(i, k + 1).reverse(), order.slice(k + 1));
      const v = pathCost(cand); if (v < best - 1e-6) { best = v; order = cand; improved = true; }
    }
    for (let len = 1; len <= 3; len++) for (let i = 0; i + len <= m; i++) {
      const seg = order.slice(i, i + len), rest = order.slice(0, i).concat(order.slice(i + len));
      for (let p = 0; p <= rest.length; p++) {
        if (p === i) continue;
        const cand = rest.slice(0, p).concat(seg, rest.slice(p));
        const v = pathCost(cand); if (v < best - 1e-6) { best = v; order = cand; improved = true; }
      }
    }
  }
  return order;
}

async function getJSON(url) {
  const j = await fetchJSON(url);
  if (j.code && j.code !== 'Ok') throw new Error(j.code);
  return j;
}

async function optimise() {
  const go = $('go');
  go.disabled = true; go.classList.add('busy'); go.textContent = 'Calculando…';
  try {
    const prof = PROFILES[S.mode];
    const pts = [S.start, ...S.stops];
    let e = null;
    if (S.endMode === 'fixed') { pts.push(S.end); e = pts.length - 1; }
    else if (S.endMode === 'loop') e = 0;
    const mids = S.stops.map((_, i) => i + 1);
    const traffic = S.mode === 'car' && !!ttKey();
    const dep = departure();
    const notes = [];

    // 1. travel times between every pair of points: with traffic from TomTom when we can afford it
    let D = null, orderedWithTraffic = false;
    if (traffic) {
      const cost = matrixCost(pts.length);
      if (ttUsage().matrix + cost > MATRIX_FREE) notes.push('quota');
      else {
        try { D = await ttMatrix(pts, dep); addUsage('matrix', cost); orderedWithTraffic = true; }
        catch (err) { console.warn('tomtom matrix', err); notes.push(err.status === 403 || err.status === 401 ? 'key' : 'down'); }
      }
    }
    if (!D) {
      const coords = pts.map(p => `${p.lon.toFixed(6)},${p.lat.toFixed(6)}`).join(';');
      D = (await getJSON(`${prof.osrm}table/v1/driving/${coords}?annotations=duration`)).durations;
    }
    const best = solve(D, 0, mids, e);
    const cost = o => { let t = 0, prev = 0; for (const j of o) { t += D[prev][j] ?? 1e12; prev = j; } return t + (e == null ? 0 : D[prev][e] ?? 1e12); };
    const seq = [0, ...best]; if (e != null) seq.push(e);

    // 2. the route itself, in that order
    let route = null;
    if (traffic && !notes.includes('key')) {
      try { route = await ttRoute(seq.map(i => pts[i]), dep); addUsage('routing', 1); }
      catch (err) { console.warn('tomtom route', err); if (!notes.length) notes.push(err.status === 403 || err.status === 401 ? 'key' : 'down'); }
    }
    if (!route) {
      const rcoords = seq.map(i => `${pts[i].lon.toFixed(6)},${pts[i].lat.toFixed(6)}`).join(';');
      const r = (await getJSON(`${prof.osrm}route/v1/driving/${rcoords}?overview=full&geometries=geojson&steps=false`)).routes[0];
      route = { legs: r.legs.map(l => ({ duration: l.duration, distance: l.distance })), duration: r.duration, distance: r.distance, geometry: r.geometry.coordinates, traffic: null };
    }
    S.result = {
      order: best.map(i => pts[i].id), ...route,
      cost: cost(best), baseline: cost(mids),
      orderedWithTraffic, notes, depart: dep.when ? S.depart : null,
    };
    S.done = [];
    save(); render();
    if (notes.includes('key')) toast('La clave de TomTom no funciona: calculé sin tránsito.');
    else if (notes.includes('down')) toast('TomTom no respondió: calculé sin tránsito.');
    $('body').scrollTop = 0;
    if (innerWidth < 900) setSnap('half');
    setTimeout(() => { map.once('moveend', () => setTimeout(animateLine, 50)); fitAll(); }, 350);
  } catch (err) {
    console.error(err);
    toast(String(err.message).includes('NoRoute') || String(err.message).includes('NoTable')
      ? 'No hay un camino entre algunos puntos. Revisá que estén conectados por calles.'
      : 'No se pudo calcular la ruta. Revisá tu conexión e intentá de nuevo.');
    render();
  } finally { go.classList.remove('busy'); }
}

/* ================= Geolocation ================= */
function locate(cb, quiet = false) {
  if (!navigator.geolocation) { toast('Este dispositivo no comparte la ubicación.'); return; }
  navigator.geolocation.getCurrentPosition(pos => {
    me = { lat: pos.coords.latitude, lon: pos.coords.longitude };
    if (meMarker) meMarker.setLatLng([me.lat, me.lon]);
    else meMarker = L.marker([me.lat, me.lon], { icon: L.divIcon({ className: '', html: '<div class="me"></div>', iconSize: [18, 18], iconAnchor: [9, 9] }), interactive: false }).addTo(map);
    cb?.(me);
  }, () => quiet || toast(window.Capacitor ? 'Activá la ubicación para Recorrido en Ajustes › Privacidad › Localización.' : 'Activá la ubicación para Safari en Ajustes › Privacidad › Localización.'), { enableHighAccuracy: true, timeout: 12000, maximumAge: 30000 });
}

/* ================= Events ================= */
// The search field opens when the finger lifts without having moved (a tap), never on touch down:
// a swipe that starts on it only moves the sheet. The sheet is opened before the field takes focus,
// otherwise iOS scrolls the whole page up to clear the keyboard and the field ends up off screen.
const grabFocus = e => {
  if (sheetGesture.moved?.()) { e.preventDefault(); return; } // it was a swipe: no focus, no keyboard
  if (document.activeElement === $('q')) return;
  e.preventDefault();
  if (!target) openSearch();
  $('q').focus({ preventScroll: true });
};
$('q').addEventListener('touchend', grabFocus);
$('q').addEventListener('pointerup', e => { if (e.pointerType === 'mouse') grabFocus(e); });
$('q').addEventListener('mousedown', e => { if (innerWidth < 900) e.preventDefault(); }); // focus comes from grabFocus
$('q').addEventListener('focus', () => { if (!target) openSearch(); });
// The page itself must never scroll; only the list inside the sheet does
const pin = () => { if (scrollX || scrollY) scrollTo(0, 0); };
addEventListener('scroll', pin, { passive: true });
if (window.visualViewport) {
  const vv = visualViewport;
  const kb = () => {
    pin();
    if (window.Capacitor?.isNativePlatform?.()) return; // the iOS app gets the height from the keyboard plugin below
    document.documentElement.style.setProperty('--kb', Math.max(0, innerHeight - vv.height - vv.offsetTop) + 'px');
  };
  vv.addEventListener('resize', kb); vv.addEventListener('scroll', kb);
}
// In the iOS app the web view does not shrink for the keyboard; the keyboard plugin reports its height instead
const KB = window.Capacitor?.Plugins?.Keyboard;
if (KB?.addListener) {
  const setKb = h => document.documentElement.style.setProperty('--kb', Math.max(0, h || 0) + 'px');
  KB.addListener('keyboardWillShow', info => setKb(info?.keyboardHeight));
  KB.addListener('keyboardWillHide', () => setKb(0));
}
let qT;
$('q').addEventListener('input', e => {
  clearTimeout(qT);
  const q = e.target.value.trim();
  if (q.length < 3) { seq++; renderHits(null); return; }
  renderHits(); // saved places answer at once, while the map search waits
  qT = setTimeout(() => search(q), 280);
});
$('searchbar').addEventListener('submit', e => { e.preventDefault(); const q = $('q').value.trim(); if (q) search(q); });
$('cancel').addEventListener('click', closeSearch);
$('target-note').addEventListener('click', e => { const b = e.target.closest('[data-t]'); if (!b) return; target = b.dataset.t; renderTargetNote(); $('q').focus({ preventScroll: true }); });
$('hits').addEventListener('click', e => {
  const ed = e.target.closest('[data-edit]');
  if (ed) { const s = SAVED.find(x => x.id === ed.dataset.edit); if (s) openSaveDialog(s); return; }
  const b = e.target.closest('[data-i]'); if (!b) return;
  const p = hits[+b.dataset.i], as = target;
  closeSearch(); addPlace(p, as); focusPlace(p);
});

$('route').addEventListener('click', e => {
  const t = e.target.closest('button,a'); if (!t || t.tagName === 'A') return;
  if (t.dataset.save) {
    const k = t.dataset.save, p = k === 'start' ? S.start : k === 'end' ? S.end : S.stops.find(x => x.id === k);
    if (p) openSaveDialog(savedFor(p) || p);
    return;
  }
  if (t.dataset.me) { t.textContent = 'Buscando…'; locate(async pos => { addPlace(await reverse(pos.lat, pos.lon), 'start'); focusPlace(pos); }); return; }
  if (t.dataset.same) { S.end = { ...S.start, id: uid() }; invalidate(); save(); render(); return; }
  if (t.dataset.rm) {
    if (t.dataset.rm === 'start') S.start = null; else if (t.dataset.rm === 'end') S.end = null; else return removeStop(t.dataset.rm);
    invalidate(); save(); render(); return;
  }
  if (t.dataset.add) { openSearch('stop'); $('q').focus({ preventScroll: true }); return; }
  if (t.dataset.k) { const p = S[t.dataset.k]; if (p) focusPlace(p); else { openSearch(t.dataset.k); $('q').focus({ preventScroll: true }); } return; }
  if (t.dataset.id) {
    const p = S.stops.find(x => x.id === t.dataset.id); if (!p) return;
    if (S.result && t.classList.contains('dot')) {
      S.done = S.done.includes(p.id) ? S.done.filter(x => x !== p.id) : [...S.done, p.id];
      save(); render(); return;
    }
    focusPlace(p);
  }
});

$('endmode').addEventListener('click', e => { const b = e.target.closest('[data-v]'); if (!b || b.dataset.v === S.endMode) return; S.endMode = b.dataset.v; invalidate(); save(); render(); });
$('mode').addEventListener('click', e => { const b = e.target.closest('[data-v]'); if (!b || b.dataset.v === S.mode) return; S.mode = b.dataset.v; const had = !!S.result; invalidate(); save(); render(); if (had) optimise(); });
$('go').addEventListener('click', optimise);

const pad = n => String(n).padStart(2, '0');
const localStr = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
function localNow() { return localStr(new Date()); }
function changedTiming() { const had = !!S.result; invalidate(); save(); render(); if (had) optimise(); }
$('depart').addEventListener('click', e => {
  const b = e.target.closest('[data-v]'); if (!b) return;
  if (b.dataset.v === 'now') { if (!S.depart) return; S.depart = null; changedTiming(); return; }
  if (!S.depart) {
    const d = new Date(Date.now() + 60 * 60e3); d.setMinutes(Math.ceil(d.getMinutes() / 15) * 15, 0, 0); // next quarter hour, an hour from now
    S.depart = localStr(d); changedTiming();
  }
  if (!ttKey()) toast('La hora de salida usa el tránsito previsto: configurá TomTom más abajo.');
});
$('departAt').addEventListener('change', e => {
  const v = e.target.value;
  if (!v) return;
  if (!(new Date(v) > Date.now())) { toast('Elegí una hora que todavía no pasó.'); e.target.value = S.depart || ''; return; }
  S.depart = v; changedTiming();
});

$('tt-open').addEventListener('click', () => {
  $('tt-key').value = ttKey(); $('tt-err').hidden = true; $('tt-del').hidden = !ttKey();
  $('ttdlg').showModal();
});
$('tt-cancel').addEventListener('click', () => $('ttdlg').close());
$('tt-del').addEventListener('click', () => {
  try { localStorage.removeItem(TT_KEY); } catch {}
  $('ttdlg').close(); toast('Quitaste la clave de TomTom.'); changedTiming();
});
$('ttform').addEventListener('submit', async e => {
  e.preventDefault();
  const key = $('tt-key').value.trim(), btn = $('tt-save'), err = $('tt-err');
  if (!key) { err.textContent = 'Pegá la clave que copiaste de TomTom.'; err.hidden = false; return; }
  btn.disabled = true; btn.textContent = 'Probando…'; err.hidden = true;
  try { // one cheap route to check the key works before keeping it
    await fetchJSON(`${TT}routing/1/calculateRoute/-34.6037,-58.3816:-34.6083,-58.3712/json?key=${encodeURIComponent(key)}&routeRepresentation=summaryOnly`, { tries: 1 });
    try { localStorage.setItem(TT_KEY, key); } catch {}
    addUsage('routing', 1);
    $('ttdlg').close(); toast('Listo: el tránsito de TomTom está activado.'); changedTiming();
  } catch (x) {
    err.textContent = x.status === 401 || x.status === 403 ? 'TomTom no aceptó esa clave. Revisá que la copiaste entera.' : 'No se pudo comprobar la clave. Revisá tu conexión e intentá de nuevo.';
    err.hidden = false;
  } finally { btn.disabled = false; btn.textContent = 'Guardar'; }
});

let clearArmed = false;
$('clear').addEventListener('click', e => {
  if (!clearArmed) { clearArmed = true; e.target.textContent = 'Tocá de nuevo para borrar todo'; setTimeout(() => { clearArmed = false; e.target.textContent = 'Borrar todo el recorrido'; }, 3000); return; }
  clearArmed = false; e.target.textContent = 'Borrar todo el recorrido';
  S = { ...S, start: null, end: null, stops: [], result: null, done: [] }; save(); render();
});

$('summary').addEventListener('click', async e => {
  if (e.target.id !== 'copy') return;
  const ord = S.result.order.map(id => S.stops.find(p => p.id === id));
  const lines = [`Inicio: ${S.start.name}`, ...ord.map((p, i) => `${i + 1}. ${p.name}${p.sub ? ' – ' + p.sub : ''}`)];
  if (S.endMode === 'fixed') lines.push(`Final: ${S.end.name}`); else if (S.endMode === 'loop') lines.push(`Final: volver a ${S.start.name}`);
  lines.push(`Total: ${fmtTime(S.result.duration)}, ${fmtKm(S.result.distance)}`);
  try { await navigator.clipboard.writeText(lines.join('\n')); e.target.textContent = 'Lista copiada'; }
  catch { toast('No se pudo copiar la lista.'); }
});

$('locate').addEventListener('click', () => locate(pos => map.setView([pos.lat, pos.lon], 15)));

// Long-press (or right-click) on the map to drop a point
map.on('contextmenu', async e => {
  const { lat, lng } = e.latlng;
  const pop = L.popup({ closeButton: false, offset: [0, -4] }).setLatLng(e.latlng).setContent('<div class="pop"><b>Buscando dirección…</b></div>').openOn(map);
  const p = await reverse(lat, lng);
  const opts = [['stop', 'Agregar parada'], ['start', 'Usar como inicio'], ['end', 'Usar como final'], ['save', 'Guardar']];
  const div = document.createElement('div'); div.className = 'pop';
  const b = document.createElement('b'); b.textContent = p.name; div.append(b);
  const row = document.createElement('div');
  for (const [k, l] of opts) {
    const btn = document.createElement('button'); btn.type = 'button'; btn.textContent = l;
    btn.onclick = () => { map.closePopup(pop); if (k === 'save') openSaveDialog(savedFor(p) || p); else addPlace(p, k); };
    row.append(btn);
  }
  div.append(row); pop.setContent(div);
});

/* ================= Save dialog ================= */
// Called with a saved entry (rename / delete) or with a place from the route or the map (save new)
let editing = null;
function openSaveDialog(item) {
  const isSaved = SAVED.includes(item);
  editing = item;
  $('save-title').textContent = isSaved ? 'Editar lugar guardado' : 'Guardar lugar';
  $('save-addr').textContent = [isSaved ? item.name : item.name, item.sub].filter(Boolean).join(', ');
  $('save-name').value = isSaved ? item.label : '';
  $('save-name').placeholder = item.name;
  $('save-del').hidden = !isSaved;
  $('savedlg').showModal();
  setTimeout(() => $('save-name').focus({ preventScroll: true }), 50);
}
$('saveform').addEventListener('submit', e => {
  e.preventDefault();
  const item = editing; if (!item) return;
  const label = $('save-name').value.trim() || item.name;
  if (SAVED.includes(item)) item.label = label;
  else SAVED.push({ id: uid(), label, name: item.name, sub: item.sub || '', lat: item.lat, lon: item.lon });
  saveSaved(); $('savedlg').close(); editing = null;
  toast(`Guardado como ${label}`);
  render(); if (target) renderHits();
});
$('save-cancel').addEventListener('click', () => { $('savedlg').close(); editing = null; });
$('save-del').addEventListener('click', () => {
  const item = editing; if (!item) return;
  SAVED = SAVED.filter(s => s !== item); saveSaved();
  $('savedlg').close(); editing = null;
  toast(`Quitaste ${item.label} de guardados`);
  render(); if (target) renderHits();
});

// keep the field being typed in visible inside its dialog once the keyboard is up
for (const id of ['save-name', 'tt-key']) $(id).addEventListener('focus', e => setTimeout(() => e.target.scrollIntoView({ block: 'nearest' }), 350));

/* ================= Boot ================= */
render();
requestAnimationFrame(() => {
  setSnap('half', false);
  if (S.start || S.stops.length) fitAll(); else locate(pos => map.setView([pos.lat, pos.lon], 14), true);
});
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});

// test hook
window.__recorrido = { solve, S: () => S }; window.__map = map;
}
