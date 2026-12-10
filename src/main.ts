import * as THREE from 'three';
import ribbonUrl from '../ribbon-silver.webp';
import {
  analyzeImage,
  buildFiberTextures,
  type FiberDataTextures,
  type ImageAnalysis,
} from './analysis';
import {
  detectInitialTier,
  loadConfig,
  type QualityTier,
  type RibbonConfig,
} from './config';
import type {
  DevPanel,
  DevPanelStats,
  LayerControlState,
  OverlayState,
} from './devpanel';
import { computePlacement, FiberRenderer, type PlacementMetrics } from './render';
import { FiberSimulation, type CursorSimState } from './sim';

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Failed to load image: ${src}`));
    img.src = src;
  });
}

function showFallbackImage(container: HTMLElement, src: string, imageAspect: number): () => void {
  const img = document.createElement('img');
  img.src = src;
  img.alt = 'Silver ribbon';
  img.style.position = 'fixed';
  img.style.pointerEvents = 'none';
  img.style.objectFit = 'fill';
  container.appendChild(img);

  const layout = () => {
    const p = computePlacement(window.innerWidth, window.innerHeight, imageAspect, 28);
    img.style.left = `${p.planeLeftPx}px`;
    img.style.top = `${p.planeTopPx}px`;
    img.style.width = `${p.planeWidthPx}px`;
    img.style.height = `${p.planeHeightPx}px`;
  };
  layout();
  window.addEventListener('resize', layout);
  return () => {
    window.removeEventListener('resize', layout);
    img.remove();
  };
}

function detectRenderableFloatType(gl: WebGL2RenderingContext): THREE.TextureDataType | null {
  if (gl.getExtension('EXT_color_buffer_float')) {
    return THREE.FloatType;
  }
  if (gl.getExtension('EXT_color_buffer_half_float')) {
    return THREE.HalfFloatType;
  }
  return null;
}

function logLoadSummary(tier: QualityTier, dataTex: FiberDataTextures): void {
  const r = dataTex.ranges;
  console.log(
    `[ribbon-lab] tier=${tier} texSize=${dataTex.texSize}x${dataTex.texSize} ` +
      `counts: fill=${r.fill.count} silk=${r.silk.count} hair=${r.hair.count} bead=${r.bead.count} dust=${r.dust.count} total=${dataTex.count}`
  );
}

async function main(): Promise<void> {
  const app = document.getElementById('app');
  if (!app) return;

  const img = await loadImage(ribbonUrl);
  const imageAspect = img.naturalWidth / img.naturalHeight;

  const canvas = document.createElement('canvas');
  const gl = canvas.getContext('webgl2', {
    alpha: true,
    antialias: false,
    powerPreference: 'high-performance',
  });

  if (!gl) {
    showFallbackImage(app, ribbonUrl, imageAspect);
    return;
  }

  const simType = detectRenderableFloatType(gl);
  if (simType === null) {
    showFallbackImage(app, ribbonUrl, imageAspect);
    return;
  }

  app.appendChild(canvas);

  const config: RibbonConfig = loadConfig();
  let tier: QualityTier = detectInitialTier();
  const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

  const analysis: ImageAnalysis = analyzeImage(img);
  let dataTex: FiberDataTextures = buildFiberTextures(analysis, tier, config);
  logLoadSummary(tier, dataTex);

  const renderer = new THREE.WebGLRenderer({
    canvas,
    context: gl,
    alpha: true,
    antialias: false,
    powerPreference: 'high-performance',
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.setClearColor(0x000000, 0);

  let sim = new FiberSimulation(renderer, dataTex, analysis.aspect, config, simType);
  const fiberRenderer = new FiberRenderer(
    dataTex,
    analysis.aspect,
    config,
    window.innerWidth,
    window.innerHeight
  );

  const layerControls: LayerControlState = {
    solo: 'all',
    visibility: {
      fill: true,
      silk: true,
      hair: true,
      bead: true,
      dust: true,
    },
  };
  fiberRenderer.setLayerVisibility(layerControls.visibility, layerControls.solo);

  // Reference overlay <img> (toggled with O or dev panel)
  const overlayState: OverlayState = {
    visible: false,
    opacity: 0.85,
    mode: 'normal',
  };
  const overlayImg = document.createElement('img');
  overlayImg.src = ribbonUrl;
  overlayImg.alt = 'Reference overlay';
  overlayImg.style.position = 'fixed';
  overlayImg.style.pointerEvents = 'none';
  overlayImg.style.objectFit = 'fill';
  overlayImg.style.display = 'none';
  overlayImg.style.zIndex = '5';
  app.appendChild(overlayImg);

  const applyOverlayStyle = (placement: PlacementMetrics) => {
    overlayImg.style.left = `${placement.planeLeftPx}px`;
    overlayImg.style.top = `${placement.planeTopPx}px`;
    overlayImg.style.width = `${placement.planeWidthPx}px`;
    overlayImg.style.height = `${placement.planeHeightPx}px`;
    overlayImg.style.opacity = String(overlayState.opacity);
    overlayImg.style.mixBlendMode = overlayState.mode;
    overlayImg.style.display = overlayState.visible ? 'block' : 'none';
  };
  applyOverlayStyle(fiberRenderer.getPlacement());

  // Cursor state in image space
  const cursor: CursorSimState = {
    prevX: 99,
    prevY: 99,
    currX: 99,
    currY: 99,
    velX: 0,
    velY: 0,
    speed: 0,
  };
  let pointerTargetX = 99;
  let pointerTargetY = 99;
  let pointerActive = false;

  // Timing, settle probe & auto-quality
  const startTime = performance.now();
  let lastInfluenceAt = startTime;
  let lastFrameAt = startTime;
  let rafId: number | null = null;
  let contextLost = false;
  let disposed = false;

  let frameCounter = 0;
  let probeInFlight = false;
  let consecutiveSettledProbes = 0;
  let probeMax = 0;
  let simGeneration = 0;

  let sweepActive = false;
  let sweepStartAt = 0;
  let sweepEndAt = 0;
  const SWEEP_LEFT_RIGHT_MS = 1000;
  const SWEEP_CIRCLE_MS = 1000;
  const SWEEP_TOTAL_MS = SWEEP_LEFT_RIGHT_MS + SWEEP_CIRCLE_MS;

  const stats: DevPanelStats = {
    tier,
    count: dataTex.count,
    texSize: dataTex.texSize,
    ranges: dataTex.ranges,
    frameTimeMs: 0,
    loopState: 'running',
    sinceInfluenceSec: 0,
    probeMax: 0,
    sweepResult: '—',
  };

  // Rolling frame times for auto-quality downgrade (> 22 ms)
  const allFrameTimes: number[] = [];
  const interactionFrameTimes: number[] = [];
  let devPanel: DevPanel | null = null;
  let devPanelLoading = false;

  const rebuildFibers = (newTier?: QualityTier) => {
    if (newTier) tier = newTier;
    const nextData = buildFiberTextures(analysis, tier, config);
    const prevData = dataTex;
    dataTex = nextData;

    simGeneration++;
    probeInFlight = false;
    consecutiveSettledProbes = 0;
    probeMax = 0;
    sim.dispose();
    sim = new FiberSimulation(renderer, dataTex, analysis.aspect, config, simType);
    fiberRenderer.updateDataTextures(dataTex);
    prevData.dispose();

    stats.tier = tier;
    stats.count = dataTex.count;
    stats.texSize = dataTex.texSize;
    stats.ranges = dataTex.ranges;
    stats.probeMax = 0;
    devPanel?.refreshStats();
    wake(true);
  };

  const openOrToggleDevPanel = async (forceShow = false) => {
    if (devPanel) {
      devPanel.setVisible(forceShow ? true : !devPanel.isVisible());
      return;
    }
    if (devPanelLoading) return;
    devPanelLoading = true;
    try {
      const mod = await import('./devpanel');
      if (disposed) return;
      devPanel = new mod.DevPanel(config, overlayState, layerControls, stats, {
        onLiveChange: () => wake(true),
        onRebuildNeeded: () => rebuildFibers(),
        onOverlayChange: () => applyOverlayStyle(fiberRenderer.getPlacement()),
        onLayerVisibilityChange: () => {
          fiberRenderer.setLayerVisibility(layerControls.visibility, layerControls.solo);
          wake(true);
        },
        onTestSweep: () => {
          sweepStartAt = performance.now();
          sweepActive = true;
          sweepEndAt = 0;
          lastInfluenceAt = sweepStartAt;
          consecutiveSettledProbes = 0;
          stats.sweepResult = 'running...';
          devPanel?.refreshStats();
          wake(true);
        },
      });
      if (!forceShow) {
        devPanel.setVisible(true);
      }
    } finally {
      devPanelLoading = false;
    }
  };

  if (new URLSearchParams(window.location.search).has('dev')) {
    void openOrToggleDevPanel(true);
  }

  const renderStaticFrame = () => {
    if (contextLost || disposed) return;
    fiberRenderer.render(renderer, sim.getDispTexture(), sim.getVelTexture(), config);
  };

  const tick = (now: number) => {
    rafId = null;
    if (disposed || contextLost || document.hidden) return;

    const rawDeltaMs = now - lastFrameAt;
    lastFrameAt = now;
    const frameDeltaSec = Math.min(Math.max(rawDeltaMs / 1000, 0.001), 1 / 30);

    // Synthetic Test sweep cursor path (left-to-right, then circle in middle, ~2 s)
    if (sweepActive) {
      const elapsed = now - sweepStartAt;
      if (elapsed < SWEEP_TOTAL_MS) {
        if (elapsed < SWEEP_LEFT_RIGHT_MS) {
          const u = elapsed / SWEEP_LEFT_RIGHT_MS;
          pointerTargetX = -0.42 + 0.84 * u;
          pointerTargetY = 0;
        } else {
          const u = (elapsed - SWEEP_LEFT_RIGHT_MS) / SWEEP_CIRCLE_MS;
          const angle = u * Math.PI * 2;
          pointerTargetX = Math.cos(angle) * 0.14;
          pointerTargetY = Math.sin(angle) * 0.14;
        }
        if (!pointerActive) {
          pointerActive = true;
          cursor.prevX = pointerTargetX;
          cursor.prevY = pointerTargetY;
          cursor.currX = pointerTargetX;
          cursor.currY = pointerTargetY;
          cursor.velX = 0;
          cursor.velY = 0;
          cursor.speed = 0;
        }
        const placement = fiberRenderer.getPlacement();
        const ndcX = pointerTargetX / (placement.visW * 0.5);
        const ndcY = pointerTargetY / (placement.visH * 0.5);
        fiberRenderer.setPointerNdc(ndcX, ndcY, config);
        lastInfluenceAt = now;
      } else {
        sweepActive = false;
        sweepEndAt = now;
        lastInfluenceAt = now;
        resetPointerFar();
      }
    }

    // Smooth cursor toward target
    if (pointerActive) {
      cursor.prevX = cursor.currX;
      cursor.prevY = cursor.currY;
      cursor.currX += (pointerTargetX - cursor.currX) * 0.35;
      cursor.currY += (pointerTargetY - cursor.currY) * 0.35;
      const instVx = (cursor.currX - cursor.prevX) / frameDeltaSec;
      const instVy = (cursor.currY - cursor.prevY) / frameDeltaSec;
      cursor.velX += (instVx - cursor.velX) * 0.35;
      cursor.velY += (instVy - cursor.velY) * 0.35;
      cursor.speed = Math.hypot(cursor.velX, cursor.velY);
    } else {
      cursor.prevX = 99;
      cursor.prevY = 99;
      cursor.currX = 99;
      cursor.currY = 99;
      cursor.velX = 0;
      cursor.velY = 0;
      cursor.speed = 0;
    }

    sim.step(frameDeltaSec, cursor, config);
    fiberRenderer.render(renderer, sim.getDispTexture(), sim.getVelTexture(), config);

    frameCounter++;
    if (frameCounter % 12 === 0 && !probeInFlight) {
      probeInFlight = true;
      const gen = simGeneration;
      void sim.sampleProbeMax().then((maxVal) => {
        probeInFlight = false;
        if (disposed || gen !== simGeneration) return;
        probeMax = maxVal;
        if (maxVal < config.PROBE_EPS) {
          consecutiveSettledProbes++;
        } else {
          consecutiveSettledProbes = 0;
        }
        stats.probeMax = probeMax;
        devPanel?.refreshStats();
      });
    }

    // Track frame time (ignore large resume gaps > 100ms)
    if (rawDeltaMs > 0 && rawDeltaMs < 100) {
      stats.frameTimeMs =
        stats.frameTimeMs === 0 ? rawDeltaMs : stats.frameTimeMs * 0.9 + rawDeltaMs * 0.1;

      if (tier !== 'low') {
        allFrameTimes.push(rawDeltaMs);
        if (allFrameTimes.length > 90) allFrameTimes.shift();

        if (pointerActive) {
          interactionFrameTimes.push(rawDeltaMs);
          if (interactionFrameTimes.length > 60) interactionFrameTimes.shift();
        }

        const avg90 =
          allFrameTimes.length === 90
            ? allFrameTimes.reduce((a, b) => a + b, 0) / 90
            : 0;
        const avg60 =
          interactionFrameTimes.length === 60
            ? interactionFrameTimes.reduce((a, b) => a + b, 0) / 60
            : 0;

        if (avg90 > 22 || avg60 > 22) {
          allFrameTimes.length = 0;
          interactionFrameTimes.length = 0;
          const nextTier: QualityTier = tier === 'high' ? 'mid' : 'low';
          rebuildFibers(nextTier);
        }
      }
    }

    const sinceInfluenceSec = Math.max(0, (now - lastInfluenceAt) / 1000);
    const settledByProbe = consecutiveSettledProbes >= 20;
    const shouldStop =
      !config.ALWAYS_RENDER &&
      !sweepActive &&
      ((sinceInfluenceSec >= config.SETTLE_MIN && settledByProbe) ||
        sinceInfluenceSec >= config.SETTLE_MAX);

    stats.sinceInfluenceSec = sinceInfluenceSec;
    stats.probeMax = probeMax;

    if (!reducedMotion && !shouldStop) {
      stats.loopState =
        !config.ALWAYS_RENDER && !sweepActive && sinceInfluenceSec >= config.SETTLE_MIN
          ? 'settling'
          : 'running';
      devPanel?.refreshStats();
      rafId = requestAnimationFrame(tick);
    } else {
      stats.loopState = 'idle';
      if (sweepEndAt > 0) {
        const settleSec = (now - sweepEndAt) / 1000;
        stats.sweepResult = `${settleSec.toFixed(2)} s (probe ${probeMax.toFixed(5)})`;
        console.log(
          `[ribbon-lab] Test sweep settled in ${settleSec.toFixed(2)} s (probeMax=${probeMax.toFixed(6)}, probes=${consecutiveSettledProbes})`
        );
        sweepEndAt = 0;
      }
      devPanel?.refreshStats();
    }
  };

  const wake = (resetSettle = false) => {
    if (disposed || contextLost || document.hidden) return;
    if (reducedMotion) {
      renderStaticFrame();
      return;
    }
    if (rafId === null || resetSettle) {
      consecutiveSettledProbes = 0;
      if (rafId === null) {
        lastInfluenceAt = performance.now();
        lastFrameAt = lastInfluenceAt;
        rafId = requestAnimationFrame(tick);
      }
    }
  };

  // Pointer handling
  const resetPointerFar = () => {
    pointerActive = false;
    pointerTargetX = 99;
    pointerTargetY = 99;
    cursor.prevX = 99;
    cursor.prevY = 99;
    cursor.currX = 99;
    cursor.currY = 99;
    cursor.velX = 0;
    cursor.velY = 0;
    cursor.speed = 0;
    fiberRenderer.setPointerNdc(0, 0, config);
  };

  const onPointerMove = (e: PointerEvent) => {
    if (reducedMotion) return;
    const placement = fiberRenderer.getPlacement();
    const ndcX = (e.clientX / placement.viewportWidth) * 2 - 1;
    const ndcY = 1 - (e.clientY / placement.viewportHeight) * 2;

    pointerTargetX = ndcX * (placement.visW * 0.5);
    pointerTargetY = ndcY * (placement.visH * 0.5);

    if (!pointerActive) {
      pointerActive = true;
      cursor.prevX = pointerTargetX;
      cursor.prevY = pointerTargetY;
      cursor.currX = pointerTargetX;
      cursor.currY = pointerTargetY;
      cursor.velX = 0;
      cursor.velY = 0;
      cursor.speed = 0;
    }

    fiberRenderer.setPointerNdc(ndcX, ndcY, config);
    lastInfluenceAt = performance.now();
    consecutiveSettledProbes = 0;
    wake();
  };

  const onPointerUp = (e: PointerEvent) => {
    if (e.pointerType === 'touch') {
      resetPointerFar();
    }
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
    if (e.key === 'd' || e.key === 'D') {
      void openOrToggleDevPanel();
    } else if (e.key === 'o' || e.key === 'O') {
      overlayState.visible = !overlayState.visible;
      applyOverlayStyle(fiberRenderer.getPlacement());
      devPanel?.syncOverlay();
    }
  };

  let resizeTimer: number | null = null;
  const onResize = () => {
    if (resizeTimer !== null) window.clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(() => {
      resizeTimer = null;
      if (disposed || contextLost) return;
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
      renderer.setSize(window.innerWidth, window.innerHeight, false);
      const placement = fiberRenderer.resize(
        window.innerWidth,
        window.innerHeight,
        analysis.aspect
      );
      applyOverlayStyle(placement);
      wake(true);
    }, 150);
  };

  const onVisibilityChange = () => {
    if (document.hidden) {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
    } else {
      lastFrameAt = performance.now();
      wake(true);
    }
  };

  const onContextLost = (e: Event) => {
    e.preventDefault();
    contextLost = true;
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
  };

  const onContextRestored = () => {
    contextLost = false;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    renderer.setSize(window.innerWidth, window.innerHeight, false);
    rebuildFibers();
  };

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    if (rafId !== null) cancelAnimationFrame(rafId);
    if (resizeTimer !== null) window.clearTimeout(resizeTimer);

    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointerleave', resetPointerFar);
    window.removeEventListener('pointerup', onPointerUp);
    window.removeEventListener('blur', resetPointerFar);
    window.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('resize', onResize);
    document.removeEventListener('visibilitychange', onVisibilityChange);
    canvas.removeEventListener('webglcontextlost', onContextLost);
    canvas.removeEventListener('webglcontextrestored', onContextRestored);
    window.removeEventListener('beforeunload', dispose);

    devPanel?.dispose();
    fiberRenderer.dispose();
    sim.dispose();
    dataTex.dispose();
    renderer.dispose();
    overlayImg.remove();
    canvas.remove();
  };

  window.addEventListener('pointermove', onPointerMove);
  window.addEventListener('pointerleave', resetPointerFar);
  window.addEventListener('pointerup', onPointerUp);
  window.addEventListener('blur', resetPointerFar);
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('resize', onResize);
  document.addEventListener('visibilitychange', onVisibilityChange);
  canvas.addEventListener('webglcontextlost', onContextLost);
  canvas.addEventListener('webglcontextrestored', onContextRestored);
  window.addEventListener('beforeunload', dispose);

  if (reducedMotion) {
    renderStaticFrame();
  } else {
    wake();
  }
}

void main();
