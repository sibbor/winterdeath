import * as THREE from 'three';
import * as BufferGeometryUtils from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { SystemID } from '../../systems/System';
import { MATERIALS } from '../../utils/assets';
import { KMH_TO_MS, AI_LOD } from '../../content/constants';
import { EnemyPoolState, ENEMY_POOL_SIZE } from '../../core/pools/EnemyPool';
import { Enemy, AIState, EnemyEffectType, EnemyDeathState, EnemyType, ENEMY_MAX_HP, ENEMY_BASE_SPEED, ENEMY_XP, ENEMY_COLOR, ENEMY_SCALE, ENEMY_WIDTH_SCALE, ENEMY_BODY_MASS, ENEMY_BODY_WEIGHT, EnemyFlags, NoiseType, EnemyDeathDecal, EnemyGrowlType } from '../../entities/enemies/EnemyTypes';
import { COLORS, ENEMY_COLORS } from '../../utils/ui/ColorUtils';
import { AbilityID, DamageID, DamageType, EnemyAttackType } from '../../entities/player/CombatTypes';
import { StatusEffectID } from '../../types/StatusEffects';
import { ZOMBIE_TYPES } from '../../content/enemies/zombies';
import { BOSSES } from '../../content/enemies/bosses';
import { EnemySpawner } from './EnemySpawner';
import { EnemyAI } from './EnemyAI';
import { EnemyAttackHandler } from './EnemyAttackHandler';
import { EnemyDeathAnimator, EnemyDeathPoseParams } from './EnemyDeathAnimator';
import { RagdollPhysics } from '../../utils/physics/RagdollPhysics';
import { RuntimeStressHarness } from '../../utils/debug/RuntimeStressHarness';
import { MaterialType } from '../../content/environment';
import { GamePlaySounds, EnemySounds } from '../../utils/audio/AudioLib';
import { audioEngine } from '../../utils/audio/AudioEngine';
import { ZombieRenderer } from '../../core/renderers/ZombieRenderer';
import { CorpseRenderer } from '../../core/renderers/CorpseRenderer';
import { AshRenderer } from '../../core/renderers/AshRenderer';
import { FXParticleType, FXDecalType } from '../../types/FXTypes';
import { FXSystem } from '../../systems/FXSystem';
import { SoundID } from '../../utils/audio/AudioTypes';
import { GameSessionLogic } from '../../game/session/GameSessionLogic';
import { CareerStatsSystem } from '../../systems/CareerStatsSystem';
import { GameSessionState } from '../../game/session/GameSessionState';
import { PlayerStatusFlags } from '../../types/CareerStats';
import { WorldStreamer, ENEMY_BUCKET_CAPACITY } from '../../core/world/WorldStreamer';
import { ChunkManager } from '../../core/world/ChunkManager';
import { SectorBuildContext, SectorUpdateContext, BossID } from '../../game/session/SectorTypes';
import { SPATIAL_CONFIG } from '../../config/SpatialConfig';
import { SectorSystem } from '../../systems/SectorSystem';
import { LootSystem } from '../../systems/LootSystem';
import { _buoyancyResult } from '../../systems/WaterSystem';
import { ABILITIES } from '../../content/abilities';

// --- SHARED GLOSSY TRANSPARENT ICE SHELL FOR FROZEN ZOMBIES (Zero-GC, created once) ---
let _frozenIceShellGeo: THREE.BufferGeometry | null = null;
let _frozenIceShellMat: THREE.MeshStandardMaterial | null = null;

function getFrozenIceShellAssets(): { geo: THREE.BufferGeometry; mat: THREE.MeshStandardMaterial } {
    if (!_frozenIceShellGeo) {
        // Sculpted jagged crystalline ice block encasing the frozen zombie cleanly
        const mainPrism = new THREE.CylinderGeometry(0.46, 0.68, 2.25, 7, 1);
        mainPrism.translate(0, 1.12, 0);
        const cap = new THREE.ConeGeometry(0.46, 0.42, 7);
        cap.translate(0, 2.45, 0);
        const shardL = new THREE.ConeGeometry(0.28, 1.25, 5);
        shardL.rotateZ(0.28);
        shardL.translate(-0.46, 0.65, 0.14);
        const shardR = new THREE.ConeGeometry(0.25, 1.05, 5);
        shardR.rotateZ(-0.26);
        shardR.rotateX(0.18);
        shardR.translate(0.44, 0.58, -0.12);
        const parts = [mainPrism, cap, shardL, shardR].map(g => {
            const ni = g.index ? g.toNonIndexed() : g;
            if (ni.attributes.uv) ni.deleteAttribute('uv');
            ni.computeVertexNormals();
            return ni;
        });
        _frozenIceShellGeo = BufferGeometryUtils.mergeGeometries(parts, false) || parts[0];
        _frozenIceShellGeo.userData.isSharedAsset = true;
        for (let i = 0; i < parts.length; i++) {
            if (parts[i] !== _frozenIceShellGeo) parts[i].dispose();
        }
    }
    if (!_frozenIceShellMat) {
        _frozenIceShellMat = new THREE.MeshStandardMaterial({
            color: 0xb8f0ff,
            emissive: 0x1e6b8f,
            emissiveIntensity: 0.36,
            roughness: 0.05,
            metalness: 0.24,
            transparent: true,
            opacity: 0.42,
            flatShading: true,
            depthWrite: false
        });
        _frozenIceShellMat.userData.isSharedAsset = true;
    }
    return { geo: _frozenIceShellGeo, mat: _frozenIceShellMat };
}

function removeFrozenIceShell(enemy: Enemy) {
    const shell = enemy.mesh?.userData?._iceShell as THREE.Mesh | undefined;
    if (shell) {
        if (shell.parent) shell.parent.remove(shell);
        enemy.mesh.userData._iceShell = undefined;
    }
}

export type { Enemy };

// --- PERFORMANCE SCRATCHPADS (Zero-GC) ---
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _v4 = new THREE.Vector3();
const _camDir = new THREE.Vector3();
const _up = new THREE.Vector3(0, 5, 0);
const _axisX = new THREE.Vector3(1, 0, 0);
const _axisY = new THREE.Vector3(0, 1, 0);
const _axisZ = new THREE.Vector3(0, 0, 1);
const _qHeading = new THREE.Quaternion();
const _qPitch = new THREE.Quaternion();
const _qRoll = new THREE.Quaternion();

const _deathPoseScratch: EnemyDeathPoseParams = {
    mesh: null as any,
    deathState: EnemyDeathState.ALIVE,
    ageMs: 0,
    deathStartMs: 0,
    renderTimeMs: 0,
    delta: 0.016,
    seed: 0,
    baseY: 0,
    floorY: 0,
    waterLevelY: 0,
    scale: 1,
    isBoss: false,
    fallForward: true,
    headingYaw: 0,
    rig: null,
    scene: null,
    spawnParticle: null,
    externalBallistics: true,
    anchorX: 0,
    anchorZ: 0,
};

const _whiteColor = new THREE.Color(COLORS.WHITE.num);
const _blackColor = new THREE.Color(0x111111);
const _cyanColor = new THREE.Color(COLORS.ELECTRIC_FLASH.num);
const _color = new THREE.Color();

const _syncList: Enemy[] = [];
// CONTIGUOUS POOL: activeEnemies[0...activeCount-1] are active.
const activeEnemies: Enemy[] = new Array(ENEMY_POOL_SIZE);
const inactiveEnemies: Enemy[] = [];
let activeCount = 0;
let _corpseShadowsEnabled = true;

const EMPTY_ATTACKS: any[] = [];

// Shared iterative stack to avoid recursive stack frames and closures
const _traverseStack: THREE.Object3D[] = [];

let zombieRenderer: ZombieRenderer | null = null;
let corpseRenderer: CorpseRenderer | null = null;
let ashRenderer: AshRenderer | null = null;

let _currentSession: GameSessionLogic | null = null;
let _currentStreamer: WorldStreamer | null = null;
let _frameCount = 0;

// --- STATIC CALLBACK WRAPPERS (Zero-GC) ---
const _queryEnemies = (pos: THREE.Vector3, rad: number, outPoolIdx: number) => {
    if (_currentStreamer) _currentStreamer.getNearbyEnemies(pos.x, pos.z, rad, outPoolIdx);
};

// --- FLAT CHILD MESH CACHING PIPELINE ---
function cacheEnemyChildMeshes(enemy: Enemy) {
    enemy.childMeshes = [];
    _traverseStack.length = 0;
    _traverseStack.push(enemy.mesh);

    while (_traverseStack.length > 0) {
        const obj = _traverseStack.pop()!;
        if (obj instanceof THREE.Mesh) {
            enemy.childMeshes.push(obj);
        }
        if (obj.children) {
            for (let i = 0; i < obj.children.length; i++) {
                _traverseStack.push(obj.children[i]);
            }
        }
    }
}

// --- ZERO-GC MATERIAL HELPERS (Bypasses recursive .traverse() entirely) ---
function applyElectrifiedGlow(enemy: Enemy, colorObj: THREE.Color, intensity: number) {
    if (!enemy.childMeshes) {
        cacheEnemyChildMeshes(enemy);
    }
    const meshes = enemy.childMeshes!;
    for (let i = 0; i < meshes.length; i++) {
        const mesh = meshes[i];
        if (mesh.material) {
            const mat = mesh.material as any;
            if (mat.emissive) {
                mat.emissive.copy(colorObj);
                mat.emissiveIntensity = intensity;
            }
            if (mat.color) {
                mat.color.copy(colorObj);
            }
        }
    }
}

// Emissive reset helper
function resetMaterialEmissive(enemy: Enemy) {
    if (!enemy.childMeshes) {
        cacheEnemyChildMeshes(enemy);
    }
    const meshes = enemy.childMeshes!;
    for (let i = 0; i < meshes.length; i++) {
        const mesh = meshes[i];
        if (mesh.material) {
            const mat = mesh.material as any;
            if (mat.emissive) {
                mat.emissive.setHex(0x000000);
                mat.emissiveIntensity = 0;
            }
        }
    }
}

// Base color modifier
function setBaseColor(enemy: Enemy, colorObj: THREE.Color) {
    if (!enemy.childMeshes) {
        cacheEnemyChildMeshes(enemy);
    }
    const meshes = enemy.childMeshes!;
    for (let i = 0; i < meshes.length; i++) {
        const mesh = meshes[i];
        if (mesh.material) {
            const mat = mesh.material as any;
            if (mat.color) {
                mat.color.copy(colorObj);
            }
        }
    }
}

