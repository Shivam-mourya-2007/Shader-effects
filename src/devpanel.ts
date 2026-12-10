import GUI from 'lil-gui';
import type { LayerName, QualityTier, RibbonConfig, SoloLayerOption } from './config';
import { resetConfig, saveConfig } from './config';
import type { LayerRange } from './analysis';

export type OverlayMode = 'normal' | 'difference';

export interface OverlayState {
  visible: boolean;
  opacity: number;
  mode: OverlayMode;
}

export interface LayerControlState {
  solo: SoloLayerOption;
  visibility: Record<LayerName, boolean>;
}

export type LoopState = 'running' | 'settling' | 'idle';

export interface DevPanelStats {
  tier: QualityTier;
  count: number;
  texSize: number;
  ranges: Record<LayerName, LayerRange>;
  frameTimeMs: number;
  loopState: LoopState;
  sinceInfluenceSec: number;
  probeMax: number;
  sweepResult: string;
}

export interface DevPanelCallbacks {
  onLiveChange: () => void;
  onRebuildNeeded: () => void;
  onOverlayChange: () => void;
  onLayerVisibilityChange: () => void;
  onTestSweep: () => void;
}

export class DevPanel {
  private gui: GUI;
  private stats: DevPanelStats;
  private displayState = {
    tier: '',
    layers: '',
    frameTime: '',
    loopState: '',
    sinceInfluence: '',
    probeMax: '',
    sweepResult: '',
  };
  private tierController: ReturnType<GUI['add']>;
  private layersController: ReturnType<GUI['add']>;
  private frameController: ReturnType<GUI['add']>;
  private loopStateController: ReturnType<GUI['add']>;
  private sinceInfluenceController: ReturnType<GUI['add']>;
  private probeMaxController: ReturnType<GUI['add']>;
  private sweepResultController: ReturnType<GUI['add']>;
  private overlayVisibleController: ReturnType<GUI['add']>;

