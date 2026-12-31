import * as THREE from 'three';
import { Enemy, ENEMY_DETECTION, NoiseType, NOISE_RADIUS, SEARCH_TIMERS, AIState, EnemyFlags, EnemyType } from '../entities/enemies/EnemyTypes';
import { WorldStreamer } from '../core/world/WorldStreamer';
import { EnemyManager } from '../entities/enemies/EnemyManager';
import { System, SystemID } from './System';
import { WildlifeSystem } from './WildlifeSystem';
import { NpcSystem } from './NpcSystem';
import { RuntimeStressHarness } from '../utils/debug/RuntimeStressHarness';
import { DiscoveryType } from '../components/ui/hud/game/HudTypes';
import { GameSessionLogic } from '../game/session/GameSessionLogic';

export interface NoiseEvent {
    pos: THREE.Vector3;
    type: NoiseType;
    radius: number;
    timestamp: number;
}

export class EnemyDetectionSystem implements System {
    readonly systemId = SystemID.ENEMY_DETECTION;
    id = 'enemy_detection_system';
    enabled = true;
    persistent = false;
    isFixedStep = true;

    // --- ZERO-GC NOISE POOL ---
    private readonly maxNoises = 32;
    private readonly noiseEvents: NoiseEvent[];
    private activeNoiseCount: number = 0;

    private session!: GameSessionLogic;

    // Pre-allocated vectors for Zero-GC
    private _vStart = new THREE.Vector3();
    private _vEnd = new THREE.Vector3();
    private _vDir = new THREE.Vector3();
    private _vForward = new THREE.Vector3();

    constructor() {
        this.noiseEvents = new Array(this.maxNoises);
        for (let i = 0; i < this.maxNoises; i++) {
            this.noiseEvents[i] = {
                pos: new THREE.Vector3(),
                type: 0,
                radius: 0,
                timestamp: 0
            };
        }
    }

    public attach() { }
    public detach() { }

    public init(session: GameSessionLogic) {
        this.session = session;
        this.activeNoiseCount = 0;
    }

    public clear() {
        this.activeNoiseCount = 0;
    }

    /**
         * Broadcasts a noise event for enemies to hear. 
         * Uses Spatial Merging to automatically throttle high-frequency events (like automatic gunfire or vehicles) without allocating new memory.
         */
    makeNoise(pos: THREE.Vector3, type: NoiseType = NoiseType.OTHER, customRadius?: number) {
        let radius = customRadius;
        if (radius === undefined) {
            radius = NOISE_RADIUS[type] || 30;
        }

        const simTime = this.session.state.simTime;
        WildlifeSystem.notifyNoise(pos.x, pos.z, radius);
        NpcSystem.notifyNoise(pos.x, pos.z, radius);

        // --- CENTRALIZED THROTTLING (SPATIAL MERGING) ---
        for (let i = 0; i < this.activeNoiseCount; i++) {
            const evt = this.noiseEvents[i];

            if (evt.type === type) {
                const distSq = evt.pos.distanceToSquared(pos);
                if (distSq < 25.0) {
                    evt.pos.copy(pos);
                    evt.timestamp = simTime;
                    return;
                }
            }
        }

        if (this.activeNoiseCount < this.maxNoises) {
            const evt = this.noiseEvents[this.activeNoiseCount];
            evt.pos.copy(pos);
            evt.type = type;
            evt.radius = radius;
            evt.timestamp = simTime;
            this.activeNoiseCount++;

            // --- STRESS HARNESS: MONITOR NOISE POOL STARVATION ---
            RuntimeStressHarness.checkPoolCapacity("NoiseEventPool", this.activeNoiseCount, this.maxNoises);
        }
    }

