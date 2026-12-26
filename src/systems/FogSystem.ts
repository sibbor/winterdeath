import * as THREE from 'three';
import { WinterEngine } from '../core/engine/WinterEngine';
import { WindSystem } from './WindSystem';
import { MATERIALS_FOG, FogUniforms } from '../utils/assets';
import { System, SystemID } from './System';
import { GameSessionLogic } from '../game/session/GameSessionLogic';

const MAX_FOG_PLANES = 25; // Optimized for performance
const FOG_AREA_SIZE = 80.0; // Radius around player
const FOG_SCALE = 22.0; // Large soft clouds

// Module-level scratchpads — allocated once, reused across all sync() calls
const _fogMatrix = new THREE.Matrix4();

// Persistent FogExp2 instance reused across sync() calls to prevent per-call allocation
const _persistentFogExp2 = new THREE.FogExp2(0x000000, 0);
_persistentFogExp2.color.set(0.7, 0.75, 0.8);

/**
 * FogSystem: Authoritative Atmospheric Fog Controller.
 * Handles both baseline THREE.FogExp2 and high-end volumetric fog planes.
 * * 100% Zero-GC hot-paths.
 */
export class FogSystem implements System {
    readonly systemId = SystemID.FOG;
    public id = 'fog';
    public enabled = true;
    public persistent = true;

    // --- PERFORMANCE SCRATCHPADS ---
    private scene: THREE.Scene;
    private wind: WindSystem;
    private camera: THREE.Camera;

    public fogMesh: THREE.InstancedMesh | null = null;
    private fogMaterial: THREE.ShaderMaterial | null = null;

    private positions: Float32Array;
    private velocities: Float32Array;

    // Cache compiled uniforms pointer directly for absolute Zero-GC and fast register updates in hot loops
    private _activeUniforms: FogUniforms | null = null;

    private targetColor: THREE.Color = new THREE.Color(0.55, 0.65, 0.78);
    private fogCount: number = 0;
    private _smoothWind = new THREE.Vector2(0, 0);
    private _uvWindOffset = new THREE.Vector2(0, 0);

    constructor(scene: THREE.Scene, wind: WindSystem, camera: THREE.Camera) {
        this.scene = scene;
        this.wind = wind;
        this.camera = camera;

        this.positions = new Float32Array(MAX_FOG_PLANES * 3);
        this.velocities = new Float32Array(MAX_FOG_PLANES * 3);
    }

