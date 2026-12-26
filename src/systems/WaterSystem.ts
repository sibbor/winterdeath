import * as THREE from 'three';
import { createWaterMaterial, WaterGeometryPool, SHARED_WATER_VEG_UNIFORMS } from '../utils/assets';
import { WATER_SYSTEM } from '../content/constants';
import { MATERIALS } from '../utils/assets/materials';
import { NoiseType, EnemyDeathState, EnemyFlags } from '../entities/enemies/EnemyTypes';
import { System, SystemID } from './System';
import { FXParticleType } from '../types/FXTypes';
import { ChunkManager } from '../core/world/ChunkManager';
import { SPATIAL_CONFIG } from '../config/SpatialConfig';
import { WinterEngine } from '../core/engine/WinterEngine';
import { GameSessionLogic } from '../game/session/GameSessionLogic';

import { WaterFloraType, WaterBodyType, WaterShape, WaterBodyDef } from '../types/WaterTypes';

export interface LakeFloraInstance {
    type: WaterFloraType;
    position: THREE.Vector3;
    rotationY: number;
    scale: { x: number, y: number, z: number };
}

/** PERFORMANCE SCRATCHPADS (Zero-GC) */
export const _buoyancyResult = { inWater: false, waterLevel: 0, depth: 0, maxDepth: 0, groundY: 0, baseWaterLevel: 0 };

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
        objectPositions: THREE.Vector4[]
    ) {
        this.bounds = { x, z, width, depth };

        // Retrieve cached or pooled geometry to prevent thread blocking during loading
        const geometry = WaterGeometryPool.getGeometry(width, depth, shape);

        this.material = createWaterMaterial(width, depth, rippleData, objectPositions, shape);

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
    private rippleIndex: number = 0;
    private playerGroup: THREE.Group | null = null;
    private lastPlayerPos = new THREE.Vector3();
    private lightPosition = new THREE.Vector3(100, 500, 100);
    private playerWasInWater: boolean = false;
    private stepTimer: number = 0;
    private grounds: THREE.Mesh[] = [];

    // Pre-allocated array to prevent GC during ground uniform updates
    private _groundUniformData: THREE.Vector4[] = [];

    // Instanced Vegetation
    private lilyPads: THREE.InstancedMesh | null = null;
    private lilyStems: THREE.InstancedMesh | null = null;
    private lilyFlowers: THREE.InstancedMesh | null = null;
    private seaweedMesh: THREE.InstancedMesh | null = null;
    private lilyData: { position: THREE.Vector3, velocity: number, scale: THREE.Vector3, rotationY: number, hasFlower: boolean, flowerRot: THREE.Euler }[] = [];

    // Internal dynamics disconnected from the Engine Wind
    private waterStrength: number = 2.0;
    private waterDirection: THREE.Vector2 = new THREE.Vector2(1, 0);
    private targetWaterStrength: number = 2.0;
    private targetWaterDirection: THREE.Vector2 = new THREE.Vector2(1, 0);
    private clarity: number = 1.0; // 0.0 = muddy, 1.0 = clear glass

    // Callbacks for GameSession
    private emitNoiseCb: ((pos: THREE.Vector3, type: NoiseType, radius?: number) => void) | null = null;
    private spawnParticleCb: ((x: number, y: number, z: number, type: FXParticleType, count: number, customMesh?: any, customVel?: any, color?: number, scale?: number) => void) | null = null;

    constructor(private scene: THREE.Scene) {
        for (let i = 0; i < WATER_SYSTEM.MAX_RIPPLES; i++) this.rippleData.push(new THREE.Vector4(0, 0, -1000, 0));
        for (let i = 0; i < WATER_SYSTEM.MAX_FLOATING_OBJECTS; i++) this.objectPositions.push(new THREE.Vector4(0, 0, 0, 0));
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
            const geo = new THREE.PlaneGeometry(0.3, 1.5, 2, 4);
            geo.translate(0, 0.75, 0);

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
                    bucket.push(_floraMatPool[_floraMatPoolIdx++ % 512].copy(_sharedDummy.matrix));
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
            const padGeo = new THREE.CylinderGeometry(0.5, 0.5, 0.05, 8);
            const stemLength = 1.5;
            const stemGeo = new THREE.CylinderGeometry(0.03, 0.03, stemLength, 4);
            stemGeo.translate(0, -stemLength / 2, 0);
            const flowerGeo = new THREE.ConeGeometry(0.15, 0.2, 5);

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
                const mat = _floraMatPool[_floraMatPoolIdx++ % 512].copy(_sharedDummy.matrix);
                bucket.matrices.push(mat);

                if (Math.random() > 0.6) {
                    _sharedDummyFlower.copy(_sharedDummy);
                    _sharedDummyFlower.position.x += 0.1 * l.scale.x;
                    _sharedDummyFlower.position.y += 0.1;
                    _sharedDummyFlower.position.z += 0.1 * l.scale.z;
                    _sharedDummyFlower.rotation.set((Math.random() - 0.5) * 0.4, 0, (Math.random() - 0.5) * 0.4);
                    _sharedDummyFlower.updateMatrix();
                    bucket.flowerMatrices.push(_floraMatPool[_floraMatPoolIdx++ % 512].copy(_sharedDummyFlower.matrix));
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

        const surface = new WaterSurface(x, z, width, depth, shape, this.rippleData, this.objectPositions);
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

    public update(session: GameSessionLogic, delta: number, simTime: number, renderTime: number): void {
        // Auto-sync with Engine Wind
        const engine = session?.engine || WinterEngine.getInstance();
        if (engine && engine.systems.wind) {
            this.setWaterDynamics(engine.systems.wind.strength, engine.systems.wind.current);
        }

        // Bind strictly aquatic vegetation shaders
        // Apply water inertia (mass) - water reacts much slower than leaves
        // Significant mass increase (0.2 -> 0.05, 0.1 -> 0.02)
        this.waterStrength += (this.targetWaterStrength - this.waterStrength) * (delta * 0.05);
        this.waterDirection.lerp(this.targetWaterDirection, Math.min(1.0, delta * 0.02));

        // Animate shared vegetation shaders directly with absolute zero-GC
        SHARED_WATER_VEG_UNIFORMS.uTime.value = renderTime * 0.001;
        SHARED_WATER_VEG_UNIFORMS.uWaterDirection.value.copy(this.waterDirection);
        SHARED_WATER_VEG_UNIFORMS.uWaveStrength.value = 0.4 + (this.waterStrength * 0.1);

        let objIdx = 0;
        const bLen = this.waterBodies.length;

        // --- 1. Fill Object Positions for Foam ---
        if (this.playerGroup) {
            const pPos = this.playerGroup.position;
            this.checkBuoyancy(pPos.x, pPos.y, pPos.z, renderTime);
            if (_buoyancyResult.inWater && objIdx < WATER_SYSTEM.MAX_FLOATING_OBJECTS) {
                this.objectPositions[objIdx++].set(pPos.x, pPos.z, 1.8, 1.0);
            }
        }

        for (let i = 0; i < bLen; i++) {
            const props = this.waterBodies[i].floatingProps;
            for (let j = 0; j < props.length; j++) {
                if (objIdx < WATER_SYSTEM.MAX_FLOATING_OBJECTS) {
                    const p = props[j];
                    const radius = p.userData.radius || (p.userData.isBoat ? 3.8 : 1.8);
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

        for (let i = 0; i < this.surfaces.length; i++) {
            this.surfaces[i].update(renderTime);

            const u = this.surfaces[i].material.uniforms;
            if (u.uClarity) {
                u.uClarity.value = this.clarity;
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

        this.updateInstancedLilies(delta, renderTime);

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

                        this.spawnRipple(p.position.x, p.position.z, renderTime, 0.7);

                        // Generate splash particles if moving very fast (e.g. boat driving)
                        if (speedSq > 10.0 && this.spawnParticleCb && Math.random() < 0.6) {
                            this.spawnParticleCb(p.position.x, p.position.y + 0.2, p.position.z, FXParticleType.SPLASH, 3);
                        }

                        // Set next allowed splash — fixed 200ms interval; variation is natural
                        // from different props moving at different speeds and positions.
                        // NOTE: Math.random() removed from hot-path to maintain Zero-GC contract.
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
            this.checkBuoyancy(prop.position.x, prop.position.y, prop.position.z, now);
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
                if (prop.userData.isBall) {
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

                    // Coupled wave-slope pitch & roll rocking (Zero-GC finite-difference wave normal)
                    const centerH = _buoyancyResult.waterLevel;
                    const probe = isHeavy ? 1.4 : 0.7;
                    this.checkBuoyancy(prop.position.x + probe, prop.position.y, prop.position.z, now);
                    const hX = _buoyancyResult.waterLevel;
                    this.checkBuoyancy(prop.position.x, prop.position.y, prop.position.z + probe, now);
                    const hZ = _buoyancyResult.waterLevel;

                    const slopeX = Math.max(-0.32, Math.min(0.32, (centerH - hX) / probe));
                    const slopeZ = Math.max(-0.32, Math.min(0.32, (hZ - centerH) / probe));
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
        // 1. Player
        if (this.playerGroup) {
            const pos = this.playerGroup.position;
            this.checkBuoyancy(pos.x, pos.y, pos.z, now);
            if (_buoyancyResult.inWater) {
                const distSq = pos.distanceToSquared(this.lastPlayerPos);

                if (distSq > 0.49) { // ~0.7m movement threshold
                    this.spawnRipple(pos.x, pos.z, now, 0.7);
                    if (this.spawnParticleCb && Math.random() < 0.4) {
                        this.spawnParticleCb(pos.x, _buoyancyResult.waterLevel, pos.z, FXParticleType.SPLASH, 2);
                    }
                    this.lastPlayerPos.copy(pos);
                    this.stepTimer = 0;
                } else if (distSq < 0.001) {
                    this.stepTimer += dt;
                    if (this.stepTimer > 0.4) {
                        this.spawnRipple(pos.x, pos.z, now, 0.5);
                        this.stepTimer = 0;
                        this.lastPlayerPos.copy(pos);
                    }
                }
            } else {
                this.lastPlayerPos.copy(pos);
            }
        }

        if (!session) return;

        // 2. Vehicle interaction
        const vehicleMesh = session.state?.vehicle?.mesh;
        if (vehicleMesh) {
            const vPos = vehicleMesh.position;
            this.checkBuoyancy(vPos.x, vPos.y, vPos.z, now);
            if (_buoyancyResult.inWater) {
                const vel = vehicleMesh.userData.velocity as THREE.Vector3;
                const speedSq = vel ? vel.lengthSq() : 0;
                if (speedSq > 0.1) {
                    if (!vehicleMesh.userData.nextWaterRipple || now > vehicleMesh.userData.nextWaterRipple) {
                        this.spawnRipple(vPos.x, vPos.z, now, 1.4);
                        if (this.spawnParticleCb && speedSq > 4.0) {
                            this.spawnParticleCb(vPos.x, _buoyancyResult.waterLevel + 0.1, vPos.z, FXParticleType.SPLASH, 4);
                        }
                        vehicleMesh.userData.nextWaterRipple = now + 150;
                    }
                }
            }
        }

        // 3. Family Members
        const engine = session?.engine || WinterEngine.getInstance();
        const familySys = session?.systems?.family || engine?.systems?.family;
        const familyMembers = familySys?.getMembers();
        if (familyMembers && Array.isArray(familyMembers)) {
            for (let i = 0; i < familyMembers.length; i++) {
                const member = familyMembers[i];
                if (member && member.mesh && member.following) {
                    const mPos = member.mesh.position;
                    this.checkBuoyancy(mPos.x, mPos.y, mPos.z, now);
                    if (_buoyancyResult.inWater) {
                        if (!member.mesh.userData.lastWaterPos) member.mesh.userData.lastWaterPos = mPos.clone();
                        const dSq = mPos.distanceToSquared(member.mesh.userData.lastWaterPos);
                        if (dSq > 0.49) {
                            this.spawnRipple(mPos.x, mPos.z, now, 0.6);
                            if (this.spawnParticleCb && Math.random() < 0.3) {
                                this.spawnParticleCb(mPos.x, _buoyancyResult.waterLevel, mPos.z, FXParticleType.SPLASH, 1);
                            }
                            member.mesh.userData.lastWaterPos.copy(mPos);
                        }
                    }
                }
            }
        }

        // 4. Nearby Enemies (Zombies & Bosses)
        const grid = session.systems?.worldStreamer;
        const pPos = this.playerGroup?.position;
        if (grid && pPos) {
            const enPool = grid.getEnemyPool();
            const enPoolIdx = enPool.nextIndex();
            grid.getNearbyEnemies(pPos.x, pPos.z, 30, enPoolIdx);

            const nearby = enPool.getPool(enPoolIdx);
            const nLen = enPool.getCount(enPoolIdx);

            for (let i = 0; i < nLen; i++) {
                const e = nearby[i];
                if (!e || e.deathState !== EnemyDeathState.ALIVE) continue;

                const ePos = e.mesh.position;
                this.checkBuoyancy(ePos.x, ePos.y, ePos.z, now);
                if (_buoyancyResult.inWater) {
                    if (!e.mesh.userData.lastWaterPos) e.mesh.userData.lastWaterPos = ePos.clone();
                    const dSq = ePos.distanceToSquared(e.mesh.userData.lastWaterPos);

                    if (dSq > 0.49) {
                        const isBoss = (e.statusFlags & EnemyFlags.BOSS) !== 0;
                        const rippleStrength = isBoss ? 2.0 : 0.6; // High strength triggers geyser in water shader
                        this.spawnRipple(ePos.x, ePos.z, now, rippleStrength);

                        if (this.spawnParticleCb && Math.random() < (isBoss ? 0.8 : 0.3)) {
                            this.spawnParticleCb(ePos.x, _buoyancyResult.waterLevel, ePos.z, FXParticleType.SPLASH, isBoss ? 5 : 1);
                        }
                        e.mesh.userData.lastWaterPos.copy(ePos);
                    }
                }
            }
        }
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

    private updateInstancedLilies(dt: number, now: number): void {
        if (!this.lilyPads || this.lilyData.length === 0) return;

        let needsUpdate = false;
        const len = this.lilyData.length;
        const pPos = this.playerGroup?.position;
        const throttleSq = SPATIAL_CONFIG.AI_THROTTLED_RADIUS_SQ;

        for (let i = 0; i < len; i++) {
            const data = this.lilyData[i];

            // --- DISTANCE GATING ---
            if (pPos) {
                const dx = data.position.x - pPos.x;
                const dz = data.position.z - pPos.z;
                if (dx * dx + dz * dz > throttleSq) continue;
            }

            let elementNeedsUpdate = false;
            this.checkBuoyancy(data.position.x, data.position.y, data.position.z, now);
            data.velocity -= 19.8 * dt;

            if (_buoyancyResult.inWater) {
                // Waterlilies smoothly lerp to the surface
                const targetY = _buoyancyResult.waterLevel - 0.05; // Stay flush
                if (Math.abs(targetY - data.position.y) > 0.005) {
                    data.position.y += (targetY - data.position.y) * Math.min(1.0, 8.0 * dt);
                    elementNeedsUpdate = true;
                }
                data.velocity = 0;
            } else {
                if (data.position.y < 0) {
                    data.position.y = 0;
                    data.velocity = 0;
                    elementNeedsUpdate = true;
                }
            }
            data.position.y += data.velocity * dt;

            if (elementNeedsUpdate) {
                needsUpdate = true;
                // Rebuild Matrix Pad
                _sharedDummy.position.copy(data.position);
                _sharedDummy.rotation.set(0, data.rotationY, 0);
                _sharedDummy.scale.set(data.scale.x, 1, data.scale.z * 0.8);
                _sharedDummy.updateMatrix();
                this.lilyPads.setMatrixAt(i, _sharedDummy.matrix);

                // Rebuild Matrix Stem
                _sharedDummy.scale.copy(data.scale);
                _sharedDummy.updateMatrix();
                this.lilyStems!.setMatrixAt(i, _sharedDummy.matrix);

                // Rebuild Matrix Flower
                if (data.hasFlower) {
                    _sharedDummyFlower.copy(_sharedDummy);
                    _sharedDummyFlower.position.x += 0.1 * data.scale.x;
                    _sharedDummyFlower.position.y += 0.1;
                    _sharedDummyFlower.position.z += 0.1 * data.scale.z;
                    _sharedDummyFlower.rotation.copy(data.flowerRot);
                    _sharedDummyFlower.updateMatrix();
                    this.lilyFlowers!.setMatrixAt(i, _sharedDummyFlower.matrix);
                }
            }
        }

        if (needsUpdate) {
            this.lilyPads.instanceMatrix.needsUpdate = true;
            this.lilyStems!.instanceMatrix.needsUpdate = true;
            this.lilyFlowers!.instanceMatrix.needsUpdate = true;
        }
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

    public checkBuoyancy(x: number, y: number, z: number, now: number): void {
        _buoyancyResult.inWater = false;
        _buoyancyResult.depth = 0;
        _buoyancyResult.maxDepth = 0;

        const len = this.waterBodies.length;
        for (let i = 0; i < len; i++) {
            const body = this.waterBodies[i];
            const b = body.surface.bounds;
            const shape = body.def.shape;

            let inBounds = false;
            let edgeDist = 0;

            if (shape === WaterShape.CIRCLE) {
                const dx = x - b.x;
                const dz = z - b.z;
                const distSq = dx * dx + dz * dz;
                const radius = b.width * 0.5;

                if (distSq < radius * radius) {
                    inBounds = true;
                    // Lazy evaluate Math.sqrt ONLY when we know we are inside bounds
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

                // Sync perfectly with the wind-influenced wave logic in the vertex shader
                const waveScale = 0.45;
                const dirX = this.waterDirection.x;
                const dirY = this.waterDirection.y;
                const lenSq = dirX * dirX + dirY * dirY;
                const normX = lenSq > 0.0001 ? dirX / Math.sqrt(lenSq) : 1.0;
                const normY = lenSq > 0.0001 ? dirY / Math.sqrt(lenSq) : 0.0;
                
                const windDot = x * normX + z * normY;
                const phaseWind = windDot * waveScale;
                const waveStrength = 0.4 + (this.waterStrength * 0.1);
                const speedFactor = 0.5 + waveStrength * 0.5;

                const sin1 = Math.sin(phaseWind - now * 0.0012 * speedFactor) * 0.5 + 0.5;
                const sin2 = Math.sin(phaseWind * 0.7 - now * 0.0009 * speedFactor) * 0.5 + 0.5;

                const w1 = pow(sin1, 3.2) * 0.45;
                const w2 = pow(sin2, 2.5) * 0.35;

                let edgeDampen = 1.0;
                if (edgeDist <= 0) edgeDampen = 0;
                else if (edgeDist < 2.0) {
                    const t = edgeDist / 2.0;
                    edgeDampen = t * t * (3.0 - 2.0 * t); // smoothstep
                }

                _buoyancyResult.baseWaterLevel = 0.35;
                _buoyancyResult.waterLevel = 0.35 + ((w1 + w2) * waveStrength * edgeDampen);
                _buoyancyResult.depth = _buoyancyResult.waterLevel - y;

                // Calculate physical ground height for this position (sloped lake bed)
                const dropZone = 10.0; // Slopes over 10 meters to provide a long, realistic wading beach
                if (edgeDist <= 0) {
                    _buoyancyResult.groundY = 0;
                } else if (edgeDist < dropZone) {
                    const t = edgeDist / dropZone;
                    _buoyancyResult.groundY = -body.def.maxDepth * (t * t); // Smooth slope
                } else {
                    _buoyancyResult.groundY = -body.def.maxDepth;
                }
                return; // Break early if found
            }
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
        this.lilyData.length = 0;
        this.grounds.length = 0;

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
        this.playerWasInWater = false;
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
