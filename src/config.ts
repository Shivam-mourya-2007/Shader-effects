export type QualityTier = 'high' | 'mid' | 'low';
export type BlendMode = 'normal' | 'additive';
export type LayerName = 'fill' | 'silk' | 'hair' | 'bead' | 'dust';
export type SoloLayerOption = 'all' | LayerName;

export const LAYER_NAMES: readonly LayerName[] = ['fill', 'silk', 'dust', 'hair', 'bead'];

export const LAYER_TYPE_ID: Record<LayerName, number> = {
  fill: 0,
  silk: 1,
  hair: 2,
  bead: 3,
  dust: 4,
};

export const TIER_LAYER_TARGETS: Record<QualityTier, Record<LayerName, number>> = {
  high: { fill: 25_000, silk: 90_000, hair: 8_000, bead: 220, dust: 55_000 },
  mid: { fill: 15_000, silk: 55_000, hair: 5_000, bead: 160, dust: 32_000 },
  low: { fill: 8_000, silk: 28_000, hair: 2_500, bead: 90, dust: 16_000 },
};

export interface RibbonConfig {
  /** Schema version for localStorage invalidation when defaults change. */
  CONFIG_VERSION: number;

  // --- Interaction ---
  /** Cursor influence radius in image units (image width = 1.0). */
  R: number;
  /** Fluid advection strength pulling fibers along cursor velocity. */
  DRAG: number;
  /** Wake vortex swirl strength perpendicular to cursor-to-fiber vector. */
  SWIRL: number;
  /** Radial push opening the eye of the vortex. */
  PUSH: number;
  /** Curl-noise turbulence strength for coherent neighbor motion. */
  TURB: number;
  /** Z-axis scatter kick on pointer interaction. */
  ZKICK: number;
  /** Velocity-grid smoothing strength so neighboring silk stretches together. */
  COHESION: number;
  /** Spring stiffness returning silk (and fill) fibers home. */
  K_SILK: number;
  /** Velocity damping for silk (and fill) fibers. */
  DAMP_SILK: number;
  /** Spring stiffness returning hair strands home. */
  K_HAIR: number;
  /** Velocity damping for hair strands. */
  DAMP_HAIR: number;
  /** Spring stiffness returning glass beads home. */
  K_BEAD: number;
  /** Velocity damping for glass beads. */
  DAMP_BEAD: number;
  /** Spring stiffness returning dust particles home. */
  K_DUST: number;
  /** Velocity damping for dust particles. */
  DAMP_DUST: number;
  /** Curl-noise advection strength while dust particles return home. */
  DUST_RETURN_CURL: number;
  /** Maximum XY displacement from home in image units. */
  MAX_DISP: number;
  /** Maximum Z displacement from home in image units. */
  MAX_DISP_Z: number;

  // --- Look ---
  /** Base brightness multiplier for image colour. */
  BRIGHTNESS: number;
  /** Exposure multiplier applied before gamma and contrast. */
  EXPOSURE: number;
  /** Power-law gamma exponent applied to exposed colour. */
  GAMMA: number;
  /** Contrast multiplier around 0.5 midpoint. */
  CONTRAST: number;
  /** Anisotropic specular sheen intensity on silk fibers. */
  SPARKLE: number;
  /** Multiplier for silk fiber streak length. */
  FIBER_LENGTH_SCALE: number;
  /** Silk fiber stroke width multiplier. */
  FIBER_WIDTH: number;
  /** Multiplier for hair strand length. */
  HAIR_LENGTH_SCALE: number;
  /** Multiplier for glass bead diameter. */
  BEAD_SIZE_SCALE: number;
  /** Multiplier for dust particle size. */
  DUST_SIZE_SCALE: number;

  // --- Layers ---
  /** Alpha opacity for the coarse fill layer. */
  OPACITY_FILL: number;
  /** Alpha opacity for the main silk layer. */
  OPACITY_SILK: number;
  /** Alpha opacity for thin hair strands. */
  OPACITY_HAIR: number;
  /** Alpha opacity for glassy beads. */
  OPACITY_BEAD: number;
  /** Alpha opacity for fine dust. */
  OPACITY_DUST: number;

