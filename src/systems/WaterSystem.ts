import * as THREE from 'three';
import { createWaterMaterial, WaterGeometryPool, SHARED_WATER_VEG_UNIFORMS } from '../utils/assets';
import { WATER_SYSTEM } from '../content/constants';
import { MATERIALS } from '../utils/assets/materials';
import { NoiseType, EnemyDeathState, EnemyFlags } from '../entities/enemies/EnemyTypes';
import { System, SystemID } from './System';
import { FXParticleType } from '../types/FXTypes';
import { SoundID } from '../utils/audio/AudioTypes';
import { audioEngine } from '../utils/audio/AudioEngine';
import { ChunkManager } from '../core/world/ChunkManager';
import { SPATIAL_CONFIG } from '../config/SpatialConfig';
import { WinterEngine } from '../core/engine/WinterEngine';
import { GameSessionLogic } from '../game/session/GameSessionLogic';

import { WaterFloraType, WaterBodyType, WaterShape, WaterBodyDef } from '../types/WaterTypes';
import { WeatherType } from '../core/engine/EnvironmentalTypes';

export enum WaterSplashType {
    STEP = 0,
    SWIM = 1,
    SURFACE_BREAK = 2,
    BUBBLE = 3,
    VEHICLE_PLUNGE = 4,
    PROJECTILE = 5,
    EXPLOSION = 6,
    BOSS_STEP = 7,
    ELECTRIC_ARC = 8
}

export interface LakeFloraInstance {
    type: WaterFloraType;
    position: THREE.Vector3;
    rotationY: number;
    scale: { x: number, y: number, z: number };
}

/** PERFORMANCE SCRATCHPADS (Zero-GC) */
export const _buoyancyResult = {
    inWater: false,
    waterLevel: 0,
    depth: 0,
    flatDepth: 0,
    maxDepth: 0,
    groundY: 0,
    baseWaterLevel: 0.35,
    edgeDist: 0,
    slopeX: 0,
    slopeZ: 0
};

// Shared instances to avoid GC thrashing in update loops
const _sharedDummy = new THREE.Object3D();
const _sharedDummyFlower = new THREE.Object3D();
const _sharedWhiteColor = new THREE.Color(0xffffff);

// Pre-allocated Matrix4 pool for populateFlora — eliminates heap allocations during sector load.
// 512 slots covers any realistic flora count; pool resets at the start of each populateFlora call.
const _floraMatPool: THREE.Matrix4[] = Array.from({ length: 512 }, () => new THREE.Matrix4());
let _floraMatPoolIdx = 0;

const WATER_BODY_PRESETS: Record<WaterBodyType, WaterBodyDef> = {
    [WaterBodyType.LAKE]: { shape: WaterShape.CIRCLE, buoyancyForce: 10, ambientRippleChance: 0.0, maxDepth: 8.0 },
    [WaterBodyType.POND]: { shape: WaterShape.CIRCLE, buoyancyForce: 10, ambientRippleChance: 0.0, maxDepth: 3.5 },
    [WaterBodyType.POOL]: { shape: WaterShape.RECT, buoyancyForce: 12, ambientRippleChance: 0.005, maxDepth: 2.0 },
    [WaterBodyType.STREAM]: { shape: WaterShape.RECT, buoyancyForce: 8, ambientRippleChance: 0.03, maxDepth: 1.5 },
    [WaterBodyType.WATERFALL]: { shape: WaterShape.RECT, buoyancyForce: 15, ambientRippleChance: 0.05, maxDepth: 10.0 }
};

export class WaterSurface {
    mesh: THREE.Mesh;
    material: THREE.ShaderMaterial;
    bounds: { x: number, z: number, width: number, depth: number };
    time: number = 0;

    constructor(
        x: number,
        z: number,
        width: number,
        depth: number,
        shape: WaterShape,
        rippleData: THREE.Vector4[],
        objectPositions: THREE.Vector4[],
        boatHulls: THREE.Vector4[],
        boatHullSizes: THREE.Vector4[],
        wakes: THREE.Vector4[],
        wakeParams: THREE.Vector4[]
    ) {
        this.bounds = { x, z, width, depth };

        // Retrieve cached or pooled geometry to prevent thread blocking during loading
        const geometry = WaterGeometryPool.getGeometry(width, depth, shape);

        this.material = createWaterMaterial(width, depth, rippleData, objectPositions, shape, boatHulls, boatHullSizes, wakes, wakeParams);

        this.mesh = new THREE.Mesh(geometry, this.material);
        this.mesh.position.set(x, 0.35, z);
        this.mesh.renderOrder = 1;
        this.mesh.frustumCulled = true; // RESTORE FRUSTUM CULLING
        this.mesh.userData.material = 'WATER';
    }

    update(now: number): void {
        this.time = now * 0.001;
        this.material.uniforms.uTime.value = this.time;
    }

    dispose(): void {
        // Geometry is managed and disposed globally by WaterGeometryPool
        this.material.dispose();
    }
}

export class WaterBody {
    floatingProps: THREE.Object3D[] = [];
    splashSources: THREE.Object3D[] = [];
    splashTimer: number = 0;

    constructor(public type: WaterBodyType, public surface: WaterSurface, public def: WaterBodyDef) { }

    public registerFloatingProp(obj: THREE.Object3D): void {
        if (!obj.userData.velocity) obj.userData.velocity = new THREE.Vector3();
        // Zero-GC Marker: Fast O(1) lookup to replace .includes() in hot loop
        obj.userData.isRegisteredWaterProp = true;
        this.floatingProps.push(obj);
    }

    public registerSplashSource(obj: THREE.Object3D): void {
        this.splashSources.push(obj);
    }

    dispose(): void {
        this.floatingProps.length = 0;
        this.splashSources.length = 0;
        this.surface.dispose();
    }
}

export class WaterSystem implements System {
    readonly systemId = SystemID.WATER;
    public id = 'water';
    public enabled = true;
    public persistent = true;
    public isFixedStep?: boolean;

    surfaces: WaterSurface[] = [];
    waterBodies: WaterBody[] = [];

    // Optional reference to GroundSystem so water bodies self-register their zones.
    // Set by GameSessionSetup via setGroundRef() after both systems are initialized.
    private _groundRef: { registerWaterZone(x: number, z: number, w: number, d: number): void } | null = null;

    public setGroundRef(g: { registerWaterZone(x: number, z: number, w: number, d: number): void }): void {
        this._groundRef = g;
    }

    private rippleData: THREE.Vector4[] = [];
    private objectPositions: THREE.Vector4[] = [];
    private boatHulls: THREE.Vector4[] = [];
    private boatHullSizes: THREE.Vector4[] = [];
    private wakes: THREE.Vector4[] = [];
    private wakeParams: THREE.Vector4[] = [];
    private _playerPrevX: number = 0;
    private _playerPrevZ: number = 0;
    private _playerWakeSmooth: number = 0;
    private rippleIndex: number = 0;
    private playerGroup: THREE.Group | null = null;
    private lastPlayerPos = new THREE.Vector3();
    private lightPosition = new THREE.Vector3(100, 500, 100);
    private playerWasInWater: boolean = false;
    private stepTimer: number = 0;
    private grounds: THREE.Mesh[] = [];

    // Pre-allocated array to prevent GC during ground uniform updates
    private _groundUniformData: THREE.Vector4[] = [];