    /**
     * Determines if an enemy has direct line of sight to the player utilizing SpatialGrid occlusion.
     */
    canSeePlayer(enemy: Enemy, playerPos: THREE.Vector3, streamer: WorldStreamer): boolean {
        // Blinded enemies (e.g. Flashbang) cannot visually acquire the player
        if ((enemy.statusFlags & EnemyFlags.BLINDED) !== 0) {
            return false;
        }

        const dx = playerPos.x - enemy.mesh.position.x;
        const dz = playerPos.z - enemy.mesh.position.z;
        // Top-down 2D horizontal distance (bosses stand at y=scale 3.0-3.5m; including dy made stealth/close FOV mathematically impossible!)
        const distSq2D = dx * dx + dz * dz;

        const isBoss = (enemy.statusFlags & EnemyFlags.BOSS) !== 0;
        const stealthRadiusSq = isBoss ? 64.0 : ENEMY_DETECTION.STEALTH_ZONE_RADIUS_SQ; // Bosses have 8m 360° awareness

        // Early Out: Stealth Zone (360 degrees aware)
        if (distSq2D < stealthRadiusSq) {
            return true;
        }

        // Early Out: Beyond Visual Range (Bosses see further across arenas)
        const visualRangeSq = isBoss ? 1600.0 : ENEMY_DETECTION.VISUAL_RANGE_SQ;
        if (distSq2D > visualRangeSq) {
            return false;
        }

        // FOV Check using pure 2D yaw trigonometry dot product (Zero-GC, immune to boss height)
        const invDist = 1.0 / Math.sqrt(distSq2D);
        this._vDir.set(dx * invDist, 0, dz * invDist);
        const yaw = enemy.mesh.rotation.y;
        this._vForward.set(Math.sin(yaw), 0, Math.cos(yaw));

        if (this._vForward.dot(this._vDir) < ENEMY_DETECTION.FOV_COS) {
            return false; // Player is outside FOV cone
        }

        // Raycast Check using WorldStreamer Path Query (Zero-GC)
        this._vStart.copy(enemy.mesh.position);
        this._vStart.y += 1.5; // Eye height
        this._vEnd.copy(playerPos);
        this._vEnd.y += 1.0; // Player torso height

        const pool = streamer.getObstaclePool();
        const poolIdx = pool.nextIndex();
        streamer.getObstaclesInPath(this._vStart, this._vEnd, poolIdx);

        // If any obstacle intersects the path segment, line-of-sight is blocked.
        // O(1) mathematical occlusion replaces the heavy Three.js Raycaster allocation.
        return pool.getCount(poolIdx) === 0;
    }

