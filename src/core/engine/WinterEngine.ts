import * as THREE from 'three';
import { SETTINGS_DEFAULT, SKY_SYSTEM, LIGHT_SYSTEM } from '../../content/constants';
import { GameSettings } from '../../types/StateTypes';
import { InputManager } from './InputManager';
import { CameraSystem } from '../../systems/CameraSystem';
import { LightSystem } from '../../systems/LightSystem';
import { WindSystem } from '../../systems/WindSystem';
import { WeatherSystem } from '../../systems/WeatherSystem';
import { FogSystem } from '../../systems/FogSystem';
import { WaterSystem } from '../../systems/WaterSystem';
import { PerformanceMonitor } from '../../systems/PerformanceMonitor';
import { AssetPreloader } from '../../systems/AssetPreloader';
import { SkySystem } from '../../systems/SkySystem';
import { EnvironmentManager } from '../../systems/EnvironmentManager';
import { GroundSystem } from '../../systems/GroundSystem';
import { SystemRegistry } from '../../systems/SystemRegistry';
import { GEOMETRY, MATERIALS } from '../../utils/assets';
import { System, SystemID } from '../../systems/System';
import { GroundType, EnvironmentConfig, EnvironmentOverride } from '../../core/engine/EnvironmentalTypes';
import { ChunkManager } from '../world/ChunkManager';
import { clearEffects } from '../../systems/EffectManager';
import { checkIsMobileDevice } from '../../utils/device';
import { EnemyManager } from '../../entities/enemies/EnemyManager';

// Module-level scratchpads for Zero-GC operations
const _traverseStack: THREE.Object3D[] = [];

// Pre-allocated instances for Zero-GC render loop to prevent V8 polymorphic deoptimization.
const _fallbackContext = {
    scene: null as any,
    state: { hitStopTime: 0 },
    playerPos: new THREE.Vector3(0, 0, 0),
    dynamicLights: []
};
const _screenQuadCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

export type { GameSettings };

/**
 * The Engine class acts as the central hub for the 3D environment.
 * Heavily optimized for high performance, GPU fill-rate protection, and Zero-GC.
 */
export class WinterEngine {
    private static instance: WinterEngine | null = null;

    // Accepts initial settings to prevent double WebGL context creation on boot
    public static getInstance(initialSettings?: Partial<GameSettings>): WinterEngine {
        if (!this.instance) this.instance = new WinterEngine(initialSettings);
        return this.instance;
    }

    // Max safe shadows & visible lights determined by hardware capabilities
    public maxSafeShadows: number = 0;
    public maxVisibleLights: number = 0;

    // Core Systems
    public scene: THREE.Scene;
    public camera: CameraSystem;
    public renderer!: THREE.WebGLRenderer;
    public input: InputManager;

    // Environmental Systems (Persistent across scenes)
    public environmentManager: EnvironmentManager;

    private sceneStack: THREE.Scene[] = [];
    public settings: GameSettings;

    // Lifecycle & Timing
    private lastTime: number = 0;
    private requestID: number | null = null;
    private isRunning: boolean = false;
    private container: HTMLElement | null = null;
    public depthTexture: THREE.DepthTexture | null = null;
    private renderTarget: THREE.WebGLRenderTarget | null = null;
    private screenQuad: THREE.Mesh | null = null;

    // On-demand GPU Depth-Aware Bokeh / DoF + Bloom pass for Cutscenes (0 cost during normal gameplay)
    private _poiFocusAmount: number = 0;
    private _poiFocusDistance: number = 0; // 0 = auto-track camera.position.distanceTo(camera.lookAtTarget)
    private _poiFocusRange: number = 0;    // 0 = auto-scale with focus distance
    // On-demand 1/4-res Dual-Kawase GPU screen blur (0 overhead when blur === 0!)
    private _targetScreenBlur: number = 0;
    private _currentScreenBlur: number = 0;
    private _blurTargetA: THREE.WebGLRenderTarget | null = null;
    private _blurTargetB: THREE.WebGLRenderTarget | null = null;
    private _blurQuad: THREE.Mesh | null = null;
    private _blurMaterial: THREE.ShaderMaterial | null = null;

    private _poiTarget: THREE.WebGLRenderTarget | null = null;
    private _poiQuad: THREE.Mesh | null = null;
    private _poiResizeScratch = new THREE.Vector2();
    private _poiUniforms: {
        tDiffuse: { value: THREE.Texture | null };
        tDepth: { value: THREE.DepthTexture | null };
        uFocus: { value: number };
        uFocusDistance: { value: number };
        uFocusRange: { value: number };
        uCameraNear: { value: number };
        uCameraFar: { value: number };
        uResolution: { value: THREE.Vector2 };
    } | null = null;

    // --- FIXED-STEP ACCUMULATOR ---
    /** 60Hz Physics/Logic target in seconds */
    public static readonly FIXED_DELTA = 1 / 60;
    /** Max simulation steps per frame to prevent "Spiral of Death" on lag spikes */
    private static readonly MAX_STEPS = 8;
    private _accumulator: number = 0;

    /** Engine's global visual clock (Milliseconds). Always ticks regardless of pause state. */
    public renderTime: number = 0;
    /** Engine's simulation clock (Milliseconds). Freezes during soft pause or cinematics. */
    public simTime: number = 0;

    // Callbacks
    public onUpdate: ((dt: number, simTime: number, renderTime: number) => void) | null = null;
    public onPreRender: (() => void) | null = null;
    public onRenderOverride: (() => void) | null = null;
    public onRender: (() => void) | null = null; // Legacy alias for onPreRender

    /**
     * Resets the engine context and timing to prevent 'state leakage' between the Camp
     * and high-action Gameplay Sessions. Essential for Zero-GC shader synchronization.
     */
    public clearUpdateContext() {
        this.onUpdateContext = null;
        this.onPreRender = null;
        this.onRenderOverride = null;
        this.onRender = null;
        this.lastTime = performance.now();
        this._accumulator = 0;
        // Keep renderTime strictly monotonic so persistent systems (WaterSystem, WindSystem, HudSystem) never freeze!
        this.simTime = 0;
        this.isSimulationPaused = false;
        this.isRenderingPaused = false;
        this._poiFocusAmount = 0;
        if (this._poiUniforms) this._poiUniforms.uFocus.value = 0;
    }

    // Hard Paused turns off everything (even environment):
    public isRenderingPaused: boolean = false;
    public isSimulationPaused: boolean = false;

    public onUpdateContext: any = null;
    public screenWidth: number = window.innerWidth;
    public screenHeight: number = window.innerHeight;
    public frameCount: number = 0;

    // Cached Sets for O(1) Zero-GC lookups during cleanup
    private sharedGeoSet: Set<any> | null = null;
    private sharedMatSet: Set<any> | null = null;

    // --- HYBRID SYSTEM REGISTRY (Zero-GC) ---
    public readonly systems = new SystemRegistry();
    private _tickableSystems: System[] = []; // Sub-list of systems that implement update()
    private _preallocatedSystemItems = Array.from(
        { length: SystemID.COUNT },
        () => ({ systemId: SystemID.NONE, enabled: false, persistent: false })
    );
    private _cachedSystemsList: { systemId: SystemID; enabled: boolean; persistent: boolean }[] = [];

    // --- CACHED SCENE REFERENCES ---
    private _cachedSkyLight: THREE.DirectionalLight | null = null;
    private _cachedGround: THREE.Mesh | null = null;

