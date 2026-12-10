import * as THREE from 'three';
import {
  LAYER_TYPE_ID,
  TIER_LAYER_TARGETS,
  type LayerName,
  type QualityTier,
  type RibbonConfig,
} from './config';

export interface BlobFeature {
  x: number;
  y: number;
  radius: number;
  score: number;
}

export interface ImageAnalysis {
  width: number;
  height: number;
  aspect: number;
  /** RGB sRGB (0..1) at working resolution, length = width * height * 3 */
  rgb: Float32Array;
  /** Blurred RGB sRGB (0..1, sigma 2px) for FILL layer, length = width * height * 3 */
  blurredRgb: Float32Array;
  /** Raw luminance 0..1, length = width * height */
  lum: Float32Array;
  /** Heavily blurred luminance (sigma 12px) for depth, length = width * height */
  blurredLum: Float32Array;
  /** Smoothed silk fiber unit direction X (image space, y up) */
  silkDirX: Float32Array;
  /** Smoothed silk fiber unit direction Y (image space, y up) */
  silkDirY: Float32Array;
  /** Smoothed structure tensor coherence (sigma 6px) */
  coherence: Float32Array;
  /** Sharp hair unit direction X (image space, y up) */
  hairDirX: Float32Array;
  /** Sharp hair unit direction Y (image space, y up) */
  hairDirY: Float32Array;
  /** Sharp structure tensor coherence (sigma 1.5px) */
  sharpCoherence: Float32Array;
  /** Difference of Gaussians ridge map (sigma 0.8 - sigma 2.5) */
  ridgeMap: Float32Array;
  /** Detected bright circular blobs sorted strongest-first */
  blobs: BlobFeature[];
}

export interface LayerRange {
  offset: number;
  count: number;
}

export interface FiberDataTextures {
  count: number;
  texSize: number;
  ranges: Record<LayerName, LayerRange>;
  /** Total count of contiguous cohesion-participating layers (fill + silk + hair). */
  cohesionCount: number;
  homeTex: THREE.DataTexture;
  attrTex: THREE.DataTexture;
  colorTex: THREE.DataTexture;
  randTex: THREE.DataTexture;
  dispose: () => void;
}

function makeGaussianKernel(sigma: number): Float32Array {
  const radius = Math.max(1, Math.ceil(sigma * 3));
  const len = radius * 2 + 1;
  const kernel = new Float32Array(len);
  const invTwoSigmaSq = 1 / (2 * sigma * sigma);
  let sum = 0;
  for (let i = -radius; i <= radius; i++) {
    const w = Math.exp(-i * i * invTwoSigmaSq);
    kernel[i + radius] = w;
    sum += w;
  }
  for (let i = 0; i < len; i++) {
    kernel[i] /= sum;
  }
  return kernel;
}

function gaussianBlurSeparable(
  src: Float32Array,
  width: number,
  height: number,
  sigma: number,
  tmp: Float32Array,
  dst: Float32Array
): void {
  const kernel = makeGaussianKernel(sigma);
  const radius = (kernel.length - 1) >> 1;

  for (let y = 0; y < height; y++) {
    const rowOffset = y * width;
    for (let x = 0; x < width; x++) {
      let acc = 0;
      for (let k = -radius; k <= radius; k++) {
        let sx = x + k;
        if (sx < 0) sx = 0;
        else if (sx >= width) sx = width - 1;
        acc += src[rowOffset + sx] * kernel[k + radius];
      }
      tmp[rowOffset + x] = acc;
    }
  }

  for (let y = 0; y < height; y++) {
    const rowOffset = y * width;
    for (let x = 0; x < width; x++) {
      let acc = 0;
      for (let k = -radius; k <= radius; k++) {
        let sy = y + k;
        if (sy < 0) sy = 0;
        else if (sy >= height) sy = height - 1;
        acc += tmp[sy * width + x] * kernel[k + radius];
      }
      dst[rowOffset + x] = acc;
    }
  }
}

