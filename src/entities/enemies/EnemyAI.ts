import * as THREE from 'three';
import { WinterEngine } from '../../core/engine/WinterEngine';
import { Enemy, AIState, EnemyEffectType, EnemyDeathState, EnemyType, EnemyFlags, ENEMY_ATTACK_RANGE, SEARCH_TIMERS, EnemyGrowlType } from '../../entities/enemies/EnemyTypes';
import { DamageID, EnemyAttackType } from '../../entities/player/CombatTypes';
import { EnemyAttackHandler } from './EnemyAttackHandler';
import { EnemyStatusFX, EnemyStatusFXContext } from './EnemyStatusFX';
import { WorldStreamer } from '../../core/world/WorldStreamer';
import { WEAPONS } from '../../content/weapons';
import { haptic } from '../../utils/HapticManager';
import { WeaponSounds, EnemySounds } from '../../utils/audio/AudioLib';
import { audioEngine } from '../../utils/audio/AudioEngine';
import { NpcSystem } from '../../systems/NpcSystem';

const _feastTargetPos = new THREE.Vector3();
import { WaterSystem, _buoyancyResult, WaterSplashType } from '../../systems/WaterSystem';
import { PlayerStatusFlags } from '../../types/CareerStats';
import { SoundID } from '../../utils/audio/AudioTypes';
import { EnemyAnimator } from './EnemyAnimator';
import { NoiseType } from '../../entities/enemies/EnemyTypes';
import { DataResolver } from '../../core/data/DataResolver';
import { DamageType } from '../../entities/player/CombatTypes';
import { NavigationSystem } from '../../systems/NavigationSystem';
import { applyCollisionResolution } from '../../core/world/CollisionResolution';
import { FXParticleType } from '../../types/FXTypes';
import { StatusEffectID } from '../../types/StatusEffects';
import { COMBAT, PHYSICS } from '../../content/constants';
import { ENEMY_DETECTION } from '../../entities/enemies/EnemyTypes';
import { SystemID } from '../../systems/SystemID';

const _waterCheckResult = { flatDepth: 0 };

// --- PERFORMANCE SCRATCHPADS (Zero-GC) ---
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _v4 = new THREE.Vector3();
const _wanderTarget = new THREE.Vector3();

// --- RE-ENTRANCY SAFE ISOLATED REGISTERS FOR moveEntity ---
const _mv1 = new THREE.Vector3();
const _mv2 = new THREE.Vector3();
const _mv3 = new THREE.Vector3();

// Zero-GC scratch context for 1:1 shared EnemyStatusFX
const _statusFxCtx: EnemyStatusFXContext = {
    scene: null as any,
    x: 0,
    feetY: 0,
    z: 0,
    height: 2.4,
    scale: 1,
    isBoss: false,
    flags: 0,
    spawnParticle: null as any,
    playAudio: false,
};

// --- PRE-CALCULATED CONSTANTS ---
const TWO_PI = Math.PI * 2;
const SEPARATION_RADIUS = 1.5;
const SEPARATION_RADIUS_SQ = SEPARATION_RADIUS * SEPARATION_RADIUS;

// Zero-GC staggered separation cache (indexed by poolId & 2047)
const SEP_CACHE_MASK = 2047;
const _sepCacheX = new Float32Array(SEP_CACHE_MASK + 1);
const _sepCacheZ = new Float32Array(SEP_CACHE_MASK + 1);

export const logStateChange = (simTime: number, e: Enemy, newState: AIState, reason?: string) => {
    const engine = WinterEngine.getInstance();

    if (!(engine.systems.performanceMonitor?.aiLoggingEnabled ?? false)) return;
    const typeName = DataResolver.getEnemyName(e.type, e.bossId);
    console.log(`[EnemyAI] ${typeName} ${e.id} changed state: ${AIState[e.state]} -> ${AIState[newState]} ${reason ? `(${reason})` : ''}`);
};

