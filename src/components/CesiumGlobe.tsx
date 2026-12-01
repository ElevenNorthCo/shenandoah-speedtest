import { useEffect, useRef, useState, useCallback } from 'react';
import * as Cesium from 'cesium';
import 'cesium/Build/Cesium/Widgets/widgets.css';
import { publicSupabase, PUBLIC_SPEED_RESULT_COLUMNS, type SpeedResult } from '../lib/supabase';
import { VALLEY_TOWNS, type TownInfo } from '../lib/geocode';

// Set Cesium Ion access token for World Imagery + World Terrain
Cesium.Ion.defaultAccessToken = import.meta.env.VITE_CESIUM_ION_TOKEN as string;

// ── Types ───────────────────────────────────────────────────────────────────────

interface TownCluster {
  town: string;
  lat: number;
  lng: number;
  results: SpeedResult[];
  avgDownload: number;
  count: number;
}

interface PopupState {
  cluster: TownCluster;
  x: number;
  y: number;
}

export interface FocusTarget {
  town: string | null;
  lat: number | string | null;
  lng: number | string | null;
  ts: number; // forces re-trigger on repeat clicks
}

interface CesiumGlobeProps {
  newResultId?: string;
  focusTarget?: FocusTarget;
  testTown?: TownInfo | null;
}

// ── Pure helpers (ported from SpeedMap) ──────────────────────────────────────────

function getSignalColor(downloadMbps: number): string {
  if (downloadMbps >= 100) return '#00FFB2';
  if (downloadMbps >= 25) return '#FFB800';
  return '#FF4444';
}

function toNum(v: number | string | null | undefined): number {
  return Number(v);
}

function isValidCoord(lat: number, lng: number): boolean {
  return lat >= 37.5 && lat <= 40.0 && lng >= -80.5 && lng <= -77.0;
}

function clusterResults(results: SpeedResult[]): TownCluster[] {
  const byTown = new Map<string, SpeedResult[]>();

  for (const r of results) {
    const lat = toNum(r.lat);
    const lng = toNum(r.lng);
    if (!isFinite(lat) || !isFinite(lng) || lat === 0 || lng === 0) continue;
    if (!isValidCoord(lat, lng)) continue;
    const key = r.town ?? 'Shenandoah Valley';
    if (!byTown.has(key)) byTown.set(key, []);
    byTown.get(key)!.push(r);
  }

  const clusters: TownCluster[] = [];
  for (const [town, townResults] of byTown.entries()) {
    const avgLat = townResults.reduce((s, r) => s + toNum(r.lat), 0) / townResults.length;
    const avgLng = townResults.reduce((s, r) => s + toNum(r.lng), 0) / townResults.length;
    const avgDownload = townResults.reduce((s, r) => s + toNum(r.download_mbps), 0) / townResults.length;
    clusters.push({ town, lat: avgLat, lng: avgLng, results: townResults, avgDownload, count: townResults.length });
  }
  return clusters;
}

// ── Canvas pin billboard ────────────────────────────────────────────────────────

