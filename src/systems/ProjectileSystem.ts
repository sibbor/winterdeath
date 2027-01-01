import * as THREE from 'three';
import { ColliderType, Obstacle } from '../core/world/CollisionResolution';
import { ProjectilePoolState, MAX_PROJECTILES } from '../core/pools/ProjectilePool';
import { DamageID, DamageType, WeaponID } from '../entities/player/CombatTypes';
import { StatID, PlayerStatusFlags } from '../types/CareerStats';
import { StatusEffectID } from '../content/perks';
import { System, SystemID } from './System';
import { PHYSICS, COMBAT, MAX_ENTITIES } from '../content/constants';
import { EnemyDeathState, EnemyFlags, NoiseType, NOISE_RADIUS } from '../entities/enemies/EnemyTypes';
import { EnemyPoolState } from '../core/pools/EnemyPool';
import { GameSessionLogic } from '../game/session/GameSessionLogic';
import { EnemyManager } from '../entities/enemies/EnemyManager';
import { ProjectileRenderer } from '../core/renderers/ProjectileRenderer';
import { WeaponFX } from './WeaponFX';
import { CareerStatsSystem } from './CareerStatsSystem';
import { WildlifeSystem } from './WildlifeSystem';
import { NpcSystem } from './NpcSystem';
import { GamePlaySounds, WeaponSounds } from '../utils/audio/AudioLib';
import { audioEngine } from '../utils/audio/AudioEngine';
import { SoundID } from '../utils/audio/AudioTypes';
import { MaterialType } from '../content/environment';
import { WEAPONS } from '../content/weapons';
import { FXParticleType } from '../types/FXTypes';
import { ChunkManager } from '../core/world/ChunkManager';
import { worldStateRegistry } from '../core/world/WorldStateRegistry';
import { WaterSplashType } from './WaterSystem';

// White material for flashing damaged destroyable objects
const _whiteFlashMaterial = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
_whiteFlashMaterial.userData.isSharedAsset = true;

const _traverseStack: THREE.Object3D[] = [];
// Zero-GC tracked flash list (replaces leaking setTimeout calls on obstacle damage)
const _flashingObstacles: Obstacle[] = [];
const FLASH_DURATION_MS = 70;

function restoreObstacleFlash(obs: Obstacle) {
    if (obs.originalMeshes && obs.originalMats) {
        for (let i = 0; i < obs.originalMeshes.length; i++) {
            const targetMesh = obs.originalMeshes[i];
            if (targetMesh) {
                targetMesh.material = obs.originalMats[i];
            }
        }
    }
    obs.flashTimer = null;
}

function updateObstacleFlashes(nowMs: number) {
    for (let i = _flashingObstacles.length - 1; i >= 0; i--) {
        const obs = _flashingObstacles[i];
        if (!obs || obs.isMutated || nowMs - (obs.lastHitTime || 0) >= FLASH_DURATION_MS) {
            if (obs && !obs.isMutated) restoreObstacleFlash(obs);
            const last = _flashingObstacles.length - 1;
            if (i < last) _flashingObstacles[i] = _flashingObstacles[last];
            _flashingObstacles.pop();
        }
    }
}

function clearObstacleFlashes() {
    for (let i = _flashingObstacles.length - 1; i >= 0; i--) {
        const obs = _flashingObstacles[i];
        if (obs) restoreObstacleFlash(obs);
    }
    _flashingObstacles.length = 0;
}

function applyWhiteFlash(mesh: THREE.Object3D, obs: Obstacle) {
    if (!mesh) return;

    // --- CACHED FLAT MESH ITERATION (Bypasses .traverse() overhead) ---
    if (!obs.flatMeshes) {
        obs.flatMeshes = [];
        _traverseStack.length = 0;
        _traverseStack.push(mesh);

        while (_traverseStack.length > 0) {
            const child = _traverseStack.pop()!;
            if (child instanceof THREE.Mesh) {
                obs.flatMeshes.push(child);
            }
            if (child.children) {
                for (let i = 0; i < child.children.length; i++) {
                    _traverseStack.push(child.children[i]);
                }
            }
        }
    }

    // --- PARALLEL CACHED ARRAYS (Zero-GC replacement for object literals) ---
    if (!obs.originalMeshes) {
        obs.originalMeshes = [];
        obs.originalMats = [];
        for (let i = 0; i < obs.flatMeshes.length; i++) {
            const child = obs.flatMeshes[i];
            obs.originalMeshes.push(child);
            obs.originalMats.push(child.material);
        }
    }

    for (let i = 0; i < obs.flatMeshes.length; i++) {
        obs.flatMeshes[i].material = _whiteFlashMaterial;
    }

    obs.lastHitTime = performance.now();

    if (!obs.flashTimer) {
        obs.flashTimer = 1 as any;
        _flashingObstacles.push(obs);
    }
}

// --- PERSISTENT GROUND DEBRIS & BURNING BARREL FUSES (Zero-GC) ---
interface GroundDebrisPiece {
    mesh: THREE.Mesh;
    vx: number;
    vy: number;
    vz: number;
    rx: number;
    ry: number;
    rz: number;
    groundY: number;
    settled: boolean;
}

const _activeDebris: GroundDebrisPiece[] = [];
const _settledDebrisMeshes: THREE.Mesh[] = [];
const _burningObstacles: Obstacle[] = [];

let _debrisBarGeo: THREE.CylinderGeometry | null = null;
let _debrisPlankGeo: THREE.BoxGeometry | null = null;
let _debrisBarrelGeo: THREE.BoxGeometry | null = null;
let _debrisMetalMat: THREE.MeshStandardMaterial | null = null;
let _debrisWoodMat: THREE.MeshStandardMaterial | null = null;
let _debrisCharredMat: THREE.MeshStandardMaterial | null = null;

function ensureDebrisAssets() {
    if (!_debrisBarGeo) {
        _debrisBarGeo = new THREE.CylinderGeometry(0.055, 0.055, 1.85, 6);
        _debrisBarGeo.userData.isSharedAsset = true;
    }
    if (!_debrisPlankGeo) {
        _debrisPlankGeo = new THREE.BoxGeometry(0.24, 0.08, 1.25);
        _debrisPlankGeo.userData.isSharedAsset = true;
    }
    if (!_debrisBarrelGeo) {
        _debrisBarrelGeo = new THREE.BoxGeometry(0.38, 0.14, 0.52);
        _debrisBarrelGeo.userData.isSharedAsset = true;
    }
    if (!_debrisMetalMat) {
        _debrisMetalMat = new THREE.MeshStandardMaterial({ color: 0x1d2024, roughness: 0.55, metalness: 0.78 });
        _debrisMetalMat.userData.isSharedAsset = true;
    }
    if (!_debrisWoodMat) {
        _debrisWoodMat = new THREE.MeshStandardMaterial({ color: 0x6b4c30, roughness: 0.88, metalness: 0.05 });
        _debrisWoodMat.userData.isSharedAsset = true;
    }
    if (!_debrisCharredMat) {
        _debrisCharredMat = new THREE.MeshStandardMaterial({ color: 0x3b1816, roughness: 0.82, metalness: 0.45 });
        _debrisCharredMat.userData.isSharedAsset = true;
    }
}