    /**
     * Authoritative sync method for environmental fog.
     * Manages baseline FogExp2 and Volumetric planes.
     */
    public sync(density: number, height?: number, color?: THREE.Color) {
        const engine = WinterEngine.getInstance();

        // 1. BASELINE FOG (FogExp2)
        // VINTERDÖD FIX: Smart Density Normalization for top-down camera (50m–80m ground distance).
        // High values (e.g. 200) are treated as "Atmospheric Distance" and scaled down gently so fog never swallows the ground in black.
        let fallbackDensity = density <= 0 ? 0 : (density < 1.0 ? density * 0.45 : density * 0.000045);

        // Safety cap: Keeps moody winter mist visible without turning the whole sector pitch black.
        fallbackDensity = Math.min(fallbackDensity, 0.011);

        if (color) {
            this.targetColor.copy(color);
        }

        // Manage lifecycle of the scene.fog object — reuse persistent instance to prevent per-call allocation
        if (fallbackDensity > 0) {
            _persistentFogExp2.color.copy(this.targetColor);
            _persistentFogExp2.density = fallbackDensity;
            if (this.scene.fog !== _persistentFogExp2) {
                this.scene.fog = _persistentFogExp2;
            }
        } else {
            this.scene.fog = null;
        }

        // 2. VOLUMETRIC FOG (Instanced Ground Mist Planes)
        const wantsVolumetric = engine?.settings?.volumetricFog ?? true;
        // Normalize both raw FogExp2 coefficients (< 1.0) and scene-scale density (1..100)
        const normalizedDensity = density <= 0 ? 0 : (density < 1.0 ? Math.min(1.0, density / 0.025) : Math.min(1.0, density / 35.0));
        this.fogCount = (wantsVolumetric && normalizedDensity > 0.02)
            ? Math.max(12, Math.min(MAX_FOG_PLANES, Math.floor(12 + normalizedDensity * (MAX_FOG_PLANES - 12))))
            : 0;

        if (this.fogCount <= 0) {
            if (this.fogMesh) this.fogMesh.visible = false;
            return;
        }

        // Lazy initialization of volumetric assets
        if (!this.fogMesh) {
            this.fogMaterial = MATERIALS_FOG.getMaterial();
            this._activeUniforms = this.fogMaterial.uniforms as FogUniforms;
            const planeGeo = new THREE.PlaneGeometry(1, 1);

            this.fogMesh = new THREE.InstancedMesh(planeGeo, this.fogMaterial, MAX_FOG_PLANES);
            this.fogMesh.name = 'FogSystem_Mesh';
            this.fogMesh.userData = { isPersistent: true, isEngineStatic: true };
            this.fogMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
            this.fogMesh.frustumCulled = false;
            this.fogMesh.renderOrder = 998;

            this.scene.add(this.fogMesh);

            // Reuse module-level scratchpad — no allocation per sync() call
            _fogMatrix.makeScale(FOG_SCALE, FOG_SCALE, FOG_SCALE);
            for (let i = 0; i < MAX_FOG_PLANES; i++) {
                this.fogMesh.setMatrixAt(i, _fogMatrix);
            }
        }

        this.fogMesh.visible = true;
        if (!this.fogMesh.parent) this.scene.add(this.fogMesh);
        this.fogMesh.count = this.fogCount;

        if (this._activeUniforms) {
            this._activeUniforms.uColor.value.copy(this.targetColor);
            this._activeUniforms.uDensity.value = 0.24 + normalizedDensity * 0.34;
        }

        // Initialize particle spatial state
        const areaHalf = FOG_AREA_SIZE * 0.5;
        const centerX = this.camera.position?.x || 0;
        const centerZ = this.camera.position?.z || 0;

        for (let i = 0; i < this.fogCount; i++) {
            const i3 = i * 3;
            this.positions[i3 + 0] = centerX + (Math.random() * FOG_AREA_SIZE) - areaHalf;
            this.positions[i3 + 1] = 0.1 + Math.random() * 1.5;
            this.positions[i3 + 2] = centerZ + (Math.random() * FOG_AREA_SIZE) - areaHalf;

            this.velocities[i3 + 0] = (Math.random() - 0.5) * 0.2;
            this.velocities[i3 + 2] = (Math.random() - 0.5) * 0.2;
        }
    }