    // Pre-allocated dynamic foam disturbance slots (e.g., sinking/submerged vehicles emitting surface foam)
    private _dynamicFoamX = new Float32Array(8);
    private _dynamicFoamZ = new Float32Array(8);
    private _dynamicFoamR = new Float32Array(8);
    private _dynamicFoamCount = 0;

    // Per-frame precomputed wave constants (eliminates redundant sqrt/mul inside checkBuoyancy!)
    private _normDirX: number = 1.0;
    private _normDirY: number = 0.0;
    private _waveStrength: number = 0.6;
    private _phaseT1: number = 0.0;
    private _phaseT2: number = 0.0;
    private _lastWaveNow: number = -1;
    private _lastSplashSoundMs: number = 0;
    private _splashPosScratch = new THREE.Vector3();

    // Instanced Vegetation
    private lilyPads: THREE.InstancedMesh | null = null;
    private lilyStems: THREE.InstancedMesh | null = null;
    private lilyFlowers: THREE.InstancedMesh | null = null;
    private seaweedMesh: THREE.InstancedMesh | null = null;

    // Internal dynamics disconnected from the Engine Wind
    private waterStrength: number = 2.0;
    private waterDirection: THREE.Vector2 = new THREE.Vector2(1, 0);
    private targetWaterStrength: number = 2.0;
    private targetWaterDirection: THREE.Vector2 = new THREE.Vector2(1, 0);
    private clarity: number = 1.0; // 0.0 = muddy, 1.0 = clear glass
    private rainIntensity: number = 0.0; // Smoothly ramps 0..1 when WeatherType.RAIN is active

    // Callbacks for GameSession
    private emitNoiseCb: ((pos: THREE.Vector3, type: NoiseType, radius?: number) => void) | null = null;
    private spawnParticleCb: ((x: number, y: number, z: number, type: FXParticleType, count: number, customMesh?: any, customVel?: any, color?: number, scale?: number) => void) | null = null;

    constructor(private scene: THREE.Scene) {
        for (let i = 0; i < WATER_SYSTEM.MAX_RIPPLES; i++) this.rippleData.push(new THREE.Vector4(0, 0, -1000, 0));
        for (let i = 0; i < WATER_SYSTEM.MAX_FLOATING_OBJECTS; i++) this.objectPositions.push(new THREE.Vector4(0, 0, 0, 0));
        for (let i = 0; i < 4; i++) {
            this.boatHulls.push(new THREE.Vector4(0, 0, 1, 0));
            this.boatHullSizes.push(new THREE.Vector4(0, 0, 0, 0));
        }
        for (let i = 0; i < 6; i++) {
            this.wakes.push(new THREE.Vector4(0, 0, 0, 1));
            this.wakeParams.push(new THREE.Vector4(0, 0, 0, 0));
        }
        for (let i = 0; i < 8; i++) this._groundUniformData.push(new THREE.Vector4(0, 0, 0, -1));
    }

    public populateFlora(flora: LakeFloraInstance[]): void {
        // Reset the pool index at the start of each call — all Matrix4s are safe to overwrite
        _floraMatPoolIdx = 0;

        const lilies: LakeFloraInstance[] = [];
        const seaweed: LakeFloraInstance[] = [];

        // Zero-GC loop instead of .filter()
        const floraLen = flora.length;
        for (let i = 0; i < floraLen; i++) {
            const f = flora[i];
            if (f.type === WaterFloraType.LILY) lilies.push(f);
            else if (f.type === WaterFloraType.SEAWEED) seaweed.push(f);
        }

        if (seaweed.length > 0) {
            let geo = (WaterSystem as any)._seaweedGeo as THREE.PlaneGeometry | undefined;
            if (!geo) {
                geo = new THREE.PlaneGeometry(0.3, 1.5, 2, 4);
                geo.translate(0, 0.75, 0);
                geo.userData.isSharedAsset = true;
                (WaterSystem as any)._seaweedGeo = geo;
            }

            const chunkBuckets = new Map<number, THREE.Matrix4[]>();
            const seaweedLen = seaweed.length;

            for (let i = 0; i < seaweedLen; i++) {
                const s = seaweed[i];
                const strands = 3 + Math.floor(Math.random() * 3);
                for (let j = 0; j < strands; j++) {
                    _sharedDummy.position.copy(s.position);
                    _sharedDummy.position.x += (Math.random() - 0.5) * 0.4;
                    _sharedDummy.position.z += (Math.random() - 0.5) * 0.4;
                    _sharedDummy.scale.set(s.scale.x, s.scale.y, s.scale.x);
                    _sharedDummy.rotation.y = s.rotationY + Math.random() * Math.PI;
                    _sharedDummy.updateMatrix();

                    const key = ChunkManager.getSmiKey(ChunkManager.getCoordIndex(_sharedDummy.position.x), ChunkManager.getCoordIndex(_sharedDummy.position.z));
                    let bucket = chunkBuckets.get(key);
                    if (!bucket) {
                        bucket = [];
                        chunkBuckets.set(key, bucket);
                    }
                    if (_floraMatPoolIdx >= _floraMatPool.length) _floraMatPool.push(new THREE.Matrix4());
                    bucket.push(_floraMatPool[_floraMatPoolIdx++].copy(_sharedDummy.matrix));
                }
            }

            for (const [key, matrices] of chunkBuckets) {
                const ix = (key >> 8) | 0;
                const iz = (key & 0xFF) | 0;
                const mesh = new THREE.InstancedMesh(geo, MATERIALS.seaweed, matrices.length);
                mesh.userData.material = 'LEAVES';
                mesh.frustumCulled = true;
                mesh.renderOrder = 2;
                for (let i = 0; i < matrices.length; i++) mesh.setMatrixAt(i, matrices[i]);
                mesh.instanceMatrix.needsUpdate = true;
                ChunkManager.registerMesh(ix, iz, mesh);
            }
        }

        if (lilies.length > 0) {
            let padGeo = (WaterSystem as any)._padGeo as THREE.CylinderGeometry | undefined;
            let stemGeo = (WaterSystem as any)._stemGeo as THREE.CylinderGeometry | undefined;
            let flowerGeo = (WaterSystem as any)._flowerGeo as THREE.ConeGeometry | undefined;
            if (!padGeo || !stemGeo || !flowerGeo) {
                padGeo = new THREE.CylinderGeometry(0.5, 0.5, 0.05, 8);
                padGeo.userData.isSharedAsset = true;
                const stemLength = 1.5;
                stemGeo = new THREE.CylinderGeometry(0.03, 0.03, stemLength, 4);
                stemGeo.translate(0, -stemLength / 2, 0);
                stemGeo.userData.isSharedAsset = true;
                flowerGeo = new THREE.ConeGeometry(0.15, 0.2, 5);
                flowerGeo.userData.isSharedAsset = true;
                (WaterSystem as any)._padGeo = padGeo;
                (WaterSystem as any)._stemGeo = stemGeo;
                (WaterSystem as any)._flowerGeo = flowerGeo;
            }

            const chunkBuckets = new Map<number, { matrices: THREE.Matrix4[], flowerMatrices: THREE.Matrix4[] }>();
            const liliesLen = lilies.length;

            for (let i = 0; i < liliesLen; i++) {
                const l = lilies[i];
                const key = ChunkManager.getSmiKey(ChunkManager.getCoordIndex(l.position.x), ChunkManager.getCoordIndex(l.position.z));
                let bucket = chunkBuckets.get(key);
                if (!bucket) {
                    bucket = { matrices: [], flowerMatrices: [] };
                    chunkBuckets.set(key, bucket);
                }

                _sharedDummy.position.copy(l.position);
                _sharedDummy.rotation.y = l.rotationY;
                _sharedDummy.scale.set(l.scale.x, 1, l.scale.z * 0.8);
                _sharedDummy.updateMatrix();
                if (_floraMatPoolIdx >= _floraMatPool.length) _floraMatPool.push(new THREE.Matrix4());
                const mat = _floraMatPool[_floraMatPoolIdx++].copy(_sharedDummy.matrix);
                bucket.matrices.push(mat);

                if (Math.random() > 0.6) {
                    _sharedDummyFlower.copy(_sharedDummy);
                    _sharedDummyFlower.position.x += 0.1 * l.scale.x;
                    _sharedDummyFlower.position.y += 0.1;
                    _sharedDummyFlower.position.z += 0.1 * l.scale.z;
                    _sharedDummyFlower.rotation.set((Math.random() - 0.5) * 0.4, 0, (Math.random() - 0.5) * 0.4);
                    _sharedDummyFlower.updateMatrix();
                    if (_floraMatPoolIdx >= _floraMatPool.length) _floraMatPool.push(new THREE.Matrix4());
                    bucket.flowerMatrices.push(_floraMatPool[_floraMatPoolIdx++].copy(_sharedDummyFlower.matrix));
                }
            }

            for (const [key, data] of chunkBuckets) {
                const ix = (key >> 8) | 0;
                const iz = (key & 0xFF) | 0;

                const pads = new THREE.InstancedMesh(padGeo, MATERIALS.waterLily, data.matrices.length);
                pads.frustumCulled = true;
                pads.userData.material = 'PLANT';
                for (let i = 0; i < data.matrices.length; i++) {
                    pads.setMatrixAt(i, data.matrices[i]);
                    pads.setColorAt(i, _sharedWhiteColor);
                }
                pads.instanceMatrix.needsUpdate = true;
                ChunkManager.registerMesh(ix, iz, pads);

                const stems = new THREE.InstancedMesh(stemGeo, MATERIALS.seaweed, data.matrices.length);
                stems.frustumCulled = true;
                for (let i = 0; i < data.matrices.length; i++) stems.setMatrixAt(i, data.matrices[i]);
                stems.instanceMatrix.needsUpdate = true;
                ChunkManager.registerMesh(ix, iz, stems);

                if (data.flowerMatrices.length > 0) {
                    const flowers = new THREE.InstancedMesh(flowerGeo, MATERIALS.waterLilyFlower, data.flowerMatrices.length);
                    flowers.frustumCulled = true;
                    for (let i = 0; i < data.flowerMatrices.length; i++) {
                        flowers.setMatrixAt(i, data.flowerMatrices[i]);
                        flowers.setColorAt(i, _sharedWhiteColor);
                    }
                    flowers.instanceMatrix.needsUpdate = true;
                    ChunkManager.registerMesh(ix, iz, flowers);
                }
            }
        }
    }

