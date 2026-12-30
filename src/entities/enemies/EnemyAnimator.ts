import * as THREE from 'three';
import { Enemy, AIState, EnemyFlags } from '../../entities/enemies/EnemyTypes';
import { EnemyAttackType } from '../../entities/player/CombatTypes';
import { BossAnimator, BossAnimState } from './BossAnimator';

const _bossAnimState: BossAnimState = {
    mode: 'idle',
    attackType: EnemyAttackType.HIT,
    attackProgress: 0,
    walkPhase: 0,
    seed: 0,
    baseY: 0,
    driveRootTransform: false,
};

const PI = Math.PI;
const HALF_PI = Math.PI * 0.5;

// Zero-GC Scratchpads
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();

// --- SHARED ANIMATION STATE ---
// V8 optimizes this monomorphic object, acting as a high-performance struct.
// Eliminates parameter passing overhead and object instantiation (Zero-GC).
const _animState = {
    targetRotX: 0,
    targetRotZ: 0,
    targetPosY: 0,
    targetScaleX: 1,
    targetScaleY: 1,
    targetScaleZ: 1,
    targetPosX: 0,
    targetPosZ: 0,
    hijackPhysics: false,
    baseScale: 1,
    widthScale: 1,
    baseY: 0,
    progress: 0,
    renderTime: 0,
    startPos: _v1 // Reference initialized later
};

type AnimHandler = (e: Enemy, targetPos: THREE.Vector3) => void;

// --- JUMP TABLES (O(1) Lookup) ---
// Pre-allocating max expected size avoids V8 array deoptimization
const MAX_ATTACKS = 20;
const _chargeHandlers: AnimHandler[] = new Array(MAX_ATTACKS).fill(null);
const _executeHandlers: AnimHandler[] = new Array(MAX_ATTACKS).fill(null);

// ==========================================
// SPECIFIC ATTACK ANIMATION HANDLERS
// ==========================================

// --- HIT ---
_chargeHandlers[EnemyAttackType.HIT] = () => {
    _animState.targetRotX = -0.3 * _animState.progress;
    _animState.targetRotZ = 0.3 * Math.sin(_animState.progress * HALF_PI);
    _animState.targetScaleY = _animState.baseScale * (1.0 - 0.1 * _animState.progress);
};
_executeHandlers[EnemyAttackType.HIT] = (e, targetPos) => {
    const swing = Math.sin(_animState.progress * PI);
    _animState.targetRotX = 0.4 * swing;
    _animState.targetRotZ = -0.5 * swing;

    _animState.hijackPhysics = true;
    _animState.targetPosX = THREE.MathUtils.lerp(_animState.startPos.x, targetPos.x, swing * 0.2);
    _animState.targetPosZ = THREE.MathUtils.lerp(_animState.startPos.z, targetPos.z, swing * 0.2);
};

// --- BITE ---
_chargeHandlers[EnemyAttackType.BITE] = () => {
    _animState.targetRotX = -0.4 * _animState.progress;
    _animState.targetScaleX = _animState.baseScale * _animState.widthScale * (1.0 + 0.15 * _animState.progress);
};
_executeHandlers[EnemyAttackType.BITE] = (e, targetPos) => {
    const biteSwing = Math.sin(_animState.progress * PI);
    _animState.targetRotX = 0.7 * biteSwing;
    _animState.targetScaleY = _animState.baseScale * (1.0 + 0.2 * biteSwing);

    _animState.hijackPhysics = true;
    _v1.subVectors(_animState.startPos, targetPos).normalize().multiplyScalar(e.attackOffset);
    _v2.copy(targetPos).add(_v1);

    const latchProgress = Math.min(1.0, _animState.progress * 4.0);
    _animState.targetPosX = THREE.MathUtils.lerp(_animState.startPos.x, _v2.x, latchProgress);
    _animState.targetPosZ = THREE.MathUtils.lerp(_animState.startPos.z, _v2.z, latchProgress);
};

