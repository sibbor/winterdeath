import * as THREE from 'three';
import { GEOMETRY, MATERIALS } from '../utils/assets';
import { GamePlaySounds } from '../utils/audio/AudioLib';
import { MaterialType } from '../content/environment';
import { FXParticleType, FXDecalType, ParticleState, FXSpawnRequest } from '../types/FXTypes';
import { COLORS, ENEMY_COLORS } from '../utils/ui/ColorUtils';
import { MAX_ENTITIES, FX } from '../content/constants';
import { SystemID } from './SystemID';
import { WinterEngine } from '../core/engine/WinterEngine';
import { ChunkManager } from '../core/world/ChunkManager';

// --- DOD JUMP TABLES (Zero-GC Lookups) ---
const NUM_PARTICLE_TYPES = FX.NUM_PARTICLE_TYPES; // Increased to accommodate SCRAP, MEAT, and future expansion
const PHYSICS_FLAGS = new Uint8Array(NUM_PARTICLE_TYPES);
const INSTANCED_FLAGS = new Uint8Array(NUM_PARTICLE_TYPES);
const ESSENTIAL_FLAGS = new Uint8Array(NUM_PARTICLE_TYPES);
const CANONICAL_MESH_TYPE = new Uint8Array(NUM_PARTICLE_TYPES);
const PARTICLE_COLORS = new Uint32Array(NUM_PARTICLE_TYPES);
const PARTICLE_TTL = new Float32Array(NUM_PARTICLE_TYPES);

const _tempColor = new THREE.Color();
const _flameStartColor = new THREE.Color(0xffaa22);
const _flameEndColor = new THREE.Color(0xff2200);
const _renderScale = new THREE.Vector3();
const _v1 = new THREE.Vector3();
const _UP = new THREE.Vector3(0, 1, 0);
const _dummyMatrix = new THREE.Matrix4();
const _dummyQuat = new THREE.Quaternion();
const _decalEuler = new THREE.Euler();
const _decalPos = new THREE.Vector3();
const _decalScale = new THREE.Vector3();
const _zeroMatrix = new THREE.Matrix4().makeScale(0, 0, 0);
const _lastSpawnX = new Float32Array(NUM_PARTICLE_TYPES);
const _lastSpawnZ = new Float32Array(NUM_PARTICLE_TYPES);

const REQUEST_POOL: FXSpawnRequest[] = [];
const DECAL_REQUEST_POOL: FXSpawnRequest[] = [];

// --- INSTANCED GROUND DECALS (600 individual meshes -> 3 InstancedMesh draw calls!) ---
interface InstancedDecalBucket {
    mesh: THREE.InstancedMesh | null;
    cap: number;
    count: number;
    head: number;
    posX: Float32Array;
    posY: Float32Array;
    posZ: Float32Array;
    rotZ: Float32Array;
    curScale: Float32Array;
    targetScale: Float32Array;
    chunkKeys: Int32Array;
    growingIndices: Uint16Array;
    growingCount: number;
    dirty: boolean;
}

function createDecalBucket(cap: number): InstancedDecalBucket {
    const chunkKeys = new Int32Array(cap);
    chunkKeys.fill(-1);
    return {
        mesh: null,
        cap,
        count: 0,
        head: 0,
        posX: new Float32Array(cap),
        posY: new Float32Array(cap),
        posZ: new Float32Array(cap),
        rotZ: new Float32Array(cap),
        curScale: new Float32Array(cap),
        targetScale: new Float32Array(cap),
        chunkKeys,
        growingIndices: new Uint16Array(cap),
        growingCount: 0,
        dirty: false
    };
}

// Bucket 0: BLOOD (GEOMETRY.decal + MATERIALS.bloodDecal)
// Bucket 1: SPLATTER (GEOMETRY.splatterDecal + MATERIALS.bloodDecal)
// Bucket 2: SCORCH (GEOMETRY.scorchDecal + MATERIALS.scorchDecal)
const _decalBuckets: InstancedDecalBucket[] = [
    createDecalBucket(MAX_ENTITIES.DECALS),
    createDecalBucket(256),
    createDecalBucket(256)
];

function ensureDecalBucketMesh(scene: THREE.Scene | null, bucketIdx: number): THREE.InstancedMesh {
    const b = _decalBuckets[bucketIdx];
    if (!b.mesh) {
        const geo = bucketIdx === 1 ? GEOMETRY.splatterDecal : (bucketIdx === 2 ? GEOMETRY.scorchDecal : GEOMETRY.decal);
        const mat = bucketIdx === 2 ? MATERIALS.scorchDecal : MATERIALS.bloodDecal;
        const imesh = new THREE.InstancedMesh(geo, mat, b.cap);
        imesh.frustumCulled = false;
        imesh.castShadow = false;
        imesh.receiveShadow = bucketIdx !== 2;
        imesh.renderOrder = bucketIdx === 2 ? 10 : (bucketIdx === 1 ? 51 : 50);
        imesh.count = 0;
        imesh.visible = false;
        imesh.userData.isSharedAsset = true;
        imesh.userData.isEngineStatic = true;
        b.mesh = imesh;
    }
    if (scene && b.mesh.parent !== scene) {
        scene.add(b.mesh);
    }
    return b.mesh;
}

// --- SETTLED STATIC GORE RING BUFFER (0 ms CPU & 0 bytes/frame GPU upload once gore stops moving!) ---
const SETTLED_GORE_CAP = 800;
let _settledGoreMesh: THREE.InstancedMesh | null = null;
let _settledGoreCount = 0;
let _settledGoreHead = 0;

function ensureSettledGoreMesh(scene: THREE.Scene | null): THREE.InstancedMesh {
    if (!_settledGoreMesh) {
        const imesh = new THREE.InstancedMesh(GEOMETRY.gore, MATERIALS.gore, SETTLED_GORE_CAP);
        imesh.frustumCulled = false;
        imesh.castShadow = false;
        imesh.receiveShadow = true;
        imesh.renderOrder = 60;
        imesh.count = 0;
        imesh.visible = false;
        imesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(SETTLED_GORE_CAP * 3), 3);
        imesh.userData.isSharedAsset = true;
        imesh.userData.isEngineStatic = true;
        _settledGoreMesh = imesh;
    }
    if (scene && _settledGoreMesh.parent !== scene) {
        scene.add(_settledGoreMesh);
    }
    return _settledGoreMesh;
}

function bakeSettledGore(scene: THREE.Scene, p: ParticleState) {
    const imesh = ensureSettledGoreMesh(scene);
    const slot = _settledGoreHead;
    _settledGoreHead = (_settledGoreHead + 1) % SETTLED_GORE_CAP;
    if (_settledGoreCount < SETTLED_GORE_CAP) _settledGoreCount++;

    _dummyQuat.setFromEuler(p.rot);
    _dummyMatrix.compose(p.pos, _dummyQuat, p.scaleVec);
    imesh.setMatrixAt(slot, _dummyMatrix);
    imesh.setColorAt(slot, _tempColor.setHex(p.color ?? PARTICLE_COLORS[FXParticleType.GORE]));
    imesh.count = _settledGoreCount;
    imesh.visible = true;
    imesh.instanceMatrix.clearUpdateRanges();
    imesh.instanceMatrix.addUpdateRange(slot * 16, 16);
    imesh.instanceMatrix.needsUpdate = true;
    if (imesh.instanceColor) {
        imesh.instanceColor.clearUpdateRanges();
        imesh.instanceColor.addUpdateRange(slot * 3, 3);
        imesh.instanceColor.needsUpdate = true;
    }
}

// --- O(1) INPLACE GORE RECYCLER ---
const _goreStatesBuffer = new Array<ParticleState | null>(800).fill(null);
let _goreBufferHead = 0;
let _goreBufferCount = 0;

/**
 * FX System Initialization
 * Populates TypedArrays strictly indexed by the FXParticleType enum.
 * Ensures O(1) jump lookups without hidden allocation overhead.
 */