    constructor(initialSettings?: Partial<GameSettings>) {
        this.settings = { ...SETTINGS_DEFAULT, ...initialSettings };
        if (checkIsMobileDevice()) {
            this.settings.volumetricFog = false;
        }
        this.scene = new THREE.Scene();

        this.initRenderer();

        this.input = new InputManager();
        this.input.enable();

        this.camera = new CameraSystem();
        const lightSystem = new LightSystem(this.scene, this.maxVisibleLights, this.maxSafeShadows);
        const windSystem = new WindSystem();
        const weatherSystem = new WeatherSystem(this.scene, windSystem, this.camera.threeCamera);
        const fogSystem = new FogSystem(this.scene, windSystem, this.camera.threeCamera);
        const waterSystem = new WaterSystem(this.scene);
        const skySystem = new SkySystem();
        const groundSystem = new GroundSystem();

        // Wire GroundSystem into WaterSystem so each addWaterBody auto-registers its spatial
        // zone in GroundSystem — enabling the buoyancy proximity gate without extra plumbing.
        waterSystem.setGroundRef(groundSystem);

        // 3. Environment Orchestrator (The Master Sync System)
        this.environmentManager = new EnvironmentManager(
            skySystem, fogSystem, weatherSystem, waterSystem, lightSystem, windSystem, groundSystem
        );

        // --- GATE SYSTEMS TO VARIABLE STEP (Visual Smoothness) ---
        windSystem.isFixedStep = false;
        weatherSystem.isFixedStep = false;
        waterSystem.isFixedStep = false;

        (window as any).WinterEngineInstance = this;

        // Camera is updated explicitly right before render in animate() — register non-tickable to avoid double update!
        this.registerSystem(SystemID.CAMERA, this.camera, false);
        this.registerSystem(SystemID.INPUT, this.input);
        this.registerSystem(SystemID.SKY, skySystem, false);
        this.registerSystem(SystemID.WIND, windSystem, false);
        this.registerSystem(SystemID.GROUND, groundSystem, false);
        this.registerSystem(SystemID.WATER, waterSystem, false);
        this.registerSystem(SystemID.WEATHER, weatherSystem, false);
        this.registerSystem(SystemID.FOG, fogSystem, false);
        this.registerSystem(SystemID.LIGHT, lightSystem, false);
        this.registerSystem(SystemID.ENVIRONMENT_MANAGER, this.environmentManager);

        // Perform init logic once system is assigned a property
        skySystem.init();

        // Register the singleton monitor as a passive system
        this.registerSystem(SystemID.PERFORMANCE_MONITOR, PerformanceMonitor.getInstance());

        // Register the AssetPreloader as a passive system
        this.registerSystem(SystemID.ASSET_PRELOADER, AssetPreloader);

        window.addEventListener('resize', this.handleResize);
    }

    private warmupPoiPostPass() {
        try {
            this.ensurePoiPostPass();
            if (this._poiTarget && this._poiQuad && this._poiUniforms) {
                const dbSize = this.renderer.getDrawingBufferSize(this._poiResizeScratch);
                const tw = Math.max(2, Math.floor(dbSize.x));
                const th = Math.max(2, Math.floor(dbSize.y));
                if (this._poiTarget.width !== tw || this._poiTarget.height !== th) {
                    this._poiTarget.setSize(tw, th);
                    this._poiUniforms.uResolution.value.set(tw, th);
                }
                // Warm up both the FBO allocation and the _screenQuadCamera blit shader so first POI/Dialogue never stutters
                const prevFocus = this._poiUniforms.uFocus.value;
                this._poiUniforms.uFocus.value = 0.5;
                this.renderer.setRenderTarget(this._poiTarget);
                this.renderer.clear();
                this.renderer.setRenderTarget(null);
                this.renderer.render(this._poiQuad as any, _screenQuadCamera);
                this._poiUniforms.uFocus.value = prevFocus;
            }
        } catch {
            // Safe fallback if headless/uninitialized
        }
    }

    private _setHardwareLimits() {
        const maxTextures = this.renderer.capabilities.maxTextures;

        // Reserve slots for PBR, Water, EnvMaps, etc.
        const safeShadowLimit = Math.max(0, maxTextures - 12);
        this.maxSafeShadows = Math.min(LIGHT_SYSTEM.MAX_SHADOW_CASTING_LIGHTS, safeShadowLimit);

        // Keep engine bounds 1:1 synchronized with LightSystem & AssetPreloader shader cache keys
        this.maxVisibleLights = LIGHT_SYSTEM.MAX_VISIBLE_LIGHTS;

        console.log(`[WinterEngine] GPU MaxTextures: ${maxTextures}. Max Visible Lights: ${this.maxVisibleLights}. Max Allowed Shadows: ${this.maxSafeShadows}`);
    }

    /**
     * Initializes the WebGLRenderer with high-performance parameters.
     */
    private initRenderer() {
        const isMobile = checkIsMobileDevice();
        const canvas = document.createElement('canvas');
        let gl: WebGL2RenderingContext | WebGLRenderingContext | null = null;

        const wantAA = !isMobile && (this.settings.antialias !== false);

        // 1. Try WebGL2 with compatible parameters
        try {
            gl = canvas.getContext('webgl2', {
                alpha: true,
                depth: true,
                stencil: false,
                antialias: wantAA,
                powerPreference: 'high-performance',
                preserveDrawingBuffer: false
            }) as WebGL2RenderingContext | null;
        } catch (e) {
            console.warn('[WinterEngine] WebGL2 context with attributes failed:', e);
        }

        // 2. Try WebGL2 basic
        if (!gl) {
            try {
                gl = canvas.getContext('webgl2') as WebGL2RenderingContext | null;
            } catch (e) {
                console.warn('[WinterEngine] WebGL2 basic context failed:', e);
            }
        }

        // 3. Fallback to WebGL1 (webgl / experimental-webgl)
        if (!gl) {
            try {
                gl = (canvas.getContext('webgl') || canvas.getContext('experimental-webgl')) as WebGLRenderingContext | null;
            } catch (e) {
                console.warn('[WinterEngine] WebGL1 context failed:', e);
            }
        }

        if (!gl) {
            throw new Error('WebGL is not supported or disabled on this device/browser.');
        }

        const rendererInstance = new THREE.WebGLRenderer({
            canvas,
            context: gl,
            antialias: wantAA,
            alpha: true,
            depth: true
        });

        this.renderer = rendererInstance;
        this._setHardwareLimits();

        // Strictly respect graphical settings with mobile DPR capping (Max 1.0 on mobile)
        const rawRatio = this.settings.pixelRatio || 1;
        const targetDpr = isMobile ? Math.min(1.0, rawRatio) : rawRatio;

        this.renderer.setPixelRatio(targetDpr);
        this.renderer.setSize(window.innerWidth, window.innerHeight);

        this.renderer.shadowMap.enabled = this.settings.shadows && !isMobile;
        this.renderer.shadowMap.type = this.settings.shadowMapType as THREE.ShadowMapType;
        this.renderer.outputColorSpace = THREE.SRGBColorSpace;
        // Dead Nation cinematic lighting: ACES Filmic tone mapping prevents blinding white blowout on snow/fire/flashlight
        this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
        this.renderer.toneMappingExposure = 1.15;

        // Direct hardware-MSAA single-pass rendering:
        // Volumetric fog planes use hardware depthTest: true directly against the backbuffer,
        // avoiding a costly full-screen off-screen FBO + blit pass and preserving full hardware MSAA!
        this.depthTexture = null;
        this.renderTarget = null;
        this.screenQuad = null;

        // The canvas never needs pointer events on any device.
        // All interactions are captured by the GameSessionUI click-catcher overlay,
        // ensuring the HUD and custom cursors remain reachable.
        this.renderer.domElement.style.pointerEvents = 'none';

        this.renderer.domElement.addEventListener('webglcontextlost', (e) => {
            e.preventDefault();
            console.warn('[WinterEngine] WebGL context lost!');
        }, false);

        this.renderer.domElement.addEventListener('webglcontextrestored', () => {
            console.log('[WinterEngine] WebGL context restored!');
            this.recreateRenderer();
        }, false);

        // Vinterdöd Fix: Disable auto-reset to allow accumulation across multiple passes
        // (Volumetric Fog, UI overlays, etc.) in a single engine frame.
        this.renderer.info.autoReset = false;
    }