    update(session: GameSessionLogic, delta: number, simTime: number, renderTime: number) {
        if (!session || !session.state) return;
        const state = session.state;
        const playerPos: THREE.Vector3 = state.player.position;

        const enemies = EnemyManager.getActiveEnemies();
        const activeCount = EnemyManager.getActiveCount();
        const streamer: WorldStreamer = session.systems.worldStreamer;

        if (!streamer || activeCount === 0) return;

        // 1. Cleanup stale noise events FIRST using Swap-and-Go to save inner loop cycles
        for (let i = this.activeNoiseCount - 1; i >= 0; i--) {
            const evt = this.noiseEvents[i];
            if (simTime - evt.timestamp > 200) {
                // Swap with last active
                const lastIdx = this.activeNoiseCount - 1;
                if (i < lastIdx) {
                    const lastEvt = this.noiseEvents[lastIdx];
                    // Swap the object references in the pool
                    this.noiseEvents[lastIdx] = evt;
                    this.noiseEvents[i] = lastEvt;
                }
                this.activeNoiseCount--;
            }
        }

        // Calculate a repeating staggered index 0, 1, or 2 based on current time
        const frameIndex = (simTime * 0.06 | 0) % 3;

        for (let i = 0; i < activeCount; i++) {
            const e = enemies[i];

            if ((e.statusFlags & EnemyFlags.DEAD) !== 0) continue;

            const waveDisabled = e.isWaveEnemy && session.state?.sectorState?.waveDisabled;
            if (waveDisabled) {
                e.awareness = 0;
                if (e.state !== AIState.IDLE && e.state !== AIState.WANDER) {
                    e.state = AIState.IDLE;
                    e.idleTimer = 1.0;
                }
                continue;
            }

            // Zero-GC: hoist isAggressive once per enemy to avoid duplicate branch evaluation
            // in both the visual and audio check blocks below.
            const isAggressive = e.state === AIState.ATTACK_CHARGE || e.state === AIState.ATTACKING || e.state === AIState.GRAPPLE;

            // 2. VISUAL CHECK (Staggered 3-frame spread)
            if ((i % 3) === frameIndex) {
                if (this.canSeePlayer(e, playerPos, streamer)) {
                    e.lastKnownPosition.copy(playerPos);
                    e.searchTimer = 0;
                    e.awareness = 1.0;
                    e.lastSeenTime = simTime;
                    if (!isAggressive) e.state = AIState.CHASE;

                    // --- Discovery Logic ---
                    if ((e.statusFlags & EnemyFlags.BOSS) !== 0) {
                        const sectorIndex = session.sectorId;
                        session.systems.discovery!.handleDiscovery(session, DiscoveryType.BOSS, sectorIndex);
                    } else {
                        session.systems.discovery!.handleDiscovery(session, DiscoveryType.ZOMBIE, e.type);
                    }
                }
            }

            // 3. AUDIO CHECK - Skip if currently attacking or grappling.
            // Normal noises yield to direct visual pursuit, while throwable distractions
            // (Grenade, Molotov, Flashbang) can pull enemies off-target to investigate!
            const seesPlayer = simTime - (e.lastSeenTime || 0) < 500 && e.awareness > 0.8;

            if (!isAggressive && this.activeNoiseCount > 0) {
                const hearingThreshold = e.hearingThreshold || 1.0;

                for (let j = 0; j < this.activeNoiseCount; j++) {
                    const evt = this.noiseEvents[j];

                    // Determine if this noise is a distracting throwable explosion/impact
                    const isDistraction = evt.type === NoiseType.GRENADE ||
                        evt.type === NoiseType.MOLOTOV ||
                        evt.type === NoiseType.FLASHBANG;

                    // Non-distraction noises are ignored while the enemy already has clear sight of the player
                    if (seesPlayer && !isDistraction) continue;

                    const effectiveRadius = evt.radius * hearingThreshold;
                    const dx = evt.pos.x - e.mesh.position.x;
                    const dz = evt.pos.z - e.mesh.position.z;
                    const distSq = dx * dx + dz * dz;

                    if (distSq <= effectiveRadius * effectiveRadius) {
                        e.lastKnownPosition.copy(evt.pos);
                        e.lastHeardNoiseType = evt.type;
                        e.awareness = 1.0;

                        // If it's a throwable distraction, force them to search/investigate the noise position, even if in CHASE.
                        // Zero-GC: Write directly to rotation.y (deferred yaw) instead of calling
                        // setFromEuler inside the inner loop — EnemyAI.update() syncs quaternions each frame.
                        if (isDistraction) {
                            e.state = AIState.SEARCH;
                            e.searchTimer = SEARCH_TIMERS[evt.type] || ENEMY_DETECTION.SEARCH_DURATION;
                            e.lastSeenTime = 0;
                            e.mesh.rotation.y = Math.atan2(dx, dz);
                            break;
                        }

                        if (e.state === AIState.IDLE || e.state === AIState.WANDER || e.state === AIState.SEARCH) {
                            e.state = AIState.SEARCH;
                            e.searchTimer = SEARCH_TIMERS[evt.type] || ENEMY_DETECTION.SEARCH_DURATION;
                            e.lastSeenTime = 0;
                            e.mesh.rotation.y = Math.atan2(dx, dz);
                            break;
                        }
                    }
                }
            }
        }
    }
}