// --- REUSABLE UPDATE CALLBACKS (100% Zero-GC) --- 
export interface AIContext {
    session: GameSessionLogic | null;
    spawnParticle: ((x: number, y: number, z: number, type: FXParticleType, count: number, mesh?: THREE.Object3D, vel?: THREE.Vector3, color?: number, scale?: number, life?: number, weight?: number) => void) | null;
    spawnDecal: ((x: number, z: number, s: number, mat: THREE.Material, type?: FXDecalType) => void) | null;
    handleEnemyHit: ((enemy: Enemy, amount: number, damageType: DamageType, damageSource: DamageID, isHighImpact?: boolean) => boolean) | null;
    onEffectTick: ((enemy: Enemy, type: EnemyEffectType) => void) | null;
    playSound: (id: SoundID) => void;
    setBubble: ((text: string, duration: number) => void) | null;
    queryEnemies: ((pos: THREE.Vector3, radius: number, outPoolIdx: number) => void) | null;
    handlePlayerHit: (damage: number, attacker: any, damageType: DamageType, damageSource: DamageID, isDoT?: boolean, effectType?: StatusEffectID, duration?: number, intensity?: number, specificAttackType?: EnemyAttackType) => boolean;
    _realHandlePlayerHit: ((damage: number, attacker: any, damageType: DamageType, damageSource: DamageID, isDoT?: boolean, effectType?: StatusEffectID, duration?: number, intensity?: number, specificAttackType?: EnemyAttackType) => boolean) | null;
}

const _aiContext: AIContext = {
    session: null,
    spawnParticle: null,
    spawnDecal: null,
    handleEnemyHit: null,
    onEffectTick: null,
    playSound: (id: SoundID) => audioEngine.playSound(id),
    setBubble: null,
    queryEnemies: _queryEnemies,

    handlePlayerHit: (damage: number, attacker: any, damageType: DamageType, damageSource: DamageID, isDoT?: boolean, effectType?: StatusEffectID, duration?: number, intensity?: number, specificAttackType?: EnemyAttackType) => {
        if (_aiContext._realHandlePlayerHit) {
            return _aiContext._realHandlePlayerHit(damage, attacker, damageType, damageSource, isDoT, effectType, duration, intensity, specificAttackType);
        }
        return false;
    },
    _realHandlePlayerHit: null
};