// --- JUMP ---
_chargeHandlers[EnemyAttackType.JUMP] = () => {
    _animState.targetScaleY = _animState.baseScale * (1.0 - 0.6 * _animState.progress);
    _animState.targetScaleX = _animState.baseScale * _animState.widthScale * (1.0 + 0.4 * _animState.progress);
    _animState.targetScaleZ = _animState.baseScale * _animState.widthScale * (1.0 + 0.4 * _animState.progress);
    _animState.targetRotX = 0.4 * _animState.progress;
    _animState.targetPosY = _animState.baseY - 0.3 * _animState.progress;
};
_executeHandlers[EnemyAttackType.JUMP] = (e, targetPos) => {
    const leapArc = Math.sin(_animState.progress * PI);
    _animState.targetPosY = _animState.baseY + leapArc * 3.5;
    _animState.targetRotX = 0.6;
    _animState.targetScaleY = _animState.baseScale * (1.0 + leapArc * 0.4);

    _animState.hijackPhysics = true;

    // Prevent overlap! Calculate a landing offset so the enemy lands in front of the player
    _v1.subVectors(_animState.startPos, targetPos).normalize().multiplyScalar(e.attackOffset);
    _v2.copy(targetPos).add(_v1);

    const progress = _animState.progress;
    // Parabolic horizontal interpolation to make the leap feel more explosive at the start
    const horizontalProgress = Math.pow(progress, 0.8);

    _animState.targetPosX = THREE.MathUtils.lerp(_animState.startPos.x, _v2.x, horizontalProgress);
    _animState.targetPosZ = THREE.MathUtils.lerp(_animState.startPos.z, _v2.z, horizontalProgress);
};

// --- SMASH ("Hulk Smash": lift -> slam deep into ground -> hold 1s -> stand up) ---
const chargeSmashHandler: AnimHandler = () => {
    _animState.targetRotX = -0.18 * _animState.progress;
    _animState.targetScaleY = _animState.baseScale * (1.0 + 0.08 * _animState.progress);
    _animState.targetPosY = _animState.baseY + 0.12 * _animState.progress;
};
const executeSmashHandler: AnimHandler = () => {
    const p = _animState.progress;
    if (p < 0.14) {
        const slam = Math.sin((p / 0.14) * (PI * 0.5));
        _animState.targetRotX = -0.18 + (0.34 * slam);
        _animState.targetPosY = _animState.baseY + 0.12 * (1.0 - slam) - 0.10 * slam;
        _animState.targetScaleY = _animState.baseScale * (1.0 - 0.06 * slam);
    } else if (p < 0.78) {
        // Hold slammed into the ground for ~1.0s
        _animState.targetRotX = 0.16;
        _animState.targetPosY = _animState.baseY - 0.10;
        _animState.targetScaleY = _animState.baseScale * 0.94;
    } else {
        // Heavy stand-up recovery
        const rec = (p - 0.78) / 0.22;
        _animState.targetRotX = 0.16 * (1.0 - rec);
        _animState.targetPosY = _animState.baseY - 0.10 * (1.0 - rec);
        _animState.targetScaleY = _animState.baseScale * (0.94 + 0.06 * rec);
    }
};

// --- FREEZE JUMP (Gårdsherren: genuine knee-bend crouch -> fast high leap -> heavy landing thud) ---
const chargeFreezeJumpHandler: AnimHandler = () => {
    const p = _animState.progress;
    // Lower center of mass cleanly by bending knees (keep torso upright — do NOT fold torso flat!)
    _animState.targetRotX = 0.06 * p;
    _animState.targetPosY = _animState.baseY - 0.36 * p;
};
const executeFreezeJumpHandler: AnimHandler = (e, targetPos) => {
    const p = _animState.progress;
    if (p < 0.78) {
        // Fast high parabolic jump up in the air and down onto target
        const airP = p / 0.78;
        const arc = Math.sin(airP * PI);
        _animState.targetPosY = _animState.baseY + arc * 5.2;
        _animState.targetRotX = -0.25 + airP * 0.65;
        _animState.targetScaleY = _animState.baseScale * (1.0 + arc * 0.14);

        _animState.hijackPhysics = true;
        const hP = Math.pow(airP, 0.85);
        _animState.targetPosX = THREE.MathUtils.lerp(_animState.startPos.x, targetPos.x, hP);
        _animState.targetPosZ = THREE.MathUtils.lerp(_animState.startPos.z, targetPos.z, hP);
    } else {
        // Heavy landing thud ("duns") squash & brief recovery
        const landP = (p - 0.78) / 0.22;
        const squash = Math.sin(landP * PI);
        _animState.targetPosY = _animState.baseY - 0.28 * squash;
        _animState.targetRotX = 0.42 * (1.0 - landP);
        _animState.targetScaleY = _animState.baseScale * (1.0 - 0.22 * squash);
        _animState.targetScaleX = _animState.baseScale * _animState.widthScale * (1.0 + 0.18 * squash);
        _animState.targetScaleZ = _animState.baseScale * _animState.widthScale * (1.0 + 0.18 * squash);
    }
};