    public updateSettings(newSettings: Partial<GameSettings>) {
        if (!newSettings) return;
        const needsRecreation = newSettings.antialias !== undefined && newSettings.antialias !== this.settings.antialias;
        this.settings = { ...this.settings, ...newSettings };

        if (needsRecreation) {
            this.recreateRenderer();
        } else {
            this.applySettings();
        }

        // Sync live corpse shadow toggle immediately (zero reload required)
        if (newSettings.corpseShadows !== undefined) {
            EnemyManager.setCorpseShadows(newSettings.corpseShadows !== false);
        }
    }

    private recreateRenderer() {
        const oldDom = this.renderer.domElement;
        const parent = oldDom.parentNode;

        // Prevent GPU memory leaks (VRAM bloat) when changing graphics settings.
        // WebGLRenderer.dispose() does not automatically free manually created FBOs or Geometries.
        if (this.renderTarget) {
            this.renderTarget.dispose();
            this.renderTarget = null;
        }
        if (this.depthTexture) {
            this.depthTexture.dispose();
            this.depthTexture = null;
        }
        if (this.screenQuad) {
            this.screenQuad.geometry.dispose();
            (this.screenQuad.material as THREE.Material).dispose();
            this.screenQuad = null;
        }

        this.renderer.dispose();
        if (parent) parent.removeChild(oldDom);

        this.initRenderer();

        if (parent) parent.appendChild(this.renderer.domElement);
        this.handleResize();
    }

    private applySettings() {
        const isMobile = checkIsMobileDevice();
        const rawRatio = this.settings.pixelRatio || 1;
        const targetDpr = isMobile ? Math.min(1.0, rawRatio) : rawRatio;
        this.renderer.setPixelRatio(targetDpr);

        const shadowsEnabled = this.settings.shadows;
        const shadowType = this.settings.shadowMapType as THREE.ShadowMapType;

        if (this.renderer.shadowMap.enabled !== shadowsEnabled || this.renderer.shadowMap.type !== shadowType) {
            this.renderer.shadowMap.enabled = shadowsEnabled;
            this.renderer.shadowMap.type = shadowType;

            // Force material recompilation for shadows (Zero-GC iterative traversal)
            _traverseStack.length = 0;
            _traverseStack.push(this.scene);

            while (_traverseStack.length > 0) {
                const obj = _traverseStack.pop() as any;

                if (obj.isMesh && obj.material) {
                    if (Array.isArray(obj.material)) {
                        for (let i = 0; i < obj.material.length; i++) {
                            obj.material[i].needsUpdate = true;
                        }
                    } else {
                        obj.material.needsUpdate = true;
                    }
                }

                for (let i = 0; i < obj.children.length; i++) {
                    _traverseStack.push(obj.children[i]);
                }
            }
        }
    }

    public setPoiFocus(amount: number, focusDistance: number = 0, focusRange: number = 0) {
        this._poiFocusAmount = Math.max(0, Math.min(1, amount));
        this._poiFocusDistance = focusDistance;
        this._poiFocusRange = focusRange;
    }

    /**
     * Pre-compiles all scene shaders during sector loading so teleporting to a POI
     * or triggering a cutscene never freezes WebGL.
     * Note: We intentionally keep rendering directly to the MSAA backbuffer during cutscenes
     * (instead of switching to an off-screen WebGLRenderTarget), because switching targets in
     * Three.js toggles TONE_MAPPING / SRGB shader defines and forces synchronous 3-5s shader
     * recompilation whenever a new chunk's materials enter the frustum.
     */
    public precompileSceneForCutscenes() {
        try {
            this.scene.updateMatrixWorld(true);
            this.renderer.compile(this.scene, this.camera.threeCamera);

            // Pre-upload ALL scene VBOs & textures to GPU VRAM during the loading screen
            // so first-time frustum entry (POIs, chests, clues, buffs, weapons) causes 0 ms bufferData/texSubImage2D stalls!
            const savedCullObjs: THREE.Object3D[] = [];
            const savedCullFlags: boolean[] = [];
            const uploadedTextures = new Set<THREE.Texture>();
            const uploadMatTextures = (mat: any) => {
                if (!mat) return;
                const maps = [mat.map, mat.bumpMap, mat.normalMap, mat.emissiveMap, mat.alphaMap, mat.roughnessMap, mat.metalnessMap];
                for (let i = 0; i < maps.length; i++) {
                    const tex = maps[i];
                    if (tex && tex.isTexture && !uploadedTextures.has(tex)) {
                        uploadedTextures.add(tex);
                        this.renderer.initTexture(tex);
                    }
                }
            };

            this.scene.traverse((obj: any) => {
                if (obj.isMesh || obj.isSkinnedMesh || obj.isInstancedMesh || obj.isPoints || obj.isLine) {
                    if (obj.visible) {
                        savedCullObjs.push(obj);
                        savedCullFlags.push(obj.frustumCulled);
                        obj.frustumCulled = false;
                    }
                    if (Array.isArray(obj.material)) {
                        for (let m = 0; m < obj.material.length; m++) uploadMatTextures(obj.material[m]);
                    } else {
                        uploadMatTextures(obj.material);
                    }
                }
            });

            // 1x1 pixel off-impact render forces WebGL to upload all VBOs AND compile shadow-depth shaders (e.g., first rifle shot/muzzle/shell!)
            const prevVp = new THREE.Vector4();
            this.renderer.getViewport(prevVp);
            this.renderer.setViewport(0, 0, 1, 1);
            this.renderer.render(this.scene, this.camera.threeCamera);
            this.renderer.setViewport(prevVp);

            // Also precompile scene shaders for the offscreen Cutscene Bokeh FBO so entering the first
            // cutscene (POI, Collectible, Dialogue, Boss Intro) causes ZERO shader-recompilation stutter!
            this.ensurePoiPostPass();
            if (this._poiTarget) {
                this.renderer.setRenderTarget(this._poiTarget);
                this.renderer.compile(this.scene, this.camera.threeCamera);
                this.renderer.setRenderTarget(null);
            }

            for (let i = 0; i < savedCullObjs.length; i++) {
                savedCullObjs[i].frustumCulled = savedCullFlags[i];
            }
        } catch (e) {
            // Non-fatal
        }
    }