export const EnemyAI = {
    systemId: SystemID.ENEMY_AI,
    id: 'enemy_ai',

    updateEnemy: (
        enemy: Enemy,
        playerPos: THREE.Vector3,
        playerStatusFlags: number,
        streamer: WorldStreamer,
        isDead: boolean,
        callbacks: {
            handlePlayerHit: (damage: number, attacker: any, damageType: DamageType, damageSource: DamageID, isDoT?: boolean, effectType?: StatusEffectID, duration?: number, intensity?: number, specificAttackType?: EnemyAttackType) => boolean;
            handleEnemyHit: (enemy: Enemy, amount: number, damageType: DamageType, damageSource: DamageID, isHighImpact?: boolean, attributionOverride?: DamageID) => boolean;
            onEffectTick: (e: Enemy, type: EnemyEffectType) => void;
            playSound: (id: SoundID) => void;
            spawnParticle: (x: number, y: number, z: number, type: FXParticleType, count: number, mesh?: THREE.Object3D | null, vel?: THREE.Vector3, color?: number, scale?: number, life?: number, weight?: number) => void;
            applyExternalForce?: (force: THREE.Vector3, factor: number) => void;
            queryEnemies?: (pos: THREE.Vector3, radius: number, outPoolIdx: number) => void;
        },
        water: WaterSystem | null,
        ground: any, // GroundSystem
        session: any,
        delta: number,
        simTime: number,
        renderTime: number
    ) => {
        const engine = session.engine;

        const dx0 = enemy.mesh.position.x - playerPos.x;
        const dz0 = enemy.mesh.position.z - playerPos.z;
        let distSq = dx0 * dx0 + dz0 * dz0;

        if (enemy.deathState === EnemyDeathState.DEAD || !enemy.mesh) return;

        // --- AI LoD (Level of Detail) TIERS (+50% Distance) ---
        const isTier1 = distSq < 1406;
        const isTier2 = !isTier1 && distSq < 5625;
        const isTier3 = !isTier1 && !isTier2 && distSq < 14400;
        const isTier4 = !isTier1 && !isTier2 && !isTier3 && distSq <= 22500;

        const frameTick = Math.floor(simTime * 0.06);
        const frameOffset = (frameTick + (enemy.poolId % 60));

        if (distSq > 22500 &&
            enemy.deathState === EnemyDeathState.ALIVE &&
            (enemy.statusFlags & (EnemyFlags.BURNING | EnemyFlags.DROWNING)) === 0 &&
            (Math.abs(enemy.knockbackVel.x) < 0.1 && Math.abs(enemy.knockbackVel.z) < 0.1) &&
            enemy.stunDuration <= 0
        ) {
            if (enemy.state === AIState.CHASE || enemy.state === AIState.SEARCH) {
                enemy.state = AIState.IDLE;
            }
            return;
        }

        // --- 1. HANDLE INITIAL DEATH TRIGGER ---
        if (enemy.hp <= 0 && enemy.deathState === EnemyDeathState.ALIVE) {
            const dmgType = enemy.lastDamageType;
            const weapon = (typeof dmgType === 'number' && dmgType < WEAPONS.length) ? WEAPONS[dmgType as number] : null;

            if (engine.systems.performanceMonitor?.aiLoggingEnabled ?? false) {
                const isWeapon = !!weapon;
                const enemyName = DataResolver.getEnemyName(enemy.type, enemy.bossId);
                const cause = isWeapon
                    ? `Weapon (${DataResolver.getWeaponName(dmgType as any)})`
                    : `Effect (${DataResolver.getEffectName(dmgType as any)})`;
                console.log(`[AI] ${EnemyType[enemy.type]}_${enemy.id} killed by: ${cause}`);
            }

            enemy.deathTimer = simTime;
            if (enemy.type === EnemyType.BOSS) {
                EnemyStatusFX.clearBossTint(enemy.mesh, true);
            }

            const baseScale = enemy.originalScale;
            const widthScale = enemy.widthScale;
            enemy.mesh.scale.set(baseScale * widthScale, baseScale, baseScale * widthScale);

            const isHighImpact = enemy.lastHitWasHighImpact;
            let weaponImpact = EnemyDeathState.SHOT;
            if (weapon && weapon.impactType !== undefined) {
                weaponImpact = weapon.impactType;
            }

            // Unified Death Dispatcher
            let finalDeathState = EnemyDeathState.GENERIC;

            switch (dmgType) {
                case DamageID.ARC_CANNON:
                    finalDeathState = EnemyDeathState.ELECTROCUTED;
                    break;

                case DamageID.CRYO_CANNON:
                case DamageID.FROST:
                    finalDeathState = EnemyDeathState.FROZEN;
                    break;

                case DamageID.MOLOTOV:
                case DamageID.FLAMETHROWER:
                case DamageID.BURN:
                    finalDeathState = EnemyDeathState.BURNED;
                    break;

                case DamageID.GRENADE:
                case DamageID.EXPLOSION:
                    finalDeathState = EnemyDeathState.EXPLODED;
                    break;

                default:
                    // Priority-based fallback for complex flags and weapon impact
                    if (enemy.type === EnemyType.BLOATER || (enemy.statusFlags & EnemyFlags.BOSS) !== 0) {
                        // Bloaters ("Bombers") and Bosses always detonate with gore
                        finalDeathState = EnemyDeathState.EXPLODED;
                    } else if (weaponImpact === EnemyDeathState.GIBBED || dmgType === DamageID.SHOTGUN || dmgType === DamageID.REVOLVER) {
                        // Shotgun & Revolver reliably gib enemies on kill
                        finalDeathState = EnemyDeathState.GIBBED;
                    } else if ((playerStatusFlags & PlayerStatusFlags.GIB_MASTER) !== 0 && weapon) {
                        // GIB_MASTER Perk allows ALL shots from ALL projectile weapons to GIB enemies on kill!
                        finalDeathState = EnemyDeathState.GIBBED;
                    } else if (weaponImpact === EnemyDeathState.ELECTROCUTED) {
                        finalDeathState = EnemyDeathState.ELECTROCUTED;
                    } else if ((enemy.statusFlags & EnemyFlags.BURNING) !== 0) {
                        finalDeathState = EnemyDeathState.BURNED;
                    } else if (weapon) {
                        finalDeathState = EnemyDeathState.SHOT;
                    }
            }

            if ((enemy.statusFlags & EnemyFlags.BOSS) !== 0) {
                finalDeathState = EnemyDeathState.GIBBED;
            }

            enemy.deathState = finalDeathState;

            // --- Apply Visual & Physics side effects based on final state ---
            switch (finalDeathState) {
                case EnemyDeathState.ELECTROCUTED:
                    enemy.deathVel.set(0, 0, 0);
                    EnemySounds.playDeath(EnemyDeathState.ELECTROCUTED, enemy.mesh.position);
                    break;

                case EnemyDeathState.FROZEN:
                    enemy.deathVel.set(0, 0, 0);
                    enemy.velocity.set(0, 0, 0);
                    enemy.knockbackVel.set(0, 0, 0);
                    enemy.statusFlags = ((enemy.statusFlags | EnemyFlags.FROSTED) & ~EnemyFlags.BURNING) | 0;
                    enemy.burnDuration = 0;
                    audioEngine.playSpatialSound(SoundID.IMPACT_GLASS, enemy.mesh.position, 0.60, 36.0, 1.25);
                    break;

                case EnemyDeathState.BURNED:
                    EnemySounds.playDeath(EnemyDeathState.BURNED, enemy.mesh.position);
                    break;

                case EnemyDeathState.EXPLODED:
                    // Bloater/Boss Detonation Logic
                    EnemySounds.playDeath(EnemyDeathState.EXPLODED, enemy.mesh.position);
                    if (dmgType !== DamageID.GRENADE) {
                        const pos = enemy.mesh.position;
                        WeaponSounds.playExplosion(pos);
                        haptic.explosion();

                        if (enemy.type === EnemyType.BLOATER && callbacks.queryEnemies && callbacks.handleEnemyHit) {
                            const radius = 10.0;
                            const damage = 60.0;

                            const pool = streamer.getEnemyPool();
                            const poolIdx = pool.nextIndex();
                            callbacks.queryEnemies(pos, radius + 3.0, poolIdx);

                            const nearby = pool.getPool(poolIdx);
                            const nearCount = pool.getCount(poolIdx);
                            const radSq = radius * radius;

                            for (let i = 0; i < nearCount; i++) {
                                const other = nearby[i];
                                if (other === enemy || other.hp <= 0) continue;

                                _v1.subVectors(other.mesh.position, pos);
                                _v1.y = 0;
                                const dSq = _v1.lengthSq();
                                const totalRad = radius + (other.originalScale * 0.5);

                                if (dSq < totalRad * totalRad) {
                                    callbacks.handleEnemyHit(other, damage, DamageType.EXPLOSION, DamageID.EXPLOSION, true);
                                    const force = 25.0 * (1.0 - Math.min(1.0, dSq / radSq));
                                    const mass = other.originalScale * other.widthScale;
                                    _v2.copy(_v1).normalize().multiplyScalar(force / mass).setY(2.0);
                                    other.knockbackVel.add(_v2);
                                }
                            }
                        }
                        engine?.triggerHitStop(enemy.type === EnemyType.BLOATER ? 40 : 50);
                    }
                    break;

                case EnemyDeathState.GIBBED:
                    // Do NOT set EnemyFlags.GIBBED prematurely here — EnemyManager.gibEnemy() sets it
                    // AFTER spawning gore chunks, blood splatters & decals (otherwise cleanupDeadEnemies
                    // immediately recycles the enemy on the same tick before gibEnemy() runs!).
                    EnemySounds.playDeath(EnemyDeathState.GIBBED, enemy.mesh.position);
                    break;

                case EnemyDeathState.SHOT:
                default:
                    EnemySounds.playDeath(EnemyDeathState.SHOT, enemy.mesh.position);
                    _v1.subVectors(enemy.mesh.position, playerPos).normalize();
                    _v2.copy(_v1).negate();

                    const forwardMomentum = enemy.velocity.dot(_v2);
                    enemy.fallForward = forwardMomentum > 1.5;
                    enemy.deathVel.copy(enemy.velocity).multiplyScalar(0.1);

                    const impactForce = weapon ? weapon.damage * 0.15 : 2.0;
                    enemy.deathVel.addScaledVector(_v1, impactForce).setY((weapon && weapon.damage > 20) ? 3.5 : 2.0);
                    break;
            }

            // Heavy Kill Hit-stop for Tanks
            if (enemy.type === EnemyType.TANK) {
                engine?.triggerHitStop(45);
                haptic.impact(0.8);
            }

            return;
        }

        if (enemy.deathState !== EnemyDeathState.ALIVE) return;

        // --- 2. POOLING SCALE RECOVERY ---
        const targetScaleY = enemy.originalScale;
        if (Math.abs(enemy.mesh.scale.y - targetScaleY) > 0.05) {
            const w = enemy.widthScale;
            enemy.mesh.scale.set(targetScaleY * w, targetScaleY, targetScaleY * w);
            enemy.mesh.visible = true;
        }

        // --- 3. STATUS EFFECTS (1:1 SSoT EnemyStatusFX + Burn DoT Tick) ---
        handleStatusEffects(enemy, delta, simTime, renderTime, distSq, engine?.scene, callbacks);

        let checkedWaterThisFrame = false;

        // --- 4. MASS-BASED KNOCKBACK PHYSICS ---
        if (enemy.knockbackVel.lengthSq() > 0.001) {
            if (!(enemy.statusFlags & EnemyFlags.KNOCKED_BACK)) {
                enemy.statusFlags |= EnemyFlags.KNOCKED_BACK;
            }

            // --- Apply pure velocity (EnemyManager already divided by mass!) ---
            enemy.mesh.position.addScaledVector(enemy.knockbackVel, delta);

            // --- Snappy, heavy gravity (Increased to 65 for grit) ---
            enemy.knockbackVel.y -= 65 * delta;

            // --- Friction (Horizontal only) ---
            const mass = enemy.bodyMass;
            const frictionMult = ((enemy.statusFlags & EnemyFlags.RAGDOLLING) || !(enemy.statusFlags & EnemyFlags.AIRBORNE)) ? 12.0 : 2.5;
            const friction = 1.0 + (mass * frictionMult);
            const drag = Math.max(0, 1 - friction * delta);
            enemy.knockbackVel.x *= drag;
            enemy.knockbackVel.z *= drag;

            // Track peak height for fall damage
            if (enemy.mesh.position.y > (enemy.fallStartY || 0)) {
                enemy.fallStartY = enemy.mesh.position.y;
            }
            enemy.statusFlags |= EnemyFlags.AIRBORNE;

            // 4. Floor Collision & Landing Logic
            const isRagdolling = (enemy.statusFlags & EnemyFlags.RAGDOLLING) !== 0 || enemy.deathState !== EnemyDeathState.ALIVE;
            const floorY = ground.getGroundHeight(enemy.mesh.position.x, enemy.mesh.position.z, session);
            const standingFloorY = floorY + (enemy.originalScale || 1.0);
            if (enemy.mesh.position.y <= standingFloorY) {
                const peakY = enemy.fallStartY || standingFloorY;
                enemy.mesh.position.y = standingFloorY;
                enemy.baseY = standingFloorY;
                enemy.statusFlags &= ~EnemyFlags.AIRBORNE;
                enemy.fallStartY = 0;

                // Interaction: Water splashes or Fall damage (fast O(1) static check, no Gerstner wave needed!)
                if (water) {
                    const landedInWater = water.sampleWaterStatic(enemy.mesh.position.x, enemy.mesh.position.z);
                    checkedWaterThisFrame = true;
                    if (landedInWater) {
                        water.spawnRipple(enemy.mesh.position.x, enemy.mesh.position.z, renderTime, 1.5);
                        callbacks.spawnParticle(enemy.mesh.position.x, _buoyancyResult.baseWaterLevel, enemy.mesh.position.z, FXParticleType.SPLASH, 8);
                        if (callbacks.playSound) callbacks.playSound(SoundID.WATER_SPLASH);
                    }
                }

                // Apply fall damage if not in water
                const fallHeight = peakY - floorY;
                if (isRagdolling && (!water || !_buoyancyResult.inWater) && fallHeight > 0.5) {
                    const fallRatio = fallHeight * (enemy.bodyWeight / 75.0);
                    const fallDamage = Math.min(enemy.maxHp * 0.95, fallRatio * fallRatio * 15);

                    const isAttributedSource = (
                        enemy.lastKnockback === DamageID.RUSH ||
                        enemy.lastKnockback === DamageID.DODGE ||
                        enemy.lastKnockback === DamageID.VEHICLE ||
                        enemy.lastKnockback === DamageID.VEHICLE_RAM ||
                        enemy.lastKnockback === DamageID.VEHICLE_PUSH ||
                        enemy.lastKnockback === DamageID.VEHICLE_SPLATTER
                    );
                    const sourceId = isAttributedSource ? enemy.lastKnockback : DamageID.PHYSICAL;

                    if (callbacks.handleEnemyHit) {
                        callbacks.handleEnemyHit(enemy, fallDamage, DamageType.PHYSICAL, sourceId, true);
                    } else {
                        enemy.hp -= fallDamage;
                    }

                    // High Fall Landing Stun (Stay Down)
                    if (fallHeight > 2.5) {
                        enemy.stunDuration = Math.max(enemy.stunDuration, 2.0);
                        if (callbacks.playSound) callbacks.playSound(SoundID.IMPACT_METAL);
                    }

                    if (callbacks.spawnParticle) {
                        callbacks.spawnParticle(enemy.mesh.position.x, floorY + 0.5, enemy.mesh.position.z, FXParticleType.BLOOD_SPLATTER, Math.floor(fallHeight * 4));
                    }

                    if (enemy.hp <= 0 && enemy.deathState === EnemyDeathState.ALIVE) {
                        enemy.deathState = EnemyDeathState.FALL;
                    }
                }

                // Dodge / Rush knockup landing: lie flat on the ground for 2–3 seconds before getting back up!
                if (
                    enemy.deathState === EnemyDeathState.ALIVE &&
                    (enemy.lastKnockback === DamageID.DODGE || enemy.lastKnockback === DamageID.RUSH)
                ) {
                    enemy.stunDuration = 2.0 + Math.random() * 1.0;
                    enemy.statusFlags |= (EnemyFlags.STUNNED | EnemyFlags.RAGDOLLING);
                    enemy.spinVel.set(0, 0, 0);
                    enemy.mesh.position.y = floorY + 0.18 * enemy.originalScale;
                    enemy.mesh.rotation.x = -Math.PI * 0.5;
                    enemy.mesh.rotation.z = 0;
                    enemy.mesh.quaternion.setFromEuler(enemy.mesh.rotation);
                }

                enemy.knockbackVel.set(0, 0, 0);
            }
        } else {
            enemy.statusFlags &= ~EnemyFlags.KNOCKED_BACK;
            if ((enemy.statusFlags & EnemyFlags.AIRBORNE) !== 0) {
                enemy.statusFlags &= ~EnemyFlags.AIRBORNE;
                enemy.fallStartY = 0;
            }
        }

        // --- 5. WATER STATE EVALUATION (Fast trig-free static check — works for tall Bosses too!) ---
        if (water) {
            const isBoss = (enemy.statusFlags & EnemyFlags.BOSS) !== 0;
            const inWater = checkedWaterThisFrame
                ? _buoyancyResult.inWater
                : water.sampleWaterStatic(enemy.mesh.position.x, enemy.mesh.position.z);

            if (inWater) {
                const flatDepth = _buoyancyResult.flatDepth;
                _waterCheckResult.flatDepth = flatDepth;
                enemy.statusFlags |= EnemyFlags.IN_WATER;

                // Extinguish burning enemies cleanly upon entering water (steam hiss + smoke puff!)
                if ((enemy.statusFlags & EnemyFlags.BURNING) !== 0) {
                    enemy.statusFlags &= ~EnemyFlags.BURNING;
                    enemy.burnDuration = 0;
                    if (callbacks.playSound) callbacks.playSound(SoundID.STEAM_HISS);
                    if (callbacks.spawnParticle) {
                        callbacks.spawnParticle(enemy.mesh.position.x, _buoyancyResult.baseWaterLevel + 0.6, enemy.mesh.position.z, FXParticleType.SMOKE, 5);
                    }
                }

                if (isBoss) {
                    // Bosses NEVER drown: they descend onto the lakebed and wade straight through the water!
                    enemy.statusFlags &= ~EnemyFlags.DROWNING;
                    enemy.swimDistance = 0;
                    if (flatDepth > 0.4) enemy.statusFlags |= EnemyFlags.WADING;
                    else enemy.statusFlags &= ~EnemyFlags.WADING;

                    const targetBedY = _buoyancyResult.groundY + (enemy.originalScale || 3.0);
                    enemy.baseY = targetBedY;
                    if ((enemy.statusFlags & EnemyFlags.AIRBORNE) === 0 && enemy.state !== AIState.ATTACKING && enemy.state !== AIState.ATTACK_CHARGE) {
                        enemy.mesh.position.y = THREE.MathUtils.lerp(enemy.mesh.position.y, targetBedY, Math.min(1.0, 6.0 * delta));
                    }
                } else {
                    if (flatDepth > 0.4 && flatDepth <= 1.25) enemy.statusFlags |= EnemyFlags.WADING;
                    else enemy.statusFlags &= ~EnemyFlags.WADING;

                    const inDeepWater = flatDepth > 1.25;
                    if (inDeepWater && (enemy.statusFlags & EnemyFlags.DROWNING) === 0) {
                        enemy.swimDistance += enemy.velocity.length() * delta;
                        if (enemy.swimDistance > enemy.maxSwimDistance) {
                            enemy.statusFlags |= EnemyFlags.DROWNING;
                            if (callbacks.playSound) callbacks.playSound(SoundID.WATER_SPLASH);
                        }
                    } else if (!inDeepWater) {
                        enemy.swimDistance = 0;
                        enemy.statusFlags &= ~EnemyFlags.DROWNING;
                    }
                }

                // Direct Zero-GC movement ripples/splashes (replaces duplicate spatial query in WaterSystem!)
                if (distSq < 1225.0) { // Within 35m of player
                    const ud = enemy.mesh.userData;
                    const ex = enemy.mesh.position.x;
                    const ez = enemy.mesh.position.z;
                    const lx = ud._lastWaterX ?? (ex + 99);
                    const lz = ud._lastWaterZ ?? (ez + 99);
                    const wdx = ex - lx;
                    const wdz = ez - lz;
                    if (wdx * wdx + wdz * wdz > 0.49) {
                        water.emitSplash(isBoss ? WaterSplashType.BOSS_STEP : WaterSplashType.STEP, ex, ez, renderTime, isBoss ? 1.1 : 0.85);
                        ud._lastWaterX = ex;
                        ud._lastWaterZ = ez;
                    }
                }
            } else {
                enemy.statusFlags &= ~(EnemyFlags.IN_WATER | EnemyFlags.WADING | EnemyFlags.DROWNING);
                enemy.swimDistance = 0;
                const groundY = ground.getGroundHeight(enemy.mesh.position.x, enemy.mesh.position.z, session) + (enemy.originalScale || 1.0);
                enemy.baseY = groundY;
                if (enemy.mesh.position.y < groundY) {
                    enemy.mesh.position.y = THREE.MathUtils.lerp(enemy.mesh.position.y, groundY, 8 * delta);
                    if (enemy.mesh.position.y > groundY - 0.01) enemy.mesh.position.y = groundY;
                }
            }
        }

        // --- 6. DROWNING (Zombies thrash, roll/list violently & flail arms while splashing) ---
        if ((enemy.statusFlags & EnemyFlags.DROWNING) !== 0 && enemy.deathState === EnemyDeathState.ALIVE) {
            enemy.drownTimer += delta;
            const dPhase = enemy.drownTimer * 9.5 + (enemy.id ? enemy.id.charCodeAt(enemy.id.length - 1) : 0);

            if (water) {
                // Bob frantically up and down in the water as they struggle
                const bob = Math.sin(dPhase * 1.15) * 0.22;
                const targetY = _buoyancyResult.waterLevel - 0.32 + bob;
                enemy.mesh.position.y = THREE.MathUtils.lerp(enemy.mesh.position.y, targetY, Math.min(1.0, 6 * delta));
            }

            // Dramatic listing/rolling body thrash ("kränga med kroppen")
            const targetRollZ = Math.sin(dPhase) * 0.56 + Math.cos(dPhase * 1.7) * 0.18;
            const targetPitchX = -0.32 + Math.sin(dPhase * 0.78) * 0.42;
            enemy.mesh.rotation.z = THREE.MathUtils.lerp(enemy.mesh.rotation.z, targetRollZ, Math.min(1.0, 12 * delta));
            enemy.mesh.rotation.x = THREE.MathUtils.lerp(enemy.mesh.rotation.x, targetPitchX, Math.min(1.0, 12 * delta));
            enemy.mesh.rotation.y += Math.sin(dPhase * 0.6) * 2.2 * delta;

            const dj = delta * 60;
            enemy.mesh.position.x += Math.sin(dPhase * 1.3) * 0.045 * dj;
            enemy.mesh.position.z += Math.cos(dPhase * 1.1) * 0.045 * dj;

            enemy.drownDmgTimer += delta;
            if (enemy.drownDmgTimer >= 0.16) {
                enemy.drownDmgTimer = 0;
                if (water) water.spawnRipple(enemy.mesh.position.x, enemy.mesh.position.z, renderTime, 1.35);
                callbacks.spawnParticle(enemy.mesh.position.x, _buoyancyResult.waterLevel, enemy.mesh.position.z, FXParticleType.SPLASH, 6);
                if (Math.random() < 0.35 && callbacks.playSound) callbacks.playSound(SoundID.WATER_SPLASH);

                // Single authoritative HP decrement via handleEnemyHit (fixes 2x double damage!)
                const tickDmg = enemy.maxHp * 0.05;
                if (callbacks.handleEnemyHit) {
                    callbacks.handleEnemyHit(enemy, tickDmg, DamageType.DROWNING, DamageID.DROWNING);
                } else {
                    enemy.hp -= tickDmg;
                }

                if (enemy.hp <= 0 && enemy.deathState === EnemyDeathState.ALIVE) {
                    if (engine.systems.performanceMonitor?.aiLoggingEnabled ?? false) {
                        console.log(`[AI] ${EnemyType[enemy.type]}_${enemy.id} killed by: Environment (DROWNED)`);
                    }
                    enemy.deathTimer = simTime;
            if (enemy.type === EnemyType.BOSS) {
                EnemyStatusFX.clearBossTint(enemy.mesh, true);
            }
                    enemy.lastDamageType = DamageID.DROWNING;
                    enemy.deathState = EnemyDeathState.DROWNED;
                    enemy.velocity.set(0, 0, 0);
                    enemy.knockbackVel.set(0, 0, 0);
                    EnemySounds.playDeath(EnemyDeathState.DROWNED, enemy.mesh.position);
                }
            }
            return;
        }

        // --- 6.5 STATUS TIMERS & COOLDOWNS ---
        if (enemy.slowDuration > 0) {
            enemy.slowDuration -= delta;
            enemy.statusFlags |= EnemyFlags.SLOWED;
            if (enemy.slowDuration <= 0) {
                enemy.slowDuration = 0;
                enemy.statusFlags &= ~(EnemyFlags.SLOWED | EnemyFlags.FROSTED);
            }
        } else {
            enemy.statusFlags &= ~(EnemyFlags.SLOWED | EnemyFlags.FROSTED);
        }
        if (enemy.blindDuration > 0) {
            enemy.blindDuration -= delta;
            if (enemy.blindDuration <= 0) {
                enemy.blindDuration = 0;
                enemy.statusFlags &= ~EnemyFlags.BLINDED;
            }
        } else {
            enemy.statusFlags &= ~EnemyFlags.BLINDED;
        }
        if (enemy.burnDuration > 0) {
            enemy.burnDuration -= delta;
            if (enemy.burnDuration <= 0) {
                enemy.burnDuration = 0;
                enemy.statusFlags &= ~EnemyFlags.BURNING;
            }
        }

        if (enemy.attackTimer > 0) {
            enemy.attackTimer -= (delta * (session.state.isTimeFrozen ? 0 : 1));
            if (isNaN(enemy.attackTimer)) enemy.attackTimer = 0;
            if (enemy.attackTimer < 0) enemy.attackTimer = 0;
        }

        // Visual & acoustic perception is updated centrally on a staggered 3-frame pass by EnemyDetectionSystem.
        const waveDisabled = enemy.isWaveEnemy && session.state?.sectorState?.waveDisabled;

        if (enemy.awareness > 0 && !session.state.isTimeFrozen) {
            enemy.awareness = Math.max(0, enemy.awareness - delta * 0.15);
        }

        if (enemy.abilityCooldown > 0) enemy.abilityCooldown = Math.max(0, enemy.abilityCooldown - delta);

        for (let i = 0; i < enemy.attacks.length; i++) {
            const atkType = enemy.attacks[i].type;
            const cd = enemy.attackCooldowns[atkType];
            if (cd !== 0) {
                enemy.attackCooldowns[atkType] = Math.max(0, cd - delta * 1000);
            }
        }

        // --- 7. STUNS & RAGDOLLS ---
        if (enemy.stunDuration > 0) {
            if (!(enemy.statusFlags & EnemyFlags.STUNNED)) {
                enemy.statusFlags |= EnemyFlags.STUNNED;
                if (enemy.state === AIState.ATTACK_CHARGE || enemy.state === AIState.ATTACKING) {
                    enemy.state = AIState.IDLE;
                    enemy.attackTimer = 0;
                    if (enemy.indicatorRing) {
                        enemy.indicatorRing.visible = false;
                        enemy.indicatorRing.matrixAutoUpdate = false;
                    }
                }
            }

            const isAirborne = (enemy.statusFlags & EnemyFlags.AIRBORNE) !== 0;
            // Only count down ground-knockdown timer after landing (so full 2–3s is spent lying on the ground!)
            if (!isAirborne) {
                enemy.stunDuration -= delta;
            }

            if ((enemy.statusFlags & EnemyFlags.RAGDOLLING)) {
                if (isAirborne) {
                    const sVel = enemy.spinVel;
                    enemy.mesh.rotation.x += sVel.x * delta;
                    enemy.mesh.rotation.y += sVel.y * delta;
                    enemy.mesh.rotation.z += sVel.z * delta;
                    enemy.mesh.quaternion.setFromEuler(enemy.mesh.rotation);
                } else {
                    const floorY = ground.getGroundHeight(enemy.mesh.position.x, enemy.mesh.position.z, session);
                    const sVel = enemy.spinVel;
                    sVel.multiplyScalar(Math.max(0, 1 - 10.0 * delta));

                    if (enemy.stunDuration > 0.55) {
                        // Lie flat on the ground for the full knockdown duration
                        enemy.mesh.rotation.x = THREE.MathUtils.lerp(enemy.mesh.rotation.x, -Math.PI * 0.5, Math.min(1.0, 12 * delta));
                        enemy.mesh.rotation.z = THREE.MathUtils.lerp(enemy.mesh.rotation.z, 0, Math.min(1.0, 12 * delta));
                        enemy.mesh.position.y = THREE.MathUtils.lerp(enemy.mesh.position.y, floorY + 0.18 * enemy.originalScale, Math.min(1.0, 12 * delta));
                    } else {
                        // Smoothly stand back up during final 0.55s
                        const recoveryProgress = 1.0 - Math.max(0, enemy.stunDuration) / 0.55;
                        enemy.mesh.rotation.x = THREE.MathUtils.lerp(-Math.PI * 0.5, 0, recoveryProgress);
                        enemy.mesh.rotation.z = THREE.MathUtils.lerp(enemy.mesh.rotation.z, 0, recoveryProgress);
                        enemy.mesh.position.y = THREE.MathUtils.lerp(floorY + 0.18 * enemy.originalScale, floorY, recoveryProgress);
                    }
                    enemy.mesh.quaternion.setFromEuler(enemy.mesh.rotation);
                }
            } else {
                const jitterScale = delta * 60;
                enemy.mesh.position.x += (Math.random() - 0.5) * 0.05 * jitterScale;
                enemy.mesh.position.z += (Math.random() - 0.5) * 0.05 * jitterScale;
                enemy.mesh.rotation.y += (Math.random() - 0.5) * 0.5 * jitterScale;
            }

            if (Math.random() < 0.1) callbacks.onEffectTick(enemy, EnemyEffectType.STUN);

            if (enemy.stunDuration <= 0) {
                logStateChange(simTime, enemy, AIState.CHASE);
                enemy.state = AIState.CHASE;
                enemy.statusFlags &= ~(EnemyFlags.RAGDOLLING | EnemyFlags.STUNNED);
                enemy.mesh.rotation.x = 0;
                enemy.mesh.rotation.z = 0;
                enemy.mesh.quaternion.setFromEuler(enemy.mesh.rotation);

                // After getting back up from Dodge/Rush knockup -> 50% speed SLOWED debuff for 5s + orbiting yellow stars!
                if (enemy.lastKnockback === DamageID.DODGE || enemy.lastKnockback === DamageID.RUSH) {
                    enemy.slowDuration = 5.0;
                    enemy.statusFlags |= EnemyFlags.SLOWED;
                    enemy.lastKnockback = DamageID.NONE;
                }
            }
            return;
        } else {
            enemy.statusFlags &= ~EnemyFlags.STUNNED;
        }

        // --- 8. SENSORS & SEPARATION ---
        let seesPlayer = (simTime - (enemy.lastSeenTime || 0) < 500) && enemy.awareness > 0.8 && distSq < 2500;

        const tetherDx = enemy.mesh.position.x - enemy.spawnPos.x;
        const tetherDz = enemy.mesh.position.z - enemy.spawnPos.z;
        const isTethered = enemy.isWaveEnemy && (tetherDx * tetherDx + tetherDz * tetherDz) > 2500.0;
        if (isTethered) {
            seesPlayer = false;
        }

        _v4.set(0, 0, 0);

        const sepSlot = enemy.poolId & SEP_CACHE_MASK;
        let shouldCheckSeparation = isTier1 ? ((frameOffset & 1) === 0) : false;
        if (isTier2) shouldCheckSeparation = (frameOffset % 5 === 0);
        if (isTier3) shouldCheckSeparation = false;

        if (enemy.state !== AIState.ATTACK_CHARGE && enemy.state !== AIState.ATTACKING && enemy.state !== AIState.GRAPPLE) {
            if (shouldCheckSeparation) {
                const pool = streamer.getEnemyPool();
                const poolIdx = pool.nextIndex();
                streamer.getNearbyEnemies(enemy.mesh.position.x, enemy.mesh.position.z, SEPARATION_RADIUS, poolIdx);

                const nearbyEnemies = pool.getPool(poolIdx);
                const nearCount = pool.getCount(poolIdx);

                for (let i = 0; i < nearCount; i++) {
                    const other = nearbyEnemies[i];
                    if (other === enemy || other.deathState !== EnemyDeathState.ALIVE) continue;

                    const odx = enemy.mesh.position.x - other.mesh.position.x;
                    const odz = enemy.mesh.position.z - other.mesh.position.z;
                    const odSq = odx * odx + odz * odz;

                    if (odSq < SEPARATION_RADIUS_SQ && odSq > 0.001) {
                        const pushFactor = (1.0 - (odSq / SEPARATION_RADIUS_SQ)) * 5.0;
                        _v4.x += odx * pushFactor;
                        _v4.z += odz * pushFactor;
                    }
                }
                if (Math.abs(_v4.x) > 0.001 || Math.abs(_v4.z) > 0.001) {
                    const shoveSq = _v4.x * _v4.x + _v4.z * _v4.z;
                    if (shoveSq > 16.0) {
                        const invShove = 4.0 / Math.sqrt(shoveSq);
                        _v4.x *= invShove;
                        _v4.z *= invShove;
                    }
                }
                _sepCacheX[sepSlot] = _v4.x;
                _sepCacheZ[sepSlot] = _v4.z;
            } else if (isTier1 || isTier2) {
                // Reuse staggered separation vector with gentle decay (Zero-GC, half spatial queries)
                _v4.x = _sepCacheX[sepSlot] * 0.85;
                _v4.z = _sepCacheZ[sepSlot] * 0.85;
            }
        }

        const isKnockedBackH = (enemy.knockbackVel.x * enemy.knockbackVel.x + enemy.knockbackVel.z * enemy.knockbackVel.z) > 0.05;

        // --- 9. STATE MACHINE ---
        if (waveDisabled) {
            enemy.awareness = 0;
            if (enemy.state !== AIState.IDLE && enemy.state !== AIState.WANDER) {
                enemy.state = AIState.IDLE;
                enemy.idleTimer = 1.0;
            }
        } else if (isDead && distSq < 576 && (enemy.statusFlags & EnemyFlags.BOSS) === 0 && enemy.state !== AIState.FEAST) {
            // Nearby zombies crowd around and feast on the fallen player's corpse!
            logStateChange(simTime, enemy, AIState.FEAST, 'PLAYER_CORPSE');
            enemy.state = AIState.FEAST;
        } else if (
            !isDead &&
            (enemy.statusFlags & EnemyFlags.BOSS) === 0 &&
            enemy.state !== AIState.FEAST &&
            enemy.awareness < 0.85 &&
            NpcSystem.findFeastTarget(enemy.mesh.position.x, enemy.mesh.position.z, 324, _feastTargetPos)
        ) {
            // Freshly fallen NPC corpse nearby -> zombies crouch and feast for 15s (stealth window!)
            logStateChange(simTime, enemy, AIState.FEAST, 'NPC_CORPSE');
            enemy.state = AIState.FEAST;
        }
        switch (enemy.state) {
            case AIState.IDLE:
                enemy.idleTimer -= delta;
                if (seesPlayer) {
                    logStateChange(simTime, enemy, AIState.CHASE, 'VISUAL');
                    enemy.state = AIState.CHASE;
                    updateLastSeen(enemy, playerPos, simTime);
                    // Spatial aggro vocalization when spotting player!
                    if (enemy.type === EnemyType.BLOATER) {
                        EnemySounds.playBloaterGurgle(enemy.mesh.position);
                    } else {
                        const gType = enemy.type === EnemyType.RUNNER ? EnemyGrowlType.RUNNER : (enemy.type === EnemyType.TANK || (enemy.statusFlags & EnemyFlags.BOSS) !== 0 ? EnemyGrowlType.TANK : EnemyGrowlType.WALKER);
                        EnemySounds.playGrowl(gType, enemy.mesh.position, 0.52);
                    }
                } else if (enemy.awareness > 0) {
                    logStateChange(simTime, enemy, AIState.SEARCH, 'AWARE');
                    enemy.state = AIState.SEARCH;
                    enemy.searchTimer = 5.0;
                } else if (enemy.idleTimer <= 0) {
                    logStateChange(simTime, enemy, AIState.WANDER);
                    enemy.state = AIState.WANDER;

                    const angle = Math.random() * (TWO_PI);
                    const wanderRadius = 5.0 + Math.random() * 5.0;
                    const spawnY = ground.getGroundHeight(enemy.spawnPos.x, enemy.spawnPos.z, session);
                    _v1.set(enemy.spawnPos.x + Math.cos(angle) * wanderRadius, spawnY, enemy.spawnPos.z + Math.sin(angle) * wanderRadius);
                    enemy.velocity.subVectors(_v1, enemy.mesh.position).normalize().multiplyScalar(enemy.speed * 0.5);
                    enemy.searchTimer = 2.0 + Math.random() * 3.0;
                }
                break;

            case AIState.WANDER:
                enemy.searchTimer -= delta;
                if (distSq < 625 && Math.random() < delta * 0.14) {
                    if (enemy.type === EnemyType.BLOATER) EnemySounds.playBloaterGurgle(enemy.mesh.position);
                    else EnemySounds.playIdleGroan(enemy.mesh.position);
                }
                _wanderTarget.set(enemy.mesh.position.x + enemy.velocity.x * delta, enemy.mesh.position.y + enemy.velocity.y * delta, enemy.mesh.position.z + enemy.velocity.z * delta);

                if (!isTier4 && !isKnockedBackH) {
                    moveEntity(enemy, _wanderTarget, delta, enemy.speed * 0.5, streamer, ground, session, _v4, simTime, renderTime, false, isTier1, isTier2, frameOffset);
                }

                const spDx = enemy.mesh.position.x - enemy.spawnPos.x;
                const spDz = enemy.mesh.position.z - enemy.spawnPos.z;
                const distToSpawnSq = spDx * spDx + spDz * spDz;
                if (distToSpawnSq > 144.0) {
                    enemy.velocity.subVectors(enemy.spawnPos, enemy.mesh.position).normalize().multiplyScalar(enemy.speed * 0.5);
                }

                if (seesPlayer) {
                    logStateChange(simTime, enemy, AIState.CHASE, 'VISUAL');
                    enemy.state = AIState.CHASE;
                    updateLastSeen(enemy, playerPos, simTime);
                    // Spatial aggro vocalization when spotting player!
                    if (enemy.type === EnemyType.BLOATER) {
                        EnemySounds.playBloaterGurgle(enemy.mesh.position);
                    } else {
                        const gType = enemy.type === EnemyType.RUNNER ? EnemyGrowlType.RUNNER : (enemy.type === EnemyType.TANK || (enemy.statusFlags & EnemyFlags.BOSS) !== 0 ? EnemyGrowlType.TANK : EnemyGrowlType.WALKER);
                        EnemySounds.playGrowl(gType, enemy.mesh.position, 0.52);
                    }
                } else if (enemy.awareness > 0) {
                    logStateChange(simTime, enemy, AIState.SEARCH, 'AWARE');
                    enemy.state = AIState.SEARCH;
                    enemy.searchTimer = 5.0;
                } else if (enemy.searchTimer <= 0) {
                    logStateChange(simTime, enemy, AIState.IDLE);
                    enemy.state = AIState.IDLE;
                    enemy.idleTimer = 1.0 + Math.random() * 2.0;
                }
                break;

            case AIState.SEARCH:
                enemy.searchTimer -= delta;

                if (seesPlayer) {
                    logStateChange(simTime, enemy, AIState.CHASE, 'VISUAL');
                    enemy.state = AIState.CHASE;
                    updateLastSeen(enemy, playerPos, simTime);
                } else if (enemy.awareness === 1.0) {
                    enemy.searchTimer = enemy.lastHeardNoiseType !== NoiseType.NONE ? (SEARCH_TIMERS[enemy.lastHeardNoiseType] || 5.0) : 5.0;
                    enemy.awareness = 0.99;
                } else if (enemy.searchTimer <= 0) {
                    logStateChange(simTime, enemy, AIState.IDLE);
                    enemy.state = AIState.IDLE;
                    enemy.idleTimer = 1.0 + Math.random() * 2.0;
                } else {
                    const lkDx = enemy.mesh.position.x - enemy.lastKnownPosition.x;
                    const lkDz = enemy.mesh.position.z - enemy.lastKnownPosition.z;
                    const distToLastSq = lkDx * lkDx + lkDz * lkDz;
                    if (distToLastSq > 4.0) {
                        if (!isTier4 && !isKnockedBackH) {
                            moveEntity(enemy, enemy.lastKnownPosition, delta, enemy.speed * 0.8, streamer, ground, session, _v4, simTime, renderTime, false, isTier1, isTier2, frameOffset);
                        }
                    } else {
                        // --- SELF-HEALING LAZY INITIALIZATION ---
                        enemy.localSearchTarget = enemy.localSearchTarget || new THREE.Vector3();

                        const timeInSec = Math.floor(simTime / 1000);
                        if (enemy.localSearchTarget.lengthSq() === 0 || (timeInSec % 3 === 0 && Math.random() > 0.7)) {
                            const angle = Math.random() * (TWO_PI);
                            const searchRad = 4.0 + Math.random() * 4.0;
                            const searchY = ground.getGroundHeight(enemy.lastKnownPosition.x, enemy.lastKnownPosition.z, session);
                            enemy.localSearchTarget.set(
                                enemy.lastKnownPosition.x + Math.cos(angle) * searchRad,
                                searchY,
                                enemy.lastKnownPosition.z + Math.sin(angle) * searchRad
                            );
                        }

                        if (!isTier4 && !isKnockedBackH) {
                            moveEntity(enemy, enemy.localSearchTarget, delta, enemy.speed * 0.6, streamer, ground, session, _v4, simTime, renderTime, false, isTier1, isTier2, frameOffset);
                        }
                        enemy.mesh.rotation.y += delta * 1.5;
                    }
                }
                break;

            case AIState.CHASE:
                if (seesPlayer) {
                    updateLastSeen(enemy, playerPos, simTime);
                } else if (enemy.isWaveEnemy && !isTethered) {
                    const wlDx = enemy.mesh.position.x - enemy.lastKnownPosition.x;
                    const wlDz = enemy.mesh.position.z - enemy.lastKnownPosition.z;
                    if (wlDx * wlDx + wlDz * wlDz < 100.0) {
                        updateLastSeen(enemy, playerPos, simTime);
                    }
                } else if (enemy.awareness === 1.0) {
                    updateLastSeen(enemy, enemy.lastKnownPosition, simTime);
                }

                const shouldGiveUp = isTethered || (!enemy.isWaveEnemy && ((!seesPlayer && simTime - enemy.lastSeenTime > 5000) || distSq > 2500));

                if (shouldGiveUp) {
                    logStateChange(simTime, enemy, AIState.SEARCH);
                    enemy.state = AIState.SEARCH;
                    if (isTethered) {
                        enemy.lastKnownPosition.copy(enemy.spawnPos);
                    }
                    const baseTime = enemy.lastHeardNoiseType !== NoiseType.NONE ? (SEARCH_TIMERS[enemy.lastHeardNoiseType] || 5.0) : 5.0;
                    enemy.searchTimer = isTethered ? 15.0 : baseTime;
                }
                else {
                    if (isDead) {
                        logStateChange(simTime, enemy, AIState.FEAST, 'PLAYER_CORPSE');
                        enemy.state = AIState.FEAST;
                        return;
                    }

                    const target = (seesPlayer) ? playerPos : enemy.lastKnownPosition;
                    const isBossWading = (enemy.statusFlags & EnemyFlags.BOSS) !== 0;
                    let chaseSpeed = ((enemy.statusFlags & EnemyFlags.WADING) !== 0
                        ? enemy.speed * (isBossWading ? 0.75 : 0.6)
                        : enemy.speed);

                    if (!isTier4 && !isKnockedBackH) {
                        moveEntity(enemy, target, delta, chaseSpeed, streamer, ground, session, _v4, simTime, renderTime, true, isTier1, isTier2, frameOffset);

                        const dx = enemy.mesh.position.x - playerPos.x;
                        const dz = enemy.mesh.position.z - playerPos.z;
                        distSq = dx * dx + dz * dz;
                    }

                    const chaseStepInterval = enemy.type === EnemyType.RUNNER ? 250 : 400;
                    if (simTime > enemy.lastStepTime + chaseStepInterval) {
                        enemy.lastStepTime = simTime;
                        // Heavy ground-shaking footsteps for Tanks & Bosses
                        if ((enemy.type === EnemyType.TANK || (enemy.statusFlags & EnemyFlags.BOSS) !== 0) && distSq < 1225) {
                            EnemySounds.playHeavyStep(enemy.mesh.position);
                        }
                        // Organic ambient chase growls / bloater gurgles (rate-limited by spatial debounce)
                        if (distSq < 900 && Math.random() < 0.045) {
                            if (enemy.type === EnemyType.BLOATER) {
                                EnemySounds.playBloaterGurgle(enemy.mesh.position);
                            } else {
                                const gType = enemy.type === EnemyType.RUNNER ? EnemyGrowlType.RUNNER : (enemy.type === EnemyType.TANK ? EnemyGrowlType.TANK : EnemyGrowlType.WALKER);
                                EnemySounds.playGrowl(gType, enemy.mesh.position, 0.36);
                            }
                        }
                    }

                    if (enemy.attacks.length > 0) {
                        let bestAttackIndex = -1;
                        for (let i = 0; i < enemy.attacks.length; i++) {
                            const att = enemy.attacks[i];
                            const cooldown = enemy.attackCooldowns[att.type] || 0;
                            if (cooldown > 0) continue;

                            const rawRange = (att.type === EnemyAttackType.HIT && !att.range)
                                ? ENEMY_ATTACK_RANGE[enemy.type]
                                : (att.range || att.radius || ENEMY_ATTACK_RANGE[enemy.type]);
                            const bufferedRangeSq = (rawRange * COMBAT.HYSTERESIS) * (rawRange * COMBAT.HYSTERESIS);

                            if (distSq < bufferedRangeSq) {
                                bestAttackIndex = i;
                                if (att.type !== EnemyAttackType.HIT) break;
                            }
                        }

                        if (bestAttackIndex !== -1) {
                            const att = enemy.attacks[bestAttackIndex];
                            enemy.currentAttackIndex = bestAttackIndex;
                            enemy.targetPos.copy(playerPos);
                            enemy.animStartPos.copy(enemy.mesh.position);

                            if (att.chargeTime && att.chargeTime > 0) {
                                logStateChange(simTime, enemy, AIState.ATTACK_CHARGE);
                                enemy.state = AIState.ATTACK_CHARGE;
                                enemy.attackTimer = Math.max(0.016, att.chargeTime * 0.001);
                            } else {
                                const success = EnemyAttackHandler.executeAttack(enemy, att, distSq, playerPos, streamer, callbacks, delta, simTime, renderTime);

                                if (success && enemy.state === AIState.CHASE) {
                                    logStateChange(simTime, enemy, AIState.ATTACKING);
                                    enemy.state = AIState.ATTACKING;
                                    enemy.attackTimer = Math.max(0.016, (att.activeTime || 500) * 0.001);
                                }
                            }
                        }
                    }
                }
                break;

            case AIState.ATTACK_CHARGE:
                if (enemy.attackTimer !== -1) {
                    const att = enemy.attacks[enemy.currentAttackIndex!];

                    if (!isTier4 && !isKnockedBackH) {
                        const isBossMeleeCharge = (enemy.statusFlags & EnemyFlags.BOSS) !== 0 && att && att.type === EnemyAttackType.HIT;
                        const chargeMoveScale = isBossMeleeCharge ? 0.65 : 0.25;
                        moveEntity(enemy, playerPos, delta, enemy.speed * chargeMoveScale, streamer, ground, session, _v4, simTime, renderTime, true, isTier1, isTier2, frameOffset);

                        const dx = enemy.mesh.position.x - playerPos.x;
                        const dz = enemy.mesh.position.z - playerPos.z;
                        distSq = dx * dx + dz * dz;
                    }

                    if (enemy.attackTimer <= 0) {
                        const prevState = enemy.state;
                        const success = EnemyAttackHandler.executeAttack(enemy, att, distSq, playerPos, streamer, callbacks, delta, simTime, renderTime);

                        if (success && enemy.state === prevState) {
                            logStateChange(simTime, enemy, AIState.ATTACKING);
                            enemy.state = AIState.ATTACKING;
                            enemy.attackTimer = Math.max(0.016, (att.activeTime || 100) * 0.001);
                        } else if (!success && enemy.state === prevState) {
                            logStateChange(simTime, enemy, AIState.CHASE, 'ATTACK_FAILED_RANGE');
                            enemy.state = AIState.CHASE;
                        }
                    }
                }
                break;

            case AIState.ATTACKING:
                if (enemy.attackTimer !== -1) {
                    const att = enemy.attacks[enemy.currentAttackIndex!];

                    if (!isTier4 && !isKnockedBackH) {
                        if (att && att.type === EnemyAttackType.JUMP && (enemy as any)._jumpActive) {
                            // Ballistic leap toward the LOCKED landing point (NO mid-air homing — player can dodge/sidestep!)
                            const tx = (enemy as any)._jumpTargetX ?? enemy.mesh.position.x;
                            const tz = (enemy as any)._jumpTargetZ ?? enemy.mesh.position.z;
                            const remDx = tx - enemy.mesh.position.x;
                            const remDz = tz - enemy.mesh.position.z;
                            const remDist = Math.hypot(remDx, remDz);
                            if (remDist > 0.12) {
                                const totalActiveSec = Math.max(0.15, (att.activeTime || 800) * 0.001);
                                const leapSpeed = Math.max(enemy.speed * 1.15, ((enemy as any)._jumpTravelDist || 5.0) / totalActiveSec);
                                _v3.set(tx, enemy.mesh.position.y, tz);
                                moveEntity(enemy, _v3, delta, leapSpeed, streamer, ground, session, _v4, simTime, renderTime, true, isTier1, isTier2, frameOffset);
                            }
                        } else {
                            moveEntity(enemy, playerPos, delta, enemy.speed * 0.15, streamer, ground, session, _v4, simTime, renderTime, true, isTier1, isTier2, frameOffset);
                        }

                        const dx = enemy.mesh.position.x - playerPos.x;
                        const dz = enemy.mesh.position.z - playerPos.z;
                        distSq = dx * dx + dz * dz;
                    }

                    if (att && att.activeTime) {
                        EnemyAttackHandler.updateContinuousAttack(enemy, att, playerPos, callbacks, delta, simTime, renderTime);
                    }

                    if (enemy.attackTimer <= 0) {
                        if (att && att.type === EnemyAttackType.JUMP) {
                            (enemy as any)._jumpActive = false;
                            enemy.attackCooldowns[att.type] = att.cooldown;

                            // Strict body-to-body landing contact radius (1.75m) — NOT takeoff range (6m)!
                            // If the player moved away from the locked landing spot, the Runner cleanly misses.
                            const LAND_HIT_RADIUS_SQ = 1.75 * 1.75;
                            if (distSq <= LAND_HIT_RADIUS_SQ) {
                                const hitLanded = callbacks.handlePlayerHit(att.damage, enemy, DamageType.PHYSICAL, DamageID.PHYSICAL, false, att.effect, att.effectDuration, att.effectDamage, att.type);
                                if (hitLanded && enemy.type === EnemyType.RUNNER) {
                                    logStateChange(simTime, enemy, AIState.GRAPPLE, 'JUMP_LANDED');
                                    enemy.state = AIState.GRAPPLE;
                                    enemy.statusFlags |= EnemyFlags.GRAPPLING;
                                    enemy.grappleDuration = 1.5 + Math.random() * 0.5;
                                    enemy.attackTimer = -1;
                                    break;
                                } else if (!hitLanded && callbacks.spawnParticle) {
                                    // Runner pounce was dodged/parried — recoil past player
                                    callbacks.spawnParticle(playerPos.x, playerPos.y + 1.1, playerPos.z, FXParticleType.SPARK, 6, undefined, undefined, 0xa8e6ff, 0.85);
                                }
                            } else if (callbacks.spawnParticle) {
                                // Runner missed the leap — snow puff where it actually landed!
                                callbacks.spawnParticle(enemy.mesh.position.x, enemy.mesh.position.y + 0.15, enemy.mesh.position.z, FXParticleType.SNOW_PUFF, 5, undefined, undefined, 0xd8e6f2, 0.9);
                            }
                        }

                        logStateChange(simTime, enemy, AIState.CHASE, 'VISUAL');
                        enemy.state = AIState.CHASE;
                    }
                }
                break;

            case AIState.GRAPPLE:
                enemy.grappleDuration -= delta;

                const isRushing = (playerStatusFlags & 16) !== 0;
                const isDodging = (playerStatusFlags & 256) !== 0;

                if (isRushing || isDodging || enemy.grappleDuration <= 0 || isDead) {
                    const reason = isRushing ? 'STRUGGLED_FREE' : (isDodging ? 'DODGED_FREE' : (isDead ? 'DIED' : 'TIMEOUT'));
                    logStateChange(simTime, enemy, AIState.CHASE, reason);

                    enemy.state = AIState.CHASE;
                    enemy.statusFlags &= ~EnemyFlags.GRAPPLING;
                    enemy.grappleDuration = 0;
                    enemy.attackCooldowns[EnemyAttackType.BITE] = 3000;
                    enemy.mesh.rotation.x = 0;
                    _v1.copy(enemy.mesh.position);
                    _v2.copy(enemy.prevP);
                    enemy.prevP.copy(_v1);
                    enemy.prevP.set(0, -1000, 0);
                    break;
                }

                const neckHeight = 1.6;
                const orbitDist = enemy.attackOffset;
                const prevP = enemy.prevP;

                if (prevP.y < -500) {
                    prevP.copy(playerPos);
                    _v1.set(0, 0, 0);
                } else {
                    _v1.subVectors(playerPos, prevP);
                    prevP.copy(playerPos);
                }

                _v2.subVectors(enemy.mesh.position, playerPos);
                _v2.y = 0;

                const currentDistSq = _v2.lengthSq();
                if (currentDistSq > 0.0001) {
                    _v2.divideScalar(Math.sqrt(currentDistSq));
                } else {
                    _v2.set(0, 0, 1);
                }

                _v3.copy(_v2).multiplyScalar(orbitDist).add(playerPos);

                const dot = _v1.dot(_v2);
                const sideDot = _v1.x * _v2.z - _v1.z * _v2.x;

                const targetTilt = -dot * 3.5;
                const targetSwing = -sideDot * 5.0;

                if (isNaN(enemy.swingX)) enemy.swingX = 0;
                if (isNaN(enemy.swingZ)) enemy.swingZ = 0;

                enemy.swingX = THREE.MathUtils.lerp(enemy.swingX, targetTilt, 5.0 * delta);
                enemy.swingZ = THREE.MathUtils.lerp(enemy.swingZ, targetSwing, 5.0 * delta);

                enemy.mesh.position.set(_v3.x, playerPos.y + neckHeight, _v3.z);
                enemy.mesh.rotation.y = Math.atan2(playerPos.x - enemy.mesh.position.x, playerPos.z - enemy.mesh.position.z);
                enemy.mesh.position.y -= (enemy.originalScale * 0.82);

                if (enemy.mesh.position.y < -0.5) enemy.mesh.position.y = 0.1;

                if (simTime > (enemy.lastGrappleDmg || 0) + 600) {
                    enemy.lastGrappleDmg = simTime;
                    callbacks.handlePlayerHit(4, enemy, DamageType.PHYSICAL, DamageID.BITE, true, undefined, undefined, undefined, EnemyAttackType.GRAPPLE_BITE);

                    if (callbacks.spawnParticle) {
                        callbacks.spawnParticle(playerPos.x, 1.5, playerPos.z, FXParticleType.BLOOD_SPLATTER, 6);
                    }
                }
                break;

            case AIState.FEAST: {
                // Feast target is either the dead player OR a freshly killed NPC (15s stealth window)
                let hasTarget = false;
                if (isDead) {
                    _feastTargetPos.copy(playerPos);
                    hasTarget = true;
                } else {
                    // Gunshots / grenades (high awareness) or status/knockback hits immediately interrupt NPC feasting!
                    const recentlyDamaged = isKnockedBackH || (enemy.statusFlags & (EnemyFlags.BURNING | EnemyFlags.ELECTROCUTED | EnemyFlags.STUNNED | EnemyFlags.BLINDED)) !== 0;
                    if (enemy.awareness >= 0.85 || recentlyDamaged) {
                        enemy.state = AIState.CHASE;
                        updateLastSeen(enemy, playerPos, simTime);
                        break;
                    }
                    hasTarget = NpcSystem.findFeastTarget(enemy.mesh.position.x, enemy.mesh.position.z, 400, _feastTargetPos);
                }

                if (!hasTarget) {
                    enemy.state = AIState.IDLE;
                    enemy.idleTimer = 0.5;
                    break;
                }
                // Deterministic ring slot around the corpse so zombies surround the body naturally
                const slotAngle = ((enemy.poolId % 8) * (Math.PI * 0.25)) + (enemy.poolId * 0.17);
                const slotRadius = 1.05 + (enemy.poolId % 3) * 0.24;
                _v3.set(
                    _feastTargetPos.x + Math.cos(slotAngle) * slotRadius,
                    _feastTargetPos.y,
                    _feastTargetPos.z + Math.sin(slotAngle) * slotRadius
                );

                const fdx = _v3.x - enemy.mesh.position.x;
                const fdz = _v3.z - enemy.mesh.position.z;
                const fDistSq = fdx * fdx + fdz * fdz;

                if (fDistSq > 0.36 && !isKnockedBackH) {
                    moveEntity(enemy, _v3, delta, enemy.speed * 0.65, streamer, ground, session, _v4, simTime, renderTime, false, isTier1, isTier2, frameOffset);
                } else {
                    enemy.velocity.set(0, 0, 0);
                    const lookYaw = Math.atan2(_feastTargetPos.x - enemy.mesh.position.x, _feastTargetPos.z - enemy.mesh.position.z);
                    enemy.mesh.rotation.y = lookYaw;

                    // Periodic tearing blood splatters & wet flesh/bite sounds while feasting
                    const biteInterval = 750 + (enemy.poolId % 5) * 140;
                    if (simTime > (enemy.lastGrappleDmg || 0) + biteInterval) {
                        enemy.lastGrappleDmg = simTime;
                        if (callbacks.spawnParticle) {
                            callbacks.spawnParticle(
                                _feastTargetPos.x + (Math.random() - 0.5) * 0.55,
                                _feastTargetPos.y + 0.22,
                                _feastTargetPos.z + (Math.random() - 0.5) * 0.55,
                                FXParticleType.BLOOD_SPLATTER,
                                4
                            );
                        }
                        if (callbacks.playSound && (enemy.poolId % 3 === 0)) {
                            callbacks.playSound(SoundID.ZOMBIE_ATTACK_BITE);
                        }
                    }
                }
                break;
            }
        }

        // --- 10. PROCEDURAL ANIMATION (Tiered LoD: skip invisible/Tier4, throttle Tier3 to 20Hz) ---
        const isBossOrAttacking =
            (enemy.statusFlags & EnemyFlags.BOSS) !== 0 ||
            enemy.state === AIState.ATTACKING ||
            enemy.state === AIState.ATTACK_CHARGE;
        if (isBossOrAttacking || (enemy.mesh.visible && !isTier4)) {
            if (isBossOrAttacking || isTier1 || isTier2) {
                EnemyAnimator.updateAttackAnim(enemy, renderTime, delta);
            } else if (((frameOffset + enemy.id.charCodeAt(enemy.id.length - 1)) % 3) === 0) {
                EnemyAnimator.updateAttackAnim(enemy, renderTime, Math.min(0.1, delta * 3));
            }
        }
    }
};