const initTypedArrays = () => {
    // Default Fallbacks
    PARTICLE_TTL.fill(0.5);
    _lastSpawnX.fill(-999);
    _lastSpawnZ.fill(-999);
    for (let i = 0; i < NUM_PARTICLE_TYPES; i++) CANONICAL_MESH_TYPE[i] = i;

    // --- CANONICAL BASE MATERIAL BUCKETS (Campfire Standard: fire, smoke, sparks) ---
    // Preserves 100% unique per-type physics, color, size, alpha & velocity while cutting ~11 draw calls!
    CANONICAL_MESH_TYPE[FXParticleType.FLAME] = FXParticleType.FIRE;
    CANONICAL_MESH_TYPE[FXParticleType.LARGE_FIRE] = FXParticleType.FIRE;
    CANONICAL_MESH_TYPE[FXParticleType.CAMPFIRE_FLAME] = FXParticleType.FIRE;
    CANONICAL_MESH_TYPE[FXParticleType.ENEMY_EFFECT_FLAME] = FXParticleType.FIRE;

    CANONICAL_MESH_TYPE[FXParticleType.LARGE_SMOKE] = FXParticleType.SMOKE;
    CANONICAL_MESH_TYPE[FXParticleType.BLACK_SMOKE] = FXParticleType.SMOKE;
    CANONICAL_MESH_TYPE[FXParticleType.CAMPFIRE_SMOKE] = FXParticleType.SMOKE;
    CANONICAL_MESH_TYPE[FXParticleType.SNOW_PUFF] = FXParticleType.SMOKE;

    CANONICAL_MESH_TYPE[FXParticleType.CAMPFIRE_SPARK] = FXParticleType.SPARK;
    CANONICAL_MESH_TYPE[FXParticleType.ENEMY_EFFECT_SPARK] = FXParticleType.SPARK;
    CANONICAL_MESH_TYPE[FXParticleType.MAGNETIC_SPARKS] = FXParticleType.SPARK;

    // --- PHYSICS FLAGS (1 = true) ---
    PHYSICS_FLAGS[FXParticleType.DEBRIS] = 1;
    PHYSICS_FLAGS[FXParticleType.GLASS] = 1;
    PHYSICS_FLAGS[FXParticleType.GORE] = 1;
    PHYSICS_FLAGS[FXParticleType.SPLASH] = 1;
    PHYSICS_FLAGS[FXParticleType.BLOOD_SPLATTER] = 1;
    PHYSICS_FLAGS[FXParticleType.SCRAP] = 1;

    // --- INSTANCED FLAGS ---
    INSTANCED_FLAGS[FXParticleType.FIRE] = 1;
    INSTANCED_FLAGS[FXParticleType.FLAME] = 1;
    INSTANCED_FLAGS[FXParticleType.LARGE_FIRE] = 1;
    INSTANCED_FLAGS[FXParticleType.SMOKE] = 1;
    INSTANCED_FLAGS[FXParticleType.LARGE_SMOKE] = 1;
    INSTANCED_FLAGS[FXParticleType.SPARK] = 1;
    INSTANCED_FLAGS[FXParticleType.MUZZLE] = 1;
    INSTANCED_FLAGS[FXParticleType.ENEMY_EFFECT_STUN] = 1;
    INSTANCED_FLAGS[FXParticleType.ELECTRIC_FLASH] = 1;
    INSTANCED_FLAGS[FXParticleType.ENEMY_EFFECT_FLAME] = 1;
    INSTANCED_FLAGS[FXParticleType.ENEMY_EFFECT_SPARK] = 1;
    INSTANCED_FLAGS[FXParticleType.GORE] = 1;
    INSTANCED_FLAGS[FXParticleType.SPLASH] = 1;
    INSTANCED_FLAGS[FXParticleType.IMPACT_SPLAT] = 1;
    INSTANCED_FLAGS[FXParticleType.CAMPFIRE_FLAME] = 1;
    INSTANCED_FLAGS[FXParticleType.CAMPFIRE_SPARK] = 1;
    INSTANCED_FLAGS[FXParticleType.CAMPFIRE_SMOKE] = 1;
    INSTANCED_FLAGS[FXParticleType.FLAMETHROWER_FIRE] = 1;
    INSTANCED_FLAGS[FXParticleType.GROUND_IMPACT] = 1;
    INSTANCED_FLAGS[FXParticleType.SHOCKWAVE] = 1;
    INSTANCED_FLAGS[FXParticleType.FROST_NOVA] = 1;
    INSTANCED_FLAGS[FXParticleType.SCREECH_WAVE] = 1;
    INSTANCED_FLAGS[FXParticleType.ELECTRIC_BEAM] = 1;
    INSTANCED_FLAGS[FXParticleType.MAGNETIC_SPARKS] = 1;
    INSTANCED_FLAGS[FXParticleType.IMPACT] = 1;
    INSTANCED_FLAGS[FXParticleType.BLAST_RADIUS] = 1;
    INSTANCED_FLAGS[FXParticleType.BLACK_SMOKE] = 1;
    INSTANCED_FLAGS[FXParticleType.DEBRIS_TRAIL] = 1;
    INSTANCED_FLAGS[FXParticleType.BLOOD_SPLATTER] = 1;
    INSTANCED_FLAGS[FXParticleType.SCRAP] = 1;
    INSTANCED_FLAGS[FXParticleType.SNOW_PUFF] = 1;
    INSTANCED_FLAGS[FXParticleType.DEBRIS] = 1;
    INSTANCED_FLAGS[FXParticleType.GLASS] = 1;

    // --- ESSENTIAL FLAGS (Highest priority: bypass ambientQueue cap & spatial dedup!) ---
    ESSENTIAL_FLAGS[FXParticleType.FIRE] = 1;
    ESSENTIAL_FLAGS[FXParticleType.FLAME] = 1;
    ESSENTIAL_FLAGS[FXParticleType.LARGE_FIRE] = 1;
    ESSENTIAL_FLAGS[FXParticleType.SMOKE] = 1;
    ESSENTIAL_FLAGS[FXParticleType.BLACK_SMOKE] = 1;
    ESSENTIAL_FLAGS[FXParticleType.LARGE_SMOKE] = 1;
    ESSENTIAL_FLAGS[FXParticleType.ENEMY_EFFECT_FLAME] = 1;
    ESSENTIAL_FLAGS[FXParticleType.ENEMY_EFFECT_SPARK] = 1;
    ESSENTIAL_FLAGS[FXParticleType.SNOW_PUFF] = 1;
    ESSENTIAL_FLAGS[FXParticleType.FLASH] = 1;
    ESSENTIAL_FLAGS[FXParticleType.ELECTRIC_FLASH] = 1;
    ESSENTIAL_FLAGS[FXParticleType.SPARK] = 1;
    ESSENTIAL_FLAGS[FXParticleType.SPLASH] = 1;
    ESSENTIAL_FLAGS[FXParticleType.BLOOD_SPLATTER] = 1;
    ESSENTIAL_FLAGS[FXParticleType.BLOOD_SPLAT] = 1;
    ESSENTIAL_FLAGS[FXParticleType.IMPACT] = 1;
    ESSENTIAL_FLAGS[FXParticleType.ENEMY_EFFECT_STUN] = 1;
    ESSENTIAL_FLAGS[FXParticleType.MUZZLE] = 1;
    ESSENTIAL_FLAGS[FXParticleType.MUZZLE_FLASH] = 1;
    ESSENTIAL_FLAGS[FXParticleType.MUZZLE_SPARK] = 1;
    ESSENTIAL_FLAGS[FXParticleType.MUZZLE_SMOKE] = 1;
    ESSENTIAL_FLAGS[FXParticleType.GORE] = 1;

    // --- COLORS ---
    PARTICLE_COLORS[FXParticleType.FLAME] = COLORS.FIRE_ORANGE.num;
    PARTICLE_COLORS[FXParticleType.FIRE] = COLORS.FIRE_ORANGE.num;
    PARTICLE_COLORS[FXParticleType.LARGE_FIRE] = COLORS.FIRE_ORANGE.num;
    PARTICLE_COLORS[FXParticleType.CAMPFIRE_FLAME] = COLORS.FIRE_ORANGE.num;
    PARTICLE_COLORS[FXParticleType.ENEMY_EFFECT_FLAME] = COLORS.FIRE_ORANGE.num;
    PARTICLE_COLORS[FXParticleType.FLAMETHROWER_FIRE] = COLORS.FIRE_ORANGE.num;
    PARTICLE_COLORS[FXParticleType.ENEMY_EFFECT_STUN] = COLORS.ELECTRIC_FLASH.num;
    PARTICLE_COLORS[FXParticleType.CAMPFIRE_SPARK] = COLORS.ELECTRIC_FLASH.num;
    PARTICLE_COLORS[FXParticleType.ENEMY_EFFECT_SPARK] = COLORS.ELECTRIC_FLASH.num;
    PARTICLE_COLORS[FXParticleType.ELECTRIC_BEAM] = ENEMY_COLORS.ELECTRIC_ARC_FLASH.num;
    PARTICLE_COLORS[FXParticleType.MAGNETIC_SPARKS] = COLORS.ELECTRIC_FLASH.num;
    PARTICLE_COLORS[FXParticleType.SPARK] = COLORS.YELLOW.num;
    PARTICLE_COLORS[FXParticleType.IMPACT] = COLORS.YELLOW.num;
    PARTICLE_COLORS[FXParticleType.SMOKE] = COLORS.GRAY.num;
    PARTICLE_COLORS[FXParticleType.LARGE_SMOKE] = COLORS.GRAY.num;
    PARTICLE_COLORS[FXParticleType.CAMPFIRE_SMOKE] = COLORS.GRAY.num;
    PARTICLE_COLORS[FXParticleType.BLACK_SMOKE] = COLORS.BLACK.num;
    PARTICLE_COLORS[FXParticleType.BLOOD_SPLATTER] = COLORS.RED_DIM.num;
    PARTICLE_COLORS[FXParticleType.GORE] = COLORS.RED_DIM.num;
    PARTICLE_COLORS[FXParticleType.GLASS] = COLORS.WHITE.num;
    PARTICLE_COLORS[FXParticleType.FLASH] = COLORS.WHITE.num;
    PARTICLE_COLORS[FXParticleType.ELECTRIC_FLASH] = COLORS.WHITE.num;
    PARTICLE_COLORS[FXParticleType.SHOCKWAVE] = COLORS.WHITE.num;
    PARTICLE_COLORS[FXParticleType.FROST_NOVA] = COLORS.WHITE.num;
    PARTICLE_COLORS[FXParticleType.SCREECH_WAVE] = COLORS.WHITE.num;
    PARTICLE_COLORS[FXParticleType.SPLASH] = COLORS.CYAN.num;
    PARTICLE_COLORS[FXParticleType.BLAST_RADIUS] = COLORS.RED.num;
    PARTICLE_COLORS[FXParticleType.DEBRIS_TRAIL] = COLORS.GRAY.num;
    PARTICLE_COLORS[FXParticleType.SCRAP] = COLORS.GRAY.num;
    PARTICLE_COLORS[FXParticleType.SNOW_PUFF] = COLORS.WHITE.num;

    // --- TTL (Seconds) ---
    PARTICLE_TTL[FXParticleType.BLOOD_SPLATTER] = 1.8;
    PARTICLE_TTL[FXParticleType.SPLASH] = 1.0;
    PARTICLE_TTL[FXParticleType.DEBRIS] = 2.0;
    PARTICLE_TTL[FXParticleType.GORE] = 5.5;
    PARTICLE_TTL[FXParticleType.LARGE_FIRE] = 1.25;
    PARTICLE_TTL[FXParticleType.LARGE_SMOKE] = 2.8;
    PARTICLE_TTL[FXParticleType.BLACK_SMOKE] = 2.8;
    PARTICLE_TTL[FXParticleType.FLAME] = 1.1;
    PARTICLE_TTL[FXParticleType.FIRE] = 1.1;
    PARTICLE_TTL[FXParticleType.CAMPFIRE_FLAME] = 1.1;
    PARTICLE_TTL[FXParticleType.SMOKE] = 2.2;
    PARTICLE_TTL[FXParticleType.CAMPFIRE_SMOKE] = 2.4;
    PARTICLE_TTL[FXParticleType.SPARK] = 0.9;
    PARTICLE_TTL[FXParticleType.CAMPFIRE_SPARK] = 0.9;
    PARTICLE_TTL[FXParticleType.ENEMY_EFFECT_FLAME] = 0.6;
    PARTICLE_TTL[FXParticleType.ENEMY_EFFECT_SPARK] = 0.3;
    PARTICLE_TTL[FXParticleType.ELECTRIC_BEAM] = 0.2;
    PARTICLE_TTL[FXParticleType.GROUND_IMPACT] = 0.5;
    PARTICLE_TTL[FXParticleType.SHOCKWAVE] = 0.5;
    PARTICLE_TTL[FXParticleType.FROST_NOVA] = 0.5;
    PARTICLE_TTL[FXParticleType.SCREECH_WAVE] = 0.4;
    PARTICLE_TTL[FXParticleType.MAGNETIC_SPARKS] = 0.6;
    PARTICLE_TTL[FXParticleType.IMPACT] = 0.2;
    PARTICLE_TTL[FXParticleType.SNOW_PUFF] = 0.45;
    PARTICLE_TTL[0] = 0.5; // Default fallback
};

initTypedArrays();

const _FALLBACK_REQUEST: FXSpawnRequest = {
    scene: null as any,
    x: 0, y: 0, z: 0, type: FXParticleType.NONE, customVel: new THREE.Vector3(),
    hasCustomVel: false, color: undefined, scale: undefined, life: undefined, material: undefined
};

