import * as THREE from 'three';
import { Enemy, ENEMY_ATTACK_RANGE, EnemyType, AIState, EnemyFlags } from '../../entities/enemies/EnemyTypes';
import { AttackDefinition, EnemyAttackType, DamageID } from '../../entities/player/CombatTypes';
import { WinterEngine } from '../../core/engine/WinterEngine';
import { SoundID } from '../../utils/audio/AudioTypes';
import { DataResolver } from '../../core/data/DataResolver';
import { DamageType } from '../../entities/player/CombatTypes';
import { StatusEffectID } from '../../types/StatusEffects';
import { FXParticleType } from '../../types/FXTypes';
import { WorldStreamer } from '../../core/world/WorldStreamer';
import { COMBAT } from '../../content/constants';
import { createIceMaterial } from '../../systems/StudioFX';

// --- PERFORMANCE SCRATCHPADS (Zero-GC) ---
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _v4 = new THREE.Vector3();
const _v5 = new THREE.Vector3();

// --- SHARED ERUPTING ICICLE RING POOL FOR GÅRDSHERREN (Zero-GC) ---
const MAX_WORLD_ICICLES = 32;
let _icicleGeo: THREE.ConeGeometry | null = null;
let _icicleMat: THREE.MeshStandardMaterial | null = null;
const _worldIcicles: { mesh: THREE.Mesh; life: number; maxLife: number; targetH: number }[] = [];