    public addWaterBody(type: WaterBodyType, x: number, z: number, width: number, depth: number, options?: any): WaterBody {
        const preset = WATER_BODY_PRESETS[type];
        const shape = options?.shape ?? preset.shape;

        const surface = new WaterSurface(
            x, z, width, depth, shape,
            this.rippleData, this.objectPositions,
            this.boatHulls, this.boatHullSizes,
            this.wakes, this.wakeParams
        );
        this.surfaces.push(surface);
        this.scene.add(surface.mesh);

        const body = new WaterBody(type, surface, {
            ...preset,
            shape,
            maxDepth: options?.maxDepth ?? preset.maxDepth
        });
        this.waterBodies.push(body);

        // Notify GroundSystem so it can gate buoyancy queries spatially.
        // Uses the raw width/depth — GroundSystem handles the half-extents itself.
        if (this._groundRef) this._groundRef.registerWaterZone(x, z, width, depth);
        this.updateGroundUniforms();
        return body;
    }



    public setWaterDynamics(strength: number, direction: THREE.Vector2): void {
        this.targetWaterStrength = strength * 10.0;
        if (direction.lengthSq() > 0.0001) {
            this.targetWaterDirection.copy(direction).normalize();
        }
    }

    public setClarity(clarity: number): void {
        this.clarity = Math.max(0.0, Math.min(1.0, clarity));
        for (let i = 0; i < this.surfaces.length; i++) {
            if (this.surfaces[i].material.uniforms.uClarity) {
                this.surfaces[i].material.uniforms.uClarity.value = this.clarity;
            }
        }
    }

    public sync(params: { clarity?: number, waterLevel?: number }) {
        if (params.clarity !== undefined) this.setClarity(params.clarity);
    }

    public registerGround(mesh: THREE.Mesh): void {
        if (this.grounds.includes(mesh)) return;
        this.grounds.push(mesh);
        this.updateGroundUniforms();
    }

    private updateGroundUniforms(): void {
        // Zero-GC: Mutate the pre-allocated cache array instead of creating a new one
        for (let i = 0; i < 8; i++) {
            if (i < this.waterBodies.length) {
                const b = this.waterBodies[i];
                this._groundUniformData[i].set(
                    b.surface.bounds.x,
                    b.surface.bounds.z,
                    b.surface.bounds.width * 0.5, // radius
                    b.def.shape === WaterShape.CIRCLE ? 1.0 : 0.0
                );
            } else {
                this._groundUniformData[i].set(0, 0, 0, -1); // Inactive
            }
        }

        for (const g of this.grounds) {
            const mat = g.material as THREE.MeshStandardMaterial;
            if (mat.userData.uWaterBodies) {
                // VERY IMPORTANT: Mutate the existing array to not break Three.js uniform binding!
                const targetArray = mat.userData.uWaterBodies.value as THREE.Vector4[];
                for (let i = 0; i < 8; i++) {
                    targetArray[i].copy(this._groundUniformData[i]);
                }
            }
        }
    }

    public setLightPosition(pos: THREE.Vector3): void {
        this.lightPosition.copy(pos);
        for (let i = 0; i < this.surfaces.length; i++) {
            this.surfaces[i].material.uniforms.uLightPosition.value.copy(this.lightPosition);
        }
    }

    public getBuoyancyResult() {
        return _buoyancyResult;
    }

    /**
     * Registers a transient surface foam disturbance for the current frame (e.g. bubbling sunken vehicle).
     * Zero-GC: cleared at the end of WaterSystem.update().
     */
    public pushSurfaceFoam(x: number, z: number, radius: number): void {
        if (this._dynamicFoamCount < 8) {
            const idx = this._dynamicFoamCount++;
            this._dynamicFoamX[idx] = x;
            this._dynamicFoamZ[idx] = z;
            this._dynamicFoamR[idx] = radius;
        }
    }

