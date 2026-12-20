import { callApi, generateReqId, isOfflineEffective } from '../api.js';
import { tr } from '../i18n.js';
import { getProfile, isFeatureEnabled } from '../profile.js';
import { enqueueAction } from '../offlineQueue.js';
import {
  clearVolanteoDraft,
  getModuleCache,
  getVolanteoDraft,
  getVolanteoRoutes,
  setModuleCache,
  setVolanteoDraft,
  setVolanteoRoutes
} from '../storage.js';
import { playError, playSuccess, playTap } from '../sound.js';

const AREZZO_ESCUELAS = ["Paso Pa'Lante", 'Panta Sport', 'Gold Star Gym', 'Todas las sedes'];
const EVENTOS_OPTS = ['Open Day', 'Stage / Seminario', 'Torneo', 'Campaña puntual'];
const AREZZO_CENTER = [43.4633, 11.8796];
const MENDOZA_CENTER = [-32.8895, -68.8458];

function getDefaultCenter() {
  return isFeatureEnabled('asdCompliance') ? AREZZO_CENTER : MENDOZA_CENTER;
}

function getDefaultZone() {
  return isFeatureEnabled('asdCompliance') ? 'Arezzo' : 'Mendoza';
}

function getEscuelasOpts() {
  if (isFeatureEnabled('asdCompliance')) return AREZZO_ESCUELAS;
  const stuSedes = getModuleCache('students')?.data?.sedes;
  const profSedes = getProfile().sedes;
  const list = Array.isArray(stuSedes) && stuSedes.length
    ? stuSedes
    : Array.isArray(profSedes) && profSedes.length
      ? profSedes
      : ['Sede Principal'];
  return [...new Set(list), 'Todas las sedes'];
}