export const EnemyManager = {
    systemId: SystemID.ENEMY_MANAGER,
    id: 'enemy_manager',
    enabled: true,
    persistent: false, // Must be false to prevent leaking into the Camp

    setCorpseShadows: (enabled: boolean) => {
        _corpseShadowsEnabled = enabled;
        if (corpseRenderer) {
            corpseRenderer.setCastShadow(enabled);
        }
    },

    init: (session: GameSessionLogic, initialPoolSize: number = ENEMY_POOL_SIZE) => {
        _currentSession = session;
        if (session?.engine?.settings?.corpseShadows !== undefined) {
            _corpseShadowsEnabled = session.engine.settings.corpseShadows !== false;
        }
        const scene = session.engine.scene;
        if (!zombieRenderer) zombieRenderer = new ZombieRenderer(scene);
        else zombieRenderer.reAttach(scene);

        if (!corpseRenderer) {
            corpseRenderer = new CorpseRenderer(scene);
            corpseRenderer.setCastShadow(_corpseShadowsEnabled);
        } else {
            corpseRenderer.reAttach(scene);
            corpseRenderer.setCastShadow(_corpseShadowsEnabled);
        }

        if (!ashRenderer) ashRenderer = new AshRenderer(scene);
        else ashRenderer.reAttach(scene);

        activeCount = 0;
        inactiveEnemies.length = 0;
        _frameCount = 0;
        EnemyPoolState.activeCount = 0;

        // Contiguous Pool Warmup (bounded to initialPoolSize so boot stays instant while ENEMY_POOL_SIZE allows Playground stress tests!)
        const warmupCount = Math.min(initialPoolSize, ENEMY_POOL_SIZE);
        const dummyScene = new THREE.Scene();
        const dummyPos = new THREE.Vector3();
        for (let i = 0; i < warmupCount; i++) {
            const enemy = EnemySpawner.spawn(dummyScene, dummyPos, EnemyType.WALKER, undefined, false, true);
            if (enemy) {
                enemy.mesh.visible = false;
                enemy.mesh.removeFromParent();
                enemy.poolId = i;
                enemy.currentChunkKey = -1;
                enemy.bucketIndex = -1;
                enemy._sqf = 0;
                inactiveEnemies.push(enemy);
            }
        }
    },

    reAttach: (scene: THREE.Scene) => {
        if (zombieRenderer) zombieRenderer.reAttach(scene);
        if (corpseRenderer) corpseRenderer.reAttach(scene);
        if (ashRenderer) ashRenderer.reAttach(scene);

        // VINTERDÖD FIX: Ensure all active enemies' visual meshes are migrated to the new scene
        // Prevents "invisible enemies" hits when transitioning sectors without recycling.
        for (let i = 0; i < activeCount; i++) {
            const enemy = activeEnemies[i];
            if (enemy && enemy.mesh && enemy.mesh.parent !== scene) {
                scene.add(enemy.mesh);
            }
        }
    },

    update: (
        session: GameSessionLogic,
        delta: number,
        simTime: number,
        renderTime: number
    ) => {
        // Lifecycle Guard - Prevent AI updates during sector transitions or in the Camp
        const streamer = session.systems.worldStreamer;
        if (!session || !session.state || !streamer) return;

        // Animate erupting world boss FX (e.g. Gårdsherren's ice spikes)
        EnemyAttackHandler.updateWorldFX(delta);

        // VINTERDÖD HARDENING: Prevent invisible enemies/corpses/ash piles after respawnPlayer() calls EnemyManager.clear()!
        const sceneForRenderers = session.engine.scene;
        if (sceneForRenderers) {
            if (!zombieRenderer) zombieRenderer = new ZombieRenderer(sceneForRenderers);
            if (!corpseRenderer) {
                corpseRenderer = new CorpseRenderer(sceneForRenderers);
                corpseRenderer.setCastShadow(_corpseShadowsEnabled);
            }
            if (!ashRenderer) ashRenderer = new AshRenderer(sceneForRenderers);
        }

        const state = session.state;

        const playerPos = state.player.position;
        const pX = playerPos.x;
        const pZ = playerPos.z;

        const isDead = (state.combat.statusFlags & PlayerStatusFlags.DEAD) !== 0;
        const playerStatusFlags = state.combat.statusFlags;
        const water = session.engine.systems.water;
        const ground = session.engine.systems.ground;
        const enemySystem = session.systems.enemySystem as any;
        const handlePlayerHit = enemySystem?.callbacks?.handlePlayerHit || state.callbacks?.handlePlayerHit;
        const spawnParticle = enemySystem?.callbacks?.spawnParticle || state.callbacks?.spawnParticle || session.callbacks?.spawnParticle;
        const spawnDecal = enemySystem?.callbacks?.spawnDecal || state.callbacks?.spawnDecal || session.callbacks?.spawnDecal;
        const handleEnemyHit = state.handleEnemyHit;

        _frameCount++;
        _syncList.length = 0;

        _aiContext.session = session;
        _aiContext._realHandlePlayerHit = handlePlayerHit;
        _aiContext.spawnParticle = spawnParticle;
        _aiContext.spawnDecal = spawnDecal;
        _aiContext.handleEnemyHit = handleEnemyHit;
        _currentStreamer = streamer;

        const globalTimeScale = state?.metrics?.globalTimeScale ?? 1.0;
        const scaledDelta = delta * globalTimeScale;

        const camera = session.engine.camera;
        const cameraPos = camera.threeCamera.position;
        const cameraDir = _camDir.set(0, 0, -1).applyQuaternion(camera.threeCamera.quaternion);

        // --- CONTIGUOUS POOL UPDATE ---
        for (let i = 0; i < activeCount; i++) {
            const enemy = activeEnemies[i];
            if (!enemy) continue;

            // --- 1. SPATIAL GATING (Zero-GC) ---
            const dx = enemy.mesh.position.x - pX;
            const dz = enemy.mesh.position.z - pZ;
            const distSq = dx * dx + dz * dz;

            const isDying = enemy.deathState !== EnemyDeathState.ALIVE && enemy.deathState !== EnemyDeathState.DEAD;

            let updateFrequency = 0;
            const AI_CORE_RADIUS_SQ = AI_LOD.CORE_RADIUS_SQ;
            const AI_THROTTLED_RADIUS_SQ = AI_LOD.THROTTLED_RADIUS_SQ;

            if (isDying || distSq < AI_CORE_RADIUS_SQ) {
                updateFrequency = 1;
            } else if (distSq < AI_THROTTLED_RADIUS_SQ) {
                updateFrequency = 6;
            }

            const shouldUpdate = updateFrequency > 0 && (_frameCount % updateFrequency === 0);

            if (shouldUpdate) {
                // --- VINTERDÖD STABILIZATION: Sync SoA -> Object ---
                // This allows TriggerSystem/ProjectileSystem to inject flags/damage directly into SoA
                enemy.statusFlags |= EnemyPoolState.statusFlags[i];
                if (EnemyPoolState.hp[i] < enemy.hp) enemy.hp = EnemyPoolState.hp[i];

                // --- 2. LOGIC UPDATE ---
                if (enemy.deathState === EnemyDeathState.ALIVE) {
                    EnemyAI.updateEnemy(enemy, playerPos, playerStatusFlags, streamer as any, isDead, _aiContext, water, ground, session, scaledDelta * updateFrequency, simTime, renderTime);

                    // Instant visceral gib/explosion detonation on the exact killing tick (zero 1-tick delay!)
                    const postDeathState = enemy.deathState as EnemyDeathState;
                    if (postDeathState === EnemyDeathState.GIBBED || postDeathState === EnemyDeathState.EXPLODED) {
                        EnemyManager.processDeathAnimation(enemy, _aiContext, session, scaledDelta, simTime, renderTime, ground, water);
                    }

                    // --- STRESS HARNESS: MONITOR PHASING ---
                    RuntimeStressHarness.assertPhasing("Enemy", enemy.mesh.position.x, enemy.mesh.position.z, enemy.prevP.x, enemy.prevP.z);
                    enemy.prevP.copy(enemy.mesh.position);
                } else if (isDying) {
                    EnemyManager.processDeathAnimation(enemy, _aiContext, session, scaledDelta, simTime, renderTime, ground, water);
                }

                // --- 2b. SPATIAL RE-BUCKETING (Zero-GC Migration) ---
                EnemyManager.updateSpatialPosition(enemy, streamer);

                // SYNC TO TypedArray SoA (Source of Truth for other systems)
                EnemyPoolState.posX[i] = enemy.mesh.position.x;
                EnemyPoolState.posY[i] = enemy.mesh.position.y;
                EnemyPoolState.posZ[i] = enemy.mesh.position.z;
                EnemyPoolState.rotY[i] = enemy.mesh.rotation.y;
                EnemyPoolState.hp[i] = enemy.hp;
                EnemyPoolState.deathState[i] = enemy.deathState;
                EnemyPoolState.statusFlags[i] = enemy.statusFlags;
                EnemyPoolState.aiState[i] = enemy.state;
                EnemyPoolState.velX[i] = enemy.velocity.x;
                EnemyPoolState.velY[i] = enemy.velocity.y;
                EnemyPoolState.velZ[i] = enemy.velocity.z;

                enemy.mesh.updateMatrix();
            }

            // --- 3. RENDER SYNC ---
            if (updateFrequency > 0 || isDying) {
                _syncList.push(enemy);

                const deathState = enemy.deathState;
                const isBoss = (enemy.statusFlags & EnemyFlags.BOSS) !== 0;
                switch (deathState) {
                    case EnemyDeathState.BURNED:
                    case EnemyDeathState.ELECTROCUTED:
                    case EnemyDeathState.DROWNED:
                    case EnemyDeathState.FROZEN:
                        enemy.mesh.visible = isBoss;
                        enemy.mesh.matrixAutoUpdate = true;
                        break;
                    case EnemyDeathState.DEAD:
                        break;
                    default:
                        const isDying = deathState !== EnemyDeathState.ALIVE;
                        if (isDying) {
                            enemy.mesh.visible = false;
                            enemy.mesh.matrixAutoUpdate = true;
                        } else if ((enemy.statusFlags & EnemyFlags.BOSS) === 0 && !(enemy.statusFlags & EnemyFlags.EXPLODED)) {
                            let isVisible = true;
                            if (cameraPos && cameraDir) {
                                _v2.subVectors(enemy.mesh.position, cameraPos);
                                const dot = cameraDir.dot(_v2);
                                const dSq = _v2.lengthSq();
                                if (dot < AI_LOD.CULL_DOT_THRESHOLD && dSq > AI_LOD.THROTTLED_RADIUS_SQ) isVisible = false;
                            }
                            const isTelegraphing = enemy.indicatorRing && enemy.indicatorRing.visible;
                            if (!isVisible && !isTelegraphing) {
                                enemy.mesh.visible = false;
                                enemy.mesh.matrixAutoUpdate = false;
                            } else if (isVisible && !isTelegraphing) {
                                enemy.mesh.visible = true;
                                enemy.mesh.matrixAutoUpdate = false;
                                enemy.mesh.updateMatrix();
                            } else {
                                enemy.mesh.visible = isVisible;
                                enemy.mesh.matrixAutoUpdate = true;
                            }
                        } else {
                            enemy.mesh.visible = true;
                            enemy.mesh.matrixAutoUpdate = true;
                        }
                        break;
                }

                // Flash feedback
                if (deathState === EnemyDeathState.ALIVE && enemy.color !== undefined) {
                    const isBoss = (enemy.statusFlags & EnemyFlags.BOSS) !== 0;
                    const timeSinceHit = simTime - enemy.hitTime;
                    if (enemy.hitTime > 0 && timeSinceHit >= 0 && timeSinceHit < 100) {
                        if (!(enemy.statusFlags & EnemyFlags.FLASH_ACTIVE)) {
                            enemy.statusFlags |= EnemyFlags.FLASH_ACTIVE;
                            enemy.originalColor = enemy.color;
                            const isArc = enemy.lastDamageType === DamageID.ARC_CANNON;
                            if (isArc) {
                                enemy.color = ENEMY_COLORS.ELECTRIC_ARC_FLASH.num;
                                if (isBoss) applyElectrifiedGlow(enemy, _cyanColor, 2.0); // Using scratchpad _cyan
                            } else {
                                enemy.color = ENEMY_COLORS.HIT_FLASH.num;
                                if (isBoss) applyElectrifiedGlow(enemy, _whiteColor, 1.0); // Using scratchpad _white
                            }
                        }
                    } else if (enemy.statusFlags & EnemyFlags.FLASH_ACTIVE) {
                        enemy.statusFlags &= ~EnemyFlags.FLASH_ACTIVE;
                        if (isBoss) resetMaterialEmissive(enemy);
                        else enemy.color = enemy.originalColor;
                    }
                }
            } else {
                enemy.mesh.visible = false;
                enemy.mesh.matrixAutoUpdate = false;
            }
        }

        if (zombieRenderer) zombieRenderer.sync(_syncList, simTime);
        if (corpseRenderer) corpseRenderer.update(renderTime);
        if (ashRenderer) ashRenderer.update(Math.max(simTime, 1), playerPos);
    },

    clear: () => {
        zombieRenderer?.destroy();
        corpseRenderer?.destroy();
        ashRenderer?.destroy();
        zombieRenderer = null;
        corpseRenderer = null;
        ashRenderer = null;

        // Evict all active enemies from WorldStreamer spatial buckets so respawn never leaves spatial ghosts!
        if (_currentStreamer) {
            _currentStreamer.clearEnemies();
        }

        // VINTERDÖD STABILIZATION: Strict nulling to prevent sector-to-sector reference leaks
        for (let i = 0; i < ENEMY_POOL_SIZE; i++) {
            if (activeEnemies[i]) {
                removeFrozenIceShell(activeEnemies[i]);
                activeEnemies[i].mesh.removeFromParent();
                activeEnemies[i].childMeshes = undefined;
            }
            activeEnemies[i] = null!;
        }

        for (let i = 0; i < inactiveEnemies.length; i++) {
            if (inactiveEnemies[i]) {
                inactiveEnemies[i].childMeshes = undefined;
            }
        }

        inactiveEnemies.length = 0;
        _syncList.length = 0;
        activeCount = 0;
        EnemyPoolState.activeCount = 0;
        _currentSession = null;
        _currentStreamer = null;
        _aiContext.session = null;
        _aiContext._realHandlePlayerHit = null;
        _aiContext.spawnParticle = null;
        _aiContext.spawnDecal = null;
        _aiContext.handleEnemyHit = null;

        // Zero-out entire SoA state to be safe
        EnemyPoolState.statusFlags.fill(0);
        EnemyPoolState.hp.fill(0);
        EnemyPoolState.posX.fill(0);
        EnemyPoolState.posZ.fill(0);
        EnemyPoolState.deathState.fill(EnemyDeathState.DEAD);
    },

    getAshRenderer: () => ashRenderer,
    getActiveEnemies: () => activeEnemies,
    getActiveCount: () => activeCount,

    spawn: (scene: THREE.Scene, playerPos: THREE.Vector3, forcedType?: EnemyType, forcedPos?: THREE.Vector3, bossSpawned: boolean = false, enemyCount: number = 0, isForced: boolean = false): Enemy | null => {
        // VINTERDÖD STABILIZATION: Generic Sector Gating
        // Non-combat sectors (e.g. PLAYGROUND) suppress all ambient/event spawns. Only direct 'isForced' calls (Terminals) are allowed.
        if (_currentSession && !isForced) {
            const sectorDef = SectorSystem.getSector(_currentSession.sectorId);
            if (sectorDef && sectorDef.spawnZombiesOnSector === false) {
                return null;
            }
        }

        if (activeCount >= ENEMY_POOL_SIZE) return null;

        const newType = (forcedType !== undefined) ? forcedType : EnemySpawner.determineType(bossSpawned);
        let enemy: Enemy;

        if (inactiveEnemies.length > 0) {
            enemy = inactiveEnemies.pop()!;
            EnemyManager.resetEnemy(enemy, newType, playerPos, forcedPos);
            // VINTERDÖD FIX: Robust scene attachment check to handle sector transitions
            if (enemy.mesh.parent !== scene) scene.add(enemy.mesh);
        } else {
            // On-demand growth up to ENEMY_POOL_SIZE (supports Playground 500x4 stress tests)
            enemy = EnemySpawner.spawn(scene, playerPos, newType, forcedPos, bossSpawned, false, enemyCount, isForced)!;
        }

        if (enemy) {
            enemy.mesh.visible = (enemy.statusFlags & EnemyFlags.BOSS) !== 0;

            const index = activeCount;
            activeEnemies[index] = enemy;
            enemy.poolId = index;

            // Sync Initial State to SoA
            EnemyPoolState.posX[index] = enemy.mesh.position.x;
            EnemyPoolState.posY[index] = enemy.mesh.position.y;
            EnemyPoolState.posZ[index] = enemy.mesh.position.z;
            EnemyPoolState.hp[index] = enemy.hp;
            EnemyPoolState.maxHp[index] = enemy.maxHp;
            EnemyPoolState.types[index] = enemy.type;
            EnemyPoolState.deathState[index] = enemy.deathState;
            EnemyPoolState.statusFlags[index] = enemy.statusFlags;

            activeCount++;
            EnemyPoolState.activeCount = activeCount;

            // Sync state.enemies.pool so HudSystem, OcclusionSystem, and EnemyWaveSystem see this entity.
            // This is the single authoritative push point — all other spawn paths converge here.
            if (_currentSession?.state) {
                _currentSession.state.enemies.pool.push(enemy);
            }

            // Initial Spatial Positioning
            if (_currentSession) {
                EnemyManager.updateSpatialPosition(enemy, _currentSession.systems.worldStreamer);
            }
        }

        return enemy;
    },

    /**
     * Updates an enemy's position in the unified WorldStreamer grid.
     * Uses strict O(1) Swap-and-Pop for bucket migration to ensure Zero-GC.
     */
    updateSpatialPosition: (enemy: Enemy, streamer: WorldStreamer) => {
        const posX = enemy.mesh.position.x;
        const posZ = enemy.mesh.position.z;

        const newKey = streamer.getSmiKeyFromWorld(posX, posZ);
        const newBucketIdx = streamer.getBucketIndex(posX, posZ);
        const ix = ChunkManager.getCoordIndex(posX);
        const iz = ChunkManager.getCoordIndex(posZ);

        // If chunk or bucket changed, migrate
        if (newKey !== enemy.currentChunkKey || newBucketIdx !== enemy.bucketIndex) {
            // 1. Remove from old bucket (Swap-and-Pop)
            if (enemy.currentChunkKey !== -1) {
                const oldGrid = streamer.getGridByKey(enemy.currentChunkKey);
                if (oldGrid) {
                    const oldBucket = oldGrid.enemyBuckets[enemy.bucketIndex];
                    const oldCount = oldGrid.enemyCounts[enemy.bucketIndex];
                    const localIdx = enemy._internalBucketIdx; // Need to track internal index for O(1) removal

                    if (localIdx !== -1 && localIdx < oldCount) {
                        // Swap with last
                        const lastEnemy = oldBucket[oldCount - 1];
                        oldBucket[localIdx] = lastEnemy;
                        if (lastEnemy) lastEnemy._internalBucketIdx = localIdx;

                        oldBucket[oldCount - 1] = null;
                        oldGrid.enemyCounts[enemy.bucketIndex]--;
                    }
                }
            }

            // 2. Add to new bucket
            const newGrid = streamer.getOrCreateGrid(ix, iz);
            if (newGrid) {
                const count = newGrid.enemyCounts[newBucketIdx];
                if (count < ENEMY_BUCKET_CAPACITY) {
                    newGrid.enemyBuckets[newBucketIdx][count] = enemy;
                    enemy._internalBucketIdx = count;
                    newGrid.enemyCounts[newBucketIdx]++;
                    enemy.currentChunkKey = newKey;
                    enemy.bucketIndex = newBucketIdx;
                } else {
                    // Overflow handling: Force to -1 to retry next frame or skip
                    enemy.currentChunkKey = -1;
                    enemy._internalBucketIdx = -1;
                }
            } else {
                // Out of streamed bounds
                enemy.currentChunkKey = -1;
                enemy._internalBucketIdx = -1;
            }
        }
    },

    recycleEnemy: (index: number) => {
        if (index < 0 || index >= activeCount) return;

        const enemy = activeEnemies[index];
        removeFrozenIceShell(enemy);
        enemy.mesh.visible = false;
        enemy.mesh.removeFromParent();

        if (_currentSession && _currentSession.state && _currentSession.state.enemies.activeBoss === enemy) {
            // If multiple bosses are active (e.g. Playground stress test), promote another living boss to HUD bar!
            let nextBoss: Enemy | null = null;
            for (let b = 0; b < activeCount; b++) {
                const cand = activeEnemies[b];
                if (cand && cand !== enemy && (cand.statusFlags & EnemyFlags.BOSS) !== 0 && cand.deathState === EnemyDeathState.ALIVE && cand.hp > 0) {
                    nextBoss = cand;
                    break;
                }
            }
            _currentSession.state.enemies.activeBoss = nextBoss;
        }

        // Remove from spatial grid
        if (enemy.currentChunkKey !== -1) {
            if (_currentSession && _currentSession.systems.worldStreamer) {
                const grid = _currentSession.systems.worldStreamer.getGridByKey(enemy.currentChunkKey);
                if (grid) {
                    const bIdx = enemy.bucketIndex;
                    const count = grid.enemyCounts[bIdx];
                    const localIdx = enemy._internalBucketIdx;
                    if (localIdx !== -1 && localIdx < count) {
                        const last = grid.enemyBuckets[bIdx][count - 1];
                        grid.enemyBuckets[bIdx][localIdx] = last;
                        if (last) last._internalBucketIdx = localIdx;
                        grid.enemyBuckets[bIdx][count - 1] = null;
                        grid.enemyCounts[bIdx]--;
                    }
                }
            }
        }

        inactiveEnemies.push(enemy);

        // Swap-pop from state.enemies.pool to mirror the activeEnemies[] swap below.
        // indexOf is O(n) but only runs on death (not 60fps) — pool cap is 100.
        if (_currentSession?.state) {
            const statePool = _currentSession.state.enemies.pool;
            const stateIdx = statePool.indexOf(enemy);
            if (stateIdx !== -1) {
                statePool[stateIdx] = statePool[statePool.length - 1];
                statePool.pop();
            }
        }

        // SWAP-AND-GO: Move last active enemy to current slot
        if (index < activeCount - 1) {
            const lastIdx = activeCount - 1;
            const lastEnemy = activeEnemies[lastIdx];
            activeEnemies[index] = lastEnemy;

            // Sync SoA: Move last to vacated slot
            EnemyPoolState.posX[index] = EnemyPoolState.posX[lastIdx];
            EnemyPoolState.posY[index] = EnemyPoolState.posY[lastIdx];
            EnemyPoolState.posZ[index] = EnemyPoolState.posZ[lastIdx];
            EnemyPoolState.rotY[index] = EnemyPoolState.rotY[lastIdx];
            EnemyPoolState.hp[index] = EnemyPoolState.hp[lastIdx];
            EnemyPoolState.maxHp[index] = EnemyPoolState.maxHp[lastIdx];
            EnemyPoolState.types[index] = EnemyPoolState.types[lastIdx];
            EnemyPoolState.deathState[index] = EnemyPoolState.deathState[lastIdx];
            EnemyPoolState.statusFlags[index] = EnemyPoolState.statusFlags[lastIdx];
            EnemyPoolState.aiState[index] = EnemyPoolState.aiState[lastIdx];
            EnemyPoolState.velX[index] = EnemyPoolState.velX[lastIdx];
            EnemyPoolState.velY[index] = EnemyPoolState.velY[lastIdx];
            EnemyPoolState.velZ[index] = EnemyPoolState.velZ[lastIdx];

            lastEnemy.poolId = index;
        }

        activeCount--;
        activeEnemies[activeCount] = null!;
        EnemyPoolState.activeCount = activeCount;
    },

    resetEnemy: (enemy: Enemy, newType: EnemyType, playerPos: THREE.Vector3, forcedPos?: THREE.Vector3) => {
        enemy.type = newType;

        // DOD: Base Stat Initialization
        enemy.maxHp = ENEMY_MAX_HP[newType];
        enemy.hp = enemy.maxHp;
        enemy.speed = ENEMY_BASE_SPEED[newType] * KMH_TO_MS;
        enemy.xp = ENEMY_XP[newType];
        enemy.color = ENEMY_COLOR[newType];
        enemy.originalScale = ENEMY_SCALE[newType];
        enemy.widthScale = ENEMY_WIDTH_SCALE[newType];
        enemy.bodyMass = ENEMY_BODY_MASS[newType];
        enemy.bodyWeight = ENEMY_BODY_WEIGHT[newType];

        // Attack list initialization (Zero-GC pooling)
        const typeData = (newType === EnemyType.BOSS) ? BOSSES[0] : ((ZOMBIE_TYPES as any)[newType] || ZOMBIE_TYPES.WALKER);
        enemy.attacks = typeData.attacks || EMPTY_ATTACKS;

        if (enemy.attackCooldowns) enemy.attackCooldowns.fill(0);

        // Initialize collision radii
        enemy.hitRadius = enemy.originalScale * 0.5 * Math.max(0.7, enemy.widthScale);
        enemy.combatRadius = enemy.originalScale * 1.5;
        enemy.attackOffset = 0.5 + enemy.hitRadius;

        // Zero-out all status flags and timers
        enemy.statusFlags = 0;
        if (newType === EnemyType.BOSS) enemy.statusFlags |= EnemyFlags.BOSS;

        if (forcedPos) {
            _v2.set((Math.random() - 0.5) * 4, 0, (Math.random() - 0.5) * 4);
            enemy.mesh.position.copy(forcedPos).add(_v2);
        } else {
            const angle = Math.random() * Math.PI * 2;
            const dist = 45 + Math.random() * 30;
            enemy.mesh.position.set(playerPos.x + Math.cos(angle) * dist, 0, playerPos.z + Math.sin(angle) * dist);
        }

        enemy.spawnPos.copy(enemy.mesh.position);
        enemy.lastKnownPosition.copy(enemy.mesh.position);
        enemy.mesh.rotation.set(0, 0, 0);
        enemy.mesh.quaternion.identity();
        enemy.mesh.userData._deathYawTimer = 0;
        enemy.mesh.userData._deathYaw = 0;
        enemy.mesh.userData._finalDeathState = EnemyDeathState.ALIVE;
        enemy.mesh.userData._ragDir = 1.0;

        enemy.state = AIState.IDLE;
        enemy.idleTimer = 0;
        enemy.searchTimer = 0;
        enemy.attackTimer = 0;
        enemy.currentAttackIndex = undefined;
        enemy.swimDistance = 0;
        enemy.walkTime = 0;
        enemy.burnSource = DamageID.NONE;
        enemy.fallForward = false;

        enemy.deathState = EnemyDeathState.ALIVE;
        enemy.velocity.set(0, 0, 0);
        enemy.knockbackVel.set(0, 0, 0);
        enemy.lastKnockback = 0;
        enemy.deathVel.set(0, 0, 0);
        enemy.deathTimer = 0;
        enemy.bloodSpawned = false;
        enemy.hitTime = -9999;
        enemy.hitRenderTime = 0;
        enemy.lastStepTime = 0;
        enemy.lastVehicleHit = 0;
        enemy.lastGrappleDmg = 0;
        enemy.isWaveEnemy = false;
        enemy.lastHitWasHighImpact = false;
        enemy.lastDamageType = DamageID.NONE;
        enemy._accumulatedDamage = 0;
        enemy._lastDamageTextTime = 0;
        enemy.lastSeenTime = 0;
        enemy.awareness = 0;
        enemy.lastHeardNoiseType = NoiseType.NONE;
        enemy.bossId = BossID.NONE;

        // --- ZERO-GC VECTOR ALLOCATION (Pool warmup phase) ---
        if (!enemy.lastKnownPosition) enemy.lastKnownPosition = new THREE.Vector3();
        enemy.targetPos.set(0, 0, 0);

        // Advanced Physics Warmup
        enemy.swingX = 0;
        enemy.swingZ = 0;
        enemy.swingVelX = 0;
        enemy.swingVelZ = 0;

        enemy.prevP.set(Infinity, Infinity, Infinity);

        if (!enemy.lastObsQueryPos) enemy.lastObsQueryPos = new THREE.Vector3(0, -1000, 0);
        else enemy.lastObsQueryPos.set(0, -1000, 0);

        if (!enemy.cachedObstacles) enemy.cachedObstacles = new Array(16);
        else enemy.cachedObstacles.fill(null);

        enemy.cachedObstacleCount = 0;

        enemy.lastTrailPos.set(0, 0, 0);
        enemy.hasLastTrailPos = false;

        // FIX: Ensure tackle time is reset to prevent NaN physics failures
        enemy.lastTackleTime = 0;

        const s = enemy.originalScale;
        const w = enemy.widthScale;
        enemy.mesh.scale.set(s * w, s, s * w);

        // Reset the body visibility based on whether it is a Boss (regular zombies are instanced and hidden)
        const body = enemy.bodyMesh;
        if (body) {
            body.visible = (enemy.statusFlags & EnemyFlags.BOSS) !== 0;
        }

        // Cache child meshes on setup
        cacheEnemyChildMeshes(enemy);

        _color.setHex(enemy.color);
        setBaseColor(enemy, _color);
        resetMaterialEmissive(enemy);

        enemy.stunDuration = 0;
        enemy.slowDuration = 0;
        enemy.blindDuration = 0;
        enemy.burnDuration = 0;
        enemy.grappleDuration = 0; // Reset grapple
        enemy.burnTickTimer = 0;
        enemy.lastBurnTick = 0;

        enemy.drownTimer = 0;
        enemy.drownDmgTimer = 0;
        enemy.fallStartY = 0;

        enemy.spinVel.set(0, 0, 0);
        enemy.hitDir.set(0, 0, 0);
        enemy.baseY = 0;
        enemy.animRotX = 0;
        enemy.animRotZ = 0;
        enemy.lastAIState = AIState.IDLE;
        enemy.ashPile = null;

        if (enemy.indicatorRing) {
            enemy.indicatorRing.visible = false;
            enemy.indicatorRing.matrixAutoUpdate = false;
        }

        enemy.currentChunkKey = -1;
        enemy.bucketIndex = -1;
        enemy._internalBucketIdx = -1;
        enemy._sqf = 0;

        enemy.mesh.updateMatrix();
    },

    spawnBoss: (scene: THREE.Scene, pos: { x: number, z: number }, bossData: any, isForced: boolean = false) => {
        // Generic Sector Gating
        if (_currentSession && !isForced) {
            const sectorDef = SectorSystem.getSector(_currentSession.sectorId);
            if (sectorDef && sectorDef.spawnZombiesOnSector === false) {
                return null;
            }
        }

        if (activeCount >= ENEMY_POOL_SIZE) return null;

        const boss = EnemySpawner.spawnBoss(scene, pos, bossData);
        if (boss) {
            boss.mesh.visible = true;

            const index = activeCount;
            activeEnemies[index] = boss;
            boss.poolId = index;

            // Sync SoA
            EnemyPoolState.posX[index] = boss.mesh.position.x;
            EnemyPoolState.posY[index] = boss.mesh.position.y;
            EnemyPoolState.posZ[index] = boss.mesh.position.z;
            EnemyPoolState.hp[index] = boss.hp;
            EnemyPoolState.maxHp[index] = boss.maxHp;
            EnemyPoolState.types[index] = boss.type;
            EnemyPoolState.deathState[index] = boss.deathState;
            EnemyPoolState.statusFlags[index] = boss.statusFlags;

            activeCount++;
            EnemyPoolState.activeCount = activeCount;

            // Sync state.enemies.pool for boss entity (same as regular spawn)
            if (_currentSession?.state) {
                _currentSession.state.enemies.pool.push(boss);
                if (!_currentSession.state.enemies.activeBoss || _currentSession.state.enemies.activeBoss.deathState !== EnemyDeathState.ALIVE) {
                    _currentSession.state.enemies.activeBoss = boss;
                }
            }

            // Register boss immediately in WorldStreamer spatial grid so bullets/explosions connect on frame 0
            if (_currentSession?.systems.worldStreamer) {
                EnemyManager.updateSpatialPosition(boss, _currentSession.systems.worldStreamer);
            }
        }
        return boss;
    },

    spawnHorde: (scene: THREE.Scene, startPos: THREE.Vector3, count: number, bossSpawned: boolean, currentCount: number, forcedType?: EnemyType, isForced: boolean = false,
        onSpawn?: (enemy: Enemy) => void): void => {
        const goldenAngle = 137.5 * (Math.PI / 180);
        const spacing = 1.5;

        for (let i = 0; i < count; i++) {
            const radius = Math.sqrt(i) * spacing;
            const theta = i * goldenAngle;

            _v1.set(
                startPos.x + Math.cos(theta) * radius,
                0,
                startPos.z + Math.sin(theta) * radius
            );

            const enemy = EnemyManager.spawn(scene, startPos, forcedType, _v1, bossSpawned, currentCount + i, isForced);
            if (enemy && onSpawn) onSpawn(enemy);
        }
    },

    /**
     * Shatters a frozen zombie statue into flying translucent ice shards (ice gibbing instead of meat/gore!).
     */
    shatterFrozenEnemy: (enemy: Enemy, callbacks: any, forceDir?: THREE.Vector3) => {
        if (!enemy || enemy.deathState !== EnemyDeathState.FROZEN) return;
        removeFrozenIceShell(enemy);

        const pos = enemy.mesh.position;
        const s = enemy.originalScale || 1.0;
        const weightRatio = Math.max(0.65, (enemy.bodyWeight || 75) / 75.0);
        const shardCount = Math.round(Math.min(28, Math.max(12, weightRatio * 14)));

        audioEngine.playSpatialSound(SoundID.ICE_SHATTER_ERUPT, pos, 0.85, 42.0, 0.96 + Math.random() * 0.22);

        if (callbacks?.spawnParticle) {
            // Burst of shiny translucent ice shards (upward + radial scatter like gore gibbing, ZERO blood/meat!)
            const iceColors = [0xa8ecff, 0xd8f8ff, 0x7dd3fc, 0xe0faff];
            for (let k = 0; k < shardCount; k++) {
                const a = Math.random() * Math.PI * 2;
                const spd = 2.6 + Math.random() * 4.8;
                _v1.set(
                    Math.cos(a) * spd + (forceDir ? forceDir.x * 0.25 : 0),
                    4.2 + Math.random() * 5.2,
                    Math.sin(a) * spd + (forceDir ? forceDir.z * 0.25 : 0)
                );
                const cy = pos.y + (0.3 + Math.random() * 1.4) * s;
                const col = iceColors[k & 3];
                const sc = (0.75 + Math.random() * 0.85) * Math.min(1.5, s);
                callbacks.spawnParticle(pos.x, cy, pos.z, FXParticleType.GLASS, 1, undefined, _v1, col, sc, 0.9 + Math.random() * 0.5, 4.5);
            }
            // Frost mist & shockwave ring on shatter
            callbacks.spawnParticle(pos.x, pos.y + 0.9 * s, pos.z, FXParticleType.SNOW_PUFF, 8, undefined, undefined, 0xdff8ff, 1.15 * s);
            callbacks.spawnParticle(pos.x, pos.y + 0.15, pos.z, FXParticleType.FROST_NOVA, 1, undefined, undefined, 0x88f0ff, 2.0 * s);
        }

        enemy.statusFlags |= (EnemyFlags.GIBBED | EnemyFlags.DEAD);
        enemy.deathState = EnemyDeathState.DEAD;
        const idx = enemy.poolId | 0;
        if (idx >= 0 && idx < EnemyPoolState.deathState.length) {
            EnemyPoolState.deathState[idx] = EnemyDeathState.DEAD;
            EnemyPoolState.statusFlags[idx] = enemy.statusFlags;
        }
    },

    createCorpse: (enemy: Enemy, forcedColor?: number) => {
        if (corpseRenderer) {
            const finalCause: EnemyDeathState =
                enemy.mesh.userData?._finalDeathState && enemy.mesh.userData._finalDeathState !== EnemyDeathState.ALIVE
                    ? enemy.mesh.userData._finalDeathState
                    : ((enemy.statusFlags & EnemyFlags.DROWNING) !== 0
                        ? EnemyDeathState.DROWNED
                        : ((enemy.statusFlags & EnemyFlags.ELECTROCUTED) !== 0
                            ? EnemyDeathState.ELECTROCUTED
                            : ((enemy.statusFlags & EnemyFlags.BURNING) !== 0 ? EnemyDeathState.BURNED : EnemyDeathState.SHOT)));

            corpseRenderer.addEnemyCorpse(enemy, finalCause, forcedColor);
        }
    },

    /**
     * Shared Single Source of Truth (SSoT) gore & blood splatter generator.
     * Used 1:1 by BOTH live gameplay (EnemyManager.explodeEnemy/gibEnemy) and Model Viewer!
     */
    spawnGoreBurst: (
        x: number,
        y: number,
        z: number,
        bodyWeightKg: number,
        originalScale: number,
        isExploded: boolean,
        isBloater: boolean,
        isBoss: boolean,
        dmgType: number,
        callbacks: any,
        forceDir?: THREE.Vector3
    ) => {
        const weightRatio = Math.max(0.55, (bodyWeightKg || 75) / 75.0);
        // More chunks for heavier zombies & bosses so individual chunks stay realistic 1:1 size
        const goreCount = Math.round(Math.min(46, Math.max(10, weightRatio * 11.0)));
        const bloodCount = Math.round(Math.min(42, Math.max(12, goreCount * 1.15)));
        const headY = y + originalScale * 1.8;

        if (callbacks.spawnParticle) {
            callbacks.spawnParticle(x, headY * 0.65, z, FXParticleType.BLOOD_SPLATTER, bloodCount);
        }

        const baseGoreScale = Math.min(1.42, Math.max(0.95, 0.98 + Math.cbrt(weightRatio) * 0.22));
        const gorePartWeight = Math.max(1.5, (bodyWeightKg || 75) / goreCount);

        _v1.set(0, 0, 0);
        if (!isExploded && forceDir) {
            // Clamp directional bullet momentum to a subtle nudge so gore bursts UPWARD & 360° OUTWARD
            // instead of flying straight backward along the projectile vector!
            _v1.set(forceDir.x, 0, forceDir.z);
            const hLenSq = _v1.x * _v1.x + _v1.z * _v1.z;
            if (hLenSq > 1.0) {
                _v1.multiplyScalar(1.0 / Math.sqrt(hLenSq));
            }
        }

        // Rich arterial / flesh palette (clearly visible against dark snow & night lighting)
        const GORE_PALETTE_0 = 0x9e1218;
        const GORE_PALETTE_1 = 0x730c12;
        const GORE_PALETTE_2 = 0xb81f22;
        const GORE_PALETTE_3 = isBloater ? 0x6f8c26 : 0x5c181a;

        if (callbacks.spawnParticle) {
            const burstSpread = isExploded ? 13.5 : ((dmgType === DamageID.GRENADE || dmgType === DamageID.EXPLOSION || isBloater || isBoss) ? 12.5 : 11.0);
            for (let i = 0; i < goreCount; i++) {
                const angle = (i / goreCount) * Math.PI * 2 + (Math.random() - 0.5) * 0.5;
                const speed = (isExploded ? (0.55 + Math.random() * 0.65) : (0.45 + Math.random() * 0.70)) * burstSpread;
                // Dramatic UPWARD fountain + full 360° omnidirectional spread!
                const vy = isExploded ? (7.5 + Math.random() * 7.5) : (7.0 + Math.random() * 6.5);
                _v2.set(Math.cos(angle) * speed, vy, Math.sin(angle) * speed);

                if (!isExploded) {
                    // Only a light directional bias (max 2.2 m/s) so chunks fan out in all directions
                    _v2.addScaledVector(_v1, 2.2);
                    if (_v2.y < 4.5) _v2.y = 4.5 + Math.random() * 3.0;
                }

                const cPick = i & 3;
                const chunkColor = cPick === 0 ? GORE_PALETTE_0 : (cPick === 1 ? GORE_PALETTE_1 : (cPick === 2 ? GORE_PALETTE_2 : GORE_PALETTE_3));
                const chunkScale = baseGoreScale * (0.72 + Math.random() * 0.52);
                const spawnY = y + 0.55 + Math.random() * (originalScale * 1.15);

                callbacks.spawnParticle(
                    x + (Math.random() - 0.5) * 0.5,
                    spawnY,
                    z + (Math.random() - 0.5) * 0.5,
                    FXParticleType.GORE,
                    1,
                    undefined,
                    _v2,
                    chunkColor,
                    chunkScale,
                    undefined,
                    gorePartWeight
                );
            }
        }
    },

    gibEnemy: (enemy: Enemy, callbacks: any, forceDir?: THREE.Vector3) => {
        EnemyManager.explodeEnemy(enemy, callbacks, forceDir);
    },

    explodeEnemy: (enemy: Enemy, callbacks: any, forceDir?: THREE.Vector3) => {
        if (enemy.deathState === EnemyDeathState.GIBBED) {
            enemy.statusFlags |= EnemyFlags.GIBBED;
            if (callbacks.session) CareerStatsSystem.recordGib(callbacks.session, enemy.lastDamageType);
        } else {
            enemy.statusFlags |= EnemyFlags.EXPLODED;
        }

        const enemyPos = enemy.mesh.position;
        const enemyBodyMass = enemy.bodyMass;
        const enemyBodyWeight = enemy.bodyWeight;
        const isBoss = (enemy.statusFlags & EnemyFlags.BOSS) !== 0;

        if (enemy.mesh.parent) enemy.mesh.parent.remove(enemy.mesh);

        // --- 1. BLOOD DECAL ---
        const dmgType = enemy.lastDamageType;
        let weaponBurstScale = 1.0;
        if (dmgType === DamageID.GRENADE) weaponBurstScale = 3.0;
        else if (dmgType === DamageID.SHOTGUN || dmgType === DamageID.REVOLVER) weaponBurstScale = 2.0;

        const decalScale = (isBoss ? 6.0 : enemyBodyMass * weaponBurstScale);
        if (callbacks.spawnDecal) {
            callbacks.spawnDecal(enemyPos.x, enemyPos.z, decalScale, MATERIALS.bloodDecal, FXDecalType.SPLATTER);
        }

        // --- 2 & 3. SHARED BLOOD SPLATTER + 1:1 MASS-CONSERVING GORE BURST ---
        const isBloater = enemy.type === EnemyType.BLOATER;
        const isExploded = (enemy.statusFlags & EnemyFlags.EXPLODED) !== 0;
        let dirVec = forceDir;
        if (!isExploded && !dirVec) {
            if (enemy.deathVel.x !== 0 || enemy.deathVel.z !== 0) {
                _v3.copy(enemy.deathVel);
            } else {
                _v3.copy(enemy.velocity).multiplyScalar(0.5).add(_up);
            }
            dirVec = _v3;
        }

        EnemyManager.spawnGoreBurst(
            enemyPos.x,
            enemyPos.y,
            enemyPos.z,
            enemyBodyWeight || 75,
            enemy.originalScale || 1.0,
            isExploded,
            isBloater,
            isBoss,
            dmgType,
            callbacks,
            dirVec
        );
    },

    applyImpactForce: (
        enemy: Enemy,
        impactSourcePos: THREE.Vector3,
        forceMag: number,
        liftRatio: number,
        stunDuration: number,
        spinIntensity: number,
        damageSource: DamageID = DamageID.NONE
    ) => {
        if (enemy.deathState !== EnemyDeathState.ALIVE) return;

        enemy.lastKnockback = damageSource;

        // --- 1. DIRECTIONAL MATH (Zero-GC) ---
        _v1.subVectors(enemy.mesh.position, impactSourcePos);
        _v1.y = 0;
        if (_v1.lengthSq() < 0.001) _v1.set(0, 0, 1);
        else _v1.normalize();

        const isBoss = (enemy.statusFlags & EnemyFlags.BOSS) !== 0;
        const isPlow = damageSource === DamageID.DODGE || damageSource === DamageID.RUSH;
        const rawWeightRatio = enemy.bodyWeight / 75.0; // scale relative to player's 75kg
        // Cap effective weight on Rush/Dodge so player can always plow bosses out of the way like bowling pins
        const weightRatio = (isBoss && isPlow) ? Math.min(rawWeightRatio, 1.8) : rawWeightRatio;
        let force = forceMag / Math.max(0.2, weightRatio);
        let lift = forceMag * liftRatio / Math.max(0.2, weightRatio);
        if (isBoss && isPlow) {
            force = Math.max(damageSource === DamageID.RUSH ? 16.0 : 10.0, force);
            lift = Math.max(5.5, lift);
        }

        // --- 2. APPLY VELOCITY ---
        enemy.knockbackVel.set(_v1.x * force, lift, _v1.z * force);

        // --- Initialize fall height tracking for fall damage ---
        enemy.fallStartY = enemy.mesh.position.y;

        // --- 3. STATE & INTERRUPTION ---
        enemy.stunDuration = stunDuration;
        if (damageSource === DamageID.DODGE || damageSource === DamageID.RUSH) {
            // Dodge/Rush slow debuff (50% speed for 5s + orbiting stars) triggers once the enemy gets back up!
            enemy.slowDuration = 0;
            enemy.statusFlags &= ~EnemyFlags.SLOWED;
        } else {
            enemy.slowDuration = Math.max(3.5, stunDuration + 1.5);
        }

        // Interrupt attacks
        if (enemy.state === AIState.ATTACK_CHARGE || enemy.state === AIState.ATTACKING) {
            enemy.attackTimer = 0;
            if (enemy.indicatorRing) enemy.indicatorRing.visible = false;
        }
        enemy.state = AIState.IDLE;

        // --- 4. RAGDOLL & SPIN ---
        if ((enemy.statusFlags & EnemyFlags.BOSS) === 0) {
            enemy.statusFlags |= EnemyFlags.RAGDOLLING;
            enemy.spinVel.set(
                (Math.random() - 0.5) * spinIntensity,
                (Math.random() - 0.5) * spinIntensity * 1.2,
                (Math.random() - 0.5) * spinIntensity
            );
        }
    },

    knockbackEnemies: (
        ctx: SectorBuildContext | SectorUpdateContext,
        center: THREE.Vector3,
        radius: number,
        maxForce: number,
        maxDamage: number,
        damageType: DamageType,
        damageSource: DamageID,
        direction?: THREE.Vector3
    ) => {
        const streamer = ctx.engine?.systems.worldStreamer;
        if (!streamer) return;

        let hasDir = false;
        if (direction && direction.lengthSq() > 0.001) {
            _v2.copy(direction).normalize();
            _v2.y = 0;
            if (_v2.lengthSq() > 0.001) {
                _v2.normalize();
                hasDir = true;
            }
        }

        let hitAnyone = false;
        const enPool = streamer.getEnemyPool();
        const enPoolIdx = enPool.nextIndex();
        // Query slightly wider so large bosses' outer hitRadius is always caught by Rush/Dodge/Explosions
        const queryRadius = radius + 2.5;
        streamer.getNearbyEnemies(center.x, center.z, queryRadius, enPoolIdx);

        const enemies = enPool.getPool(enPoolIdx);
        const numEnemies = enPool.getCount(enPoolIdx);

        for (let i = 0; i < numEnemies; i++) {
            const enemy = enemies[i];
            if (enemy.deathState !== EnemyDeathState.ALIVE) continue;

            _v1.subVectors(enemy.mesh.position, center);
            _v1.y = 0;
            const distSq = _v1.lengthSq();
            const effectiveRad = radius + ((enemy.statusFlags & EnemyFlags.BOSS) !== 0 ? Math.min(2.2, (enemy.hitRadius || 1.5) * 0.65) : 0);
            const effectiveRadSq = effectiveRad * effectiveRad;

            if (distSq < effectiveRadSq) {
                const isGrappling = enemy.state === AIState.GRAPPLE;
                if (!isGrappling && hasDir) {
                    if (_v1.dot(_v2) < 0) continue;
                }
                hitAnyone = true;
                const falloff = 1.0 - (distSq / effectiveRadSq);

                const abilityRush = ABILITIES[AbilityID.RUSH];
                const abilityDodge = ABILITIES[AbilityID.DODGE];
                const isRush = damageSource === DamageID.RUSH;
                const isDodge = damageSource === DamageID.DODGE;
                const baseDamage = isRush ? (abilityRush?.damage ?? 10) : (isDodge ? (abilityDodge?.damage ?? 5) : 5);
                const damage = (isRush || isDodge) ? baseDamage : Math.ceil(maxDamage * falloff);

                // This is immediatley applied when the enemies are hit, but
                // we're also applying fall damage once the enemies hit the ground:
                if (damage > 0 || (isRush || isDodge)) {
                    if (ctx.handleEnemyHit) ctx.handleEnemyHit(enemy, damage, damageType, damageSource, maxForce >= 20);
                    else enemy.hp -= damage;
                }

                // --- PHYSICS (Using Unified Pipeline) ---
                // Dodge pops enemies cleanly upward; Rush launches them high!
                const liftRatio = isDodge ? 0.55 : (isRush ? 1.6 : 0.45);
                const spinScale = isRush ? 2.5 : 1.1;
                const force = maxForce * falloff;
                // Dodge/Rush knockdown lasts 2–3s on the ground after landing
                const stunDur = (isRush || isDodge) ? (2.0 + Math.random() * 1.0) : Math.max(0.8, 1.2 * falloff);

                // Add slight horizontal "Spread" variance
                _v1.x += (Math.random() - 0.7) * (force * 0.2);
                _v1.z += (Math.random() - 0.7) * (force * 0.2);

                EnemyManager.applyImpactForce(
                    enemy,
                    center,
                    force,
                    liftRatio,
                    Math.max(0.8, stunDur),
                    force * spinScale,
                    damageSource
                );

                // --- VISUALS ---
                ctx.spawnParticle(enemy.mesh.position.x, 1.5, enemy.mesh.position.z, FXParticleType.BLOOD_SPLATTER, 6);
            }
        }

        if (hitAnyone) GamePlaySounds.playImpact(MaterialType.FLESH);
    },

    /**
     * Handles the physics and logic for a single enemy being hit by a vehicle.
     */
    ramEnemies: (
        enemy: Enemy,
        knockDir: THREE.Vector3,
        speedMS: number,
        vehicleDef: any,
        state: GameSessionState,
        session: GameSessionLogic,
        delta: number,
        simTime: number,
        renderTime: number
    ): boolean => {
        const speedKmh = speedMS * 3.6;
        const mass = enemy.originalScale * enemy.widthScale;
        const massRatio = (vehicleDef.mass * 0.001) / (mass || 1.0);

        const baseDamage = speedKmh * massRatio * vehicleDef.collisionDamageMultiplier * 2.0;

        enemy.hitTime = simTime;
        enemy.hitRenderTime = renderTime;

        const scene = session.engine.scene;

        // Call handleEnemyHit instead of direct HP mutation to trigger centralized onEnemyKilled and telemetry
        const handleEnemyHit = session.state.handleEnemyHit;
        if (handleEnemyHit) {
            handleEnemyHit(enemy, baseDamage, vehicleDef.defaultDamageType as DamageType, vehicleDef.defaultDamageID as DamageID);
        } else {
            enemy.hp -= baseDamage;
        }

        if (enemy.hp <= 0) {
            enemy.statusFlags |= EnemyFlags.DEAD;

            if (speedKmh >= 80) {
                enemy.deathState = EnemyDeathState.GIBBED;
                enemy.lastDamageType = DamageID.VEHICLE_SPLATTER;

                const forceDir = _v3.copy(knockDir).multiplyScalar(speedMS * 1.5).setY(3.0);
                EnemyManager.gibEnemy(enemy, _aiContext, forceDir);

                session.engine.camera.shake(0.4);
                GamePlaySounds.playImpact(MaterialType.FLESH);

                return true;
            } else if (speedKmh >= 20) {
                enemy.deathState = EnemyDeathState.FALL;
                enemy.lastDamageType = DamageID.VEHICLE_RAM;

                const pushForce = speedMS * 0.8 * massRatio;
                const upForce = speedMS * 0.6 * massRatio;

                enemy.deathVel.copy(knockDir).multiplyScalar(pushForce);
                enemy.deathVel.y = Math.max(4.0, upForce);

                FXSystem.spawnParticle(scene, state.combat.particles, enemy.mesh.position.x, 1.5, enemy.mesh.position.z, FXParticleType.BLOOD_SPLATTER, 6);
                FXSystem.spawnDecal(scene, state.world.bloodDecals, enemy.mesh.position.x, enemy.mesh.position.z,
                    1.0 + Math.random() * 1.5, MATERIALS.bloodDecal);

                session.engine.camera.shake(0.2);
                GamePlaySounds.playImpact(MaterialType.FLESH);

                return true;
            } else {
                enemy.deathState = EnemyDeathState.GENERIC;
                enemy.lastDamageType = DamageID.VEHICLE_PUSH;

                enemy.deathVel.copy(knockDir).multiplyScalar(speedMS * massRatio * 0.2);
                enemy.deathVel.y = 2.0;

                return false;
            }
        } else {
            enemy.lastDamageType = DamageID.VEHICLE_PUSH;

            _v3.copy(knockDir).multiplyScalar(speedMS);
            _v4.copy(enemy.mesh.position).addScaledVector(knockDir, -1.0);

            const liftRatio = 0.4 + (speedMS * 0.02);
            EnemyManager.applyImpactForce(enemy, _v4, speedMS * 15, liftRatio, 1.5, speedMS * 2.0, DamageID.VEHICLE);

            enemy.slowDuration = 0.5;
            return false;
        }
    },

    processDeathAnimation: (enemy: Enemy, callbacks: any, session: any, delta: number, simTime: number, renderTime: number, ground: any, water: any) => {
        if (!enemy.deathTimer) {
            enemy.deathTimer = simTime;
            enemy.targetPos.copy(enemy.mesh.position);
            enemy.baseY = enemy.mesh.position.y;
        }
        const age = Math.max(0, simTime - enemy.deathTimer);
        const isBoss = (enemy.statusFlags & EnemyFlags.BOSS) !== 0;

        if (enemy.mesh.userData._deathYawTimer !== enemy.deathTimer) {
            enemy.mesh.userData._deathYawTimer = enemy.deathTimer;
            enemy.mesh.userData._deathYaw = enemy.mesh.rotation.y;
        }
        const headingYaw = enemy.mesh.userData._deathYaw || 0;
        const floorY = ground ? ground.getGroundHeight(enemy.mesh.position.x, enemy.mesh.position.z, session) : 0;
        const scene = session?.engine?.scene || null;

        switch (enemy.deathState) {
            case EnemyDeathState.EXPLODED:
                enemy.mesh.userData._finalDeathState = EnemyDeathState.EXPLODED;
                EnemyManager.explodeEnemy(enemy, callbacks);
                enemy.deathState = EnemyDeathState.DEAD;
                break;

            case EnemyDeathState.GIBBED:
                enemy.mesh.userData._finalDeathState = EnemyDeathState.GIBBED;
                EnemyManager.gibEnemy(enemy, callbacks);
                enemy.deathState = EnemyDeathState.DEAD;
                break;

            case EnemyDeathState.DROWNED: {
                enemy.mesh.userData._finalDeathState = EnemyDeathState.DROWNED;
                let waterY = floorY;
                if (water && water.sampleWaterStatic(enemy.mesh.position.x, enemy.mesh.position.z)) {
                    waterY = _buoyancyResult.baseWaterLevel;
                }
                _deathPoseScratch.mesh = enemy.mesh;
                _deathPoseScratch.deathState = EnemyDeathState.DROWNED;
                _deathPoseScratch.ageMs = age;
                _deathPoseScratch.deathStartMs = enemy.deathTimer;
                _deathPoseScratch.renderTimeMs = renderTime;
                _deathPoseScratch.delta = delta;
                _deathPoseScratch.seed = enemy.poolId;
                _deathPoseScratch.baseY = enemy.baseY || floorY;
                _deathPoseScratch.floorY = floorY;
                _deathPoseScratch.waterLevelY = waterY;
                _deathPoseScratch.scale = enemy.originalScale || 1.0;
                _deathPoseScratch.isBoss = isBoss;
                _deathPoseScratch.fallForward = true;
                _deathPoseScratch.headingYaw = headingYaw;
                _deathPoseScratch.rig = enemy.mesh.userData?.rig || null;
                _deathPoseScratch.scene = scene;
                _deathPoseScratch.spawnParticle = callbacks.spawnParticle || null;
                _deathPoseScratch.externalBallistics = true;
                _deathPoseScratch.anchorX = enemy.targetPos.x;
                _deathPoseScratch.anchorZ = enemy.targetPos.z;
                const dRes = EnemyDeathAnimator.update(_deathPoseScratch);
                enemy.mesh.userData._ragDir = dRes.ragDir;
                if (age > 4500) {
                    // Freeze corpse cleanly at calm water surface without bob-offset snap
                    enemy.mesh.position.y = waterY + (isBoss ? 0.28 : -0.12);
                    enemy.deathState = EnemyDeathState.DEAD;
                }
                break;
            }

            case EnemyDeathState.BURNED: {
                enemy.mesh.userData._finalDeathState = EnemyDeathState.BURNED;
                const totalDuration = 6800;
                const charProg = Math.min(1.0, Math.max(0.0, (age - 250) / 2250));
                const s = enemy.originalScale;
                const w = enemy.widthScale;
                enemy.mesh.scale.set(s * w, s, s * w);

                _color.setHex(enemy.color).lerp(_blackColor, charProg * 0.92);
                setBaseColor(enemy, _color);

                _deathPoseScratch.mesh = enemy.mesh;
                _deathPoseScratch.deathState = EnemyDeathState.BURNED;
                _deathPoseScratch.ageMs = age;
                _deathPoseScratch.deathStartMs = enemy.deathTimer;
                _deathPoseScratch.renderTimeMs = renderTime;
                _deathPoseScratch.delta = delta;
                _deathPoseScratch.seed = enemy.poolId;
                _deathPoseScratch.baseY = enemy.baseY || floorY;
                _deathPoseScratch.floorY = floorY;
                _deathPoseScratch.waterLevelY = floorY;
                _deathPoseScratch.scale = s || 1.0;
                _deathPoseScratch.isBoss = isBoss;
                _deathPoseScratch.fallForward = !!enemy.fallForward;
                _deathPoseScratch.headingYaw = headingYaw;
                _deathPoseScratch.rig = enemy.mesh.userData?.rig || null;
                _deathPoseScratch.scene = scene;
                _deathPoseScratch.spawnParticle = callbacks.spawnParticle || null;
                _deathPoseScratch.externalBallistics = true;
                _deathPoseScratch.anchorX = enemy.targetPos.x;
                _deathPoseScratch.anchorZ = enemy.targetPos.z;
                const bRes = EnemyDeathAnimator.update(_deathPoseScratch);
                enemy.mesh.userData._ragDir = bRes.ragDir;

                if (age >= totalDuration) {
                    enemy.color = 0x161414;
                    const targetRotX = enemy.fallForward ? -Math.PI / 2 : Math.PI / 2;
                    _qHeading.setFromAxisAngle(_axisY, headingYaw);
                    _qPitch.setFromAxisAngle(_axisX, targetRotX);
                    enemy.mesh.quaternion.copy(_qHeading).multiply(_qPitch);
                    enemy.mesh.position.y = floorY + (isBoss ? 0.52 : 0.24 * (s || 1.0));
                    enemy.deathState = EnemyDeathState.DEAD;
                }
                break;
            }

            case EnemyDeathState.ELECTROCUTED: {
                enemy.mesh.userData._finalDeathState = EnemyDeathState.ELECTROCUTED;
                if (!(enemy.statusFlags & EnemyFlags.ELECTROCUTED)) {
                    enemy.statusFlags |= EnemyFlags.ELECTROCUTED;
                    enemy.targetPos.copy(enemy.mesh.position);
                    enemy.baseY = enemy.mesh.position.y;
                    enemy.slowDuration = 2250 + Math.random() * 350;
                }

                const twitchDur = enemy.slowDuration || 2400;
                if (age < twitchDur) {
                    const pulse = Math.sin(renderTime * 0.05) * 0.5 + 0.5;
                    _color.setHex(ENEMY_COLORS.ELECTRIC_ARC_FLASH.num);
                    applyElectrifiedGlow(enemy, _color, 1.0 + pulse * 4.0);

                    _deathPoseScratch.mesh = enemy.mesh;
                    _deathPoseScratch.deathState = EnemyDeathState.ELECTROCUTED;
                    _deathPoseScratch.ageMs = age;
                    _deathPoseScratch.deathStartMs = enemy.deathTimer;
                    _deathPoseScratch.renderTimeMs = renderTime;
                    _deathPoseScratch.delta = delta;
                    _deathPoseScratch.seed = enemy.poolId;
                    _deathPoseScratch.baseY = enemy.baseY || floorY;
                    _deathPoseScratch.floorY = floorY;
                    _deathPoseScratch.waterLevelY = floorY;
                    _deathPoseScratch.scale = enemy.originalScale || 1.0;
                    _deathPoseScratch.isBoss = isBoss;
                    _deathPoseScratch.fallForward = !!enemy.fallForward;
                    _deathPoseScratch.headingYaw = headingYaw;
                    _deathPoseScratch.rig = enemy.mesh.userData?.rig || null;
                    _deathPoseScratch.scene = scene;
                    _deathPoseScratch.spawnParticle = callbacks.spawnParticle || null;
                    _deathPoseScratch.externalBallistics = true;
                    _deathPoseScratch.anchorX = enemy.targetPos.x;
                    _deathPoseScratch.anchorZ = enemy.targetPos.z;
                    const eRes = EnemyDeathAnimator.update(_deathPoseScratch);
                    enemy.mesh.userData._ragDir = eRes.ragDir;
                } else {
                    _color.setHex(enemy.color || 0xffffff).multiplyScalar(0.3);
                    resetMaterialEmissive(enemy);
                    setBaseColor(enemy, _color);

                    // Keep the exact collapsed ground pose without snapping upright or sinking into the floor!
                    _qHeading.setFromAxisAngle(_axisY, headingYaw);
                    _qPitch.setFromAxisAngle(_axisX, -Math.PI * 0.5);
                    enemy.mesh.quaternion.copy(_qHeading).multiply(_qPitch);
                    enemy.mesh.position.x = enemy.targetPos.x;
                    enemy.mesh.position.y = floorY + (isBoss ? 0.52 : 0.22);
                    enemy.mesh.position.z = enemy.targetPos.z;
                    enemy.deathState = EnemyDeathState.DEAD;
                }
                break;
            }

            case EnemyDeathState.FROZEN: {
                enemy.mesh.userData._finalDeathState = EnemyDeathState.FROZEN;
                // Keep frozen zombie completely upright & immobile encased in glossy transparent ice!
                enemy.deathVel.set(0, 0, 0);
                enemy.velocity.set(0, 0, 0);
                const standingY = floorY + (enemy.originalScale || 1.0);
                enemy.mesh.position.y = standingY;

                if (!enemy.mesh.userData._iceShell) {
                    const { geo, mat } = getFrozenIceShellAssets();
                    const shell = new THREE.Mesh(geo, mat);
                    const s = enemy.originalScale || 1.0;
                    const ws = (enemy.widthScale || 1.0) * s;
                    shell.position.set(enemy.mesh.position.x, floorY, enemy.mesh.position.z);
                    shell.rotation.y = headingYaw;
                    shell.scale.set(ws, s, ws);
                    shell.renderOrder = 3;
                    shell.matrixAutoUpdate = false;
                    shell.updateMatrix();
                    scene.add(shell);
                    enemy.mesh.userData._iceShell = shell;
                }

                // Auto-shatter after 35s so frozen statues never permanently exhaust the enemy pool
                if (age >= 35000) {
                    EnemyManager.shatterFrozenEnemy(enemy, callbacks);
                }
                break;
            }

            case EnemyDeathState.SHOT:
            case EnemyDeathState.GENERIC:
            case EnemyDeathState.FALL:
            default: {
                enemy.mesh.userData._finalDeathState = enemy.deathState;
                // Ballistic gravity fall + damped floor bounce (gameplay knockback impulse)
                enemy.deathVel.y -= 30.0 * delta;
                enemy.mesh.position.addScaledVector(enemy.deathVel, delta);

                const groundSettleY = floorY + (isBoss ? 0.52 : 0.22);
                if (enemy.mesh.position.y <= groundSettleY) {
                    enemy.mesh.position.y = groundSettleY;

                    let landedInWater = false;
                    if (enemy.deathVel.y < -5.0 && water) {
                        if (water.sampleWaterStatic(enemy.mesh.position.x, enemy.mesh.position.z)) {
                            landedInWater = true;
                            water.spawnRipple(enemy.mesh.position.x, enemy.mesh.position.z, renderTime, 1.2);
                            if (callbacks.spawnParticle) callbacks.spawnParticle(enemy.mesh.position.x, _buoyancyResult.baseWaterLevel, enemy.mesh.position.z, FXParticleType.SPLASH, 4);
                        }
                    }

                    if (enemy.deathVel.y < -1.8) {
                        if (enemy.deathVel.y < -3.5) {
                            GamePlaySounds.playBodyFall(landedInWater, enemy.mesh.position);
                        }
                        enemy.deathVel.y = -enemy.deathVel.y * 0.24;
                        enemy.deathVel.x *= 0.55;
                        enemy.deathVel.z *= 0.55;
                    } else {
                        const fric = Math.exp(-10.0 * delta);
                        enemy.deathVel.x *= fric;
                        enemy.deathVel.z *= fric;
                        enemy.deathVel.y = 0;
                    }
                }

                // Shared SSoT 360° gravity ragdoll rotation & BossRig limb physics!
                _deathPoseScratch.mesh = enemy.mesh;
                _deathPoseScratch.deathState = EnemyDeathState.SHOT;
                _deathPoseScratch.ageMs = age;
                _deathPoseScratch.deathStartMs = enemy.deathTimer;
                _deathPoseScratch.renderTimeMs = renderTime;
                _deathPoseScratch.delta = delta;
                _deathPoseScratch.seed = enemy.poolId;
                _deathPoseScratch.baseY = enemy.baseY || floorY;
                _deathPoseScratch.floorY = floorY;
                _deathPoseScratch.waterLevelY = floorY;
                _deathPoseScratch.scale = enemy.originalScale || 1.0;
                _deathPoseScratch.isBoss = isBoss;
                _deathPoseScratch.fallForward = !!enemy.fallForward;
                _deathPoseScratch.headingYaw = headingYaw;
                _deathPoseScratch.rig = enemy.mesh.userData?.rig || null;
                _deathPoseScratch.scene = scene;
                _deathPoseScratch.spawnParticle = callbacks.spawnParticle || null;
                _deathPoseScratch.externalBallistics = true;
                _deathPoseScratch.anchorX = enemy.targetPos.x;
                _deathPoseScratch.anchorZ = enemy.targetPos.z;
                const sRes = EnemyDeathAnimator.update(_deathPoseScratch);
                enemy.mesh.userData._ragDir = sRes.ragDir;

                if (age > 1550) {
                    enemy.mesh.position.y = groundSettleY;
                    enemy.deathState = EnemyDeathState.DEAD;
                }
                break;
            }
        }
    },

    cleanupDeadEnemies: (
        session: GameSessionLogic,
        delta: number,
        simTime: number
    ) => {
        const scene = session.engine.scene;
        const state = session.state;
        const enemySystem = session.systems.enemySystem as any;
        const rewardXP = enemySystem?.callbacks?.rewardXP || state.callbacks?.rewardXP;
        const onBossKilled = enemySystem?.callbacks?.onBossKilled || state.callbacks?.onBossKilled;

        let i = 0;
        while (i < activeCount) {
            const enemy = activeEnemies[i];

            if (enemy.deathState === EnemyDeathState.ALIVE) {
                const playerPos = state.player.position;
                if (playerPos && (enemy.statusFlags & EnemyFlags.BOSS) === 0) {
                    const dx = enemy.mesh.position.x - playerPos.x;
                    const dz = enemy.mesh.position.z - playerPos.z;
                    const distSq = dx * dx + dz * dz;

                    if (distSq > SPATIAL_CONFIG.AI_HIBERNATION_RADIUS_SQ) {
                        EnemyManager.recycleEnemy(i);
                        continue;
                    }
                }
                i++;
                continue;
            }

            if (!enemy.deathTimer) {
                enemy.deathTimer = simTime;
                enemy.targetPos.copy(enemy.mesh.position);
                enemy.baseY = enemy.mesh.position.y;
            }

            const shouldCleanup = (enemy.deathState === EnemyDeathState.DEAD) || (enemy.statusFlags & (EnemyFlags.EXPLODED | EnemyFlags.GIBBED)) !== 0;

            if (shouldCleanup) {
                if (rewardXP) rewardXP(enemy.xp || 10);

                if ((enemy.statusFlags & EnemyFlags.BOSS) !== 0 && enemy.bossId !== undefined && enemy.bossId !== -1) {
                    if (onBossKilled) onBossKilled(enemy.bossId);
                    LootSystem.spawnScrapExplosion(scene, enemy.mesh.position.x, enemy.mesh.position.z, 500);
                } else if (Math.random() < 0.15) {
                    LootSystem.spawnScrapExplosion(scene, enemy.mesh.position.x, enemy.mesh.position.z, 1 + Math.floor(Math.random() * 5));
                }

                if (enemy.indicatorRing?.parent) enemy.indicatorRing.parent.remove(enemy.indicatorRing);

                // --- CORPSE HANDLING ---
                // Do not show corpse if the enemy was exploded, gibbed, or turned to ash:
                const isExploded = (enemy.statusFlags & EnemyFlags.EXPLODED) !== 0;
                const isAsh = (enemy.statusFlags & EnemyFlags.ASH_PERMANENT) !== 0;
                const isGibbed = (enemy.statusFlags & EnemyFlags.GIBBED) !== 0;

                if (!isExploded && !isAsh && !isGibbed) {
                    EnemyManager.createCorpse(enemy);
                }

                // --- RECYCLE (Swap-and-Go) ---
                EnemyManager.recycleEnemy(i);
            } else {
                i++;
            }
        }
    }
};

// --- INITIALIZE AI CALLBACKS ---
_aiContext.onEffectTick = (enemy: Enemy, type: EnemyEffectType) => {
    const pos = enemy.mesh.position;

    if (!_aiContext.spawnParticle) return;

    switch (type) {
        case EnemyEffectType.STUN:
            _aiContext.spawnParticle(pos.x, pos.y + 1.8, pos.z, FXParticleType.ENEMY_EFFECT_STUN, 1, undefined, undefined, 0xffff00, 0.3);
            break;
        case EnemyEffectType.FLAME:
            _v1.set(pos.x + (Math.random() - 0.5) * 0.5, pos.y + 1.8, pos.z + (Math.random() - 0.5) * 0.5);
            _aiContext.spawnParticle(_v1.x, _v1.y, _v1.z, FXParticleType.ENEMY_EFFECT_FLAME, 1);
            break;
        case EnemyEffectType.SPARK:
            _v1.set(pos.x + (Math.random() - 0.5) * 0.4, pos.y + 1.8 + Math.random() * 0.4, pos.z + (Math.random() - 0.5) * 0.4);
            _aiContext.spawnParticle(_v1.x, _v1.y, _v1.z, FXParticleType.ENEMY_EFFECT_SPARK, 1);
            break;
    }
};