    /**
     * Central SSoT for water splashes, ripples, bubbles, spatial audio & AI noise.
     * Replaces duplicated ripple/particle/sound snippets across entities, vehicles & projectiles.
     */
    public emitSplash(type: WaterSplashType, x: number, z: number, now: number, intensity: number = 1.0): void {
        const surfaceY = _buoyancyResult.inWater ? _buoyancyResult.waterLevel : 0.35;

        switch (type) {
            case WaterSplashType.STEP:
                this.spawnRipple(x, z, now, 0.55 * intensity);
                if (this.spawnParticleCb && Math.random() < 0.35) {
                    this.spawnParticleCb(x, surfaceY, z, FXParticleType.SPLASH, 1 + (intensity > 1.2 ? 1 : 0));
                }
                break;

            case WaterSplashType.SWIM:
                this.spawnRipple(x, z, now, 0.75 * intensity);
                if (this.spawnParticleCb && Math.random() < 0.45) {
                    this.spawnParticleCb(x, surfaceY, z, FXParticleType.SPLASH, 2);
                }
                break;

            case WaterSplashType.SURFACE_BREAK:
                this.spawnExplosionRipple(x, z, now, 1.5 * intensity);
                if (this.spawnParticleCb) {
                    this.spawnParticleCb(x, surfaceY + 0.1, z, FXParticleType.SPLASH, Math.max(4, Math.round(7 * intensity)));
                }
                if (now - this._lastSplashSoundMs > 180) {
                    this._lastSplashSoundMs = now;
                    this._splashPosScratch.set(x, surfaceY, z);
                    audioEngine.playSpatialSound(SoundID.WATER_SPLASH, this._splashPosScratch, Math.min(1.0, 0.6 * intensity), 45);
                }
                break;

            case WaterSplashType.BUBBLE:
                this.spawnRipple(x, z, now, 0.42 * intensity);
                this.pushSurfaceFoam(x, z, 2.2 * intensity);
                if (this.spawnParticleCb) {
                    // Rising white foam/bubble puffs breaking at surface
                    this.spawnParticleCb(x, surfaceY + 0.05, z, FXParticleType.SPLASH, Math.max(1, Math.round(2 * intensity)), undefined, undefined, 0xdff6ff, 0.65);
                }
                break;

            case WaterSplashType.VEHICLE_PLUNGE: {
                const clamped = Math.max(0.6, Math.min(3.5, intensity));
                this.spawnExplosionRipple(x, z, now, 2.4 * clamped);
                this.pushSurfaceFoam(x, z, 3.6 + clamped);
                if (this.spawnParticleCb) {
                    const count = Math.round(12 + clamped * 10);
                    this.spawnParticleCb(x, surfaceY + 0.15, z, FXParticleType.SPLASH, count, undefined, undefined, 0xd8f3ff, 1.15 + clamped * 0.25);
                    this.spawnParticleCb(x, surfaceY + 0.25, z, FXParticleType.SMOKE, Math.round(4 + clamped * 2), undefined, undefined, 0xe8f6ff, 0.9);
                }
                this._splashPosScratch.set(x, surfaceY, z);
                audioEngine.playSpatialSound(SoundID.WATER_SPLASH, this._splashPosScratch, Math.min(1.0, 0.65 + clamped * 0.15), 80, 0.72);
                if (this.emitNoiseCb) {
                    this.emitNoiseCb(this._splashPosScratch, NoiseType.OTHER, 35 + clamped * 15);
                }
                break;
            }

            case WaterSplashType.PROJECTILE:
                this.spawnRipple(x, z, now, 0.9 * intensity);
                if (this.spawnParticleCb) {
                    this.spawnParticleCb(x, surfaceY + 0.1, z, FXParticleType.SPLASH, Math.round(6 * intensity));
                }
                if (now - this._lastSplashSoundMs > 120) {
                    this._lastSplashSoundMs = now;
                    this._splashPosScratch.set(x, surfaceY, z);
                    audioEngine.playSpatialSound(SoundID.WATER_SPLASH, this._splashPosScratch, Math.min(0.85, 0.45 * intensity), 50);
                }
                break;

            case WaterSplashType.EXPLOSION:
                this.spawnExplosionRipple(x, z, now, 4.5 * intensity);
                if (this.spawnParticleCb) {
                    this.spawnParticleCb(x, surfaceY + 0.2, z, FXParticleType.SPLASH, Math.round(18 * intensity), undefined, undefined, 0xcceeff, 1.4);
                }
                break;

            case WaterSplashType.BOSS_STEP:
                this.spawnRipple(x, z, now, 2.1 * intensity);
                if (this.spawnParticleCb) {
                    this.spawnParticleCb(x, surfaceY + 0.1, z, FXParticleType.SPLASH, 5, undefined, undefined, 0xdaf2ff, 1.15);
                }
                if (now - this._lastSplashSoundMs > 280) {
                    this._lastSplashSoundMs = now;
                    this._splashPosScratch.set(x, surfaceY, z);
                    audioEngine.playSpatialSound(SoundID.WATER_SPLASH, this._splashPosScratch, 0.75, 65, 0.7);
                }
                break;

            case WaterSplashType.ELECTRIC_ARC:
                this.spawnRipple(x, z, now, 0.9 * intensity);
                if (this.spawnParticleCb) {
                    this.spawnParticleCb(x, surfaceY + 0.15, z, FXParticleType.ELECTRIC_FLASH, 2, undefined, undefined, 0x77ffff, 1.0);
                    this.spawnParticleCb(x, surfaceY + 0.15, z, FXParticleType.SPARK, 4, undefined, undefined, 0x55eeff, 0.95);
                }
                break;
        }
    }

    private _syncFrameWaveConstants(now: number): void {
        if (this._lastWaveNow === now) return;
        this._lastWaveNow = now;
        const dirX = this.waterDirection.x;
        const dirY = this.waterDirection.y;
        const lenSq = dirX * dirX + dirY * dirY;
        if (lenSq > 0.0001) {
            const invLen = 1.0 / Math.sqrt(lenSq);
            this._normDirX = dirX * invLen;
            this._normDirY = dirY * invLen;
        } else {
            this._normDirX = 1.0;
            this._normDirY = 0.0;
        }
        this._waveStrength = 0.4 + (this.waterStrength * 0.1);
        const speedFactor = 0.5 + this._waveStrength * 0.5;
        this._phaseT1 = now * 0.0012 * speedFactor;
        this._phaseT2 = now * 0.0009 * speedFactor;
    }