function spawnDestructibleDebris(session: GameSessionLogic, obs: Obstacle) {
    const scene = session.engine?.scene;
    if (!scene) return;
    ensureDebrisAssets();

    const isExplosive = !!(obs as any).isExplosive;
    const isGateLike = !isExplosive && obs.collider?.size && Math.max(obs.collider.size.x, obs.collider.size.z) >= 4.0;
    const isMetal = isExplosive || isGateLike || obs.materialId === 3; // MaterialType.METAL = 3

    const geo = isExplosive ? _debrisBarrelGeo! : (isGateLike ? _debrisBarGeo! : (isMetal ? _debrisBarrelGeo! : _debrisPlankGeo!));
    const mat = isExplosive ? _debrisCharredMat! : (isMetal ? _debrisMetalMat! : _debrisWoodMat!);
    const count = isGateLike ? 10 : (isExplosive ? 8 : 6);
    const ground = session.engine.systems.ground;
    const ox = obs.position.x;
    const oz = obs.position.z;
    const spreadSpan = isGateLike ? (obs.collider?.size?.x || 6.0) * 0.42 : 0.45;

    for (let i = 0; i < count; i++) {
        const mesh = new THREE.Mesh(geo, mat);
        mesh.castShadow = false;
        mesh.receiveShadow = true;
        mesh.userData.isDynamic = true;

        const angle = (i / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.65;
        const sx = ox + (isGateLike ? (Math.random() - 0.5) * spreadSpan * 2 : Math.cos(angle) * 0.35);
        const sz = oz + (isGateLike ? (Math.random() - 0.5) * 0.5 : Math.sin(angle) * 0.35);
        const sy = 0.5 + Math.random() * (isGateLike ? 1.6 : 0.7);
        mesh.position.set(sx, sy, sz);
        mesh.rotation.set(Math.random() * Math.PI, Math.random() * Math.PI, Math.random() * Math.PI);
        const scaleVar = 0.75 + Math.random() * 0.55;
        mesh.scale.setScalar(scaleVar);

        scene.add(mesh);
        const gY = ground ? ground.getGroundHeight(sx, sz, session) : 0;
        const speed = (isExplosive ? 5.5 : 3.2) + Math.random() * (isExplosive ? 5.0 : 3.0);

        _activeDebris.push({
            mesh,
            vx: Math.cos(angle) * speed,
            vy: (isExplosive ? 4.8 : 2.8) + Math.random() * 3.8,
            vz: Math.sin(angle) * speed,
            rx: (Math.random() - 0.5) * 10,
            ry: (Math.random() - 0.5) * 10,
            rz: (Math.random() - 0.5) * 10,
            groundY: gY + (isGateLike ? 0.06 : 0.08),
            settled: false
        });
    }
}

function updateDestructibleDebris(delta: number) {
    for (let i = _activeDebris.length - 1; i >= 0; i--) {
        const d = _activeDebris[i];
        d.vy -= 22.0 * delta;
        d.mesh.position.x += d.vx * delta;
        d.mesh.position.y += d.vy * delta;
        d.mesh.position.z += d.vz * delta;
        d.mesh.rotation.x += d.rx * delta;
        d.mesh.rotation.y += d.ry * delta;
        d.mesh.rotation.z += d.rz * delta;

        if (d.mesh.position.y <= d.groundY) {
            d.mesh.position.y = d.groundY;
            if (Math.abs(d.vy) > 1.4) {
                d.vy = -d.vy * 0.32;
                d.vx *= 0.55;
                d.vz *= 0.55;
                d.rx *= 0.45;
                d.ry *= 0.45;
                d.rz *= 0.45;
            } else {
                // Permanently rest flat on the ground at ZERO per-frame CPU cost!
                d.mesh.rotation.x = Math.PI * 0.5 * (Math.random() > 0.5 ? 1 : -1) * 0.15;
                d.mesh.rotation.z = (Math.random() - 0.5) * 0.25;
                d.mesh.updateMatrix();
                d.mesh.matrixAutoUpdate = false;
                _settledDebrisMeshes.push(d.mesh);
                _activeDebris[i] = _activeDebris[_activeDebris.length - 1];
                _activeDebris.pop();
            }
        }
    }
}

function clearDestructibleDebris() {
    for (let i = 0; i < _activeDebris.length; i++) {
        _activeDebris[i].mesh.parent?.remove(_activeDebris[i].mesh);
    }
    _activeDebris.length = 0;
    for (let i = 0; i < _settledDebrisMeshes.length; i++) {
        _settledDebrisMeshes[i].parent?.remove(_settledDebrisMeshes[i]);
    }
    _settledDebrisMeshes.length = 0;
    _burningObstacles.length = 0;
}

function destroyObstacleNow(session: GameSessionLogic, obs: Obstacle) {
    if (obs.isMutated) return;
    obs.isMutated = true;
    obs.durability = 0;

    // Cleanup cached references upon deactivation/mutation (Zero-GC flash tracker auto-purges)
    if (obs.flashTimer) {
        restoreObstacleFlash(obs);
    }
    obs.flatMeshes = undefined;
    obs.originalMeshes = undefined;
    obs.originalMats = undefined;

    const streamer = session.systems.worldStreamer;
    if (streamer) {
        if (obs._currentChunkKey !== undefined && obs._currentChunkKey !== -1) {
            const oldGrid = streamer.getGridByKey(obs._currentChunkKey);
            if (oldGrid) {
                const bIdx = obs._bucketIndex!;
                const count = oldGrid.obstacleCounts[bIdx];
                const localIdx = obs._internalBucketIdx!;
                if (localIdx !== undefined && localIdx !== -1 && localIdx < count) {
                    const last = oldGrid.obstacleBuckets[bIdx][count - 1];
                    oldGrid.obstacleBuckets[bIdx][localIdx] = last;
                    if (last) last._internalBucketIdx = localIdx;
                    oldGrid.obstacleBuckets[bIdx][count - 1] = null;
                    oldGrid.obstacleCounts[bIdx]--;
                }
            }
        }
    }

    const x = obs.position.x;
    const z = obs.position.z;
    const ix = ChunkManager.getCoordIndex(x);
    const iz = ChunkManager.getCoordIndex(z);
    const key = ChunkManager.getSmiKey(ix, iz);
    if (obs.logicId !== undefined) {
        worldStateRegistry.setMutation(key, obs.logicId, true);
    }

    if (obs.mesh) {
        obs.mesh.visible = false;
    }

    // Spawn persistent physical debris pieces that burst outward and remain lying on the ground!
    spawnDestructibleDebris(session, obs);

    const matType = obs.materialId || 0;
    const fxType = (matType === 2) ? FXParticleType.GLASS : FXParticleType.DEBRIS;
    session.spawnParticle(x, obs.position.y + 0.5, z, fxType, 12);
    session.spawnParticle(x, obs.position.y + 0.5, z, FXParticleType.SMOKE, 4);

    GamePlaySounds.playImpact(matType);

    if (obs.onDestroyObject) {
        obs.onDestroyObject(session, obs);
    }

    // Chain-ignite nearby explosive barrels within 5m when an explosive barrel detonates!
    if ((obs as any).isExplosive && streamer) {
        const pIdx = streamer.getObstaclePool().nextIndex();
        streamer.getNearbyObstacles(x, z, 5.2, pIdx);
        const nearby = streamer.getObstaclePool().getPool(pIdx);
        const nCount = streamer.getObstaclePool().getCount(pIdx);
        for (let i = 0; i < nCount; i++) {
            const other = nearby[i] as any;
            if (!other || other === obs || other.isMutated || !other.isExplosive || other._fuseLit) continue;
            const dx = other.position.x - x;
            const dz = other.position.z - z;
            if (dx * dx + dz * dz <= 25.0) {
                other._fuseLit = true;
                other._fuseRemaining = 0.65; // Quick chain-reaction fuse!
                other._fuseEmitTimer = 0;
                _burningObstacles.push(other);
            }
        }
    }
}

function updateBurningObstacles(session: GameSessionLogic, delta: number) {
    for (let i = _burningObstacles.length - 1; i >= 0; i--) {
        const obs = _burningObstacles[i] as any;
        if (!obs || obs.isMutated) {
            _burningObstacles[i] = _burningObstacles[_burningObstacles.length - 1];
            _burningObstacles.pop();
            continue;
        }
        obs._fuseRemaining -= delta;
        obs._fuseEmitTimer = (obs._fuseEmitTimer || 0) + delta;

        // Continuous rising flames, smoke & urgent sparks while barrel burns for 2 seconds
        if (obs._fuseEmitTimer >= 0.07) {
            obs._fuseEmitTimer = 0;
            const bx = obs.position.x;
            const bz = obs.position.z;
            session.spawnParticle(bx + (Math.random() - 0.5) * 0.35, 1.05, bz + (Math.random() - 0.5) * 0.35, FXParticleType.CAMPFIRE_FLAME, 2);
            session.spawnParticle(bx + (Math.random() - 0.5) * 0.3, 1.25, bz + (Math.random() - 0.5) * 0.3, FXParticleType.SMOKE, 1);
            if (obs._fuseRemaining < 0.8) {
                session.spawnParticle(bx, 1.1, bz, FXParticleType.SPARK, 3);
            }
        }

        if (obs._fuseRemaining <= 0) {
            _burningObstacles[i] = _burningObstacles[_burningObstacles.length - 1];
            _burningObstacles.pop();
            destroyObstacleNow(session, obs);
        }
    }
}

function damageObstacle(session: GameSessionLogic, obs: Obstacle, damage: number, weaponId: number) {
    if (obs.isMutated || obs.durability === undefined || obs.durability <= 0) return;

    // --- HIGH-PERFORMANCE DIRECT COMPARISON (Bypasses .indexOf() O(N) search) ---
    if (obs.excludedWeapons) {
        let isExcluded = false;
        for (let i = 0; i < obs.excludedWeapons.length; i++) {
            if (obs.excludedWeapons[i] === weaponId) {
                isExcluded = true;
                break;
            }
        }
        if (isExcluded) return;
    }

    // Explosive barrels ignite on the FIRST shot and burn standing for 2 seconds before exploding!
    if ((obs as any).isExplosive) {
        if (!(obs as any)._fuseLit) {
            (obs as any)._fuseLit = true;
            (obs as any)._fuseRemaining = (obs as any).fuseDuration ?? 2.0;
            (obs as any)._fuseEmitTimer = 0;
            _burningObstacles.push(obs);
            session.spawnParticle(obs.position.x, 1.05, obs.position.z, FXParticleType.CAMPFIRE_FLAME, 6);
            session.spawnParticle(obs.position.x, 1.15, obs.position.z, FXParticleType.SPARK, 8);
            GamePlaySounds.playImpact(obs.materialId || 3);
        }
        if (obs.mesh) applyWhiteFlash(obs.mesh, obs);
        return;
    }

    obs.durability = Math.max(0, obs.durability - damage);

    if (obs.durability <= 0) {
        destroyObstacleNow(session, obs);
    } else {
        if (obs.mesh) {
            applyWhiteFlash(obs.mesh, obs);
        }
    }
}

// --- ZERO-GC SCRATCHPADS ---
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _v4 = new THREE.Vector3();
const _v5 = new THREE.Vector3();
const _v5Local = new THREE.Vector3();
const _m1 = new THREE.Matrix4();
const _q1 = new THREE.Quaternion();

// Gib Master: Zero-GC callbacks scratchpad reused for every force-gib call from this system
const _gibForceDir = new THREE.Vector3();
// Stable session reference updated once per update() — avoids per-hit closure allocation
let _gibSession: GameSessionLogic | null = null;
const _gibCallbacks = {
    spawnParticle(x: number, y: number, z: number, type: FXParticleType, count: number, mesh?: any, vel?: THREE.Vector3, color?: any, scale?: number) {
        _gibSession!.spawnParticle(x, y, z, type, count, mesh, vel, color, scale);
    },
    spawnDecal(x: number, z: number, sc: number, mat?: any, t?: any) {
        _gibSession!.spawnDecal(x, z, sc, mat, t);
    },
    get session() { return _gibSession; },
};

/**
 * Projectile System
 * * High-performance, Zero-GC projectile simulation.
 * Replaces legacy ProjectileSystem.ts with a contiguous SoA pool.
 * Uses Phase 7 Spatial Hash Grid for O(1) hit detection.
 */
export class ProjectileSystem implements System {
    readonly systemId = SystemID.PROJECTILE;
    id = 'projectile_system';
    isFixedStep = true;

    private session!: GameSessionLogic;
    private renderer!: ProjectileRenderer;
    private lastShotgunHitTime: number = -1;
    private fireZoneVoiceIdx: number = -1;

    init(session: GameSessionLogic) {
        ProjectilePoolState.activeCount = 0;

        this.session = session;
        this.renderer = new ProjectileRenderer(session.engine.scene);
        this.lastShotgunHitTime = -1;
        this.fireZoneVoiceIdx = -1;
    }

    /**
     * Main update loop for all active projectiles.
     * ZERO-GC hot path.
     */
    update(session: GameSessionLogic, delta: number, simTime: number, renderTime: number) {
        this.session = session;
        // Lifecycle Guard - Ensure we don't run simulation in non-combat contexts (Camp/UI)
        if (!session || !session.state) return;

        // Bind Gib Master callbacks once per tick — stable reference, Zero-GC hot path
        _gibSession = session;

        // Synchronize weapon visual effects pools (Lightning/Dynamic Lights), obstacle hit flashes, burning fuses & debris
        WeaponFX.updateFX(session, delta);
        if (_flashingObstacles.length > 0) {
            updateObstacleFlashes(performance.now());
        }
        if (_burningObstacles.length > 0) {
            updateBurningObstacles(session, delta);
        }
        if (_activeDebris.length > 0) {
            updateDestructibleDebris(delta);
        }

        // --- PHASE 1: CONTINUOUS FIRE (DoD Ray-free) ---
        this.handleContinuousFire(delta, simTime);

        const pool = ProjectilePoolState;
        const state = session.state;

        // --- PHASE 2: PERSISTENT FIRE ZONES ---
        this.processFireZones(delta, simTime, state);

        for (let i = 0; i < pool.activeCount; i++) {
            // 1. Physics Update (SoA)
            if (pool.hasGravity[i]) {
                pool.velY[i] -= PHYSICS.GRAVITY * delta;
            }

            pool.posX[i] += pool.velX[i] * delta;
            pool.posY[i] += pool.velY[i] * delta;
            pool.posZ[i] += pool.velZ[i] * delta;
            pool.life[i] -= delta;

            let despawn = pool.life[i] <= 0;

            if (despawn && pool.type[i] === 1) {
                // Throwable reached target/fuse limit! Trigger explosion immediately.
                const water = session.engine.systems.water;
                const overWater = !!(water && water.sampleWaterStatic(pool.posX[i], pool.posZ[i]));
                this.triggerExplosion(i, overWater);
            }

            // 2. Environment Collision (O(1) Obstacle Check along traveled segment [prevPos -> currentPos])
            const streamer = session.systems.worldStreamer;
            if (!despawn && streamer) {
                _v2.set(pool.velX[i] * delta, pool.velY[i] * delta, pool.velZ[i] * delta);
                _v1.set(pool.posX[i] - _v2.x, pool.posY[i] - _v2.y, pool.posZ[i] - _v2.z);

                const poolIdx = streamer.getObstaclePool().nextIndex();
                streamer.getNearbyObstacles(pool.posX[i], pool.posZ[i], 2.0, poolIdx);

                const obstacles = streamer.getObstaclePool().getPool(poolIdx);
                const obsCount = streamer.getObstaclePool().getCount(poolIdx);

                for (let o = 0; o < obsCount; o++) {
                    const obs = obstacles[o];
                    if (obs.isMutated) continue;

                    const obsY = obs.position.y || 0;
                    _v3.set(obs.position.x, pool.type[i] === 1 ? obsY : 0, obs.position.z);
                    _v4.subVectors(_v3, _v1);
                    const v2LenSq = _v2.lengthSq();
                    const t = v2LenSq > 0.000001 ? Math.max(0, Math.min(1, _v4.dot(_v2) / v2LenSq)) : 1;
                    _v5.copy(_v1).addScaledVector(_v2, t);

                    let hit = false;
                    const col = obs.collider;

                    if (col && col.type === ColliderType.BOX && col.size) {
                        // --- ORIENTED BOUNDING BOX COLLISION (Zero-GC O(1)) ---
                        if (obs.mesh) {
                            _m1.copy(obs.mesh.matrixWorld).invert();
                            _v5Local.copy(_v5).applyMatrix4(_m1);
                        } else {
                            _v5Local.subVectors(_v5, obs.position);
                            if (obs.quaternion) {
                                _q1.copy(obs.quaternion).conjugate();
                                _v5Local.applyQuaternion(_q1);
                            }
                            if (obs.scale) {
                                if (obs.scale.x !== 0) _v5Local.x *= (1.0 / obs.scale.x);
                                if (obs.scale.y !== 0) _v5Local.y *= (1.0 / obs.scale.y);
                                if (obs.scale.z !== 0) _v5Local.z *= (1.0 / obs.scale.z);
                            }
                        }

                        if (col.center) {
                            _v5Local.sub(col.center);
                        }

                        const hX = col.size.x * 0.5;
                        const hY = col.size.y * 0.5;
                        const hZ = col.size.z * 0.5;

                        if (_v5Local.x >= -hX && _v5Local.x <= hX &&
                            _v5Local.y >= -hY && _v5Local.y <= hY &&
                            _v5Local.z >= -hZ && _v5Local.z <= hZ) {
                            hit = true;
                        }
                    } else {
                        // --- 2D XZ SPHERE/CYLINDER COLLISION ---
                        // Bullets ignore Y height; throwables (Molotov/Grenade/Flashbang) arc cleanly OVER low obstacles!
                        const rad = obs.radius || 1.0;
                        const odx = _v5.x - _v3.x;
                        const odz = _v5.z - _v3.z;
                        if (odx * odx + odz * odz < rad * rad) {
                            if (pool.type[i] !== 1) {
                                hit = true;
                            } else {
                                const obsTopY = obsY + (col?.size?.y || Math.max(1.8, rad * 1.5));
                                if (_v5.y <= obsTopY) {
                                    hit = true;
                                }
                            }
                        }
                    }

                    if (hit) {
                        despawn = true;
                        if (pool.type[i] === 1) {
                            // Throwable hit obstacle: bounce/impact sound + detonate
                            if (pool.weaponId[i] === DamageID.GRENADE) WeaponSounds.playGrenadeImpact(_v5);
                            this.triggerExplosion(i, false);
                        } else {
                            GamePlaySounds.playImpact(obs.materialId || MaterialType.GENERIC, _v5);
                            session.makeNoise(_v5, NoiseType.BULLET_HIT, NOISE_RADIUS[NoiseType.BULLET_HIT]);

                            if (obs.durability !== undefined && obs.durability > 0) {
                                damageObstacle(this.session, obs, pool.damage[i], pool.weaponId[i]);
                            }
                        }
                        break;
                    }
                }
            }

            // 3. Enemy Hit Detection (Phase 7 Spatial Grid)
            if (!despawn) {
                const groundY = session.engine.systems.ground ? session.engine.systems.ground.getGroundHeight(pool.posX[i], pool.posZ[i], session, pool.posY[i]) : 0;

                // --- WATER IMPACT DETECTION (Fast static gate — skip high-flying bullets!) ---
                const water = session.engine.systems.water;
                if (water && (pool.hasGravity[i] || (pool.velY[i] <= 0 && pool.posY[i] <= 1.2))) {
                    if (water.sampleWaterStatic(pool.posX[i], pool.posZ[i])) {
                        const b = water.getBuoyancyResult();
                        if (pool.posY[i] <= b.baseWaterLevel + 0.12 && pool.velY[i] <= 0) {
                            despawn = true;
                            water.emitSplash(WaterSplashType.PROJECTILE, pool.posX[i], pool.posZ[i], renderTime, 1.0);
                            this.triggerExplosion(i, true);
                        }
                    }
                }

                if (!despawn && pool.hasGravity[i] && pool.posY[i] <= groundY + 0.1) {
                    despawn = true;
                    this.triggerExplosion(i, false);
                } else if (!despawn && pool.type[i] === 1) {
                    // Throwables (Molotov / Grenade / Flashbang) fly in a ballistic arc OVER zombies!
                    // Only detonate on direct body-height collision, and ALWAYS call triggerExplosion so Molotovs never silently vanish!
                    const streamer = session.systems.worldStreamer;
                    const poolIdx = streamer.getEnemyPool().nextIndex();
                    streamer.getNearbyEnemies(pool.posX[i], pool.posZ[i], 3.5, poolIdx);
                    const nearby = streamer.getEnemyPool().getPool(poolIdx);
                    const nearCount = streamer.getEnemyPool().getCount(poolIdx);

                    for (let n = 0; n < nearCount; n++) {
                        const enemy = nearby[n];
                        if (!enemy || enemy.deathState !== EnemyDeathState.ALIVE || enemy.hp <= 0) continue;
                        const maxBodyY = groundY + (enemy.originalScale || 1.0) * 1.9;
                        if (pool.posY[i] > maxBodyY) continue; // Still arching overhead — keep flying!

                        const dx = pool.posX[i] - enemy.mesh.position.x;
                        const dz = pool.posZ[i] - enemy.mesh.position.z;
                        const hitRad = (enemy.hitRadius || 0.8) + 0.35;
                        if (dx * dx + dz * dz <= hitRad * hitRad) {
                            despawn = true;
                            this.triggerExplosion(i, false);
                            break;
                        }
                    }
                } else if (!despawn) {
                    _v1.set(pool.posX[i] - pool.velX[i] * delta, pool.posY[i] - pool.velY[i] * delta, pool.posZ[i] - pool.velZ[i] * delta);
                    _v2.set(pool.velX[i] * delta, pool.velY[i] * delta, pool.velZ[i] * delta);

                    const streamer = session.systems.worldStreamer;
                    const poolIdx = streamer.getEnemyPool().nextIndex();

                    const approxPathDist = Math.abs(_v2.x) + Math.abs(_v2.y) + Math.abs(_v2.z);
                    // Hitbox/Collision fix: Bosses have a huge hitRadius (up to 5.25m).
                    // The spatial grid query radius must cover the boss's hit boundary.
                    const queryRadius = Math.max(6.0, approxPathDist * 0.5 + 1.5);
                    const midX = pool.posX[i] - (_v2.x * 0.5);
                    const midZ = pool.posZ[i] - (_v2.z * 0.5);

                    streamer.getNearbyEnemies(midX, midZ, queryRadius, poolIdx);

                    const nearby = streamer.getEnemyPool().getPool(poolIdx);
                    const nearCount = streamer.getEnemyPool().getCount(poolIdx);

                    for (let n = 0; n < nearCount; n++) {
                        const enemy = nearby[n];
                        if (!enemy) continue;
                        const isFrozenStatue = enemy.deathState === EnemyDeathState.FROZEN;
                        if (!isFrozenStatue && (enemy.deathState !== EnemyDeathState.ALIVE || enemy.hp <= 0)) continue;

                        const enemyIdx = enemy.poolId | 0;
                        if (state.handleEnemyHit) {
                            const px = _v1.x; const pz = _v1.z;
                            // Relative swept 2D XZ segment (accounts for fast sprinting/leaping Runners!)
                            const evx = (!isFrozenStatue && enemy.velocity) ? enemy.velocity.x * delta : 0;
                            const evz = (!isFrozenStatue && enemy.velocity) ? enemy.velocity.z * delta : 0;
                            const vx = _v2.x - evx;
                            const vz = _v2.z - evz;
                            const ex = enemy.mesh.position.x - evx;
                            const ez = enemy.mesh.position.z - evz;

                            // Pure 2D top-down XZ segment-to-circle hit detection (ignores Y height completely!)
                            const vLenSq = vx * vx + vz * vz;
                            const dot = (ex - px) * vx + (ez - pz) * vz;
                            const tProj = vLenSq > 0.0001 ? Math.max(0, Math.min(1, dot / vLenSq)) : 0;

                            const closestX = px + vx * tProj;
                            const closestZ = pz + vz * tProj;

                            const dx = closestX - ex;
                            const dz = closestZ - ez;
                            const distSq = dx * dx + dz * dz;

                            // Responsive top-down 2D hit radius so single-shot weapons (Revolver) reliably connect on fast Runners
                            const hitRad = Math.max(1.05, (enemy.hitRadius || 0.8) + 0.42);
                            if (distSq <= hitRad * hitRad) {
                                // Shooting a frozen ice-encased corpse shatters it into flying ice shards (ice gibbing!)
                                if (isFrozenStatue) {
                                    _gibForceDir.set(pool.velX[i], pool.velY[i], pool.velZ[i]).normalize().multiplyScalar(5.0);
                                    EnemyManager.shatterFrozenEnemy(enemy, _gibCallbacks, _gibForceDir);
                                    if (pool.pierceCount[i] <= 0) {
                                        despawn = true;
                                        break;
                                    }
                                    pool.pierceCount[i]--;
                                    continue;
                                }
                                const wepStats = WEAPONS[pool.weaponId[i]];

                                const isRevolver = pool.weaponId[i] === WeaponID.REVOLVER;
                                const isShotgun = pool.weaponId[i] === WeaponID.SHOTGUN;
                                const pPos = session.state.player.position;
                                const dxP = pool.posX[i] - pPos.x;
                                const dzP = pool.posZ[i] - pPos.z;
                                const distToPlayerSq = dxP * dxP + dzP * dzP;
                                const isCloseShotgun = isShotgun && distToPlayerSq < 16;

                                const isHighImpact = pool.damage[i] > 50 || isCloseShotgun || (wepStats?.impactType === EnemyDeathState.GIBBED && !isRevolver);

                                // FIXED: Authoritative Entity Stamp to prevent data desynchronization during death loop dispatcher
                                enemy.lastDamageType = pool.weaponId[i];
                                enemy.lastHitWasHighImpact = isHighImpact;

                                const isKill = state.handleEnemyHit(enemy, pool.damage[i], wepStats?.defaultDamageType || 1, pool.weaponId[i], isHighImpact);

                                // GIB MASTER: Force-gib any enemy hit by a projectile weapon while buff is active.
                                // Excludes THROWABLE and CONTINUOUS weapons — those never reach this bullet loop.
                                if (
                                    (state.combat.statusFlags & PlayerStatusFlags.GIB_MASTER) !== 0 &&
                                    enemy.deathState !== EnemyDeathState.GIBBED &&
                                    enemy.deathState !== EnemyDeathState.DEAD &&
                                    (enemy.statusFlags & EnemyFlags.DEAD) === 0
                                ) {
                                    if (enemy.hp > 0) {
                                        state.handleEnemyHit(enemy, enemy.hp, wepStats?.defaultDamageType || 1, pool.weaponId[i], true);
                                    }
                                    enemy.deathState = EnemyDeathState.GIBBED;
                                    enemy.lastDamageType = pool.weaponId[i];
                                    _gibForceDir.set(pool.velX[i], pool.velY[i], pool.velZ[i]).normalize().multiplyScalar(6.0);
                                    EnemyManager.gibEnemy(enemy, _gibCallbacks, _gibForceDir);
                                    enemy.deathState = EnemyDeathState.DEAD;
                                    enemy.statusFlags |= EnemyFlags.DEAD;
                                    EnemyPoolState.deathState[enemyIdx] = EnemyDeathState.DEAD;
                                    EnemyPoolState.statusFlags[enemyIdx] = enemy.statusFlags;
                                }

                                if (pool.weaponId[i] === WeaponID.SHOTGUN) {
                                    if (simTime !== this.lastShotgunHitTime) {
                                        CareerStatsSystem.recordHit(session, pool.weaponId[i]);
                                        this.lastShotgunHitTime = simTime;
                                    }
                                } else {
                                    CareerStatsSystem.recordHit(session, pool.weaponId[i]);
                                }

                                EnemyPoolState.hp[enemyIdx] = enemy.hp;
                                enemy.slowDuration = Math.max(enemy.slowDuration, 1.5);

                                _v5.set(pool.velX[i], pool.velY[i] + 2.0, pool.velZ[i]).normalize().multiplyScalar(5.0);
                                this.session.spawnParticle(pool.posX[i], pool.posY[i], pool.posZ[i], FXParticleType.BLOOD_SPLATTER, 6, undefined, _v5);
                                GamePlaySounds.playImpact(MaterialType.FLESH, enemy.mesh.position);

                                const canPierce = wepStats?.piercing && pool.pierceCount[i] < 3;

                                const mass = (enemy.originalScale || 1.0) * (enemy.widthScale || 1.0);
                                const force = (pool.damage[i] / 3) / Math.max(0.3, mass);
                                _v1.set(pool.velX[i], 0, pool.velZ[i]).normalize().multiplyScalar(force);
                                enemy.knockbackVel.add(_v1);

                                if (isKill && isHighImpact) {
                                    enemy.deathVel.set(pool.velX[i], pool.velY[i], pool.velZ[i]).normalize().multiplyScalar(force * 2.0).setY(4.0);
                                }

                                if (isHighImpact && session.state) {
                                    const ms = isKill ? 45 : 35;
                                    session.state.metrics.hitStopTime = Math.max(session.state.metrics.hitStopTime || 0, ms);
                                }

                                if (canPierce) {
                                    pool.pierceCount[i]++;
                                    pool.damage[i] *= (wepStats?.pierceDecay || 0.7);

                                    _v1.set(pool.velX[i], 0, pool.velZ[i]).normalize().multiplyScalar(hitRad + 0.1);
                                    pool.posX[i] += _v1.x;
                                    pool.posZ[i] += _v1.z;
                                    despawn = false;
                                } else {
                                    despawn = true;
                                }
                                break;
                            }
                        }
                    }
                }
            }

            // Check wildlife hunting & NPC hits if bullet didn't already hit an enemy/obstacle
            if (!despawn && (WildlifeSystem.hitPoint(session, pool.posX[i], pool.posZ[i], 0.45, pool.damage[i]) || NpcSystem.hitPoint(session, pool.posX[i], pool.posZ[i], 0.45, pool.damage[i]))) {
                despawn = true;
            }

            if (despawn) {
                this.despawnProjectile(i);
                i--;
            }
        }

        if (this.renderer) {
            this.renderer.syncTransforms();
        }
    }

    private triggerExplosion(idx: number, hitWater: boolean = false) {
        const pool = ProjectilePoolState;
        const radius = pool.weaponId[idx] === DamageID.GRENADE ? 8 : 5;
        const damage = pool.damage[idx];
        const px = pool.posX[idx];
        const pz = pool.posZ[idx];

        // Distance-attenuated camera shake for Grenades, Molotovs & Flashbangs!
        const pPos = this.session.state?.player?.position;
        if (pPos) {
            const dCam = Math.hypot(pPos.x - px, pPos.z - pz);
            if (dCam < 45) {
                const baseShake = pool.weaponId[idx] === DamageID.GRENADE ? 3.8 : (pool.weaponId[idx] === DamageID.FLASHBANG ? 1.8 : 1.5);
                this.session.engine?.camera?.shake(baseShake * (1.0 - dCam / 45));
            }
        }

        let hitCount = 0;

        const streamer = this.session.systems.worldStreamer;
        const poolIdx = streamer.getEnemyPool().nextIndex();
        // Hitbox/Collision fix: Pad the query radius by 5.5m (max enemy hitRadius) so that the boss and other large entities
        // whose center lies slightly outside the blast radius but whose body overlaps the explosion are correctly queried.
        streamer.getNearbyEnemies(px, pz, radius + 5.5, poolIdx);

        const nearby = streamer.getEnemyPool().getPool(poolIdx);
        const nearCount = streamer.getEnemyPool().getCount(poolIdx);
        const activeEnemies = EnemyManager.getActiveEnemies();

        // AOE Explosive Damage to Destroyable Obstacles
        if (streamer) {
            const obsPoolIdx = streamer.getObstaclePool().nextIndex();
            streamer.getNearbyObstacles(px, pz, radius + 2.0, obsPoolIdx);
            const nearbyObs = streamer.getObstaclePool().getPool(obsPoolIdx);
            const nearObsCount = streamer.getObstaclePool().getCount(obsPoolIdx);
            const weaponId = pool.weaponId[idx];

            for (let i = 0; i < nearObsCount; i++) {
                const obs = nearbyObs[i];
                if (obs && obs.durability !== undefined && obs.durability > 0 && !obs.isMutated) {
                    const dx = obs.position.x - px;
                    const dz = obs.position.z - pz;
                    const distSq = dx * dx + dz * dz;
                    const maxDist = radius + (obs.radius || 2.0);
                    if (distSq < maxDist * maxDist) {
                        const dist = Math.sqrt(distSq);
                        const falloffDmg = damage * (1.0 - Math.min(1.0, dist / maxDist));
                        damageObstacle(this.session, obs, falloffDmg, weaponId);
                    }
                }
            }
        }

        for (let i = 0; i < nearCount; i++) {
            const enemy = nearby[i];
            if (!enemy) continue;
            const eIdx = enemy.poolId | 0;
            if (enemy.deathState === EnemyDeathState.FROZEN) {
                const dx = enemy.mesh.position.x - px;
                const dz = enemy.mesh.position.z - pz;
                const maxDist = radius + (enemy.hitRadius || 0.8);
                if (dx * dx + dz * dz < maxDist * maxDist) {
                    _gibForceDir.set(dx, 2.0, dz).normalize().multiplyScalar(8.0);
                    EnemyManager.shatterFrozenEnemy(enemy, _gibCallbacks, _gibForceDir);
                }
                continue;
            }
            if (enemy.deathState !== EnemyDeathState.ALIVE || enemy.hp <= 0) continue;
            if ((EnemyPoolState.statusFlags[eIdx] & EnemyFlags.DEAD) !== 0) continue;
            const dx = enemy.mesh.position.x - px;
            const dz = enemy.mesh.position.z - pz;
            const distSq = dx * dx + dz * dz;

            const enemyHitRad = enemy.hitRadius || 0.8;
            const maxExplosionDist = radius + enemyHitRad;
            if (distSq < maxExplosionDist * maxExplosionDist) {
                const enemyObj = activeEnemies[eIdx];
                if (enemyObj) {
                    const dist = Math.sqrt(distSq);
                    const forceMag = 15.0 + (1.0 - dist / radius) * 20.0;
                    if (distSq > 0.001) {
                        enemyObj.deathVel.set(dx / dist, 0, dz / dist).multiplyScalar(forceMag);
                    } else {
                        enemyObj.deathVel.set(0, 0, 1).multiplyScalar(forceMag);
                    }
                    enemyObj.deathVel.y = 8.0 + Math.random() * 4.0;

                    // Critical entity stamp for AoE explosive sweeps
                    enemyObj.lastDamageType = pool.weaponId[idx];
                    enemyObj.lastHitWasHighImpact = true;

                    // Flashbang blinds & stuns without lethal damage
                    if (pool.weaponId[idx] === DamageID.FLASHBANG) {
                        enemyObj.stunDuration = Math.max(enemyObj.stunDuration, 3.5);
                        enemyObj.blindDuration = Math.max(enemyObj.blindDuration, 3.5);
                        enemyObj.statusFlags |= (EnemyFlags.STUNNED | EnemyFlags.BLINDED);
                        EnemyPoolState.statusFlags[eIdx] = enemyObj.statusFlags;
                    } else if (pool.weaponId[idx] === DamageID.MOLOTOV) {
                        if ((enemyObj.statusFlags & EnemyFlags.IN_WATER) === 0) {
                            enemyObj.statusFlags |= EnemyFlags.BURNING;
                            enemyObj.burnDuration = Math.max(enemyObj.burnDuration, 5.0);
                            enemyObj.burnSource = DamageID.MOLOTOV;
                            EnemyPoolState.statusFlags[eIdx] = enemyObj.statusFlags;
                        }
                    }

                    // Single authoritative HP decrement via CombatEngine.handleEnemyHit (fixes 2x double damage!)
                    if (damage > 0) {
                        const dmgType = pool.weaponId[idx] === DamageID.MOLOTOV ? DamageType.BURN : DamageType.EXPLOSION;
                        this.session.state.handleEnemyHit(enemyObj, damage, dmgType, pool.weaponId[idx], pool.weaponId[idx] === DamageID.GRENADE);
                    }
                    hitCount++;
                }
            }
        }

        if (hitCount > 0) {
            CareerStatsSystem.recordHit(this.session, pool.weaponId[idx]);
            CareerStatsSystem.recordUniqueEnemiesHitByExplosive(this.session, hitCount);
        }

        // Explosions also hit wildlife & NPCs in blast radius
        if (pool.damage[idx] > 0) {
            WildlifeSystem.hitPoint(this.session, px, pz, radius, pool.damage[idx]);
            NpcSystem.hitPoint(this.session, px, pz, radius, pool.damage[idx]);
        }

        const groundY = this.session.engine.systems.ground
            ? this.session.engine.systems.ground.getGroundHeight(px, pz, this.session, pool.posY[idx])
            : 0;
        _v1.set(px, hitWater ? (this.session.engine.systems.water?.getBuoyancyResult().waterLevel || 0.35) : groundY, pz);

        let noiseType = NoiseType.OTHER;
        if (pool.weaponId[idx] === DamageID.GRENADE) {
            noiseType = NoiseType.GRENADE;
        } else if (pool.weaponId[idx] === DamageID.MOLOTOV) {
            noiseType = NoiseType.MOLOTOV;
        } else if (pool.weaponId[idx] === DamageID.FLASHBANG) {
            noiseType = NoiseType.FLASHBANG;
        }
        if (noiseType !== NoiseType.OTHER) {
            this.session.makeNoise(_v1, noiseType, NOISE_RADIUS[noiseType]);
        }

        if (pool.weaponId[idx] === DamageID.GRENADE) {
            WeaponSounds.playGrenadeDetonate(_v1, hitWater);
            WeaponFX.createGrenadeImpact(_v1, radius, hitWater, this.session);
            if (hitWater && this.session.engine.systems.water) {
                this.session.engine.systems.water.emitSplash(WaterSplashType.EXPLOSION, px, pz, this.session.state.renderTime, 1.15);
            }
        } else if (pool.weaponId[idx] === DamageID.MOLOTOV) {
            WeaponSounds.playMolotovDetonate(_v1, hitWater);
            WeaponFX.createMolotovImpact(_v1, radius, hitWater, this.session);
            if (hitWater && this.session.engine.systems.water) {
                this.session.engine.systems.water.spawnRipple(px, pz, this.session.state.renderTime, 1.3);
                // Sizzle out in water: rising steam cloud + hiss, ZERO fire zone on water!
                audioEngine.playSpatialSound(SoundID.STEAM_HISS, _v1, 0.8, 55);
                this.session.spawnParticle(px, _v1.y + 0.25, pz, FXParticleType.SMOKE, 8, undefined, undefined, 0xddeeff, 1.1);
            } else {
                const fZones = this.session.state.combat.fireZones;
                const fCount = this.session.state.combat.fireZoneCount | 0;
                let slotIdx = fCount;
                if (fCount < fZones.length) {
                    this.session.state.combat.fireZoneCount = (fCount + 1) | 0;
                } else {
                    // Highest priority: recycle the oldest (lowest remaining life) zone so new Molotovs ALWAYS spawn!
                    slotIdx = 0;
                    let minLife = fZones[0].life;
                    for (let k = 1; k < fZones.length; k++) {
                        if (fZones[k].life < minLife) {
                            minLife = fZones[k].life;
                            slotIdx = k;
                        }
                    }
                }
                const fz = fZones[slotIdx];
                fz.x = px; fz.y = groundY; fz.z = pz; fz.radius = radius; fz.life = 8.0;
                fz.damage = damage * 0.2; fz.sourceId = pool.weaponId[idx];
                fz.nextTick = (this.session.state.simTime || 0) + 500;
            }
        } else if (pool.weaponId[idx] === DamageID.FLASHBANG) {
            WeaponSounds.playFlashbangDetonate(_v1, hitWater);
            WeaponFX.createFlashbangImpact(_v1, hitWater, this.session);
            if (hitWater && this.session.engine.systems.water) {
                this.session.engine.systems.water.spawnExplosionRipple(px, pz, this.session.state.renderTime, 1.8);
            } else if (!hitWater && this.session?.state?.player?.position) {
                // Concussive ear-ringing & brief audio muffle if flashbang detonates near the player
                const pPos = this.session.state.player.position;
                const fdx = px - pPos.x;
                const fdz = pz - pPos.z;
                const fDistSq = fdx * fdx + fdz * fdz;
                if (fDistSq < 144.0) { // Within 12m
                    const proximity = 1.0 - Math.sqrt(fDistSq) / 12.0;
                    audioEngine.playSound(SoundID.FLASHBANG_RING, 0.18 + proximity * 0.42);
                    (this.session.state.combat as any).flashbangAudioUntil = (this.session.state.simTime || 0) + Math.round(900 + proximity * 900);
                }
            }
        }
    }

    private processFireZones(delta: number, simTime: number, state: any) {
        let fCount = state.combat.fireZoneCount | 0;
        const ctx = this.session;
        if (fCount === 0) {
            if (this.fireZoneVoiceIdx !== -1) {
                audioEngine.stopVoice(this.fireZoneVoiceIdx, 0.25);
                this.fireZoneVoiceIdx = -1;
            }
            if (ctx?.engine?.scene) {
                WeaponFX.syncFireZonePools(ctx.engine.scene, state.combat.fireZones, 0, state.renderTime || 0);
            }
            return;
        }

        const fireZones = state.combat.fireZones;
        const enemies = EnemyManager.getActiveEnemies();
        let closestDistSq = Infinity;

        for (let i = 0; i < fCount; i++) {
            const fz = fireZones[i];
            fz.life -= delta;

            if (fz.life <= 0) {
                const lastIdx = (fCount - 1) | 0;
                if (i < lastIdx) {
                    const last = fireZones[lastIdx];
                    fz.x = last.x; fz.y = last.y; fz.z = last.z; fz.radius = last.radius;
                    fz.life = last.life; fz.damage = last.damage; fz.sourceId = last.sourceId;
                    fz.nextTick = last.nextTick;
                }
                state.combat.fireZoneCount = lastIdx; fCount = lastIdx; i--;
                continue;
            }

            if (ctx) {
                const pdx = ctx.state.player.position.x - fz.x;
                const pdz = ctx.state.player.position.z - fz.z;
                const dSq = pdx * pdx + pdz * pdz;
                if (dSq < closestDistSq) closestDistSq = dSq;
            }

            _v1.set(fz.x, fz.y || 0, fz.z);
            if (ctx) {
                WeaponFX.updateFireZoneVisuals(_v1, fz.radius, delta, ctx);
            }

            const TICK_INTERVAL_MS = 500;
            if (simTime >= fz.nextTick) {
                fz.nextTick = simTime + TICK_INTERVAL_MS;
                const dmg = fz.damage * (TICK_INTERVAL_MS / 1000);
                const radSq = fz.radius * fz.radius;

                if (ctx) {
                    const pdx = ctx.state.player.position.x - fz.x;
                    const pdz = ctx.state.player.position.z - fz.z;
                    if (pdx * pdx + pdz * pdz <= radSq) {
                        ctx.systems.perkSystem.applyPerk(ctx, StatusEffectID.BURNING, 1500, 1.0);
                        if (ctx.state.callbacks?.handlePlayerHit) {
                            ctx.state.callbacks.handlePlayerHit(dmg, null, DamageType.BURN, fz.sourceId || DamageID.BURN, true, StatusEffectID.BURNING, 1500, 1.0);
                        }
                    }
                }

                if (ctx?.systems.worldStreamer) {
                    const streamer = ctx.systems.worldStreamer;
                    const poolIdx = streamer.getEnemyPool().nextIndex();
                    // Hitbox/Collision fix: Pad query by 5.5m for bosses
                    streamer.getNearbyEnemies(fz.x, fz.z, fz.radius + 5.5, poolIdx);

                    const nearby = streamer.getEnemyPool().getPool(poolIdx);
                    const nearCount = streamer.getEnemyPool().getCount(poolIdx);

                    for (let j = 0; j < nearCount; j++) {
                        const enemy = nearby[j];
                        if (!enemy || enemy.deathState !== EnemyDeathState.ALIVE || enemy.hp <= 0) continue;
                        const jIdx = enemy.poolId | 0;
                        if ((EnemyPoolState.statusFlags[jIdx] & EnemyFlags.DEAD) !== 0) continue;

                        const dx = EnemyPoolState.posX[jIdx] - fz.x;
                        const dz = EnemyPoolState.posZ[jIdx] - fz.z;

                        const enemyHitRad = enemy.hitRadius || 0.8;
                        const maxFireDist = fz.radius + enemyHitRad;
                        if (dx * dx + dz * dz <= maxFireDist * maxFireDist) {
                            const enemyObj = enemies[jIdx];
                            if (enemyObj) {
                                // Only ignite if not standing in water
                                if ((enemyObj.statusFlags & EnemyFlags.IN_WATER) === 0) {
                                    enemyObj.statusFlags = (enemyObj.statusFlags | EnemyFlags.BURNING) | 0;
                                    EnemyPoolState.statusFlags[jIdx] = enemyObj.statusFlags;
                                    enemyObj.burnDuration = Math.max(enemyObj.burnDuration, 5.0);
                                    enemyObj.burnSource = fz.sourceId || DamageID.BURN;
                                }

                                // Entity damage stamp for environment fire zones
                                enemyObj.lastDamageType = fz.sourceId || DamageID.BURN;
                                enemyObj.lastHitWasHighImpact = false;

                                // Single authoritative HP decrement via CombatEngine.handleEnemyHit (fixes 2x double damage!)
                                state.handleEnemyHit(enemyObj, dmg, DamageType.BURN, fz.sourceId, false);
                            }
                        }
                    }
                }
            }
        }

        // Sync highest-priority glowing ground fuel-pool InstancedMesh for ALL active Molotov zones
        if (ctx?.engine?.scene) {
            WeaponFX.syncFireZonePools(ctx.engine.scene, fireZones, fCount, state.renderTime || 0);
        }

        // Spatial burning fire-pool audio loop for active Molotov zones
        if (fCount > 0 && closestDistSq < 1600) {
            if (this.fireZoneVoiceIdx === -1) {
                this.fireZoneVoiceIdx = WeaponSounds.startFireLoop();
            }
            const vol = Math.max(0, 1.0 - Math.sqrt(closestDistSq) / 40.0) * 0.55;
            audioEngine.updateVoiceVolume(this.fireZoneVoiceIdx, vol, 0.1);
        } else if (this.fireZoneVoiceIdx !== -1) {
            audioEngine.stopVoice(this.fireZoneVoiceIdx, 0.25);
            this.fireZoneVoiceIdx = -1;
        }
    }

    static launchBullet(origin: THREE.Vector3, dir: THREE.Vector3, weaponId: WeaponID, damage?: number, life: number = 1.5) {
        const speed = (WEAPONS as any)[weaponId]?.bulletSpeed || 70;
        // Strict 2D horizontal XZ flight for top-down bullets (vy = 0)
        const lenXZ = Math.hypot(dir.x, dir.z);
        const nx = lenXZ > 0.0001 ? dir.x / lenXZ : 0;
        const nz = lenXZ > 0.0001 ? dir.z / lenXZ : 1;
        const vx = nx * speed;
        const vz = nz * speed;

        this.spawnProjectile(origin.x, origin.y, origin.z, vx, 0, vz, life, damage || 10, weaponId, true, false, 0);
    }

    static launchThrowable(origin: THREE.Vector3, target: THREE.Vector3, weaponId: WeaponID, time: number, damage: number) {
        const g = PHYSICS.GRAVITY;
        const vx = (target.x - origin.x) / time;
        const vy = (target.y - origin.y + 0.5 * g * time * time) / time;
        const vz = (target.z - origin.z) / time;

        this.spawnProjectile(origin.x, origin.y, origin.z, vx, vy, vz, time, damage, weaponId, true, true, 1);
    }

    static spawnProjectile(x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, damage: number, weaponId: WeaponID, isPlayer: boolean = true, hasGravity: boolean = false, type: number = 0) {
        if (ProjectilePoolState.activeCount >= MAX_PROJECTILES) return;

        const idx = ProjectilePoolState.activeCount;
        ProjectilePoolState.posX[idx] = x; ProjectilePoolState.posY[idx] = y; ProjectilePoolState.posZ[idx] = z;
        ProjectilePoolState.velX[idx] = vx; ProjectilePoolState.velY[idx] = vy; ProjectilePoolState.velZ[idx] = vz;
        ProjectilePoolState.life[idx] = life; ProjectilePoolState.damage[idx] = damage; ProjectilePoolState.weaponId[idx] = weaponId;
        ProjectilePoolState.isPlayer[idx] = isPlayer ? 1 : 0; ProjectilePoolState.hasGravity[idx] = hasGravity ? 1 : 0;
        ProjectilePoolState.type[idx] = type; ProjectilePoolState.pierceCount[idx] = 0;

        ProjectilePoolState.activeCount++;
    }

    private despawnProjectile(index: number) {
        const pool = ProjectilePoolState; const lastIdx = pool.activeCount - 1;
        if (index < lastIdx) {
            pool.posX[index] = pool.posX[lastIdx]; pool.posY[index] = pool.posY[lastIdx]; pool.posZ[index] = pool.posZ[lastIdx];
            pool.velX[index] = pool.velX[lastIdx]; pool.velY[index] = pool.velY[lastIdx]; pool.velZ[index] = pool.velZ[lastIdx];
            pool.life[index] = pool.life[lastIdx]; pool.damage[index] = pool.damage[lastIdx]; pool.weaponId[index] = pool.weaponId[lastIdx];
            pool.isPlayer[index] = pool.isPlayer[lastIdx]; pool.hasGravity[index] = pool.hasGravity[lastIdx]; pool.type[index] = pool.type[lastIdx];
            pool.pierceCount[index] = pool.pierceCount[lastIdx];
        }
        pool.activeCount--;
    }

    /**
     * High-performance continuous weapon simulation loop.
     * Implements Loop Inversion (Loop-Switch Unrolling) to guarantee perfect 
     * hardware branch prediction and enable V8 TurboFan auto-vectorization.
     */
    private handleContinuousFire(delta: number, time: number) {
        const state = this.session.state;
        if (
            !state.inputState.fire ||
            state.combat.isReloading ||
            state.vehicle.active ||
            state.ui.cinematicActive ||
            state.player.isDodging ||
            (state.combat.statusFlags & PlayerStatusFlags.DEAD) !== 0
        ) return;

        const wepId = state.combat.activeWeapon;
        if (wepId !== WeaponID.FLAMETHROWER && wepId !== WeaponID.ARC_CANNON && wepId !== WeaponID.CRYO_CANNON) return;
        const isUnlimited = !!state.sectorState?.unlimitedAmmo;
        if (!isUnlimited && state.combat.weaponAmmo[wepId] <= 0) return;

        const px = state.player.position.x;
        const pz = state.player.position.z;

        const aimX = state.player.aimDirection.x;
        const aimZ = state.player.aimDirection.y;

        const baseRange = wepId === WeaponID.FLAMETHROWER ? 10 : (wepId === WeaponID.CRYO_CANNON ? 12 : 14);
        const range = baseRange * (state.player.statsBuffer[StatID.MULTIPLIER_RANGE] || 1.0);
        const rangeSq = range * range;
        const damage = (wepId === WeaponID.FLAMETHROWER ? 0.8 : (wepId === WeaponID.CRYO_CANNON ? 0.9 : 1.2)) * (60 * delta);

        const enemies = EnemyManager.getActiveEnemies();
        const activeCount = EnemyPoolState.activeCount;
        let anyHit = false;

        // Damage Destroyable Obstacles from continuous fire
        const streamer = this.session.systems.worldStreamer;
        if (streamer) {
            const obsPoolIdx = streamer.getObstaclePool().nextIndex();
            streamer.getNearbyObstacles(px, pz, range + 2.0, obsPoolIdx);
            const obstacles = streamer.getObstaclePool().getPool(obsPoolIdx);
            const obsCount = streamer.getObstaclePool().getCount(obsPoolIdx);

            for (let i = 0; i < obsCount; i++) {
                const obs = obstacles[i];
                if (obs && obs.durability !== undefined && obs.durability > 0 && !obs.isMutated) {
                    const ex = obs.position.x - px;
                    const ez = obs.position.z - pz;
                    const dSq = ex * ex + ez * ez;
                    const combinedRange = range + (obs.radius || 2.0);
                    if (dSq > combinedRange * combinedRange) continue;

                    const dot = ex * aimX + ez * aimZ;
                    if (dot <= 0) continue;

                    let hit = false;
                    if (wepId === WeaponID.FLAMETHROWER || wepId === WeaponID.CRYO_CANNON) {
                        const cosHalfAngle = COMBAT.FLAMETHROWER_CONE_COS;
                        const invDist = 1.0 / Math.sqrt(dSq);
                        if ((ex * invDist * aimX + ez * invDist * aimZ) > cosHalfAngle) {
                            hit = true;
                        }
                    } else { // ARC_CANNON
                        const beamWidth = 1.2;
                        const cross = ex * aimZ - ez * aimX;
                        if (Math.abs(cross) < beamWidth + (obs.radius || 2.0)) {
                            hit = true;
                        }
                    }

                    if (hit) {
                        anyHit = true;
                        damageObstacle(this.session, obs, damage, wepId);
                    }
                }
            }
        }

        // --- PIPELINE DISPATCHER JUMP TABLE (LOOP INVERSION) ---
        switch (wepId) {
            case WeaponID.FLAMETHROWER: {
                const cosHalfAngle = COMBAT.FLAMETHROWER_CONE_COS;

                _v1.set(aimX, 0, aimZ).normalize(); // Direction
                _v2.copy(state.player.position);
                _v2.y += 1.4; // Muzzle height alignment
                WeaponFX.drawFlames(this.session.engine.scene, _v2, _v1, range);

                for (let i = 0; i < activeCount; i++) {
                    const target = enemies[i];
                    if (!target || target.deathState !== EnemyDeathState.ALIVE || target.hp <= 0) continue;
                    if (((EnemyPoolState.statusFlags[i] | 0) & EnemyFlags.DEAD) !== 0) continue;

                    const ex = EnemyPoolState.posX[i] - px;
                    const ez = EnemyPoolState.posZ[i] - pz;
                    const dSq = ex * ex + ez * ez;
                    if (dSq > rangeSq) continue;

                    const dot = ex * aimX + ez * aimZ;
                    if (dot <= 0) continue;

                    // Compute clean 2D cone dot product
                    const invDist = 1.0 / Math.sqrt(dSq);
                    if ((ex * invDist * aimX + ez * invDist * aimZ) > cosHalfAngle) {
                        anyHit = true;

                        // Explicit entity combat stamping
                        target.lastDamageType = wepId;
                        target.lastHitWasHighImpact = false;

                        // Single authoritative HP decrement via CombatEngine.handleEnemyHit (fixes 2x double damage!)
                        const killed = state.handleEnemyHit(target, damage, DamageType.BURN, wepId as unknown as DamageID, false);

                        if (killed) {
                            state.metrics.hitStopTime = Math.max(state.metrics.hitStopTime || 0, 35) | 0;
                        } else if ((target.statusFlags & EnemyFlags.IN_WATER) === 0) {
                            // Apply burning status bitmask & finite burn duration (4.5s)
                            target.statusFlags = (target.statusFlags | EnemyFlags.BURNING) | 0;
                            EnemyPoolState.statusFlags[i] = target.statusFlags;
                            target.burnDuration = Math.max(target.burnDuration, 4.5);
                            target.burnSource = wepId;

                            if (Math.random() < 0.3) {
                                _v4.set(EnemyPoolState.posX[i], 1.0, EnemyPoolState.posZ[i]);
                                WeaponFX.updateFireZoneVisuals(_v4, 0.5, delta, this.session);
                            }
                        }

                        // Strict no-blood rule: Flamethrower spawns fire/sparks only — ZERO blood splatter or blood puddles!
                        if (Math.random() > 0.72) {
                            this.session.spawnParticle(EnemyPoolState.posX[i], 1.1, EnemyPoolState.posZ[i], FXParticleType.ENEMY_EFFECT_FLAME, 2);
                        }
                    }
                }
                break;
            }

            case WeaponID.CRYO_CANNON: {
                const cosHalfAngle = COMBAT.FLAMETHROWER_CONE_COS - 0.02;

                _v1.set(aimX, 0, aimZ).normalize();
                _v2.copy(state.player.position);
                _v2.y += 1.4;
                WeaponFX.drawCryoStream(this.session.engine.scene, _v2, _v1, range);
                // Extra swirling snow puffs directly inside the cryo jet
                if (Math.random() < 0.45) {
                    const distSnow = 1.5 + Math.random() * (range * 0.72);
                    const spreadSnow = (Math.random() - 0.5) * 1.4;
                    this.session.spawnParticle(
                        px + aimX * distSnow - aimZ * spreadSnow,
                        1.05 + (Math.random() - 0.5) * 0.5,
                        pz + aimZ * distSnow + aimX * spreadSnow,
                        FXParticleType.SNOW_PUFF, 1, undefined, undefined, 0xe8f9ff, 0.55 + Math.random() * 0.35
                    );
                }

                // Also hits wildlife & NPCs inside the frost cone
                WildlifeSystem.hitPoint(this.session, px + aimX * (range * 0.45), pz + aimZ * (range * 0.45), 2.2, damage);
                NpcSystem.hitPoint(this.session, px + aimX * (range * 0.45), pz + aimZ * (range * 0.45), 2.2, damage);

                for (let i = 0; i < activeCount; i++) {
                    const target = enemies[i];
                    if (!target || target.deathState !== EnemyDeathState.ALIVE || target.hp <= 0) continue;
                    if (((EnemyPoolState.statusFlags[i] | 0) & EnemyFlags.DEAD) !== 0) continue;

                    const ex = EnemyPoolState.posX[i] - px;
                    const ez = EnemyPoolState.posZ[i] - pz;
                    const dSq = ex * ex + ez * ez;
                    if (dSq > rangeSq) continue;

                    const dot = ex * aimX + ez * aimZ;
                    if (dot <= 0) continue;

                    const invDist = 1.0 / Math.sqrt(dSq);
                    if ((ex * invDist * aimX + ez * invDist * aimZ) > cosHalfAngle) {
                        anyHit = true;

                        const alreadyChilled = (target.statusFlags & EnemyFlags.SLOWED) !== 0;
                        const finalDmg = alreadyChilled ? damage * 1.35 : damage;

                        target.lastDamageType = wepId;
                        target.lastHitWasHighImpact = false;

                        const killed = state.handleEnemyHit(target, finalDmg, DamageType.FROST, wepId as unknown as DamageID, false);

                        if (killed) {
                            // Freeze solid in place inside glossy transparent ice (shoot the frozen statue to shatter it!)
                            state.metrics.hitStopTime = Math.max(state.metrics.hitStopTime || 0, 25) | 0;
                            this.session.spawnParticle(EnemyPoolState.posX[i], 0.9, EnemyPoolState.posZ[i], FXParticleType.SNOW_PUFF, 6, undefined, undefined, 0xd8f6ff, 1.0);
                            this.session.spawnParticle(EnemyPoolState.posX[i], 0.15, EnemyPoolState.posZ[i], FXParticleType.FROST_NOVA, 1, undefined, undefined, 0x88f0ff, 1.8);
                        } else {
                            // Chill, turn icy-bluish (FROSTED) & slow enemy heavily (and extinguish burning!)
                            target.statusFlags = ((target.statusFlags | EnemyFlags.SLOWED | EnemyFlags.FROSTED) & ~EnemyFlags.BURNING) | 0;
                            EnemyPoolState.statusFlags[i] = target.statusFlags;
                            target.slowDuration = Math.max(target.slowDuration, 4.0);
                            target.burnDuration = 0;

                            // Frost & snow puffs clinging to chilled zombie
                            if (Math.random() > 0.68) {
                                this.session.spawnParticle(EnemyPoolState.posX[i], 1.0, EnemyPoolState.posZ[i], FXParticleType.SNOW_PUFF, 2, undefined, undefined, 0xbaf2ff, 0.65);
                            }
                        }
                    }
                }
                break;
            }

            case WeaponID.ARC_CANNON: {
                const beamWidth = 1.2;
                const water = this.session.engine.systems.water;
                const renderTime = this.session.state.renderTime;

                for (let i = 0; i < activeCount; i++) {
                    const target = enemies[i];
                    if (!target || target.deathState !== EnemyDeathState.ALIVE || target.hp <= 0) continue;
                    if (((EnemyPoolState.statusFlags[i] | 0) & EnemyFlags.DEAD) !== 0) continue;

                    const ex = EnemyPoolState.posX[i] - px;
                    const ez = EnemyPoolState.posZ[i] - pz;
                    const dSq = ex * ex + ez * ez;
                    if (dSq > rangeSq) continue;

                    const dot = ex * aimX + ez * aimZ;
                    if (dot <= 0) continue;

                    // Compute straight 2D cross product proxy for high-speed linear beam tracking
                    const cross = ex * aimZ - ez * aimX;
                    if (Math.abs(cross) < beamWidth) {
                        anyHit = true;
                        const targetInWater = (target.statusFlags & EnemyFlags.IN_WATER) !== 0;
                        const isBossTarget = (target.statusFlags & EnemyFlags.BOSS) !== 0;
                        target.stunDuration = Math.max(target.stunDuration, targetInWater ? 0.75 : 0.5);

                        // Explicit entity combat stamping
                        target.lastDamageType = wepId;
                        target.lastHitWasHighImpact = targetInWater;

                        // Single authoritative HP decrement via CombatEngine.handleEnemyHit (1.75x water electric bonus applied centrally!)
                        const killedPrimary = state.handleEnemyHit(target, damage, DamageType.ELECTRIC, wepId as unknown as DamageID, targetInWater);

                        // Crackling electric arcs around target & across water surface when electrified in water!
                        if (targetInWater) {
                            WeaponFX.drawWaterArcBurst(this.session.engine.scene, target.mesh.position, isBossTarget ? 3.5 : 2.1, 0.35);
                            if (water) {
                                water.emitSplash(WaterSplashType.ELECTRIC_ARC, target.mesh.position.x, target.mesh.position.z, renderTime, isBossTarget ? 1.5 : 1.0);
                            }
                        }

                        // --- NESTED ARC CHAINING PIPELINE (Extended water conductivity: 13m & up to 6 hops!) ---
                        const maxChainHops = targetInWater ? 6 : 4;
                        let chainCount = 0;
                        _v3.copy(target.mesh.position);

                        for (let j = 0; j < activeCount && chainCount < maxChainHops; j++) {
                            if ((i | 0) === (j | 0)) continue;
                            const chainTarget = enemies[j];
                            if (!chainTarget || chainTarget.deathState !== EnemyDeathState.ALIVE || chainTarget.hp <= 0) continue;
                            if (((EnemyPoolState.statusFlags[j] | 0) & EnemyFlags.DEAD) !== 0) continue;

                            const chainInWater = (chainTarget.statusFlags & EnemyFlags.IN_WATER) !== 0;
                            const chainRangeSq = (targetInWater || chainInWater) ? 169 : 64; // 13m in water vs 8m on dry land

                            const cx = EnemyPoolState.posX[j] - EnemyPoolState.posX[i];
                            const cz = EnemyPoolState.posZ[j] - EnemyPoolState.posZ[i];
                            const cDistSq = cx * cx + cz * cz;

                            if (cDistSq < chainRangeSq) {
                                chainTarget.stunDuration = Math.max(chainTarget.stunDuration, chainInWater ? 0.75 : 0.5);

                                // Stamp chained sub-targets safely
                                chainTarget.lastDamageType = wepId;
                                chainTarget.lastHitWasHighImpact = chainInWater;

                                state.handleEnemyHit(chainTarget, damage * 0.7, DamageType.ELECTRIC, wepId as unknown as DamageID, chainInWater);
                                WeaponFX.drawArcLightning(this.session.engine.scene, _v3, chainTarget.mesh.position, false);
                                if (chainInWater) {
                                    const isChainBoss = (chainTarget.statusFlags & EnemyFlags.BOSS) !== 0;
                                    WeaponFX.drawWaterArcBurst(this.session.engine.scene, chainTarget.mesh.position, isChainBoss ? 3.2 : 1.9, 0.35);
                                    if (water) {
                                        water.emitSplash(WaterSplashType.ELECTRIC_ARC, chainTarget.mesh.position.x, chainTarget.mesh.position.z, renderTime, 0.9);
                                    }
                                }
                                if (chainCount === 0) WeaponSounds.playArcChainZap(chainTarget.mesh.position);
                                _v3.copy(chainTarget.mesh.position);
                                chainCount++;
                            }
                        }
                        // Render the primary authoritative connection beam
                        WeaponFX.drawArcLightning(this.session.engine.scene, state.player.position, target.mesh.position, true);

                        if (killedPrimary) {
                            state.metrics.hitStopTime = Math.max(state.metrics.hitStopTime || 0, 35) | 0;
                        }

                        // Strict no-blood rule: Arc Cannon spawns cyan electric sparks/flash only — ZERO blood splatter or blood puddles!
                        if (targetInWater || Math.random() > 0.65) {
                            this.session.spawnParticle(EnemyPoolState.posX[i], 1.2, EnemyPoolState.posZ[i], FXParticleType.SPARK, targetInWater ? 5 : 3, undefined, undefined, 0x55eeff, 0.95);
                            this.session.spawnParticle(EnemyPoolState.posX[i], 1.2, EnemyPoolState.posZ[i], FXParticleType.ELECTRIC_FLASH, 1, undefined, undefined, 0x77ffff, targetInWater ? 1.1 : 0.8);
                        }
                    }
                }

                // --- IDEAL FALLBACK BEAM BRANCH ---
                if (!anyHit) {
                    // Project clean linear cosmetic bolt when firing into empty environments
                    _v1.set(aimX, 0, aimZ).normalize().multiplyScalar(range).add(state.player.position);
                    _v1.y = state.player.position.y + 1.4; // Target shoulder height alignment

                    _v2.copy(state.player.position);
                    _v2.y += 1.4; // Origin barrel-tip height alignment

                    WeaponFX.drawArcLightning(this.session.engine.scene, _v2, _v1, false);
                }
                break;
            }
        }

        // Global accuracy tracking notification
        if (anyHit) {
            CareerStatsSystem.recordHit(this.session, wepId as unknown as DamageID);
        }
    }

    static clear(scene?: THREE.Scene, projectiles?: any[], fireZones?: any[]) {
        ProjectilePoolState.activeCount = 0;
        clearObstacleFlashes();
        clearDestructibleDebris();
        WeaponFX.clear();
    }

    clear() {
        ProjectilePoolState.activeCount = 0;
        clearObstacleFlashes();
        clearDestructibleDebris();
        WeaponFX.clear();
        this.lastShotgunHitTime = -1;
        _gibSession = null;
        if (this.session?.state?.combat) {
            this.session.state.combat.fireZoneCount = 0;
            (this.session.state.combat as any).flashbangAudioUntil = 0;
        }
        if (this.fireZoneVoiceIdx !== -1) {
            audioEngine.stopVoice(this.fireZoneVoiceIdx, 0.12);
            this.fireZoneVoiceIdx = -1;
        }
        if (this.renderer) this.renderer.clear();
    }

    reAttach(newScene: THREE.Scene) {
        if (this.renderer) this.renderer.reAttach(newScene);
        WeaponFX.reAttach(newScene);
    }
}