    private ensurePoiPostPass() {
        if (this._poiTarget && this._poiQuad && this._poiUniforms) return;
        const size = this.renderer.getDrawingBufferSize(this._poiResizeScratch);
        const w = Math.max(2, Math.floor(size.x));
        const h = Math.max(2, Math.floor(size.y));

        const depthTex = new THREE.DepthTexture(w, h, THREE.UnsignedIntType);
        depthTex.format = THREE.DepthFormat;
        depthTex.minFilter = THREE.NearestFilter;
        depthTex.magFilter = THREE.NearestFilter;

        this._poiTarget = new THREE.WebGLRenderTarget(w, h, {
            minFilter: THREE.LinearFilter,
            magFilter: THREE.LinearFilter,
            format: THREE.RGBAFormat,
            depthBuffer: true,
            depthTexture: depthTex,
            stencilBuffer: false
        });

        this._poiUniforms = {
            tDiffuse: { value: this._poiTarget.texture },
            tDepth: { value: depthTex },
            uFocus: { value: this._poiFocusAmount },
            uFocusDistance: { value: 12.0 },
            uFocusRange: { value: 4.5 },
            uCameraNear: { value: this.camera?.threeCamera?.near ?? 0.5 },
            uCameraFar: { value: this.camera?.threeCamera?.far ?? 500.0 },
            uResolution: { value: new THREE.Vector2(w, h) }
        };

        const mat = new THREE.ShaderMaterial({
            uniforms: this._poiUniforms,
            depthTest: false,
            depthWrite: false,
            vertexShader: `
                varying vec2 vUv;
                void main() {
                    vUv = uv;
                    gl_Position = vec4(position.xy, 0.0, 1.0);
                }
            `,
            fragmentShader: `
                #include <packing>
                uniform sampler2D tDiffuse;
                uniform sampler2D tDepth;
                uniform float uFocus;
                uniform float uFocusDistance;
                uniform float uFocusRange;
                uniform float uCameraNear;
                uniform float uCameraFar;
                uniform vec2 uResolution;
                varying vec2 vUv;

                float getLinearDepth(vec2 uv) {
                    float z = texture2D(tDepth, uv).x;
                    float viewZ = perspectiveDepthToViewZ(z, uCameraNear, uCameraFar);
                    return -viewZ;
                }

                float getCoC(float depth) {
                    float dist = abs(depth - uFocusDistance);
                    float range = max(0.8, uFocusRange);
                    // Sharp zone around subject, smooth physical falloff into foreground & background bokeh
                    return clamp((dist - range * 0.45) / (range * 1.45), 0.0, 1.0);
                }

                void main() {
                    vec4 centerCol = texture2D(tDiffuse, vUv);
                    if (uFocus <= 0.005) {
                        gl_FragColor = centerCol;
                        #include <tonemapping_fragment>
                        #include <colorspace_fragment>
                        return;
                    }

                    float centerDepth = getLinearDepth(vUv);
                    float centerCoC = getCoC(centerDepth) * uFocus;

                    // 12-tap golden-angle Bokeh disc kernel (smooth circular lens discs + highlight weight)
                    vec2 invRes = 1.0 / uResolution;
                    float maxRadius = (2.5 + centerCoC * 8.5) * uFocus;

                    vec3 colorSum = centerCol.rgb;
                    float weightSum = 1.0;
                    vec3 bloomSum = max(centerCol.rgb - vec3(0.72), vec3(0.0)) * 0.25;

                    vec2 taps[12];
                    taps[0]  = vec2( 0.40,  0.00);
                    taps[1]  = vec2(-0.29,  0.34);
                    taps[2]  = vec2(-0.14, -0.49);
                    taps[3]  = vec2( 0.55,  0.22);
                    taps[4]  = vec2(-0.58,  0.26);
                    taps[5]  = vec2( 0.14, -0.68);
                    taps[6]  = vec2( 0.62,  0.48);
                    taps[7]  = vec2(-0.77, -0.25);
                    taps[8]  = vec2( 0.36, -0.79);
                    taps[9]  = vec2( 0.46,  0.80);
                    taps[10] = vec2(-0.92,  0.33);
                    taps[11] = vec2( 0.72, -0.68);

                    for (int i = 0; i < 12; i++) {
                        vec2 sampleUv = clamp(vUv + taps[i] * invRes * maxRadius, vec2(0.001), vec2(0.999));
                        vec3 sCol = texture2D(tDiffuse, sampleUv).rgb;
                        float sDepth = getLinearDepth(sampleUv);
                        float sCoC = getCoC(sDepth) * uFocus;

                        // Prevent sharp foreground subjects from bleeding into blurred background
                        float bleedGuard = (sDepth < centerDepth - 0.35) ? sCoC : 1.0;
                        // Bright highlights expand into creamy circular bokeh discs
                        float lum = dot(sCol, vec3(0.299, 0.587, 0.114));
                        float bokehHighlight = 1.0 + smoothstep(0.65, 1.35, lum) * 1.45 * centerCoC;
                        float w = max(0.001, bleedGuard * (0.35 + sCoC * 0.65) * bokehHighlight);

                        colorSum += sCol * w;
                        weightSum += w;
                        bloomSum += max(sCol - vec3(0.70), vec3(0.0)) * 0.065;
                    }

                    vec3 blurred = colorSum / weightSum;
                    vec3 col = mix(centerCol.rgb, blurred, smoothstep(0.02, 0.65, centerCoC));
                    col += bloomSum * (0.28 * uFocus) * vec3(1.04, 1.0, 0.94);

                    gl_FragColor = vec4(col, 1.0);
                    #include <tonemapping_fragment>
                    #include <colorspace_fragment>
                }
            `
        });

        this._poiQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
        this._poiQuad.frustumCulled = false;
    }

    public mount(container: HTMLElement) {
        this.container = container;
        if (this.renderer.domElement.parentNode && this.renderer.domElement.parentNode !== container) {
            this.renderer.domElement.parentNode.removeChild(this.renderer.domElement);
        }
        container.appendChild(this.renderer.domElement);
        this.handleResize();

        // Warm up cutscene DoF/Bloom FBO at the real mounted canvas resolution so the very first POI/Dialogue never stutters
        this.warmupPoiPostPass();

        // Vinterdöd Cold-Boot Fix: Force an initial sync of all environmental systems
        // to the default scene to ensure fog, sky, and weather are visible on launch.
        this.syncSystemsToScene(this.scene);

        this.start();
    }

    public start() {
        if (!this.isRunning) {
            this.isRunning = true;
            this.lastTime = performance.now();
            this.animate();
        }
    }

    public stop() {
        this.isRunning = false;
        if (this.requestID !== null) {
            cancelAnimationFrame(this.requestID);
            this.requestID = null;
        }
    }

    public setScreenBlur(_intensity: number) {
        // Intentionally disabled: switching the main scene render to an off-screen WebGLRenderTarget
        // toggles Three.js TONE_MAPPING / SRGB defines and forces synchronous shader recompilation + low-res output.
        this._targetScreenBlur = 0;
        this._currentScreenBlur = 0;
    }