    public update(session: GameSessionLogic, delta: number, simTime: number, renderTime: number): void {
        const bLen = this.waterBodies.length;
        if (bLen === 0) {
            this._dynamicFoamCount = 0;
            return;
        }

        // Auto-sync with Engine Wind
        const engine = session?.engine || WinterEngine.getInstance();
        if (engine && engine.systems.wind) {
            this.setWaterDynamics(engine.systems.wind.strength, engine.systems.wind.current);
        }

        // Apply water inertia (mass) - water reacts much slower than leaves
        this.waterStrength += (this.targetWaterStrength - this.waterStrength) * (delta * 0.05);
        this.waterDirection.lerp(this.targetWaterDirection, Math.min(1.0, delta * 0.02));

        // Precompute wave constants ONCE for the entire frame!
        this._syncFrameWaveConstants(renderTime);

        // Animate shared vegetation shaders directly with absolute zero-GC
        SHARED_WATER_VEG_UNIFORMS.uTime.value = renderTime * 0.001;
        SHARED_WATER_VEG_UNIFORMS.uWaterDirection.value.copy(this.waterDirection);
        SHARED_WATER_VEG_UNIFORMS.uWaveStrength.value = this._waveStrength;

        let objIdx = 0;
        let boatIdx = 0;
        let wakeIdx = 0;

        // --- 1. Fill Boat Hull Cutouts, Conical V-Wakes & Static Object Foam ---
        // Swimming player gets a conical V-wake behind them (NOT a circular halo!)
        if (this.playerGroup && !session?.state?.vehicle?.active) {
            const pPos = this.playerGroup.position;
            if (this.sampleWaterStatic(pPos.x, pPos.z)) {
                const isSwimming = !!session?.state?.player?.isSwimming;
                const pdx = pPos.x - this._playerPrevX;
                const pdz = pPos.z - this._playerPrevZ;
                const pSpeed = delta > 0.0001 ? Math.sqrt(pdx * pdx + pdz * pdz) / delta : 0;
                this._playerPrevX = pPos.x;
                this._playerPrevZ = pPos.z;
                const targetWake = isSwimming ? Math.min(1.0, pSpeed / 3.8) : Math.min(0.65, pSpeed / 4.5);
                this._playerWakeSmooth += (targetWake - this._playerWakeSmooth) * Math.min(1.0, 6.0 * delta);

                if (wakeIdx < 6 && this._playerWakeSmooth > 0.03) {
                    const fwdX = pSpeed > 0.25 ? (pdx / (pSpeed * delta)) : Math.sin(this.playerGroup.rotation.y);
                    const fwdZ = pSpeed > 0.25 ? (pdz / (pSpeed * delta)) : Math.cos(this.playerGroup.rotation.y);
                    this.wakes[wakeIdx].set(pPos.x, pPos.z, fwdX, fwdZ);
                    this.wakeParams[wakeIdx].set(this._playerWakeSmooth, isSwimming ? 5.8 : 3.2, isSwimming ? 0.55 : 0.42, 0.0);
                    wakeIdx++;
                } else if (!isSwimming && objIdx < WATER_SYSTEM.MAX_FLOATING_OBJECTS) {
                    this.objectPositions[objIdx++].set(pPos.x, pPos.z, 0.9, 0.55);
                }
            } else {
                this._playerPrevX = pPos.x;
                this._playerPrevZ = pPos.z;
                this._playerWakeSmooth = 0;
            }
        }

        // Swimming family members also get conical V-wakes behind them
        const familySys = session?.systems?.family || engine?.systems?.family;
        const familyMembers = familySys?.getMembers();
        if (familyMembers && Array.isArray(familyMembers) && !session?.state?.vehicle?.active) {
            for (let i = 0; i < familyMembers.length && wakeIdx < 6; i++) {
                const member = familyMembers[i];
                if (!member || !member.mesh || !member.following) continue;
                const mPos = member.mesh.position;
                const ud = member.mesh.userData;
                if (this.sampleWaterStatic(mPos.x, mPos.z)) {
                    const lx = ud._wakePrevX ?? mPos.x;
                    const lz = ud._wakePrevZ ?? mPos.z;
                    const mdx = mPos.x - lx;
                    const mdz = mPos.z - lz;
                    const mSpeed = delta > 0.0001 ? Math.sqrt(mdx * mdx + mdz * mdz) / delta : 0;
                    ud._wakePrevX = mPos.x;
                    ud._wakePrevZ = mPos.z;
                    const prevSmooth = ud._wakeSmooth || 0;
                    const smooth = prevSmooth + (Math.min(0.9, mSpeed / 3.8) - prevSmooth) * Math.min(1.0, 6.0 * delta);
                    ud._wakeSmooth = smooth;
                    if (smooth > 0.03) {
                        const fwdX = mSpeed > 0.25 ? (mdx / (mSpeed * delta)) : Math.sin(member.mesh.rotation.y);
                        const fwdZ = mSpeed > 0.25 ? (mdz / (mSpeed * delta)) : Math.cos(member.mesh.rotation.y);
                        this.wakes[wakeIdx].set(mPos.x, mPos.z, fwdX, fwdZ);
                        this.wakeParams[wakeIdx].set(smooth, 4.6, 0.45, 0.0);
                        wakeIdx++;
                    }
                } else {
                    ud._wakePrevX = mPos.x;
                    ud._wakePrevZ = mPos.z;
                    ud._wakeSmooth = 0;
                }
            }
        }

        // Dynamic surface foam sources (e.g., sinking/submerged bubbling vehicles)
        for (let i = 0; i < this._dynamicFoamCount && objIdx < WATER_SYSTEM.MAX_FLOATING_OBJECTS; i++) {
            this.objectPositions[objIdx++].set(this._dynamicFoamX[i], this._dynamicFoamZ[i], this._dynamicFoamR[i], 1.0);
        }
        this._dynamicFoamCount = 0;

        for (let i = 0; i < bLen; i++) {
            const props = this.waterBodies[i].floatingProps;
            for (let j = 0; j < props.length; j++) {
                const p = props[j];
                if (p.userData.isBoat) {
                    // Register tapered hull cutout (prevents water/waves clipping through the wooden floor!)
                    if (boatIdx < 4) {
                        const yaw = p.rotation.y;
                        this.boatHulls[boatIdx].set(p.position.x, p.position.z, Math.cos(yaw), Math.sin(yaw));
                        // Matches VehicleGenerator.createBoat() dimensions (S = 1.5 -> halfW ~ 1.72, halfL ~ 4.45)
                        this.boatHullSizes[boatIdx].set(1.72, 4.45, 1.0, 0.0);
                        boatIdx++;
                    }
                    // Register conical V-wake behind the boat stern when moving!
                    if (wakeIdx < 6) {
                        const vel = (p.userData.state?.velocity || p.userData.velocity) as THREE.Vector3 | undefined;
                        const speed = vel ? Math.sqrt(vel.x * vel.x + vel.z * vel.z) : 0;
                        const prevSmooth = p.userData._boatWakeSmooth || 0;
                        const smooth = prevSmooth + (Math.min(1.0, speed / 8.0) - prevSmooth) * Math.min(1.0, 5.0 * delta);
                        p.userData._boatWakeSmooth = smooth;
                        if (smooth > 0.025) {
                            const fwdX = Math.sin(p.rotation.y);
                            const fwdZ = Math.cos(p.rotation.y);
                            // Anchor wake right at the boat's stern transom
                            const sternX = p.position.x - fwdX * 3.6;
                            const sternZ = p.position.z - fwdZ * 3.6;
                            this.wakes[wakeIdx].set(sternX, sternZ, fwdX, fwdZ);
                            this.wakeParams[wakeIdx].set(smooth, 7.5 + smooth * 6.5, 1.55, 1.0);
                            wakeIdx++;
                        }
                    }
                    continue;
                }
                if (objIdx < WATER_SYSTEM.MAX_FLOATING_OBJECTS) {
                    const radius = p.userData.radius || 1.8;
                    this.objectPositions[objIdx++].set(p.position.x, p.position.z, radius, 1.0);
                }
            }

            const sources = this.waterBodies[i].splashSources;
            for (let j = 0; j < sources.length; j++) {
                if (objIdx < WATER_SYSTEM.MAX_FLOATING_OBJECTS) {
                    const p = sources[j];
                    if (p.userData.isRegisteredWaterProp) continue;

                    const radius = p.userData.radius || 3.0;
                    this.objectPositions[objIdx++].set(p.position.x, p.position.z, radius, 1.0);
                }
            }
        }
        for (let i = objIdx; i < WATER_SYSTEM.MAX_FLOATING_OBJECTS; i++) this.objectPositions[i].set(0, 0, 0, 0);
        for (let i = boatIdx; i < 4; i++) this.boatHullSizes[i].set(0, 0, 0, 0);
        for (let i = wakeIdx; i < 6; i++) this.wakeParams[i].set(0, 0, 0, 0);

        // --- 2. Update Surfaces ---
        let skyLightColor: THREE.Color | null = null;
        let skyLightIntensity = 1.0;
        if (engine && engine.systems.sky) {
            skyLightColor = engine.systems.sky.skyLight.color;
            skyLightIntensity = engine.systems.sky.skyLight.intensity;
        }

        const pGroup = this.playerGroup;
        const flOn = !!(session?.state?.ui?.flashlightOn);
        const flRotY = pGroup ? pGroup.rotation.y : 0;
        const flDx = Math.sin(flRotY);
        const flDz = Math.cos(flRotY);

        // Auto-sync raindrop ripple intensity with WeatherSystem (works in Camp & all Sectors!)
        const isRaining = engine?.systems?.weather?.type === WeatherType.RAIN;
        const targetRain = isRaining ? 1.0 : 0.0;
        this.rainIntensity += (targetRain - this.rainIntensity) * Math.min(1.0, delta * 2.0);

        for (let i = 0; i < this.surfaces.length; i++) {
            this.surfaces[i].update(renderTime);

            const u = this.surfaces[i].material.uniforms;
            if (u.uClarity) {
                u.uClarity.value = this.clarity;
            }
            if (u.uRainIntensity) {
                u.uRainIntensity.value = this.rainIntensity;
            }

            // Sync with internal strength and direction
            u.uWaveStrength.value = 0.4 + (this.waterStrength * 0.1);
            if (u.uWaterDirection) {
                u.uWaterDirection.value.copy(this.waterDirection);
            }

            // Sync sky lighting color & intensity
            if (skyLightColor) {
                u.uSkyLightColor.value.copy(skyLightColor);
            }
            u.uSkyLightIntensity.value = skyLightIntensity;

            // AquaLibra-style dynamic flashlight cone caustics & glints on water surface
            if (u.uFlashlightPos && u.uFlashlightDir) {
                if (pGroup && flOn) {
                    u.uFlashlightPos.value.set(pGroup.position.x, pGroup.position.y + 1.8, pGroup.position.z, 26.0);
                    u.uFlashlightDir.value.set(flDx, -0.15, flDz, 1.35);
                } else {
                    u.uFlashlightDir.value.w = 0.0;
                }
            }
        }

        // --- 3. Body Physics & Splashes ---
        for (let i = 0; i < bLen; i++) {
            const body = this.waterBodies[i];
            this.updateBodyPhysics(body, delta, renderTime);
            this.updateSplashSources(body, delta, renderTime);
        }

        this.updateEntitiesWaterLogic(session, delta, renderTime);

        // Ripples and splashes for moving objects
        for (let i = 0; i < bLen; i++) {
            const props = this.waterBodies[i].floatingProps;
            for (let j = 0; j < props.length; j++) {
                const p = props[j];
                const vel = p.userData.velocity as THREE.Vector3;
                const speedSq = vel ? vel.lengthSq() : 0;
                const isPassive = p.userData.isBall; // Water lilies

                if (speedSq > 0.1 && !isPassive) {
                    // Throttling: Only run splash/sound if the cooldown time has passed
                    if (!p.userData.nextSplash || renderTime > p.userData.nextSplash) {
                        // Boats use the conical V-wake shader instead of circular ripples!
                        if (!p.userData.isBoat) {
                            this.spawnRipple(p.position.x, p.position.z, renderTime, 0.55);
                        }

                        // Generate splash particles if moving very fast (e.g. boat driving)
                        if (speedSq > 10.0 && this.spawnParticleCb && Math.random() < 0.6) {
                            this.spawnParticleCb(p.position.x, p.position.y + 0.2, p.position.z, FXParticleType.SPLASH, 3);
                        }

                        p.userData.nextSplash = renderTime + 200;
                    }
                }
            }
        }
    }