_chargeHandlers[EnemyAttackType.SMASH] = chargeSmashHandler;
_chargeHandlers[EnemyAttackType.FREEZE_JUMP] = chargeFreezeJumpHandler;
_executeHandlers[EnemyAttackType.SMASH] = executeSmashHandler;
_executeHandlers[EnemyAttackType.FREEZE_JUMP] = executeFreezeJumpHandler;

// --- EXPLODE ---
_chargeHandlers[EnemyAttackType.EXPLODE] = () => {
    const swell = 1.0 + _animState.progress * 0.8;
    _animState.targetScaleX = _animState.baseScale * _animState.widthScale * swell;
    _animState.targetScaleY = _animState.baseScale * swell;
    _animState.targetScaleZ = _animState.baseScale * _animState.widthScale * swell;
    const shake = 0.2 * _animState.progress;
    _animState.targetRotX += (Math.random() - 0.5) * shake;
    _animState.targetRotZ += (Math.random() - 0.5) * shake;
};
_executeHandlers[EnemyAttackType.EXPLODE] = () => {
    _animState.targetScaleX = _animState.baseScale * _animState.widthScale * 1.8;
    _animState.targetScaleY = _animState.baseScale * 1.8;
    _animState.targetScaleZ = _animState.baseScale * _animState.widthScale * 1.8;
    _animState.targetRotX += (Math.random() - 0.5) * 0.4;
    _animState.targetRotZ += (Math.random() - 0.5) * 0.4;
};

// --- SCREECH ---
_chargeHandlers[EnemyAttackType.SCREECH] = () => {
    _animState.targetRotX = -0.4 * _animState.progress;
    _animState.targetScaleX = _animState.baseScale * _animState.widthScale * (1.0 + 0.25 * _animState.progress);
    _animState.targetScaleZ = _animState.baseScale * _animState.widthScale * (1.0 + 0.25 * _animState.progress);
    _animState.targetRotZ = (Math.random() - 0.5) * 0.2 * _animState.progress;
};
// Executing screech uses default handling or can be expanded if a physical reaction is needed.

// --- ELECTRIC BEAM & MAGNETIC CHAIN ---
const chargeBeamHandler: AnimHandler = () => {
    _animState.targetPosY = _animState.baseY + 1.0 * _animState.progress;
    _animState.targetPosY += Math.sin(_animState.renderTime * 0.01) * 0.2 * _animState.progress;
    _animState.targetScaleY = _animState.baseScale * (1.0 + 0.2 * _animState.progress);
};
const executeBeamHandler: AnimHandler = () => {
    _animState.targetPosY = _animState.baseY + 1.0 + Math.sin(_animState.renderTime * 0.03) * 0.3;
    const pulse = 1.0 + Math.sin(_animState.renderTime * 0.08) * 0.1;
    _animState.targetScaleX = _animState.baseScale * _animState.widthScale * pulse;
    _animState.targetScaleY = _animState.baseScale * pulse;
    _animState.targetScaleZ = _animState.baseScale * _animState.widthScale * pulse;
};

_chargeHandlers[EnemyAttackType.ELECTRIC_BEAM] = chargeBeamHandler;
_chargeHandlers[EnemyAttackType.MAGNETIC_CHAIN] = chargeBeamHandler;
_executeHandlers[EnemyAttackType.ELECTRIC_BEAM] = executeBeamHandler;
_executeHandlers[EnemyAttackType.MAGNETIC_CHAIN] = executeBeamHandler;