// --- HELPERS ---
function moveEntity(e: Enemy, target: THREE.Vector3, delta: number, speed: number, streamer: WorldStreamer, ground: any, session: any, sepForce: THREE.Vector3, simTime: number, renderTime: number, isChasing: boolean, isTier1: boolean, isTier2: boolean, frameOffset: number) {
    if (isChasing) {
        NavigationSystem.getFlowVector(e.mesh.position.x, e.mesh.position.z, _mv1);
    } else {
        _mv1.set(0, 0, 0);
    }

    if (_mv1.x === 0 && _mv1.z === 0) {
        _mv1.set(target.x, e.mesh.position.y, target.z);
        _mv1.sub(e.mesh.position);
        _mv1.y = 0;
        const distSq = _mv1.lengthSq();
        if (distSq > 0.0001) _mv1.normalize();
    }

    const isSlowingMaterial = (e.statusFlags & (EnemyFlags.SLOWED | EnemyFlags.WADING)) !== 0;
    if (isSlowingMaterial) {
        speed *= 0.5;
    } else if (e.slowDuration > 0) {
        speed *= 0.8;
    }

    _mv2.copy(_mv1).multiplyScalar(speed);

    if (Math.abs(sepForce.x) > 0.001 || Math.abs(sepForce.z) > 0.001) {
        _mv2.addScaledVector(sepForce, 1.2);

        if (_mv2.lengthSq() > speed * speed) {
            _mv2.normalize().multiplyScalar(speed);
        }
    }

    e.velocity.copy(_mv2);
    _mv2.multiplyScalar(delta);

    _mv3.set(
        e.mesh.position.x + _mv2.x,
        e.mesh.position.y + _mv2.y,
        e.mesh.position.z + _mv2.z
    );

    if (session && session.state && session.state.player) {
        const playerPos = session.state.player.position;
        const pdx = _mv3.x - playerPos.x;
        const pdz = _mv3.z - playerPos.z;
        const pDistSq = pdx * pdx + pdz * pdz;
        if (pDistSq < PHYSICS.SOFT_SHOVE_RADIUS_SQ && pDistSq > 0.0001) {
            const overlap = (PHYSICS.SOFT_SHOVE_RADIUS_SQ - pDistSq) * PHYSICS.SOFT_SHOVE_FORCE;
            const pDist = Math.sqrt(pDistSq);
            _mv3.x += (pdx / pDist) * overlap;
            _mv3.z += (pdz / pDist) * overlap;
        }
    }

    const dqx = _mv3.x - e.lastObsQueryPos.x;
    const dqz = _mv3.z - e.lastObsQueryPos.z;
    if (dqx * dqx + dqz * dqz > 0.25 || e.lastObsQueryPos.y < -500) {
        const obsPool = streamer.getObstaclePool();
        const poolIdx = obsPool.nextIndex();
        streamer.getNearbyObstacles(_mv3.x, _mv3.z, 12.0, poolIdx);

        const nearbyObs = obsPool.getPool(poolIdx);
        const obsCount = obsPool.getCount(poolIdx);
        const limit = Math.min(obsCount, 16);
        for (let i = 0; i < limit; i++) {
            e.cachedObstacles[i] = nearbyObs[i];
        }
        e.cachedObstacleCount = limit;
        e.lastObsQueryPos.copy(_mv3);
    }

    const rad = (e.originalScale || 1.0) * (e.widthScale || 1.0) * 0.5;
    const count = e.cachedObstacleCount;
    for (let i = 0; i < count; i++) {
        const obs = e.cachedObstacles[i];
        if (obs) applyCollisionResolution(_mv3, rad, obs);
    }

    if (isChasing) e.mesh.rotation.y = Math.atan2(_mv1.x, _mv1.z);
    else e.mesh.rotation.y = THREE.MathUtils.lerp(e.mesh.rotation.y, Math.atan2(_mv1.x, _mv1.z), 5 * delta);

    const speedRatio = speed / (e.speed || 1);
    const animFreq = isChasing ? 0.055 * speedRatio : 0.035 * speedRatio;
    const bounceOffset = Math.abs(Math.sin(renderTime * animFreq)) * 0.12;

    const hijackY = e.state === AIState.ATTACK_CHARGE || e.state === AIState.ATTACKING;
    if ((e.statusFlags & EnemyFlags.AIRBORNE) === 0 && !hijackY) {
        const groundHeight = ground.getGroundHeight(_mv3.x, _mv3.z, session);
        const standingY = groundHeight + (e.originalScale || 1.0);
        e.baseY = standingY;
        _mv3.y = standingY + bounceOffset;
    }

    e.mesh.position.copy(_mv3);
}