function esc(v) {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function haversineKm(a, b) {
  if (!a || !b) return 0;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(b[0] - a[0]);
  const dLon = toRad(b[1] - a[1]);
  const lat1 = toRad(a[0]);
  const lat2 = toRad(b[0]);
  const h =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return 2 * R * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

function totalDistanceKm(points) {
  if (!Array.isArray(points) || points.length < 2) return 0;
  let km = 0;
  for (let i = 1; i < points.length; i++) {
    km += haversineKm(points[i - 1], points[i]);
  }
  return Math.round(km * 100) / 100;
}

function simplifyTrack(points, maxPoints = 200) {
  if (!Array.isArray(points) || points.length <= maxPoints) return points || [];
  const out = [points[0]];
  const step = (points.length - 1) / (maxPoints - 1);
  for (let i = 1; i < maxPoints - 1; i++) {
    const idx = Math.round(i * step);
    const pt = points[idx];
    out.push([Math.round(pt[0] * 100000) / 100000, Math.round(pt[1] * 100000) / 100000]);
  }
  const last = points[points.length - 1];
  out.push([Math.round(last[0] * 100000) / 100000, Math.round(last[1] * 100000) / 100000]);
  return out;
}

function formatDurationMs(ms) {
  const sec = Math.max(0, Math.floor(ms / 1000));
  const m = String(Math.floor(sec / 60)).padStart(2, '0');
  const s = String(sec % 60).padStart(2, '0');
  return `${m}:${s}`;
}

function todayIsoLocal() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function buildSimulatedRoutePoints() {
  const [cLat, cLng] = getDefaultCenter();
  const offsets = [
    [-0.0011, 0.0009],
    [-0.0005, 0.0018],
    [0.0003, 0.0026],
    [0.0011, 0.003],
    [0.0018, 0.0022],
    [0.0024, 0.001],
    [0.0021, -0.0005],
    [0.0014, -0.0015],
    [0.0005, -0.0012],
    [-0.0002, -0.0004],
    [-0.0007, 0.0003],
    [-0.0011, 0.0009]
  ];
  const jitterLat = (Math.random() - 0.5) * 0.0012;
  const jitterLng = (Math.random() - 0.5) * 0.0012;
  return offsets.map(([dLat, dLng]) => [
    Math.round((cLat + dLat + jitterLat) * 100000) / 100000,
    Math.round((cLng + dLng + jitterLng) * 100000) / 100000
  ]);
}

function parseGpxText(xmlText) {
  const doc = new DOMParser().parseFromString(xmlText, 'application/xml');
  const trkpts = [...doc.querySelectorAll('trkpt, rtept')];
  const pts = [];
  for (const el of trkpts) {
    const lat = parseFloat(el.getAttribute('lat'));
    const lon = parseFloat(el.getAttribute('lon'));
    if (Number.isFinite(lat) && Number.isFinite(lon)) {
      pts.push([Math.round(lat * 100000) / 100000, Math.round(lon * 100000) / 100000]);
    }
  }
  const nameEl = doc.querySelector('trk > name, metadata > name');
  return {
    name: nameEl ? nameEl.textContent.trim() : '',
    points: simplifyTrack(pts, 200),
    rawCount: pts.length
  };
}

function routeToGpx(route) {
  const pts = Array.isArray(route.puntos) ? route.puntos : [];
  const trkpts = pts.map(([lat, lng]) => `      <trkpt lat="${lat}" lon="${lng}"></trkpt>`).join('\n');
  const waypoints = (Array.isArray(route.pines) ? route.pines : [])
    .map(
      (p) =>
        `  <wpt lat="${p.lat}" lon="${p.lng}"><name>${esc(p.nota || 'Punto')}</name><desc>${Number(p.volantes || 0)} volantes / ${Number(p.afiches || 0)} afiches</desc></wpt>`
    )
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="CHS Instructor PWA" xmlns="http://www.topografix.com/GPX/1/1">
  <metadata>
    <name>${esc(route.objetivo || 'Volanteo CHS')} (${esc(route.fecha || '')})</name>
  </metadata>
${waypoints}
  <trk>
    <name>${esc(route.objetivo || 'Volanteo')} - ${esc(route.zona || getDefaultZone())}</name>
    <trkseg>
${trkpts}
    </trkseg>
  </trk>
</gpx>`;
}

function downloadTextFile(filename, content, mime = 'application/gpx+xml') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// Proyección Web Mercator simple para dibujar mapa en canvas y superponer tiles OSM
function latLngToWorld(lat, lng, zoom) {
  const scale = 256 * Math.pow(2, zoom);
  const x = ((lng + 180) / 360) * scale;
  const siny = Math.min(Math.max(Math.sin((lat * Math.PI) / 180), -0.9999), 0.9999);
  const y = (0.5 - Math.log((1 + siny) / (1 - siny)) / (4 * Math.PI)) * scale;
  return [x, y];
}

function parseDateOnlyMs(raw) {
  const s = String(raw || '').trim();
  if (!s) return null;
  const isoMatch = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoMatch) {
    return Date.UTC(Number(isoMatch[1]), Number(isoMatch[2]) - 1, Number(isoMatch[3]));
  }
  const itMatch = s.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  if (itMatch) {
    return Date.UTC(Number(itMatch[3]), Number(itMatch[2]) - 1, Number(itMatch[1]));
  }
  const parsed = Date.parse(s);
  if (!Number.isFinite(parsed)) return null;
  const d = new Date(parsed);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}

function normalizeSedeImpact(raw) {
  if (!isFeatureEnabled('asdCompliance')) {
    return String(raw || '').trim() || 'General';
  }
  const s = String(raw || '').toLowerCase();
  if (s.includes('panta')) return 'Panta Sport';
  if (s.includes('gold')) return 'Gold Star Gym';
  if (s.includes('paso')) return "Paso Pa'Lante";
  return 'Eventos / Otras';
}

function classifyTrialStatus(statoRaw) {
  const s = String(statoRaw || '').toLowerCase();
  if (s.includes('iscritt') || s.includes('inscript')) return 'iscritto';
  if (s.includes('provat') || s.includes('prob')) return 'provato';
  return 'prenotata';
}

function computeLocalVolanteoAnalytics(routeList, trialsList, windowDays = 14) {
  const routesSafe = Array.isArray(routeList) ? routeList : [];
  const trialsSafe = Array.isArray(trialsList) ? trialsList : [];

  const totalRoutes = routesSafe.length;
  const totalVolantes = routesSafe.reduce((s, r) => s + Number(r.volantes || 0), 0);
  const totalAfiches = routesSafe.reduce((s, r) => s + Number(r.afiches || 0), 0);
  const totalKm = Math.round(routesSafe.reduce((s, r) => s + Number(r.distanciaKm || 0), 0) * 100) / 100;

  let prenotate = 0;
  let provati = 0;
  let iscritti = 0;
  const sedeMap = new Map();
  const baseSedes = isFeatureEnabled('asdCompliance')
    ? ["Paso Pa'Lante", 'Panta Sport', 'Gold Star Gym']
    : getEscuelasOpts().filter((x) => x !== 'Todas las sedes');
  for (const sede of baseSedes) {
    sedeMap.set(sede, { sede, routes: 0, volantes: 0, afiches: 0, trials: 0, provati: 0, iscritti: 0 });
  }
  const ensureSede = (name) => {
    if (!sedeMap.has(name)) {
      sedeMap.set(name, { sede: name, routes: 0, volantes: 0, afiches: 0, trials: 0, provati: 0, iscritti: 0 });
    }
    return sedeMap.get(name);
  };

  for (const r of routesSafe) {
    const sedeKey =
      r.tipoObjetivo === 'evento' || r.objetivo === 'Todas las sedes'
        ? 'Eventos / Otras'
        : normalizeSedeImpact(r.objetivo);
    const bucket = ensureSede(sedeKey);
    bucket.routes += 1;
    bucket.volantes += Number(r.volantes || 0);
    bucket.afiches += Number(r.afiches || 0);
  }

  for (const t of trialsSafe) {
    const cls = classifyTrialStatus(t.stato);
    if (cls === 'iscritto') iscritti += 1;
    else if (cls === 'provato') provati += 1;
    else prenotate += 1;

    const sedeKey = normalizeSedeImpact(t.sedeScelta || t.sede);
    const bucket = ensureSede(sedeKey);
    bucket.trials += 1;
    if (cls === 'provato') bucket.provati += 1;
    if (cls === 'iscritto') bucket.iscritti += 1;
  }

  const totalTrials = trialsSafe.length;
  const volantesPorPrueba = totalTrials > 0 ? Math.round((totalVolantes / totalTrials) * 10) / 10 : null;
  const conversionPct = totalTrials > 0 ? Math.round((iscritti / totalTrials) * 100) : 0;

  const dayMs = 86400000;
  const sortedRoutes = [...routesSafe].sort((a, b) =>
    String(b.fecha || b.inicio || '').localeCompare(String(a.fecha || a.inicio || ''))
  );

  const routeImpact = sortedRoutes.slice(0, 10).map((r) => {
    const rMs = parseDateOnlyMs(r.fecha || r.inicio);
    const isGlobal = r.tipoObjetivo === 'evento' || r.objetivo === 'Todas las sedes';
    const rSede = normalizeSedeImpact(r.objetivo);
    let trialsInWindow = 0;
    let iscrittiInWindow = 0;

    if (rMs !== null) {
      const endMs = rMs + windowDays * dayMs;
      for (const t of trialsSafe) {
        const tMs = parseDateOnlyMs(t.timestamp || t.fecha || t.data);
        if (tMs === null || tMs < rMs || tMs > endMs) continue;
        if (!isGlobal && normalizeSedeImpact(t.sedeScelta || t.sede) !== rSede) continue;
        trialsInWindow += 1;
        if (classifyTrialStatus(t.stato) === 'iscritto') iscrittiInWindow += 1;
      }
    }

    return {
      id: r.id,
      fecha: r.fecha || '',
      objetivo: r.objetivo || 'Campaña',
      zona: r.zona || '',
      volantes: Number(r.volantes || 0),
      afiches: Number(r.afiches || 0),
      trialsInWindow,
      iscrittiInWindow
    };
  });

  const bySede = [...sedeMap.values()].filter(
    (s) => baseSedes.includes(s.sede) || s.routes > 0 || s.trials > 0
  );

  return {
    windowDays,
    summary: {
      totalRoutes,
      totalVolantes,
      totalAfiches,
      totalKm,
      totalTrials,
      prenotate,
      provati,
      iscritti,
      volantesPorPrueba,
      conversionPct
    },
    bySede,
    routeImpact,
    updatedAt: new Date().toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' })
  };
}

export async function renderVolanteoView(container, ctx) {
  const isAsd = isFeatureEnabled('asdCompliance');
  const escuelasOpts = getEscuelasOpts();
  const defCenter = getDefaultCenter();
  let subTab = 'grabar';
  let filterCamp = 'all';
  let routes = getVolanteoRoutes();
  let selectedRouteId = routes[0]?.id || null;
  let showAllStreets = true;
  let analytics = getModuleCache('volanteo_analytics')?.data || null;
  let analyticsNotice = '';
  let analyticsLoading = false;
  let destroyed = false;

  const savedDraft = getVolanteoDraft();
  let draft = savedDraft || {
    recording: false,
    paused: false,
    startedAtMs: 0,
    accumulatedMs: 0,
    lastTickMs: 0,
    tipoObjetivo: 'escuela',
    objetivoEscuela: escuelasOpts[0],
    objetivoEvento: EVENTOS_OPTS[0],
    eventoCustom: '',
    zona: '',
    notas: '',
    volantes: 0,
    afiches: 0,
    puntos: [],
    pines: [],
    lastAccuracy: null
  };

  let watchId = null;
  let wakeLockRef = null;
  let tickTimer = null;
  let oledActive = false;
  let lastGpsPointMs = 0;
  let livePosition = draft.puntos.length ? [...draft.puntos[draft.puntos.length - 1]] : null;

  const onVisibilityChange = () => {
    if (!destroyed && document.visibilityState === 'visible' && draft.recording && !draft.paused) {
      acquireWakeLock();
      if (subTab === 'mapa') drawMapCanvas();
    }
  };
  document.addEventListener('visibilitychange', onVisibilityChange);

  // Estado del mapa y replay Relive
  let mapState = {
    centerLat: defCenter[0],
    centerLng: defCenter[1],
    zoom: 15,
    panX: 0,
    panY: 0
  };
  const tileCache = new Map();
  let replayPlaying = false;
  let replayProgress = 0;
  let replayRafId = null;
  let replayStartTs = 0;

  ctx.setSubtitle?.(tr('Publicidad callejera offline · estilo Relive', 'Volantinaggio offline · stile Relive'));

  function mergeRemoteRoutes(remoteList) {
    const byId = new Map();
    for (const r of routes) {
      if (r?.id) byId.set(r.id, r);
    }
    for (const r of remoteList || []) {
      if (!r?.id) continue;
      const existing = byId.get(r.id);
      if (!existing || existing.syncStatus === 'synced') {
        byId.set(r.id, { ...r, syncStatus: r.syncStatus || 'synced' });
      }
    }
    routes = [...byId.values()].sort((a, b) => String(b.inicio || b.fecha || '').localeCompare(String(a.inicio || a.fecha || '')));
    setVolanteoRoutes(routes);
    setModuleCache('volanteo', routes);
    if (!selectedRouteId || !routes.some((r) => r.id === selectedRouteId)) {
      selectedRouteId = routes[0]?.id || null;
    }
  }

  function persistDraft() {
    setVolanteoDraft(draft);
  }

  function getElapsedMs() {
    if (!draft.recording) return draft.accumulatedMs || 0;
    if (draft.paused || !draft.lastTickMs) return draft.accumulatedMs || 0;
    return (draft.accumulatedMs || 0) + Math.max(0, Date.now() - draft.lastTickMs);
  }

  function currentObjetivoName() {
    if (draft.tipoObjetivo === 'escuela') return draft.objetivoEscuela || escuelasOpts[0];
    const custom = (draft.eventoCustom || '').trim();
    return custom || draft.objetivoEvento || EVENTOS_OPTS[0];
  }

  function stopReplay() {
    replayPlaying = false;
    if (replayRafId) {
      cancelAnimationFrame(replayRafId);
      replayRafId = null;
    }
  }

  async function releaseWakeLock() {
    try {
      if (wakeLockRef) {
        await wakeLockRef.release();
        wakeLockRef = null;
      }
    } catch (_) {}
  }

  async function acquireWakeLock() {
    try {
      if (navigator.wakeLock && typeof navigator.wakeLock.request === 'function') {
        wakeLockRef = await navigator.wakeLock.request('screen');
      }
    } catch (_) {}
  }

  function stopGpsWatch() {
    if (watchId !== null && typeof navigator !== 'undefined' && navigator.geolocation) {
      try {
        navigator.geolocation.clearWatch(watchId);
      } catch (_) {}
      watchId = null;
    }
    if (tickTimer) {
      clearInterval(tickTimer);
      tickTimer = null;
    }
  }

  function updateLiveTelemetryDom() {
    const timeEl = container.querySelector('#vol-live-time');
    const distEl = container.querySelector('#vol-live-dist');
    const ptsEl = container.querySelector('#vol-live-pts');
    const volEl = container.querySelector('#vol-count-volantes');
    const afiEl = container.querySelector('#vol-count-afiches');
    const km = totalDistanceKm(draft.puntos);
    const timeStr = formatDurationMs(getElapsedMs());
    if (timeEl) timeEl.textContent = timeStr;
    if (distEl) distEl.textContent = `${km.toFixed(2)} km`;
    if (ptsEl) {
      const acc = draft.lastAccuracy ? ` · ±${Math.round(draft.lastAccuracy)}m` : '';
      ptsEl.textContent = `${draft.puntos.length} pts${acc}`;
    }
    if (volEl && document.activeElement !== volEl) volEl.value = String(draft.volantes);
    if (afiEl && document.activeElement !== afiEl) afiEl.value = String(draft.afiches);

    const oledTime = document.getElementById('oled-time');
    const oledDist = document.getElementById('oled-dist');
    const oledVol = document.getElementById('oled-vol');
    if (oledTime) oledTime.textContent = timeStr;
    if (oledDist) oledDist.textContent = `${km.toFixed(2)} km`;
    if (oledVol) oledVol.textContent = `${draft.volantes} vol · ${draft.afiches} af`;
  }

  function startGpsWatch() {
    stopGpsWatch();
    tickTimer = setInterval(() => {
      if (destroyed) return;
      updateLiveTelemetryDom();
    }, 1000);

    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      ctx.toast('GPS del navegador no disponible: podés usar Simular o Importar .GPX.', 'warn');
      return;
    }

    watchId = navigator.geolocation.watchPosition(
      (pos) => {
        if (destroyed || !draft.recording || draft.paused) return;
        const { latitude, longitude, accuracy } = pos.coords;
        draft.lastAccuracy = accuracy;
        if (accuracy && accuracy > 150 && draft.puntos.length > 0) {
          updateLiveTelemetryDom();
          return;
        }

        const nextPt = [Math.round(latitude * 100000) / 100000, Math.round(longitude * 100000) / 100000];
        livePosition = nextPt;
        const nowMs = Date.now();
        const prev = draft.puntos[draft.puntos.length - 1];
        if (!prev) {
          draft.puntos.push(nextPt);
          lastGpsPointMs = nowMs;
          persistDraft();
          updateLiveTelemetryDom();
          if (subTab === 'mapa') {
            centerMapOnRoute(null);
            drawMapCanvas();
          }
          return;
        }
        const deltaKm = haversineKm(prev, nextPt);
        const elapsedSec = lastGpsPointMs ? Math.max(1, (nowMs - lastGpsPointMs) / 1000) : 10;
        const speedKmh = deltaKm / (elapsedSec / 3600);
        // Evitar ruido quieto (< 8m) y saltos GPS instantáneos imposibles (> 45 km/h en pocos segundos),
        // pero permitir retomar la caminata si el teléfono estuvo bloqueado en el bolsillo.
        const isGlitchJump = deltaKm > 0.3 && elapsedSec < 12 && speedKmh > 60;
        const isPlausibleMove = deltaKm >= 0.008 && (!isGlitchJump && (speedKmh <= 45 || (elapsedSec >= 20 && (!accuracy || accuracy <= 80))));
        if (isPlausibleMove) {
          draft.puntos.push(nextPt);
          lastGpsPointMs = nowMs;
          persistDraft();
          updateLiveTelemetryDom();
          if (subTab === 'mapa') drawMapCanvas();
        } else {
          updateLiveTelemetryDom();
          if (subTab === 'mapa') drawMapCanvas();
        }
      },
      (err) => {
        ctx.toast(`GPS: ${err.message || 'sin permiso o señal débil'}.`, 'warn');
      },
      { enableHighAccuracy: true, maximumAge: 3000, timeout: 15000 }
    );
  }

  function getFilteredRoutes() {
    if (filterCamp === 'all') return routes;
    return routes.filter((r) => r.tipoObjetivo === filterCamp);
  }

  function centerMapOnRoute(route) {
    const livePts = draft.puntos.length ? draft.puntos : livePosition ? [livePosition] : [];
    const pts = route?.puntos?.length
      ? route.puntos
      : draft.recording && livePts.length
        ? livePts
        : routes.flatMap((r) => r.puntos || []).length
          ? routes.flatMap((r) => r.puntos || [])
          : livePts;
    if (!pts.length) {
      const c = getDefaultCenter();
      mapState.centerLat = c[0];
      mapState.centerLng = c[1];
      mapState.zoom = 15;
      mapState.panX = 0;
      mapState.panY = 0;
      return;
    }
    let minLat = 90;
    let maxLat = -90;
    let minLng = 180;
    let maxLng = -180;
    for (const [lat, lng] of pts) {
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
      if (lng < minLng) minLng = lng;
      if (lng > maxLng) maxLng = lng;
    }
    mapState.centerLat = (minLat + maxLat) / 2;
    mapState.centerLng = (minLng + maxLng) / 2;
    const span = Math.max(maxLat - minLat, maxLng - minLng, 0.002);
    if (span > 0.05) mapState.zoom = 13;
    else if (span > 0.018) mapState.zoom = 14;
    else if (span > 0.006) mapState.zoom = 15;
    else mapState.zoom = 16;
    mapState.panX = 0;
    mapState.panY = 0;
  }

  function locateMeOnMap() {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      ctx.toast(tr('GPS no disponible en este navegador.', 'GPS non disponibile su questo browser.'), 'warn');
      return;
    }
    ctx.toast(tr('Buscando tu ubicación GPS...', 'Ricerca posizione GPS...'), 'ok');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        if (destroyed) return;
        const pt = [
          Math.round(pos.coords.latitude * 100000) / 100000,
          Math.round(pos.coords.longitude * 100000) / 100000
        ];
        livePosition = pt;
        draft.lastAccuracy = pos.coords.accuracy || draft.lastAccuracy;
        mapState.centerLat = pt[0];
        mapState.centerLng = pt[1];
        mapState.zoom = 16;
        mapState.panX = 0;
        mapState.panY = 0;
        drawMapCanvas();
      },
      (err) => {
        ctx.toast(`GPS: ${err.message || tr('sin permiso o señal débil.', 'permesso negato o segnale debole.')}`, 'warn');
      },
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 12000 }
    );
  }

  function getTileUrl(provider, z, x, y) {
    if (provider === 'esri') {
      return `https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/${z}/${y}/${x}`;
    }
    return `https://tile.openstreetmap.org/${z}/${x}/${y}.png`;
  }

  function drawMapCanvas() {
    const canvas = container.querySelector('#vol-map-canvas');
    if (!canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = canvas.getBoundingClientRect();
    const w = Math.max(280, Math.round(rect.width || 340));
    const h = Math.max(300, Math.round(rect.height || 360));
    if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
      canvas.width = w * dpr;
      canvas.height = h * dpr;
    }
    const g = canvas.getContext('2d');
    if (!g) return;
    g.save();
    g.scale(dpr, dpr);

    const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
    g.fillStyle = isDark ? '#121316' : '#E2E8F0';
    g.fillRect(0, 0, w, h);

    // Grilla base offline siempre visible
    g.strokeStyle = isDark ? 'rgba(255,255,255,0.06)' : 'rgba(15,23,42,0.08)';
    g.lineWidth = 1;
    for (let x = 0; x < w; x += 36) {
      g.beginPath();
      g.moveTo(x, 0);
      g.lineTo(x, h);
      g.stroke();
    }
    for (let y = 0; y < h; y += 36) {
      g.beginPath();
      g.moveTo(0, y);
      g.lineTo(w, y);
      g.stroke();
    }

    const z = mapState.zoom;
    const [cx, cy] = latLngToWorld(mapState.centerLat, mapState.centerLng, z);
    const originX = cx - w / 2 - mapState.panX;
    const originY = cy - h / 2 - mapState.panY;

    const toPx = ([lat, lng]) => {
      const [wx, wy] = latLngToWorld(lat, lng, z);
      return [wx - originX, wy - originY];
    };

    // Tiles callejeros (Esri World Street Map -> fallback automático a OpenStreetMap, sin API key ni CORS)
    let tilesAttempted = 0;
    let tilesLoaded = 0;
    let tilesFailed = 0;
    if (!isOfflineEffective()) {
      const minTx = Math.floor(originX / 256);
      const maxTx = Math.floor((originX + w) / 256);
      const minTy = Math.floor(originY / 256);
      const maxTy = Math.floor((originY + h) / 256);
      const maxTile = Math.pow(2, z);
      for (let tx = minTx; tx <= maxTx; tx++) {
        for (let ty = minTy; ty <= maxTy; ty++) {
          if (ty < 0 || ty >= maxTile) continue;
          tilesAttempted++;
          const wrapTx = ((tx % maxTile) + maxTile) % maxTile;
          const tileKey = `v3/${z}/${wrapTx}/${ty}`;
          const px = tx * 256 - originX;
          const py = ty * 256 - originY;
          let entry = tileCache.get(tileKey);
          if (!entry) {
            const img = new Image();
            img.referrerPolicy = 'origin';
            entry = { img, provider: 'esri', loaded: false, failed: false };
            tileCache.set(tileKey, entry);
            img.onload = () => {
              entry.loaded = true;
              entry.failed = false;
              if (!destroyed && subTab === 'mapa') drawMapCanvas();
            };
            img.onerror = () => {
              if (entry.provider === 'esri') {
                entry.provider = 'osm';
                img.src = getTileUrl('osm', z, wrapTx, ty);
              } else {
                entry.failed = true;
                if (!destroyed && subTab === 'mapa') drawMapCanvas();
              }
            };
            img.src = getTileUrl('esri', z, wrapTx, ty);
          }
          if (entry.loaded && !entry.failed) {
            tilesLoaded++;
            g.globalAlpha = isDark ? 0.78 : 0.98;
            g.drawImage(entry.img, px, py, 256, 256);
            g.globalAlpha = 1;
          } else if (entry.failed) {
            tilesFailed++;
          }
        }
      }
    }

    const filtered = getFilteredRoutes();
    const activeRoute = filtered.find((r) => r.id === selectedRouteId) || filtered[0] || null;

    // Dibujar historial completo de calles cubiertas
    if (showAllStreets) {
      for (const r of filtered) {
        if (!Array.isArray(r.puntos) || r.puntos.length < 2) continue;
        if (activeRoute && r.id === activeRoute.id) continue;
        g.strokeStyle = isDark ? 'rgba(251, 191, 36, 0.55)' : 'rgba(15, 23, 42, 0.45)';
        g.lineWidth = 3.5;
        g.lineCap = 'round';
        g.lineJoin = 'round';
        g.beginPath();
        r.puntos.forEach((pt, idx) => {
          const [px, py] = toPx(pt);
          if (idx === 0) g.moveTo(px, py);
          else g.lineTo(px, py);
        });
        g.stroke();
      }
    }

    // Dibujar ruta seleccionada (con soporte de progreso Replay estilo Relive)
    if (activeRoute && Array.isArray(activeRoute.puntos) && activeRoute.puntos.length > 0) {
      const pts = activeRoute.puntos;
      const limit = replayPlaying ? Math.max(1, replayProgress * (pts.length - 1)) : pts.length - 1;

      // Trazo tenue completo de referencia durante replay
      if (replayPlaying && pts.length > 1) {
        g.strokeStyle = 'rgba(237, 50, 55, 0.25)';
        g.lineWidth = 4;
        g.lineCap = 'round';
        g.beginPath();
        pts.forEach((pt, idx) => {
          const [px, py] = toPx(pt);
          if (idx === 0) g.moveTo(px, py);
          else g.lineTo(px, py);
        });
        g.stroke();
      }

      // Trazo activo
      g.strokeStyle = '#ED3237';
      g.lineWidth = 5;
      g.lineCap = 'round';
      g.lineJoin = 'round';
      g.beginPath();
      const wholeIdx = Math.floor(limit);
      const frac = limit - wholeIdx;
      for (let i = 0; i <= wholeIdx && i < pts.length; i++) {
        const [px, py] = toPx(pts[i]);
        if (i === 0) g.moveTo(px, py);
        else g.lineTo(px, py);
      }
      let headPt = pts[Math.min(wholeIdx, pts.length - 1)];
      if (wholeIdx + 1 < pts.length && frac > 0) {
        const a = pts[wholeIdx];
        const b = pts[wholeIdx + 1];
        headPt = [a[0] + (b[0] - a[0]) * frac, a[1] + (b[1] - a[1]) * frac];
        const [hx, hy] = toPx(headPt);
        g.lineTo(hx, hy);
      }
      g.stroke();

      // Inicio verde
      const [sx, sy] = toPx(pts[0]);
      g.fillStyle = '#16A34A';
      g.beginPath();
      g.arc(sx, sy, 6, 0, Math.PI * 2);
      g.fill();
      g.strokeStyle = '#FFFFFF';
      g.lineWidth = 2;
      g.stroke();

      // Pines de volanteo
      for (const pin of activeRoute.pines || []) {
        const [px, py] = toPx([pin.lat, pin.lng]);
        g.fillStyle = '#D97706';
        g.beginPath();
        g.arc(px, py, 6, 0, Math.PI * 2);
        g.fill();
        g.strokeStyle = '#FFFFFF';
        g.lineWidth = 2;
        g.stroke();
      }

      // Marcador final / animador Relive
      const endTarget = replayPlaying ? headPt : pts[pts.length - 1];
      const [ex, ey] = toPx(endTarget);
      if (replayPlaying) {
        g.fillStyle = 'rgba(237, 50, 55, 0.25)';
        g.beginPath();
        g.arc(ex, ey, 14, 0, Math.PI * 2);
        g.fill();
      }
      g.fillStyle = '#ED3237';
      g.beginPath();
      g.arc(ex, ey, 7, 0, Math.PI * 2);
      g.fill();
      g.strokeStyle = '#FFFFFF';
      g.lineWidth = 2.5;
      g.stroke();
    }

    // Dibujar recorrido EN VIVO en curso (draft.puntos + draft.pines)
    if (draft.puntos.length > 0) {
      if (draft.puntos.length > 1) {
        g.strokeStyle = '#2563EB';
        g.lineWidth = 5;
        g.lineCap = 'round';
        g.lineJoin = 'round';
        g.beginPath();
        draft.puntos.forEach((pt, idx) => {
          const [px, py] = toPx(pt);
          if (idx === 0) g.moveTo(px, py);
          else g.lineTo(px, py);
        });
        g.stroke();
      }
      for (const pin of draft.pines || []) {
        const [px, py] = toPx([pin.lat, pin.lng]);
        g.fillStyle = '#D97706';
        g.beginPath();
        g.arc(px, py, 6, 0, Math.PI * 2);
        g.fill();
        g.strokeStyle = '#FFFFFF';
        g.lineWidth = 2;
        g.stroke();
      }
    }

    // Punto azul de ubicación GPS actual
    if (livePosition) {
      const [lx, ly] = toPx(livePosition);
      g.fillStyle = 'rgba(37, 99, 235, 0.22)';
      g.beginPath();
      g.arc(lx, ly, 15, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = '#2563EB';
      g.beginPath();
      g.arc(lx, ly, 6.5, 0, Math.PI * 2);
      g.fill();
      g.strokeStyle = '#FFFFFF';
      g.lineWidth = 2.5;
      g.stroke();
    }

    // Aviso sutil si está offline o sin tiles callejeros
    if (isOfflineEffective() || (tilesAttempted > 0 && tilesLoaded === 0 && tilesFailed === tilesAttempted)) {
      const msg = isOfflineEffective()
        ? tr('Modo sin señal (grilla offline)', 'Modalità offline (griglia)')
        : tr('Sin mapa callejero (revisá conexión)', 'Mappa stradale non disponibile');
      g.font = '600 11px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
      const tw = g.measureText(msg).width + 16;
      g.fillStyle = 'rgba(8, 8, 8, 0.78)';
      g.fillRect(w - tw - 10, h - 30, tw, 22);
      g.fillStyle = '#F8FAFC';
      g.fillText(msg, w - tw - 2, h - 15);
    }

    g.restore();

    // Actualizar HUD de replay si existe
    const hudEl = container.querySelector('#vol-replay-hud');
    if (hudEl && activeRoute) {
      const pct = replayPlaying ? replayProgress : 1;
      const curKm = (Number(activeRoute.distanciaKm || 0) * pct).toFixed(2);
      const curVol = Math.round(Number(activeRoute.volantes || 0) * pct);
      hudEl.textContent = `${activeRoute.objetivo || ''} · ${curKm} km · ${curVol} vol`;
    }
  }

  function startReplay(route) {
    stopReplay();
    if (!route || !route.puntos || route.puntos.length < 2) {
      ctx.toast('Esta ruta no tiene suficientes puntos para replay.', 'warn');
      return;
    }
    centerMapOnRoute(route);
    replayPlaying = true;
    replayProgress = 0;
    replayStartTs = performance.now();
    const duration = 7000;

    const btn = container.querySelector('#vol-replay-btn');
    if (btn) btn.textContent = '⏸ Pausar';

    function step(now) {
      if (destroyed || !replayPlaying || subTab !== 'mapa') return;
      const elapsed = now - replayStartTs;
      replayProgress = Math.min(1, elapsed / duration);
      drawMapCanvas();
      if (replayProgress >= 1) {
        replayPlaying = false;
        const b = container.querySelector('#vol-replay-btn');
        if (b) b.textContent = '▶ Replay';
        return;
      }
      replayRafId = requestAnimationFrame(step);
    }
    replayRafId = requestAnimationFrame(step);
  }

  async function trySyncRouteToServer(route) {
    if (isOfflineEffective()) {
      enqueueAction('PWA_VOLANTEO_SAVE', { route }, `Volanteo ${route.objetivo}`);
      return 'queued';
    }
    try {
      await callApi('PWA_VOLANTEO_SAVE', { route }, { reqId: generateReqId() });
      return 'synced';
    } catch (err) {
      if (err.errorCode === 'UNKNOWN_ACTION') {
        return 'local_only';
      }
      if (err.isNetworkError) {
        enqueueAction('PWA_VOLANTEO_SAVE', { route }, `Volanteo ${route.objetivo}`);
        return 'queued';
      }
      return 'local_only';
    }
  }

  async function finalizeAndSaveDraft() {
    const objetivo = currentObjetivoName();
    if (!objetivo) {
      playError();
      ctx.toast('Elegí la escuela o evento publicitado.', 'warn');
      return;
    }
    if ((Number(draft.volantes) || 0) + (Number(draft.afiches) || 0) <= 0) {
      playError();
      ctx.toast('Indicá la cantidad de volantes o afiches entregados.', 'warn');
      return;
    }

    stopGpsWatch();
    await releaseWakeLock();
    oledActive = false;

    const pts = simplifyTrack(draft.puntos.length ? draft.puntos : buildSimulatedRoutePoints().slice(0, 2), 200);
    const durMin = Math.max(1, Math.round(getElapsedMs() / 60000));
    const distKm = totalDistanceKm(pts);
    const nowIso = new Date().toISOString();

    const newRoute = {
      id: 'VOL-' + Date.now().toString(36).toUpperCase(),
      fecha: todayIsoLocal(),
      inicio: draft.startedAtMs ? new Date(draft.startedAtMs).toISOString() : nowIso,
      fin: nowIso,
      duracionMin: durMin,
      distanciaKm: distKm,
      volantes: Math.max(0, parseInt(draft.volantes, 10) || 0),
      afiches: Math.max(0, parseInt(draft.afiches, 10) || 0),
      tipoObjetivo: draft.tipoObjetivo,
      objetivo,
      zona: (draft.zona || '').trim() || getDefaultZone(),
      notas: (draft.notas || '').trim(),
      puntos: pts,
      pines: draft.pines || [],
      syncStatus: 'local_only'
    };

    const syncStatus = await trySyncRouteToServer(newRoute);
    newRoute.syncStatus = syncStatus;

    routes = [newRoute, ...routes];
    setVolanteoRoutes(routes);
    setModuleCache('volanteo', routes);
    selectedRouteId = newRoute.id;

    // Reset draft
    draft = {
      recording: false,
      paused: false,
      startedAtMs: 0,
      accumulatedMs: 0,
      lastTickMs: 0,
      tipoObjetivo: draft.tipoObjetivo,
      objetivoEscuela: draft.objetivoEscuela,
      objetivoEvento: draft.objetivoEvento,
      eventoCustom: '',
      zona: '',
      notas: '',
      volantes: 0,
      afiches: 0,
      puntos: [],
      pines: [],
      lastAccuracy: null
    };
    clearVolanteoDraft();

    playSuccess();
    const statusMsg =
      syncStatus === 'synced'
        ? 'Recorrido guardado y sincronizado en Sheets.'
        : syncStatus === 'queued'
          ? 'Recorrido guardado local y en cola offline.'
          : 'Recorrido guardado en el teléfono (listo para sincronizar con v8.15).';
    ctx.toast(statusMsg, 'ok');
    centerMapOnRoute(newRoute);
    subTab = 'mapa';
    render();
  }

  function openAddPinModal() {
    const lastPt = draft.puntos[draft.puntos.length - 1] || getDefaultCenter();
    const html = `
      <div class="form-stack">
        <div class="hint">Coordenada: ${lastPt[0].toFixed(5)}, ${lastPt[1].toFixed(5)}</div>
        <div class="field">
          <label for="pin-nota">Lugar / Referencia</label>
          <input id="pin-nota" type="text" placeholder="Ej: Escuela primaria, comercio amigo...">
        </div>
        <div class="grid-2">
          <div class="field">
            <label for="pin-vol">Volantes aquí</label>
            <input id="pin-vol" type="number" min="0" value="25">
          </div>
          <div class="field">
            <label for="pin-af">Afiches aquí</label>
            <input id="pin-af" type="number" min="0" value="1">
          </div>
        </div>
        <button type="button" id="pin-save-btn" class="btn btn-primary">Guardar Pin</button>
      </div>
    `;
    ctx.openModal('Marcar Punto de Volanteo', html, (m) => {
      m.querySelector('#pin-save-btn')?.addEventListener('click', () => {
        playTap();
        const nota = m.querySelector('#pin-nota').value.trim() || 'Punto de entrega';
        const vol = Math.max(0, parseInt(m.querySelector('#pin-vol').value, 10) || 0);
        const af = Math.max(0, parseInt(m.querySelector('#pin-af').value, 10) || 0);
        if (!draft.puntos.length) draft.puntos.push([...lastPt]);
        draft.pines.push({ lat: lastPt[0], lng: lastPt[1], nota, volantes: vol, afiches: af });
        draft.volantes = (Number(draft.volantes) || 0) + vol;
        draft.afiches = (Number(draft.afiches) || 0) + af;
        persistDraft();
        ctx.closeModal();
        playSuccess();
        ctx.toast(`Pin guardado (+${vol} vol / +${af} af).`, 'ok');
        render();
      });
    });
  }

  function openGpxImportModal(parsed) {
    const html = `
      <div class="form-stack">
        <div class="alert-box alert-blue">
          Track leído: <strong>${parsed.rawCount} puntos</strong> (${totalDistanceKm(parsed.points).toFixed(2)} km).
        </div>
        <div class="grid-2">
          <div class="field">
            <label for="gpx-tipo">Qué se publicitó</label>
            <select id="gpx-tipo">
              <option value="escuela">Escuela / Sede</option>
              <option value="evento">Evento Especial</option>
            </select>
          </div>
          <div class="field">
            <label for="gpx-obj">${tr('Detalle', 'Dettaglio')}</label>
            <input id="gpx-obj" type="text" value="${esc(parsed.name || escuelasOpts[0])}">
          </div>
        </div>
        <div class="grid-2">
          <div class="field">
            <label for="gpx-vol">Volantes</label>
            <input id="gpx-vol" type="number" min="0" value="100">
          </div>
          <div class="field">
            <label for="gpx-af">Afiches</label>
            <input id="gpx-af" type="number" min="0" value="2">
          </div>
        </div>
        <div class="field">
          <label for="gpx-zona">Zona / Barrio</label>
          <input id="gpx-zona" type="text" placeholder="Ej: Centro / Giotto">
        </div>
        <button type="button" id="gpx-save-btn" class="btn btn-primary">Importar y Guardar</button>
      </div>
    `;
    ctx.openModal('Completar Datos del .GPX', html, (m) => {
      m.querySelector('#gpx-save-btn')?.addEventListener('click', async () => {
        const tipo = m.querySelector('#gpx-tipo').value;
        const obj = m.querySelector('#gpx-obj').value.trim() || `${tr('Campaña', 'Campagna')} ${getDefaultZone()}`;
        const vol = Math.max(0, parseInt(m.querySelector('#gpx-vol').value, 10) || 0);
        const af = Math.max(0, parseInt(m.querySelector('#gpx-af').value, 10) || 0);
        const zona = m.querySelector('#gpx-zona').value.trim() || getDefaultZone();
        const newRoute = {
          id: 'VOL-' + Date.now().toString(36).toUpperCase(),
          fecha: todayIsoLocal(),
          inicio: new Date().toISOString(),
          fin: new Date().toISOString(),
          duracionMin: Math.max(10, Math.round(totalDistanceKm(parsed.points) * 14)),
          distanciaKm: totalDistanceKm(parsed.points),
          volantes: vol,
          afiches: af,
          tipoObjetivo: tipo,
          objetivo: obj,
          zona,
          notas: 'Importado desde archivo .GPX',
          puntos: parsed.points,
          pines: [],
          syncStatus: 'local_only'
        };
        newRoute.syncStatus = await trySyncRouteToServer(newRoute);
        routes = [newRoute, ...routes];
        setVolanteoRoutes(routes);
        setModuleCache('volanteo', routes);
        selectedRouteId = newRoute.id;
        ctx.closeModal();
        playSuccess();
        ctx.toast('Archivo .GPX importado.', 'ok');
        centerMapOnRoute(newRoute);
        subTab = 'mapa';
        render();
      });
    });
  }

  function renderOledOverlay() {
    let overlay = document.getElementById('vol-oled-overlay');
    if (!oledActive) {
      if (overlay) overlay.remove();
      return;
    }
    if (!overlay) {
      overlay = document.createElement('div');
      overlay.id = 'vol-oled-overlay';
      overlay.className = 'oled-overlay';
      document.body.appendChild(overlay);
    }
    const km = totalDistanceKm(draft.puntos);
    overlay.innerHTML = `
      <div class="oled-inner">
        <div class="oled-tag">MODO BATERÍA OLED · GRABANDO VOLANTEO</div>
        <div class="oled-big" id="oled-time">${formatDurationMs(getElapsedMs())}</div>
        <div class="oled-mid" id="oled-dist">${km.toFixed(2)} km</div>
        <div class="oled-mid" id="oled-vol">${draft.volantes} vol · ${draft.afiches} af</div>
        <div class="oled-tag">${esc(currentObjetivoName())}</div>
        <div style="display:flex;gap:10px;margin-top:20px;width:100%;max-width:300px;">
          <button type="button" id="oled-plus-vol" class="btn btn-outline btn-sm" style="flex:1;color:#E2E8F0;border-color:#334155;">+25 Vol</button>
          <button type="button" id="oled-exit" class="btn btn-primary btn-sm" style="flex:1;">Salir OLED</button>
        </div>
      </div>
    `;
    overlay.querySelector('#oled-plus-vol')?.addEventListener('click', () => {
      playTap();
      draft.volantes = (Number(draft.volantes) || 0) + 25;
      persistDraft();
      updateLiveTelemetryDom();
    });
    overlay.querySelector('#oled-exit')?.addEventListener('click', async () => {
      playTap();
      oledActive = false;
      await releaseWakeLock();
      renderOledOverlay();
    });
  }

  function renderImpactoHtml() {
    if (analyticsLoading && !analytics) {
      return `<div class="card"><div class="loading-state">${tr('Calculando impacto Volanteo vs Clases de Prueba...', 'Calcolo impatto Volantinaggio vs Lezioni Prova...')}</div></div>`;
    }
    const model =
      analytics ||
      computeLocalVolanteoAnalytics(routes, getModuleCache('students')?.data?.pendingTrials || [], 14);
    const sum = model.summary || {};
    const bySede = Array.isArray(model.bySede) ? model.bySede : [];
    const routeImpact = Array.isArray(model.routeImpact) ? model.routeImpact : [];
    const winDays = Number(model.windowDays || 14);
    const maxVol = Math.max(1, ...bySede.map((s) => Number(s.volantes || 0)));
    const maxTrials = Math.max(1, ...bySede.map((s) => Number(s.trials || 0)));

    return `
      ${analyticsNotice ? `<div class="alert-box alert-blue" style="margin-bottom:12px;">${esc(analyticsNotice)}</div>` : ''}

      <div class="card dobok-accent">
        <div class="card-header" style="margin-bottom:10px;">
          <div>
            <h3 class="card-title">${tr('Embudo Volanteo → Pruebas', 'Funnel Volantinaggio → Prove')}</h3>
            <p class="card-sub">${Number(sum.totalRoutes || 0)} ${tr('rutas', 'percorsi')} · ${Number(sum.totalKm || 0).toFixed(1)} km${model.updatedAt ? ` · ${tr('Act.', 'Agg.')} ${esc(model.updatedAt)}` : ''}</p>
          </div>
          <button type="button" id="vol-refresh-impact-btn" class="btn btn-outline btn-sm" ${analyticsLoading ? 'disabled' : ''}>
            ${analyticsLoading ? '...' : tr('Actualizar', 'Aggiorna')}
          </button>
        </div>

        <div class="kv-grid">
          <div class="kv-item">
            <small>${tr('Volantes / Afiches', 'Volantini / Locandine')}</small>
            <strong>${Number(sum.totalVolantes || 0)} vol · ${Number(sum.totalAfiches || 0)} af</strong>
          </div>
          <div class="kv-item">
            <small>${tr('Pruebas registradas', 'Prove registrate')}</small>
            <strong>${Number(sum.totalTrials || 0)} (${Number(sum.prenotate || 0)}/${Number(sum.provati || 0)}/${Number(sum.iscritti || 0)})</strong>
          </div>
          <div class="kv-item">
            <small>${tr('Eficiencia', 'Efficienza')}</small>
            <strong>${sum.volantesPorPrueba !== null && sum.volantesPorPrueba !== undefined ? `${sum.volantesPorPrueba} ${tr('vol/prueba', 'vol/prova')}` : '—'}</strong>
          </div>
          <div class="kv-item">
            <small>${tr('Conversión a Inscripto', 'Conversione Iscritti')}</small>
            <strong>${Number(sum.conversionPct || 0)} % (${Number(sum.iscritti || 0)}/${Number(sum.totalTrials || 0)})</strong>
          </div>
        </div>
        <div class="hint" style="margin-top:8px;">${
          isAsd
            ? tr('Desglose pruebas: Prenotata / Provato / Iscritto.', 'Dettaglio prove: Prenotata / Provato / Iscritto.')
            : 'Desglose pruebas: Reservada / Probó / Inscripto.'
        }</div>
      </div>

      <div class="card">
        <div class="card-header" style="margin-bottom:6px;">
          <h3 class="card-title">${tr('Rendimiento por Sede', 'Rendimento per Sede')}</h3>
          <span class="badge badge-gray">${bySede.length}</span>
        </div>
        ${
          bySede.length
            ? bySede
                .map((s) => {
                  const volPct = Math.round((Number(s.volantes || 0) / maxVol) * 100);
                  const trPct = Math.round((Number(s.trials || 0) / maxTrials) * 100);
                  return `
                  <div class="impact-bar-row">
                    <div class="impact-bar-head">
                      <strong>${esc(s.sede)}</strong>
                      <span class="hint">${Number(s.volantes || 0)} vol · ${Number(s.trials || 0)} pr. (${Number(s.iscritti || 0)} inscr.)</span>
                    </div>
                    <div class="impact-bar-track" title="${tr('Volantes', 'Volantini')}">
                      <div class="impact-bar-fill" style="width:${volPct}%;"></div>
                    </div>
                    <div class="impact-bar-track" title="${tr('Pruebas', 'Prove')}">
                      <div class="impact-bar-fill green" style="width:${trPct}%;"></div>
                    </div>
                  </div>
                `;
                })
                .join('')
            : `<div class="empty-state">${tr('Sin datos por sede todavía.', 'Nessun dato per sede.')}</div>`
        }
      </div>

      <div class="card">
        <div class="card-header" style="margin-bottom:6px;">
          <div>
            <h3 class="card-title">${tr('Impacto por Recorrido', 'Impatto per Percorso')}</h3>
            <p class="card-sub">${tr(`Pruebas ingresadas dentro de los +${winDays} días`, `Prove arrivate entro +${winDays} giorni`)}</p>
          </div>
          <span class="badge badge-blue">${routeImpact.length}</span>
        </div>
        ${
          routeImpact.length
            ? routeImpact
                .map(
                  (r) => `
                  <div class="list-item">
                    <div>
                      <strong>${esc(r.objetivo)}</strong>
                      <div class="hint">${esc(r.fecha)}${r.zona ? ` · ${esc(r.zona)}` : ''} · ${Number(r.volantes || 0)} vol</div>
                    </div>
                    <div style="text-align:right;flex-shrink:0;">
                      <span class="badge ${r.trialsInWindow > 0 ? 'badge-green' : 'badge-gray'}">
                        +${Number(r.trialsInWindow || 0)} ${tr(`prueba${r.trialsInWindow === 1 ? '' : 's'}`, r.trialsInWindow === 1 ? 'prova' : 'prove')}
                      </span>
                      ${
                        Number(r.iscrittiInWindow || 0) > 0
                          ? `<div class="hint" style="margin-top:2px;">${Number(r.iscrittiInWindow)} inscr.</div>`
                          : ''
                      }
                    </div>
                  </div>
                `
                )
                .join('')
            : `<div class="empty-state">${tr('Todavía no hay recorridos para cruzar.', 'Nessun percorso da incrociare.')}</div>`
        }
      </div>

      <button type="button" id="vol-ask-ia-btn" class="btn btn-primary btn-lg" style="width:100%;">
        ${tr('Analizar resultados con Asistente IA', 'Analizza risultati con Assistente IA')}
      </button>
    `;
  }

  function render() {
    if (destroyed) return;
    const filtered = getFilteredRoutes();
    const totalKm = filtered.reduce((s, r) => s + Number(r.distanciaKm || 0), 0);
    const totalVol = filtered.reduce((s, r) => s + Number(r.volantes || 0), 0);
    const totalAf = filtered.reduce((s, r) => s + Number(r.afiches || 0), 0);
    const activeRoute = filtered.find((r) => r.id === selectedRouteId) || filtered[0] || null;
    if (activeRoute) selectedRouteId = activeRoute.id;

    container.innerHTML = `
      <div class="summary-strip" style="grid-template-columns:repeat(4,1fr);">
        <div class="stat-pill"><strong>${filtered.length}</strong><span>${tr('Rutas', 'Percorsi')}</span></div>
        <div class="stat-pill"><strong>${totalKm.toFixed(1)}</strong><span>Km</span></div>
        <div class="stat-pill"><strong>${totalVol}</strong><span>${tr('Volantes', 'Volantini')}</span></div>
        <div class="stat-pill"><strong>${totalAf}</strong><span>${tr('Afiches', 'Locandine')}</span></div>
      </div>

      <div class="chip-row">
        <button type="button" class="chip ${filterCamp === 'all' ? 'active' : ''}" data-vol-filter="all">${tr('Todo', 'Tutti')}</button>
        <button type="button" class="chip ${filterCamp === 'escuela' ? 'active' : ''}" data-vol-filter="escuela">${tr('Escuelas', 'Sedi')}</button>
        <button type="button" class="chip ${filterCamp === 'evento' ? 'active' : ''}" data-vol-filter="evento">${tr('Eventos', 'Eventi')}</button>
      </div>

      <div class="subtabs">
        <button type="button" class="subtab-btn ${subTab === 'grabar' ? 'active' : ''}" data-vol-tab="grabar">${tr('Grabar', 'Registra')}</button>
        <button type="button" class="subtab-btn ${subTab === 'mapa' ? 'active' : ''}" data-vol-tab="mapa">${tr('Mapa', 'Mappa')}</button>
        <button type="button" class="subtab-btn ${subTab === 'historial' ? 'active' : ''}" data-vol-tab="historial">${tr('Historial', 'Storico')} (${filtered.length})</button>
        <button type="button" class="subtab-btn ${subTab === 'impacto' ? 'active' : ''}" data-vol-tab="impacto">${tr('Impacto', 'Impatto')}</button>
      </div>

      ${
        subTab === 'grabar'
          ? `
          <div class="card dobok-accent">
            <div class="card-header" style="margin-bottom:10px;">
              <div>
                <h3 class="card-title">${tr('Campaña / Objetivo', 'Campagna / Obiettivo')}</h3>
                <p class="card-sub">${tr('Qué escuela o evento estás publicitando', 'Quale sede o evento stai promuovendo')}</p>
              </div>
              <span class="badge ${draft.recording ? (draft.paused ? 'badge-amber' : 'badge-red') : 'badge-gray'}">
                ${draft.recording ? (draft.paused ? tr('Pausado', 'In pausa') : tr('Grabando GPS', 'GPS attivo')) : tr('Listo', 'Pronto')}
              </span>
            </div>

            <div class="mode-switch" style="margin-bottom:10px;">
              <button type="button" class="mode-btn ${draft.tipoObjetivo === 'escuela' ? 'active' : ''}" data-tipo-obj="escuela">${tr('Escuela / Sede', 'Scuola / Sede')}</button>
              <button type="button" class="mode-btn ${draft.tipoObjetivo === 'evento' ? 'active' : ''}" data-tipo-obj="evento">${tr('Evento Especial', 'Evento Speciale')}</button>
            </div>

            <div class="form-stack">
              ${
                draft.tipoObjetivo === 'escuela'
                  ? `
                  <div class="field">
                    <label for="vol-escuela-sel">${tr('Sede publicitada', 'Sede promossa')}</label>
                    <select id="vol-escuela-sel">
                      ${escuelasOpts.map((s) => `<option value="${esc(s)}" ${draft.objetivoEscuela === s ? 'selected' : ''}>${esc(s)}</option>`).join('')}
                    </select>
                  </div>
                `
                  : `
                  <div class="grid-2">
                    <div class="field">
                      <label for="vol-evento-sel">${tr('Tipo de evento', 'Tipo evento')}</label>
                      <select id="vol-evento-sel">
                        ${EVENTOS_OPTS.map((e) => `<option value="${esc(e)}" ${draft.objetivoEvento === e ? 'selected' : ''}>${esc(e)}</option>`).join('')}
                      </select>
                    </div>
                    <div class="field">
                      <label for="vol-evento-custom">${tr('Nombre puntual', 'Nome specifico')}</label>
                      <input id="vol-evento-custom" type="text" value="${esc(draft.eventoCustom || '')}" placeholder="${tr('Ej: Open Day', 'Es: Open Day')}">
                    </div>
                  </div>
                `
              }

              <div class="grid-2">
                <div class="field">
                  <label for="vol-zona">${tr('Zona / Barrio', 'Zona / Quartiere')}</label>
                  <input id="vol-zona" type="text" value="${esc(draft.zona || '')}" placeholder="${isAsd ? tr('Ej: Centro / Saione', 'Es: Centro / Saione') : 'Ej: Centro / Godoy Cruz'}">
                </div>
                <div class="field">
                  <label for="vol-notas">${tr('Notas breves', 'Note brevi')}</label>
                  <input id="vol-notas" type="text" value="${esc(draft.notas || '')}" placeholder="${tr('Comercios, horario...', 'Negozi, orario...')}">
                </div>
              </div>
            </div>
          </div>

          <div class="card">
            <div class="summary-strip" style="margin-bottom:10px;">
              <div class="stat-pill"><strong id="vol-live-time">${formatDurationMs(getElapsedMs())}</strong><span>${tr('Tiempo', 'Tempo')}</span></div>
              <div class="stat-pill"><strong id="vol-live-dist">${totalDistanceKm(draft.puntos).toFixed(2)} km</strong><span>${tr('Distancia', 'Distanza')}</span></div>
              <div class="stat-pill"><strong id="vol-live-pts">${draft.puntos.length} pts</strong><span>GPS / Pin (${draft.pines.length})</span></div>
            </div>

            <div class="counter-box">
              <div class="counter-head">
                <label for="vol-count-volantes"><strong>${tr('Volantes repartidos', 'Volantini distribuiti')}</strong></label>
                <input id="vol-count-volantes" type="number" min="0" value="${Number(draft.volantes || 0)}" style="width:92px;text-align:center;">
              </div>
              <div class="counter-row">
                <button type="button" class="btn btn-outline btn-sm" data-delta-vol="-10">-10</button>
                <button type="button" class="btn btn-outline btn-sm" data-delta-vol="10">+10</button>
                <button type="button" class="btn btn-outline btn-sm" data-delta-vol="25">+25</button>
                <button type="button" class="btn btn-outline btn-sm" data-delta-vol="50">+50</button>
              </div>
            </div>

            <div class="counter-box" style="margin-top:10px;">
              <div class="counter-head">
                <label for="vol-count-afiches"><strong>${tr('Afiches / Pósters', 'Locandine / Poster')}</strong></label>
                <input id="vol-count-afiches" type="number" min="0" value="${Number(draft.afiches || 0)}" style="width:92px;text-align:center;">
              </div>
              <div class="counter-row">
                <button type="button" class="btn btn-outline btn-sm" data-delta-af="-1">-1</button>
                <button type="button" class="btn btn-outline btn-sm" data-delta-af="1">+1</button>
                <button type="button" class="btn btn-outline btn-sm" data-delta-af="5">+5</button>
              </div>
            </div>

            <div style="display:flex;gap:8px;margin-top:12px;">
              ${
                !draft.recording
                  ? `<button type="button" id="vol-start-btn" class="btn btn-primary" style="flex:1;">${tr('Iniciar GPS', 'Avvia GPS')}</button>`
                  : draft.paused
                    ? `<button type="button" id="vol-resume-btn" class="btn btn-primary" style="flex:1;">${tr('Reanudar', 'Riprendi')}</button>`
                    : `<button type="button" id="vol-pause-btn" class="btn btn-outline" style="flex:1;">${tr('Pausar', 'Pausa')}</button>`
              }
              <button type="button" id="vol-pin-btn" class="btn btn-outline" style="flex:1;">+ ${tr('Pin aquí', 'Pin qui')}</button>
            </div>

            <div style="display:flex;gap:8px;margin-top:8px;">
              <button type="button" id="vol-oled-btn" class="btn btn-ghost btn-sm" style="flex:1;">${tr('Modo OLED', 'Modalità OLED')}</button>
              <button type="button" id="vol-sim-btn" class="btn btn-ghost btn-sm" style="flex:1;">${tr('Simular ruta', 'Simula percorso')} ${esc(getDefaultZone())}</button>
            </div>

            <button type="button" id="vol-finish-btn" class="btn btn-success btn-lg" style="width:100%;margin-top:10px;">
              ${tr('Finalizar y Guardar Recorrido', 'Termina e Salva Percorso')}
            </button>
          </div>
        `
          : subTab === 'mapa'
            ? `
          <div class="card">
            <div class="card-header" style="margin-bottom:8px;">
              <div>
                <h3 class="card-title">${activeRoute ? esc(activeRoute.objetivo) : `${tr('Mapa', 'Mappa')} ${esc(getDefaultZone())}`}</h3>
                <p class="card-sub" id="vol-replay-hud">${
                  activeRoute
                    ? `${esc(activeRoute.fecha)} · ${Number(activeRoute.distanciaKm || 0).toFixed(2)} km · ${Number(activeRoute.volantes || 0)} vol · ${Number(activeRoute.afiches || 0)} af`
                    : tr('Sin rutas seleccionadas', 'Nessun percorso selezionato')
                }</p>
              </div>
              <button type="button" id="vol-replay-btn" class="btn btn-primary btn-sm" ${!activeRoute ? 'disabled' : ''}>
                ${replayPlaying ? tr('⏸ Pausar', '⏸ Pausa') : '▶ Replay'}
              </button>
            </div>

            <div class="volanteo-map-wrap">
              <canvas id="vol-map-canvas" class="volanteo-canvas"></canvas>
            </div>

            <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:10px;">
              <button type="button" id="vol-zoom-in" class="btn btn-outline btn-sm" aria-label="Acercar">+</button>
              <button type="button" id="vol-zoom-out" class="btn btn-outline btn-sm" aria-label="Alejar">-</button>
              <button type="button" id="vol-locate-btn" class="btn btn-outline btn-sm">${tr('Mi ubicación', 'Posizione')}</button>
              <button type="button" id="vol-center-btn" class="btn btn-outline btn-sm">${tr('Centrar', 'Centra')}</button>
              <button type="button" id="vol-all-streets-btn" class="chip ${showAllStreets ? 'active' : ''}" style="margin-left:auto;">
                ${tr('Todas las calles', 'Tutte le vie')} (${filtered.length})
              </button>
            </div>
          </div>

          ${
            activeRoute
              ? `
              <div class="card">
                <div class="card-header" style="margin-bottom:6px;">
                  <h3 class="card-title">${tr('Detalle de campaña', 'Dettaglio campagna')}</h3>
                  <span class="badge ${activeRoute.tipoObjetivo === 'escuela' ? 'badge-blue' : 'badge-gold'}">
                    ${activeRoute.tipoObjetivo === 'escuela' ? tr('Escuela', 'Sede') : tr('Evento', 'Evento')}
                  </span>
                </div>
                <div class="hint" style="margin:0;">
                  Zona: <strong>${esc(activeRoute.zona || getDefaultZone())}</strong> · ${tr('Duración:', 'Durata:')} ${Number(activeRoute.duracionMin || 0)} min ·
                  ${tr('Puntos GPS:', 'Punti GPS:')} ${(activeRoute.puntos || []).length} · Pin: ${(activeRoute.pines || []).length}
                </div>
                ${activeRoute.notas ? `<div class="hint" style="margin-top:4px;">${esc(activeRoute.notas)}</div>` : ''}
              </div>
            `
              : ''
          }
        `
            : subTab === 'historial'
              ? `
          <div class="card">
            <div style="display:flex;gap:8px;">
              <label class="btn btn-primary btn-sm" style="flex:1;cursor:pointer;">
                ${tr('Importar .GPX', 'Importa .GPX')}
                <input id="vol-gpx-input" type="file" accept=".gpx,.xml" class="hidden">
              </label>
              <button type="button" id="vol-sync-all-btn" class="btn btn-outline btn-sm" style="flex:1;">
                ${tr('Sincronizar locales', 'Sincronizza locali')}
              </button>
            </div>
          </div>

          ${
            filtered.length
              ? filtered
                  .map((r) => {
                    const isLocal = r.syncStatus === 'local_only';
                    const isQueued = r.syncStatus === 'queued';
                    const syncBadge = isLocal
                      ? `<span class="badge badge-amber">${tr('Solo local', 'Solo locale')}</span>`
                      : isQueued
                        ? `<span class="badge badge-amber">${tr('En cola', 'In coda')}</span>`
                        : `<span class="badge badge-green">${tr('Sincronizado', 'Sincronizzato')}</span>`;
                    return `
                    <div class="card">
                      <div class="card-header" style="margin-bottom:8px;">
                        <div>
                          <h3 class="card-title">${esc(r.objetivo)}</h3>
                          <p class="card-sub">${esc(r.fecha)} · ${esc(r.zona || getDefaultZone())}</p>
                        </div>
                        <div style="display:flex;gap:4px;align-items:center;">
                          <span class="badge ${r.tipoObjetivo === 'escuela' ? 'badge-blue' : 'badge-gold'}">
                            ${r.tipoObjetivo === 'escuela' ? tr('Escuela', 'Sede') : tr('Evento', 'Evento')}
                          </span>
                          ${syncBadge}
                        </div>
                      </div>
                      <div class="hint" style="margin-bottom:10px;">
                        <strong>${Number(r.distanciaKm || 0).toFixed(2)} km</strong> (${Number(r.duracionMin || 0)} min) ·
                        <strong>${Number(r.volantes || 0)} ${tr('volantes', 'volantini')}</strong> · <strong>${Number(r.afiches || 0)} ${tr('afiches', 'locandine')}</strong>
                      </div>
                      <div style="display:flex;gap:6px;">
                        <button type="button" class="btn btn-primary btn-sm" data-open-map="${esc(r.id)}" style="flex:1;">${tr('Mapa / Replay', 'Mappa / Replay')}</button>
                        <button type="button" class="btn btn-outline btn-sm" data-export-gpx="${esc(r.id)}">.GPX</button>
                        <button type="button" class="btn btn-danger btn-sm" data-del-route="${esc(r.id)}">✕</button>
                      </div>
                    </div>
                  `;
                  })
                  .join('')
              : `<div class="card"><div class="empty-state">${tr('Todavía no hay recorridos para este filtro.', 'Nessun percorso trovato per questo filtro.')}</div></div>`
          }
        `
              : renderImpactoHtml()
      }
    `;

    // Bind filtros y subtabs
    container.querySelectorAll('[data-vol-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        playTap();
        filterCamp = btn.getAttribute('data-vol-filter');
        render();
      });
    });

    container.querySelectorAll('[data-vol-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        playTap();
        stopReplay();
        subTab = btn.getAttribute('data-vol-tab');
        if (subTab === 'mapa') centerMapOnRoute(activeRoute);
        if (subTab === 'impacto') {
          render();
          loadAnalytics(false);
          return;
        }
        render();
      });
    });

    if (subTab === 'grabar') {
      container.querySelectorAll('[data-tipo-obj]').forEach((btn) => {
        btn.addEventListener('click', () => {
          playTap();
          draft.tipoObjetivo = btn.getAttribute('data-tipo-obj');
          persistDraft();
          render();
        });
      });

      container.querySelector('#vol-escuela-sel')?.addEventListener('change', (e) => {
        draft.objetivoEscuela = e.target.value;
        persistDraft();
      });
      container.querySelector('#vol-evento-sel')?.addEventListener('change', (e) => {
        draft.objetivoEvento = e.target.value;
        persistDraft();
      });
      container.querySelector('#vol-evento-custom')?.addEventListener('input', (e) => {
        draft.eventoCustom = e.target.value;
        persistDraft();
      });
      container.querySelector('#vol-zona')?.addEventListener('input', (e) => {
        draft.zona = e.target.value;
        persistDraft();
      });
      container.querySelector('#vol-notas')?.addEventListener('input', (e) => {
        draft.notas = e.target.value;
        persistDraft();
      });

      container.querySelector('#vol-count-volantes')?.addEventListener('input', (e) => {
        draft.volantes = Math.max(0, parseInt(e.target.value, 10) || 0);
        persistDraft();
      });
      container.querySelector('#vol-count-afiches')?.addEventListener('input', (e) => {
        draft.afiches = Math.max(0, parseInt(e.target.value, 10) || 0);
        persistDraft();
      });

      container.querySelectorAll('[data-delta-vol]').forEach((btn) => {
        btn.addEventListener('click', () => {
          playTap();
          const delta = parseInt(btn.getAttribute('data-delta-vol'), 10) || 0;
          draft.volantes = Math.max(0, (Number(draft.volantes) || 0) + delta);
          persistDraft();
          updateLiveTelemetryDom();
        });
      });
      container.querySelectorAll('[data-delta-af]').forEach((btn) => {
        btn.addEventListener('click', () => {
          playTap();
          const delta = parseInt(btn.getAttribute('data-delta-af'), 10) || 0;
          draft.afiches = Math.max(0, (Number(draft.afiches) || 0) + delta);
          persistDraft();
          updateLiveTelemetryDom();
        });
      });

      container.querySelector('#vol-start-btn')?.addEventListener('click', async () => {
        playTap();
        draft.recording = true;
        draft.paused = false;
        draft.startedAtMs = draft.startedAtMs || Date.now();
        draft.accumulatedMs = draft.accumulatedMs || 0;
        draft.lastTickMs = Date.now();
        persistDraft();
        await acquireWakeLock();
        startGpsWatch();
        render();
      });

      container.querySelector('#vol-pause-btn')?.addEventListener('click', () => {
        playTap();
        draft.accumulatedMs = getElapsedMs();
        draft.paused = true;
        draft.lastTickMs = 0;
        persistDraft();
        stopGpsWatch();
        render();
      });

      container.querySelector('#vol-resume-btn')?.addEventListener('click', async () => {
        playTap();
        draft.paused = false;
        draft.lastTickMs = Date.now();
        persistDraft();
        await acquireWakeLock();
        startGpsWatch();
        render();
      });

      container.querySelector('#vol-pin-btn')?.addEventListener('click', () => {
        playTap();
        openAddPinModal();
      });

      container.querySelector('#vol-oled-btn')?.addEventListener('click', async () => {
        playTap();
        oledActive = true;
        await acquireWakeLock();
        renderOledOverlay();
      });

      container.querySelector('#vol-sim-btn')?.addEventListener('click', () => {
        playTap();
        const simPts = buildSimulatedRoutePoints();
        draft.puntos = simPts;
        draft.recording = false;
        draft.paused = false;
        draft.startedAtMs = Date.now() - 28 * 60000;
        draft.accumulatedMs = 28 * 60000;
        draft.lastTickMs = 0;
        if (!draft.volantes) draft.volantes = 120;
        if (!draft.afiches) draft.afiches = 3;
        if (!draft.zona) draft.zona = `${getDefaultZone()} Centro (Sim)`;
        persistDraft();
        playSuccess();
        ctx.toast(tr(`Ruta simulada cargada (${totalDistanceKm(simPts).toFixed(2)} km).`, `Percorso simulato caricato (${totalDistanceKm(simPts).toFixed(2)} km).`), 'ok');
        render();
      });

      container.querySelector('#vol-finish-btn')?.addEventListener('click', finalizeAndSaveDraft);
    }

    if (subTab === 'mapa') {
      drawMapCanvas();

      const canvas = container.querySelector('#vol-map-canvas');
      if (canvas) {
        const activePointers = new Map();
        let lastPinchDist = 0;
        let lastX = 0;
        let lastY = 0;

        const pinchDist = () => {
          const pts = [...activePointers.values()];
          if (pts.length < 2) return 0;
          return Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        };

        canvas.addEventListener('pointerdown', (e) => {
          try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
          activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
          if (activePointers.size === 1) {
            lastX = e.clientX;
            lastY = e.clientY;
          } else if (activePointers.size === 2) {
            lastPinchDist = pinchDist();
          }
        });

        canvas.addEventListener('pointermove', (e) => {
          if (!activePointers.has(e.pointerId)) return;
          activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
          if (activePointers.size === 1) {
            mapState.panX += e.clientX - lastX;
            mapState.panY += e.clientY - lastY;
            lastX = e.clientX;
            lastY = e.clientY;
            drawMapCanvas();
          } else if (activePointers.size === 2) {
            const dist = pinchDist();
            if (lastPinchDist > 0 && Math.abs(dist - lastPinchDist) > 36) {
              if (dist > lastPinchDist && mapState.zoom < 18) {
                mapState.zoom += 1;
                mapState.panX *= 2;
                mapState.panY *= 2;
                lastPinchDist = dist;
                drawMapCanvas();
              } else if (dist < lastPinchDist && mapState.zoom > 11) {
                mapState.zoom -= 1;
                mapState.panX /= 2;
                mapState.panY /= 2;
                lastPinchDist = dist;
                drawMapCanvas();
              }
            }
          }
        });

        const endPointer = (e) => {
          activePointers.delete(e.pointerId);
          if (activePointers.size === 1) {
            const rem = [...activePointers.values()][0];
            lastX = rem.x;
            lastY = rem.y;
          }
          if (activePointers.size < 2) lastPinchDist = 0;
        };
        canvas.addEventListener('pointerup', endPointer);
        canvas.addEventListener('pointercancel', endPointer);
        canvas.addEventListener('pointerleave', endPointer);
      }

      container.querySelector('#vol-zoom-in')?.addEventListener('click', () => {
        playTap();
        if (mapState.zoom < 18) {
          mapState.zoom += 1;
          mapState.panX *= 2;
          mapState.panY *= 2;
          drawMapCanvas();
        }
      });
      container.querySelector('#vol-zoom-out')?.addEventListener('click', () => {
        playTap();
        if (mapState.zoom > 11) {
          mapState.zoom -= 1;
          mapState.panX /= 2;
          mapState.panY /= 2;
          drawMapCanvas();
        }
      });
      container.querySelector('#vol-locate-btn')?.addEventListener('click', () => {
        playTap();
        locateMeOnMap();
      });
      container.querySelector('#vol-center-btn')?.addEventListener('click', () => {
        playTap();
        centerMapOnRoute(draft.recording && draft.puntos.length ? null : activeRoute);
        drawMapCanvas();
      });
      container.querySelector('#vol-all-streets-btn')?.addEventListener('click', () => {
        playTap();
        showAllStreets = !showAllStreets;
        render();
      });
      container.querySelector('#vol-replay-btn')?.addEventListener('click', () => {
        playTap();
        if (replayPlaying) {
          stopReplay();
          render();
        } else if (activeRoute) {
          startReplay(activeRoute);
        }
      });
    }

    if (subTab === 'historial') {
      container.querySelector('#vol-gpx-input')?.addEventListener('change', async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        const xmlText = await file.text();
        const parsed = parseGpxText(xmlText);
        if (!parsed.points.length) {
          playError();
          ctx.toast('El archivo .GPX no contiene coordenadas válidas.', 'err');
          return;
        }
        openGpxImportModal(parsed);
      });

      container.querySelector('#vol-sync-all-btn')?.addEventListener('click', async () => {
        playTap();
        const locals = routes.filter((r) => r.syncStatus !== 'synced');
        if (!locals.length) {
          ctx.toast('Todas las rutas ya están sincronizadas.', 'ok');
          return;
        }
        let syncedCount = 0;
        for (const r of locals) {
          const st = await trySyncRouteToServer(r);
          r.syncStatus = st;
          if (st === 'synced') syncedCount++;
        }
        setVolanteoRoutes(routes);
        setModuleCache('volanteo', routes);
        render();
        ctx.toast(
          syncedCount > 0
            ? `Sincronizadas ${syncedCount} rutas.`
            : 'Backend v8.15 aún pendiente: siguen seguras en tu teléfono.',
          syncedCount > 0 ? 'ok' : 'warn'
        );
      });

      container.querySelectorAll('[data-open-map]').forEach((btn) => {
        btn.addEventListener('click', () => {
          playTap();
          selectedRouteId = btn.getAttribute('data-open-map');
          const r = routes.find((x) => x.id === selectedRouteId);
          centerMapOnRoute(r);
          subTab = 'mapa';
          render();
        });
      });

      container.querySelectorAll('[data-export-gpx]').forEach((btn) => {
        btn.addEventListener('click', () => {
          playTap();
          const id = btn.getAttribute('data-export-gpx');
          const r = routes.find((x) => x.id === id);
          if (!r) return;
          downloadTextFile(`${r.id}_${r.fecha || 'ruta'}.gpx`, routeToGpx(r));
          playSuccess();
          ctx.toast('Archivo .GPX descargado.', 'ok');
        });
      });

      container.querySelectorAll('[data-del-route]').forEach((btn) => {
        btn.addEventListener('click', () => {
          playTap();
          const id = btn.getAttribute('data-del-route');
          routes = routes.filter((x) => x.id !== id);
          setVolanteoRoutes(routes);
          setModuleCache('volanteo', routes);
          if (selectedRouteId === id) selectedRouteId = routes[0]?.id || null;
          render();
          ctx.toast('Recorrido eliminado de la vista local.', 'ok');
        });
      });
    }

    if (subTab === 'impacto') {
      container.querySelector('#vol-refresh-impact-btn')?.addEventListener('click', () => {
        playTap();
        loadAnalytics(true);
      });
      container.querySelector('#vol-ask-ia-btn')?.addEventListener('click', () => {
        playTap();
        ctx.navigateTo?.('ia');
      });
    }
  }

  async function loadAnalytics(showToast = false) {
    if (analyticsLoading) return;
    analyticsLoading = true;
    if (subTab === 'impacto') render();
    try {
      const res = await callApi('PWA_GET_VOLANTEO_ANALYTICS', { windowDays: 14 });
      analytics = res?.data || null;
      analyticsNotice = '';
      if (analytics) setModuleCache('volanteo_analytics', analytics);
      if (showToast) ctx.toast('Analítica actualizada.', 'ok');
    } catch (err) {
      const cachedTrials = getModuleCache('students')?.data?.pendingTrials || [];
      if (!analytics || err.errorCode === 'UNKNOWN_ACTION' || err.isNetworkError) {
        analytics = computeLocalVolanteoAnalytics(routes, cachedTrials, 14);
      }
      if (err.errorCode === 'UNKNOWN_ACTION') {
        analyticsNotice = isAsd
          ? tr(
              'Mostrando cruce local: activá gas_bot v8.16 en Segretaria para cruzar todas las pruebas de PROVE_PRENOTATE en vivo.',
              'Dati locali: aggiorna gas_bot v8.16 per incrociare tutte le prove dal vivo.'
            )
          : 'Mostrando cruce local con rutas y pruebas.';
      } else if (err.isNetworkError) {
        analyticsNotice = tr('Sin señal: mostrando cruce estimado con rutas y caché local.', 'Offline: dati stimati dalla cache locale.');
      } else {
        analyticsNotice = err.message || tr('No se pudo cargar la analítica remota.', 'Impossibile caricare l\'analisi.');
      }
    } finally {
      analyticsLoading = false;
      if (subTab === 'impacto') render();
    }
  }

  async function loadRemote(showToast = false) {
    render();
    try {
      const res = await callApi('PWA_GET_VOLANTEO', {});
      mergeRemoteRoutes(res?.data?.routes || []);
      render();
      if (showToast) ctx.toast('Volanteo actualizado.', 'ok');
    } catch (_) {
      // Si el backend aún es v8.14 (UNKNOWN_ACTION) o está offline, conserva las rutas locales sin bloquear
    }
  }

  if (draft.recording && !draft.paused) {
    startGpsWatch();
  }
  await loadRemote(false);

  return {
    refresh: async () => {
      await loadRemote(true);
      if (subTab === 'impacto') await loadAnalytics(true);
    },
    destroy: () => {
      destroyed = true;
      document.removeEventListener('visibilitychange', onVisibilityChange);
      stopReplay();
      stopGpsWatch();
      releaseWakeLock();
      const overlay = document.getElementById('vol-oled-overlay');
      if (overlay) overlay.remove();
    }
  };
}
