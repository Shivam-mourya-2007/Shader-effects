import * as THREE from 'three';
import type { FiberDataTextures } from './analysis';
import {
  LAYER_NAMES,
  LAYER_TYPE_ID,
  type LayerName,
  type RibbonConfig,
  type SoloLayerOption,
} from './config';
import fiberVertShader from './shaders/fiberVert.glsl?raw';
import fiberFragShader from './shaders/fiberFrag.glsl?raw';

export interface PlacementMetrics {
  viewportWidth: number;
  viewportHeight: number;
  visW: number;
  visH: number;
  camZ: number;
  planeWidthPx: number;
  planeHeightPx: number;
  planeLeftPx: number;
  planeTopPx: number;
}

export function computePlacement(
  viewportWidth: number,
  viewportHeight: number,
  imageAspect: number,
  fovDeg = 28
): PlacementMetrics {
  const safeW = Math.max(1, viewportWidth);
  const safeH = Math.max(1, viewportHeight);
  const viewAspect = safeW / safeH;

  const isPortraitPhone = viewAspect < 1.0 || safeW < 700;
  const widthFrac = isPortraitPhone && viewAspect < 1.0 ? 0.98 : 0.94;
  const heightCap = 0.70;

  const visHFromWidth = 1.0 / (widthFrac * viewAspect);
  const visHFromHeight = 1.0 / (heightCap * imageAspect);
  const visH = Math.max(visHFromWidth, visHFromHeight);
  const visW = visH * viewAspect;

  const fovRad = THREE.MathUtils.degToRad(fovDeg);
  const camZ = visH / (2 * Math.tan(fovRad * 0.5));

  const planeHeightPx = ((1.0 / imageAspect) / visH) * safeH;
  const planeWidthPx = planeHeightPx * imageAspect;
  const planeLeftPx = (safeW - planeWidthPx) * 0.5;
  const planeTopPx = (safeH - planeHeightPx) * 0.5;

  return {
    viewportWidth: safeW,
    viewportHeight: safeH,
    visW,
    visH,
    camZ,
    planeWidthPx,
    planeHeightPx,
    planeLeftPx,
    planeTopPx,
  };
}

interface LayerMeshEntry {
  name: LayerName;
  geometry: THREE.InstancedBufferGeometry;
  material: THREE.ShaderMaterial;
  mesh: THREE.Mesh;
}

export class FiberRenderer {
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  private baseQuad: THREE.PlaneGeometry;
  private layers: LayerMeshEntry[] = [];
  private placement: PlacementMetrics;
  private targetCamX = 0;
  private targetCamY = 0;

