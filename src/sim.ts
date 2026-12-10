import * as THREE from 'three';
import { GPUComputationRenderer, type Variable } from 'three/examples/jsm/misc/GPUComputationRenderer.js';
import type { FiberDataTextures } from './analysis';
import type { RibbonConfig } from './config';
import simVelShader from './shaders/simVel.glsl?raw';
import simDispShader from './shaders/simDisp.glsl?raw';
import cohesionVertShader from './shaders/cohesionVert.glsl?raw';
import cohesionFragShader from './shaders/cohesionFrag.glsl?raw';

export interface CursorSimState {
  prevX: number;
  prevY: number;
  currX: number;
  currY: number;
  velX: number;
  velY: number;
  speed: number;
}

export class FiberSimulation {
  private renderer: THREE.WebGLRenderer;
  private gpuCompute: GPUComputationRenderer;
  private velVar: Variable;
  private dispVar: Variable;
  private time = 0;

  // Low-res velocity grid (128 x 43) for COHESION
  private gridTarget: THREE.WebGLRenderTarget;
  private gridScene: THREE.Scene;
  private gridCamera: THREE.OrthographicCamera;
  private gridGeo: THREE.BufferGeometry;
  private gridMat: THREE.ShaderMaterial;
  private gridPoints: THREE.Points;

  // 64x64 settle probe render target
  private probeTarget: THREE.WebGLRenderTarget;
  private probeScene: THREE.Scene;
  private probeCamera: THREE.OrthographicCamera;
  private probeGeo: THREE.PlaneGeometry;
  private probeMat: THREE.ShaderMaterial;
  private probeEncodeRgb: boolean;
  private probeBuffer: Float32Array | Uint8Array;
  private probeSeed = 0;
  private isDisposed = false;

