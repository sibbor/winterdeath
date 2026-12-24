import * as THREE from 'three';
import { PlayerNodes } from '../../types/CareerStats';
import { CharacterRig } from '../../utils/assets/models/CharacterModels';
import { WeaponHoldStyle } from '../../utils/assets/models/WeaponModels';

export interface AnimState {
    isMoving: boolean;
    isRushing: boolean;
    isDodging: boolean;
    dodgeStartTime: number;
    staminaRatio: number;
    isDead?: boolean;
    deathStartTime?: number;
    isSpeaking: boolean;
    isThinking: boolean;
    isIdleLong: boolean;
    isCampfire?: boolean;      // Relaxed campfire stance + warming hands by the fire
    isCelebrating?: boolean;   // Jump+cheer phase
    isHugging?: boolean;       // Hug/embrace phase
    celebrateStartTime?: number;
    isWading?: boolean;
    isSwimming?: boolean;
    isStrafing?: boolean;
    isBacking?: boolean;
    strafeDirection?: number;
    moveForward?: number;       // Dot product of move dir & aim forward (-1..1)
    moveRight?: number;         // Dot product of move dir & aim right (-1..1)
    stridePhase?: number;       // Continuously accumulated gait phase (Zero-GC)
    hipYaw?: number;            // Smoothed lower-body locomotion yaw
    currentSpeedRatio?: number; // 1.0 = base speed, 2.0 = full rush, etc.
    renderTime: number;
    simTime: number;
    seed: number;
    isBurning?: boolean;

    // --- COMBAT / WEAPON STATE ---
    activeWeapon?: number;
    isFiring?: boolean;
    isChargingThrow?: boolean;
    lastShotTime?: number;

    // --- CACHED LEANING FOR SMOOTHER MOTION ---
    leanX?: number;
    leanZ?: number;

    // --- CACHED ENTITY STATE (Phase 13) ---
    nodes?: PlayerNodes;
    baseScale?: number;
    baseY?: number;
}

const HALF_PI = Math.PI * 0.5;

function lerpAngle(current: number, target: number, alpha: number): number {
    return current + (target - current) * alpha;
}

function dampAlpha(lambda: number, delta: number): number {
    const dt = delta > 0.0001 ? (delta < 0.1 ? delta : 0.1) : 0.016;
    return 1.0 - Math.exp(-lambda * dt);
}

/**
 * Animates articulated CharacterRig limbs (hips, legs, knees, torso, arms, elbows, head)
 * with realistic human biomechanics and Dead Nation-style twin-stick upper/lower body separation.
 * 100% Zero-GC math.
 */