    private updateBodyPhysics(body: WaterBody, dt: number, now: number): void {
        const props = body.floatingProps;
        const len = props.length;
        const pPos = this.playerGroup?.position;
        const throttleSq = SPATIAL_CONFIG.AI_THROTTLED_RADIUS_SQ;

        for (let i = 0; i < len; i++) {
            const prop = props[i];

            // --- DISTANCE GATING ---
            if (pPos) {
                const dx = prop.position.x - pPos.x;
                const dz = prop.position.z - pPos.z;
                if (dx * dx + dz * dz > throttleSq) continue;
            }

            const vel = prop.userData.velocity as THREE.Vector3;
            const isPassive = !!prop.userData.isBall;
            // Single-pass buoyancy + analytical wave slope (eliminates 2 extra checkBuoyancy calls per prop!)
            this.checkBuoyancy(prop.position.x, prop.position.y, prop.position.z, now, !isPassive);
            vel.y -= 19.8 * dt;

            if (_buoyancyResult.inWater) {
                // Make floating objects bounce with the waves using a strong spring force
                const isHeavy = prop.userData.vehicleDef || (prop.userData.mass && prop.userData.mass > 10);

                // Specific floatOffset logic
                let floatOffset = -0.1;
                if (prop.userData.floatOffset !== undefined) floatOffset = prop.userData.floatOffset;
                else if (prop.userData.isBoat) floatOffset = 0.5; // Lift boat out of the water
                else if (isHeavy) floatOffset = 0.0;

                const targetY = _buoyancyResult.waterLevel + floatOffset;

                // Waterlilies smoothly lerp to the surface to prevent "hysterical bouncing"
                if (isPassive) {
                    prop.position.y += (targetY - prop.position.y) * Math.min(1.0, 8.0 * dt);
                    vel.y = 0;
                    vel.x *= 0.85;
                    vel.z *= 0.85;
                } else {
                    // Standard elastic physics
                    const diffY = targetY - prop.position.y;
                    const springForce = isHeavy ? 15.0 : 40.0;
                    vel.y += diffY * springForce * dt;
                    vel.y *= 0.85;

                    // Let vehicles keep their momentum (driven by VehicleMovementSystem), 
                    // but apply 85% friction to regular floating props.
                    if (!isHeavy) {
                        vel.x *= 0.85;
                        vel.z *= 0.85;
                    }

                    // Coupled analytical wave-slope pitch & roll rocking (Zero extra buoyancy calls!)
                    const slopeScale = isHeavy ? 0.85 : 1.15;
                    const slopeX = Math.max(-0.32, Math.min(0.32, _buoyancyResult.slopeX * slopeScale));
                    const slopeZ = Math.max(-0.32, Math.min(0.32, _buoyancyResult.slopeZ * slopeScale));
                    const rockSmooth = Math.min(1.0, (isHeavy ? 3.5 : 6.0) * dt);
                    prop.rotation.z += (slopeX - prop.rotation.z) * rockSmooth;
                    prop.rotation.x += (slopeZ - prop.rotation.x) * rockSmooth;
                }

                // Shallow ground scraping (Stranding in the water)
                if (prop.position.y < _buoyancyResult.groundY) {
                    prop.position.y = _buoyancyResult.groundY;
                    vel.y = 0;
                    vel.x *= 0.8; // High friction scraping on the bed
                    vel.z *= 0.8;
                }
            } else {
                // Out of water bounds (stranding on land)
                if (prop.position.y < 0) { // Assuming land bounds are mostly Y=0
                    prop.position.y = 0;
                    vel.y = 0;
                    vel.x *= 0.7; // Dry land friction
                    vel.z *= 0.7;
                }
            }
            prop.position.addScaledVector(vel, dt);
            prop.updateMatrixWorld();
        }
    }