  constructor(
    renderer: THREE.WebGLRenderer,
    dataTex: FiberDataTextures,
    imageAspect: number,
    config: RibbonConfig,
    simType: THREE.TextureDataType
  ) {
    this.renderer = renderer;
    const size = dataTex.texSize;
    this.gpuCompute = new GPUComputationRenderer(size, size, renderer);
    this.gpuCompute.setDataType(simType);

    const initDisp = this.gpuCompute.createTexture();
    const initVel = this.gpuCompute.createTexture();

    this.velVar = this.gpuCompute.addVariable('textureVel', simVelShader, initVel);
    this.dispVar = this.gpuCompute.addVariable('textureDisp', simDispShader, initDisp);

    this.gpuCompute.setVariableDependencies(this.velVar, [this.velVar, this.dispVar]);
    this.gpuCompute.setVariableDependencies(this.dispVar, [this.velVar, this.dispVar]);

    // Determine linear-filterable float type for the cohesion grid
    const gl = renderer.getContext() as WebGL2RenderingContext;
    const floatLinear = gl.getExtension('OES_texture_float_linear') !== null;
    const gridType =
      simType === THREE.FloatType && floatLinear ? THREE.FloatType : THREE.HalfFloatType;

    this.gridTarget = new THREE.WebGLRenderTarget(128, 43, {
      type: gridType,
      format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      wrapS: THREE.ClampToEdgeWrapping,
      wrapT: THREE.ClampToEdgeWrapping,
      depthBuffer: false,
      stencilBuffer: false,
    });

    this.gridScene = new THREE.Scene();
    this.gridCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

    this.gridGeo = new THREE.BufferGeometry();
    this.gridGeo.setAttribute(
      'position',
      new THREE.BufferAttribute(new Float32Array(dataTex.cohesionCount * 3), 3)
    );
    this.gridMat = new THREE.ShaderMaterial({
      vertexShader: cohesionVertShader,
      fragmentShader: cohesionFragShader,
      uniforms: {
        uHomeTex: { value: dataTex.homeTex },
        uDispTex: { value: initDisp },
        uVelTex: { value: initVel },
        uTexSize: { value: dataTex.texSize },
        uCount: { value: dataTex.cohesionCount },
        uAspect: { value: imageAspect },
      },
      transparent: true,
      depthTest: false,
      depthWrite: false,
      blending: THREE.CustomBlending,
      blendEquation: THREE.AddEquation,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneFactor,
    });

    this.gridPoints = new THREE.Points(this.gridGeo, this.gridMat);
    this.gridPoints.frustumCulled = false;
    this.gridScene.add(this.gridPoints);

    const vu = this.velVar.material.uniforms;
    vu.uHomeTex = { value: dataTex.homeTex };
    vu.uRandTex = { value: dataTex.randTex };
    vu.uVelGrid = { value: this.gridTarget.texture };
    vu.uCursorPrev = { value: new THREE.Vector2(99, 99) };
    vu.uCursorCurr = { value: new THREE.Vector2(99, 99) };
    vu.uCursorVel = { value: new THREE.Vector2(0, 0) };
    vu.uCursorSpeed = { value: 0 };
    vu.uDt = { value: 1 / 60 };
    vu.uTime = { value: 0 };
    vu.uAspect = { value: imageAspect };

    vu.uR = { value: config.R };
    vu.uDrag = { value: config.DRAG };
    vu.uSwirl = { value: config.SWIRL };
    vu.uPush = { value: config.PUSH };
    vu.uTurb = { value: config.TURB };
    vu.uZKick = { value: config.ZKICK };
    vu.uCohesion = { value: config.COHESION };
    vu.uKSilk = { value: config.K_SILK };
    vu.uDampSilk = { value: config.DAMP_SILK };
    vu.uKHair = { value: config.K_HAIR };
    vu.uDampHair = { value: config.DAMP_HAIR };
    vu.uKBead = { value: config.K_BEAD };
    vu.uDampBead = { value: config.DAMP_BEAD };
    vu.uKDust = { value: config.K_DUST };
    vu.uDampDust = { value: config.DAMP_DUST };
    vu.uDustReturnCurl = { value: config.DUST_RETURN_CURL };
    vu.uMaxDisp = { value: config.MAX_DISP };
    vu.uMaxDispZ = { value: config.MAX_DISP_Z };

    const du = this.dispVar.material.uniforms;
    du.uDt = { value: 1 / 60 };
    du.uMaxDisp = { value: config.MAX_DISP };
    du.uMaxDispZ = { value: config.MAX_DISP_Z };

    const err = this.gpuCompute.init();
    if (err !== null) {
      throw new Error(`GPUComputationRenderer init failed: ${err}`);
    }

    // Initialize 64x64 settle probe
    this.probeEncodeRgb = simType !== THREE.FloatType;
    this.probeTarget = new THREE.WebGLRenderTarget(64, 64, {
      type: this.probeEncodeRgb ? THREE.UnsignedByteType : THREE.FloatType,
      format: THREE.RGBAFormat,
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      wrapS: THREE.ClampToEdgeWrapping,
      wrapT: THREE.ClampToEdgeWrapping,
      depthBuffer: false,
      stencilBuffer: false,
    });
    this.probeBuffer = this.probeEncodeRgb
      ? new Uint8Array(64 * 64 * 4)
      : new Float32Array(64 * 64 * 4);

    this.probeScene = new THREE.Scene();
    this.probeCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.probeGeo = new THREE.PlaneGeometry(2, 2);
    this.probeMat = new THREE.ShaderMaterial({
      uniforms: {
        uDispTex: { value: initDisp },
        uVelTex: { value: initVel },
        uSeed: { value: 0 },
        uEncodeRgb: { value: this.probeEncodeRgb ? 1.0 : 0.0 },
      },
      vertexShader: /* glsl */ `
        void main() {
          gl_Position = vec4(position.xy, 0.0, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D uDispTex;
        uniform sampler2D uVelTex;
        uniform float uSeed;
        uniform float uEncodeRgb;

        vec2 hash22(vec2 p) {
          vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
          p3 += dot(p3, p3.yzx + 33.33);
          return fract((p3.xx + p3.yz) * p3.zy);
        }

        void main() {
          vec2 cell = floor(gl_FragCoord.xy);
          vec2 jitter = hash22(cell + uSeed);
          vec2 uv = fract((cell + jitter) / 64.0);
          vec3 disp = texture2D(uDispTex, uv).xyz;
          vec3 vel = texture2D(uVelTex, uv).xyz;
          float val = length(disp) + 0.1 * length(vel);
          if (uEncodeRgb > 0.5) {
            float norm = clamp(val / 4.0, 0.0, 1.0);
            float v24 = floor(norm * 16777215.0 + 0.5);
            float r = floor(v24 / 65536.0);
            float g = floor(mod(v24, 65536.0) / 256.0);
            float b = mod(v24, 256.0);
            gl_FragColor = vec4(r / 255.0, g / 255.0, b / 255.0, 1.0);
          } else {
            gl_FragColor = vec4(val, 0.0, 0.0, 1.0);
          }
        }
      `,
      depthTest: false,
      depthWrite: false,
    });
    const probeMesh = new THREE.Mesh(this.probeGeo, this.probeMat);
    probeMesh.frustumCulled = false;
    this.probeScene.add(probeMesh);
  }

  private renderCohesionGrid(): void {
    const gu = this.gridMat.uniforms;
    gu.uDispTex.value = this.getDispTexture();
    gu.uVelTex.value = this.getVelTexture();

    const prevTarget = this.renderer.getRenderTarget();
    const prevAutoClear = this.renderer.autoClear;
    const prevClearColor = new THREE.Color();
    this.renderer.getClearColor(prevClearColor);
    const prevClearAlpha = this.renderer.getClearAlpha();

    this.renderer.setRenderTarget(this.gridTarget);
    this.renderer.autoClear = false;
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.clear(true, false, false);
    this.renderer.render(this.gridScene, this.gridCamera);

    this.renderer.setClearColor(prevClearColor, prevClearAlpha);
    this.renderer.autoClear = prevAutoClear;
    this.renderer.setRenderTarget(prevTarget);
  }