function updateArticulatedLimbs(
    rig: CharacterRig,
    animState: AnimState,
    t: number,
    simTime: number,
    delta: number,
    bodyLeanX: number
) {
    const seed = animState.seed || 0;
    const dt = delta > 0.0001 ? (delta < 0.1 ? delta : 0.1) : 0.016;
    const smooth = dampAlpha(16.0, dt);
    const smoothSlow = dampAlpha(10.0, dt);
    const holdStyle = rig.activeHoldStyle ?? WeaponHoldStyle.NONE;

    // Target joint angles
    let hipYawTarget = 0;
    let hipRollTarget = 0;
    let hipBobY = 0;

    let lHipX = 0, lHipZ = 0, lKneeX = 0;
    let rHipX = 0, rHipZ = 0, rKneeX = 0;

    let torsoY = 0, torsoX = 0, torsoZ = 0;
    let headX = 0, headY = 0, headZ = 0;

    let lShX = 0, lShY = 0, lShZ = 0.08, lElbX = -0.15;
    let rShX = 0, rShY = 0, rShZ = -0.08, rElbX = -0.15, rHandZ = 0;

    const isCombatWeapon =
        holdStyle === WeaponHoldStyle.TWO_HAND_RIFLE ||
        holdStyle === WeaponHoldStyle.ONE_HAND_PISTOL ||
        holdStyle === WeaponHoldStyle.HEAVY_UNDERSLUNG;

    // --- 1. CONTINUOUS GAIT PHASE & LOWER BODY LOCOMOTION ---
    let gaitPhase = animState.stridePhase || 0;

    if (animState.isDead) {
        lHipX = 0.18; lHipZ = 0.16; lKneeX = 0.28;
        rHipX = -0.12; rHipZ = -0.18; rKneeX = 0.22;
    } else if (animState.isDodging) {
        const progress = Math.min(1.0, Math.max(0.0, (simTime - animState.dodgeStartTime) / 300));
        const tuck = Math.sin(progress * Math.PI);
        lHipX = -0.95 * tuck;
        lKneeX = 1.35 * tuck;
        rHipX = 0.65 * tuck;
        rKneeX = 0.85 * tuck;
        torsoX = 0.35 * tuck;
        hipBobY = -0.06 * tuck;
    } else if (animState.isSwimming) {
        gaitPhase += dt * 11.0;
        animState.stridePhase = gaitPhase;
        const kick = Math.sin(gaitPhase + seed);
        lHipX = kick * 0.55 + 0.25;
        lKneeX = Math.max(0, -kick) * 0.55 + 0.2;
        rHipX = -kick * 0.55 + 0.25;
        rKneeX = Math.max(0, kick) * 0.55 + 0.2;
    } else if (animState.isCelebrating) {
        gaitPhase += dt * 15.0;
        animState.stridePhase = gaitPhase;
        const bounce = Math.sin(gaitPhase + seed);
        lHipX = bounce * 0.28;
        rHipX = -bounce * 0.28;
        lKneeX = Math.max(0, bounce) * 0.50;
        rKneeX = Math.max(0, -bounce) * 0.50;
    } else if (animState.isMoving) {
        const speedRatio = animState.currentSpeedRatio || 1.0;
        const wadingFactor = animState.isWading ? 0.68 : 1.0;
        const rushBoost = animState.isRushing ? 1.28 : 1.0;

        // Smooth continuous angular velocity (radians/sec) — never jumps on speed change!
        const strideOmega = (9.2 * Math.min(1.85, Math.max(0.65, speedRatio))) * wadingFactor;
        gaitPhase += dt * strideOmega;
        if (gaitPhase > Math.PI * 200) gaitPhase -= Math.PI * 200;
        animState.stridePhase = gaitPhase;

        const phase = gaitPhase + seed;
        const stride = Math.sin(phase);
        const strideCos = Math.cos(phase);
        const doubleBounce = Math.cos(phase * 2.0); // Peak at passing, dip at contact

        // Compute twin-stick lower-body heading relative to upper-body aim
        const fwd = animState.moveForward ?? (animState.isBacking ? -1 : 1);
        const right = animState.moveRight ?? (animState.isStrafing ? (animState.strafeDirection || 1) : 0);
        const hasDir = (fwd * fwd + right * right) > 0.01;
        let dirSign = animState.isBacking ? -1 : 1;

        if (hasDir && isCombatWeapon) {
            // Angle of movement in local character space:
            // Facing +Z with Y-up, character-right is -X, so turning hips toward +right requires NEGATIVE Y rotation.
            let moveAngle = -Math.atan2(right, fwd);
            // If moving mostly backward, flip legs to backpedal naturally while turning hips slightly
            if (fwd < -0.35) {
                dirSign = -1;
                moveAngle = -Math.atan2(-right, -fwd);
            } else {
                dirSign = 1;
            }
            // Clamp hip yaw so torso counter-twist stays anatomically natural (±0.85 rad ≈ ±49°)
            hipYawTarget = Math.max(-0.85, Math.min(0.85, moveAngle * 0.78));
        } else if (animState.isStrafing) {
            hipYawTarget = -(animState.strafeDirection || 1) * 0.45;
        }

        // Biomechanical gait amplitudes
        const hipAmp = (animState.isRushing ? 0.88 : 0.66) * (animState.isWading ? 0.92 : 1.0);
        const kneeSwingAmp = (animState.isWading ? 1.25 : 0.98) * rushBoost;

        // Asymmetric leg swing: slightly stronger forward reach than back extension
        const lRaw = stride * dirSign;
        const rRaw = -stride * dirSign;
        lHipX = lRaw > 0 ? lRaw * hipAmp * 0.85 : lRaw * hipAmp * 1.12;
        rHipX = rRaw > 0 ? rRaw * hipAmp * 0.85 : rRaw * hipAmp * 1.12;

        // Realistic two-phase knee flexion:
        // 1) High flexion during swing-through recovery (sin(phase - 1.05))
        // 2) Subtle impact-cushioning bend during stance contact (cos(phase) > 0 for left stance)
        const lSwingKnee = Math.max(0, Math.sin(phase * dirSign - 1.05)) * kneeSwingAmp;
        const rSwingKnee = Math.max(0, Math.sin(phase * dirSign + Math.PI - 1.05)) * kneeSwingAmp;
        const lStanceFlex = Math.max(0, strideCos * dirSign) * 0.16;
        const rStanceFlex = Math.max(0, -strideCos * dirSign) * 0.16;

        lKneeX = 0.06 + lSwingKnee + lStanceFlex;
        rKneeX = 0.06 + rSwingKnee + rStanceFlex;

        // Natural pelvis biomechanics: vertical bounce, hip roll (drop on swing side), subtle hip twist
        hipBobY = -doubleBounce * (animState.isRushing ? 0.075 : 0.048);
        hipRollTarget = stride * 0.065;
        hipYawTarget += -stride * 0.09 * dirSign;

        // Spine counter-twist & athletic forward lean
        torsoZ = -stride * 0.045;
        torsoX = (animState.isRushing ? 0.16 : 0.06) + Math.abs(stride) * 0.03;
        if (!isCombatWeapon) {
            torsoY = -stride * 0.18 * rushBoost;
        }
    } else {
        // Grounded athletic combat/idle stance with organic breathing & weight shift
        const breathe = Math.sin(t * 0.0026 + seed);
        const weightShift = Math.sin(t * 0.0009 + seed * 1.7);
        hipBobY = breathe * 0.012;
        hipRollTarget = weightShift * 0.025;
        if (isCombatWeapon) {
            // Slight tactical staggered combat stance (left foot slightly forward)
            hipYawTarget = -0.18;
            lHipX = -0.10;
            rHipX = 0.12;
            lKneeX = 0.14;
            rKneeX = 0.16;
            lHipZ = 0.06;
            rHipZ = -0.06;
        } else {
            lHipZ = 0.04 + weightShift * 0.02;
            rHipZ = -0.04 + weightShift * 0.02;
            lKneeX = 0.05;
            rKneeX = 0.05;
        }
        torsoX = breathe * 0.02;
    }

    // Smooth hipYaw first so torso can accurately counter-rotate to stay locked on aim
    const currentHipYaw = lerpAngle(animState.hipYaw || 0, hipYawTarget, smoothSlow);
    animState.hipYaw = currentHipYaw;

    // --- 2. ARMS, WEAPON HOLDING & UPPER BODY ---
    if (animState.isDead) {
        lShX = 0.25; lShZ = 0.62; lElbX = -0.35;
        rShX = -0.18; rShZ = -0.68; rElbX = -0.28;
    } else if (animState.isSwimming) {
        const stroke = Math.sin(t * 0.009 + seed);
        lShX = -1.6 + stroke * 0.85;
        lShZ = 0.4 + Math.cos(t * 0.009 + seed) * 0.35;
        lElbX = -0.5;
        rShX = -1.6 - stroke * 0.85;
        rShZ = -0.4 - Math.cos(t * 0.009 + seed) * 0.35;
        rElbX = -0.5;
        headX = -0.65;
    } else if (animState.isCelebrating) {
        const wave = Math.sin(t * 0.02 + seed) * 0.22;
        lShX = -2.65 + wave; lShZ = 0.35; lElbX = -0.35;
        rShX = -2.65 - wave; rShZ = -0.35; rElbX = -0.35;
        headX = -0.15;
    } else if (animState.isHugging) {
        lShX = -1.15; lShY = -0.35; lShZ = 0.15; lElbX = -0.75;
        rShX = -1.15; rShY = 0.35; rShZ = -0.15; rElbX = -0.75;
        headZ = 0.12;
    } else if (isCombatWeapon) {
        // Compute crisp recoil kickback right after firing
        let recoil = 0;
        if (animState.lastShotTime && simTime >= animState.lastShotTime) {
            const sinceShot = simTime - animState.lastShotTime;
            if (sinceShot < 140) {
                recoil = Math.sin((1.0 - sinceShot / 140) * HALF_PI) * 0.22;
            }
        }
        if (animState.isFiring) {
            recoil = Math.max(recoil, 0.06 + Math.sin(t * 0.065) * 0.045);
        }

        // Aim compensation: cancel body forward lean + torso pitch so barrel stays dead level
        const levelComp = -(bodyLeanX * 0.85 + torsoX * 0.7);
        const strideSway = animState.isMoving
            ? Math.sin(gaitPhase + seed) * (animState.isRushing ? 0.075 : 0.045)
            : Math.sin(t * 0.0026 + seed) * 0.022;
        const aimBounce = animState.isMoving ? Math.cos((gaitPhase + seed) * 2.0) * 0.03 : 0;

        if (holdStyle === WeaponHoldStyle.TWO_HAND_RIFLE) {
            // Counter-rotate torso against hipYaw so shoulders + rifle stay aimed straight +Z
            const stanceYaw = -0.38;
            torsoY = stanceYaw - currentHipYaw;
            torsoX -= recoil * 0.18;
            headY = -stanceYaw;
            headX = -torsoX * 0.5;

            rShX = -0.58 + levelComp - recoil + aimBounce;
            rShY = 0.72;
            rShZ = strideSway * 0.4;
            rElbX = -0.99 - recoil * 0.65;
            rHandZ = -(stanceYaw + rShY);

            lShX = -1.12 + levelComp - recoil * 0.5 + aimBounce;
            lShY = -0.40;
            lShZ = strideSway * 0.4;
            lElbX = -0.18;
        } else if (holdStyle === WeaponHoldStyle.ONE_HAND_PISTOL) {
            const stanceYaw = -0.12;
            torsoY = stanceYaw - currentHipYaw;
            torsoX -= recoil * 0.14;
            headY = -stanceYaw;
            headX = -torsoX * 0.5;

            rShX = -1.32 + levelComp - recoil * 1.4 + aimBounce;
            rShY = 0.62;
            rShZ = strideSway * 0.35;
            rElbX = -0.25 - recoil * 0.55;
            rHandZ = -(stanceYaw + rShY);

            lShX = -1.32 + levelComp - recoil + aimBounce;
            lShY = -0.45;
            lShZ = strideSway * 0.35;
            lElbX = -0.25;
        } else {
            // HEAVY_UNDERSLUNG (Minigun)
            const stanceYaw = -0.36;
            torsoX = -0.06 - recoil * 0.1;
            torsoY = stanceYaw - currentHipYaw;
            headY = -stanceYaw;
            const vib = animState.isFiring ? Math.sin(t * 0.095) * 0.045 : 0;

            rShX = -0.35 + levelComp * 0.6 + vib + aimBounce;
            rShY = 0.55;
            rShZ = 0.0;
            rElbX = -1.22 - vib;
            rHandZ = -(stanceYaw + rShY);

            lShX = -1.16 + levelComp * 0.6 + vib + aimBounce;
            lShY = -0.64;
            lShZ = 0.0;
            lElbX = -0.46;
        }
    } else if (holdStyle === WeaponHoldStyle.THROWABLE) {
        if (animState.isChargingThrow) {
            torsoY = -0.38 - currentHipYaw;
            headY = 0.34;
            rShX = -2.45;
            rShZ = -0.25;
            rElbX = -0.55;
            lShX = -0.85;
            lShY = -0.2;
            lElbX = -0.35;
        } else {
            rShX = -0.65;
            rShZ = -0.10;
            rElbX = -0.75;
            if (animState.isMoving) {
                const swing = Math.sin(gaitPhase + seed);
                lShX = -swing * 0.62;
                lElbX = -0.25 - Math.max(0, swing) * 0.40;
            }
        }
    } else if (holdStyle === WeaponHoldStyle.RADIO) {
        rShX = -0.82;
        rShY = 0.18;
        rShZ = -0.10;
        rElbX = -1.15;

        if (animState.isMoving) {
            const swing = Math.sin(gaitPhase + seed);
            lShX = -swing * 0.62;
            lElbX = -0.25 - Math.max(0, swing) * 0.40;
        } else if (animState.isSpeaking) {
            rShX = -1.02 + Math.sin(t * 0.015 + seed) * 0.08;
            lShX = -0.35 + Math.sin(t * 0.012 + seed) * 0.25;
            lElbX = -0.55;
            headX = Math.sin(t * 0.014 + seed) * 0.10;
        } else {
            lShX = Math.sin(t * 0.002 + seed) * 0.04;
            lElbX = -0.18;
        }
    } else {
        // UNARMED (Camp family members & following family members)
        if (animState.isMoving) {
            const swing = Math.sin(gaitPhase + seed);
            const armAmp = animState.isRushing ? 0.92 : 0.65;

            lShX = -swing * armAmp;
            rShX = swing * armAmp;
            lElbX = -0.22 - Math.max(0, swing) * 0.52;
            rElbX = -0.22 - Math.max(0, -swing) * 0.52;
            lShZ = 0.10;
            rShZ = -0.10;
            headY = -torsoY * 0.6;
        } else if (animState.isSpeaking) {
            const g1 = Math.sin(t * 0.012 + seed);
            const g2 = Math.cos(t * 0.009 + seed * 1.3);
            lShX = -0.45 + g1 * 0.22;
            lShZ = 0.14;
            lElbX = -0.68 + g2 * 0.22;
            rShX = -0.38 - g2 * 0.20;
            rShZ = -0.14;
            rElbX = -0.62 + g1 * 0.20;
            headX = Math.sin(t * 0.016 + seed) * 0.10;
            headY = Math.sin(t * 0.006 + seed) * 0.14;
        } else if (animState.isThinking) {
            rShX = -0.85; rShY = 0.25; rElbX = -1.25;
            headX = 0.18 + Math.sin(t * 0.006) * 0.06;
        } else if (animState.isCampfire) {
            // Lifelike winter campfire idle: relaxed knee flex, subtle weight shift, periodic warming hands by the fire
            const breathe = Math.sin(t * 0.0024 + seed);
            const weightShift = Math.sin(t * 0.00085 + seed * 1.7);
            const warmCycle = Math.sin(t * 0.00045 + seed * 2.3);
            const warmBlend = Math.max(0, Math.min(1, (warmCycle - 0.15) * 2.2));
            const handRub = Math.sin(t * 0.011 + seed) * 0.08 * warmBlend;
            const glance = Math.sin(t * 0.00065 + seed * 3.1);

            // Relaxed athletic stance (feet slightly apart, gentle knee flex & hip weight shift)
            hipRollTarget = weightShift * 0.045;
            hipBobY = -0.025 + breathe * 0.012;
            lHipZ = 0.075 - weightShift * 0.02;
            rHipZ = -0.075 - weightShift * 0.02;
            lHipX = -0.06 + Math.max(0, weightShift) * 0.07;
            rHipX = -0.06 + Math.max(0, -weightShift) * 0.07;
            lKneeX = 0.11 + Math.max(0, weightShift) * 0.08;
            rKneeX = 0.11 + Math.max(0, -weightShift) * 0.08;

            // Gentle lean toward the warmth + slow natural head glances
            torsoX = 0.04 + warmBlend * 0.10 + breathe * 0.02;
            torsoY = weightShift * 0.08;
            headY = glance * 0.24 - torsoY * 0.5;
            headX = 0.08 + warmBlend * 0.06 + breathe * 0.025;

            // Blend between relaxed hanging/bent arms and warming hands toward the fire
            lShX = (-0.10 + breathe * 0.03) * (1 - warmBlend) + (-0.72 + handRub) * warmBlend;
            rShX = (-0.10 - breathe * 0.03) * (1 - warmBlend) + (-0.72 - handRub) * warmBlend;
            lShY = -0.28 * warmBlend;
            rShY = 0.28 * warmBlend;
            lShZ = 0.11 * (1 - warmBlend) + 0.04 * warmBlend;
            rShZ = -0.11 * (1 - warmBlend) - 0.04 * warmBlend;
            lElbX = -0.26 * (1 - warmBlend) + (-0.88 - handRub * 0.8) * warmBlend;
            rElbX = -0.26 * (1 - warmBlend) + (-0.88 + handRub * 0.8) * warmBlend;
        } else {
            const breathe = Math.sin(t * 0.0025 + seed);
            const look = Math.sin(t * 0.0007 + seed * 2.1);
            lHipZ = 0.055;
            rHipZ = -0.055;
            lKneeX = 0.06;
            rKneeX = 0.06;
            lShZ = 0.10 + breathe * 0.025;
            rShZ = -0.10 - breathe * 0.025;
            lShX = -0.06 + breathe * 0.03;
            rShX = -0.06 - breathe * 0.03;
            lElbX = -0.24;
            rElbX = -0.24;
            headY = look * 0.18;
            headX = breathe * 0.03;
        }
    }

    // --- 3. SMOOTHLY APPLY JOINT TRANSFORMS (Zero-GC) ---
    rig.hips.rotation.y = currentHipYaw;
    rig.hips.rotation.z = lerpAngle(rig.hips.rotation.z, hipRollTarget, smooth);
    // Preserve base hip height (-0.185 in CharacterModels) + subtle biomechanical vertical bounce
    if (rig.hips.userData.baseY === undefined) {
        rig.hips.userData.baseY = rig.hips.position.y;
    }
    rig.hips.position.y = lerpAngle(rig.hips.position.y, rig.hips.userData.baseY + hipBobY, smooth);

    rig.leftHip.rotation.x = lerpAngle(rig.leftHip.rotation.x, lHipX, smooth);
    rig.leftHip.rotation.z = lerpAngle(rig.leftHip.rotation.z, lHipZ, smooth);
    rig.leftKnee.rotation.x = lerpAngle(rig.leftKnee.rotation.x, lKneeX, smooth);

    rig.rightHip.rotation.x = lerpAngle(rig.rightHip.rotation.x, rHipX, smooth);
    rig.rightHip.rotation.z = lerpAngle(rig.rightHip.rotation.z, rHipZ, smooth);
    rig.rightKnee.rotation.x = lerpAngle(rig.rightKnee.rotation.x, rKneeX, smooth);

    rig.torso.rotation.x = lerpAngle(rig.torso.rotation.x, torsoX, smooth);
    rig.torso.rotation.y = lerpAngle(rig.torso.rotation.y, torsoY, smooth);
    rig.torso.rotation.z = lerpAngle(rig.torso.rotation.z, torsoZ, smooth);

    rig.head.rotation.x = lerpAngle(rig.head.rotation.x, headX, smooth);
    rig.head.rotation.y = lerpAngle(rig.head.rotation.y, headY, smooth);
    rig.head.rotation.z = lerpAngle(rig.head.rotation.z, headZ, smooth);

    rig.leftShoulder.rotation.x = lerpAngle(rig.leftShoulder.rotation.x, lShX, smooth);
    rig.leftShoulder.rotation.y = lerpAngle(rig.leftShoulder.rotation.y, lShY, smooth);
    rig.leftShoulder.rotation.z = lerpAngle(rig.leftShoulder.rotation.z, lShZ, smooth);
    rig.leftElbow.rotation.x = lerpAngle(rig.leftElbow.rotation.x, lElbX, smooth);

    rig.rightShoulder.rotation.x = lerpAngle(rig.rightShoulder.rotation.x, rShX, smooth);
    rig.rightShoulder.rotation.y = lerpAngle(rig.rightShoulder.rotation.y, rShY, smooth);
    rig.rightShoulder.rotation.z = lerpAngle(rig.rightShoulder.rotation.z, rShZ, smooth);
    rig.rightElbow.rotation.x = lerpAngle(rig.rightElbow.rotation.x, rElbX, smooth);
    rig.rightHand.rotation.z = lerpAngle(rig.rightHand.rotation.z, rHandZ, smooth);
}