export const EnemyAnimator = {
    /**
     * Procedural animation system for enemy movement and attacks.
     * Uses pure mathematics (sin/cos/lerp) to deform and translate the mesh.
     * 100% Zero-GC (No object allocations).
     */
    updateAttackAnim: (e: Enemy, renderTime: number, simDelta: number) => {
        const mesh = e.mesh;
        if (!mesh) return;
        const state = e.state;
        const isAttacking = state === AIState.ATTACK_CHARGE || state === AIState.ATTACKING;
        const lastState = e.lastAIState;

        if (isAttacking && lastState !== state) {
            e.animStartPos.copy(e.mesh.position);
            e.lastAIState = state;
        }

        if (!isAttacking && lastState !== state) {
            e.lastAIState = state;
        }

        const hitDir = e.hitDir;
        const spinVel = e.spinVel;

        const isRagdoll = (e.statusFlags & EnemyFlags.RAGDOLLING) !== 0;

        if (isRagdoll) {
            const spinAmount = simDelta * 1.5;
            e.mesh.rotation.x += spinVel.x * spinAmount;
            e.mesh.rotation.y += spinVel.y * spinAmount;
            e.mesh.rotation.z += spinVel.z * spinAmount;

            spinVel.multiplyScalar(Math.pow(0.95, simDelta * 60));

            if (spinVel.lengthSq() < 0.01) {
                e.statusFlags &= ~EnemyFlags.RAGDOLLING;
            }
        }

        // Physics Guard - Detect if we should let physics own the Y-axis
        const isAirborne = (e.statusFlags & EnemyFlags.AIRBORNE) !== 0;
        const isKnockedBack = e.knockbackVel.lengthSq() > 0.01;
        const letPhysicsControlY = isAirborne || isKnockedBack;

        // Load targetPos that was just set in EnemyAttackHandler!
        const targetPos = e.targetPos || _v2.set(mesh.position.x, mesh.position.y, mesh.position.z);

        // Initialize state struct for this frame
        _animState.baseY = e.baseY || (e.originalScale || 1.0);
        _animState.baseScale = e.originalScale || 1.0;
        _animState.widthScale = e.widthScale || 1.0;
        _animState.renderTime = renderTime;
        _animState.startPos = e.animStartPos;

        _animState.targetRotX = 0;
        _animState.targetRotZ = 0;
        _animState.targetPosY = _animState.baseY;
        _animState.targetScaleX = _animState.baseScale * _animState.widthScale;
        _animState.targetScaleY = _animState.baseScale;
        _animState.targetScaleZ = _animState.baseScale * _animState.widthScale;

        _animState.targetPosX = mesh.position.x;
        _animState.targetPosZ = mesh.position.z;
        _animState.hijackPhysics = false;

        // --- PHASE 1 & 2: ATTACK LOGIC ---
        if (isAttacking && e.currentAttackIndex !== undefined && e.attacks) {
            const att = e.attacks[e.currentAttackIndex];

            if (att) {
                // --- PHASE 1: CHARGING THE ATTACK ---
                if (state === AIState.ATTACK_CHARGE && e.attackTimer !== undefined) {
                    const totalCharge = (att.chargeTime || 1000) * 0.001;
                    _animState.progress = totalCharge > 0 ? Math.min(1.0, Math.max(0, 1.0 - (e.attackTimer / totalCharge))) : 1.0;

                    const handler = _chargeHandlers[att.type];
                    if (handler) handler(e, targetPos);

                    // Indicator Ring handling (Tank SMASH, Bloater EXPLODE, Boss AoEs — exact AoE radius!)
                    if (e.indicatorRing) {
                        if (att.radius) {
                            e.indicatorRing.visible = true;
                            e.indicatorRing.matrixAutoUpdate = true;
                            const safeScaleX = Math.max(0.01, _animState.targetScaleX);
                            const safeScaleY = Math.max(0.01, _animState.targetScaleY);
                            e.indicatorRing.position.set(0, -(_animState.targetPosY - 0.22) / safeScaleY, 0);
                            e.indicatorRing.rotation.set(-Math.PI / 2 - mesh.rotation.x, 0, -mesh.rotation.z);
                            e.indicatorRing.scale.setScalar(att.radius / safeScaleX);

                            const flashFreq = 5.0 + (_animState.progress * _animState.progress * 40.0);
                            const pulse = Math.sin(renderTime * 0.01 * flashFreq) * 0.5 + 0.5;
                            let hexColor = pulse > 0.5 ? 0xffffff : 0xff0000;
                            if (att.type === EnemyAttackType.FREEZE_JUMP) {
                                hexColor = pulse > 0.5 ? 0x88f0ff : 0x22aaff;
                            } else if (att.type === EnemyAttackType.SMASH) {
                                hexColor = pulse > 0.5 ? 0xffaa44 : 0xff2211;
                            } else if (att.type === EnemyAttackType.EXPLODE) {
                                hexColor = pulse > 0.5 ? 0xff7777 : 0xcc1118;
                            }
                            if (e.indicatorRing.userData.isEnemyRingGroup) {
                                const fillMat = (e.indicatorRing.children[0] as any).material;
                                const borderMat = (e.indicatorRing.children[1] as any).material;
                                if (fillMat) {
                                    fillMat.opacity = 0.16 + _animState.progress * 0.28 + pulse * 0.12;
                                    fillMat.color.setHex(hexColor);
                                }
                                if (borderMat) {
                                    borderMat.opacity = 0.55 + _animState.progress * 0.35 + pulse * 0.10;
                                    borderMat.color.setHex(hexColor);
                                }
                            } else if ((e.indicatorRing as any).material) {
                                const mat = (e.indicatorRing as any).material as any;
                                mat.opacity = 0.3 + _animState.progress * 0.6;
                                mat.color.setHex(hexColor);
                            }
                        } else {
                            e.indicatorRing.visible = false;
                            e.indicatorRing.matrixAutoUpdate = false;
                        }
                    }
                }

                // --- PHASE 2: EXECUTING THE ATTACK ---
                else if (state === AIState.ATTACKING && e.attackTimer !== undefined) {
                    const totalActive = (att.activeTime || 500) * 0.001;
                    _animState.progress = totalActive > 0 ? Math.min(1.0, Math.max(0, 1.0 - (e.attackTimer / totalActive))) : 1.0;

                    const handler = _executeHandlers[att.type];
                    if (handler) handler(e, targetPos);

                    // Keep ground target circle visible while Gårdsherren is airborne during FREEZE_JUMP!
                    if (e.indicatorRing) {
                        if (att.type === EnemyAttackType.FREEZE_JUMP && att.radius && _animState.progress < 0.80) {
                            e.indicatorRing.visible = true;
                            e.indicatorRing.matrixAutoUpdate = true;
                            const safeScaleY = Math.max(0.01, _animState.targetScaleY);
                            const safeScaleX = Math.max(0.01, _animState.targetScaleX);
                            e.indicatorRing.position.set(0, -(_animState.targetPosY - _animState.baseY - 0.22) / safeScaleY, 0);
                            e.indicatorRing.scale.setScalar(att.radius / safeScaleX);
                            const pulse = Math.sin(renderTime * 0.025) * 0.5 + 0.5;
                            const hexColor = pulse > 0.5 ? 0x88f0ff : 0x22aaff;
                            if (e.indicatorRing.userData.isEnemyRingGroup) {
                                const fillMat = (e.indicatorRing.children[0] as any).material;
                                const borderMat = (e.indicatorRing.children[1] as any).material;
                                if (fillMat) { fillMat.opacity = 0.28 + pulse * 0.22; fillMat.color.setHex(hexColor); }
                                if (borderMat) { borderMat.opacity = 0.72 + pulse * 0.25; borderMat.color.setHex(hexColor); }
                            } else if ((e.indicatorRing as any).material) {
                                const mat = (e.indicatorRing as any).material as any;
                                mat.opacity = 0.65 + pulse * 0.3;
                                mat.color.setHex(hexColor);
                            }
                        } else {
                            e.indicatorRing.visible = false;
                            e.indicatorRing.matrixAutoUpdate = false;
                        }
                    }
                }
            }
        }

        // --- PHASE 3: WALK CYCLE & DEFAULT STATE ---
        else {
            if (e.indicatorRing) {
                e.indicatorRing.visible = false;
                e.indicatorRing.matrixAutoUpdate = false;
            }

            const isMoving = state === AIState.CHASE || state === AIState.WANDER;
            const isGrappling = state === AIState.GRAPPLE;

            if (isGrappling) {
                // Respect the pendulum swing calculated in AI
                _animState.targetRotX = e.swingX || 0;
                _animState.targetRotZ = e.swingZ || 0;
                _animState.targetScaleY = _animState.baseScale * 1.05; // Slight stretch while hanging
                _animState.targetPosY = mesh.position.y; // Keep current Y from AI displacement
            }
            else if (e.state === AIState.FEAST && !isMoving) {
                // Hunched down feasting on a corpse with rhythmic tearing/chewing head-bobs
                const seed = (e.poolId || 0) * 1.6180339;
                const feastT = renderTime * 0.0085 + seed;
                const bite = Math.sin(feastT);
                const s = e.originalScale || 1.0;

                _animState.targetRotX = 0.88 + bite * 0.24;
                _animState.targetRotZ = Math.sin(feastT * 0.5) * 0.16;
                _animState.targetScaleY = _animState.baseScale * (0.78 + bite * 0.04);
                _animState.targetScaleX = _animState.baseScale * _animState.widthScale * 1.06;
                _animState.targetPosY = _animState.baseY - 0.48 * s + Math.max(0, bite) * 0.08;
            }
            else if (isMoving) {
                // Stable per-enemy phase seed (NEVER use live mesh.position which fights walkTime!)
                const idHash = e.id ? e.id.charCodeAt(e.id.length - 1) : 0;
                const seed = (idHash * 1.6180339) + (e.spawnPos ? (e.spawnPos.x * 0.17 + e.spawnPos.z * 0.11) : 0);
                const speedFactor = (e.speed || 20.0) / 20.0;

                // Accumulate scaled walk time (Zero-GC)
                e.walkTime = (e.walkTime || 0) + simDelta * 1000 * Math.max(0.55, speedFactor);
                const t = (e.walkTime * 0.0068) + seed;

                // Asymmetric zombie lurch & limp (distinct from smooth human gait)
                const sinT = Math.sin(t);
                const cosT = Math.cos(t);
                const limpHarmonic = Math.sin(t * 2.0 + 0.6);

                // Forward hunch + lurching pitch + drunken side-to-side sway
                _animState.targetRotX = 0.22 + Math.max(0, sinT) * 0.10 + limpHarmonic * 0.04;
                _animState.targetRotZ = sinT * 0.22 + cosT * 0.06;
                // Asymmetric hobble bounce (heavier drop on one foot)
                _animState.targetPosY = _animState.baseY + Math.max(0, sinT) * 0.16 + Math.max(0, -sinT) * 0.07;

                // Subtle organic heave without cartoonish squash-stretch
                _animState.targetScaleY = _animState.baseScale * (1.0 + limpHarmonic * 0.015);
                _animState.targetScaleX = _animState.baseScale * _animState.widthScale * (1.0 - limpHarmonic * 0.01);
            } else {
                const idHash = e.id ? e.id.charCodeAt(e.id.length - 1) : 0;
                const seed = (idHash * 1.6180339) + (e.spawnPos ? e.spawnPos.x * 0.17 : 0);
                const idleT = renderTime * 0.0022 + seed;
                const sinIdle = Math.sin(idleT);
                const swayIdle = Math.sin(idleT * 0.7 + 1.2);

                _animState.targetScaleY = _animState.baseScale * (1.0 + sinIdle * 0.02);
                _animState.targetScaleX = _animState.baseScale * _animState.widthScale * (1.0 - sinIdle * 0.01);
                _animState.targetScaleZ = _animState.baseScale * _animState.widthScale * (1.0 - sinIdle * 0.01);

                // Unsteady hunched undead idle sway
                _animState.targetRotX = 0.14 + sinIdle * 0.05;
                _animState.targetRotZ = swayIdle * 0.09;

                const s = e.originalScale;
                e.baseY = THREE.MathUtils.lerp(e.baseY, 1.0 * s, Math.min(1.0, 10 * simDelta));
            }
        }

        // --- APPLY TRANSFORMS (SMOOTH LERPING) ---
        e.animRotX += (_animState.targetRotX - e.animRotX) * Math.min(1.0, 15 * simDelta);
        e.animRotZ += (_animState.targetRotZ - e.animRotZ) * Math.min(1.0, 15 * simDelta);

        mesh.rotation.x = e.animRotX;
        mesh.rotation.z = e.animRotZ;

        mesh.scale.x += (_animState.targetScaleX - mesh.scale.x) * Math.min(1.0, 15 * simDelta);
        mesh.scale.y += (_animState.targetScaleY - mesh.scale.y) * Math.min(1.0, 15 * simDelta);
        mesh.scale.z += (_animState.targetScaleZ - mesh.scale.z) * Math.min(1.0, 15 * simDelta);

        // Position (Y & Hijacked X/Z)
        if (_animState.hijackPhysics) {
            mesh.position.x = _animState.targetPosX;
            mesh.position.z = _animState.targetPosZ;
        }

        if (isAttacking) {
            const att = e.attacks![e.currentAttackIndex!];
            const forceYPos = e.state === AIState.ATTACK_CHARGE || (att && (
                att.type === EnemyAttackType.JUMP ||
                att.type === EnemyAttackType.SMASH ||
                att.type === EnemyAttackType.MAGNETIC_CHAIN ||
                att.type === EnemyAttackType.ELECTRIC_BEAM
            ));

            if (forceYPos) {
                mesh.position.y = _animState.targetPosY;
            } else {
                // Standard lerp-to-height only if not airborne
                if (!letPhysicsControlY) {
                    mesh.position.y += (_animState.targetPosY - mesh.position.y) * Math.min(1.0, 10 * simDelta);
                }
            }
        } else {
            // Standard lerp-to-height only if not airborne
            if (!letPhysicsControlY) {
                mesh.position.y += (_animState.targetPosY - mesh.position.y) * Math.min(1.0, 15 * simDelta);
            }
        }

        if ((e.statusFlags & EnemyFlags.FLASH_ACTIVE) && (renderTime - (e.hitRenderTime || 0)) < 200) {
            const jitter = 0.15;
            mesh.rotation.x += (Math.random() - 0.5) * jitter;
            mesh.rotation.z += (Math.random() - 0.5) * jitter;
        }

        // --- STATUS PANIC JITTER (Phase 15 Visual Polish) ---
        const isBurning = (e.statusFlags & EnemyFlags.BURNING) !== 0;
        const isElectrocuted = (e.statusFlags & EnemyFlags.ELECTROCUTED) !== 0;
        const isDeadFlag = (e.statusFlags & EnemyFlags.DEAD) !== 0;

        if ((isBurning || isElectrocuted) && !isDeadFlag) {
            const jitterTime = renderTime * 0.01;
            // Burning is a flailing/shivering wave, Electrocuted is a high-frequency buzz
            const intensity = isBurning ? (0.08 + Math.sin(jitterTime) * 0.04) : 0.15;
            
            mesh.rotation.x += (Math.random() - 0.5) * intensity;
            mesh.rotation.z += (Math.random() - 0.5) * intensity;
            mesh.position.y += (Math.random() - 0.5) * intensity * 0.5;

            if (isElectrocuted) {
                const buzzScale = 1.0 + Math.sin(renderTime * 0.08) * 0.08;
                _animState.targetScaleX *= buzzScale;
                _animState.targetScaleY *= buzzScale;
                _animState.targetScaleZ *= buzzScale;
            }
        }

        // --- ARTICULATED BOSS RIG ANIMATION (Shared SSoT BossAnimator — 1:1 with Model Viewer!) ---
        const rig = mesh.userData?.rig;
        if (rig) {
            const idHash = e.id ? e.id.charCodeAt(e.id.length - 1) : 0;
            const bossSeed = (idHash * 1.6180339) + (e.spawnPos ? (e.spawnPos.x * 0.17 + e.spawnPos.z * 0.11) : 0);

            if (isAttacking && e.currentAttackIndex !== undefined && e.attacks) {
                const att = e.attacks[e.currentAttackIndex];
                _bossAnimState.mode = state === AIState.ATTACK_CHARGE ? 'attack_charge' : 'attack_strike';
                _bossAnimState.attackType = att ? att.type : EnemyAttackType.HIT;
                _bossAnimState.attackProgress = _animState.progress;
            } else if (state === AIState.CHASE) {
                _bossAnimState.mode = 'chase';
                _bossAnimState.attackProgress = 0;
            } else if (state === AIState.WANDER) {
                _bossAnimState.mode = 'wander';
                _bossAnimState.attackProgress = 0;
            } else {
                _bossAnimState.mode = 'idle';
                _bossAnimState.attackProgress = 0;
            }

            _bossAnimState.walkPhase = ((e.walkTime || 0) * 0.0068) + bossSeed;
            _bossAnimState.seed = bossSeed;
            _bossAnimState.baseY = _animState.baseY;
            _bossAnimState.driveRootTransform = false;

            BossAnimator.update(mesh, rig, _bossAnimState, renderTime, simDelta);
        }
    }
};