    private updateSplashSources(body: WaterBody, dt: number, now: number): void {
        // Ambient ripples completely silenced for calm lake surface
    }

    private updateEntitiesWaterLogic(session: GameSessionLogic, dt: number, now: number): void {
        // 1. Player ripples (2D XZ movement check, uses fast static bounds!)
        if (this.playerGroup && !session?.state?.vehicle?.active) {
            const pos = this.playerGroup.position;
            if (this.sampleWaterStatic(pos.x, pos.z)) {
                const dx = pos.x - this.lastPlayerPos.x;
                const dz = pos.z - this.lastPlayerPos.z;
                const distSq = dx * dx + dz * dz;

                if (distSq > 0.49) { // ~0.7m movement threshold
                    // Swimmers use the conical V-wake shader; only emit splash particles + audio (no circular ripple!)
                    if (session?.state?.player?.isSwimming) {
                        if (this.spawnParticleCb && Math.random() < 0.5) {
                            this.spawnParticleCb(pos.x, _buoyancyResult.baseWaterLevel + 0.05, pos.z, FXParticleType.SPLASH, 2);
                        }
                    } else {
                        this.emitSplash(WaterSplashType.STEP, pos.x, pos.z, now, 0.85);
                    }
                    this.lastPlayerPos.copy(pos);
                    this.stepTimer = 0;
                } else if (distSq < 0.001) {
                    this.stepTimer += dt;
                    if (this.stepTimer > 0.65) {
                        this.spawnRipple(pos.x, pos.z, now, 0.30);
                        this.stepTimer = 0;
                        this.lastPlayerPos.copy(pos);
                    }
                }
            } else {
                this.lastPlayerPos.copy(pos);
            }
        }

        if (!session) return;

        // 2. Active Vehicle interaction (boats use conical V-wakes; land vehicles in shallow water still splash)
        const vehicleMesh = session.state?.vehicle?.mesh;
        if (vehicleMesh) {
            const vPos = vehicleMesh.position;
            if (this.sampleWaterStatic(vPos.x, vPos.z)) {
                const vel = vehicleMesh.userData.state?.velocity || vehicleMesh.userData.velocity;
                const speedSq = vel ? (vel.x * vel.x + vel.z * vel.z) : 0;
                if (speedSq > 0.25) {
                    if (!vehicleMesh.userData.nextWaterRipple || now > vehicleMesh.userData.nextWaterRipple) {
                        if (!vehicleMesh.userData.isBoat) {
                            this.spawnRipple(vPos.x, vPos.z, now, 1.1);
                        }
                        if (this.spawnParticleCb && speedSq > 4.0) {
                            this.spawnParticleCb(vPos.x, _buoyancyResult.baseWaterLevel + 0.1, vPos.z, FXParticleType.SPLASH, 3);
                        }
                        vehicleMesh.userData.nextWaterRipple = now + 180;
                    }
                }
            }
        }

        // 3. Family Members (Zero-GC scalar tracking, 2D XZ)
        const engine = session?.engine || WinterEngine.getInstance();
        const familySys = session?.systems?.family || engine?.systems?.family;
        const familyMembers = familySys?.getMembers();
        if (familyMembers && Array.isArray(familyMembers)) {
            for (let i = 0; i < familyMembers.length; i++) {
                const member = familyMembers[i];
                if (member && member.mesh && member.following && !session.state?.vehicle?.active) {
                    const mPos = member.mesh.position;
                    if (this.sampleWaterStatic(mPos.x, mPos.z)) {
                        const ud = member.mesh.userData;
                        const lx = ud._lastWaterX ?? (mPos.x + 99);
                        const lz = ud._lastWaterZ ?? (mPos.z + 99);
                        const dx = mPos.x - lx;
                        const dz = mPos.z - lz;
                        if (dx * dx + dz * dz > 0.49) {
                            this.emitSplash(WaterSplashType.STEP, mPos.x, mPos.z, now, 0.85);
                            ud._lastWaterX = mPos.x;
                            ud._lastWaterZ = mPos.z;
                        }
                    }
                }
            }
        }
        // Note: Enemy & Boss water ripples/splashes are driven directly from EnemyAI (no duplicate spatial query!)
    }

    public spawnRipple(x: number, z: number, now: number, strength: number = 1.0): void {
        this.rippleData[this.rippleIndex].set(x, z, now, strength);
        this.rippleIndex = (this.rippleIndex + 1) % WATER_SYSTEM.MAX_RIPPLES;
    }

    public spawnExplosionRipple(x: number, z: number, now: number, strength: number = 1.0): void {
        this.spawnRipple(x, z, now, strength);
        this.rippleData[this.rippleIndex].set(x, z, now * 2.0, strength / 2.0);
        this.rippleIndex = (this.rippleIndex + 1) % WATER_SYSTEM.MAX_RIPPLES;
    }

    /**
     * Fast Zero-GC check whether world coordinate (x, z) lies inside any registered water body.
     * Used by FXSystem to prevent ground decals (blood puddles, scorch marks, cracks, footprints) from spawning on water!
     */
    public isPointInWater(x: number, z: number, margin: number = 0): boolean {
        const len = this.waterBodies.length;
        for (let i = 0; i < len; i++) {
            const body = this.waterBodies[i];
            const b = body.surface.bounds;
            if (body.def.shape === WaterShape.CIRCLE) {
                const dx = x - b.x;
                const dz = z - b.z;
                const r = b.width * 0.5 + margin;
                if (dx * dx + dz * dz <= r * r) return true;
            } else {
                const halfW = b.width * 0.5 + margin;
                const halfD = b.depth * 0.5 + margin;
                if (Math.abs(x - b.x) <= halfW && Math.abs(z - b.z) <= halfD) return true;
            }
        }
        return false;
    }

    /**
     * Ultra-fast Zero-GC static water query (ZERO Math.sin / Math.pow!).
     * Populates _buoyancyResult with inWater, groundY, baseWaterLevel, flatDepth, maxDepth & edgeDist.
     * Ideal for wading/swimming/drowning, boss bed-walking, Arc-Cannon conductivity, decals & projectiles.
     */
    public sampleWaterStatic(x: number, z: number): boolean {
        _buoyancyResult.inWater = false;
        _buoyancyResult.depth = 0;
        _buoyancyResult.flatDepth = 0;
        _buoyancyResult.maxDepth = 0;
        _buoyancyResult.groundY = 0;
        _buoyancyResult.baseWaterLevel = 0.35;
        _buoyancyResult.waterLevel = 0.35;
        _buoyancyResult.edgeDist = 0;
        _buoyancyResult.slopeX = 0;
        _buoyancyResult.slopeZ = 0;

        const len = this.waterBodies.length;
        if (len === 0) return false;

        for (let i = 0; i < len; i++) {
            const body = this.waterBodies[i];
            const b = body.surface.bounds;
            let inBounds = false;
            let edgeDist = 0;

            if (body.def.shape === WaterShape.CIRCLE) {
                const dx = x - b.x;
                const dz = z - b.z;
                const distSq = dx * dx + dz * dz;
                const radius = b.width * 0.5;
                if (distSq < radius * radius) {
                    inBounds = true;
                    edgeDist = radius - Math.sqrt(distSq);
                }
            } else {
                const halfW = b.width * 0.5;
                const halfD = b.depth * 0.5;
                const dx = Math.abs(x - b.x);
                const dz = Math.abs(z - b.z);
                if (dx <= halfW && dz <= halfD) {
                    inBounds = true;
                    edgeDist = Math.min(halfW - dx, halfD - dz);
                }
            }

            if (inBounds) {
                _buoyancyResult.inWater = true;
                _buoyancyResult.maxDepth = body.def.maxDepth;
                _buoyancyResult.edgeDist = edgeDist;

                const dropZone = 10.0;
                let groundY = 0;
                if (edgeDist >= dropZone) {
                    groundY = -body.def.maxDepth;
                } else if (edgeDist > 0) {
                    const t = edgeDist / dropZone;
                    groundY = -body.def.maxDepth * (t * t);
                }
                _buoyancyResult.groundY = groundY;
                _buoyancyResult.flatDepth = 0.35 - groundY;
                return true;
            }
        }
        return false;
    }