  constructor(
    dataTex: FiberDataTextures,
    imageAspect: number,
    config: RibbonConfig,
    viewportWidth: number,
    viewportHeight: number
  ) {
    this.scene = new THREE.Scene();
    this.placement = computePlacement(viewportWidth, viewportHeight, imageAspect, 28);

    this.camera = new THREE.PerspectiveCamera(
      28,
      this.placement.viewportWidth / this.placement.viewportHeight,
      0.05,
      20
    );
    this.camera.position.set(0, 0, this.placement.camZ);

    this.baseQuad = new THREE.PlaneGeometry(1, 1);

    // Draw order: FILL, SILK, DUST, HAIR, BEAD
    for (let i = 0; i < LAYER_NAMES.length; i++) {
      const name = LAYER_NAMES[i];
      const range = dataTex.ranges[name];
      const typeId = LAYER_TYPE_ID[name];

      const geometry = new THREE.InstancedBufferGeometry();
      geometry.index = this.baseQuad.index;
      geometry.attributes.position = this.baseQuad.attributes.position;
      geometry.instanceCount = range.count;
      geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 2.0);

      const material = new THREE.ShaderMaterial({
        vertexShader: fiberVertShader,
        fragmentShader: fiberFragShader,
        uniforms: {
          uHomeTex: { value: dataTex.homeTex },
          uAttrTex: { value: dataTex.attrTex },
          uColorTex: { value: dataTex.colorTex },
          uDispTex: { value: null },
          uVelTex: { value: null },
          uTexSize: { value: dataTex.texSize },
          uOffset: { value: range.offset },
          uCount: { value: range.count },
          uType: { value: typeId },
          uResolution: { value: new THREE.Vector2(viewportWidth, viewportHeight) },

          uFiberLengthScale: { value: config.FIBER_LENGTH_SCALE },
          uFiberWidth: { value: config.FIBER_WIDTH },
          uHairLengthScale: { value: config.HAIR_LENGTH_SCALE },
          uBeadSizeScale: { value: config.BEAD_SIZE_SCALE },
          uDustSizeScale: { value: config.DUST_SIZE_SCALE },

          uBrightness: { value: config.BRIGHTNESS },
          uExposure: { value: config.EXPOSURE },
          uGamma: { value: config.GAMMA },
          uContrast: { value: config.CONTRAST },
          uSparkle: { value: config.SPARKLE },
          uPointerNdc: { value: new THREE.Vector2(0, 0) },

          uOpacityFill: { value: config.OPACITY_FILL },
          uOpacitySilk: { value: config.OPACITY_SILK },
          uOpacityHair: { value: config.OPACITY_HAIR },
          uOpacityBead: { value: config.OPACITY_BEAD },
          uOpacityDust: { value: config.OPACITY_DUST },
        },
        transparent: true,
        depthTest: false,
        depthWrite: false,
        blending:
          config.BLEND_MODE === 'additive' ? THREE.AdditiveBlending : THREE.NormalBlending,
      });

      const mesh = new THREE.Mesh(geometry, material);
      mesh.frustumCulled = false;
      mesh.renderOrder = i;
      this.scene.add(mesh);

      this.layers.push({ name, geometry, material, mesh });
    }
  }

  updateDataTextures(dataTex: FiberDataTextures): void {
    for (const entry of this.layers) {
      const range = dataTex.ranges[entry.name];
      const u = entry.material.uniforms;
      u.uHomeTex.value = dataTex.homeTex;
      u.uAttrTex.value = dataTex.attrTex;
      u.uColorTex.value = dataTex.colorTex;
      u.uTexSize.value = dataTex.texSize;
      u.uOffset.value = range.offset;
      u.uCount.value = range.count;
      entry.geometry.instanceCount = range.count;
    }
  }

  setLayerVisibility(visibility: Record<LayerName, boolean>, solo: SoloLayerOption): void {
    for (const entry of this.layers) {
      entry.mesh.visible =
        solo === 'all' ? visibility[entry.name] : entry.name === solo;
    }
  }

  resize(viewportWidth: number, viewportHeight: number, imageAspect: number): PlacementMetrics {
    this.placement = computePlacement(viewportWidth, viewportHeight, imageAspect, 28);
    this.camera.aspect = this.placement.viewportWidth / this.placement.viewportHeight;
    this.camera.position.z = this.placement.camZ;
    this.camera.updateProjectionMatrix();
    for (const entry of this.layers) {
      entry.material.uniforms.uResolution.value.set(
        this.placement.viewportWidth,
        this.placement.viewportHeight
      );
    }
    return this.placement;
  }

  getPlacement(): PlacementMetrics {
    return this.placement;
  }

  setPointerNdc(ndcX: number, ndcY: number, config: RibbonConfig): void {
    this.targetCamX = ndcX * config.PARALLAX;
    this.targetCamY = ndcY * config.PARALLAX;
    for (const entry of this.layers) {
      entry.material.uniforms.uPointerNdc.value.set(ndcX, ndcY);
    }
  }

  render(
    renderer: THREE.WebGLRenderer,
    dispTex: THREE.Texture,
    velTex: THREE.Texture,
    config: RibbonConfig
  ): void {
    const targetBlending =
      config.BLEND_MODE === 'additive' ? THREE.AdditiveBlending : THREE.NormalBlending;

    for (const entry of this.layers) {
      const u = entry.material.uniforms;
      u.uDispTex.value = dispTex;
      u.uVelTex.value = velTex;

      u.uFiberLengthScale.value = config.FIBER_LENGTH_SCALE;
      u.uFiberWidth.value = config.FIBER_WIDTH;
      u.uHairLengthScale.value = config.HAIR_LENGTH_SCALE;
      u.uBeadSizeScale.value = config.BEAD_SIZE_SCALE;
      u.uDustSizeScale.value = config.DUST_SIZE_SCALE;

      u.uBrightness.value = config.BRIGHTNESS;
      u.uExposure.value = config.EXPOSURE;
      u.uGamma.value = config.GAMMA;
      u.uContrast.value = config.CONTRAST;
      u.uSparkle.value = config.SPARKLE;

      u.uOpacityFill.value = config.OPACITY_FILL;
      u.uOpacitySilk.value = config.OPACITY_SILK;
      u.uOpacityHair.value = config.OPACITY_HAIR;
      u.uOpacityBead.value = config.OPACITY_BEAD;
      u.uOpacityDust.value = config.OPACITY_DUST;

      if (entry.material.blending !== targetBlending) {
        entry.material.blending = targetBlending;
        entry.material.needsUpdate = true;
      }
    }

    // Smooth camera parallax lerp
    this.camera.position.x += (this.targetCamX - this.camera.position.x) * 0.1;
    this.camera.position.y += (this.targetCamY - this.camera.position.y) * 0.1;
    this.camera.lookAt(0, 0, 0);

    renderer.render(this.scene, this.camera);
  }

  dispose(): void {
    this.baseQuad.dispose();
    for (const entry of this.layers) {
      entry.geometry.dispose();
      entry.material.dispose();
    }
    this.layers.length = 0;
  }
}