    private _ensureBlurResources() {
        const w = Math.max(64, Math.floor(this.screenWidth * 0.5));
        const h = Math.max(64, Math.floor(this.screenHeight * 0.5));
        const qw = Math.max(32, Math.floor(w * 0.5));
        const qh = Math.max(32, Math.floor(h * 0.5));

        if (!this._blurTargetA) {
            this._blurTargetA = new THREE.WebGLRenderTarget(w, h, {
                minFilter: THREE.LinearFilter,
                magFilter: THREE.LinearFilter,
                format: THREE.RGBAFormat,
                depthBuffer: true,
                stencilBuffer: false
            });
            this._blurTargetA.texture.generateMipmaps = false;
        } else if (this._blurTargetA.width !== w || this._blurTargetA.height !== h) {
            this._blurTargetA.setSize(w, h);
        }

        if (!this._blurTargetB) {
            this._blurTargetB = new THREE.WebGLRenderTarget(qw, qh, {
                minFilter: THREE.LinearFilter,
                magFilter: THREE.LinearFilter,
                format: THREE.RGBAFormat,
                depthBuffer: false,
                stencilBuffer: false
            });
            this._blurTargetB.texture.generateMipmaps = false;
        } else if (this._blurTargetB.width !== qw || this._blurTargetB.height !== qh) {
            this._blurTargetB.setSize(qw, qh);
        }

        if (!this._blurMaterial) {
            this._blurMaterial = new THREE.ShaderMaterial({
                uniforms: {
                    tDiffuse: { value: null },
                    uTexelSize: { value: new THREE.Vector2(1 / w, 1 / h) },
                    uSpread: { value: 1.5 }
                },
                vertexShader: `
                    varying vec2 vUv;
                    void main() {
                        vUv = uv;
                        gl_Position = vec4(position.xy, 0.0, 1.0);
                    }
                `,
                fragmentShader: `
                    uniform sampler2D tDiffuse;
                    uniform vec2 uTexelSize;
                    uniform float uSpread;
                    varying vec2 vUv;
                    void main() {
                        vec2 off = uTexelSize * uSpread;
                        vec4 c = texture2D(tDiffuse, vUv + vec2(-off.x, -off.y))
                               + texture2D(tDiffuse, vUv + vec2( off.x, -off.y))
                               + texture2D(tDiffuse, vUv + vec2(-off.x,  off.y))
                               + texture2D(tDiffuse, vUv + vec2( off.x,  off.y));
                        gl_FragColor = c * 0.25;
                    }
                `,
                depthTest: false,
                depthWrite: false
            });
            this._blurQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this._blurMaterial);
            this._blurQuad.frustumCulled = false;
        }
    }

    public dispose() {
        this.stop();
        window.removeEventListener('resize', this.handleResize);
        this.input.dispose();

        if (this.container && this.renderer.domElement.parentNode === this.container) {
            this.container.removeChild(this.renderer.domElement);
        }

        // Hard cleanup of GPU buffers
        if (this.renderTarget) this.renderTarget.dispose();
        if (this.depthTexture) this.depthTexture.dispose();
        if (this.screenQuad) {
            this.screenQuad.geometry.dispose();
            (this.screenQuad.material as THREE.Material).dispose();
        }
        if (this._poiTarget) {
            this._poiTarget.dispose();
            this._poiTarget = null;
        }
        if (this._poiQuad) {
            this._poiQuad.geometry.dispose();
            (this._poiQuad.material as THREE.Material).dispose();
            this._poiQuad = null;
            this._poiUniforms = null;
        }
        if (this._blurTargetA) { this._blurTargetA.dispose(); this._blurTargetA = null; }
        if (this._blurTargetB) { this._blurTargetB.dispose(); this._blurTargetB = null; }
        if (this._blurQuad) {
            this._blurQuad.geometry.dispose();
            this._blurQuad = null;
        }
        if (this._blurMaterial) { this._blurMaterial.dispose(); this._blurMaterial = null; }

        this.clearActiveScene(true);
        this.renderer.dispose();

        this.sceneStack.length = 0;
        this.onUpdate = null;
        this.onPreRender = null;
        this.onRenderOverride = null;
        this.onRender = null;
        this.sharedGeoSet = null;
        this.sharedMatSet = null;

        this.clearSystems();
        WinterEngine.instance = null;
    }

    public sceneEpoch = 0;

    /**
     * Aggressively disposes of all objects in the current scene.
     * Uses O(1) Set lookups and flat loops to guarantee Zero-GC drops.
     * @param includingPersistent If true, even systemic meshes (weather/water/fog) are disposed.
     */
    public clearActiveScene(includingPersistent: boolean = false) {
        this.sceneEpoch++;
        const monitor = this.systems.performanceMonitor!;
        monitor.begin('cleanup');

        const disposableObjects: THREE.Object3D[] = [];
        const children = this.scene.children;

        // 1. Collect all children (Zero-GC Loop)
        for (let i = 0; i < children.length; i++) {
            const child = children[i];

            const isPersistent = child.userData.isPersistent || child.userData.isSystemic;

            if (!isPersistent || includingPersistent) {
                disposableObjects.push(child);
            }
        }

        // Initialize Sets lazily, using flat loops (Zero-GC)
        if (!this.sharedGeoSet) {
            this.sharedGeoSet = new Set();
            for (const key in GEOMETRY) this.sharedGeoSet.add((GEOMETRY as any)[key]);
        }
        if (!this.sharedMatSet) {
            this.sharedMatSet = new Set();
            for (const key in MATERIALS) this.sharedMatSet.add((MATERIALS as any)[key]);
        }

        // 2. Dispose of Geometries and Materials iteratively
        for (let i = 0; i < disposableObjects.length; i++) {
            const obj = disposableObjects[i];

            _traverseStack.length = 0;
            _traverseStack.push(obj);

            while (_traverseStack.length > 0) {
                const child = _traverseStack.pop() as any;

                const isProtected = child.userData?.isEngineStatic || child.userData?.isSharedAsset;
                if (isProtected) continue;

                if (child.isMesh || child.isLine || child.isPoints || child.isSprite) {
                    if (child.geometry) {
                        const isSharedGeo = this.sharedGeoSet!.has(child.geometry) || child.geometry.userData?.isSharedAsset;
                        if (!isSharedGeo && child.geometry.dispose) {
                            child.geometry.dispose();
                        }
                    }

                    if (child.material) {
                        if (Array.isArray(child.material)) {
                            const len = child.material.length;
                            for (let m = 0; m < len; m++) {
                                const mat = child.material[m];
                                const isSharedMat = this.sharedMatSet!.has(mat) || mat.userData?.isSharedAsset;
                                if (!isSharedMat && mat.dispose) mat.dispose();
                            }
                        } else {
                            const isSharedMat = this.sharedMatSet!.has(child.material) || child.material.userData?.isSharedAsset;
                            if (!isSharedMat && child.material.dispose) child.material.dispose();
                        }
                    }

                    // Free per-sector InstancedMesh GPU instance matrix/color buffers
                    if (child.isInstancedMesh && typeof child.dispose === 'function') {
                        child.dispose();
                    }
                }

                if (child.isLight) {
                    if (child.shadow && (child.shadow as any).map) {
                        (child.shadow as any).map.dispose();
                    }
                }

                for (let c = 0; c < child.children.length; c++) {
                    _traverseStack.push(child.children[c]);
                }
            }

            this.scene.remove(obj);
        }

        // Reset references
        this._cachedSkyLight = null;
        this._cachedGround = null;

        // --- VINTERDÖD FIX: Clear static chunk cache to prevent leaks across sectors ---
        ChunkManager.clear();
        if (this.systems.light) this.systems.light.clear();
        clearEffects();

        monitor.end('cleanup');
        if (monitor.consoleLoggingEnabled) {
            console.log(`[WinterEngine] Scene Cleanup Complete. Disposed ${disposableObjects.length} root objects.`);
        }
    }

    private _activeScene: THREE.Scene | null = null;

    // --- Scene Management ---

    public mountScene(scene: THREE.Scene, env?: any, groundType: number = 0, isWarmup: boolean = false) {
        this.scene = scene;
        this._activeScene = scene;

        // --- CONSOLIDATED ENVIRONMENTAL LIFECYCLE ---
        // 1. Clear previous state (orphaned buffers, decals, etc.)
        this.environmentManager.clear();

        // 2. Synchronize new scene context
        if (env) {
            this.environmentManager.sync(env, groundType, scene, isWarmup);
        }

        // 3. Re-attach all tickable systems (Footprints, FX, etc.)
        this.syncSystemsToScene(scene);

        this.applySettings();
        this.cacheSceneReferences();
    }

    public pushScene(newScene: THREE.Scene) {
        this.sceneStack.push(this.scene);
        this.scene = newScene;
        this.syncSystemsToScene();
        this.applySettings();
        this.cacheSceneReferences();
    }

    public popScene() {
        if (this.sceneStack.length > 0) {
            this.scene = this.sceneStack.pop()!;
            this.syncSystemsToScene();
            this.applySettings();
            this.cacheSceneReferences();
        }
    }

    public syncSystemsToScene(targetScene?: THREE.Scene) {
        const systems = this._tickableSystems;
        const len = systems.length;
        const scene = targetScene || this.scene;

        for (let i = 0; i < len; i++) {
            const sys = systems[i];
            if (sys.reAttach) sys.reAttach(scene);
        }
    }

    /**
     * Builds O(1) references to key scene objects to prevent string lookups in hot loops.
     */
    private cacheSceneReferences() {
        this._cachedSkyLight = null;
        this._cachedGround = null;

        _traverseStack.length = 0;
        _traverseStack.push(this.scene);

        while (_traverseStack.length > 0) {
            const node = _traverseStack.pop() as THREE.Object3D;

            if (node.name === SKY_SYSTEM.SKY_LIGHT) this._cachedSkyLight = node as THREE.DirectionalLight;
            else if (node.name === 'GROUND') this._cachedGround = node as THREE.Mesh;

            for (let i = 0; i < node.children.length; i++) {
                _traverseStack.push(node.children[i]);
            }
        }
    }

    private handleResize = () => {
        if (!this.container) return;
        const width = this.container.clientWidth || window.innerWidth;
        const height = this.container.clientHeight || window.innerHeight;

        this.screenWidth = width;
        this.screenHeight = height;

        const isMobile = checkIsMobileDevice();
        const rawRatio = this.settings.pixelRatio || 1;
        const targetDpr = isMobile ? Math.min(1.0, rawRatio) : rawRatio;
        this.renderer.setPixelRatio(targetDpr);

        this.camera.set('aspect', width / height);
        this.renderer.setSize(width, height);

        if (this.renderTarget) {
            const targetW = isMobile ? Math.floor(width * 0.5) : width;
            const targetH = isMobile ? Math.floor(height * 0.5) : height;
            this.renderTarget.setSize(targetW, targetH);
            if (this.depthTexture) {
                this.depthTexture.image.width = targetW;
                this.depthTexture.image.height = targetH;
            }
        }
    };

    /**
     * Main animation loop
     */
    private animate = () => {
        if (!this.isRunning) return;
        try {
            this.requestID = requestAnimationFrame(this.animate);
        } catch (e) {
            //console.error(e);
        }

        // Vinterdöd Hardening: Manual reset of renderer stats for multi-pass accuracy
        this.renderer.info.reset();

        this.frameCount++;
        const now = performance.now();
        const frameStart = now;

        // --- 1. RAW DELTA CALCULATION ---
        // Cap delta to 50ms (max 3 fixed 60Hz ticks) to prevent spiral-of-death stutters after tab/OS hiccups
        const realDelta = Math.min(0.05, Math.max(0, (now - this.lastTime) / 1000));
        this.lastTime = now;

        // Zero-GC Fallback Context
        if (!this.onUpdateContext) {
            _fallbackContext.scene = this.scene;
        }
        const context = this.onUpdateContext || _fallbackContext;
        const state = context.state;

        // --- ENGINE HIT-STOP (Micro-Freeze) ---
        //  SAFETY: Decrement hit-stop using raw realDelta (wall-clock) 
        // to prevent slow-mo logic causing elongated freezes (The "Matrix Lag" fix).
        const hitStop = (state && state.hitStopTime) ? state.hitStopTime : 0;
        if (hitStop > 0) {
            state.hitStopTime -= realDelta * 1000;
            // Early exit logic simulation but keep rendering/visuals
        }

        // --- 2. ACCUMULATE TIME ---
        // Only accumulate logic time if we are not currently micro-frozen
        if (hitStop <= 0) {
            this._accumulator += realDelta;
        }

        const monitor = this.systems.performanceMonitor!;
        monitor.startFrame();

        const FIXED_DT = WinterEngine.FIXED_DELTA;

        // --- 3. FIXED-STEP LOGIC HEARTBEAT (60Hz) ---
        // Decouples physics/AI/movement from rendering FPS.
        let steps = 0;
        monitor.begin('logic_simulation');
        while (this._accumulator >= FIXED_DT) {
            steps++;

            // Increment simulation clock by EXACT milliseconds to prevent drift
            if (!this.isSimulationPaused) {
                this.simTime += FIXED_DT * 1000;
            }

            // A. Trigger GameSessionLoop Logic (Always uses FIXED_DT in seconds)
            if (this.onUpdate) {
                this.onUpdate(FIXED_DT, this.simTime, this.renderTime);
            }

            // B. Update Logic Systems (Fixed-Step)
            this.updateSystems(context, FIXED_DT, true);

            // Vinterdöd Hardening: Track logic simulation health
            monitor.tickLogic();

            this._accumulator -= FIXED_DT;

            // Spiral of Death Protection
            if (steps >= WinterEngine.MAX_STEPS) {
                this._accumulator = 0; // Drop remaining time to catch up
                break;
            }
        }
        monitor.end('logic_simulation');

        // --- 4. VARIABLE RENDER CLOCK AND UPDATES ---
        // Environmental visual smoothing, camera tracking, and UI sync.
        this.renderTime += realDelta * 1000;

        // A. Update Visual Systems (Variable-Rate)
        this.updateSystems(context, realDelta, false);

        // B. Camera Update (Smooth Tracking)
        monitor.begin('camera');
        this.camera.update(context, realDelta, this.simTime, this.renderTime);
        monitor.end('camera');

        // --- 5. RENDER PASS ---
        monitor.begin('render');
        if (!this.isRenderingPaused) {
            // A. TRIGGER PRE-RENDER HOOKS (Buffer updates, logic that needs to run right before draw)
            if (this.onPreRender) this.onPreRender();
            if (this.onRender) this.onRender(); // Legacy support

            // B. MAIN RENDER PASS
            if (this.onRenderOverride) {
                this.onRenderOverride();
            } else if (this.renderTarget && this.settings.volumetricFog) {
                // Prevent Feedback Loop
                const fogMesh = this.systems.fog?.fogMesh;
                const fogWasVisible = fogMesh ? fogMesh.visible : false;

                if (fogMesh && fogWasVisible) {
                    fogMesh.visible = false;
                }

                // 1. Render Scene to Target (Captures Depth from opaque geometry)
                this.renderer.setRenderTarget(this.renderTarget);
                try {
                    this.renderer.render(this.scene, this.camera.threeCamera);
                } catch (e) {
                    console.error("[WebGL Render Crash - Pass 1]", e);
                }

                // 2. Render Target Texture to Screen (Blit)
                this.renderer.setRenderTarget(null);
                if (this.screenQuad) {
                    const oldAutoClear = this.renderer.autoClear;
                    this.renderer.autoClear = false;

                    // Render the quad using the pre-allocated OrthographicCamera
                    try {
                        this.renderer.render(this.screenQuad as any, _screenQuadCamera);
                    } catch (e) {
                        console.error("[WebGL Render Crash - Blit Pass]", e);
                    }

                    // 3. Render Volumetric Fog
                    if (fogMesh && fogWasVisible) {
                        fogMesh.visible = true;
                        try {
                            this.renderer.render(fogMesh, this.camera.threeCamera);
                        } catch (e) {
                            console.error("[WebGL Render Crash - Fog Pass]", e);
                        }
                    }

                    this.renderer.autoClear = oldAutoClear;
                }
            } else {
                monitor.begin('render_draw');
                try {
                    if (this._poiFocusAmount > 0.005) {
                        this.ensurePoiPostPass();
                        if (this._poiTarget && this._poiQuad && this._poiUniforms) {
                            const dbSize = this.renderer.getDrawingBufferSize(this._poiResizeScratch);
                            const tw = Math.max(2, Math.floor(dbSize.x));
                            const th = Math.max(2, Math.floor(dbSize.y));
                            if (this._poiTarget.width !== tw || this._poiTarget.height !== th) {
                                this._poiTarget.setSize(tw, th);
                                this._poiUniforms.uResolution.value.set(tw, th);
                            }

                            const cam = this.camera.threeCamera;
                            const autoDist = this.camera.lookAtTarget
                                ? cam.position.distanceTo(this.camera.lookAtTarget)
                                : 12.0;
                            const focusDist = this._poiFocusDistance > 0 ? this._poiFocusDistance : autoDist;
                            const focusRange = this._poiFocusRange > 0
                                ? this._poiFocusRange
                                : Math.max(1.8, focusDist * 0.32);

                            this._poiUniforms.uFocus.value = this._poiFocusAmount;
                            this._poiUniforms.uFocusDistance.value = focusDist;
                            this._poiUniforms.uFocusRange.value = focusRange;
                            this._poiUniforms.uCameraNear.value = cam.near;
                            this._poiUniforms.uCameraFar.value = cam.far;

                            this.renderer.setRenderTarget(this._poiTarget);
                            this.renderer.render(this.scene, cam);
                            this.renderer.setRenderTarget(null);
                            this.renderer.render(this._poiQuad as any, _screenQuadCamera);
                        } else {
                            this.renderer.render(this.scene, this.camera.threeCamera);
                        }
                    } else {
                        // Direct MSAA backbuffer rendering during normal gameplay (0 post-pass overhead)
                        this.renderer.render(this.scene, this.camera.threeCamera);
                    }
                } catch (e) {
                    console.error("[WebGL Render Crash]", e);
                }
                monitor.end('render_draw');
            }
        }
        monitor.end('render');

        monitor.setRendererStats(this.renderer.info);
        const totalTime = performance.now() - frameStart;
        monitor.printIfHeavy('Game Engine Performance', totalTime, 50);
    };

    /**
     * Resets the update loop timing to prevent large dt spikes after window refocus.
     */
    public resetTime = () => {
        this.lastTime = performance.now();
        this._accumulator = 0;
    };

    public getSettings(): GameSettings {
        return { ...this.settings };
    }

    private _updateRegistryProp(id: SystemID, sys: any) {
        switch (id) {
            case SystemID.SECTOR: this.systems.sector = sys; break;
            case SystemID.DIALOGUE: this.systems.dialogue = sys; break;
            case SystemID.HUD: this.systems.hud = sys; break;
            case SystemID.PERFORMANCE_MONITOR: this.systems.performanceMonitor = sys; break;
            case SystemID.ASSET_PRELOADER: this.systems.assetPreloader = sys; break;
            case SystemID.ENVIRONMENT_MANAGER: this.systems.environment = sys; break;
            case SystemID.SKY: this.systems.sky = sys; break;
            case SystemID.WIND: this.systems.wind = sys; break;
            case SystemID.WEATHER: this.systems.weather = sys; break;
            case SystemID.FOG: this.systems.fog = sys; break;
            case SystemID.WATER: this.systems.water = sys; break;
            case SystemID.GROUND: this.systems.ground = sys; break;
            case SystemID.LIGHT: this.systems.light = sys; break;
            case SystemID.CAMERA: this.systems.camera = sys; break;
            case SystemID.INPUT: this.systems.input = sys; break;
            case SystemID.SPATIAL_GRID: this.systems.spatialGrid = sys; break;
            case SystemID.WORLD_STREAMER: this.systems.worldStreamer = sys; break;
            case SystemID.NAVIGATION: this.systems.navigation = sys; break;
            case SystemID.OCCLUSION: this.systems.occlusion = sys; break;
            case SystemID.TRIGGER_HANDLER: this.systems.triggerHandler = sys; break;
            case SystemID.TRIGGER_SYSTEM: this.systems.triggerSystem = sys; break;
            case SystemID.LOOT: this.systems.loot = sys; break;
            case SystemID.FX: this.systems.fx = sys; break;
            case SystemID.PARTICLE: this.systems.particle = sys; break;
            case SystemID.FOOTPRINT: this.systems.footprint = sys; break;
            case SystemID.PLAYER_STATS: this.systems.playerStats = sys; break;
            case SystemID.PLAYER_MOVEMENT: this.systems.playerMovement = sys; break;
            case SystemID.PLAYER_COMBAT: this.systems.playerCombat = sys; break;
            case SystemID.PLAYER_MANAGER: this.systems.playerManager = sys; break;
            case SystemID.INTERACTION: this.systems.interaction = sys; break;
            case SystemID.PERK_SYSTEM: this.systems.perkSystem = sys; break;
            case SystemID.FAMILY: this.systems.family = sys; break;
            case SystemID.VEHICLE_MANAGER: this.systems.vehicleManager = sys; break;
            case SystemID.VEHICLE_MOVEMENT: this.systems.vehicleMovement = sys; break;
            case SystemID.WEAPON_HANDLER: this.systems.weaponHandler = sys; break;
            case SystemID.PROJECTILE: this.systems.projectile = sys; break;
            case SystemID.CHALLENGE_TRACKER: this.systems.challengeTracker = sys; break;
            case SystemID.DAMAGE_NUMBER: this.systems.damageNumber = sys; break;
            case SystemID.CAREER_STATS: this.systems.careerStats = sys; break;
            case SystemID.ENEMY_MANAGER: this.systems.enemyManager = sys; break;
            case SystemID.ENEMY_SYSTEM: this.systems.enemySystem = sys; break;
            case SystemID.ENEMY_AI: this.systems.enemyAI = sys; break;
            case SystemID.ENEMY_DETECTION: this.systems.enemyDetection = sys; break;
            case SystemID.ENEMY_WAVE_SYSTEM: this.systems.enemyWave = sys; break;
            case SystemID.DEATH: this.systems.death = sys; break;
            case SystemID.CAMP_EFFECT_MANAGER: this.systems.campEffects = sys; break;
            case SystemID.CAMP_CHATTER: this.systems.campChatter = sys; break;
            case SystemID.CAMP_FAMILY_ANIMATION: this.systems.campFamilyAnimation = sys; break;
            case SystemID.DISCOVERY_SYSTEM: this.systems.discovery = sys; break;
            case SystemID.WILDLIFE: this.systems.wildlife = sys; break;
            case SystemID.NPC: this.systems.npc = sys; break;
        }
    }

    private _getRegistryProp(id: SystemID): any {
        switch (id) {
            case SystemID.SECTOR: return this.systems.sector;
            case SystemID.DIALOGUE: return this.systems.dialogue;
            case SystemID.HUD: return this.systems.hud;
            case SystemID.PERFORMANCE_MONITOR: return this.systems.performanceMonitor;
            case SystemID.ASSET_PRELOADER: return this.systems.assetPreloader;
            case SystemID.ENVIRONMENT_MANAGER: return this.systems.environment;
            case SystemID.SKY: return this.systems.sky;
            case SystemID.WIND: return this.systems.wind;
            case SystemID.WEATHER: return this.systems.weather;
            case SystemID.FOG: return this.systems.fog;
            case SystemID.WATER: return this.systems.water;
            case SystemID.GROUND: return this.systems.ground;
            case SystemID.LIGHT: return this.systems.light;
            case SystemID.CAMERA: return this.systems.camera;
            case SystemID.INPUT: return this.systems.input;
            case SystemID.SPATIAL_GRID: return this.systems.spatialGrid;
            case SystemID.WORLD_STREAMER: return this.systems.worldStreamer;
            case SystemID.NAVIGATION: return this.systems.navigation;
            case SystemID.OCCLUSION: return this.systems.occlusion;
            case SystemID.TRIGGER_HANDLER: return this.systems.triggerHandler;
            case SystemID.TRIGGER_SYSTEM: return this.systems.triggerSystem;
            case SystemID.LOOT: return this.systems.loot;
            case SystemID.FX: return this.systems.fx;
            case SystemID.PARTICLE: return this.systems.particle;
            case SystemID.FOOTPRINT: return this.systems.footprint;
            case SystemID.PLAYER_STATS: return this.systems.playerStats;
            case SystemID.PLAYER_MOVEMENT: return this.systems.playerMovement;
            case SystemID.PLAYER_COMBAT: return this.systems.playerCombat;
            case SystemID.PLAYER_MANAGER: return this.systems.playerManager;
            case SystemID.INTERACTION: return this.systems.interaction;
            case SystemID.PERK_SYSTEM: return this.systems.perkSystem;
            case SystemID.FAMILY: return this.systems.family;
            case SystemID.VEHICLE_MANAGER: return this.systems.vehicleManager;
            case SystemID.VEHICLE_MOVEMENT: return this.systems.vehicleMovement;
            case SystemID.WEAPON_HANDLER: return this.systems.weaponHandler;
            case SystemID.PROJECTILE: return this.systems.projectile;
            case SystemID.CHALLENGE_TRACKER: return this.systems.challengeTracker;
            case SystemID.DAMAGE_NUMBER: return this.systems.damageNumber;
            case SystemID.CAREER_STATS: return this.systems.careerStats;
            case SystemID.ENEMY_MANAGER: return this.systems.enemyManager;
            case SystemID.ENEMY_SYSTEM: return this.systems.enemySystem;
            case SystemID.ENEMY_AI: return this.systems.enemyAI;
            case SystemID.ENEMY_DETECTION: return this.systems.enemyDetection;
            case SystemID.ENEMY_WAVE_SYSTEM: return this.systems.enemyWave;
            case SystemID.DEATH: return this.systems.death;
            case SystemID.CAMP_EFFECT_MANAGER: return this.systems.campEffects;
            case SystemID.CAMP_CHATTER: return this.systems.campChatter;
            case SystemID.CAMP_FAMILY_ANIMATION: return this.systems.campFamilyAnimation;
            case SystemID.DISCOVERY_SYSTEM: return this.systems.discovery;
            case SystemID.WILDLIFE: return this.systems.wildlife;
            case SystemID.NPC: return this.systems.npc;
            default: return null;
        }
    }

    public registerSystem(id: SystemID, sys: any, isTickable: boolean = true) {
        if (!sys) return;

        // --- STRICT MISMATCH VALIDATION ---
        if (sys.systemId !== undefined && sys.systemId !== id) {
            const errorMsg = `[WinterEngine] Critical error: System ID mismatch when trying to register ${sys.id || 'unknown system'} (ID: ${sys.systemId}) as ID ${id}. This prevents cross-wiring bugs.`;
            console.error(errorMsg);
            if (process.env.NODE_ENV === 'development') {
                throw new Error(errorMsg);
            }
        }

        // Evict any prior system at the same slot to prevent duplicate entries in _tickableSystems on restart/switch!
        const prev = this._getRegistryProp(id);
        if (prev && prev !== sys) {
            const prevIdx = this._tickableSystems.indexOf(prev);
            if (prevIdx !== -1) {
                this._tickableSystems[prevIdx] = this._tickableSystems[this._tickableSystems.length - 1];
                this._tickableSystems.pop();
            }
            if (prev.clear) prev.clear();
        }

        this._updateRegistryProp(id, sys);
        if (isTickable && typeof sys.update === 'function') {
            if (this._tickableSystems.indexOf(sys) === -1) {
                this._tickableSystems.push(sys);
            }
        }
    }

    public unregisterSystem(id: SystemID) {
        const sys = this._getRegistryProp(id);
        if (sys) {
            this._updateRegistryProp(id, null);
            const idx = this._tickableSystems.indexOf(sys);
            if (idx !== -1) {
                this._tickableSystems[idx] = this._tickableSystems[this._tickableSystems.length - 1];
                this._tickableSystems.pop();
            }
            if (sys.clear) sys.clear();
        }
    }

    public getSystems() {
        let count = 0;
        for (let i = 0; i < SystemID.COUNT; i++) {
            const sys = this._getRegistryProp(i as SystemID);
            if (sys && sys.systemId !== SystemID.PERFORMANCE_MONITOR && typeof sys.update === 'function') {
                const item = this._preallocatedSystemItems[count];
                item.systemId = sys.systemId;
                item.enabled = sys.enabled;
                item.persistent = sys.persistent;
                this._cachedSystemsList[count] = item;
                count++;
            }
        }
        this._cachedSystemsList.length = count;
        return this._cachedSystemsList;
    }

    public clearSystems() {
        for (let i = 0; i < SystemID.COUNT; i++) {
            const sys = this._getRegistryProp(i as SystemID);
            if (sys && !sys.persistent) {
                this.unregisterSystem(i as SystemID);
            }
        }
    }

    /**
     * Triggers a global micro-freeze for impact feel.
     * During this window, logic/physics clocks are suspended but rendering continues.
     */
    public triggerHitStop(ms: number) {
        const context = this.onUpdateContext;
        if (context && context.state) {
            context.state.hitStopTime = Math.max(context.state.hitStopTime || 0, ms);
        }
    }

    /**
     * Unified system update loop (Zero-GC)
     * Provision standardized timing: env systems get renderTime; simulation systems get simTime.
     */
    private updateSystems(context: any, delta: number, fixedOnly?: boolean): void {
        const monitor = this.systems.performanceMonitor!;

        // Hard-gate systems during loading/paused rendering
        // Prevents systems like CampChatter or Weather from running and playing sounds 
        // during full-screen transitions.
        if (this.isRenderingPaused) return;

        const systems = this._tickableSystems;
        const len = systems.length;

        for (let i = 0; i < len; i++) {
            const sys = systems[i];
            if (sys.enabled === false) continue;

            const systemId = sys.systemId;

            // --- FIXED-STEP & CLOCK GATING ---
            const isFixed = sys.isFixedStep || false;

            // Skip systems that don't match the current loop cycle
            if (fixedOnly !== undefined && isFixed !== fixedOnly) continue;

            // Vinterdöd Hardening: Generalized pause logic.
            // Logic systems (isFixedStep) are paused; Visual/Narrative systems (Cinematics, Environment) bypass pause.
            if (this.isSimulationPaused && sys.isFixedStep) continue;

            monitor.begin(sys.id);
            // Architectural Correctness: Only call update if it exists
            if (sys.update) {
                sys.update(context, delta, this.simTime, this.renderTime);
            }
            monitor.end(sys.id);
        }
    }

    public setSystemEnabled(id: SystemID, enabled: boolean) {
        const sys = this._getRegistryProp(id);
        if (sys) {
            sys.enabled = enabled;
        }
    }

    /**
     * Synchronizes the entire environmental suite.
     * Delegates to EnvironmentManager for authoritative state control.
     */
    public syncEnvironment(env: EnvironmentConfig | EnvironmentOverride, groundType?: GroundType, targetScene?: THREE.Scene) {
        const scene = targetScene || this.scene;
        const isWarmup = !!targetScene && targetScene !== this.scene;

        // VINTERDÖD FIX: Delegation of Authority
        this.environmentManager.sync(env as EnvironmentConfig, groundType, scene, isWarmup);

        // Update camera FOV if provided (managed by CameraSystem but synced here)
        if (env.fov !== undefined) {
            this.camera.set('fov', env.fov);
        }

        if (isWarmup) return; // Skip recaching during background warmups

        this.cacheSceneReferences();
    }

    public clear() {
        if (this.renderer) this.renderer.dispose();
        this.scene.clear();
    }
}