  constructor(
    config: RibbonConfig,
    overlay: OverlayState,
    layerControls: LayerControlState,
    stats: DevPanelStats,
    callbacks: DevPanelCallbacks
  ) {
    this.stats = stats;
    this.gui = new GUI({ title: 'ribbon-lab', width: 310 });

    const live = () => {
      saveConfig(config);
      callbacks.onLiveChange();
    };
    const rebuild = () => {
      saveConfig(config);
      callbacks.onRebuildNeeded();
    };

    const interaction = this.gui.addFolder('Interaction');
    interaction.add(config, 'R', 0.02, 0.4, 0.005).onChange(live);
    interaction.add(config, 'DRAG', 0, 20, 0.1).onChange(live);
    interaction.add(config, 'SWIRL', 0, 20, 0.1).onChange(live);
    interaction.add(config, 'PUSH', 0, 10, 0.1).onChange(live);
    interaction.add(config, 'TURB', 0, 10, 0.1).onChange(live);
    interaction.add(config, 'ZKICK', 0, 10, 0.1).onChange(live);
    interaction.add(config, 'COHESION', 0, 1.0, 0.02).onChange(live);
    interaction.add(config, 'K_SILK', 1, 40, 0.5).onChange(live);
    interaction.add(config, 'DAMP_SILK', 0.5, 15, 0.1).onChange(live);
    interaction.add(config, 'K_HAIR', 1, 30, 0.5).onChange(live);
    interaction.add(config, 'DAMP_HAIR', 0.5, 12, 0.1).onChange(live);
    interaction.add(config, 'K_BEAD', 1, 30, 0.5).onChange(live);
    interaction.add(config, 'DAMP_BEAD', 0.5, 12, 0.1).onChange(live);
    interaction.add(config, 'K_DUST', 0.5, 25, 0.5).onChange(live);
    interaction.add(config, 'DAMP_DUST', 0.2, 10, 0.1).onChange(live);
    interaction.add(config, 'DUST_RETURN_CURL', 0, 5, 0.05).onChange(live);
    interaction.add(config, 'MAX_DISP', 0.05, 1.0, 0.01).onChange(live);
    interaction.add(config, 'MAX_DISP_Z', 0.02, 0.6, 0.01).onChange(live);
    interaction.close();

    const look = this.gui.addFolder('Look');
    look.add(config, 'BRIGHTNESS', 0.4, 2.5, 0.01).onChange(live);
    look.add(config, 'EXPOSURE', 0.4, 2.5, 0.01).onChange(live);
    look.add(config, 'GAMMA', 0.5, 2.2, 0.02).onChange(live);
    look.add(config, 'CONTRAST', 0.5, 2.0, 0.02).onChange(live);
    look.add(config, 'SPARKLE', 0, 1.5, 0.01).onChange(live);
    look.add(config, 'FIBER_LENGTH_SCALE', 0.2, 3.0, 0.05).name('Fiber length').onChange(live);
    look.add(config, 'FIBER_WIDTH', 0.4, 3.0, 0.05).name('Fiber width').onChange(live);
    look.add(config, 'HAIR_LENGTH_SCALE', 0.2, 3.0, 0.05).name('Hair length').onChange(live);
    look.add(config, 'BEAD_SIZE_SCALE', 0.2, 3.0, 0.05).name('Bead size').onChange(live);
    look.add(config, 'DUST_SIZE_SCALE', 0.2, 3.0, 0.05).name('Dust size').onChange(live);
    look.add(config, 'DEPTH', 0, 0.8, 0.01).onChange(rebuild);
    look.add(config, 'PARALLAX', 0, 0.1, 0.002).onChange(live);
    look.add(config, 'BLEND_MODE', ['normal', 'additive']).name('Blend mode').onChange(live);

    const layersFolder = this.gui.addFolder('Layers');
    layersFolder
      .add(layerControls, 'solo', ['all', 'fill', 'silk', 'hair', 'bead', 'dust'])
      .name('Solo layer')
      .onChange(() => callbacks.onLayerVisibilityChange());
    layersFolder.add(layerControls.visibility, 'fill').name('Show fill').onChange(() => callbacks.onLayerVisibilityChange());
    layersFolder.add(layerControls.visibility, 'silk').name('Show silk').onChange(() => callbacks.onLayerVisibilityChange());
    layersFolder.add(layerControls.visibility, 'hair').name('Show hair').onChange(() => callbacks.onLayerVisibilityChange());
    layersFolder.add(layerControls.visibility, 'bead').name('Show bead').onChange(() => callbacks.onLayerVisibilityChange());
    layersFolder.add(layerControls.visibility, 'dust').name('Show dust').onChange(() => callbacks.onLayerVisibilityChange());
    layersFolder.add(config, 'OPACITY_FILL', 0, 1, 0.02).name('Opacity fill').onChange(live);
    layersFolder.add(config, 'OPACITY_SILK', 0, 1, 0.02).name('Opacity silk').onChange(live);
    layersFolder.add(config, 'OPACITY_HAIR', 0, 1, 0.02).name('Opacity hair').onChange(live);
    layersFolder.add(config, 'OPACITY_BEAD', 0, 1, 0.02).name('Opacity bead').onChange(live);
    layersFolder.add(config, 'OPACITY_DUST', 0, 1, 0.02).name('Opacity dust').onChange(live);

    const refFolder = this.gui.addFolder('Reference Overlay (O)');
    this.overlayVisibleController = refFolder
      .add(overlay, 'visible')
      .name('Show overlay')
      .onChange(() => callbacks.onOverlayChange());
    refFolder
      .add(overlay, 'opacity', 0, 1, 0.02)
      .name('Opacity')
      .onChange(() => callbacks.onOverlayChange());
    refFolder
      .add(overlay, 'mode', ['normal', 'difference'])
      .name('Mode')
      .onChange(() => callbacks.onOverlayChange());

    const debug = this.gui.addFolder('Debug');
    debug.add(config, 'ALWAYS_RENDER').name('Always render').onChange(live);
    debug.add(config, 'SETTLE_MIN', 1, 15, 0.5).onChange(live);
    debug.add(config, 'SETTLE_MAX', 5, 30, 0.5).onChange(live);
    debug.add(config, 'PROBE_EPS', 0.0001, 0.005, 0.0001).onChange(live);
    this.tierController = debug.add(this.displayState, 'tier').name('Tier').disable();
    this.layersController = debug.add(this.displayState, 'layers').name('Counts').disable();
    this.frameController = debug.add(this.displayState, 'frameTime').name('Frame time').disable();
    this.loopStateController = debug.add(this.displayState, 'loopState').name('Loop state').disable();
    this.sinceInfluenceController = debug.add(this.displayState, 'sinceInfluence').name('Since influence').disable();
    this.probeMaxController = debug.add(this.displayState, 'probeMax').name('Probe max').disable();
    this.sweepResultController = debug.add(this.displayState, 'sweepResult').name('Sweep settle').disable();
    debug.add({ testSweep: () => callbacks.onTestSweep() }, 'testSweep').name('Test sweep');

    const actions = {
      copyConfig: async () => {
        const json = JSON.stringify(config, null, 2);
        console.log('ribbon-lab CONFIG:\n' + json);
        try {
          await navigator.clipboard.writeText(json);
        } catch {
          // Clipboard may be unavailable in non-HTTPS or headless contexts.
        }
      },
      reset: () => {
        resetConfig(config);
        this.gui.controllersRecursive().forEach((c) => c.updateDisplay());
        callbacks.onRebuildNeeded();
      },
    };

    this.gui.add(actions, 'copyConfig').name('Copy config JSON');
    this.gui.add(actions, 'reset').name('Reset defaults');

    this.refreshStats();
  }

  refreshStats(): void {
    const r = this.stats.ranges;
    this.displayState.tier = `${this.stats.tier} (${this.stats.count.toLocaleString()}, ${this.stats.texSize}x${this.stats.texSize})`;
    this.displayState.layers = `F:${r.fill.count} S:${r.silk.count} H:${r.hair.count} B:${r.bead.count} D:${r.dust.count}`;
    this.displayState.frameTime = `${this.stats.frameTimeMs.toFixed(1)} ms`;
    this.displayState.loopState = this.stats.loopState;
    this.displayState.sinceInfluence = `${this.stats.sinceInfluenceSec.toFixed(1)} s`;
    this.displayState.probeMax = this.stats.probeMax.toFixed(5);
    this.displayState.sweepResult = this.stats.sweepResult;
    this.tierController.updateDisplay();
    this.layersController.updateDisplay();
    this.frameController.updateDisplay();
    this.loopStateController.updateDisplay();
    this.sinceInfluenceController.updateDisplay();
    this.probeMaxController.updateDisplay();
    this.sweepResultController.updateDisplay();
  }

  syncOverlay(): void {
    this.overlayVisibleController.updateDisplay();
  }

  setVisible(visible: boolean): void {
    if (visible) this.gui.show();
    else this.gui.hide();
  }

  isVisible(): boolean {
    return !this.gui._hidden;
  }

  dispose(): void {
    this.gui.destroy();
  }
}
