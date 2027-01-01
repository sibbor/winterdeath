import * as THREE from 'three';
import { FXSystem } from './FXSystem';
import { GEOMETRY, MATERIALS } from '../utils/assets';
import { LogicalLight } from './LightSystem';
import { FXParticleType, FXDecalType } from '../types/FXTypes';
import { COLORS } from '../utils/ui/ColorUtils';
import { ParticlePool } from '../core/pools/ParticlePool';
import { WeaponID, ToolID, HoldableID } from '../entities/player/CombatTypes';
import { COMBAT, MAX_ENTITIES } from '../content/constants';
import { WEAPONS, WeaponStats, DEFAULT_MUZZLE } from '../content/weapons';
import { BossRig } from '../utils/assets/models/BossModels';
import { ProjectileSystem } from './ProjectileSystem';

export enum WeaponLightType {
    ELECTRIC = 0,
    FIRE = 1
}

// --- ZERO-GC SCRATCHPADS ---
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _v4 = new THREE.Vector3();
const _v5 = new THREE.Vector3();
const _colorScratch = new THREE.Color();
const _FLAMETHROWER_HALF_ANGLE = Math.acos(COMBAT.FLAMETHROWER_CONE_COS);

// --- POOLS ---
const LIGHTNING_POOL_SIZE = 64;
const LIGHTNING_SEGMENTS = 6;
const LIGHT_POOL_SIZE = 16;
const BEAM_CYL_POOL_SIZE = 8;
const FIRE_POOL_MAX_INSTANCES = (MAX_ENTITIES.FIRE_ZONES || 32) * 2; // 2 layered glowing pools per active Molotov zone

interface LightningNode {
    lineMain: THREE.Line;
    lineCore: THREE.Line;
    life: number;
    active: boolean;
}

interface PlasmaBeamNode {
    core: THREE.Mesh;
    sheath: THREE.Mesh;
    life: number;
    maxLife: number;
    active: boolean;
}

interface WeaponLightNode extends LogicalLight {
    life: number;
    maxLife: number;
    initialIntensity: number;
    active: boolean;
    type: WeaponLightType;
}

const _lightningPool: LightningNode[] = [];
const _beamPool: PlasmaBeamNode[] = [];
const _lightPool: WeaponLightNode[] = [];
let _firePoolMesh: THREE.InstancedMesh | null = null;
let _firePoolPrevCount = -1;
let _poolsInitialized = false;
let _injectedLightsRef: LogicalLight[] | null = null;
let _injectedLightIdx = -1;
let _beamGeo: THREE.CylinderGeometry | null = null;
let _beamCoreMat: THREE.MeshBasicMaterial | null = null;
let _beamSheathMat: THREE.MeshBasicMaterial | null = null;
const _bMid = new THREE.Vector3();
const _bFocal = new THREE.Vector3();
const _bEnd = new THREE.Vector3();
const _bStartSpread = new THREE.Vector3();
const _bChainStart = new THREE.Vector3();
const _bChainEnd = new THREE.Vector3();
const _fpMat = new THREE.Matrix4();
const _fpPos = new THREE.Vector3();
const _fpQuat = new THREE.Quaternion();
const _fpScale = new THREE.Vector3();
const _fpEuler = new THREE.Euler();
const _fpColor = new THREE.Color();

const initPools = (scene: THREE.Scene) => {
    if (_poolsInitialized) {
        // Ensure pools live in the currently active scene (supports seamless Sector <-> Model Viewer switching!)
        if (_lightningPool.length > 0 && _lightningPool[0].lineMain.parent !== scene) {
            WeaponFX.reAttach(scene);
        }
        return;
    }

    // Arc cannon lightning uses shared materials from the central registry (no per-init allocations)
    const matMain = MATERIALS.arc_cannon_bolt;
    const matCore = MATERIALS.arc_cannon_core;

    for (let i = 0; i < LIGHTNING_POOL_SIZE; i++) {
        const geoMain = new THREE.BufferGeometry();
        const geoCore = new THREE.BufferGeometry();
        geoMain.userData.isSharedAsset = true;
        geoCore.userData.isSharedAsset = true;
        const posMain = new Float32Array((LIGHTNING_SEGMENTS + 1) * 3);
        const posCore = new Float32Array((LIGHTNING_SEGMENTS + 1) * 3);

        geoMain.setAttribute('position', new THREE.BufferAttribute(posMain, 3));
        geoCore.setAttribute('position', new THREE.BufferAttribute(posCore, 3));

        const lineMain = new THREE.Line(geoMain, matMain);
        const lineCore = new THREE.Line(geoCore, matCore);

        lineMain.frustumCulled = false;
        lineCore.frustumCulled = false;
        lineMain.visible = false;
        lineCore.visible = false;
        lineMain.userData.isSharedAsset = true;
        lineMain.userData.isEngineStatic = true;
        lineCore.userData.isSharedAsset = true;
        lineCore.userData.isEngineStatic = true;

        scene.add(lineMain);
        scene.add(lineCore);
        _lightningPool.push({ lineMain, lineCore, life: 0, active: false });
    }

    // Pooled 2-layer composite plasma beam cylinders (Frekvensen ELECTRIC_BEAM — 1:1 Gameplay & Model Viewer!)
    _beamGeo = new THREE.CylinderGeometry(1, 1, 1, 8, 1, true);
    _beamGeo.rotateX(Math.PI * 0.5);
    _beamGeo.userData.isSharedAsset = true;
    _beamCoreMat = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.92,
        blending: THREE.AdditiveBlending,
        depthWrite: false
    });
    _beamCoreMat.userData.isSharedAsset = true;
    _beamSheathMat = new THREE.MeshBasicMaterial({
        color: 0x33ddff,
        transparent: true,
        opacity: 0.52,
        blending: THREE.AdditiveBlending,
        depthWrite: false
    });
    _beamSheathMat.userData.isSharedAsset = true;
    for (let i = 0; i < BEAM_CYL_POOL_SIZE; i++) {
        const core = new THREE.Mesh(_beamGeo, _beamCoreMat);
        const sheath = new THREE.Mesh(_beamGeo, _beamSheathMat);
        core.frustumCulled = false;
        sheath.frustumCulled = false;
        core.visible = false;
        sheath.visible = false;
        core.userData.isSharedAsset = true;
        core.userData.isEngineStatic = true;
        sheath.userData.isSharedAsset = true;
        sheath.userData.isEngineStatic = true;
        scene.add(core);
        scene.add(sheath);
        _beamPool.push({ core, sheath, life: 0, maxLife: 0.1, active: false });
    }

    // Pooled highest-priority glowing ground Molotov fire pools (reuses pre-compiled GEOMETRY.plane + MATERIALS.fire!)
    _firePoolMesh = new THREE.InstancedMesh(GEOMETRY.plane, MATERIALS.fire, FIRE_POOL_MAX_INSTANCES);
    _firePoolMesh.frustumCulled = false;
    _firePoolMesh.castShadow = false;
    _firePoolMesh.receiveShadow = false;
    _firePoolMesh.renderOrder = 80;
    _firePoolMesh.count = 0;
    _firePoolMesh.visible = false;
    _firePoolMesh.userData.isSharedAsset = true;
    _firePoolMesh.userData.isEngineStatic = true;
    _firePoolMesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(FIRE_POOL_MAX_INSTANCES * 3), 3);
    _firePoolMesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    scene.add(_firePoolMesh);

    for (let i = 0; i < LIGHT_POOL_SIZE; i++) {
        _lightPool.push({
            isLogicalLight: true,
            position: new THREE.Vector3(0, -1000, 0),
            _worldPos: new THREE.Vector3(0, -1000, 0),
            color: COLORS.WHITE.num,
            intensity: 0,
            distance: 10,
            castShadow: false,
            life: 0,
            maxLife: 1,
            initialIntensity: 0,
            active: false,
            type: WeaponLightType.ELECTRIC
        });
    }

    _poolsInitialized = true;
};