export const PlayerAnimator = {

    update: (
        mesh: THREE.Mesh | THREE.Object3D,
        animState: AnimState,
        renderTime: number,
        delta: number
    ) => {
        if (!mesh) return;

        const simTime = animState.simTime || renderTime;
        const t = animState.renderTime;
        const seed = animState.seed || 0;

        // O(1) Zero-GC rig resolution (works for player body, family body, and outer camp wrapper)
        const rig: CharacterRig | null =
            (animState.nodes?.rig as CharacterRig | undefined) ||
            (mesh.userData?.rig as CharacterRig | undefined) ||
            null;

        // --- 1. Math Hoisting (Zero-GC / O(1)) ---
        const breatheSpeed = 0.003 + ((1.0 - animState.staminaRatio) * 0.012);
        const breatheAmp = 0.015 + ((1.0 - animState.staminaRatio) * 0.04);

        const sinBreathe = Math.sin(t * breatheSpeed + seed);
        const sinIdleLong = Math.sin(t * 0.002 + seed * 0.5);
        const sinShift = Math.sin(t * 0.0006 + seed * 3);

        // --- 2. Base Variables ---
        let scaleY = 1.0;
        let scaleXZ = 1.0;
        let rotationX = 0;
        let rotationZ = 0;
        let positionY = 0;

        let moveSpeed = 0;
        let wadingFactor = 1.0;
        let bob = 0;

        // --- 3. State Machine (Priority Order) ---

        // Death animation early out
        if (animState.isDead) {
            const isBurning = animState.isBurning || (animState as any).isBurningDead;
            const isElectrocuted = (animState as any).isElectrocuted;
            const isBiting = (animState as any).isBiting;
            const deathDuration = isBurning ? 1500 : 350;
            const progress = Math.min(1.0, Math.max(0.0, (simTime - (animState.deathStartTime || simTime)) / deathDuration));

            rotationX = -Math.PI / 2 * progress;
            positionY = -0.8 * progress;
            rotationZ = 0;

            let shiverX = 0;
            let shiverZ = 0;

            if (isBiting && progress < 1.0) {
                shiverX = Math.sin(t * 0.05) * 0.1;
                shiverZ = Math.cos(t * 0.05) * 0.1;
            }

            if (isElectrocuted && progress < 1.0) {
                shiverX = (Math.random() - 0.5) * 0.08;
                shiverZ = (Math.random() - 0.5) * 0.08;
                rotationX += (Math.random() - 0.5) * 0.1;
                rotationZ = (Math.random() - 0.5) * 0.1;
            }

            let scaleFactor = 1.0;
            if (isBurning) {
                scaleFactor = Math.max(0.0, 1.0 - progress);
            }

            const baseScale = (animState.baseScale ?? (mesh.userData.baseScale || 1.0)) * scaleFactor;
            const baseY = animState.baseY ?? (mesh.userData.baseY || 0);

            mesh.scale.set(baseScale, baseScale, baseScale);
            mesh.rotation.x = rotationX;
            mesh.rotation.z = rotationZ;
            mesh.position.set(shiverX, (baseY * scaleFactor) + positionY, shiverZ);

            if (rig) {
                updateArticulatedLimbs(rig, animState, t, simTime, delta, rotationX);
            }

            // Hide weapons / laser sight when dead
            if (animState.nodes?.gun) animState.nodes.gun.visible = false;
            if (animState.nodes?.laserSight) animState.nodes.laserSight.visible = false;
            return;
        }

        // Restore visibility when alive
        mesh.visible = true;
        if (animState.nodes?.gun) animState.nodes.gun.visible = true;

        // Dodging animation (Athletic Leap/Dash pose)
        if (animState.isDodging) {
            const progress = Math.min(1.0, Math.max(0.0, (simTime - animState.dodgeStartTime) / 300));
            rotationX = 0.55 * (1.0 - progress * 0.5);
            const archFactor = Math.sin(progress * Math.PI);
            scaleY = 1.0 + (archFactor * 0.12);
            scaleXZ = 1.0 - (archFactor * 0.06);
            positionY = archFactor * 0.45;
        }

        // Celebration: Jump + Cheer bounce
        else if (animState.isCelebrating) {
            const bounce = Math.abs(Math.sin(t * 0.025 + seed));
            positionY = bounce * 0.55;
            scaleY = 1.0 + bounce * 0.08;
            scaleXZ = 1.0 - bounce * 0.04;
            rotationX = -0.14 * bounce;
            rotationZ = Math.sin(t * 0.02 + seed) * 0.06;
        }

        // Burning: Procedural flailing/shivering
        if (animState.isBurning && !animState.isDead) {
            const intensity = 0.08 + Math.sin(t * 0.01) * 0.04;
            rotationX += (Math.random() - 0.5) * intensity;
            rotationZ += (Math.random() - 0.5) * intensity;
            positionY += (Math.random() - 0.5) * intensity * 0.5;
        }

        // Hugging close embrace
        else if (animState.isHugging) {
            rotationX = 0.25 + Math.sin(t * 0.004 + seed) * 0.06;
            rotationZ = Math.sin(t * 0.003 + seed * 1.7) * 0.08;
            positionY = Math.sin(t * 0.003 + seed) * 0.03;
        }

        // Swimming Animation
        else if (animState.isSwimming) {
            const swimSpeed = 0.008;
            bob = Math.sin(t * swimSpeed);
            rotationX = 1.35;
            positionY = -0.7 + bob * 0.15;
            scaleY = 1.0 + bob * 0.04;
            rotationZ = Math.sin(t * swimSpeed * 0.5) * 0.08;
        }

        // Moving animation
        else if (animState.isMoving) {
            const baseFrequency = 0.011;
            const speedRatio = animState.currentSpeedRatio || 1.0;
            moveSpeed = baseFrequency * speedRatio;
            wadingFactor = animState.isWading ? 0.65 : 1.0;

            const moveTime = t * moveSpeed * wadingFactor;
            bob = Math.sin(moveTime);
            const absBob = Math.abs(bob);
            const cosWobble = Math.cos(moveTime);
            const rushFactor = animState.isRushing ? 1.5 : 1.0;

            let targetLeanX = animState.isRushing ? 0.28 : (animState.isWading ? 0.20 : 0.12);
            let targetLeanZ = 0;

            if (animState.isBacking) {
                targetLeanX = -0.10;
            } else if (animState.isStrafing) {
                targetLeanX = 0.04;
                targetLeanZ = (animState.strafeDirection || 0) * 0.18;
            }

            animState.leanX = THREE.MathUtils.lerp(animState.leanX || 0, targetLeanX, Math.min(1.0, 10 * delta));
            animState.leanZ = THREE.MathUtils.lerp(animState.leanZ || 0, targetLeanZ, Math.min(1.0, 10 * delta));

            rotationX = animState.leanX;
            rotationZ = animState.leanZ + (cosWobble * 0.035);

            // Subtle realistic stride bounce (articulated hips & knees do the real stride work!)
            if (rig) {
                positionY = animState.isWading ? absBob * 0.10 : 0;
                scaleY = 1.0;
                scaleXZ = 1.0;
            } else {
                positionY = absBob * 0.20 * rushFactor;
                if (animState.isWading) positionY += absBob * 0.14;
                scaleY = 1.0 + (absBob * 0.10 * rushFactor);
                scaleXZ = 1.0 - (absBob * 0.05 * rushFactor);
            }
        }

        // Stationary behaviors
        else {
            animState.leanX = THREE.MathUtils.lerp(animState.leanX || 0, 0, Math.min(1.0, 10 * delta));
            animState.leanZ = THREE.MathUtils.lerp(animState.leanZ || 0, 0, Math.min(1.0, 10 * delta));

            rotationX = animState.leanX;
            rotationZ = animState.leanZ + (rig ? 0 : (Math.sin(t * 0.001 + seed) * 0.018));

            scaleY = rig ? 1.0 : (1.0 + (sinBreathe * breatheAmp));
            scaleXZ = rig ? 1.0 : (1.0 - (sinBreathe * (breatheAmp * 0.5)));

            if (animState.isSpeaking) {
                const talkWobble = Math.sin(t * 0.025) * 0.04;
                scaleY += talkWobble + 0.03;
                scaleXZ -= talkWobble * 0.3;
            } else if (animState.isThinking) {
                const nod = Math.sin(t * 0.008);
                rotationX = 0.16 + (nod * 0.06);
                rotationZ += Math.sin(t * 0.003) * 0.06;
            } else if (animState.isIdleLong) {
                const shiverTrigger = Math.sin(t * 0.00015 + seed);
                if (shiverTrigger > 0.8) rotationZ += Math.sin(t * 0.05) * 0.035;
                if (sinShift > 0.95) {
                    positionY = Math.sin(t * 0.01) * 0.05;
                    rotationX += Math.sin(t * 0.005) * 0.03;
                }
            } else {
                positionY = sinIdleLong * 0.02;
            }
        }

        // --- 4. Apply Whole-Body Transforms ---
        const baseScale = animState.baseScale ?? (mesh.userData.baseScale || 1.0);
        const baseY = animState.baseY ?? (mesh.userData.baseY || 0);

        mesh.scale.set(scaleXZ * baseScale, scaleY * baseScale, scaleXZ * baseScale);
        mesh.rotation.x = rotationX;
        mesh.rotation.z = rotationZ;
        mesh.position.y = (baseY * scaleY) + positionY;

        // --- 5. Animate Articulated Limbs (Legs, Knees, Arms, Elbows, Head, Weapon Pose) ---
        if (rig) {
            updateArticulatedLimbs(rig, animState, t, simTime, delta, rotationX);
        } else {
            // Legacy fallback for non-rigged entities (e.g. pets)
            const nodes = animState.nodes;
            if (nodes?.gun) {
                nodes.gun.rotation.x = -rotationX;
            }
        }
    }
};