function updateLastSeen(e: Enemy, pos: THREE.Vector3, simTime: number) {
    e.lastKnownPosition.copy(pos);
    e.lastSeenTime = simTime;
}

function handleStatusEffects(e: Enemy, delta: number, simTime: number, renderTime: number, distSq: number, scene: THREE.Scene | undefined, callbacks: any) {
    const flags = e.statusFlags;
    const statusMask = EnemyFlags.BURNING | EnemyFlags.ELECTROCUTED | EnemyFlags.STUNNED | EnemyFlags.SLOWED | EnemyFlags.BLINDED | EnemyFlags.DROWNING;

    // 1:1 SSoT EnemyStatusFX visual particles, lightning arcs & spatial status audio (within 30m)
    const isBoss = e.type === EnemyType.BOSS;
    if ((flags & statusMask) !== 0 && scene && callbacks.spawnParticle && distSq < 1600) {
        const s = e.originalScale || 1.0;
        _statusFxCtx.scene = scene;
        _statusFxCtx.x = e.mesh.position.x;
        _statusFxCtx.feetY = e.mesh.position.y - s;
        _statusFxCtx.z = e.mesh.position.z;
        _statusFxCtx.height = (isBoss ? 3.15 : 2.55) * s;
        _statusFxCtx.scale = s;
        _statusFxCtx.isBoss = isBoss;
        _statusFxCtx.flags = flags;
        _statusFxCtx.spawnParticle = callbacks.spawnParticle;
        _statusFxCtx.playAudio = distSq < 625; // Audible within 25m
        _statusFxCtx.spatialAudio = true;
        EnemyStatusFX.stepVisuals(_statusFxCtx, delta, renderTime);
    }
    if (isBoss) {
        EnemyStatusFX.applyBossDebuffTint(e.mesh, flags, renderTime);
        if (scene && distSq < 2500) {
            const bossMoving = e.state === AIState.CHASE || e.state === AIState.WANDER || e.state === AIState.SEARCH;
            EnemyAttackHandler.updateBossAmbientFX(scene, e.bossId, e.mesh, e.mesh.userData?.rig, renderTime, delta, callbacks.spawnParticle, bossMoving);
        }
    }

    // Authoritative Burn DoT tick (500ms)
    if ((flags & EnemyFlags.BURNING) !== 0) {
        if (simTime > (e.lastBurnTick || 0) + 500) {
            const dmg = 5;
            if (callbacks.onEffectTick) callbacks.onEffectTick(e, EnemyEffectType.FLAME);
            // Single authoritative HP decrement via handleEnemyHit (fixes 2x double burn damage!)
            if (callbacks.handleEnemyHit) {
                callbacks.handleEnemyHit(e, dmg, DamageType.BURN, e.burnSource || DamageID.BURN, false);
            } else {
                e.hp -= dmg;
            }
            e.lastBurnTick = simTime;
        }
    }
}