export const WeaponFX = {

    /**
     * Initializes pools and temporarily reveals one dummy instance per combat FX pipeline
     * during sector precompile so first Arc-Cannon, Plasma Beam, or Molotov has zero shader stutter.
     */
    setPrecompileVisible: (scene: THREE.Scene, visible: boolean) => {
        initPools(scene);
        if (_lightningPool.length > 0) {
            _lightningPool[0].lineMain.visible = visible;
            _lightningPool[0].lineCore.visible = visible;
        }
        if (_beamPool.length > 0) {
            _beamPool[0].core.visible = visible;
            _beamPool[0].sheath.visible = visible;
            if (visible) {
                _beamPool[0].core.position.set(0, -1000, 0);
                _beamPool[0].sheath.position.set(0, -1000, 0);
            }
        }
        if (_firePoolMesh) {
            if (visible) {
                _fpPos.set(0, -1000, 0);
                _fpScale.set(0.001, 0.001, 0.001);
                _fpQuat.identity();
                const m = new THREE.Matrix4().compose(_fpPos, _fpQuat, _fpScale);
                _firePoolMesh.setMatrixAt(0, m);
                _firePoolMesh.instanceMatrix.needsUpdate = true;
                _firePoolMesh.count = 1;
                _firePoolMesh.visible = true;
            } else {
                _firePoolMesh.count = 0;
                _firePoolMesh.visible = false;
            }
        }
    },

    reAttach: (scene: THREE.Scene) => {
        if (!_poolsInitialized) {
            initPools(scene);
            return;
        }
        for (let i = 0; i < LIGHTNING_POOL_SIZE; i++) {
            const node = _lightningPool[i];
            if (node.lineMain.parent !== scene) scene.add(node.lineMain);
            if (node.lineCore.parent !== scene) scene.add(node.lineCore);
        }
        for (let i = 0; i < BEAM_CYL_POOL_SIZE; i++) {
            const bn = _beamPool[i];
            if (bn.core.parent !== scene) scene.add(bn.core);
            if (bn.sheath.parent !== scene) scene.add(bn.sheath);
        }
        if (_firePoolMesh && _firePoolMesh.parent !== scene) {
            scene.add(_firePoolMesh);
        }
    },

    clear: () => {
        if (!_poolsInitialized) return;
        for (let i = 0; i < LIGHTNING_POOL_SIZE; i++) {
            const node = _lightningPool[i];
            node.active = false;
            node.life = 0;
            node.lineMain.visible = false;
            node.lineCore.visible = false;
        }
        for (let i = 0; i < BEAM_CYL_POOL_SIZE; i++) {
            const bn = _beamPool[i];
            bn.active = false;
            bn.life = 0;
            bn.core.visible = false;
            bn.sheath.visible = false;
        }
        for (let i = 0; i < LIGHT_POOL_SIZE; i++) {
            const ln = _lightPool[i];
            ln.active = false;
            ln.life = 0;
            ln.intensity = 0;
            ln.position.set(0, -1000, 0);
        }
        if (_firePoolMesh) {
            _firePoolMesh.count = 0;
            _firePoolMesh.visible = false;
            _firePoolPrevCount = 0;
        }
        _injectedLightsRef = null;
        _injectedLightIdx = -1;
    },

    /**
     * Syncs the highest-priority glowing molten-fuel ground pool InstancedMesh for ALL active Molotov FireZones.
     * Guarantees 100% visibility on the ground even when 5+ Molotovs are thrown rapidly in a row!
     */
    syncFireZonePools: (scene: THREE.Scene, fireZones: { x: number; y: number; z: number; radius: number; life: number }[], count: number, renderTime: number) => {
        if (count <= 0) {
            if (_firePoolMesh && _firePoolPrevCount !== 0) {
                _firePoolMesh.count = 0;
                _firePoolMesh.visible = false;
                _firePoolPrevCount = 0;
            }
            return;
        }

        initPools(scene);
        if (!_firePoolMesh) return;
        if (_firePoolMesh.parent !== scene) scene.add(_firePoolMesh);

        const tSec = renderTime * 0.001;
        let instIdx = 0;
        const maxZones = Math.min(count, FIRE_POOL_MAX_INSTANCES >> 1);

        for (let i = 0; i < maxZones; i++) {
            const fz = fireZones[i];
            if (!fz || fz.life <= 0) continue;

            const fade = fz.life < 1.2 ? Math.max(0.05, fz.life / 1.2) : 1.0;
            const pulseA = 0.90 + 0.14 * Math.sin(tSec * 9.5 + i * 2.13);
            const pulseB = 0.85 + 0.18 * Math.cos(tSec * 14.0 + i * 3.71);
            const baseY = (fz.y || 0) + 0.14;

            // Layer 1: Wide glowing orange-red burning fuel puddle covering the exact AoE radius
            const outerScale = fz.radius * 2.15 * (0.96 + 0.05 * Math.sin(tSec * 7.2 + i));
            _fpPos.set(fz.x, baseY, fz.z);
            _fpEuler.set(-Math.PI * 0.5, 0, tSec * 0.35 + i * 1.1);
            _fpQuat.setFromEuler(_fpEuler);
            _fpScale.set(outerScale, outerScale, 1.0);
            _fpMat.compose(_fpPos, _fpQuat, _fpScale);
            _firePoolMesh.setMatrixAt(instIdx, _fpMat);
            _fpColor.setRGB(1.0 * fade * pulseA, 0.44 * fade * pulseA, 0.06 * fade * pulseA);
            _firePoolMesh.setColorAt(instIdx, _fpColor);
            instIdx++;

            // Layer 2: Hot golden-white inner burning core
            const innerScale = fz.radius * 1.15 * (0.94 + 0.08 * Math.cos(tSec * 11.5 + i * 1.7));
            _fpPos.set(fz.x, baseY + 0.03, fz.z);
            _fpEuler.set(-Math.PI * 0.5, 0, -tSec * 0.55 + i * 2.3);
            _fpQuat.setFromEuler(_fpEuler);
            _fpScale.set(innerScale, innerScale, 1.0);
            _fpMat.compose(_fpPos, _fpQuat, _fpScale);
            _firePoolMesh.setMatrixAt(instIdx, _fpMat);
            _fpColor.setRGB(1.0 * fade * pulseB, 0.72 * fade * pulseB, 0.18 * fade * pulseB);
            _firePoolMesh.setColorAt(instIdx, _fpColor);
            instIdx++;
        }

        if (instIdx > 0) {
            _firePoolMesh.visible = true;
            _firePoolMesh.count = instIdx;
            _firePoolMesh.instanceMatrix.clearUpdateRanges();
            _firePoolMesh.instanceMatrix.addUpdateRange(0, instIdx * 16);
            _firePoolMesh.instanceMatrix.needsUpdate = true;
            if (_firePoolMesh.instanceColor) {
                _firePoolMesh.instanceColor.clearUpdateRanges();
                _firePoolMesh.instanceColor.addUpdateRange(0, instIdx * 3);
                _firePoolMesh.instanceColor.needsUpdate = true;
            }
        } else {
            _firePoolMesh.count = 0;
            _firePoolMesh.visible = false;
        }
        _firePoolPrevCount = instIdx;
    },

    updateFX: (ctx: any, delta: number) => {
        if (!_poolsInitialized) return;

        if (ctx) {
            const state = ctx.state || ctx.session?.state || ctx;
            if (state && state.world) {
                if (!state.world.lights) state.world.lights = [];
                const lights = state.world.lights;
                // O(1) verification: automatically re-inject _lightPool whenever sector resets/clears state.world.lights,
                // without duplicating if _lightPool is already inside lights (e.g. after respawnPlayer)!
                if (
                    _injectedLightsRef !== lights ||
                    _injectedLightIdx < 0 ||
                    _injectedLightIdx >= lights.length ||
                    lights[_injectedLightIdx] !== _lightPool[0]
                ) {
                    const existingIdx = lights.indexOf(_lightPool[0]);
                    if (existingIdx !== -1) {
                        _injectedLightIdx = existingIdx;
                    } else {
                        _injectedLightIdx = lights.length;
                        lights.push(..._lightPool);
                    }
                    _injectedLightsRef = lights;
                }
            }
        }

        for (let i = 0; i < LIGHTNING_POOL_SIZE; i++) {
            const node = _lightningPool[i];
            if (node.active) {
                node.life -= delta;
                if (node.life <= 0) {
                    node.lineMain.visible = false;
                    node.lineCore.visible = false;
                    node.active = false;
                }
            }
        }

        for (let i = 0; i < BEAM_CYL_POOL_SIZE; i++) {
            const bn = _beamPool[i];
            if (bn.active) {
                bn.life -= delta;
                if (bn.life <= 0) {
                    bn.core.visible = false;
                    bn.sheath.visible = false;
                    bn.active = false;
                }
            }
        }

        for (let i = 0; i < LIGHT_POOL_SIZE; i++) {
            const node = _lightPool[i];
            if (node.active) {
                node.life -= delta;
                if (node.life <= 0) {
                    node.intensity = 0;
                    node.position.set(0, -1000, 0);
                    node.active = false;
                } else {
                    const alpha = node.life / node.maxLife;
                    let intensity = node.initialIntensity * alpha;

                    if (node.type === WeaponLightType.FIRE) {
                        intensity *= (0.8 + Math.random() * 0.4);
                    }
                    node.intensity = intensity;
                }
            }
        }
    },

    spawnDynamicLight: (scene: THREE.Scene, pos: THREE.Vector3, color: number, intensity: number, distance: number, life: number, type: WeaponLightType = WeaponLightType.ELECTRIC) => {
        initPools(scene);

        // Distance-aware Light Recycling: only merge with an existing same-type light within 3.5m
        // so 5+ separate Molotov fire pools EACH keep their own glowing ground light!
        for (let i = 0; i < LIGHT_POOL_SIZE; i++) {
            const node = _lightPool[i];
            if (node.active && node.type === type) {
                const dx = node.position.x - pos.x;
                const dz = node.position.z - pos.z;
                if (dx * dx + dz * dz < 12.25) {
                    node.position.lerp(pos, 0.35);
                    node.life = Math.max(node.life, life);
                    node.maxLife = Math.max(node.maxLife, life);
                    node.initialIntensity = Math.max(node.initialIntensity, intensity);
                    node.color = color;
                    node.distance = Math.max(node.distance, distance);
                    return;
                }
            }
        }

        // Allocate a free slot, or recycle the oldest (lowest remaining life) slot so new Molotovs NEVER starve!
        let bestSlot = -1;
        let minLife = Infinity;
        for (let i = 0; i < LIGHT_POOL_SIZE; i++) {
            const node = _lightPool[i];
            if (!node.active || node.life < 0.02) {
                bestSlot = i;
                break;
            }
            if (node.life < minLife) {
                minLife = node.life;
                bestSlot = i;
            }
        }
        if (bestSlot !== -1) {
            const node = _lightPool[bestSlot];
            node.color = color;
            node.distance = distance;
            node.position.copy(pos);
            node.intensity = intensity;
            node.type = type;
            node.initialIntensity = intensity;
            node.life = life;
            node.maxLife = life;
            node.active = true;
        }
    },

    /**
         * Spawns flamethrower particles strictly bounded by the mathematical
         * limitations of the gameplay collision cone (FLAMETHROWER_CONE_COS).
         */
    drawFlames: (scene: THREE.Scene, start: THREE.Vector3, direction: THREE.Vector3, range: number) => {
        // Enforce absolute mathematical boundary convergence with ProjectileSystem damage cone
        const halfAngle = _FLAMETHROWER_HALF_ANGLE;
        const baseAngle = Math.atan2(direction.x, direction.z);
        const baseSpeed = 22.0;

        for (let i = 0; i < 2; i++) {
            const speed = baseSpeed + Math.random() * 6.0;
            const life = (range / speed) * (0.85 + Math.random() * 0.3);

            // Zero-GC: Pick a uniform angular vector inside the exact radian arc bounds
            const randomAngle = baseAngle + (Math.random() - 0.5) * 2.0 * halfAngle;

            const vx = Math.sin(randomAngle) * speed;
            const vz = Math.cos(randomAngle) * speed;

            // Retain vertical volumetric expansion to simulate climbing thermal gas pressure
            const vy = direction.y * speed + (Math.random() * 2.0 - 0.7) * 2.5;
            const scale = 0.35 + Math.random() * 0.3;

            // Initial ignition color profile (Bright Yellow-Orange)
            const r = 1.0;
            const g = 0.95;
            const b = 0.1;

            ParticlePool.spawnParticle(start.x, start.y, start.z, vx, vy, vz, scale, life, r, g, b);
        }

        // Project localized structural fire ignition glow fields
        if (Math.random() < 0.20) {
            _v1.copy(start).addScaledVector(direction, range * 0.5);
            _v1.y += 0.5;
            WeaponFX.spawnDynamicLight(scene, _v1, COLORS.FIRE_ORANGE.num, 6.0 + Math.random() * 4.0, range * 1.5, 0.15, WeaponLightType.FIRE);
        }
    },

    /**
     * Spawns pressurized liquid-nitrogen Cryo Cannon frost mist & ice crystal particles
     * strictly bounded by the gameplay collision cone.
     */
    drawCryoStream: (scene: THREE.Scene, start: THREE.Vector3, direction: THREE.Vector3, range: number) => {
        const halfAngle = _FLAMETHROWER_HALF_ANGLE * 1.15;
        const baseAngle = Math.atan2(direction.x, direction.z);
        const baseSpeed = 19.0;

        // 1. Pressurized icy-blue frost mist plumes
        for (let i = 0; i < 4; i++) {
            const speed = baseSpeed + Math.random() * 6.5;
            const life = (range / speed) * (0.85 + Math.random() * 0.35);
            const randomAngle = baseAngle + (Math.random() - 0.5) * 2.0 * halfAngle;

            const vx = Math.sin(randomAngle) * speed;
            const vz = Math.cos(randomAngle) * speed;
            const vy = direction.y * speed + (Math.random() * 1.8 - 0.9) * 1.6;
            const scale = 0.44 + Math.random() * 0.44;

            // Crisp icy cyan-blue frost vapor
            const r = 0.45 + Math.random() * 0.30;
            const g = 0.86 + Math.random() * 0.14;
            const b = 1.0;

            ParticlePool.spawnParticle(start.x, start.y, start.z, vx, vy, vz, scale, life, r, g, b);
        }

        // 2. Tumbling pure-white snow particles & ice flecks blasting through the stream
        for (let i = 0; i < 3; i++) {
            const speed = (baseSpeed * 0.82) + Math.random() * 8.5;
            const life = (range / speed) * (0.9 + Math.random() * 0.45);
            const randomAngle = baseAngle + (Math.random() - 0.5) * 2.3 * halfAngle;

            const vx = Math.sin(randomAngle) * speed;
            const vz = Math.cos(randomAngle) * speed;
            const vy = direction.y * speed + (Math.random() - 0.35) * 2.4;
            const scale = 0.16 + Math.random() * 0.18;

            // Pure bright snow white with faint glacial tint
            ParticlePool.spawnParticle(start.x, start.y, start.z, vx, vy, vz, scale, life, 0.95, 0.98, 1.0);
        }

        // Cold cyan cryogenic glow along the mist jet
        if (Math.random() < 0.24) {
            _v1.copy(start).addScaledVector(direction, range * 0.48);
            _v1.y += 0.4;
            WeaponFX.spawnDynamicLight(scene, _v1, 0x66e8ff, 6.5 + Math.random() * 3.5, range * 1.4, 0.16, WeaponLightType.ELECTRIC);
        }
    },

    // Water conductivity burst: 3-4 crackling electric arcs radiating around an electrified target in water!
    drawWaterArcBurst: (scene: THREE.Scene, targetPos: THREE.Vector3, radius: number = 2.2, surfaceY: number = 0.35) => {
        initPools(scene);
        const arcCount = 3;
        const baseY = Math.max(surfaceY + 0.15, targetPos.y * 0.45);
        for (let a = 0; a < arcCount; a++) {
            const angle = (a / arcCount) * Math.PI * 2 + Math.random() * 1.4;
            const reach = radius * (0.65 + Math.random() * 0.55);
            _bChainStart.set(targetPos.x, baseY + Math.random() * 0.5, targetPos.z);
            _bChainEnd.set(
                targetPos.x + Math.cos(angle) * reach,
                surfaceY + 0.12 + Math.random() * 0.25,
                targetPos.z + Math.sin(angle) * reach
            );
            WeaponFX.drawArcLightning(scene, _bChainStart, _bChainEnd, false);
        }
    },

    // Arc-Cannon lightning beam (continuous)
    drawArcLightning: (scene: THREE.Scene, start: THREE.Vector3, end: THREE.Vector3, isMain: boolean = true) => {
        initPools(scene);

        const dist = start.distanceTo(end);
        if (dist < 0.001) return;

        const lineCount = isMain ? 3 : 1;
        const jitterBase = isMain ? Math.min(dist * 0.15, 1.5) : Math.min(dist * 0.1, 0.8);

        _v3.subVectors(end, start).normalize();
        _v4.set(-_v3.z, _v3.y, _v3.x);
        _v5.crossVectors(_v3, _v4).normalize();

        for (let l = 0; l < lineCount; l++) {
            let activeNode: LightningNode | null = null;
            for (let i = 0; i < LIGHTNING_POOL_SIZE; i++) {
                if (!_lightningPool[i].active) {
                    activeNode = _lightningPool[i];
                    break;
                }
            }

            if (!activeNode) break;

            activeNode.active = true;
            activeNode.life = 0.08;
            activeNode.lineMain.visible = true;

            if (l === 0 && isMain && Math.random() > 0.2) {
                activeNode.lineCore.visible = true;
            } else {
                activeNode.lineCore.visible = false;
            }

            const attrMain = activeNode.lineMain.geometry.getAttribute('position') as THREE.BufferAttribute;
            const attrCore = activeNode.lineCore.geometry.getAttribute('position') as THREE.BufferAttribute;
            const posMain = attrMain.array as Float32Array;
            const posCore = attrCore.array as Float32Array;

            const lineJitterForce = jitterBase * (1.0 + (l * 0.5));

            for (let i = 0; i <= LIGHTNING_SEGMENTS; i++) {
                const alpha = i / LIGHTNING_SEGMENTS;
                _v1.lerpVectors(start, end, alpha);

                if (i > 0 && i < LIGHTNING_SEGMENTS) {
                    const rx = (Math.random() - 0.5) * lineJitterForce;
                    const ry = (Math.random() - 0.5) * lineJitterForce;
                    _v1.addScaledVector(_v4, rx);
                    _v1.addScaledVector(_v5, ry);

                    if (Math.random() > 0.8) WeaponFX.spawnVisualSpark(_v1);
                }

                const idx = i * 3;
                posMain[idx] = _v1.x; posMain[idx + 1] = _v1.y; posMain[idx + 2] = _v1.z;

                if (activeNode.lineCore.visible) {
                    posCore[idx] = _v1.x; posCore[idx + 1] = _v1.y; posCore[idx + 2] = _v1.z;
                }
            }

            attrMain.needsUpdate = true;
            attrCore.needsUpdate = true;

            // FIXED: Re-compute bounding volumes inline to prevent WebGL frustum culling from dropping the line draw calls
            // Note: frustumCulled = false on lightning lines, so bounding sphere/box recomputation is pure wasted CPU!
        }

        if (Math.random() < 0.25) {
            _v2.copy(start).add(end).multiplyScalar(0.5);
            _v2.y += 0.5;
            WeaponFX.spawnDynamicLight(scene, _v2, COLORS.ELECTRIC_FLASH.num, 8.0 + Math.random() * 5.0, dist * 1.6, 0.1, WeaponLightType.ELECTRIC);
        }
    },

    spawnVisualSpark: (pos: THREE.Vector3) => {
        // Ported to Zero-GC ParticlePool
        const vx = (Math.random() - 0.5) * 8;
        const vy = (Math.random() - 0.5) * 8;
        const vz = (Math.random() - 0.5) * 8;
        const scale = 0.1 + Math.random() * 0.2;
        const life = 0.2 + Math.random() * 0.3;

        // Bright Yellow/White Spark
        ParticlePool.spawnParticle(pos.x, pos.y, pos.z, vx, vy, vz, scale, life, 1.0, 1.0, 0.5);
    },

    createStunSparks: (pos: THREE.Vector3) => {
        // Ported to Zero-GC ParticlePool
        for (let i = 0; i < 5; i++) {
            const vx = (Math.random() - 0.5) * 6;
            const vy = Math.random() * 5;
            const vz = (Math.random() - 0.5) * 6;
            const scale = 0.2 + Math.random() * 0.2;
            const life = 0.3 + Math.random() * 0.4;

            // Electric Yellow/White
            ParticlePool.spawnParticle(
                pos.x + (Math.random() - 0.5),
                pos.y + 1.0 + (Math.random() - 0.5),
                pos.z + (Math.random() - 0.5),
                vx, vy, vz, scale, life, 1.0, 1.0, 0.8
            );
        }
    },

    createGrenadeImpact: (pos: THREE.Vector3, radius: number, hitWater: boolean, ctx: any) => {
        if (hitWater) {
            // Spawn a massive water column/geyser using SPLASH particles with high upward velocity
            for (let i = 0; i < 85; i++) {
                _v1.set(
                    (Math.random() - 0.5) * 4.0, // horizontal spread
                    15.0 + Math.random() * 20.0, // high upward velocity (water column)
                    (Math.random() - 0.5) * 4.0
                );
                ctx.spawnParticle(pos.x, pos.y, pos.z, FXParticleType.SPLASH, 1, undefined, _v1, undefined, 4.0 + Math.random() * 4.0);
            }
            return;
        }
        // Standardized to seconds-based life (0.1s flash, 0.4s shockwave, 1.2s blast)
        ctx.spawnParticle(pos.x, pos.y + 0.5, pos.z, FXParticleType.FLASH, 1, undefined, _v2.set(0, 0, 0), undefined, 1.5, 0.1);
        ctx.spawnParticle(pos.x, pos.y + 0.1, pos.z, FXParticleType.SHOCKWAVE, 2, undefined, _v2, undefined, radius * 0.2, 0.4);
        ctx.spawnParticle(pos.x, pos.y + 0.05, pos.z, FXParticleType.BLAST_RADIUS, 1, undefined, _v2, undefined, radius, 1.2);

        // --- RESTORED VISUALS (Audit Fix) ---
        ctx.spawnParticle(pos.x, pos.y + 1.0, pos.z, FXParticleType.SMOKE, 12, undefined, undefined, undefined, 2.5);
        ctx.spawnParticle(pos.x, pos.y + 0.5, pos.z, FXParticleType.DEBRIS, 15);
        ctx.spawnDecal(pos.x, pos.z, radius * 1.5, MATERIALS.scorchDecal, FXDecalType.SCORCH);

        // Bending vegetation outward (Grenade: lots of bending)
        if (ctx.systems?.wind) {
            ctx.systems.wind.addExplosion(pos.x, pos.y, pos.z, radius * 1.8, 0.6);
        }

        // Massive Intensity Buff (5.0 -> 25.0)
        WeaponFX.spawnDynamicLight(ctx.scene, pos, COLORS.FIRE_ORANGE.num, 25.0, radius * 6, 0.5, WeaponLightType.FIRE);
    },

    createMolotovImpact: (pos: THREE.Vector3, radius: number, hitWater: boolean, ctx: any) => {
        if (hitWater) {
            ctx.spawnParticle(pos.x, pos.y, pos.z, FXParticleType.SPLASH, 12);
            return;
        }
        const baseY = pos.y;
        ctx.spawnParticle(pos.x, baseY + 0.5, pos.z, FXParticleType.GLASS, 15);
        ctx.spawnParticle(pos.x, baseY + 0.5, pos.z, FXParticleType.FLASH, 1, undefined, _v2.set(0, 0, 0), COLORS.FIRE_ORANGE.num, 1.3, 0.22);
        ctx.spawnParticle(pos.x, baseY + 0.45, pos.z, FXParticleType.LARGE_FIRE, 10, undefined, undefined, undefined, 1.85);
        ctx.spawnParticle(pos.x, baseY + 1.0, pos.z, FXParticleType.BLACK_SMOKE, 6, undefined, undefined, undefined, 2.0);

        // Instant blazing fire ring on frame 0 so Molotov ground fire is unmistakably visible immediately!
        for (let i = 0; i < 16; i++) {
            const angle = (i / 16) * Math.PI * 2 + (Math.random() - 0.5) * 0.35;
            const dist = (0.2 + Math.random() * 0.72) * radius;
            const fx = pos.x + Math.cos(angle) * dist;
            const fz = pos.z + Math.sin(angle) * dist;
            const core = 1.0 - (dist / radius);
            ctx.spawnParticle(fx, baseY + 0.25 + core * 0.4, fz, FXParticleType.FIRE, 1, undefined, undefined, undefined, 1.05 + core * 1.15);
        }

        // Intensity Buff (3.0 -> 15.0)
        WeaponFX.spawnDynamicLight(ctx.scene, pos, COLORS.FIRE_RED.num, 15.0, radius * 5, 0.45, WeaponLightType.FIRE);
        ctx.spawnDecal(pos.x, pos.z, radius * 2.0, MATERIALS.scorchDecal, FXDecalType.SCORCH);
    },

    updateFireZoneVisuals: (pos: THREE.Vector3, radius: number, delta: number, ctx: any) => {
        // High-priority Camp-style volumetric fire pool for Molotov cocktails (relative to pos.y so slopes/overpasses work!)
        const baseY = pos.y;
        const fireDensity = 4.2;
        const targetFlameCount = Math.min(18, (radius * radius * fireDensity) * delta);
        let flameCount = Math.floor(targetFlameCount);
        if (Math.random() < (targetFlameCount - flameCount)) flameCount++;

        for (let j = 0; j < flameCount; j++) {
            const r = Math.max(Math.random(), Math.random()) * radius * 0.92;
            const theta = Math.random() * Math.PI * 2;
            const fx = pos.x + r * Math.cos(theta);
            const fzZ = pos.z + r * Math.sin(theta);
            const norm = r / radius;
            const core = (1.0 - norm) * (1.0 - norm);
            const scale = 0.85 + (core * 1.45);
            const y = baseY + 0.28 + (core * 0.45);
            ctx.spawnParticle(fx, y, fzZ, FXParticleType.FIRE, 1, undefined, undefined, undefined, scale);
        }

        // Rising soft billboard smoke from the Molotov fire pool
        if (Math.random() < Math.min(0.6, delta * 9.0)) {
            const r = Math.random() * radius * 0.65;
            const theta = Math.random() * Math.PI * 2;
            ctx.spawnParticle(pos.x + r * Math.cos(theta), baseY + 1.2, pos.z + r * Math.sin(theta), FXParticleType.SMOKE, 1, undefined, undefined, undefined, 1.2 + Math.random() * 0.6);
        }

        // Rising glowing embers
        if (Math.random() < Math.min(0.8, delta * 18.0)) {
            const r = Math.random() * radius * 0.85;
            const theta = Math.random() * Math.PI * 2;
            ctx.spawnParticle(pos.x + r * Math.cos(theta), baseY + 0.7, pos.z + r * Math.sin(theta), FXParticleType.SPARK, 1, undefined, undefined, undefined, 0.8);
        }

        if (Math.random() < 0.14) {
            _v1.set(pos.x, baseY + 1.2, pos.z);
            WeaponFX.spawnDynamicLight(ctx.scene, _v1, COLORS.FIRE_ORANGE.num, 7.0 + Math.random() * 4.0, radius * 4.0, 0.22, WeaponLightType.FIRE);
        }
    },

    createFlashbangImpact: (pos: THREE.Vector3, hitWater: boolean, ctx: any) => {
        if (hitWater) {
            // Spawn a small water column (1/10th size of grenade)
            for (let i = 0; i < 10; i++) {
                _v1.set(
                    (Math.random() - 0.5) * 0.4, // 1/10th horizontal spread
                    3.0 + Math.random() * 4.0,   // 1/10th upward velocity
                    (Math.random() - 0.5) * 0.4
                );
                ctx.spawnParticle(pos.x, pos.y, pos.z, FXParticleType.SPLASH, 1, undefined, _v1, undefined, 0.4 + Math.random() * 0.4);
            }
            return;
        }

        // --- REPEATED QUICK FLASH (Audit Fix) ---
        for (let i = 0; i < 3; i++) {
            const delay = i * 0.08;
            ctx.spawnParticle(pos.x, pos.y + 2, pos.z, FXParticleType.FLASH, 1, undefined, _v2.set(0, 0, 0), undefined, 6.0 + i * 2, 0.1, delay);
        }

        // Bending vegetation outward (Flashbang: less bending)
        if (ctx.systems?.wind) {
            ctx.systems.wind.addExplosion(pos.x, pos.y, pos.z, 5.0, 0.4);
        }

        // Blinding Intensity (10.0 -> 45.0)
        WeaponFX.spawnDynamicLight(ctx.scene, pos, COLORS.WHITE.num, 45.0, 60.0, 1.5);
        ctx.spawnDecal(pos.x, pos.z, 2.5, MATERIALS.scorchDecal, FXDecalType.SCORCH);
    },

    createMuzzleEffect: (scene: THREE.Scene, weapon: WeaponID, start: THREE.Vector3, direction: THREE.Vector3) => {
        if (!scene || weapon === WeaponID.NONE) return;

        // O(1) Data Lookup från vår Single Source of Truth
        const wepStats = WEAPONS[weapon] as WeaponStats;
        const profile = wepStats?.muzzle || DEFAULT_MUZZLE;

        // ZERO-GC Color Conversion
        _colorScratch.setHex(profile.colorHex);

        for (let i = 0; i < profile.count; i++) {
            const speed = profile.speedBase + Math.random() * profile.speedVar;

            // Apply spread if > 0
            const spreadMult = profile.spread > 0 ? 10.0 : 0.0;
            const vx = direction.x * speed + (Math.random() - 0.5) * profile.spread * spreadMult;
            const vy = direction.y * speed + (Math.random() - 0.5) * profile.spread * spreadMult;
            const vz = direction.z * speed + (Math.random() - 0.5) * profile.spread * spreadMult;

            const scale = profile.scaleBase + Math.random() * profile.scaleVar;
            const life = profile.lifeBase + Math.random() * profile.lifeVar;

            ParticlePool.spawnParticle(
                start.x, start.y, start.z,
                vx, vy, vz,
                scale, life,
                _colorScratch.r, _colorScratch.g, _colorScratch.b
            );
        }

        // Spawn dynamic light
        WeaponFX.spawnDynamicLight(
            scene,
            start,
            profile.colorHex,
            profile.lightIntensity,
            profile.lightDistance,
            profile.lifeBase,
            profile.lightType
        );
    },

    /**
     * Frekvensen arm & hand crackling electric arcs + sparks (Zero-GC, 1:1 Gameplay & Model Viewer).
     */
    drawArmCrackles: (
        scene: THREE.Scene,
        lShoulder: THREE.Vector3,
        lHand: THREE.Vector3,
        rShoulder: THREE.Vector3,
        rHand: THREE.Vector3,
        spawnParticle?: (x: number, y: number, z: number, type: FXParticleType, count: number, mesh?: any, vel?: THREE.Vector3, color?: number, scale?: number, life?: number) => void
    ) => {
        WeaponFX.drawArcLightning(scene, lShoulder, lHand, false);
        WeaponFX.drawArcLightning(scene, rShoulder, rHand, false);
        if (Math.random() > 0.35) {
            WeaponFX.drawArcLightning(scene, lHand, rHand, false);
        }
        if (spawnParticle) {
            spawnParticle(lHand.x, lHand.y, lHand.z, FXParticleType.SPARK, 2, undefined, undefined, 0x55eeff, 0.75);
            spawnParticle(rHand.x, rHand.y, rHand.z, FXParticleType.SPARK, 2, undefined, undefined, 0xffffff, 0.75);
        }
    },

    /**
     * Frekvensen ELECTRIC_BEAM: 10 converging electric arcs from BOTH hands meeting at a blazing focal point,
     * merging into 1 thick 2-layer 3D composite plasma beam + braided lightning bolts (Zero-GC, 1:1 Gameplay & Model Viewer!).
     */
    drawCompositeElectricBeam: (
        scene: THREE.Scene,
        lHand: THREE.Vector3,
        rHand: THREE.Vector3,
        forwardDir: THREE.Vector3,
        length: number = 9.0,
        spawnParticle?: (x: number, y: number, z: number, type: FXParticleType, count: number, mesh?: any, vel?: THREE.Vector3, color?: number, scale?: number, life?: number) => void
    ) => {
        initPools(scene);

        _bMid.addVectors(lHand, rHand).multiplyScalar(0.5);
        _bFocal.copy(_bMid).addScaledVector(forwardDir, 1.45);
        _bEnd.copy(_bFocal).addScaledVector(forwardDir, length);

        // 1. 10 converging electric arcs (5 from left hand + 5 from right hand) -> focal convergence node
        for (let i = 0; i < 5; i++) {
            _bStartSpread.set(
                lHand.x + (Math.random() - 0.5) * 0.22,
                lHand.y + (Math.random() - 0.5) * 0.22,
                lHand.z + (Math.random() - 0.5) * 0.16
            );
            WeaponFX.drawArcLightning(scene, _bStartSpread, _bFocal, false);

            _bStartSpread.set(
                rHand.x + (Math.random() - 0.5) * 0.22,
                rHand.y + (Math.random() - 0.5) * 0.22,
                rHand.z + (Math.random() - 0.5) * 0.16
            );
            WeaponFX.drawArcLightning(scene, _bStartSpread, _bFocal, false);
        }

        // 2. Blazing convergence core flash + dynamic light
        if (spawnParticle) {
            spawnParticle(_bFocal.x, _bFocal.y, _bFocal.z, FXParticleType.ELECTRIC_FLASH, 1, undefined, undefined, 0xaaeeff, 0.85, 0.09);
        }
        WeaponFX.spawnDynamicLight(scene, _bFocal, COLORS.ELECTRIC_FLASH.num, 14.0, length * 1.5, 0.12, WeaponLightType.ELECTRIC);

        // 3. Thick composite main 3D plasma cylinder (white-hot core + cyan plasma outer sheath)
        let beamNode: PlasmaBeamNode | null = null;
        for (let i = 0; i < BEAM_CYL_POOL_SIZE; i++) {
            if (!_beamPool[i].active) {
                beamNode = _beamPool[i];
                break;
            }
        }
        if (!beamNode) beamNode = _beamPool[0];
        if (beamNode) {
            _bMid.addVectors(_bFocal, _bEnd).multiplyScalar(0.5);
            beamNode.core.position.copy(_bMid);
            beamNode.core.lookAt(_bEnd);
            beamNode.core.scale.set(0.11, 0.11, length);
            beamNode.core.visible = true;

            beamNode.sheath.position.copy(_bMid);
            beamNode.sheath.lookAt(_bEnd);
            beamNode.sheath.scale.set(0.28, 0.28, length);
            beamNode.sheath.visible = true;

            beamNode.life = 0.11;
            beamNode.maxLife = 0.11;
            beamNode.active = true;
        }

        // 4. Braided high-voltage lightning bolts wrapped around the thick composite beam
        WeaponFX.drawArcLightning(scene, _bFocal, _bEnd, true);
    },

    /**
     * Metallkrossaren MAGNETIC_CHAIN: Electrified arcs leaping directly along BOTH detached chains
     * (root -> hook) + hook sparks (Zero-GC, 1:1 Gameplay & Model Viewer!).
     */
    drawChainLightning: (
        scene: THREE.Scene,
        rig: BossRig,
        spawnParticle?: (x: number, y: number, z: number, type: FXParticleType, count: number, mesh?: any, vel?: THREE.Vector3, color?: number, scale?: number, life?: number) => void
    ) => {
        if (!rig.chains) return;
        for (let ci = 0; ci < rig.chains.length; ci++) {
            const ch = rig.chains[ci];
            ch.root.getWorldPosition(_bChainStart);
            ch.hook.getWorldPosition(_bChainEnd);
            WeaponFX.drawArcLightning(scene, _bChainStart, _bChainEnd, false);
            if (spawnParticle) {
                spawnParticle(_bChainEnd.x, _bChainEnd.y, _bChainEnd.z, FXParticleType.SPARK, 2, undefined, undefined, ci === 0 ? 0x55eeff : 0xffaa33, 0.85);
            }
        }
    },

    /**
     * Fires any weapon's authentic gameplay visual FX (used 1:1 by Model Viewer!).
     */
    triggerWeaponPreview: (
        scene: THREE.Scene,
        weaponId: HoldableID,
        muzzlePos: THREE.Vector3,
        dir: THREE.Vector3,
        ctx: any
    ) => {
        if (weaponId === ToolID.RADIO) {
            ctx.spawnParticle(muzzlePos.x, muzzlePos.y, muzzlePos.z, FXParticleType.SHOCKWAVE, 1, undefined, undefined, 0x22ee88, 3.0, 0.55);
            return;
        }

        if (weaponId === WeaponID.GRENADE) {
            _bEnd.copy(muzzlePos).addScaledVector(dir, 2.4);
            _bEnd.y = 0.2;
            WeaponFX.createGrenadeImpact(_bEnd, 4.2, false, ctx);
            return;
        }

        if (weaponId === WeaponID.MOLOTOV) {
            _bEnd.copy(muzzlePos).addScaledVector(dir, 2.2);
            _bEnd.y = 0.2;
            WeaponFX.createMolotovImpact(_bEnd, 3.5, false, ctx);
            return;
        }

        if (weaponId === WeaponID.FLASHBANG) {
            _bEnd.copy(muzzlePos).addScaledVector(dir, 2.2);
            _bEnd.y = 0.3;
            WeaponFX.createFlashbangImpact(_bEnd, false, ctx);
            return;
        }

        if (weaponId === WeaponID.FLAMETHROWER) {
            WeaponFX.drawFlames(scene, muzzlePos, dir, 6.5);
            WeaponFX.createMuzzleEffect(scene, WeaponID.FLAMETHROWER, muzzlePos, dir);
            return;
        }

        if (weaponId === WeaponID.CRYO_CANNON) {
            WeaponFX.drawCryoStream(scene, muzzlePos, dir, 7.5);
            WeaponFX.createMuzzleEffect(scene, WeaponID.CRYO_CANNON, muzzlePos, dir);
            return;
        }

        if (weaponId === WeaponID.ARC_CANNON) {
            _bEnd.copy(muzzlePos).addScaledVector(dir, 5.5);
            WeaponFX.drawArcLightning(scene, muzzlePos, _bEnd, true);
            ctx.spawnParticle(muzzlePos.x, muzzlePos.y, muzzlePos.z, FXParticleType.ELECTRIC_FLASH, 2, undefined, undefined, 0x55eeff, 0.7);
            return;
        }

        // Ballistic firearms (Pistol, Revolver, SMG, Rifle, Shotgun, Minigun) -> real gameplay muzzle + projectiles!
        WeaponFX.createMuzzleEffect(scene, weaponId as WeaponID, muzzlePos, dir);
        ctx.spawnParticle(muzzlePos.x, muzzlePos.y, muzzlePos.z, FXParticleType.SPARK, weaponId === WeaponID.SHOTGUN ? 6 : 3, undefined, undefined, 0xffdd66, 0.65);
        ctx.spawnParticle(muzzlePos.x, muzzlePos.y, muzzlePos.z, FXParticleType.SMOKE, 1, undefined, undefined, 0x6a7280, weaponId === WeaponID.SHOTGUN ? 0.35 : 0.22, 0.55);

        const isShotgun = weaponId === WeaponID.SHOTGUN;
        const pellets = isShotgun ? 8 : 1;
        const spread = isShotgun ? 0.16 : (weaponId === WeaponID.MINIGUN ? 0.06 : 0.01);
        for (let i = 0; i < pellets; i++) {
            const angleOff = spread > 0 ? (Math.random() - 0.5) * spread * 2.0 : 0;
            const ca = Math.cos(angleOff);
            const sa = Math.sin(angleOff);
            _bStartSpread.set(dir.x * ca - dir.z * sa, 0, dir.x * sa + dir.z * ca).normalize();
            ProjectileSystem.launchBullet(muzzlePos, _bStartSpread, weaponId as WeaponID, 10, 0.28);
        }
    },

    // Muzzle: Smoke
    createMuzzleSmoke: (start: THREE.Vector3, scene?: THREE.Scene | null, particlesList?: any[]) => {
        if (scene && particlesList) {
            for (let i = 0; i < 6; i++) {
                _v1.set((Math.random() - 0.5) * 1.4, 0.9 + Math.random() * 1.4, (Math.random() - 0.5) * 1.4);
                FXSystem.spawnParticle(scene, particlesList, start.x, start.y, start.z, FXParticleType.SMOKE, 1, undefined, _v1, undefined, 0.35 + Math.random() * 0.45, 0.8 + Math.random() * 0.8);
            }
        }
    },

};