    public checkBuoyancy(x: number, y: number, z: number, now: number, computeSlope: boolean = false): void {
        if (!this.sampleWaterStatic(x, z)) return;

        // Reuse frame-cached normalized wind direction, strength & phase offsets (zero sqrt!)
        this._syncFrameWaveConstants(now);

        const waveScale = 0.45;
        const phaseWind = (x * this._normDirX + z * this._normDirY) * waveScale;
        const angle1 = phaseWind - this._phaseT1;
        const angle2 = phaseWind * 0.7 - this._phaseT2;

        const sin1 = Math.sin(angle1) * 0.5 + 0.5;
        const sin2 = Math.sin(angle2) * 0.5 + 0.5;

        const w1 = pow(sin1, 3.2) * 0.45;
        const w2 = pow(sin2, 2.5) * 0.35;

        const edgeDist = _buoyancyResult.edgeDist;
        let edgeDampen = 1.0;
        if (edgeDist <= 0) edgeDampen = 0;
        else if (edgeDist < 2.0) {
            const t = edgeDist / 2.0;
            edgeDampen = t * t * (3.0 - 2.0 * t); // smoothstep
        }

        const amp = this._waveStrength * edgeDampen;
        _buoyancyResult.waterLevel = 0.35 + ((w1 + w2) * amp);
        _buoyancyResult.depth = _buoyancyResult.waterLevel - y;

        // Analytical wave gradient (eliminates 2 extra checkBuoyancy calls per boat/floating prop!)
        if (computeSlope && amp > 0.001) {
            const dw1 = 3.2 * 0.45 * pow(sin1, 2.2) * (0.5 * Math.cos(angle1));
            const dw2 = 2.5 * 0.35 * pow(sin2, 1.5) * (0.35 * Math.cos(angle2));
            const dHdPhase = (dw1 + dw2) * amp * waveScale;
            _buoyancyResult.slopeX = -dHdPhase * this._normDirX;
            _buoyancyResult.slopeZ = dHdPhase * this._normDirY;
        }
    }

    public setPlayerRef(g: THREE.Group) { this.playerGroup = g; }

    public setCallbacks(c: { makeNoise?: any, spawnParticle?: any }) {
        if (c.makeNoise) this.emitNoiseCb = c.makeNoise;
        if (c.spawnParticle) this.spawnParticleCb = c.spawnParticle;
    }

    public clear(): void {
        const len = this.waterBodies.length;
        for (let i = 0; i < len; i++) {
            const body = this.waterBodies[i];
            if (body.surface.mesh.parent) body.surface.mesh.parent.remove(body.surface.mesh);
            body.surface.dispose();
        }

        this.waterBodies.length = 0;
        this.surfaces.length = 0;
        this.grounds.length = 0;
        this._dynamicFoamCount = 0;
        this._lastWaveNow = -1;

        if (this.seaweedMesh) { this.scene.remove(this.seaweedMesh); this.seaweedMesh.dispose(); this.seaweedMesh = null; }
        if (this.lilyPads) { this.scene.remove(this.lilyPads); this.lilyPads.dispose(); this.lilyPads = null; }
        if (this.lilyStems) { this.scene.remove(this.lilyStems); this.lilyStems.dispose(); this.lilyStems = null; }
        if (this.lilyFlowers) { this.scene.remove(this.lilyFlowers); this.lilyFlowers.dispose(); this.lilyFlowers = null; }

        // NOTE: WaterGeometryPool is intentionally NOT cleared here.
        // Its cached PlaneGeometry instances are pre-warmed by AssetPreloader and shared across
        // sector transitions. Clearing it would destroy the cache and force synchronous
        // re-generation on main thread during the next sector load. Only clear on full engine shutdown.

        // Reset internal state
        this.rippleIndex = 0;
        for (let i = 0; i < WATER_SYSTEM.MAX_RIPPLES; i++) {
            this.rippleData[i].set(0, 0, -1000, 0);
        }
        for (let i = 0; i < WATER_SYSTEM.MAX_FLOATING_OBJECTS; i++) {
            this.objectPositions[i].set(0, 0, 0, 0);
        }
        for (let i = 0; i < 4; i++) {
            this.boatHullSizes[i].set(0, 0, 0, 0);
        }
        for (let i = 0; i < 6; i++) {
            this.wakeParams[i].set(0, 0, 0, 0);
        }
        this._playerWakeSmooth = 0;
        this.playerWasInWater = false;
        this.stepTimer = 0;
        this._lastSplashSoundMs = 0;
        this.lastPlayerPos.set(0, 0, 0);
        this.playerGroup = null;
        this.emitNoiseCb = null;
        this.spawnParticleCb = null;
    }

    /** Lightweight reset on player respawn inside the same sector (keeps water surfaces intact). */
    public resetForRespawn(): void {
        this.rippleIndex = 0;
        for (let i = 0; i < WATER_SYSTEM.MAX_RIPPLES; i++) {
            this.rippleData[i].set(0, 0, -1000, 0);
        }
        for (let i = 0; i < 6; i++) {
            this.wakeParams[i].set(0, 0, 0, 0);
        }
        this._playerWakeSmooth = 0;
        this._dynamicFoamCount = 0;
        this.playerWasInWater = false;
        this.stepTimer = 0;
        this._lastSplashSoundMs = 0;
    }

    /**
     * Zero-GC squared distance from world (x, z) to the nearest water body's shoreline edge.
     * Returns 0 when inside water, Infinity when no water surfaces exist in the current sector.
     */
    public getNearestEdgeDistanceSq(x: number, z: number): number {
        const len = this.surfaces.length;
        if (len === 0) return Infinity;
        let minDistSq = Infinity;
        for (let i = 0; i < len; i++) {
            const b = this.surfaces[i].bounds;
            const halfW = b.width * 0.5;
            const halfD = b.depth * 0.5;
            const dx = Math.max(0, Math.abs(x - b.x) - halfW);
            const dz = Math.max(0, Math.abs(z - b.z) - halfD);
            const dSq = dx * dx + dz * dz;
            if (dSq < minDistSq) minDistSq = dSq;
        }
        return minDistSq;
    }

    public reAttach(newScene: THREE.Scene): void {
        this.scene = newScene;
        const len = this.surfaces.length;
        for (let i = 0; i < len; i++) {
            newScene.add(this.surfaces[i].mesh);
        }
        if (this.seaweedMesh) newScene.add(this.seaweedMesh);
        if (this.lilyPads) newScene.add(this.lilyPads);
        if (this.lilyStems) newScene.add(this.lilyStems);
        if (this.lilyFlowers) newScene.add(this.lilyFlowers);
    }
}

// Math helpers
function pow(a: number, b: number): number {
    return Math.pow(Math.max(0, a), b);
}