export function analyzeImage(img: HTMLImageElement): ImageAnalysis {
  const width = 1600;
  const height = Math.max(1, Math.round((width * img.naturalHeight) / img.naturalWidth));
  const aspect = width / height;
  const total = width * height;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    throw new Error('Could not acquire 2D canvas context for image analysis.');
  }
  ctx.drawImage(img, 0, 0, width, height);
  const rgba = ctx.getImageData(0, 0, width, height).data;

  const rgb = new Float32Array(total * 3);
  const rChan = new Float32Array(total);
  const gChan = new Float32Array(total);
  const bChan = new Float32Array(total);
  const lum = new Float32Array(total);

  for (let i = 0; i < total; i++) {
    const p = i * 4;
    const r = rgba[p] / 255;
    const g = rgba[p + 1] / 255;
    const b = rgba[p + 2] / 255;
    const q = i * 3;
    rgb[q] = r;
    rgb[q + 1] = g;
    rgb[q + 2] = b;
    rChan[i] = r;
    gChan[i] = g;
    bChan[i] = b;
    lum[i] = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }

  const scratch = new Float32Array(total);

  // Blurred colour image (sigma 2px) for FILL layer
  const brChan = new Float32Array(total);
  const bgChan = new Float32Array(total);
  const bbChan = new Float32Array(total);
  gaussianBlurSeparable(rChan, width, height, 2.0, scratch, brChan);
  gaussianBlurSeparable(gChan, width, height, 2.0, scratch, bgChan);
  gaussianBlurSeparable(bChan, width, height, 2.0, scratch, bbChan);
  const blurredRgb = new Float32Array(total * 3);
  for (let i = 0; i < total; i++) {
    const q = i * 3;
    blurredRgb[q] = brChan[i];
    blurredRgb[q + 1] = bgChan[i];
    blurredRgb[q + 2] = bbChan[i];
  }

  // Luminance blurs: 0.8, 1.2, 2.5, 12.0
  const g08 = new Float32Array(total);
  const smoothLum = new Float32Array(total);
  const g25 = new Float32Array(total);
  const blurredLum = new Float32Array(total);
  gaussianBlurSeparable(lum, width, height, 0.8, scratch, g08);
  gaussianBlurSeparable(lum, width, height, 1.2, scratch, smoothLum);
  gaussianBlurSeparable(lum, width, height, 2.5, scratch, g25);
  gaussianBlurSeparable(lum, width, height, 12.0, scratch, blurredLum);

  // DoG ridge map (sigma 0.8 - sigma 2.5)
  const ridgeMap = new Float32Array(total);
  for (let i = 0; i < total; i++) {
    ridgeMap[i] = g08[i] - g25[i];
  }

  // Sobel gradients on slightly smoothed luminance -> raw structure tensor
  const jxx = new Float32Array(total);
  const jxy = new Float32Array(total);
  const jyy = new Float32Array(total);

  for (let y = 0; y < height; y++) {
    const ym = y > 0 ? y - 1 : 0;
    const yp = y < height - 1 ? y + 1 : height - 1;
    const rowM = ym * width;
    const row0 = y * width;
    const rowP = yp * width;

    for (let x = 0; x < width; x++) {
      const xm = x > 0 ? x - 1 : 0;
      const xp = x < width - 1 ? x + 1 : width - 1;

      const tl = smoothLum[rowM + xm];
      const tc = smoothLum[rowM + x];
      const tr = smoothLum[rowM + xp];
      const ml = smoothLum[row0 + xm];
      const mr = smoothLum[row0 + xp];
      const bl = smoothLum[rowP + xm];
      const bc = smoothLum[rowP + x];
      const br = smoothLum[rowP + xp];

      const gx = tr + 2 * mr + br - (tl + 2 * ml + bl);
      const gy = bl + 2 * bc + br - (tl + 2 * tc + tr);

      const idx = row0 + x;
      jxx[idx] = gx * gx;
      jxy[idx] = gx * gy;
      jyy[idx] = gy * gy;
    }
  }

  const eps = 1e-8;

  // (a) Smoothed silk structure tensor (sigma 6) + doubled-angle vector smoothing
  const sjxx = new Float32Array(total);
  const sjxy = new Float32Array(total);
  const sjyy = new Float32Array(total);
  gaussianBlurSeparable(jxx, width, height, 6.0, scratch, sjxx);
  gaussianBlurSeparable(jxy, width, height, 6.0, scratch, sjxy);
  gaussianBlurSeparable(jyy, width, height, 6.0, scratch, sjyy);

  const coherence = new Float32Array(total);
  const dblX = new Float32Array(total);
  const dblY = new Float32Array(total);

  for (let i = 0; i < total; i++) {
    const xx = sjxx[i];
    const xy = sjxy[i];
    const yy = sjyy[i];

    const gradAngle = 0.5 * Math.atan2(2 * xy, xx - yy);
    const fiberAngle = gradAngle + Math.PI * 0.5;

    const trace = xx + yy;
    const diff = xx - yy;
    const disc = Math.sqrt(diff * diff + 4 * xy * xy);
    const l1 = 0.5 * (trace + disc);
    const l2 = 0.5 * (trace - disc);
    const coh = (l1 - l2) / (l1 + l2 + eps);
    coherence[i] = coh;

    dblX[i] = Math.cos(2 * fiberAngle) * coh;
    dblY[i] = Math.sin(2 * fiberAngle) * coh;
  }

  const sDblX = new Float32Array(total);
  const sDblY = new Float32Array(total);
  gaussianBlurSeparable(dblX, width, height, 4.0, scratch, sDblX);
  gaussianBlurSeparable(dblY, width, height, 4.0, scratch, sDblY);

  const silkDirX = new Float32Array(total);
  const silkDirY = new Float32Array(total);
  for (let i = 0; i < total; i++) {
    const theta = 0.5 * Math.atan2(sDblY[i], sDblX[i]);
    silkDirX[i] = Math.cos(theta);
    silkDirY[i] = -Math.sin(theta);
  }

  // (b) Sharp structure tensor (sigma 1.5) for hair strands
  const hjxx = new Float32Array(total);
  const hjxy = new Float32Array(total);
  const hjyy = new Float32Array(total);
  gaussianBlurSeparable(jxx, width, height, 1.5, scratch, hjxx);
  gaussianBlurSeparable(jxy, width, height, 1.5, scratch, hjxy);
  gaussianBlurSeparable(jyy, width, height, 1.5, scratch, hjyy);

  const hairDirX = new Float32Array(total);
  const hairDirY = new Float32Array(total);
  const sharpCoherence = new Float32Array(total);
  for (let i = 0; i < total; i++) {
    const xx = hjxx[i];
    const xy = hjxy[i];
    const yy = hjyy[i];

    const gradAngle = 0.5 * Math.atan2(2 * xy, xx - yy);
    const fiberAngle = gradAngle + Math.PI * 0.5;
    hairDirX[i] = Math.cos(fiberAngle);
    hairDirY[i] = -Math.sin(fiberAngle);

    const trace = xx + yy;
    const diff = xx - yy;
    const disc = Math.sqrt(diff * diff + 4 * xy * xy);
    const l1 = 0.5 * (trace + disc);
    const l2 = 0.5 * (trace - disc);
    sharpCoherence[i] = (l1 - l2) / (l1 + l2 + eps);
  }

  // (d) Scale-space DoG blob detection (4 scales: sigma 1.5 to 5.0)
  const blobSigmas = [1.5, 2.3, 3.4, 5.0];
  const dogScales: Float32Array[] = [];
  const gA = new Float32Array(total);
  const gB = new Float32Array(total);
  for (let s = 0; s < blobSigmas.length; s++) {
    const sigma = blobSigmas[s];
    gaussianBlurSeparable(lum, width, height, sigma * 0.85, scratch, gA);
    gaussianBlurSeparable(lum, width, height, sigma * 1.35, scratch, gB);
    const dog = new Float32Array(total);
    for (let i = 0; i < total; i++) {
      dog[i] = gA[i] - gB[i];
    }
    dogScales.push(dog);
  }

  const blobs: BlobFeature[] = [];
  for (let y = 2; y < height - 2; y++) {
    const row = y * width;
    for (let x = 2; x < width - 2; x++) {
      const idx = row + x;
      if (lum[idx] <= 0.5 || coherence[idx] >= 0.4) continue;

      let bestScale = -1;
      let bestVal = 0.015;
      for (let s = 0; s < blobSigmas.length; s++) {
        const v = dogScales[s][idx];
        if (v > bestVal) {
          bestVal = v;
          bestScale = s;
        }
      }
      if (bestScale < 0) continue;

      const dog = dogScales[bestScale];
      let isMax = true;
      for (let dy = -1; dy <= 1 && isMax; dy++) {
        const nr = (y + dy) * width;
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          if (dog[nr + x + dx] > bestVal) {
            isMax = false;
            break;
          }
        }
      }
      if (!isMax) continue;

      blobs.push({
        x,
        y,
        radius: 1.6 * blobSigmas[bestScale],
        score: bestVal,
      });
    }
  }

  blobs.sort((a, b) => b.score - a.score);
  if (blobs.length > 400) {
    blobs.length = 400;
  }

  return {
    width,
    height,
    aspect,
    rgb,
    blurredRgb,
    lum,
    blurredLum,
    silkDirX,
    silkDirY,
    coherence,
    hairDirX,
    hairDirY,
    sharpCoherence,
    ridgeMap,
    blobs,
  };
}