  // --- Scene & Debug ---
  /** Z-depth range from blurred luminance (image units). */
  DEPTH: number;
  /** Camera XY parallax offset in image units. */
  PARALLAX: number;
  /** Blending mode for fiber rendering. */
  BLEND_MODE: BlendMode;
  /** Force rendering every frame even when the pointer is idle. */
  ALWAYS_RENDER: boolean;
  /** Minimum seconds after last pointer influence before settling can stop the loop. */
  SETTLE_MIN: number;
  /** Maximum seconds after last pointer influence before the loop stops as a safety cap. */
  SETTLE_MAX: number;
  /** Probe maximum threshold below which particles count as settled. */
  PROBE_EPS: number;
}

export const DEFAULT_CONFIG: RibbonConfig = {
  CONFIG_VERSION: 3,

  R: 0.09,
  DRAG: 9,
  SWIRL: 5,
  PUSH: 0.25,
  TURB: 1.5,
  ZKICK: 2,
  COHESION: 0.5,

  K_SILK: 14,
  DAMP_SILK: 4.5,
  K_HAIR: 9,
  DAMP_HAIR: 3.5,
  K_BEAD: 7,
  DAMP_BEAD: 3.0,
  K_DUST: 5,
  DAMP_DUST: 3.2,
  DUST_RETURN_CURL: 1.2,

  MAX_DISP: 0.35,
  MAX_DISP_Z: 0.2,

  BRIGHTNESS: 0.95,
  EXPOSURE: 1.0,
  GAMMA: 1.0,
  CONTRAST: 1.0,
  SPARKLE: 0.08,

  FIBER_LENGTH_SCALE: 0.65,
  FIBER_WIDTH: 1.5,
  HAIR_LENGTH_SCALE: 1.0,
  BEAD_SIZE_SCALE: 1.0,
  DUST_SIZE_SCALE: 1.0,

  OPACITY_FILL: 0.7,
  OPACITY_SILK: 0.85,
  OPACITY_HAIR: 0.7,
  OPACITY_BEAD: 0.85,
  OPACITY_DUST: 0.25,

  DEPTH: 0.15,
  PARALLAX: 0.02,
  BLEND_MODE: 'normal',
  ALWAYS_RENDER: false,
  SETTLE_MIN: 6,
  SETTLE_MAX: 15,
  PROBE_EPS: 0.0008,
};

const STORAGE_KEY = 'ribbon-lab-config-v2';

export function loadConfig(): RibbonConfig {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_CONFIG };
    const parsed = JSON.parse(raw) as Partial<RibbonConfig>;
    if (
      typeof parsed.CONFIG_VERSION !== 'number' ||
      parsed.CONFIG_VERSION < DEFAULT_CONFIG.CONFIG_VERSION
    ) {
      localStorage.removeItem(STORAGE_KEY);
      return { ...DEFAULT_CONFIG };
    }
    return { ...DEFAULT_CONFIG, ...parsed, CONFIG_VERSION: DEFAULT_CONFIG.CONFIG_VERSION };
  } catch {
    return { ...DEFAULT_CONFIG };
  }
}

export function saveConfig(config: RibbonConfig): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
  } catch {
    // Ignore storage errors (private browsing, quota).
  }
}

export function resetConfig(target: RibbonConfig): RibbonConfig {
  Object.assign(target, DEFAULT_CONFIG);
  saveConfig(target);
  return target;
}

export function detectInitialTier(): QualityTier {
  if (typeof window === 'undefined') return 'mid';
  if (window.innerWidth < 700) return 'low';
  const coarse = window.matchMedia?.('(pointer: coarse)').matches ?? false;
  const cores = navigator.hardwareConcurrency ?? 4;
  if (!coarse && cores >= 8) return 'high';
  return 'mid';
}