// Limits
const MAX_INSTANCES_PER_MESH = FX.MAX_INSTANCES_PER_MESH;
const MAX_AMBIENT_SPAWNS_PER_FRAME = FX.MAX_AMBIENT_SPAWNS_PER_FRAME;
const AMBIENT_QUEUE_HARD_CAP = FX.AMBIENT_QUEUE_HARD_CAP;
const MAX_DECALS = MAX_ENTITIES.DECALS;
const MAX_PARTICLE_REQUESTS = MAX_ENTITIES.PARTICLE_REQUESTS;

for (let i = 0; i < MAX_PARTICLE_REQUESTS; i++) {
    REQUEST_POOL.push({
        scene: null as any, x: 0, y: 0, z: 0, type: FXParticleType.NONE,
        customVel: new THREE.Vector3(), hasCustomVel: false, color: undefined,
        scale: undefined, life: undefined, material: undefined
    });
}

for (let i = 0; i < MAX_DECALS; i++) {
    DECAL_REQUEST_POOL.push({
        scene: null as any, x: 0, y: 0, z: 0, type: FXDecalType.NONE,
        customVel: new THREE.Vector3(), hasCustomVel: false, color: undefined,
        scale: undefined, life: undefined, material: undefined
    });
}

const _INITIAL_STATE_POOL: ParticleState[] = [];
const _INITIAL_STATE_FREE: number[] = [];
for (let i = 0; i < MAX_ENTITIES.PARTICLE_STATES; i++) {
    _INITIAL_STATE_POOL.push({
        pos: new THREE.Vector3(), rot: new THREE.Euler(),
        scaleVec: new THREE.Vector3(1, 1, 1), vel: new THREE.Vector3(),
        rotVel: new THREE.Vector3(), life: 0, maxLife: 0, type: FXParticleType.NONE,
        isPooled: false, isInstanced: false, isPhysics: false, landed: false,
        inUse: false, color: undefined, _poolIdx: i, bounces: 0, skidding: false
    });
    _INITIAL_STATE_FREE.push(i);
}