function makeFloatTexture(data: Float32Array, size: number): THREE.DataTexture {
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.FloatType);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

function createRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface SamplePool {
  count: number;
  hx: Float32Array;
  hy: Float32Array;
  hz: Float32Array;
  type: Float32Array;
  dx: Float32Array;
  dy: Float32Array;
  len: Float32Array;
  wid: Float32Array;
  r: Float32Array;
  g: Float32Array;
  b: Float32Array;
  r1: Float32Array;
  r2: Float32Array;
}

function allocPool(cap: number): SamplePool {
  return {
    count: 0,
    hx: new Float32Array(cap),
    hy: new Float32Array(cap),
    hz: new Float32Array(cap),
    type: new Float32Array(cap),
    dx: new Float32Array(cap),
    dy: new Float32Array(cap),
    len: new Float32Array(cap),
    wid: new Float32Array(cap),
    r: new Float32Array(cap),
    g: new Float32Array(cap),
    b: new Float32Array(cap),
    r1: new Float32Array(cap),
    r2: new Float32Array(cap),
  };
}

function thinAndPack(
  pool: SamplePool,
  target: number,
  rand: () => number,
  dstOffset: number,
  homeData: Float32Array,
  attrData: Float32Array,
  colorData: Float32Array,
  randData: Float32Array
): number {
  const n = pool.count;
  const finalCount = Math.min(n, target);
  const indices = new Int32Array(n);
  for (let i = 0; i < n; i++) indices[i] = i;

  if (n > target) {
    for (let i = 0; i < target; i++) {
      const j = i + ((rand() * (n - i)) | 0);
      const tmp = indices[i];
      indices[i] = indices[j];
      indices[j] = tmp;
    }
  }

  for (let i = 0; i < finalCount; i++) {
    const s = indices[i];
    const dst = (dstOffset + i) * 4;
    homeData[dst] = pool.hx[s];
    homeData[dst + 1] = pool.hy[s];
    homeData[dst + 2] = pool.hz[s];
    homeData[dst + 3] = pool.type[s];

    attrData[dst] = pool.dx[s];
    attrData[dst + 1] = pool.dy[s];
    attrData[dst + 2] = pool.len[s];
    attrData[dst + 3] = pool.wid[s];

    colorData[dst] = pool.r[s];
    colorData[dst + 1] = pool.g[s];
    colorData[dst + 2] = pool.b[s];
    colorData[dst + 3] = 1.0;

    randData[dst] = pool.r1[s];
    randData[dst + 1] = pool.r2[s];
  }

  return finalCount;
}