  step(frameDelta: number, cursor: CursorSimState, config: RibbonConfig): void {
    const dt = Math.min(frameDelta, 1 / 30);
    if (dt <= 0) return;

    this.time += dt;

    if (config.COHESION > 0) {
      this.renderCohesionGrid();
    }

    const vu = this.velVar.material.uniforms;
    vu.uCursorPrev.value.set(cursor.prevX, cursor.prevY);
    vu.uCursorCurr.value.set(cursor.currX, cursor.currY);
    vu.uCursorVel.value.set(cursor.velX, cursor.velY);
    vu.uCursorSpeed.value = cursor.speed;
    vu.uDt.value = dt;
    vu.uTime.value = this.time;

    vu.uR.value = config.R;
    vu.uDrag.value = config.DRAG;
    vu.uSwirl.value = config.SWIRL;
    vu.uPush.value = config.PUSH;
    vu.uTurb.value = config.TURB;
    vu.uZKick.value = config.ZKICK;
    vu.uCohesion.value = config.COHESION;
    vu.uKSilk.value = config.K_SILK;
    vu.uDampSilk.value = config.DAMP_SILK;
    vu.uKHair.value = config.K_HAIR;
    vu.uDampHair.value = config.DAMP_HAIR;
    vu.uKBead.value = config.K_BEAD;
    vu.uDampBead.value = config.DAMP_BEAD;
    vu.uKDust.value = config.K_DUST;
    vu.uDampDust.value = config.DAMP_DUST;
    vu.uDustReturnCurl.value = config.DUST_RETURN_CURL;
    vu.uMaxDisp.value = config.MAX_DISP;
    vu.uMaxDispZ.value = config.MAX_DISP_Z;

    const du = this.dispVar.material.uniforms;
    du.uDt.value = dt;
    du.uMaxDisp.value = config.MAX_DISP;
    du.uMaxDispZ.value = config.MAX_DISP_Z;

    this.gpuCompute.compute();
  }

  getDispTexture(): THREE.Texture {
    return this.gpuCompute.getCurrentRenderTarget(this.dispVar).texture;
  }

  getVelTexture(): THREE.Texture {
    return this.gpuCompute.getCurrentRenderTarget(this.velVar).texture;
  }

  async sampleProbeMax(): Promise<number> {
    if (this.isDisposed) return 0;
    this.probeSeed = (this.probeSeed + 1.37) % 1000;
    const pu = this.probeMat.uniforms;
    pu.uDispTex.value = this.getDispTexture();
    pu.uVelTex.value = this.getVelTexture();
    pu.uSeed.value = this.probeSeed;

    const prevTarget = this.renderer.getRenderTarget();
    const prevAutoClear = this.renderer.autoClear;
    this.renderer.setRenderTarget(this.probeTarget);
    this.renderer.autoClear = false;
    this.renderer.render(this.probeScene, this.probeCamera);
    this.renderer.autoClear = prevAutoClear;
    this.renderer.setRenderTarget(prevTarget);

    const rendererAny = this.renderer as THREE.WebGLRenderer & {
      readRenderTargetPixelsAsync?: (
        rt: THREE.WebGLRenderTarget,
        x: number,
        y: number,
        w: number,
        h: number,
        buffer: THREE.TypedArray
      ) => Promise<THREE.TypedArray>;
    };

    if (typeof rendererAny.readRenderTargetPixelsAsync === 'function') {
      await rendererAny.readRenderTargetPixelsAsync(
        this.probeTarget,
        0,
        0,
        64,
        64,
        this.probeBuffer
      );
    } else {
      this.renderer.readRenderTargetPixels(
        this.probeTarget,
        0,
        0,
        64,
        64,
        this.probeBuffer
      );
    }
    const buf = this.probeBuffer;

    if (this.isDisposed) return 0;

    let maxVal = 0;
    if (this.probeEncodeRgb) {
      for (let i = 0; i < buf.length; i += 4) {
        const v24 = buf[i] * 65536 + buf[i + 1] * 256 + buf[i + 2];
        const val = (v24 / 16777215) * 4.0;
        if (val > maxVal) maxVal = val;
      }
    } else {
      for (let i = 0; i < buf.length; i += 4) {
        const val = buf[i];
        if (val > maxVal) maxVal = val;
      }
    }
    return maxVal;
  }

  dispose(): void {
    this.isDisposed = true;
    this.probeGeo.dispose();
    this.probeMat.dispose();
    this.probeTarget.dispose();
    this.gridGeo.dispose();
    this.gridMat.dispose();
    this.gridTarget.dispose();
    this.gpuCompute.dispose();
  }
}