    public update(session: any, delta: number, simTime: number, renderTime: number): void {
        const engine = session?.engine || WinterEngine.getInstance();

        // Settings Guard: Check for setting change mid-session
        const wantsVolumetric = engine?.settings?.volumetricFog ?? true;
        if (!wantsVolumetric) {
            if (this.fogMesh && this.fogMesh.visible) this.fogMesh.visible = false;
            return;
        }

        if (!this.fogMesh || !this.fogMesh.visible || this.fogCount === 0) return;

        // Apply smoothed wind force
        const lerpFactor = 1.0 - Math.exp(-0.25 * delta);
        this._smoothWind.lerp(this.wind.current, lerpFactor);

        const wx = this._smoothWind.x * 2.5;
        const wz = this._smoothWind.y * 2.5;
        this._uvWindOffset.x += wx * delta;
        this._uvWindOffset.y += wz * delta;

        const centerX = this.camera.position?.x || 0;
        const centerZ = this.camera.position?.z || 0;
        const areaHalf = FOG_AREA_SIZE * 0.5;

        const pos = this.positions;
        const vel = this.velocities;
        const matrixArray = this.fogMesh.instanceMatrix.array;

        if (this._activeUniforms) {
            const uniforms = this._activeUniforms;
            uniforms.uTime.value = renderTime * 0.001;
            uniforms.uWind.value.set(this._smoothWind.x, this._smoothWind.y);
            uniforms.uWindOffset.value.copy(this._uvWindOffset);

            if (engine.depthTexture) {
                if (uniforms.uDepthTexture.value !== engine.depthTexture) {
                    uniforms.uDepthTexture.value = engine.depthTexture;
                }
                uniforms.uHasDepth.value = 1.0;
            } else {
                uniforms.uHasDepth.value = 0.0;
            }

            // Sync volumetric light scattering with player flashlight (gameplay) or Campfire (Camp)
            const pPos = session?.state?.player?.position;
            if (pPos) {
                const rotY = session?.state?.player?.rotationY ?? 0;
                uniforms.uLightPos.value.set(pPos.x + Math.sin(rotY) * 6.5, 1.4, pPos.z + Math.cos(rotY) * 6.5);
                uniforms.uLightColor.value.setHex(0xcce4ff);
                uniforms.uLightRange.value = 16.0;
            } else {
                uniforms.uLightPos.value.set(0, 2.2, 0);
                uniforms.uLightColor.value.setHex(0xff8c38);
                uniforms.uLightRange.value = 18.0;
            }
            const dpr = engine.renderer ? engine.renderer.getPixelRatio() : 1;
            uniforms.uResolution.value.set(engine.screenWidth * dpr, engine.screenHeight * dpr);

            if (this.camera instanceof THREE.PerspectiveCamera) {
                uniforms.uCameraNear.value = this.camera.near;
                uniforms.uCameraFar.value = this.camera.far;
            }
        }

        for (let i = 0; i < this.fogCount; i++) {
            const i3 = i * 3;
            let x = pos[i3 + 0] + (vel[i3 + 0] + wx) * delta;
            let y = pos[i3 + 1];
            let z = pos[i3 + 2] + (vel[i3 + 2] + wz) * delta;

            // --- ZERO-GC O(1) ALGEBRAIC WRAPPING (Bypasses while-loop spikes) ---
            let dx = x - centerX;
            x = centerX + (((dx + areaHalf) % FOG_AREA_SIZE + FOG_AREA_SIZE) % FOG_AREA_SIZE) - areaHalf;

            let dz = z - centerZ;
            z = centerZ + (((dz + areaHalf) % FOG_AREA_SIZE + FOG_AREA_SIZE) % FOG_AREA_SIZE) - areaHalf;

            pos[i3 + 0] = x;
            pos[i3 + 2] = z;

            const matIdx = i * 16;
            matrixArray[matIdx + 12] = x;
            matrixArray[matIdx + 13] = y;
            matrixArray[matIdx + 14] = z;
        }

        this.fogMesh.instanceMatrix.needsUpdate = true;
    }

    /**
     * Updates the volumetric fog shader color via the cached uniform pointer.
     * Called by EnvironmentManager.update() every frame to follow the sky atmosphere.
     */
    public setVolumetricColor(color: THREE.Color): void {
        if (this._activeUniforms) {
            this._activeUniforms.uColor.value.copy(color);
        }
    }

    public clear() {
        if (this.fogMesh) {
            this.scene.remove(this.fogMesh);
            this.fogMesh.geometry.dispose();
            this.fogMesh.dispose();
            this.fogMesh = null;
        }
        this._activeUniforms = null;
        this.fogMaterial = null;
        if (this.scene.fog) this.scene.fog = null;
    }

    public reAttach(newScene: THREE.Scene) {
        if (this.fogMesh) newScene.add(this.fogMesh);
        if (this.scene.fog) newScene.fog = this.scene.fog;
        this.scene = newScene;
    }
}
