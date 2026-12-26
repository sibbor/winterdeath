import * as THREE from 'three';
import { ZOMBIE_TYPES, BOSSES } from '../../content/constants';
import { ModelFactory, GEOMETRY, MATERIALS } from '../../utils/assets';
import { Enemy, AIState, EnemyDeathState, EnemyType, EnemyFlags, ENEMY_HP, ENEMY_SPEED, ENEMY_XP, ENEMY_BODY_MASS, ENEMY_BODY_WEIGHT, NoiseType, EnemyGrowlType } from '../../entities/enemies/EnemyTypes';
import { BossID } from '../../game/session/SectorTypes';
import { WinterEngine } from '../../core/engine/WinterEngine';
import { KMH_TO_MS } from '../../content/constants';
import { DamageID } from '../../entities/player/CombatTypes';
import { applyCollisionResolution } from '../../core/world/CollisionResolution';

let _nextPoolId = 0;
const _spawnResV = new THREE.Vector3();

/**
 * EnemySpawner System
 * Handles the creation of new enemies and the "re-speccing" of recycled entities.
 */
export const EnemySpawner = {
    /**
     * Logic to decide which type of zombie should spawn based on current game state.
     * Extracted from spawn() to allow EnemyManager to know the type BEFORE picking from pool.
     */
    determineType: (bossSpawned: boolean): EnemyType => {
        // Difficulty modifier: If a boss is out, we primarily spawn Walkers to avoid chaos
        if (bossSpawned) return EnemyType.WALKER;

        const rand = Math.random();
        // Probabilities: Walker 70%, Runner 15%, Tank 10%, Bloater 5%
        if (rand > 0.90) return EnemyType.BLOATER;
        if (rand > 0.80) return EnemyType.TANK;
        if (rand > 0.65) return EnemyType.RUNNER;
        return EnemyType.WALKER;
    },

    /**
     * Applies/Overwrites an existing enemy object with stats from a specific type.
     * This is the "DNA-reset" that makes Object Pooling safe.
     */
    applyTypeStats: (e: Enemy, typeKey: EnemyType) => {
        const isBoss = (typeKey === EnemyType.BOSS);
        const typeData = isBoss ? BOSSES[0] : ((ZOMBIE_TYPES as any)[typeKey] || ZOMBIE_TYPES.WALKER);

        // Identity & Core Stats (O(1) SMI lookup)
        e.type = typeKey;
        e.maxHp = ENEMY_HP[typeKey];
        e.hp = e.maxHp;
        e.speed = ENEMY_SPEED[typeKey] * KMH_TO_MS;
        e.xp = ENEMY_XP[typeKey];
        e.color = typeData.color.num;
        e.attacks = typeData.attacks || [];

        // Zero-GC: Clear Float32Array
        if (e.attackCooldowns) e.attackCooldowns.fill(0);

        // Visual Transformation Data
        e.originalScale = typeData.scale || 1.0;
        e.widthScale = typeData.widthScale || 1.0;
        e.baseY = e.originalScale;
        e.bodyMass = ENEMY_BODY_MASS[typeKey];
        e.bodyWeight = ENEMY_BODY_WEIGHT[typeKey];
        // Normalize hitbox to prevent extremely thin hitboxes on high-widthScale variants
        e.hitRadius = 0.5 * e.originalScale * Math.max(0.7, e.widthScale);
        e.statusFlags = isBoss ? EnemyFlags.BOSS : 0;

        if (e.indicatorRing) {
            e.indicatorRing.visible = false;
        }

        e.burnSource = DamageID.NONE;
        e.burnDuration = 0;
        e.burnTickTimer = 0;
        e.lastBurnTick = 0;
    },

    /** Spawn a new enemy from the pool. */
    spawn: (
        scene: THREE.Scene,
        playerPos: THREE.Vector3,
        forcedType?: EnemyType,
        forcedPos?: THREE.Vector3,
        bossSpawned: boolean = false,
        isWarmup: boolean = false,
        enemyCount: number = 0,
        isForced: boolean = false
    ): Enemy | null => {
        if (!isWarmup && !isForced && enemyCount >= 100) {
            console.warn(`[Spawner] Ignoring spawn request! Max limit reached (100).`);
            return null;
        }

        let x: number, z: number;
        if (forcedPos) {
            // Spread them out significantly if force-spawned, otherwise physics will explode!
            x = forcedPos.x + (Math.random() - 0.5) * 8;
            z = forcedPos.z + (Math.random() - 0.5) * 8;
        } else {
            const angle = Math.random() * Math.PI * 2;
            // Increased distance to ensure spawns happen outside the camera frustum (~70-80 units)
            const dist = 75 + Math.random() * 35;
            x = playerPos.x + Math.cos(angle) * dist;
            z = playerPos.z + Math.sin(angle) * dist;
        }

        const typeKey = (forcedType !== undefined) ? forcedType : EnemySpawner.determineType(bossSpawned);
        const typeData = (ZOMBIE_TYPES as any)[typeKey] || ZOMBIE_TYPES.WALKER;

        // Resolve collision at spawn point to prevent spawning inside objects (VINTERDÖD STABILIZATION)
        if (!isWarmup) {
            const engine = WinterEngine.getInstance();
            const streamer = engine?.systems.worldStreamer;
            if (streamer) {
                const obsPool = streamer.getObstaclePool();
                const poolIdx = obsPool.nextIndex();
                streamer.getNearbyObstacles(x, z, 15.0, poolIdx);
                const nearbyObs = obsPool.getPool(poolIdx);
                const obsCount = obsPool.getCount(poolIdx);

                _spawnResV.set(x, 0, z);
                const rad = 0.5 * (typeData.scale || 1.0) * Math.max(0.7, typeData.widthScale || 1.0);

                let resolved = false;
                for (let i = 0; i < obsCount; i++) {
                    const obs = nearbyObs[i];
                    if (obs && applyCollisionResolution(_spawnResV, rad, obs)) {
                        resolved = true;
                    }
                }
                if (resolved) {
                    x = _spawnResV.x;
                    z = _spawnResV.z;
                }
            }
        }

        const spawnScale = typeData.scale || 1.0;
        const g = ModelFactory.createZombie(typeKey, typeData);
        g.position.set(x, spawnScale, z);
        g.visible = true;

        const ashPile = g.getObjectByName('AshPile');
        scene.add(g);

        const currentPoolId = _nextPoolId++;

        const body = g.children.find((c: any) => c.userData?.isBody) || null;
        g.userData.cachedBody = body;

        // V8 Shape Locking: All properties declared explicitly as SMIs or pre-allocated objects
        const baseScale = (typeData.scale || 1.0) * (typeData.widthScale || 1.0);
        const enemy: Enemy = {
            id: `z_${currentPoolId}`,
            poolId: currentPoolId,
            mesh: g,
            indicatorRing: null as any,
            ashPile: (ashPile as THREE.Object3D) || null,
            bodyMesh: body,

            type: typeKey,
            maxHp: ENEMY_HP[typeKey],
            hp: ENEMY_HP[typeKey],
            speed: ENEMY_SPEED[typeKey] * KMH_TO_MS,
            xp: ENEMY_XP[typeKey],
            color: typeData.color.num,
            attacks: typeData.attacks || [],
            attackCooldowns: new Float32Array(32),
            abilityCooldown: 0,

            originalScale: typeData.scale || 1.0,
            widthScale: typeData.widthScale || 1.0,
            bodyMass: ENEMY_BODY_MASS[typeKey],
            bodyWeight: ENEMY_BODY_WEIGHT[typeKey],
            hitRadius: 0.5 * (typeData.scale || 1.0) * Math.max(0.7, typeData.widthScale || 1.0),
            combatRadius: 1.2 * baseScale,
            state: AIState.IDLE,
            idleTimer: 1.0 + Math.random() * 2.0,
            searchTimer: 0,
            spawnPos: new THREE.Vector3(x, 0, z),
            lastSeenTime: 0,
            lastKnownPosition: new THREE.Vector3(x, 0, z),
            hearingThreshold: 1.0,
            awareness: 0,
            lastHeardNoiseType: NoiseType.NONE,
            bossId: BossID.NONE,
            hitTime: 0,
            hitRenderTime: 0,
            lastStepTime: 0,
            lastTackleTime: 0,
            lastVehicleHit: 0,
            currentAttackIndex: -1,
            attackTimer: 0,
            burnTickTimer: 0,
            lastBurnTick: 0,
            burnDuration: 0,
            burnSource: DamageID.NONE,
            blindDuration: 0,
            slowDuration: 0,
            stunDuration: 0,
            grappleDuration: 0,
            explosionTimer: 0,
            velocity: new THREE.Vector3(0, 0, 0),
            knockbackVel: new THREE.Vector3(0, 0, 0),
            deathVel: new THREE.Vector3(0, 0, 0),
            targetPos: new THREE.Vector3(),
            spinVel: new THREE.Vector3(),
            hitDir: new THREE.Vector3(),
            prevP: new THREE.Vector3(0, -1000, 0),
            animStartPos: new THREE.Vector3(),
            swingX: 0,
            swingZ: 0,
            swingVelX: 0,
            swingVelZ: 0,
            animRotX: 0,
            animRotZ: 0,
            baseY: spawnScale,
            originalColor: typeData.color.num,
            lastAIState: AIState.IDLE,
            lastGrappleDmg: 0,
            lastDamageType: DamageID.NONE,
            lastHitWasHighImpact: false,
            deathTimer: 0,
            hasLastTrailPos: false,
            lastTrailPos: new THREE.Vector3(),
            fallForward: Math.random() > 0.5,
            bloodSpawned: false,
            lastKnockback: 0,
            deathState: EnemyDeathState.ALIVE,
            statusFlags: 0,
            swimDistance: 0,
            maxSwimDistance: 1 + Math.random() * 4,
            drownTimer: 0,
            drownDmgTimer: 0,
            fallStartY: 0,
            lastObsQueryPos: new THREE.Vector3(0, -1000, 0),
            cachedObstacles: new Array(16),
            cachedObstacleCount: 0,
            _accumulatedDamage: 0,
            _lastDamageTextTime: 0,
            attackOffset: 0,
            currentChunkKey: 0,
            bucketIndex: -1,
            _sqf: 0,
            _internalBucketIdx: -1
        };

        const s = enemy.originalScale;
        const w = enemy.widthScale;
        g.scale.set(s * w, s, s * w);
        g.userData.entity = enemy;

        const enemyIndicatorRing = new THREE.Group();
        enemyIndicatorRing.userData.isEnemyRingGroup = true;
        enemyIndicatorRing.rotation.x = -Math.PI / 2;
        enemyIndicatorRing.position.y = 0.2; // Match family ring height
        enemyIndicatorRing.visible = false;

        const fillMat = MATERIALS.enemyRingFill.clone();
        const fill = new THREE.Mesh(GEOMETRY.enemyRingFill, fillMat);
        enemyIndicatorRing.add(fill);

        const borderMat = MATERIALS.enemyRingBorder.clone();
        const border = new THREE.Mesh(GEOMETRY.enemyRingBorder, borderMat);
        enemyIndicatorRing.add(border);

        g.add(enemyIndicatorRing);
        enemy.indicatorRing = enemyIndicatorRing as any;

        if (!isWarmup && (WinterEngine.getInstance().systems.performanceMonitor?.aiLoggingEnabled ?? true)) {
            console.log(`[EnemySpawner] Spawns ${EnemyType[typeKey]}_${enemy.id} at (${x.toFixed(1)}, ${z.toFixed(1)})`);
        }

        return enemy;
    },

    /** Specialized spawn for Boss entities. */
    spawnBoss: (scene: THREE.Scene, pos: { x: number, z: number }, bossData: any): Enemy => {
        const boss = ModelFactory.createBoss('Boss', bossData);
        const scale = bossData.scale || 3.0;
        const widthMod = bossData.widthScale || 1.0;
        const baseScale = scale * widthMod;

        boss.scale.set(scale * widthMod, scale, scale * widthMod);
        boss.position.set(pos.x, scale, pos.z);
        scene.add(boss);

        const currentPoolId = _nextPoolId++;

        const body = boss.children.find((c: any) => c.userData?.isBody) || null;
        boss.userData.cachedBody = body;

        // V8 Shape Locking: All properties declared explicitly as SMIs or pre-allocated objects
        const enemy: Enemy = {
            id: `boss_${bossData.id}_${currentPoolId}`,
            poolId: currentPoolId,
            mesh: boss,
            indicatorRing: null as any,
            ashPile: null,
            bodyMesh: body,
            type: EnemyType.BOSS,
            statusFlags: EnemyFlags.BOSS,
            hp: bossData.hp,
            maxHp: bossData.hp,
            speed: bossData.speed * KMH_TO_MS,
            xp: 3000,
            color: bossData.color.num,
            originalScale: scale,
            widthScale: widthMod,
            bodyMass: bossData.bodyMass || (scale * widthMod),
            bodyWeight: bossData.bodyWeight || 350.0,
            hitRadius: 0.5 * scale * Math.max(0.8, widthMod),
            combatRadius: 1.2 * baseScale,
            state: AIState.IDLE,
            idleTimer: 2.0,
            searchTimer: 0,
            attackCooldowns: new Float32Array(32),
            abilityCooldown: 0,
            spawnPos: new THREE.Vector3(pos.x, 0, pos.z),
            lastSeenTime: 0,
            lastKnownPosition: new THREE.Vector3(pos.x, 0, pos.z),
            hearingThreshold: 1.5,
            awareness: 0.2,
            lastHeardNoiseType: NoiseType.NONE,
            bossId: bossData.id,
            hitTime: 0,
            hitRenderTime: 0,
            lastStepTime: 0,
            lastTackleTime: 0,
            lastVehicleHit: 0,
            attacks: bossData.attacks || [],
            currentAttackIndex: -1,
            attackTimer: 0,
            burnTickTimer: 0,
            lastBurnTick: 0,
            burnDuration: 0,
            burnSource: DamageID.NONE,
            blindDuration: 0,
            slowDuration: 0,
            stunDuration: 0,
            grappleDuration: 0,
            explosionTimer: 0,
            velocity: new THREE.Vector3(0, 0, 0),
            knockbackVel: new THREE.Vector3(0, 0, 0),
            deathVel: new THREE.Vector3(0, 0, 0),
            targetPos: new THREE.Vector3(),
            spinVel: new THREE.Vector3(),
            hitDir: new THREE.Vector3(),
            prevP: new THREE.Vector3(0, -1000, 0),
            animStartPos: new THREE.Vector3(),
            swingX: 0,
            swingZ: 0,
            swingVelX: 0,
            swingVelZ: 0,
            animRotX: 0,
            animRotZ: 0,
            baseY: 0,
            originalColor: bossData.color.num,
            lastAIState: AIState.IDLE,
            lastGrappleDmg: 0,
            lastDamageType: DamageID.NONE,
            lastHitWasHighImpact: false,
            deathTimer: 0,
            hasLastTrailPos: false,
            lastTrailPos: new THREE.Vector3(),
            fallForward: false,
            bloodSpawned: false,
            lastKnockback: 0,
            deathState: EnemyDeathState.ALIVE,
            swimDistance: 0,
            maxSwimDistance: 1 + Math.random() * 4,
            drownTimer: 0,
            drownDmgTimer: 0,
            fallStartY: 0,
            lastObsQueryPos: new THREE.Vector3(0, -1000, 0),
            cachedObstacles: new Array(16),
            cachedObstacleCount: 0,
            _accumulatedDamage: 0,
            _lastDamageTextTime: 0,
            attackOffset: 0,
            currentChunkKey: 0,
            bucketIndex: -1,
            _sqf: 0,
            _internalBucketIdx: -1
        };

        boss.userData.entity = enemy;

        // Ensure boss has an indicator ring for its special attacks
        const bossIndicatorRing = new THREE.Group();
        bossIndicatorRing.userData.isEnemyRingGroup = true;
        bossIndicatorRing.rotation.x = -Math.PI / 2;
        bossIndicatorRing.position.y = 0.2; // Match family ring height
        bossIndicatorRing.visible = false;

        const fillMat = MATERIALS.enemyRingFill.clone();
        const fill = new THREE.Mesh(GEOMETRY.enemyRingFill, fillMat);
        bossIndicatorRing.add(fill);

        const borderMat = MATERIALS.enemyRingBorder.clone();
        const border = new THREE.Mesh(GEOMETRY.enemyRingBorder, borderMat);
        bossIndicatorRing.add(border);

        boss.add(bossIndicatorRing);
        enemy.indicatorRing = bossIndicatorRing as any;

        if (WinterEngine.getInstance().systems.performanceMonitor?.aiLoggingEnabled ?? true) {
            console.log(`[Spawner] Spawns BOSS at (${pos.x.toFixed(1)}, ${pos.z.toFixed(1)})`);
        }
        return enemy;
    },
};