export const FXSystem = {
    systemId: SystemID.FX,
    id: 'fx_system',

    setPrecompileVisible: (scene: THREE.Scene, visible: boolean) => {
        _dummyMatrix.makeTranslation(0, -1000, 0);
        for (let b = 0; b < _decalBuckets.length; b++) {
            const imesh = ensureDecalBucketMesh(scene, b);
            if (visible) {
                if (imesh.count === 0) {
                    imesh.setMatrixAt(0, _dummyMatrix);
                    imesh.instanceMatrix.needsUpdate = true;
                    imesh.count = 1;
                }
                imesh.visible = true;
            } else {
                const active = _decalBuckets[b].count;
                imesh.count = active;
                imesh.visible = active > 0;
            }
        }
        const gore = ensureSettledGoreMesh(scene);
        if (visible) {
            if (gore.count === 0) {
                gore.setMatrixAt(0, _dummyMatrix);
                gore.instanceMatrix.needsUpdate = true;
                gore.count = 1;
            }
            gore.visible = true;
        } else {
            gore.count = _settledGoreCount;
            gore.visible = _settledGoreCount > 0;
        }
    },

    // --- ZERO-GC CIRCULAR RING BUFFERS FOR QUEUES ---
    essentialQueue: new Array<FXSpawnRequest | null>(MAX_PARTICLE_REQUESTS).fill(null),
    ambientQueue: new Array<FXSpawnRequest | null>(MAX_PARTICLE_REQUESTS).fill(null),
    decalQueue: new Array<FXSpawnRequest | null>(MAX_DECALS).fill(null),

    _essentialQueueHead: 0,
    _essentialQueueTail: 0,
    _essentialQueueCount: 0,

    _ambientQueueHead: 0,
    _ambientQueueTail: 0,
    _ambientQueueCount: 0,

    _decalQueueHead: 0,
    _decalQueueTail: 0,
    _decalQueueCount: 0,
    
    _decalPoolIdx: 0,

    // --- SPATIAL DISPOSAL REGISTRY (Phase 5) ---
    // Key: SMI Chunk Key -> Value: Array of decals in that chunk
    _decalRegistry: new Map<number, THREE.Mesh[]>(),
    _registryArrayPool: [] as THREE.Mesh[][],

    /**
     * Cleanly clears active particles, decals, and instanced mesh counts.
     * Used when entering/exiting Model Viewer or resetting a session so zero particles leak across scenes.
     */
    clearActive: (particlesList: ParticleState[], decalList?: THREE.Mesh[]) => {
        for (let i = particlesList.length - 1; i >= 0; i--) {
            const p = particlesList[i];
            if (p) {
                p.inUse = false;
                FXSystem.FREE_STATE_INDICES.push(p._poolIdx);
            }
        }
        particlesList.length = 0;

        if (decalList) {
            for (let i = 0; i < decalList.length; i++) {
                const d = decalList[i];
                if (d) {
                    if (d.parent) d.parent.remove(d);
                    d.userData._chunkKey = undefined;
                    d.userData._registryIdx = undefined;
                    FXSystem.recycleMesh(d as THREE.Mesh<THREE.BufferGeometry, THREE.Material>);
                }
            }
            decalList.length = 0;
        }
        // Clear spatial decal registry so chunk hibernation never hides newly spawned decals in the next sector!
        for (const arr of FXSystem._decalRegistry.values()) {
            arr.length = 0;
            FXSystem._registryArrayPool.push(arr);
        }
        FXSystem._decalRegistry.clear();
        FXSystem._decalPoolIdx = 0;

        // Drain queues back to pools
        while (FXSystem._essentialQueueCount > 0) {
            const req = FXSystem.essentialQueue[FXSystem._essentialQueueHead];
            FXSystem.essentialQueue[FXSystem._essentialQueueHead] = null;
            FXSystem._essentialQueueHead = (FXSystem._essentialQueueHead + 1) % MAX_PARTICLE_REQUESTS;
            FXSystem._essentialQueueCount--;
            if (req) REQUEST_POOL.push(req);
        }
        while (FXSystem._ambientQueueCount > 0) {
            const req = FXSystem.ambientQueue[FXSystem._ambientQueueHead];
            FXSystem.ambientQueue[FXSystem._ambientQueueHead] = null;
            FXSystem._ambientQueueHead = (FXSystem._ambientQueueHead + 1) % MAX_PARTICLE_REQUESTS;
            FXSystem._ambientQueueCount--;
            if (req) REQUEST_POOL.push(req);
        }
        while (FXSystem._decalQueueCount > 0) {
            const req = FXSystem.decalQueue[FXSystem._decalQueueHead];
            FXSystem.decalQueue[FXSystem._decalQueueHead] = null;
            FXSystem._decalQueueHead = (FXSystem._decalQueueHead + 1) % MAX_DECALS;
            FXSystem._decalQueueCount--;
            if (req) DECAL_REQUEST_POOL.push(req);
        }

        _goreStatesBuffer.fill(null);
        _goreBufferHead = 0;
        _goreBufferCount = 0;

        for (const arr of FXSystem._decalRegistry.values()) {
            arr.length = 0;
            FXSystem._registryArrayPool.push(arr);
        }
        FXSystem._decalRegistry.clear();
        FXSystem._decalPoolIdx = 0;

        const iKeys = FXSystem._activeInstancedKeys;
        for (let k = 0; k < iKeys.length; k++) {
            const t = iKeys[k];
            const imesh = FXSystem._instancedMeshes[t];
            if (imesh) {
                imesh.count = 0;
                imesh.visible = false;
            }
            FXSystem._instancedCounts[t] = 0;
            FXSystem._prevInstancedCounts[t] = 0;
        }

        // Clear Instanced Decals & Settled Gore cleanly
        for (let bi = 0; bi < _decalBuckets.length; bi++) {
            const b = _decalBuckets[bi];
            b.count = 0;
            b.head = 0;
            b.growingCount = 0;
            b.dirty = false;
            b.chunkKeys.fill(-1);
            if (b.mesh) {
                b.mesh.count = 0;
                b.mesh.visible = false;
            }
        }
        _settledGoreCount = 0;
        _settledGoreHead = 0;
        if (_settledGoreMesh) {
            _settledGoreMesh.count = 0;
            _settledGoreMesh.visible = false;
        }
    },

    hasActiveInstancedVisuals: (): boolean => {
        if (_settledGoreCount > 0) return true;
        for (let bi = 0; bi < _decalBuckets.length; bi++) {
            if (_decalBuckets[bi].count > 0) return true;
        }
        return false;
    },

    reset: () => {
        // Drain queues back to pools so sector restarts/transitions NEVER leak REQUEST_POOL / DECAL_REQUEST_POOL!
        while (FXSystem._essentialQueueCount > 0) {
            const req = FXSystem.essentialQueue[FXSystem._essentialQueueHead];
            FXSystem.essentialQueue[FXSystem._essentialQueueHead] = null;
            FXSystem._essentialQueueHead = (FXSystem._essentialQueueHead + 1) % MAX_PARTICLE_REQUESTS;
            FXSystem._essentialQueueCount--;
            if (req) REQUEST_POOL.push(req);
        }
        FXSystem._essentialQueueHead = 0;
        FXSystem._essentialQueueTail = 0;

        while (FXSystem._ambientQueueCount > 0) {
            const req = FXSystem.ambientQueue[FXSystem._ambientQueueHead];
            FXSystem.ambientQueue[FXSystem._ambientQueueHead] = null;
            FXSystem._ambientQueueHead = (FXSystem._ambientQueueHead + 1) % MAX_PARTICLE_REQUESTS;
            FXSystem._ambientQueueCount--;
            if (req) REQUEST_POOL.push(req);
        }
        FXSystem._ambientQueueHead = 0;
        FXSystem._ambientQueueTail = 0;

        while (FXSystem._decalQueueCount > 0) {
            const req = FXSystem.decalQueue[FXSystem._decalQueueHead];
            FXSystem.decalQueue[FXSystem._decalQueueHead] = null;
            FXSystem._decalQueueHead = (FXSystem._decalQueueHead + 1) % MAX_DECALS;
            FXSystem._decalQueueCount--;
            if (req) DECAL_REQUEST_POOL.push(req);
        }
        FXSystem._decalQueueHead = 0;
        FXSystem._decalQueueTail = 0;

        _goreStatesBuffer.fill(null);
        _goreBufferHead = 0;
        _goreBufferCount = 0;

        for (const arr of FXSystem._decalRegistry.values()) {
            arr.length = 0;
            FXSystem._registryArrayPool.push(arr);
        }
        FXSystem._decalRegistry.clear();
        FXSystem._decalPoolIdx = 0;

        // Initialize pool if empty
        if (FXSystem._registryArrayPool.length === 0) {
            for (let i = 0; i < 256; i++) FXSystem._registryArrayPool.push([]);
        }
    },

    MESH_POOL: [] as THREE.Mesh<THREE.BufferGeometry, THREE.Material>[],
    FREE_MESH_INDICES: [] as number[],
    PARTICLE_STATE_POOL: _INITIAL_STATE_POOL,
    FREE_STATE_INDICES: _INITIAL_STATE_FREE,

    _instancedMeshes: [] as (THREE.InstancedMesh | undefined)[],
    _instancedAlphaAttrs: [] as (THREE.InstancedBufferAttribute | null)[],
    _instancedCounts: new Int32Array(NUM_PARTICLE_TYPES),
    _prevInstancedCounts: new Int32Array(NUM_PARTICLE_TYPES),
    _activeInstancedKeys: [] as FXParticleType[],

    // --- POOLING METHODS ---

    getPooledMesh: (
        scene: THREE.Scene,
        geo: THREE.BufferGeometry,
        mat: THREE.Material,
        isInstanced: boolean = false
    ): THREE.Mesh<THREE.BufferGeometry, THREE.Material> => {
        let m: THREE.Mesh<THREE.BufferGeometry, THREE.Material>;

        if (FXSystem.FREE_MESH_INDICES.length > 0) {
            const idx = FXSystem.FREE_MESH_INDICES.pop()!;
            m = FXSystem.MESH_POOL[idx];
            m.geometry = geo;
            m.material = mat;
            m.visible = true;
            m.scale.set(1, 1, 1);
            m.rotation.set(0, 0, 0);
        } else {
            m = new THREE.Mesh(geo, mat);
            m.userData.poolIdx = FXSystem.MESH_POOL.length;
            FXSystem.MESH_POOL.push(m);
        }

        if (!isInstanced && m.parent !== scene) scene.add(m);
        return m;
    },

    recycleMesh: (m: THREE.Mesh<THREE.BufferGeometry, THREE.Material>) => {
        m.visible = false;
        m.position.set(0, -1000, 0);
        FXSystem.FREE_MESH_INDICES.push(m.userData.poolIdx);
    },

    getPooledState: (): ParticleState => {
        if (FXSystem.FREE_STATE_INDICES.length > 0) {
            const idx = FXSystem.FREE_STATE_INDICES.pop()!;
            const p = FXSystem.PARTICLE_STATE_POOL[idx];
            p.inUse = true;
            return p;
        }
        // Fallback for extreme cases
        const p: ParticleState = {
            pos: new THREE.Vector3(), rot: new THREE.Euler(),
            scaleVec: new THREE.Vector3(1, 1, 1), vel: new THREE.Vector3(),
            rotVel: new THREE.Vector3(), life: 0, maxLife: 0, type: FXParticleType.NONE,
            isPooled: false, isInstanced: false, isPhysics: false, landed: false,
            inUse: true, _poolIdx: FXSystem.PARTICLE_STATE_POOL.length, bounces: 0, skidding: false
        };
        FXSystem.PARTICLE_STATE_POOL.push(p);
        return p;
    },

    _getSpawnRequest: (): FXSpawnRequest | null => {
        const req = REQUEST_POOL.pop();
        if (req) {
            req.life = undefined; req.scale = undefined; req.color = undefined;
            req.material = undefined; req.hasCustomVel = false;
            return req;
        }
        return null;
    },

    // --- SPAWNING ---
    _spawnDecalImmediate: (req: FXSpawnRequest, decalList: THREE.Mesh[]) => {
        const type = req.type as FXDecalType;
        const mat = req.material || MATERIALS.bloodDecal;

        const ix = ChunkManager.getCoordIndex(req.x);
        const iz = ChunkManager.getCoordIndex(req.z);
        const chunkKey = ChunkManager.getSmiKey(ix, iz);

        const eng = WinterEngine.getInstance();
        const groundSys = eng?.systems.ground;
        const groundY = (groundSys && eng?.onUpdateContext)
            ? groundSys.getGroundHeight(req.x, req.z, eng.onUpdateContext, 0)
            : 0;
        const py = groundY + 0.16 + Math.random() * 0.04;
        const rz = Math.random() * Math.PI * 2;
        const targetScale = req.scale || 1.0;
        const isInstant = type === FXDecalType.SPLATTER || !!(mat as any)?.userData?.instantScale;

        // Fast Path: 99.5% of decals (blood pools, splatters, scorch marks) render in 3 InstancedMeshes (3 draw calls total instead of 600!)
        let bucketIdx = -1;
        if (mat === MATERIALS.scorchDecal || type === FXDecalType.SCORCH) {
            bucketIdx = 2;
        } else if (mat === MATERIALS.bloodDecal || mat === MATERIALS.bloodStainDecal) {
            bucketIdx = (type === FXDecalType.SPLATTER) ? 1 : 0;
        }

        if (bucketIdx !== -1) {
            const b = _decalBuckets[bucketIdx];
            const imesh = ensureDecalBucketMesh(req.scene, bucketIdx);
            const slot = b.head;
            b.head = (b.head + 1) % b.cap;
            if (b.count < b.cap) b.count++;

            const initScale = isInstant ? targetScale : 0.01;
            b.posX[slot] = req.x;
            b.posY[slot] = py;
            b.posZ[slot] = req.z;
            b.rotZ[slot] = rz;
            b.curScale[slot] = initScale;
            b.targetScale[slot] = targetScale;
            b.chunkKeys[slot] = chunkKey;

            _decalPos.set(req.x, py, req.z);
            _decalEuler.set(-Math.PI / 2, 0, rz);
            _dummyQuat.setFromEuler(_decalEuler);
            _decalScale.set(initScale, initScale, initScale);
            _dummyMatrix.compose(_decalPos, _dummyQuat, _decalScale);
            imesh.setMatrixAt(slot, _dummyMatrix);
            imesh.count = b.count;
            imesh.visible = true;
            b.dirty = true;

            if (!isInstant && b.growingCount < b.cap) {
                b.growingIndices[b.growingCount++] = slot;
            }
            return;
        }

        // Fallback for rare custom-material decals (e.g., Tank ground crack)
        const geo = (type === FXDecalType.SPLATTER) ? GEOMETRY.splatterDecal : GEOMETRY.decal;
        let d: THREE.Mesh<THREE.BufferGeometry, THREE.Material>;
        if (decalList.length < 32) {
            d = FXSystem.getPooledMesh(req.scene, geo, mat);
            decalList.push(d);
        } else {
            d = decalList[FXSystem._decalPoolIdx % decalList.length] as THREE.Mesh<THREE.BufferGeometry, THREE.Material>;
            if (d.userData._chunkKey !== undefined) {
                const prevRegistry = FXSystem._decalRegistry.get(d.userData._chunkKey);
                if (prevRegistry) {
                    const idx = d.userData._registryIdx;
                    if (idx !== undefined && prevRegistry[idx] === d) {
                        const last = prevRegistry[prevRegistry.length - 1];
                        prevRegistry[idx] = last;
                        last.userData._registryIdx = idx;
                        prevRegistry.pop();
                    }
                }
            }
            d.geometry = geo;
            d.material = mat;
            d.visible = true;
            if (d.parent !== req.scene) {
                if (d.parent) d.parent.remove(d);
                req.scene.add(d);
            }
            FXSystem._decalPoolIdx = (FXSystem._decalPoolIdx + 1) % 32;
        }

        d.userData._chunkKey = chunkKey;
        let registryArr = FXSystem._decalRegistry.get(chunkKey);
        if (!registryArr) {
            registryArr = FXSystem._registryArrayPool.pop() || [];
            FXSystem._decalRegistry.set(chunkKey, registryArr);
        }
        d.userData._registryIdx = registryArr.length;
        registryArr.push(d);

        d.position.set(req.x, py, req.z);
        d.rotation.set(-Math.PI / 2, 0, rz);
        d.userData.targetScale = targetScale;
        if (isInstant) d.scale.set(targetScale, targetScale, targetScale);
        else d.scale.set(0.01, 0.01, 0.01);
        d.renderOrder = 50;
    },

    hibernateChunkDecals: (chunkKey: number) => {
        // Hide any instanced decals belonging to the hibernated chunk
        for (let bi = 0; bi < _decalBuckets.length; bi++) {
            const b = _decalBuckets[bi];
            if (!b.mesh || b.count === 0) continue;
            let modified = false;
            for (let i = 0; i < b.count; i++) {
                if (b.chunkKeys[i] === chunkKey) {
                    b.chunkKeys[i] = -1;
                    b.curScale[i] = 0;
                    b.targetScale[i] = 0;
                    b.mesh.setMatrixAt(i, _zeroMatrix);
                    modified = true;
                }
            }
            if (modified) b.mesh.instanceMatrix.needsUpdate = true;
        }

        const decals = FXSystem._decalRegistry.get(chunkKey);
        if (!decals) return;

        for (let i = 0; i < decals.length; i++) {
            const d = decals[i];
            d.visible = false;
            d.position.set(0, -1000, 0);
            d.userData._chunkKey = undefined;
            d.userData._registryIdx = undefined;
        }

        decals.length = 0;
        FXSystem._registryArrayPool.push(decals);
        FXSystem._decalRegistry.delete(chunkKey);
    },

    _spawnParticleImmediate: (req: FXSpawnRequest, particlesList: ParticleState[]) => {
        if (isNaN(req.x) || isNaN(req.y) || isNaN(req.z)) return;

        const t = req.type as FXParticleType;

        // Bounded list safety checks — NEVER evict active Molotov FIRE/FLAME/LARGE_FIRE or GORE!
        if (particlesList.length >= 6000) {
            let killed = false;
            for (let idx = 0; idx < particlesList.length; idx++) {
                const pt = particlesList[idx].type;
                if (pt !== FXParticleType.GORE && pt !== FXParticleType.FIRE && pt !== FXParticleType.LARGE_FIRE && pt !== FXParticleType.FLAME) {
                    FXSystem._killParticle(idx, particlesList);
                    killed = true;
                    break;
                }
            }
            if (!killed) {
                FXSystem._killParticle(0, particlesList);
            }
        }

        const isInstanced = INSTANCED_FLAGS[t] === 1;

        // Inplace circular tracking and recycling for GORE (Swap-and-Pop immune)
        let p: ParticleState;
        let isNewGore = false;

        if (t === FXParticleType.GORE) {
            if (_goreBufferCount < 800) {
                p = FXSystem.getPooledState();
                _goreStatesBuffer[_goreBufferCount] = p;
                _goreBufferCount++;
                isNewGore = true;
            } else {
                const candidate = _goreStatesBuffer[_goreBufferHead];
                // Guard against aliasing: only overwrite in-place if the slot is STILL a live GORE particle in particlesList!
                if (candidate && candidate.inUse && candidate.type === FXParticleType.GORE) {
                    p = candidate;
                } else {
                    p = FXSystem.getPooledState();
                    _goreStatesBuffer[_goreBufferHead] = p;
                    isNewGore = true;
                }
                _goreBufferHead = (_goreBufferHead + 1) % 800;
            }
        } else {
            p = FXSystem.getPooledState();
        }

        p.type = t;
        p.landed = false;
        p.bounces = 0;
        p.skidding = false;
        p.isPooled = !req.customMesh;
        p.isInstanced = isInstanced;
        p.isPhysics = PHYSICS_FLAGS[t] === 1;

        p.color = req.color ?? (isInstanced ? (PARTICLE_COLORS[t] || 0x888888) : undefined);
        p.pos.set(req.x, req.y, req.z);
        p.weight = req.weight;

        if ((t === FXParticleType.ELECTRIC_FLASH || t === FXParticleType.ELECTRIC_BEAM) && req.hasCustomVel) {
            _v1.set(req.x + req.customVel.x, req.y + req.customVel.y, req.z + req.customVel.z);
            _dummyMatrix.lookAt(p.pos, _v1, _UP);
            _dummyQuat.setFromRotationMatrix(_dummyMatrix);
            p.rot.setFromQuaternion(_dummyQuat);
        } else if (t === FXParticleType.SHOCKWAVE || t === FXParticleType.SCREECH_WAVE || t === FXParticleType.FROST_NOVA) {
            p.rot.set(-Math.PI / 2, 0, 0);
        } else {
            p.rot.set(Math.random() * Math.PI * 2, Math.random() * Math.PI * 2, Math.random() * Math.PI * 2);
        }

        const s = req.scale || 1.0;
        let fs = 1.0;
        switch (t) {
            case FXParticleType.FLASH:
                fs = (1.5 + Math.random() * 1.0) * s;
                p.scaleVec.set(fs, fs, fs);
                break;
            case FXParticleType.ELECTRIC_FLASH:
                if (req.hasCustomVel) {
                    const dist = req.customVel.length();
                    const thickness = (0.15 + Math.random() * 0.1) * s;
                    p.scaleVec.set(thickness, thickness, dist);
                } else {
                    fs = (0.3 + Math.random() * 0.3) * s;
                    p.scaleVec.set(fs, fs, fs);
                }
                break;
            case FXParticleType.LARGE_FIRE:
                fs = (1.15 + Math.random() * 0.55) * s;
                p.scaleVec.set(fs, fs, fs);
                break;
            case FXParticleType.LARGE_SMOKE:
                fs = (1.65 + Math.random() * 0.75) * s;
                p.scaleVec.set(fs, fs, fs);
                break;
            case FXParticleType.BLACK_SMOKE:
                fs = (1.15 + Math.random() * 0.45) * s;
                p.scaleVec.set(fs, fs, fs);
                break;
            case FXParticleType.FLAME:
            case FXParticleType.FIRE:
            case FXParticleType.CAMPFIRE_FLAME:
            case FXParticleType.ENEMY_EFFECT_FLAME:
            case FXParticleType.FLAMETHROWER_FIRE:
                fs = (0.78 + Math.random() * 0.34) * s;
                p.scaleVec.set(fs, fs, fs);
                break;
            case FXParticleType.SMOKE:
            case FXParticleType.CAMPFIRE_SMOKE:
                fs = (1.1 + Math.random() * 0.5) * s;
                p.scaleVec.set(fs, fs, fs);
                break;
            case FXParticleType.ENEMY_EFFECT_SPARK:
                fs = (0.8 + Math.random() * 0.5) * s;
                p.scaleVec.set(fs, fs, fs);
                break;
            case FXParticleType.SPARK:
            case FXParticleType.CAMPFIRE_SPARK:
                fs = (0.45 + Math.random() * 0.35) * s;
                p.scaleVec.set(fs, fs, fs);
                break;
            case FXParticleType.SPLASH:
            case FXParticleType.BLOOD_SPLATTER:
                fs = (0.5 + Math.random() * 0.7) * s;
                p.scaleVec.set(fs, fs, fs);
                break;
            case FXParticleType.GORE:
                fs = s * (0.8 + Math.random() * 0.4);
                p.scaleVec.set(fs, fs, fs);
                break;
            case FXParticleType.ELECTRIC_BEAM:
                if (req.hasCustomVel) {
                    const dist = req.customVel.length();
                    p.scaleVec.set((0.1 + Math.random() * 0.1) * s, (0.1 + Math.random() * 0.1) * s, dist);
                } else {
                    p.scaleVec.set(0.2, 0.2, 5.0);
                }
                break;
            case FXParticleType.SNOW_PUFF:
                fs = (0.7 + Math.random() * 0.45) * s;
                p.scaleVec.set(fs, fs, fs);
                break;
            case FXParticleType.SCREECH_WAVE:
            case FXParticleType.SHOCKWAVE:
            case FXParticleType.FROST_NOVA:
                // Store target max radius in scaleVec.z so pulsating expansion stays bounded!
                p.scaleVec.set(0.25, 0.25, Math.max(2.0, s));
                break;
            default:
                fs = (0.3 + Math.random() * 0.3) * s;
                p.scaleVec.set(fs, fs, fs);
                break;
        }

        if (t === FXParticleType.ELECTRIC_FLASH) {
            p.vel.set(0, 0, 0);
        } else if (req.hasCustomVel) {
            p.vel.copy(req.customVel);
        } else if (t === FXParticleType.FLAME || t === FXParticleType.FIRE || t === FXParticleType.CAMPFIRE_FLAME || t === FXParticleType.ENEMY_EFFECT_FLAME) {
            // Camp-style buoyant rising flames
            p.vel.set(
                (Math.random() - 0.5) * 0.7,
                1.9 + Math.random() * 2.2,
                (Math.random() - 0.5) * 0.7
            );
        } else if (t === FXParticleType.LARGE_FIRE) {
            p.vel.set(
                (Math.random() - 0.5) * 1.1,
                2.6 + Math.random() * 2.8,
                (Math.random() - 0.5) * 1.1
            );
        } else if (t === FXParticleType.SMOKE || t === FXParticleType.CAMPFIRE_SMOKE) {
            p.vel.set(
                (Math.random() - 0.5) * 0.4,
                1.2 + Math.random() * 0.7,
                (Math.random() - 0.5) * 0.4
            );
        } else if (t === FXParticleType.LARGE_SMOKE || t === FXParticleType.BLACK_SMOKE) {
            p.vel.set(
                (Math.random() - 0.5) * 0.6,
                1.6 + Math.random() * 1.0,
                (Math.random() - 0.5) * 0.6
            );
        } else if (t === FXParticleType.SNOW_PUFF) {
            p.vel.set(
                (Math.random() - 0.5) * 0.9,
                0.45 + Math.random() * 0.55,
                (Math.random() - 0.5) * 0.9
            );
        } else if (t === FXParticleType.SPARK || t === FXParticleType.CAMPFIRE_SPARK) {
            p.vel.set(
                (Math.random() - 0.5) * 1.4,
                2.8 + Math.random() * 2.8,
                (Math.random() - 0.5) * 1.4
            );
        } else {
            const isBlood = (t === FXParticleType.BLOOD_SPLATTER);
            const speedScale = (t === FXParticleType.GORE) ? 8.0 : (t === FXParticleType.SPLASH || isBlood ? 9.0 : 1.0);
            const vyScale = 0.8;
            const hzScale = 1.0;

            const vertVel = isBlood ? (14.0 + Math.random() * 4.0) : Math.random() * speedScale * (t === FXParticleType.SPLASH ? 1.5 : vyScale);

            p.vel.set(
                (Math.random() - 0.5) * speedScale * (isBlood ? 1.5 : hzScale),
                vertVel,
                (Math.random() - 0.5) * speedScale * (isBlood ? 1.5 : hzScale)
            );
        }

        if (t === FXParticleType.ELECTRIC_FLASH) {
            p.life = req.life !== undefined ? req.life : (0.05 + Math.random() * 0.05);
        } else {
            const baseLife = PARTICLE_TTL[t] || PARTICLE_TTL[0];
            p.life = req.life !== undefined ? req.life : (baseLife + Math.random() * 0.2);
        }
        p.maxLife = p.life;
        p.rotVel.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5);

        if (t !== FXParticleType.GORE || isNewGore) {
            particlesList.push(p);
        }
    },

    // --- INTERFACE ---

    preload: (scene: THREE.Scene) => {
        if (!MATERIALS['_blackSmoke']) MATERIALS['_blackSmoke'] = MATERIALS.smoke;
        if (!MATERIALS['flame']) MATERIALS['flame'] = MATERIALS.fire;
        if (!MATERIALS['large_fire']) MATERIALS['large_fire'] = MATERIALS.fire;

        _dummyMatrix.makeTranslation(0, -1000, 0);

        for (let t = 1; t < NUM_PARTICLE_TYPES; t++) {
            if (INSTANCED_FLAGS[t] === 1) {
                const imesh = FXSystem._getInstancedMesh(scene, t);
                imesh.setMatrixAt(0, _dummyMatrix);
                imesh.instanceMatrix.needsUpdate = true;
                imesh.count = 1;
                if (imesh.parent !== scene) scene.add(imesh);
                if (t === FXParticleType.SHOCKWAVE || t === FXParticleType.DEBRIS) {
                    imesh.frustumCulled = false;
                }
            }
        }

        // Pre-attach Instanced Decal buckets & Settled Gore mesh to the active scene
        for (let bi = 0; bi < _decalBuckets.length; bi++) {
            ensureDecalBucketMesh(scene, bi);
        }
        ensureSettledGoreMesh(scene);
    },

    spawnDecal: (scene: THREE.Scene, decalList: THREE.Mesh[], x: number, z: number, scale: number, material?: THREE.Material, type: FXDecalType = FXDecalType.DECAL) => {
        // Never spawn ground decals (blood puddles, splatters, scorch marks, cracks) on water!
        const water = WinterEngine.getInstance()?.systems.water;
        if (water && water.isPointInWater(x, z, Math.min(0.85, scale * 0.35))) {
            return;
        }

        const mergeRadiusSq = (scale * 0.4) * (scale * 0.4);

        for (let i = 0; i < decalList.length; i++) {
            const existingDecal = decalList[i];
            // Never inflate a star-shaped explosive/gib SPLATTER decal when small droplets land on top
            if (existingDecal.geometry === GEOMETRY.splatterDecal) continue;
            if (existingDecal.material === material || (!material && existingDecal.material === MATERIALS.bloodDecal)) {
                const dx = existingDecal.position.x - x;
                const dz = existingDecal.position.z - z;
                if (dx * dx + dz * dz < mergeRadiusSq) {
                    const maxScale = Math.min(3.5, Math.max(existingDecal.userData.targetScale || scale, scale * 1.6));
                    existingDecal.userData.targetScale = Math.min(maxScale, existingDecal.userData.targetScale + (scale * 0.22));
                    return;
                }
            }
        }

        const req = DECAL_REQUEST_POOL.pop();
        if (!req) return; // Drop request to maintain Zero-GC stability

        req.scene = scene; req.x = x; req.z = z; req.type = type;
        req.scale = scale; req.material = material;

        // Circular queue push
        if (FXSystem._decalQueueCount < MAX_DECALS) {
            FXSystem.decalQueue[FXSystem._decalQueueTail] = req;
            FXSystem._decalQueueTail = (FXSystem._decalQueueTail + 1) % MAX_DECALS;
            FXSystem._decalQueueCount++;
        } else {
            DECAL_REQUEST_POOL.push(req);
        }
    },

    spawnParticle: (scene: THREE.Scene, particlesList: ParticleState[], x: number, y: number, z: number, type: FXParticleType, count: number, customMesh?: any, customVel?: THREE.Vector3, color?: number, scale?: number, life?: number, weight?: number) => {
        const isEssential = ESSENTIAL_FLAGS[type] === 1;

        if (!isEssential) {
            const lastX = _lastSpawnX[type];
            const lastZ = _lastSpawnZ[type];
            if ((x - lastX) * (x - lastX) + (z - lastZ) * (z - lastZ) < 0.04) {
                if (count > 2) count = Math.ceil(count * 0.5);
                else if (Math.random() < 0.7) return;
            }
            _lastSpawnX[type] = x;
            _lastSpawnZ[type] = z;
        }

        for (let i = 0; i < count; i++) {
            let req = FXSystem._getSpawnRequest();
            if (!req) break;

            req.scene = scene; req.x = x; req.y = y; req.z = z;
            req.type = type; req.customMesh = customMesh; req.color = color; req.scale = scale; req.life = life; req.weight = weight;
            if (customVel) {
                req.customVel.copy(customVel); req.hasCustomVel = true;
            } else {
                req.customVel.set(0, 0, 0); req.hasCustomVel = false;
            }

            // Circular queue push
            if (isEssential) {
                if (FXSystem._essentialQueueCount < MAX_PARTICLE_REQUESTS) {
                    FXSystem.essentialQueue[FXSystem._essentialQueueTail] = req;
                    FXSystem._essentialQueueTail = (FXSystem._essentialQueueTail + 1) % MAX_PARTICLE_REQUESTS;
                    FXSystem._essentialQueueCount++;
                } else {
                    REQUEST_POOL.push(req);
                }
            } else {
                if (FXSystem._ambientQueueCount < AMBIENT_QUEUE_HARD_CAP) {
                    FXSystem.ambientQueue[FXSystem._ambientQueueTail] = req;
                    FXSystem._ambientQueueTail = (FXSystem._ambientQueueTail + 1) % MAX_PARTICLE_REQUESTS;
                    FXSystem._ambientQueueCount++;
                } else {
                    REQUEST_POOL.push(req);
                }
            }
        }
    },

    updateFX: (scene: THREE.Scene, particlesList: ParticleState[], decalList: THREE.Mesh[], callbacks: any, delta: number, simTime: number, renderTime: number, state: any, overrideCameraQuat?: THREE.Quaternion) => {
        const globalTimeScale = state?.globalTimeScale || 1.0;
        const scaledDelta = delta * globalTimeScale;
        const safeDelta = scaledDelta > 0.1 ? 0.1 : scaledDelta;

        const engine = WinterEngine.getInstance();
        const wind = overrideCameraQuat ? null : engine?.systems.wind?.current;
        const windX = wind ? wind.x : 0;
        const windZ = wind ? wind.y : 0;
        const cameraQuat = overrideCameraQuat || engine?.camera?.threeCamera?.quaternion;

        const iKeys = FXSystem._activeInstancedKeys;
        for (let k = 0; k < iKeys.length; k++) {
            const imesh = FXSystem._instancedMeshes[iKeys[k]];
            if (imesh && imesh.parent !== scene) scene.add(imesh);
        }

        const decay = safeDelta;
        const safeAirFriction = Math.max(0, 1.0 - (30.0 * safeDelta));
        const safeShrinkRate = Math.max(0, 1.0 - (60.0 * safeDelta));
        const safeFireShrinkRate = Math.max(0, 1.0 - (9.0 * safeDelta));

        for (let i = particlesList.length - 1; i >= 0; i--) {
            const p = particlesList[i];
            // Landed GORE persists on the battlefield (managed by the 800-slot circular buffer & sector clear)
            if (p.type === FXParticleType.GORE && p.landed) {
                // Keep persistent landed gore intact without shrinking or disappearing
            } else {
                p.life -= decay;
                if (p.life <= 0) {
                    if (p.type === FXParticleType.GORE) {
                        p.life = 0;
                        p.vel.set(0, 0, 0);
                        p.rotVel.set(0, 0, 0);
                        p.landed = true;
                        p.pos.y = 0.14;
                    } else {
                        FXSystem._killParticle(i, particlesList);
                        continue;
                    }
                }
            }

            if (!p.landed) {
                const t = p.type;
                const isCampFire = t === FXParticleType.FIRE || t === FXParticleType.FLAME || t === FXParticleType.LARGE_FIRE || t === FXParticleType.CAMPFIRE_FLAME || t === FXParticleType.ENEMY_EFFECT_FLAME;
                const isSmoke = t === FXParticleType.SMOKE || t === FXParticleType.LARGE_SMOKE || t === FXParticleType.BLACK_SMOKE || t === FXParticleType.CAMPFIRE_SMOKE || t === FXParticleType.MUZZLE_SMOKE || t === FXParticleType.SNOW_PUFF;
                const isCampSpark = t === FXParticleType.SPARK || t === FXParticleType.CAMPFIRE_SPARK;

                let driftX = 0;
                let driftZ = 0;
                if (wind) {
                    if (isSmoke) {
                        const ageRatio = p.maxLife > 0 ? 1.0 - (p.life / p.maxLife) : 0;
                        const windForce = 12.0 + ageRatio * 20.0;
                        driftX = windX * windForce;
                        driftZ = windZ * windForce;
                        const dSq = driftX * driftX + driftZ * driftZ;
                        if (dSq > 36.0) { // Cap at 6.0 m/s so gale-force wind doesn't blow smoke off-screen
                            const s = 6.0 / Math.sqrt(dSq);
                            driftX *= s; driftZ *= s;
                        }
                    } else if (isCampFire) {
                        driftX = windX * 14.0;
                        driftZ = windZ * 14.0;
                        const dSq = driftX * driftX + driftZ * driftZ;
                        if (dSq > 9.0) { // Cap at 3.0 m/s so Playground gale-force wind NEVER blows Molotov flames off the fire pool!
                            const s = 3.0 / Math.sqrt(dSq);
                            driftX *= s; driftZ *= s;
                        }
                    } else if (isCampSpark) {
                        driftX = windX * 32.0;
                        driftZ = windZ * 32.0;
                        const dSq = driftX * driftX + driftZ * driftZ;
                        if (dSq > 64.0) { // Cap at 8.0 m/s
                            const s = 8.0 / Math.sqrt(dSq);
                            driftX *= s; driftZ *= s;
                        }
                    }
                }

                p.pos.x += (p.vel.x + driftX) * safeDelta;
                p.pos.y += p.vel.y * safeDelta;
                p.pos.z += (p.vel.z + driftZ) * safeDelta;

                if (p.isPhysics) {
                    if (t === FXParticleType.GORE && p.skidding) {
                        // Grounded snow skid: slide smoothly to a dead stop at floorY with ZERO vertical gravity bounce!
                        p.pos.y = 0.14;
                        p.vel.y = 0;
                        const skidFric = Math.exp(-8.5 * safeDelta);
                        p.vel.x *= skidFric;
                        p.vel.z *= skidFric;
                        p.rotVel.multiplyScalar(skidFric);
                        p.rot.x += p.rotVel.x * 6 * safeDelta;
                        p.rot.y += p.rotVel.y * 5 * safeDelta;
                        p.rot.z += p.rotVel.z * 6 * safeDelta;
                        if (p.vel.x * p.vel.x + p.vel.z * p.vel.z < 0.18) {
                            p.vel.set(0, 0, 0);
                            p.rotVel.set(0, 0, 0);
                            p.skidding = false;
                            p.landed = true;
                            // Bake settled gore chunk into static InstancedMesh & remove from per-frame simulation!
                            bakeSettledGore(scene, p);
                            FXSystem._killParticle(i, particlesList);
                            continue;
                        }
                    } else {
                        // Realistic gravity for heavy gore chunks (34 m/s²) vs fast lightweight sparks/splashes (FX.GRAVITY)
                        const grav = (t === FXParticleType.GORE) ? 34.0 : FX.GRAVITY;
                        p.vel.y -= grav * safeDelta;
                        if (t === FXParticleType.GORE && p.weight !== undefined) {
                            const dragCoeff = 0.65 / Math.max(0.25, p.weight * 0.25);
                            const dragFriction = Math.max(0, 1.0 - (dragCoeff * safeDelta));
                            p.vel.x *= dragFriction;
                            p.vel.z *= dragFriction;
                        }
                        if (t !== FXParticleType.SPLASH && t !== FXParticleType.BLOOD_SPLATTER) {
                            p.rot.x += p.rotVel.x * 10 * safeDelta;
                            p.rot.y += p.rotVel.y * 8 * safeDelta;
                            p.rot.z += p.rotVel.z * 10 * safeDelta;
                        }

                        const floorY = (t === FXParticleType.GORE) ? 0.14 : (t === FXParticleType.SPLASH || t === FXParticleType.BLOOD_SPLATTER ? -5.0 : 0.05);
                        if (p.pos.y <= floorY) {
                            FXSystem._handleLanding(p, i, particlesList, callbacks);
                            if (!p.inUse) continue;
                            if (t === FXParticleType.GORE && p.landed && !p.skidding) {
                                bakeSettledGore(scene, p);
                                FXSystem._killParticle(i, particlesList);
                                continue;
                            }
                        }
                    }
                } else if (isCampFire) {
                    // Camp-style steady buoyant rise & gentle spin (no air friction kill, scale driven by lifeRatio on render)
                    p.rot.y += 3.0 * safeDelta;
                } else if (isSmoke || isCampSpark) {
                    // Camp-style steady buoyant rise (scale & alpha driven by lifeRatio on render)
                } else {
                    p.vel.x *= safeAirFriction; p.vel.y *= safeAirFriction; p.vel.z *= safeAirFriction;
                    const pScale = p.scaleVec;
                    switch (t) {
                        case FXParticleType.SHOCKWAVE:
                        case FXParticleType.SCREECH_WAVE:
                        case FXParticleType.FROST_NOVA:
                            // Radius expansion & pulsation computed cleanly from lifeRatio on render
                            break;
                        case FXParticleType.FLASH: {
                            const grow = 90 * safeDelta;
                            pScale.x += grow; pScale.y += grow; pScale.z += grow;
                            break;
                        }
                        case FXParticleType.ELECTRIC_FLASH:
                            pScale.x *= 1.0 - (2.5 * safeDelta); pScale.y *= 1.0 - (2.5 * safeDelta);
                            break;
                        case FXParticleType.FLAMETHROWER_FIRE:
                            const flGrow = 30.0 * safeDelta;
                            pScale.x += flGrow; pScale.y += flGrow; pScale.z += flGrow;
                            break;
                        case FXParticleType.MUZZLE_FLASH:
                            pScale.x *= safeFireShrinkRate; pScale.y *= safeFireShrinkRate; pScale.z *= safeFireShrinkRate;
                            break;
                        case FXParticleType.GORE:
                            const safeGoreShrink = Math.max(0, 1.0 - (0.5 * safeDelta));
                            pScale.x *= safeGoreShrink;
                            pScale.y *= safeGoreShrink;
                            pScale.z *= safeGoreShrink;
                            break;
                        case FXParticleType.ELECTRIC_BEAM:
                            pScale.z += 20 * safeDelta; pScale.x *= 0.9; pScale.y *= 0.9;
                            break;
                        default:
                            pScale.x *= safeShrinkRate; pScale.y *= safeShrinkRate; pScale.z *= safeShrinkRate;
                            break;
                    }
                }
            }

            if (p.isInstanced) {
                const pt = p.type;
                const meshKey = CANONICAL_MESH_TYPE[pt];
                const imesh = FXSystem._instancedMeshes[meshKey];
                const idx = FXSystem._instancedCounts[meshKey];
                if (imesh && idx < MAX_INSTANCES_PER_MESH) {
                    if (isNaN(p.pos.x) || isNaN(p.scaleVec.x)) {
                        FXSystem._killParticle(i, particlesList);
                        continue;
                    }
                    const lifeRatio = p.maxLife > 0 ? Math.max(0.01, p.life / p.maxLife) : 1.0;

                    if (pt === FXParticleType.FIRE || pt === FXParticleType.FLAME || pt === FXParticleType.LARGE_FIRE || pt === FXParticleType.CAMPFIRE_FLAME || pt === FXParticleType.ENEMY_EFFECT_FLAME) {
                        // Exact Camp campfire look: stretched volumetric dodecahedron + golden->red->fade additive color ramp
                        _dummyQuat.setFromEuler(p.rot);
                        _renderScale.set(p.scaleVec.x * lifeRatio, p.scaleVec.y * lifeRatio * 1.25, p.scaleVec.z * lifeRatio);
                        _dummyMatrix.compose(p.pos, _dummyQuat, _renderScale);
                        imesh.setMatrixAt(idx, _dummyMatrix);
                        _tempColor.copy(_flameStartColor).lerp(_flameEndColor, 1.0 - lifeRatio).multiplyScalar(lifeRatio);
                        imesh.setColorAt(idx, _tempColor);
                    } else if (pt === FXParticleType.SMOKE || pt === FXParticleType.LARGE_SMOKE || pt === FXParticleType.BLACK_SMOKE || pt === FXParticleType.CAMPFIRE_SMOKE || pt === FXParticleType.SNOW_PUFF) {
                        // Camera-facing soft radial billboard growing & fading with instanceAlpha
                        if (cameraQuat) _dummyQuat.copy(cameraQuat);
                        else _dummyQuat.identity();
                        const age = 1.0 - lifeRatio;
                        const isSnowPuff = pt === FXParticleType.SNOW_PUFF;
                        const grow = isSnowPuff ? (1.0 + age * 1.1) : (1.0 + age * 2.2);
                        _renderScale.set(p.scaleVec.x * grow, p.scaleVec.y * grow, p.scaleVec.z * grow);
                        _dummyMatrix.compose(p.pos, _dummyQuat, _renderScale);
                        imesh.setMatrixAt(idx, _dummyMatrix);
                        const alphaAttr = FXSystem._instancedAlphaAttrs[meshKey];
                        if (alphaAttr) {
                            const maxAlpha = isSnowPuff ? 0.30 : (pt === FXParticleType.BLACK_SMOKE || pt === FXParticleType.LARGE_SMOKE ? 0.42 : 0.34);
                            alphaAttr.setX(idx, lifeRatio * maxAlpha);
                        }
                        _tempColor.setHex(isSnowPuff ? (p.color ?? 0xe2eef8) : (pt === FXParticleType.BLACK_SMOKE ? 0x464a52 : 0x52565e));
                        imesh.setColorAt(idx, _tempColor);
                    } else if (pt === FXParticleType.SCREECH_WAVE || pt === FXParticleType.SHOCKWAVE || pt === FXParticleType.FROST_NOVA) {
                        // Ground-level expanding ring (SCREECH_WAVE pulses violently & flashes white/magenta — 1:1 Studio & Gameplay!)
                        const age = 1.0 - lifeRatio;
                        const maxR = Math.max(2.0, p.scaleVec.z);
                        _dummyQuat.setFromEuler(p.rot);
                        if (pt === FXParticleType.SCREECH_WAVE) {
                            const pulse = Math.sin(age * Math.PI * 16.0);
                            const rNow = Math.max(0.15, 0.25 + age * maxR + pulse * 0.28);
                            _renderScale.set(rNow, rNow, 1.0);
                            _dummyMatrix.compose(p.pos, _dummyQuat, _renderScale);
                            imesh.setMatrixAt(idx, _dummyMatrix);
                            const baseCol = p.color ?? 0xff22aa;
                            _tempColor.setHex(pulse > 0.45 ? 0xffffff : baseCol).multiplyScalar(Math.max(0.15, lifeRatio));
                            imesh.setColorAt(idx, _tempColor);
                        } else {
                            const rNow = Math.max(0.15, 0.20 + age * maxR);
                            _renderScale.set(rNow, rNow, 1.0);
                            _dummyMatrix.compose(p.pos, _dummyQuat, _renderScale);
                            imesh.setMatrixAt(idx, _dummyMatrix);
                            const baseCol = p.color ?? (pt === FXParticleType.FROST_NOVA ? 0x88f0ff : 0xffaa33);
                            _tempColor.setHex(baseCol).multiplyScalar(Math.max(0.15, lifeRatio));
                            imesh.setColorAt(idx, _tempColor);
                        }
                    } else if (pt === FXParticleType.SPARK || pt === FXParticleType.CAMPFIRE_SPARK || pt === FXParticleType.ENEMY_EFFECT_SPARK || pt === FXParticleType.MAGNETIC_SPARKS) {
                        _dummyQuat.identity();
                        const sp = Math.max(0.01, lifeRatio * 0.65);
                        _renderScale.set(p.scaleVec.x * sp, p.scaleVec.y * sp, p.scaleVec.z * sp);
                        _dummyMatrix.compose(p.pos, _dummyQuat, _renderScale);
                        imesh.setMatrixAt(idx, _dummyMatrix);
                        _tempColor.setHex(p.color ?? 0xffcc55);
                        imesh.setColorAt(idx, _tempColor);
                    } else {
                        _dummyQuat.setFromEuler(p.rot);
                        _dummyMatrix.compose(p.pos, _dummyQuat, p.scaleVec);
                        imesh.setMatrixAt(idx, _dummyMatrix);
                        if (p.color !== undefined) imesh.setColorAt(idx, _tempColor.setHex(p.color));
                    }
                    FXSystem._instancedCounts[meshKey]++;
                } else if (imesh) {
                    FXSystem._instancedCounts[meshKey]++;
                }
            }
        }

        // Circular queue dequeue
        const essentialCount = FXSystem._essentialQueueCount;
        for (let i = 0; i < essentialCount; i++) {
            const req = FXSystem.essentialQueue[FXSystem._essentialQueueHead]!;
            FXSystem.essentialQueue[FXSystem._essentialQueueHead] = null;
            FXSystem._essentialQueueHead = (FXSystem._essentialQueueHead + 1) % MAX_PARTICLE_REQUESTS;
            FXSystem._essentialQueueCount--;

            req.scene = scene;
            FXSystem._spawnParticleImmediate(req, particlesList);
            REQUEST_POOL.push(req);
        }

        const ambientSpawns = Math.min(FXSystem._ambientQueueCount, MAX_AMBIENT_SPAWNS_PER_FRAME);
        for (let i = 0; i < ambientSpawns; i++) {
            const req = FXSystem.ambientQueue[FXSystem._ambientQueueHead]!;
            FXSystem.ambientQueue[FXSystem._ambientQueueHead] = null;
            FXSystem._ambientQueueHead = (FXSystem._ambientQueueHead + 1) % MAX_PARTICLE_REQUESTS;
            FXSystem._ambientQueueCount--;

            req.scene = scene;
            FXSystem._spawnParticleImmediate(req, particlesList);
            REQUEST_POOL.push(req);
        }

        const decalCount = FXSystem._decalQueueCount;
        for (let i = 0; i < decalCount; i++) {
            const req = FXSystem.decalQueue[FXSystem._decalQueueHead]!;
            FXSystem.decalQueue[FXSystem._decalQueueHead] = null;
            FXSystem._decalQueueHead = (FXSystem._decalQueueHead + 1) % MAX_DECALS;
            FXSystem._decalQueueCount--;

            FXSystem._spawnDecalImmediate(req, decalList);
            DECAL_REQUEST_POOL.push(req);
        }

        // Update ONLY growing instanced decals (0 iterations & 0 GPU uploads once puddles finish expanding!)
        for (let bi = 0; bi < _decalBuckets.length; bi++) {
            const b = _decalBuckets[bi];
            if (!b.mesh) continue;
            let gi = 0;
            while (gi < b.growingCount) {
                const slot = b.growingIndices[gi];
                const ts = b.targetScale[slot];
                const cs = b.curScale[slot];
                if (ts <= 0 || cs >= ts) {
                    b.growingIndices[gi] = b.growingIndices[--b.growingCount];
                    continue;
                }
                const ns = Math.min(ts, cs + ts * 3.0 * safeDelta);
                b.curScale[slot] = ns;
                _decalPos.set(b.posX[slot], b.posY[slot], b.posZ[slot]);
                _decalEuler.set(-Math.PI / 2, 0, b.rotZ[slot]);
                _dummyQuat.setFromEuler(_decalEuler);
                _decalScale.set(ns, ns, ns);
                _dummyMatrix.compose(_decalPos, _dummyQuat, _decalScale);
                b.mesh.setMatrixAt(slot, _dummyMatrix);
                b.dirty = true;
                if (ns >= ts) {
                    b.growingIndices[gi] = b.growingIndices[--b.growingCount];
                } else {
                    gi++;
                }
            }
            if (b.dirty) {
                b.mesh.instanceMatrix.needsUpdate = true;
                b.dirty = false;
            }
        }

        for (let i = 0; i < decalList.length; i++) {
            const m = decalList[i];
            const ts = m.userData.targetScale;
            if (ts && m.scale.x < ts) {
                const ns = Math.min(ts, m.scale.x + ts * 3.0 * safeDelta);
                m.scale.set(ns, ns, ns);
            }
        }

        for (let k = 0; k < iKeys.length; k++) {
            const t = iKeys[k];
            const imesh = FXSystem._instancedMeshes[t]!;
            const count = FXSystem._instancedCounts[t];
            const prevCount = FXSystem._prevInstancedCounts[t];

            if (count > 0) {
                imesh.visible = true;
                imesh.count = count;
                imesh.instanceMatrix.clearUpdateRanges();
                imesh.instanceMatrix.addUpdateRange(0, count * 16);
                imesh.instanceMatrix.needsUpdate = true;
                if (imesh.instanceColor) {
                    imesh.instanceColor.clearUpdateRanges();
                    imesh.instanceColor.addUpdateRange(0, count * 3);
                    imesh.instanceColor.needsUpdate = true;
                }
                const alphaAttr = FXSystem._instancedAlphaAttrs[t];
                if (alphaAttr) {
                    alphaAttr.clearUpdateRanges();
                    alphaAttr.addUpdateRange(0, count);
                    alphaAttr.needsUpdate = true;
                }
            } else if (prevCount > 0 || imesh.visible) {
                imesh.count = 0;
                imesh.visible = false;
            }
            FXSystem._prevInstancedCounts[t] = count;
            FXSystem._instancedCounts[t] = 0;
        }
    },

    _killParticle: (index: number, list: ParticleState[]) => {
        const p = list[index];
        p.inUse = false; FXSystem.FREE_STATE_INDICES.push(p._poolIdx);

        const lastIdx = list.length - 1;
        if (index < lastIdx) {
            list[index] = list[lastIdx];
        }
        list.pop();
    },

    _handleLanding: (p: ParticleState, index: number, list: ParticleState[], callbacks: any) => {
        p.pos.y = (p.type === FXParticleType.GORE) ? 0.22 : 0.05;
        const t = p.type;

        switch (t) {
            case FXParticleType.BLOOD_SPLATTER:
                p.landed = true;
                if (Math.random() < 0.40) callbacks.spawnDecal(p.pos.x, p.pos.z, 0.4 + Math.random() * 0.4, MATERIALS.bloodDecal);
                FXSystem._killParticle(index, list);
                break;
            case FXParticleType.GORE: {
                // Bounded, framerate-independent bounce (max 2 bounces -> smooth snow skid -> permanent dead rest!)
                const bounces = p.bounces || 0;
                const impactVy = p.vel.y;
                if (bounces < 2 && impactVy < -3.6) {
                    p.bounces = bounces + 1;
                    p.pos.y = 0.16;
                    if (bounces === 0) {
                        p.vel.y = Math.min(4.6, -impactVy * 0.36);
                        p.vel.x *= 0.62;
                        p.vel.z *= 0.62;
                        p.rotVel.multiplyScalar(0.7);
                        if (Math.random() < 0.45) callbacks.spawnDecal(p.pos.x, p.pos.z, 0.45 + Math.random() * 0.35, MATERIALS.bloodDecal, FXDecalType.BLOOD);
                        GamePlaySounds.playGoreSplat(p.pos);
                    } else {
                        p.vel.y = Math.min(2.0, -impactVy * 0.24);
                        p.vel.x *= 0.55;
                        p.vel.z *= 0.55;
                        p.rotVel.multiplyScalar(0.5);
                        if (impactVy < -5.5) GamePlaySounds.playGoreSplat(p.pos);
                    }
                    p.landed = false;
                    p.skidding = false;
                } else {
                    p.pos.y = 0.14;
                    p.vel.y = 0;
                    if (bounces === 0) {
                        p.bounces = 1;
                        if (Math.random() < 0.45) callbacks.spawnDecal(p.pos.x, p.pos.z, 0.50 + Math.random() * 0.35, MATERIALS.bloodDecal, FXDecalType.BLOOD);
                        GamePlaySounds.playGoreSplat(p.pos);
                    }
                    if (p.vel.x * p.vel.x + p.vel.z * p.vel.z > 0.20) {
                        p.skidding = true;
                        p.landed = false;
                    } else {
                        p.skidding = false;
                        p.landed = true;
                        p.vel.set(0, 0, 0);
                        p.rotVel.set(0, 0, 0);
                    }
                }
                break;
            }
            case FXParticleType.DEBRIS:
                if (p.vel.y < -8) {
                    p.vel.y *= -0.3;
                    p.vel.x *= 0.5;
                    p.vel.z *= 0.5;
                    p.landed = false;
                } else {
                    p.vel.set(0, 0, 0);
                    p.landed = true;
                }
                break;
            default:
                p.landed = true;
                FXSystem._killParticle(index, list);
                break;
        }
    },

    _getInstancedMesh: (scene: THREE.Scene, type: FXParticleType): THREE.InstancedMesh => {
        const meshKey = CANONICAL_MESH_TYPE[type] as FXParticleType;
        if (!FXSystem._instancedMeshes[meshKey]) {
            let geo: THREE.BufferGeometry = GEOMETRY.particle;
            let mat: THREE.Material = MATERIALS.sparks;

            switch (meshKey) {
                case FXParticleType.FIRE:
                case FXParticleType.FLAMETHROWER_FIRE:
                    geo = GEOMETRY.flame;
                    mat = (meshKey === FXParticleType.FLAMETHROWER_FIRE) ? MATERIALS.flamethrower_flame : MATERIALS.fire;
                    break;
                case FXParticleType.SPARK:
                    geo = GEOMETRY.particle;
                    mat = MATERIALS.sparks;
                    break;
                case FXParticleType.SMOKE: {
                    const smokeGeo = GEOMETRY.plane.clone();
                    smokeGeo.setAttribute('instanceAlpha', new THREE.InstancedBufferAttribute(new Float32Array(MAX_INSTANCES_PER_MESH), 1));
                    smokeGeo.userData.isSharedAsset = true;
                    geo = smokeGeo;
                    mat = MATERIALS.smoke;
                    break;
                }

                case FXParticleType.DEBRIS:
                    mat = MATERIALS.stone;
                    break;
                case FXParticleType.GLASS:
                    geo = GEOMETRY.shard;
                    mat = MATERIALS.glassShard;
                    break;
                case FXParticleType.FLASH:
                case FXParticleType.ELECTRIC_FLASH:
                    geo = (meshKey === FXParticleType.FLASH) ? GEOMETRY.sphere : GEOMETRY.shard;
                    mat = MATERIALS.flashWhite;
                    break;
                case FXParticleType.ENEMY_EFFECT_STUN:
                    geo = GEOMETRY.shard;
                    mat = MATERIALS.enemy_effect_stun;
                    break;
                case FXParticleType.SPLASH:
                    geo = GEOMETRY.splash;
                    mat = MATERIALS.splash;
                    break;
                case FXParticleType.BLOOD_SPLATTER:
                    geo = GEOMETRY.bloodSplatter;
                    mat = MATERIALS.bloodSplatter;
                    break;
                case FXParticleType.IMPACT_SPLAT:
                    geo = GEOMETRY.impactSplat;
                    mat = MATERIALS.impactSplat;
                    break;
                case FXParticleType.BLAST_RADIUS:
                    geo = GEOMETRY.blastRadius;
                    mat = MATERIALS.blastRadius;
                    break;
                case FXParticleType.GROUND_IMPACT:
                case FXParticleType.IMPACT:
                    geo = GEOMETRY.stone;
                    mat = MATERIALS.stone;
                    break;
                case FXParticleType.SCREECH_WAVE:
                case FXParticleType.SHOCKWAVE:
                case FXParticleType.FROST_NOVA:
                    geo = GEOMETRY.shockwave;
                    mat = MATERIALS.shockwave;
                    break;
                case FXParticleType.ELECTRIC_BEAM:
                    geo = GEOMETRY.shard;
                    mat = MATERIALS.flashWhite;
                    break;
                case FXParticleType.GORE:
                    geo = GEOMETRY.gore;
                    mat = MATERIALS.gore;
                    break;
            }

            if (!mat) mat = MATERIALS.sparks;
            // Per-type capacity avoids allocating 10,000-slot GPU buffers (~760 KB each) for rare wave/flash effects
            let capacity = 2048;
            if (meshKey === FXParticleType.FIRE || meshKey === FXParticleType.FLAMETHROWER_FIRE || meshKey === FXParticleType.SMOKE || meshKey === FXParticleType.SPARK || meshKey === FXParticleType.BLOOD_SPLATTER) {
                capacity = 4096;
            } else if (meshKey === FXParticleType.SHOCKWAVE || meshKey === FXParticleType.FROST_NOVA || meshKey === FXParticleType.SCREECH_WAVE || meshKey === FXParticleType.FLASH || meshKey === FXParticleType.BLAST_RADIUS || meshKey === FXParticleType.ELECTRIC_BEAM) {
                capacity = 256;
            }
            const imesh = new THREE.InstancedMesh(geo, mat, Math.min(capacity, MAX_INSTANCES_PER_MESH));
            imesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
            imesh.frustumCulled = false;
            imesh.userData.isSharedAsset = true;
            imesh.userData.isEngineStatic = true;
            if (meshKey === FXParticleType.GORE) {
                imesh.castShadow = false; imesh.receiveShadow = true;
            } else {
                // Disable shadow casting on tiny particles (GLASS/DEBRIS) to save Directional + 6-pass PointLight shadow draws
                imesh.castShadow = false; imesh.receiveShadow = false;
            }
            const isPriorityFire = (meshKey === FXParticleType.FIRE || meshKey === FXParticleType.FLAMETHROWER_FIRE);
            imesh.renderOrder = isPriorityFire ? 85 : 60;
            if (!imesh.instanceColor) imesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAX_INSTANCES_PER_MESH * 3), 3);
            const alphaAttr = imesh.geometry.getAttribute('instanceAlpha') as THREE.InstancedBufferAttribute | undefined;
            FXSystem._instancedAlphaAttrs[meshKey] = alphaAttr || null;
            FXSystem._instancedMeshes[meshKey] = imesh;
            FXSystem._activeInstancedKeys.push(meshKey);
        }
        const mesh = FXSystem._instancedMeshes[meshKey]!;
        if (scene && mesh.parent !== scene) scene.add(mesh);
        return mesh;
    }
};