function createPinCanvas(color: string, count: number, isNew = false): HTMLCanvasElement {
  const baseSize = count > 1 ? Math.min(14 + count * 2, 28) : 14;
  const scale = 2; // retina
  const size = baseSize * scale;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const cx = size / 2;
  const cy = size / 2;
  const r = size * 0.4;

  // Outer glow
  ctx.shadowColor = color;
  ctx.shadowBlur = 12 * scale;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();

  // Solid core (re-draw without shadow for crispness)
  ctx.shadowBlur = 0;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();

  // Border
  ctx.strokeStyle = 'rgba(255,255,255,0.3)';
  ctx.lineWidth = 2 * scale;
  ctx.stroke();

  // Count label
  if (count > 1) {
    ctx.font = `bold ${size * 0.3}px 'Space Mono', monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = 'rgba(0,0,0,0.8)';
    ctx.fillText(String(count), cx, cy);
  }

  // New pin gets a brighter highlight ring
  if (isNew) {
    ctx.beginPath();
    ctx.arc(cx, cy, r + 4 * scale, 0, Math.PI * 2);
    ctx.strokeStyle = color;
    ctx.lineWidth = 2 * scale;
    ctx.globalAlpha = 0.6;
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  return canvas;
}

// ── Popup HTML builder ──────────────────────────────────────────────────────────

function buildPopupHTML(cluster: TownCluster): string {
  const topResults = [...cluster.results]
    .sort((a, b) => b.download_mbps - a.download_mbps)
    .slice(0, 3);

  const medals = ['🥇', '🥈', '🥉'];

  const rowsHTML = topResults.map((r, i) => `
    <div style="display:flex;justify-content:space-between;align-items:center;padding:4px 0;font-size:12px;">
      <span style="color:#7A9BB5;">${medals[i]} ${r.username}</span>
      <span style="font-family:'Space Mono',monospace;color:#00FFB2;">
        ${r.download_mbps.toFixed(0)}↓ ${r.upload_mbps.toFixed(0)}↑
      </span>
    </div>
  `).join('');

  return `
    <div style="font-family:'Sora',sans-serif;">
      <div style="display:flex;align-items:center;gap:6px;margin-bottom:10px;">
        <span style="font-size:14px;">📍</span>
        <span style="font-family:'Rajdhani',sans-serif;font-size:1.1rem;font-weight:700;color:#E8F0F7;letter-spacing:0.05em;">
          ${cluster.town.toUpperCase()}
        </span>
      </div>
      <div style="border-top:1px solid #1A2D40;padding-top:8px;margin-bottom:8px;">
        <div style="font-size:11px;color:#7A9BB5;letter-spacing:0.08em;margin-bottom:6px;font-family:'Space Mono',monospace;">
          🏆 TOP RESULTS
        </div>
        ${rowsHTML}
      </div>
      <div style="border-top:1px solid #1A2D40;padding-top:8px;display:flex;justify-content:space-between;font-size:11px;">
        <span style="color:#7A9BB5;">Avg Speed</span>
        <span style="font-family:'Space Mono',monospace;color:#FFB800;">${cluster.avgDownload.toFixed(0)} Mbps ↓</span>
      </div>
      <div style="display:flex;justify-content:space-between;font-size:11px;margin-top:4px;">
        <span style="color:#7A9BB5;">Tests submitted</span>
        <span style="font-family:'Space Mono',monospace;color:#E8F0F7;">${cluster.count}</span>
      </div>
    </div>
  `;
}

// ── Town label config ───────────────────────────────────────────────────────────

// Major towns to label (subset of VALLEY_TOWNS to avoid clutter)
const LABELED_TOWNS = new Set([
  'Winchester', 'Front Royal', 'Strasburg', 'Woodstock', 'New Market',
  'Luray', 'Harrisonburg', 'Staunton', 'Waynesboro', 'Bridgewater',
  'Broadway', 'Elkton', 'Edinburg', 'Mount Jackson', 'Moorefield',
]);

// ── Component ───────────────────────────────────────────────────────────────────

// The valley runs SSW→NNE; camera faces NNE up the corridor for all fly-ins
const VALLEY_HEADING_DEG = 20;

export function CesiumGlobe({ newResultId, focusTarget, testTown }: CesiumGlobeProps) {
  const outerRef = useRef<HTMLDivElement>(null);
  const cesiumContainerRef = useRef<HTMLDivElement>(null);
  const viewerRef = useRef<Cesium.Viewer | null>(null);
  const resultsRef = useRef<SpeedResult[]>([]);
  const viewerReadyRef = useRef(false);
  const pendingHighlightRef = useRef<string | undefined>(undefined);
  const townLabelsRef = useRef<Cesium.Entity[]>([]);
  const flyInFiredRef = useRef(false);
  const flightDelayRef = useRef<number | null>(null);
  const flightVersionRef = useRef(0);
  const spinCallbackRef = useRef<Cesium.Event.RemoveCallback | null>(null);
  const isMobileRef = useRef(window.innerWidth < 768);
  const handlerRef = useRef<Cesium.ScreenSpaceEventHandler | null>(null);
  const preRenderRef = useRef<Cesium.Event.RemoveCallback | null>(null);

  const [isMobile, setIsMobile] = useState(window.innerWidth < 768);
  const [popup, setPopup] = useState<PopupState | null>(null);
  const [renderError, setRenderError] = useState<Error | null>(null);

  // Track resize for mobile detection
  useEffect(() => {
    const handler = () => {
      const mobile = window.innerWidth < 768;
      isMobileRef.current = mobile;
      setIsMobile(mobile);
    };
    window.addEventListener('resize', handler);
    return () => window.removeEventListener('resize', handler);
  }, []);

  // ── Render town name labels ──────────────────────────────────────────────
  const renderTownLabels = useCallback(() => {
    const viewer = viewerRef.current;
    if (!viewer) return;

    // Remove old labels
    for (const e of townLabelsRef.current) {
      viewer.entities.remove(e);
    }
    townLabelsRef.current = [];

    for (const town of VALLEY_TOWNS) {
      if (!LABELED_TOWNS.has(town.town)) continue;

      const entity = viewer.entities.add({
        position: Cesium.Cartesian3.fromDegrees(town.lng, town.lat, 0),
        label: {
          text: town.town.toUpperCase(),
          font: "600 11px 'Rajdhani', sans-serif",
          fillColor: Cesium.Color.fromCssColorString('#E8F0F7'),
          outlineColor: Cesium.Color.fromCssColorString('#080C10'),
          outlineWidth: 3,
          style: Cesium.LabelStyle.FILL_AND_OUTLINE,
          verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
          pixelOffset: new Cesium.Cartesian2(0, -8),
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
          scaleByDistance: new Cesium.NearFarScalar(1000, 1.2, 200000, 0.4),
          translucencyByDistance: new Cesium.NearFarScalar(1000, 1.0, 300000, 0.3),
        },
      });
      townLabelsRef.current.push(entity);
    }
  }, []);

  // ── Render entity markers ─────────────────────────────────────────────────
  const renderMarkers = useCallback((results: SpeedResult[], highlightId?: string) => {
    const viewer = viewerRef.current;
    if (!viewer || !viewerReadyRef.current) return;

    // Remove pin entities but keep town labels
    const pinEntities = viewer.entities.values.filter(
      e => !townLabelsRef.current.includes(e)
    );
    for (const e of pinEntities) {
      viewer.entities.remove(e);
    }
    setPopup(null);

    const clusters = clusterResults(results);

    for (const cluster of clusters) {
      const isNew = highlightId
        ? cluster.results.some(r => r.id === highlightId)
        : false;

      const color = getSignalColor(cluster.avgDownload);
      const canvas = createPinCanvas(color, cluster.count, isNew);

      const entity = viewer.entities.add({
        position: Cesium.Cartesian3.fromDegrees(cluster.lng, cluster.lat, 0),
        billboard: {
          image: canvas as unknown as string, // Cesium accepts canvas elements
          verticalOrigin: Cesium.VerticalOrigin.CENTER,
          horizontalOrigin: Cesium.HorizontalOrigin.CENTER,
          scale: 0.5,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
        properties: {
          townCluster: cluster,
        },
      });

      // Celebration scale animation for new pins
      if (isNew && entity.billboard) {
        let elapsed = 0;
        const duration = 800;
        const startScale = 0.1;
        const peakScale = 0.7;
        const endScale = 0.5;
        const animate = (dt: number) => {
          elapsed += dt;
          const t = Math.min(elapsed / duration, 1);
          // Ease out back for bounce effect
          const overshoot = 1.3;
          const s = 1 - Math.pow(1 - t, 2) * (1 + overshoot * (1 - t));
          const scale = t < 0.6
            ? startScale + (peakScale - startScale) * (t / 0.6)
            : peakScale + (endScale - peakScale) * ((t - 0.6) / 0.4);
          entity.billboard!.scale = new Cesium.ConstantProperty(scale * (1 + 0.3 * (1 - s) * Math.sin(t * Math.PI * 2)));
          if (t >= 1) {
            entity.billboard!.scale = new Cesium.ConstantProperty(endScale);
          }
        };
        let lastTime = performance.now();
        const frame = () => {
          const now = performance.now();
          animate(now - lastTime);
          lastTime = now;
          if (elapsed < duration) requestAnimationFrame(frame);
        };
        requestAnimationFrame(frame);
      }
    }
  }, []);

  // ── Fetch results from Supabase ───────────────────────────────────────────
  const loadResults = useCallback(async () => {
    const { data, error } = await publicSupabase
      .from('speed_results')
      .select(PUBLIC_SPEED_RESULT_COLUMNS)
      .not('lat', 'is', null)
      .not('lng', 'is', null)
      .order('created_at', { ascending: false })
      .limit(200);

    if (error) {
      console.error('[CesiumGlobe] Supabase fetch error:', error);
      return;
    }

    if (data) {
      resultsRef.current = data;
      renderMarkers(data);
    }
  }, [renderMarkers]);

  // ── Slow globe spin (runs until fly-in triggers) ─────────────────────────
  const startSpin = useCallback(() => {
    const viewer = viewerRef.current;
    if (!viewer) return;
    const removeSpin = viewer.clock.onTick.addEventListener(() => {
      if (flyInFiredRef.current) {
        removeSpin();
        spinCallbackRef.current = null;
        return;
      }
      viewer.camera.rotate(Cesium.Cartesian3.UNIT_Z, Cesium.Math.toRadians(0.05));
    });
    spinCallbackRef.current = removeSpin;
  }, []);

  // ── Cinematic fly-in: spinning globe → swoop into valley ────────────────
  const triggerFlyIn = useCallback(() => {
    if (flyInFiredRef.current || !viewerRef.current) return;
    flyInFiredRef.current = true;
    const viewer = viewerRef.current;
    const mobile = isMobileRef.current;

    // Stop the spin
    if (spinCallbackRef.current) {
      spinCallbackRef.current();
      spinCallbackRef.current = null;
    }

    // Phase 1: Fly from space down to a mid-altitude overhead of the valley (~3s)
    viewer.camera.flyTo({
      destination: Cesium.Cartesian3.fromDegrees(-79.1, 38.3, mobile ? 80000 : 60000),
      orientation: {
        heading: Cesium.Math.toRadians(0),
        pitch: Cesium.Math.toRadians(-70),
        roll: 0,
      },
      duration: 3.0,
      easingFunction: Cesium.EasingFunction.QUADRATIC_IN_OUT,
      complete: () => {
        // Phase 2: Swoop down to a low angle across the valley ridges (~3s)
        viewer.camera.flyTo({
          destination: Cesium.Cartesian3.fromDegrees(
            -79.05, 38.15,
            mobile ? 6000 : 4500
          ),
          orientation: {
            heading: Cesium.Math.toRadians(mobile ? 10 : 15),
            pitch: Cesium.Math.toRadians(mobile ? -12 : -10),
            roll: 0,
          },
          duration: 3.0,
          easingFunction: Cesium.EasingFunction.QUADRATIC_IN_OUT,
        });
      },
    });
  }, []);

  // ── Shared final framing: camera SSW of the town looking NNE up the
  // valley, town centered with Massanutten running off to the right ────────
  const flyToFinalFraming = useCallback((lat: number, lng: number, duration: number, complete?: () => void) => {
    const viewer = viewerRef.current;
    if (!viewer) return;
    const mobile = isMobileRef.current;
    viewer.camera.flyTo({
      destination: Cesium.Cartesian3.fromDegrees(
        lng - 0.04,
        lat - 0.12,
        mobile ? 9500 : 8000
      ),
      orientation: {
        heading: Cesium.Math.toRadians(VALLEY_HEADING_DEG),
        pitch: Cesium.Math.toRadians(-30),
        roll: 0,
      },
      duration,
      easingFunction: Cesium.EasingFunction.QUADRATIC_IN_OUT,
      complete,
    });
  }, []);

  // ── Take over the camera from the intro: stop spin, cancel any flight ────
  const interruptIntro = useCallback(() => {
    const viewer = viewerRef.current;
    if (!viewer) return;
    flyInFiredRef.current = true;
    if (spinCallbackRef.current) {
      spinCallbackRef.current();
      spinCallbackRef.current = null;
    }
    if (flightDelayRef.current !== null) {
      window.clearTimeout(flightDelayRef.current);
      flightDelayRef.current = null;
    }
    flightVersionRef.current++;
    viewer.camera.cancelFlight();
  }, []);

  // ── Cinematic fly-in to a submitted result: orbit → dive into the
  // southern gateway → run up the valley corridor → settle near the town ───
  const cinematicFlyToResult = useCallback((lat: number, lng: number) => {
    const viewer = viewerRef.current;
    if (!viewer) return;
    const mobile = isMobileRef.current;
    const corridorHeading = Cesium.Math.toRadians(VALLEY_HEADING_DEG);

    interruptIntro();

    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      flyToFinalFraming(lat, lng, 0);
      return;
    }
    const flightVersion = flightVersionRef.current;
    const isCurrent = () => viewerRef.current === viewer && flightVersionRef.current === flightVersion;

    // Snap out to space above the eastern seaboard so the dive always
    // starts from orbit, no matter where the camera was.
    viewer.camera.setView({
      destination: Cesium.Cartesian3.fromDegrees(lng, lat - 8, 12000000),
      orientation: {
        heading: 0,
        pitch: Cesium.Math.toRadians(-90),
        roll: 0,
      },
    });

    // Small hold so the page's smooth scroll can bring the globe into view
    // before the dive begins.
    flightDelayRef.current = window.setTimeout(() => {
      flightDelayRef.current = null;
      if (!isCurrent()) return;
      // Phase 1: dive from orbit to high above the valley's southern
      // gateway, already facing NNE up the corridor
      viewer.camera.flyTo({
        destination: Cesium.Cartesian3.fromDegrees(-79.15, 37.85, mobile ? 110000 : 90000),
        orientation: {
          heading: corridorHeading,
          pitch: Cesium.Math.toRadians(-50),
          roll: 0,
        },
        duration: 3.0,
        easingFunction: Cesium.EasingFunction.QUADRATIC_IN_OUT,
        complete: () => {
          if (!isCurrent()) return;
          // Phase 2: run up the valley corridor, ridges sliding past on
          // both sides, ending just short of the town
          viewer.camera.flyTo({
            destination: Cesium.Cartesian3.fromDegrees(
              lng - 0.08,
              lat - 0.40,
              mobile ? 18000 : 15000
            ),
            orientation: {
              heading: corridorHeading,
              pitch: Cesium.Math.toRadians(-22),
              roll: 0,
            },
            duration: 3.0,
            easingFunction: Cesium.EasingFunction.QUADRATIC_IN_OUT,
            // Phase 3: settle into the final framing over the town
            complete: () => { if (isCurrent()) flyToFinalFraming(lat, lng, 2.5); },
          });
        },
      });
    }, 600);
  }, [interruptIntro, flyToFinalFraming]);

  // ── Initialize Cesium Viewer ──────────────────────────────────────────────
  useEffect(() => {
    if (!cesiumContainerRef.current || viewerRef.current) return;

    const viewer = new Cesium.Viewer(cesiumContainerRef.current, {
      // Cesium World Imagery from Ion (asset 2) — sharper satellite tiles
      baseLayer: Cesium.ImageryLayer.fromProviderAsync(
        Cesium.IonImageryProvider.fromAssetId(2)
      ),
      animation: false,
      timeline: false,
      baseLayerPicker: false,
      geocoder: false,
      homeButton: false,
      sceneModePicker: false,
      selectionIndicator: false,
      infoBox: false,
      navigationHelpButton: false,
      fullscreenButton: false,
      // Cesium World Terrain from Ion — vertex normals for lighting, water mask
      terrain: Cesium.Terrain.fromWorldTerrain({
        requestVertexNormals: true,
        requestWaterMask: true,
      }),
    });

    // Dark background outside the globe to match theme
    viewer.scene.backgroundColor = Cesium.Color.fromCssColorString('#080C10');

    // Enable globe lighting — sun casts natural shadows on mountains
    viewer.scene.globe.enableLighting = true;

    // Fix sun position to mid-morning over Virginia so terrain is always
    // well-lit regardless of the user's actual time of day
    viewer.clock.shouldAnimate = false;
    viewer.clock.currentTime = Cesium.JulianDate.fromDate(
      new Date('2026-06-21T15:00:00Z') // ~11am EST, summer solstice = high sun angle
    );

    // Sky atmosphere for the blue horizon glow
    if (viewer.scene.skyAtmosphere) {
      viewer.scene.skyAtmosphere.show = true;
    }

    // Terrain exaggeration — makes Shenandoah Valley ridgelines pop
    viewer.scene.verticalExaggeration = 3.0;

    // Disable depth test for labels/billboards so they don't clip into terrain
    viewer.scene.globe.depthTestAgainstTerrain = false;

    // Start zoomed out to see the full spinning globe
    viewer.camera.setView({
      destination: Cesium.Cartesian3.fromDegrees(-40, 30, 15000000),
      orientation: {
        heading: 0,
        pitch: Cesium.Math.toRadians(-90),
        roll: 0,
      },
    });

    viewerRef.current = viewer;
    viewerReadyRef.current = true;
    flyInFiredRef.current = false;

    if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) startSpin();

    const removeRenderError = viewer.scene.renderError.addEventListener(() => {
      setRenderError(new Error('The 3D community map could not render.'));
    });

    // Add town name labels
    renderTownLabels();

    // Render any pre-fetched results
    if (resultsRef.current.length > 0) {
      renderMarkers(resultsRef.current, pendingHighlightRef.current);
      pendingHighlightRef.current = undefined;
    }

    // ── Click handler for popups ──────────────────────────────────────────
    const eventHandler = new Cesium.ScreenSpaceEventHandler(viewer.scene.canvas);
    handlerRef.current = eventHandler;

    eventHandler.setInputAction((click: { position: Cesium.Cartesian2 }) => {
      const picked = viewer.scene.pick(click.position);
      if (Cesium.defined(picked) && picked.id instanceof Cesium.Entity && picked.id.properties) {
        const clusterProp = picked.id.properties.townCluster;
        if (clusterProp) {
          const cluster = clusterProp.getValue(viewer.clock.currentTime) as TownCluster;
          const position = picked.id.position?.getValue(viewer.clock.currentTime);
          if (position) {
            const screenPos = Cesium.SceneTransforms.worldToWindowCoordinates(viewer.scene, position);
            if (screenPos) {
              setPopup({ cluster, x: screenPos.x, y: screenPos.y });
            }
          }
        }
      } else {
        setPopup(null);
      }
    }, Cesium.ScreenSpaceEventType.LEFT_CLICK);

    // Update popup position on camera move
    const removePreRender = viewer.scene.preRender.addEventListener(() => {
      setPopup(prev => {
        if (!prev) return null;
        const clusters = clusterResults(resultsRef.current);
        const cluster = clusters.find(c => c.town === prev.cluster.town);
        if (!cluster) return null;
        const pos = Cesium.Cartesian3.fromDegrees(cluster.lng, cluster.lat, 0);
        const screenPos = Cesium.SceneTransforms.worldToWindowCoordinates(viewer.scene, pos);
        if (!screenPos) return null;
        return { cluster: prev.cluster, x: screenPos.x, y: screenPos.y };
      });
    });
    preRenderRef.current = removePreRender;

    return () => {
      interruptIntro();
      removeRenderError();
      if (spinCallbackRef.current) spinCallbackRef.current();
      spinCallbackRef.current = null;
      eventHandler.destroy();
      handlerRef.current = null;
      if (preRenderRef.current) preRenderRef.current();
      preRenderRef.current = null;
      viewer.destroy();
      viewerRef.current = null;
      viewerReadyRef.current = false;
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── Fetch results on mount ────────────────────────────────────────────────
  useEffect(() => {
    void loadResults();
  }, [loadResults]);

  // ── IntersectionObserver — trigger fly-in when globe scrolls into view ────
  useEffect(() => {
    const el = outerRef.current;
    if (!el || typeof IntersectionObserver === 'undefined' || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            triggerFlyIn();
            observer.disconnect();
          }
        }
      },
      { threshold: 0.3 }
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, [triggerFlyIn]);

  // A completed test uses the existing town centroid without publishing a pin.
  useEffect(() => {
    if (testTown === undefined || !viewerReadyRef.current) return;
    const viewer = viewerRef.current;
    if (!viewer) return;

    const town = testTown ? VALLEY_TOWNS.find(t => t.town === testTown.town && t.region === testTown.region) : null;
    if (town) {
      cinematicFlyToResult(town.lat, town.lng);
    } else {
      interruptIntro();
      viewer.camera.flyTo({
        destination: Cesium.Cartesian3.fromDegrees(-79.1, 38.3, isMobileRef.current ? 130000 : 110000),
        orientation: { heading: 0, pitch: Cesium.Math.toRadians(-80), roll: 0 },
        duration: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 3,
      });
    }
    return () => interruptIntro();
  }, [testTown, cinematicFlyToResult, interruptIntro]);

  // ── Handle new result submitted ───────────────────────────────────────────
  useEffect(() => {
    if (!newResultId) return;

    if (!viewerReadyRef.current) {
      pendingHighlightRef.current = newResultId;
    }

    let current = true;
    const refresh = async () => {
      const { data, error } = await publicSupabase
        .from('speed_results')
        .select(PUBLIC_SPEED_RESULT_COLUMNS)
        .not('lat', 'is', null)
        .not('lng', 'is', null)
        .order('created_at', { ascending: false })
        .limit(200);

      if (!current) return;
      if (error) {
        console.error('[CesiumGlobe] Refresh fetch error:', error);
        return;
      }

      if (data) {
        resultsRef.current = data;
        renderMarkers(data, newResultId);

        // Cinematic fly-in from space to the new result's town — targets the
        // town cluster center, not the user's exact coordinates
        const clusters = clusterResults(data);
        const targetCluster = clusters.find(c =>
          c.results.some(r => r.id === newResultId)
        );
        if (targetCluster && viewerRef.current && testTown === undefined) {
          cinematicFlyToResult(targetCluster.lat, targetCluster.lng);
        }
      }
    };

    void refresh();
    return () => { current = false; };
  }, [newResultId, renderMarkers, cinematicFlyToResult, testTown]);

  // ── Fly to a leaderboard-selected result's town ──────────────────────────
  useEffect(() => {
    if (!focusTarget || !viewerReadyRef.current) return;
    const viewer = viewerRef.current;
    if (!viewer) return;

    // Resolve target: prefer the town's pin cluster, fall back to the
    // result's own coords, then the known town center
    const clusters = clusterResults(resultsRef.current);
    const townKey = focusTarget.town ?? 'Shenandoah Valley';
    const cluster = clusters.find(c => c.town === townKey);

    let lat = toNum(focusTarget.lat);
    let lng = toNum(focusTarget.lng);
    if (cluster) {
      lat = cluster.lat;
      lng = cluster.lng;
    } else if (!isFinite(lat) || !isFinite(lng) || !isValidCoord(lat, lng)) {
      const town = VALLEY_TOWNS.find(t => t.town === focusTarget.town);
      if (!town) return;
      lat = town.lat;
      lng = town.lng;
    }

    interruptIntro();
    setPopup(null);

    // The leaderboard already opens an individual result card. Opening the
    // town-cluster popup here as well stacked two overlays on mobile.
    flyToFinalFraming(lat, lng, window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 3);
  }, [focusTarget, interruptIntro, flyToFinalFraming]);

  if (renderError) throw renderError;

  return (
    <div
      ref={outerRef}
      style={{
        position: 'relative',
        width: '100%',
        height: '100%',
        borderRadius: '12px',
        overflow: 'hidden',
      }}
    >
      <div
        ref={cesiumContainerRef}
        style={{ width: '100%', height: '100%' }}
      />

      {/* Custom popup overlay */}
      {popup && (
        <div
          className="cesium-popup"
          style={{
            position: 'absolute',
            left: popup.x,
            top: popup.y,
            transform: 'translate(-50%, -100%) translateY(-16px)',
            zIndex: 20,
          }}
        >
          <button
            onClick={() => setPopup(null)}
            style={{
              position: 'absolute',
              top: '4px',
              right: '8px',
              background: 'none',
              border: 'none',
              color: '#7A9BB5',
              fontSize: '18px',
              cursor: 'pointer',
              padding: '0 4px',
              lineHeight: 1,
            }}
            onMouseEnter={(e) => { (e.target as HTMLElement).style.color = '#E8F0F7'; }}
            onMouseLeave={(e) => { (e.target as HTMLElement).style.color = '#7A9BB5'; }}
          >
            ×
          </button>
          <div dangerouslySetInnerHTML={{ __html: buildPopupHTML(popup.cluster) }} />
          {/* Popup arrow */}
          <div style={{
            position: 'absolute',
            bottom: '-8px',
            left: '50%',
            transform: 'translateX(-50%)',
            width: 0,
            height: 0,
            borderLeft: '8px solid transparent',
            borderRight: '8px solid transparent',
            borderTop: '8px solid #0F1923',
          }} />
        </div>
      )}


      {/* Mobile hint */}
      {isMobile && (
        <div
          style={{
            position: 'absolute',
            bottom: '12px',
            left: '50%',
            transform: 'translateX(-50%)',
            background: 'rgba(8,12,16,0.7)',
            color: 'var(--text-secondary)',
            fontFamily: "'Sora', sans-serif",
            fontSize: '0.7rem',
            padding: '4px 12px',
            borderRadius: '999px',
            pointerEvents: 'none',
            whiteSpace: 'nowrap',
            animation: 'fadeIn 0.5s ease 1s both, fadeIn 0.5s ease 4s reverse both',
          }}
        >
          Drag to rotate · Pinch to zoom
        </div>
      )}
    </div>
  );
}