function spawnWorldIcicleRing(scene: THREE.Scene, cx: number, cy: number, cz: number, radius: number, count = 16) {
    if (!_icicleGeo) {
        _icicleGeo = new THREE.ConeGeometry(0.28, 1.0, 5);
        _icicleGeo.translate(0, 0.5, 0);
    }
    if (!_icicleMat) {
        _icicleMat = createIceMaterial();
    }
    for (let i = 0; i < count; i++) {
        if (_worldIcicles.length >= MAX_WORLD_ICICLES) {
            const old = _worldIcicles.shift();
            if (old && old.mesh.parent) old.mesh.parent.remove(old.mesh);
        }
        const ang = (i / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.14;
        const r = radius * (0.85 + Math.random() * 0.18);
        const mesh = new THREE.Mesh(_icicleGeo, _icicleMat);
        mesh.position.set(cx + Math.cos(ang) * r, cy, cz + Math.sin(ang) * r);
        mesh.rotation.set(
            Math.sin(ang) * (0.18 + Math.random() * 0.16),
            Math.random() * Math.PI * 2,
            -Math.cos(ang) * (0.18 + Math.random() * 0.16)
        );
        const w = 0.85 + Math.random() * 0.6;
        mesh.scale.set(w, 0.05, w);
        scene.add(mesh);
        _worldIcicles.push({ mesh, life: 1.9, maxLife: 1.9, targetH: 1.35 + Math.random() * 1.25 });
    }
}

function stepWorldIcicles(delta: number) {
    for (let i = _worldIcicles.length - 1; i >= 0; i--) {
        const ic = _worldIcicles[i];
        ic.life -= delta;
        if (ic.life <= 0) {
            if (ic.mesh.parent) ic.mesh.parent.remove(ic.mesh);
            _worldIcicles.splice(i, 1);
            continue;
        }
        const age = ic.maxLife - ic.life;
        let hFactor = 1.0;
        if (age < 0.14) hFactor = age / 0.14;
        else if (ic.life < 0.35) hFactor = ic.life / 0.35;
        ic.mesh.scale.y = Math.max(0.02, ic.targetH * hFactor);
    }
}

/**
 * Triggers a synchronized visual, audio & physical recoil when the player
 * successfully dodges or parries an enemy/boss strike at the moment of impact.
 */
function triggerParryReaction(
    e: Enemy,
    playerPos: THREE.Vector3,
    callbacks: {
        playSound: (id: SoundID) => void;
        spawnParticle?: (x: number, y: number, z: number, type: FXParticleType, count: number, mesh?: THREE.Object3D | null, vel?: THREE.Vector3, color?: number, scale?: number, life?: number, weight?: number) => void;
    }
) {
    // Recoil attacker slightly away from player so the parried/evaded strike reads visually
    _v1.subVectors(e.mesh.position, playerPos).setY(0);
    const lenSq = _v1.lengthSq();
    if (lenSq > 0.0001) {
        const inv = 1.0 / Math.sqrt(lenSq);
        e.knockbackVel.x += _v1.x * inv * 4.5;
        e.knockbackVel.z += _v1.z * inv * 4.5;
    }
    if (callbacks.spawnParticle) {
        const mx = (e.mesh.position.x + playerPos.x) * 0.5;
        const mz = (e.mesh.position.z + playerPos.z) * 0.5;
        callbacks.spawnParticle(mx, playerPos.y + 1.15, mz, FXParticleType.SPARK, 6, undefined, undefined, 0xa8e6ff, 0.85);
    }
    callbacks.playSound(SoundID.UI_CLICK);
}

export const EnemyAttackHandler = {
    updateWorldFX: stepWorldIcicles,

    executeAttack: (e: Enemy, att: AttackDefinition, distSq: number, playerPos: THREE.Vector3, streamer: WorldStreamer, callbacks: {
        handlePlayerHit: (damage: number, attacker: Enemy | null, damageType: DamageType, damageSource: DamageID, isDoT?: boolean, effectType?: StatusEffectID, duration?: number, intensity?: number, specificAttackType?: EnemyAttackType) => boolean,
        playSound: (id: SoundID) => void,
        spawnParticle: (x: number, y: number, z: number, type: FXParticleType, count: number, mesh?: THREE.Object3D | null, vel?: THREE.Vector3, color?: number, scale?: number, life?: number, weight?: number) => void,
        handleEnemyHit: (enemy: Enemy, amount: number, damageType: DamageType, damageSource: DamageID, isHighImpact?: boolean, attributionOverride?: DamageID) => boolean,
        queryEnemies?: (pos: THREE.Vector3, radius: number, outPoolIdx: number) => void,
        applyExternalForce?: (force: THREE.Vector3, factor: number) => void
    }, delta: number, simTime: number, renderTime: number): boolean => {
        const engine = WinterEngine.getInstance();
        const session = engine.onUpdateContext;
        if (e.isWaveEnemy && session?.state?.sectorState?.waveDisabled) {
            return false;
        }

        if (engine.systems.performanceMonitor?.aiLoggingEnabled ?? true) {
            const attackName = DataResolver.getAttackName(att.type, true);
            const enemyName = DataResolver.getEnemyName(e.type, e.bossId, true);
            console.log(`[EnemyAttackHandler] ${enemyName} ${e.id} attacking with ${attackName} (${att.damage} dmg)`);
        }

        // Store target position for procedural animator
        e.targetPos.copy(playerPos);

        if (e.attackCooldowns) {
            e.attackCooldowns[att.type] = att.cooldown;
        }

        switch (att.type) {
            case EnemyAttackType.HIT:
                return EnemyAttackHandler.handleBasicHit(e, att, distSq, playerPos, callbacks, delta, simTime, renderTime);
            default:
                return EnemyAttackHandler.handleSpecialAttack(e, att, distSq, playerPos, streamer, callbacks, delta, simTime, renderTime);
        }
    },

    handleBasicHit: (e: Enemy, att: AttackDefinition, distSq: number, playerPos: THREE.Vector3, callbacks: {
        handlePlayerHit: (damage: number, attacker: Enemy | null, damageType: DamageType, damageSource: DamageID, isDoT?: boolean, effectType?: StatusEffectID, duration?: number, intensity?: number, specificAttackType?: EnemyAttackType) => boolean,
        playSound: (id: SoundID) => void,
        spawnParticle?: (x: number, y: number, z: number, type: FXParticleType, count: number, mesh?: THREE.Object3D | null, vel?: THREE.Vector3, color?: number, scale?: number, life?: number, weight?: number) => void
    }, delta: number, simTime: number, renderTime: number): boolean => {
        const range = att.range || ENEMY_ATTACK_RANGE[e.type];
        // VINTERDÖD STABILIZATION: 15% hysteresis buffer prevents "chase-stall"
        const bufferedRange = range * COMBAT.HYSTERESIS;
        const inRange = distSq < (bufferedRange * bufferedRange);

        if (inRange) {
            const hitLanded = callbacks.handlePlayerHit(att.damage, e, DamageType.PHYSICAL, DamageID.PHYSICAL, false, att.effect, att.effectDuration, att.effectDamage, att.type);
            if (hitLanded) {
                const id = att.type === EnemyAttackType.HIT ? SoundID.ZOMBIE_ATTACK_HIT : SoundID.ZOMBIE_GROWL_WALKER;
                callbacks.playSound(id);
            } else {
                // Player dodged / parried right at impact!
                triggerParryReaction(e, playerPos, callbacks);
            }
            return true;
        }
        return false;
    },

    handleSpecialAttack: (e: Enemy, att: AttackDefinition, distSq: number, playerPos: THREE.Vector3, streamer: WorldStreamer, callbacks: {
        handlePlayerHit: (damage: number, attacker: Enemy | null, damageType: DamageType, damageSource: DamageID, isDoT?: boolean, effectType?: StatusEffectID, duration?: number, intensity?: number, specificAttackType?: EnemyAttackType) => boolean,
        playSound: (id: SoundID) => void,
        spawnParticle: (x: number, y: number, z: number, type: FXParticleType, count: number, mesh?: THREE.Object3D | null, vel?: THREE.Vector3, color?: number, scale?: number, life?: number, weight?: number) => void,
        handleEnemyHit: (enemy: Enemy, amount: number, damageType: DamageType, damageSource: DamageID, isHighImpact?: boolean, attributionOverride?: DamageID) => boolean,
        queryEnemies?: (pos: THREE.Vector3, radius: number, outPoolIdx: number) => void
    }, delta: number, simTime: number, renderTime: number): boolean => {
        const pos = e.mesh.position;
        const effectiveRange = att.radius || att.range || ENEMY_ATTACK_RANGE[e.type];
        // VINTERDÖD STABILIZATION: 15% hysteresis buffer prevents "chase-stall"
        const bufferedRange = effectiveRange * COMBAT.HYSTERESIS;
        const inRange = distSq < (bufferedRange * bufferedRange);

        switch (att.type) {
            case EnemyAttackType.BITE: {
                // Spray blood directly from the zombie's mouth when biting!
                if (callbacks.spawnParticle) {
                    const fwdX = Math.sin(e.mesh.rotation.y);
                    const fwdZ = Math.cos(e.mesh.rotation.y);
                    const mouthY = pos.y + (e.originalScale || 1.0) * 1.55;
                    callbacks.spawnParticle(pos.x + fwdX * 0.55, mouthY, pos.z + fwdZ * 0.55, FXParticleType.BLOOD_SPLATTER, 8);
                }
                if (inRange) {
                    const hitLanded = callbacks.handlePlayerHit(att.damage, e, DamageType.PHYSICAL, DamageID.BITE, false, att.effect, att.effectDuration, att.effectDamage, att.type);

                    if (hitLanded) {
                        // Walker Grapple Mechanic — ONLY latches if bite was NOT dodged/parried!
                        if (e.type === EnemyType.WALKER) {
                            e.state = AIState.GRAPPLE;
                            e.statusFlags |= EnemyFlags.GRAPPLING;
                            e.grappleDuration = 2.0 + Math.random() * 1.0;
                            e.attackTimer = -1; // Yield control to Grapple system
                        }

                        if (callbacks.spawnParticle) {
                            callbacks.spawnParticle(playerPos.x, playerPos.y + 1.0, playerPos.z, FXParticleType.BLOOD_SPLATTER, 6);
                        }
                        callbacks.playSound(SoundID.ZOMBIE_ATTACK_BITE);
                    } else {
                        triggerParryReaction(e, playerPos, callbacks);
                    }
                } else {
                    callbacks.playSound(SoundID.ZOMBIE_ATTACK_BITE);
                }
                break;
            }

            case EnemyAttackType.JUMP:
                // Damage and Grapple state transition is deferred to EnemyAI at the end of the ATTACKING phase (when attackTimer <= 0).
                callbacks.playSound(SoundID.ZOMBIE_ATTACK_SMASH);
                break;

            case EnemyAttackType.EXPLODE:
                if (inRange) callbacks.handlePlayerHit(att.damage, e, DamageType.EXPLOSION, DamageID.EXPLOSION, false, att.effect, att.effectDuration, att.effectDamage, att.type);
                const radius = att.radius || 10.0;
                if (callbacks.spawnParticle) callbacks.spawnParticle(pos.x, 1.0, pos.z, FXParticleType.LARGE_FIRE, 5, undefined, undefined, undefined, radius);

                callbacks.playSound(SoundID.ZOMBIE_DEATH_EXPLODE);

                // AOE EXPLOSION: Damage surrounding enemies
                if (callbacks.queryEnemies && callbacks.handleEnemyHit) {
                    const pool = streamer.getEnemyPool();
                    const poolIdx = pool.nextIndex();
                    callbacks.queryEnemies(pos, radius + 3.0, poolIdx);

                    const nearby = pool.getPool(poolIdx);
                    const nLen = pool.getCount(poolIdx);
                    const radSq = radius * radius;

                    for (let i = 0; i < nLen; i++) {
                        const other = nearby[i];
                        if (other === e || other.hp <= 0) continue;

                        _v1.subVectors(other.mesh.position, pos);
                        const dSq = _v1.lengthSq();
                        const totalRad = radius + (other.originalScale * 0.5);

                        if (dSq < totalRad * totalRad) {
                            callbacks.handleEnemyHit(other, att.damage, DamageType.EXPLOSION, DamageID.EXPLOSION, true);

                            // Apply knockback (physics)
                            const force = att.force * (1.0 - Math.min(1.0, dSq / radSq));
                            const mass = other.originalScale * other.widthScale;
                            _v2.copy(_v1).normalize().multiplyScalar(force / mass).setY(2.0);
                            other.knockbackVel.add(_v2);
                        }
                    }
                }

                e.hp = 0;
                e.lastDamageType = DamageID.EXPLOSION;
                if (callbacks.handleEnemyHit) callbacks.handleEnemyHit(e, COMBAT.LETHAL_DAMAGE, DamageType.EXPLOSION, DamageID.EXPLOSION, true);
                break;

            case EnemyAttackType.SMASH:
                if (inRange) {
                    const hitLanded = callbacks.handlePlayerHit(att.damage, e, DamageType.PHYSICAL, DamageID.PHYSICAL, false, att.effect, att.effectDuration, att.effectDamage, att.type);
                    if (!hitLanded) {
                        triggerParryReaction(e, playerPos, callbacks);
                    }
                }
                if (callbacks.spawnParticle) {
                    callbacks.spawnParticle(pos.x, 0.2, pos.z, FXParticleType.GROUND_IMPACT, 12, undefined, undefined, undefined, effectiveRange);
                    callbacks.spawnParticle(pos.x, 0.1, pos.z, FXParticleType.SHOCKWAVE, 1, undefined, undefined, undefined, effectiveRange);
                }
                callbacks.playSound(SoundID.ZOMBIE_ATTACK_SMASH);
                break;

            case EnemyAttackType.FREEZE_JUMP:
                // Takeoff! Damage, landing thud, ice shards, frost clouds & icicle ring trigger upon landing (in updateContinuousAttack).
                (e as any)._freezeJumpLanded = false;
                callbacks.playSound(SoundID.ZOMBIE_ATTACK_SMASH);
                return true;

            case EnemyAttackType.SCREECH:
                if (inRange) callbacks.handlePlayerHit(att.damage, e, DamageType.PHYSICAL, DamageID.PHYSICAL, false, att.effect, att.effectDuration, att.effectDamage, att.type);
                (e as any)._screechRingTimer = 0;
                (e as any)._screechRingCount = 1;
                if (callbacks.spawnParticle) {
                    callbacks.spawnParticle(pos.x, 0.08, pos.z, FXParticleType.SCREECH_WAVE, 1, undefined, undefined, 0xff22aa, effectiveRange);
                }
                callbacks.playSound(SoundID.BOSS_ATTACK_SCREECH);
                return true;

            case EnemyAttackType.ELECTRIC_BEAM:
                if (inRange) callbacks.handlePlayerHit(att.damage, e, DamageType.ELECTRIC, DamageID.ELECTRIC, false, att.effect, att.effectDuration, att.effectDamage, att.type);
                callbacks.playSound(SoundID.BOSS_ATTACK_ELECTRIC_BEAM);
                return true;
            case EnemyAttackType.MAGNETIC_CHAIN:
                if (inRange) callbacks.handlePlayerHit(att.damage, e, DamageType.ELECTRIC, DamageID.ELECTRIC, false, att.effect, att.effectDuration, att.effectDamage, att.type);
                callbacks.playSound(SoundID.BOSS_ATTACK_MAGNETIC_CHAIN);
                break;
        }

        return inRange;
    },

    updateContinuousAttack: (e: Enemy, att: AttackDefinition, playerPos: THREE.Vector3, callbacks: {
        handlePlayerHit: (damage: number, attacker: Enemy | null, damageType: DamageType, damageSource: DamageID, isDoT?: boolean, effectType?: StatusEffectID, duration?: number, intensity?: number, specificAttackType?: EnemyAttackType) => boolean,
        spawnParticle: (x: number, y: number, z: number, type: FXParticleType, count: number, mesh?: THREE.Object3D | null, vel?: THREE.Vector3, color?: number, scale?: number, life?: number, weight?: number) => void,
        applyExternalForce?: (force: THREE.Vector3, factor: number) => void
    }, delta: number, simTime: number, renderTime: number) => {
        const pos = e.mesh.position;
        const dx = playerPos.x - pos.x;
        const dy = playerPos.y - pos.y;
        const dz = playerPos.z - pos.z;
        const currentDistSq = dx * dx + dy * dy + dz * dz;

        const r = att.range || 10.0;
        const rangeSq = r * r;

        // Hoist distance calc if within potential range
        let dist = -1;
        if (currentDistSq < rangeSq * 2.25) { // 1.5x range buffer
            dist = Math.sqrt(currentDistSq);
        }

        switch (att.type) {
            case EnemyAttackType.FREEZE_JUMP: {
                const totalActive = (att.activeTime || 1050) * 0.001;
                const progress = totalActive > 0 ? 1.0 - Math.max(0, (e.attackTimer || 0) / totalActive) : 1.0;
                if (progress >= 0.78 && !(e as any)._freezeJumpLanded) {
                    (e as any)._freezeJumpLanded = true;
                    const rad = att.radius || 5.0;
                    const engine = WinterEngine.getInstance();
                    engine.camera?.shake(0.48);

                    if (currentDistSq < (rad * COMBAT.HYSTERESIS) * (rad * COMBAT.HYSTERESIS)) {
                        const hitLanded = callbacks.handlePlayerHit(att.damage, e, DamageType.ELECTRIC, DamageID.ELECTRIC, false, att.effect, att.effectDuration, att.effectDamage, att.type);
                        if (!hitLanded) {
                            triggerParryReaction(e, playerPos, { playSound: () => {}, spawnParticle: callbacks.spawnParticle });
                        }
                    }

                    if (callbacks.spawnParticle) {
                        callbacks.spawnParticle(pos.x, 0.15, pos.z, FXParticleType.GROUND_IMPACT, 14, undefined, undefined, 0x88f0ff, rad);
                        callbacks.spawnParticle(pos.x, 0.25, pos.z, FXParticleType.FROST_NOVA, 10, undefined, undefined, 0x99f0ff, rad);
                        // Spray of ice crystal particles + frost clouds around the circle
                        for (let i = 0; i < 14; i++) {
                            const ang = (i / 14) * Math.PI * 2;
                            const rr = rad * (0.35 + Math.random() * 0.55);
                            callbacks.spawnParticle(pos.x + Math.cos(ang) * rr, 0.25, pos.z + Math.sin(ang) * rr, FXParticleType.SNOW_PUFF, 2, undefined, undefined, 0xbef2ff, 1.4);
                            callbacks.spawnParticle(pos.x + Math.cos(ang) * rr * 0.8, 0.2, pos.z + Math.sin(ang) * rr * 0.8, FXParticleType.SMOKE, 1, undefined, undefined, 0xc8f4ff, 1.8);
                        }
                    }

                    // Erupt 16 glossy ice-material icicles around the entire landing circle!
                    if (engine.scene) {
                        spawnWorldIcicleRing(engine.scene, pos.x, 0.0, pos.z, rad, 16);
                    }
                }
                break;
            }

            case EnemyAttackType.SCREECH: {
                // Spawn ~15 violently pulsating sonic rings at ground level throughout the screech!
                const ringTimer = ((e as any)._screechRingTimer || 0) + delta;
                const count = (e as any)._screechRingCount || 0;
                if (ringTimer >= 0.19 && count < 15) {
                    (e as any)._screechRingTimer = 0;
                    (e as any)._screechRingCount = count + 1;
                    const rad = att.radius || 10.0;
                    const col = count % 3 === 0 ? 0xff22aa : (count % 3 === 1 ? 0xff66dd : 0xffffff);
                    if (callbacks.spawnParticle) {
                        callbacks.spawnParticle(pos.x, 0.08, pos.z, FXParticleType.SCREECH_WAVE, 1, undefined, undefined, col, rad);
                    }
                } else {
                    (e as any)._screechRingTimer = ringTimer;
                }
                break;
            }

            case EnemyAttackType.ELECTRIC_BEAM: {
                if (callbacks.spawnParticle) {
                    // Direction toward player
                    const invDist = (dist > 0.0001) ? 1.0 / dist : 0.0;
                    const fx = invDist > 0 ? dx * invDist : Math.sin(e.mesh.rotation.y);
                    const fz = invDist > 0 ? dz * invDist : Math.cos(e.mesh.rotation.y);
                    // Right vector perpendicular to forward
                    const rx = fz;
                    const rz = -fx;

                    const handY = pos.y + 1.95;
                    const handFwd = 0.85;
                    const handSide = 0.72;
                    // Left & right hand world positions
                    _v3.set(pos.x + fx * handFwd - rx * handSide, handY, pos.z + fz * handFwd - rz * handSide);
                    _v4.set(pos.x + fx * handFwd + rx * handSide, handY, pos.z + fz * handFwd + rz * handSide);
                    // Convergence focal node ~1.8m ahead of hands
                    _v5.set(pos.x + fx * (handFwd + 1.8), handY, pos.z + fz * (handFwd + 1.8));

                    // Crackling sparks & arcs on BOTH hands/arms
                    callbacks.spawnParticle(_v3.x, _v3.y, _v3.z, FXParticleType.SPARK, 2, undefined, undefined, 0x55eeff, 0.9);
                    callbacks.spawnParticle(_v4.x, _v4.y, _v4.z, FXParticleType.SPARK, 2, undefined, undefined, 0x55eeff, 0.9);
                    callbacks.spawnParticle(_v3.x, _v3.y, _v3.z, FXParticleType.ELECTRIC_FLASH, 1, undefined, undefined, 0xffffff, 0.8);
                    callbacks.spawnParticle(_v4.x, _v4.y, _v4.z, FXParticleType.ELECTRIC_FLASH, 1, undefined, undefined, 0xffffff, 0.8);

                    // ~10 converging electric beams (5 from left hand + 5 from right hand -> focal point)
                    for (let bi = 0; bi < 5; bi++) {
                        const jx = (Math.random() - 0.5) * 0.25;
                        const jy = (Math.random() - 0.5) * 0.25;
                        const jz = (Math.random() - 0.5) * 0.25;
                        _v2.set(_v5.x - (_v3.x + jx), _v5.y - (_v3.y + jy), _v5.z - (_v3.z + jz));
                        callbacks.spawnParticle(_v3.x + jx, _v3.y + jy, _v3.z + jz, FXParticleType.ELECTRIC_BEAM, 1, undefined, _v2, 0x55eeff, 0.75);

                        _v2.set(_v5.x - (_v4.x - jx), _v5.y - (_v4.y - jy), _v5.z - (_v4.z - jz));
                        callbacks.spawnParticle(_v4.x - jx, _v4.y - jy, _v4.z - jz, FXParticleType.ELECTRIC_BEAM, 1, undefined, _v2, 0x55eeff, 0.75);
                    }

                    // Thick composite main beam from focal point straight to player!
                    const beamLen = dist > 0.1 ? Math.min(r, dist) : r;
                    _v2.set(fx * beamLen, (playerPos.y + 1.0 - _v5.y), fz * beamLen);
                    callbacks.spawnParticle(_v5.x, _v5.y, _v5.z, FXParticleType.ELECTRIC_BEAM, 1, undefined, _v2, 0xffffff, 2.8);
                    callbacks.spawnParticle(_v5.x, _v5.y, _v5.z, FXParticleType.ELECTRIC_BEAM, 1, undefined, _v2, 0x33ddff, 4.2);

                    if (currentDistSq < rangeSq) {
                        callbacks.spawnParticle(playerPos.x, playerPos.y + 1.0, playerPos.z, FXParticleType.ELECTRIC_FLASH, 2);
                        callbacks.handlePlayerHit(att.damage * delta, e, DamageType.ELECTRIC, DamageID.ELECTRIC, true, att.effect, att.effectDuration, att.effectDamage, att.type);
                    }
                }
                break;
            }

            case EnemyAttackType.MAGNETIC_CHAIN:
                if (currentDistSq < rangeSq) {
                    if (callbacks.spawnParticle) callbacks.spawnParticle(pos.x, pos.y + 1.5, pos.z, FXParticleType.MAGNETIC_SPARKS, 2);
                    callbacks.handlePlayerHit(att.damage * delta, e, DamageType.PHYSICAL, DamageID.PHYSICAL, true, att.effect, att.effectDuration, att.effectDamage, att.type);

                    if (callbacks.applyExternalForce) {
                        const invDist = (dist > 0.0001) ? -1.0 / dist : 0.0;
                        if (invDist !== 0.0) {
                            _v2.set(dx * invDist, dy * invDist, dz * invDist);
                            callbacks.applyExternalForce(_v2, 0.9);
                        }
                    }
                }
                break;
        }
    }
};