function sampleJitteredLayer(
  analysis: ImageAnalysis,
  target: number,
  rand: () => number,
  probFn: (idx: number) => number,
  buildItem: (px: number, py: number, idx: number, pool: SamplePool, outIdx: number) => void
): SamplePool {
  const { width, height } = analysis;
  const totalPixels = width * height;
  let probSum = 0;
  for (let i = 0; i < totalPixels; i++) {
    probSum += probFn(i);
  }

  const cell = Math.max(0.45, Math.sqrt(Math.max(1, probSum) / (target * 1.12)));
  const cols = Math.ceil(width / cell);
  const rows = Math.ceil(height / cell);
  const pool = allocPool(cols * rows);

  for (let gy = 0; gy < rows; gy++) {
    for (let gx = 0; gx < cols; gx++) {
      const px = (gx + rand()) * cell;
      const py = (gy + rand()) * cell;
      if (px >= width || py >= height) continue;

      const ix = Math.min(width - 1, px | 0);
      const iy = Math.min(height - 1, py | 0);
      const idx = iy * width + ix;

      const p = probFn(idx);
      if (p <= 0 || rand() > p) continue;

      buildItem(px, py, idx, pool, pool.count);
      pool.count++;
    }
  }

  return pool;
}

export function buildFiberTextures(
  analysis: ImageAnalysis,
  tier: QualityTier,
  config: RibbonConfig
): FiberDataTextures {
  const {
    width,
    height,
    aspect,
    rgb,
    blurredRgb,
    lum,
    blurredLum,
    silkDirX,
    silkDirY,
    coherence,
    hairDirX,
    hairDirY,
    sharpCoherence,
    ridgeMap,
    blobs,
  } = analysis;

  const targets = TIER_LAYER_TARGETS[tier];
  const rand = createRng(0x51a7b09d);
  const invW = 1 / width;
  const invH = 1 / height;
  const invAspect = 1 / aspect;
  const pxToImage = invW;

  // 0: FILL
  const fillPool = sampleJitteredLayer(
    analysis,
    targets.fill,
    rand,
    (idx) => (lum[idx] > 0.05 ? lum[idx] : 0),
    (px, py, idx, pool, i) => {
      const bl = blurredLum[idx];
      const q = idx * 3;
      pool.hx[i] = px * invW - 0.5;
      pool.hy[i] = (0.5 - py * invH) * invAspect;
      pool.hz[i] = (bl - 0.5) * config.DEPTH + (rand() - 0.5) * 0.015;
      pool.type[i] = LAYER_TYPE_ID.fill;
      pool.dx[i] = 1;
      pool.dy[i] = 0;
      const sz = 4.5 * pxToImage;
      pool.len[i] = sz;
      pool.wid[i] = sz;
      pool.r[i] = blurredRgb[q];
      pool.g[i] = blurredRgb[q + 1];
      pool.b[i] = blurredRgb[q + 2];
      pool.r1[i] = rand();
      pool.r2[i] = rand();
    }
  );

  // 1: SILK
  const silkPool = sampleJitteredLayer(
    analysis,
    targets.silk,
    rand,
    (idx) => {
      const l = lum[idx];
      if (l <= 0.04) return 0;
      return Math.min(1, 0.14 + 0.86 * Math.pow((l - 0.04) / 0.96, 0.65));
    },
    (px, py, idx, pool, i) => {
      const coh = coherence[idx];
      const bl = blurredLum[idx];
      const q = idx * 3;
      pool.hx[i] = px * invW - 0.5;
      pool.hy[i] = (0.5 - py * invH) * invAspect;
      pool.hz[i] = (bl - 0.5) * config.DEPTH + (rand() - 0.5) * 0.02;
      pool.type[i] = LAYER_TYPE_ID.silk;
      pool.dx[i] = silkDirX[idx];
      pool.dy[i] = silkDirY[idx];
      const baseLenPx =
        coh >= 0.35 ? 6.0 + coh * 4.0 + (rand() - 0.5) * 1.0 : 1.2;
      pool.len[i] = baseLenPx * pxToImage;
      pool.wid[i] = 1.0 * pxToImage;
      pool.r[i] = rgb[q];
      pool.g[i] = rgb[q + 1];
      pool.b[i] = rgb[q + 2];
      pool.r1[i] = rand();
      pool.r2[i] = rand();
    }
  );

  // 2: HAIR (long thin streaks at ridge pixels)
  const hairPool = sampleJitteredLayer(
    analysis,
    targets.hair,
    rand,
    (idx) => {
      if (lum[idx] <= 0.08) return 0;
      if (sharpCoherence[idx] <= 0.6) return 0;
      const r = ridgeMap[idx];
      return r > 0.012 ? Math.min(1, r * 12) : 0;
    },
    (px, py, idx, pool, i) => {
      const bl = blurredLum[idx];
      const q = idx * 3;
      pool.hx[i] = px * invW - 0.5;
      pool.hy[i] = (0.5 - py * invH) * invAspect;
      pool.hz[i] = (bl - 0.5) * config.DEPTH + (rand() - 0.5) * 0.025;
      pool.type[i] = LAYER_TYPE_ID.hair;
      pool.dx[i] = hairDirX[idx];
      pool.dy[i] = hairDirY[idx];
      const lenPx = 14.0 + rand() * 16.0;
      pool.len[i] = lenPx * pxToImage;
      pool.wid[i] = 0.7 * pxToImage;
      pool.r[i] = rgb[q];
      pool.g[i] = rgb[q + 1];
      pool.b[i] = rgb[q + 2];
      pool.r1[i] = rand();
      pool.r2[i] = rand();
    }
  );

  // 3: BEAD (one sprite per detected blob)
  const beadCount = Math.min(targets.bead, blobs.length);
  const beadPool = allocPool(beadCount);
  for (let i = 0; i < beadCount; i++) {
    const blob = blobs[i];
    const idx = blob.y * width + blob.x;
    const bl = blurredLum[idx];
    const q = idx * 3;
    beadPool.hx[i] = blob.x * invW - 0.5;
    beadPool.hy[i] = (0.5 - blob.y * invH) * invAspect;
    beadPool.hz[i] = (bl - 0.5) * config.DEPTH + (rand() - 0.5) * 0.03;
    beadPool.type[i] = LAYER_TYPE_ID.bead;
    beadPool.dx[i] = 1;
    beadPool.dy[i] = 0;
    const diamImg = blob.radius * (0.7 + 0.9 * rand()) * pxToImage;
    beadPool.len[i] = diamImg;
    beadPool.wid[i] = diamImg;
    beadPool.r[i] = rgb[q];
    beadPool.g[i] = rgb[q + 1];
    beadPool.b[i] = rgb[q + 2];
    beadPool.r1[i] = rand();
    beadPool.r2[i] = rand();
  }
  beadPool.count = beadCount;

  // 4: DUST (round points 0.5-2.2 px power-law from bright low-coherence pixels)
  const dustPool = sampleJitteredLayer(
    analysis,
    targets.dust,
    rand,
    (idx) => {
      const l = lum[idx];
      if (l <= 0.04) return 0;
      if (coherence[idx] >= 0.35 && !(l > 0.22 && blurredLum[idx] < 0.11)) return 0;
      return l;
    },
    (px, py, idx, pool, i) => {
      const bl = blurredLum[idx];
      const q = idx * 3;
      pool.hx[i] = px * invW - 0.5;
      pool.hy[i] = (0.5 - py * invH) * invAspect;
      pool.hz[i] = (bl - 0.5) * config.DEPTH + (rand() - 0.5) * 0.2;
      pool.type[i] = LAYER_TYPE_ID.dust;
      pool.dx[i] = 1;
      pool.dy[i] = 0;
      const sz = (0.5 + Math.pow(rand(), 2.5) * 1.7) * pxToImage;
      pool.len[i] = sz;
      pool.wid[i] = sz;
      pool.r[i] = rgb[q];
      pool.g[i] = rgb[q + 1];
      pool.b[i] = rgb[q + 2];
      pool.r1[i] = rand();
      pool.r2[i] = rand();
    }
  );

  const fillFinal = Math.min(fillPool.count, targets.fill);
  const silkFinal = Math.min(silkPool.count, targets.silk);
  const hairFinal = Math.min(hairPool.count, targets.hair);
  const beadFinal = Math.min(beadPool.count, targets.bead);
  const dustFinal = Math.min(dustPool.count, targets.dust);

  const totalCount = fillFinal + silkFinal + hairFinal + beadFinal + dustFinal;
  const texSize = Math.max(1, Math.ceil(Math.sqrt(totalCount)));
  const texPixels = texSize * texSize;

  const homeData = new Float32Array(texPixels * 4);
  const attrData = new Float32Array(texPixels * 4);
  const colorData = new Float32Array(texPixels * 4);
  const randData = new Float32Array(texPixels * 4);

  let offset = 0;
  const fillCount = thinAndPack(
    fillPool, targets.fill, rand, offset, homeData, attrData, colorData, randData
  );
  const fillRange: LayerRange = { offset, count: fillCount };
  offset += fillCount;

  const silkCount = thinAndPack(
    silkPool, targets.silk, rand, offset, homeData, attrData, colorData, randData
  );
  const silkRange: LayerRange = { offset, count: silkCount };
  offset += silkCount;

  const hairCount = thinAndPack(
    hairPool, targets.hair, rand, offset, homeData, attrData, colorData, randData
  );
  const hairRange: LayerRange = { offset, count: hairCount };
  offset += hairCount;

  const cohesionCount = offset; // fill + silk + hair contiguous!

  const beadCountFinal = thinAndPack(
    beadPool, targets.bead, rand, offset, homeData, attrData, colorData, randData
  );
  const beadRange: LayerRange = { offset, count: beadCountFinal };
  offset += beadCountFinal;

  const dustCount = thinAndPack(
    dustPool, targets.dust, rand, offset, homeData, attrData, colorData, randData
  );
  const dustRange: LayerRange = { offset, count: dustCount };

  const homeTex = makeFloatTexture(homeData, texSize);
  const attrTex = makeFloatTexture(attrData, texSize);
  const colorTex = makeFloatTexture(colorData, texSize);
  const randTex = makeFloatTexture(randData, texSize);

  return {
    count: totalCount,
    texSize,
    ranges: {
      fill: fillRange,
      silk: silkRange,
      hair: hairRange,
      bead: beadRange,
      dust: dustRange,
    },
    cohesionCount,
    homeTex,
    attrTex,
    colorTex,
    randTex,
    dispose: () => {
      homeTex.dispose();
      attrTex.dispose();
      colorTex.dispose();
      randTex.dispose();
    },
  };
}
