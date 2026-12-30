import * as THREE from 'three';
import { PlayerNodes } from '../../types/CareerStats';
import { CharacterRig } from '../../utils/assets/models/CharacterModels';
import { WeaponHoldStyle } from '../../utils/assets/models/WeaponModels';
import { RagdollPhysics } from '../../utils/physics/RagdollPhysics';
import { HairShader } from '../../utils/assets/HairShader';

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
    isShocked?: boolean;
    isFreezing?: boolean;

    // --- COMBAT / WEAPON STATE ---
    activeWeapon?: number;
    isFiring?: boolean;
    isChargingThrow?: boolean;
    isReloading?: boolean;
    reloadProgress?: number;    // 0..1 while reloading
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
    const smooth = dampAlpha(animState.isDodging ? 30.0 : 16.0, dt);
    const smoothSlow = dampAlpha(animState.isDodging ? 22.0 : 10.0, dt);
    const holdStyle = rig.activeHoldStyle ?? WeaponHoldStyle.NONE;

    // Target joint angles
    let hipPitchTarget = 0;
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
        const isBurning = animState.isBurning || (animState as any).isBurningDead;
        const isElectrocuted = (animState as any).isElectrocuted;
        const isDrowned = (animState as any).isDrowned;
        const elapsedSec = Math.max(0, (simTime - (animState.deathStartTime || simTime)) * 0.001);

        if (isDrowned) {
            // FLOATING DROWNED: ALWAYS face-down (+PI/2) — legs hang limply straight DOWN into the water!
            const sway1 = Math.sin(t * 0.0019 + seed) * 0.14;
            const sway2 = Math.cos(t * 0.0016 + seed * 1.4) * 0.12;
            // Face-down (rotX = +PI/2) -> local +Z points straight down -> hipX = -1.25 hangs legs straight down!
            lHipX = -1.25 + sway1;
            rHipX = -1.20 - sway2;
            lKneeX = 0.28 + Math.abs(sway1) * 0.5;
            rKneeX = 0.34 + Math.abs(sway2) * 0.5;
            lHipZ = 0.12 + sway2 * 0.25;
            rHipZ = -0.12 - sway1 * 0.25;
            torsoX = -0.14;
            headX = -0.42 + sway1 * 0.3;
            headY = Math.sin(t * 0.0011 + seed) * 0.35;
        } else if (isElectrocuted) {
            // Bursty alternating-current muscle lockup & sharp spasms -> then relax completely LIMP!
            const convulse = Math.max(0, 1.0 - Math.max(0, elapsedSec - 0.20) / 2.25);
            const limp = 1.0 - convulse;
            const joltBurst = 0.38 + 0.62 * Math.pow(Math.max(0, Math.sin(t * 0.017 + seed)), 0.45);
            const activeSpasm = convulse * joltBurst;
            const s1 = Math.sin(t * 0.072 + seed);
            const s2 = Math.cos(t * 0.098 + seed * 1.9);
            const s3 = Math.sin(t * 0.125 + seed * 0.7);
            // Rigid arched muscle lockup with sharp twitching knees & spine
            lHipX = (-0.28 + s1 * 0.34) * activeSpasm + 0.10 * limp;
            rHipX = (-0.22 - s2 * 0.34) * activeSpasm - 0.14 * limp;
            lKneeX = (0.68 + Math.abs(s2) * 0.65) * activeSpasm + 0.28 * limp;
            rKneeX = (0.62 + Math.abs(s1) * 0.65) * activeSpasm + 0.22 * limp;
            lHipZ = 0.14 + s3 * 0.22 * activeSpasm + 0.12 * limp;
            rHipZ = -0.14 - s3 * 0.22 * activeSpasm - 0.10 * limp;
            torsoX = (-0.26 + s1 * 0.18) * activeSpasm + 0.10 * limp; // Back arched in electric tetany!
            torsoY = s2 * 0.26 * activeSpasm + 0.16 * limp;
            torsoZ = s3 * 0.24 * activeSpasm + 0.08 * limp;
            headX = (-0.42 + s3 * 0.28) * activeSpasm + 0.22 * limp; // Head jerked back
            headY = s1 * 0.36 * activeSpasm + ((seed % 2 === 0 ? 1 : -1) * 0.65) * limp;
            headZ = s2 * 0.32 * activeSpasm + 0.26 * limp;
        } else if (isBurning) {
            // Stop-drop-and-roll: curling knees & pushing legs smoothly to roll body over to put out flames!
            const writhe = Math.max(0, 1.0 - Math.max(0, elapsedSec - 0.35) / 2.25);
            const limp = 1.0 - writhe;
            const w1 = Math.sin(t * 0.0065 + seed);
            const w2 = Math.cos(t * 0.0085 + seed * 1.7);
            lHipX = (-0.65 + w1 * 0.42) * writhe + 0.08 * limp;
            rHipX = (-0.55 - w1 * 0.42) * writhe - 0.12 * limp;
            lKneeX = (1.15 + w2 * 0.45) * writhe + 0.26 * limp;
            rKneeX = (1.10 - w2 * 0.45) * writhe + 0.22 * limp;
            lHipZ = 0.16 + w2 * 0.14 * writhe + 0.14 * limp;
            rHipZ = -0.16 - w2 * 0.14 * writhe - 0.12 * limp;
            torsoX = (0.34 + w2 * 0.18) * writhe + 0.10 * limp;
            torsoY = w1 * 0.42 * writhe + 0.15 * limp;
            torsoZ = w2 * 0.28 * writhe;
            headX = (0.22 + w1 * 0.20) * writhe + 0.22 * limp;
            headY = w2 * 0.48 * writhe + ((seed % 2 === 0 ? -1 : 1) * 0.62) * limp;
        } else {
            lHipX = 0.18; lHipZ = 0.16; lKneeX = 0.28;
            rHipX = -0.12; rHipZ = -0.18; rKneeX = 0.22;
        }
    } else if (animState.isDodging) {
        const progress = Math.min(1.0, Math.max(0.0, (simTime - animState.dodgeStartTime) / 300));
        // Athletic 3-phase sprint/lunge dodge:
        // Phase 1 (0.00..0.34): Coil low — both knees deeply bent, back leg loaded behind body
        // Phase 2 (0.34..0.84): Explosive push-off — front leg drives into a sharp pointed bent-knee lift (<),
        //                       while back leg extends explosively from deeply bent -> fully straightened behind!
        // Phase 3 (0.84..1.00): Clean athletic landing settle
        if (progress < 0.34) {
            const u = progress / 0.34;
            const c = u * u * (3.0 - 2.0 * u); // smoothstep 0 -> 1
            // Front (left) leg pre-bends knee forward-down
            lHipX = -0.78 * c;
            lKneeX = 1.48 * c;
            lHipZ = 0.08 * c;
            // Back (right) leg coils BEHIND hips with a deep bent knee, loaded to push off!
            rHipX = 0.28 * c;
            rKneeX = 1.38 * c;
            rHipZ = -0.08 * c;

            hipBobY = -0.34 * c;
            hipRollTarget = -0.08 * c;
            torsoX = 0.44 * c;
            torsoY = -0.14 * c;
            headX = -0.30 * c;
        } else if (progress < 0.84) {
            const u = (progress - 0.34) / 0.50;
            const p = u * u * (3.0 - 2.0 * u); // 0 (coiled) -> 1 (full push-off drive)
            // Front (left) leg: sharp pointed bent-knee lift forward (thigh ~78° forward, shin tucked tightly ~118° back!)
            lHipX = -0.78 + (-1.36 - -0.78) * p;
            lKneeX = 1.48 + (2.06 - 1.48) * p;
            lHipZ = 0.08;
            // Back (right) leg: drives explosively from deeply BENT (+0.28, knee +1.38) -> STRAIGHTENED push-off (+0.98, knee +0.06)!
            rHipX = 0.28 + (0.98 - 0.28) * p;
            rKneeX = 1.38 * (1.0 - p) + 0.06 * p;
            rHipZ = -0.08 * (1.0 - p * 0.5);

            hipBobY = -0.34 + 0.24 * p;
            hipRollTarget = -0.08 + 0.16 * p;
            torsoX = 0.44 - 0.08 * p;
            torsoY = -0.14 + 0.32 * p;
            headX = -0.30 + 0.06 * p;
        } else {
            const u = (progress - 0.84) / 0.16;
            const r = 1.0 - (u * u * (3.0 - 2.0 * u)); // 1 -> 0 smooth settle
            lHipX = -1.36 * r;
            lKneeX = 2.06 * r;
            lHipZ = 0.08 * r;
            rHipX = 0.98 * r;
            rKneeX = 0.06 * r;
            hipBobY = -0.10 * r;
            hipRollTarget = 0.08 * r;
            torsoX = 0.36 * r;
            torsoY = 0.18 * r;
            headX = -0.24 * r;
        }
    } else if (animState.isSwimming) {
        // Breaststroke (bröstsim): belly-down pitch, frog-kick legs drawing up & snapping together
        const swimOmega = animState.isMoving ? 5.8 : 3.4;
        gaitPhase += dt * swimOmega;
        if (gaitPhase > Math.PI * 200) gaitPhase -= Math.PI * 200;
        animState.stridePhase = gaitPhase;

        const strokePhase = gaitPhase + seed;
        const kickDraw = Math.max(0, Math.sin(strokePhase - 0.9));
        const kickSnap = Math.max(0, -Math.sin(strokePhase - 0.9));

        hipPitchTarget = 1.24 + Math.sin(strokePhase) * 0.05;
        hipBobY = -0.02 + Math.sin(strokePhase) * 0.035;

        // Symmetrical frog-kick: draw knees up & splay outward, then whip straight back together
        lHipX = -0.15 - kickDraw * 0.62 + kickSnap * 0.16;
        rHipX = -0.15 - kickDraw * 0.62 + kickSnap * 0.16;
        lHipZ = 0.08 + kickDraw * 0.44;
        rHipZ = -0.08 - kickDraw * 0.44;
        lKneeX = 0.10 + kickDraw * 1.42;
        rKneeX = 0.10 + kickDraw * 1.42;
        torsoX = -0.18 + Math.sin(strokePhase) * 0.04;
        headX = -0.92;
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
        // Negate strafe direction so left/right strafe animations push off in the actual travel direction (no moonwalking!)
        const right = -(animState.moveRight ?? (animState.isStrafing ? (animState.strafeDirection || 1) : 0));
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
            hipYawTarget = (animState.strafeDirection || 1) * 0.45;
        }

        // Biomechanical gait amplitudes (tuned for clear top-down & close-up readability)
        const hipAmp = (animState.isRushing ? 0.96 : 0.74) * (animState.isWading ? 0.92 : 1.0);
        const kneeSwingAmp = (animState.isWading ? 1.30 : 1.08) * rushBoost;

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

        // Spine counter-twist, athletic forward lean & genuine lateral side-step when strafing left/right
        if (animState.isStrafing) {
            const sDir = -(animState.strafeDirection || 1);
            const latStep = stride * 0.34;
            lHipZ = 0.12 + latStep * sDir;
            rHipZ = -0.12 + latStep * sDir;
            hipRollTarget = sDir * 0.11 + stride * 0.05;
            torsoZ = -sDir * 0.14 - stride * 0.04;
        } else {
            torsoZ = -stride * 0.045;
        }
        torsoX = (animState.isRushing ? 0.16 : 0.06) + Math.abs(stride) * 0.03;
        if (!isCombatWeapon) {
            torsoY = -stride * 0.18 * rushBoost;
        }
    } else {
        // Calm, grounded idle stance — ZERO frantic side-to-side swaying!
        const breathe = Math.sin(t * 0.0022 + seed);
        hipBobY = breathe * 0.010;
        hipRollTarget = 0;
        if (isCombatWeapon) {
            // Slight tactical staggered combat stance (left foot slightly forward)
            hipYawTarget = -0.18;
            lHipX = -0.10;
            rHipX = 0.12;
            lKneeX = 0.14;
            rKneeX = 0.16;
            lHipZ = 0.06;
            rHipZ = -0.06;
            torsoX = breathe * 0.02;
        } else {
            // Deterministic Zero-GC random idle pose cycle (~5.5s per pose, smooth blend in/hold/out)
            const cycleDur = 5.5;
            const timeSec = t * 0.001 + seed * 3.7;
            const slot = Math.floor(timeSec / cycleDur);
            const localT = (timeSec - slot * cycleDur) / cycleDur; // 0..1
            // Smooth envelope: 0->1 over first 18%, hold until 78%, 1->0 over last 22%
            let poseBlend = 1.0;
            if (localT < 0.18) {
                const u = localT / 0.18;
                poseBlend = u * u * (3.0 - 2.0 * u);
            } else if (localT > 0.78) {
                const u = (1.0 - localT) / 0.22;
                poseBlend = u * u * (3.0 - 2.0 * u);
            }
            // Deterministic hash -> 0: relaxed glance, 1: lean on hip, 2: arms crossed, 3: hands on hips, 4: stretch
            const h = Math.abs(Math.sin(slot * 12.9898 + seed * 78.233) * 43758.5453);
            const poseId = Math.floor((h - Math.floor(h)) * 5.0);
            const hipSide = (Math.floor(h * 10.0) % 2 === 0) ? 1 : -1;

            lHipZ = 0.055;
            rHipZ = -0.055;
            lKneeX = 0.06;
            rKneeX = 0.06;
            torsoX = breathe * 0.018;

            if (poseId === 1) {
                // Lean casually on one hip ("luta på ena höften")
                hipRollTarget = hipSide * 0.11 * poseBlend;
                torsoZ = -hipSide * 0.09 * poseBlend;
                headZ = hipSide * 0.06 * poseBlend;
                headY = -hipSide * 0.14 * poseBlend;
                if (hipSide > 0) {
                    lHipX = -0.14 * poseBlend;
                    lKneeX = 0.06 + 0.24 * poseBlend;
                    lHipZ = 0.055 + 0.09 * poseBlend;
                    rHipZ = -0.055 + 0.03 * poseBlend;
                } else {
                    rHipX = -0.14 * poseBlend;
                    rKneeX = 0.06 + 0.24 * poseBlend;
                    rHipZ = -0.055 - 0.09 * poseBlend;
                    lHipZ = 0.055 - 0.03 * poseBlend;
                }
            } else if (poseId === 2) {
                // Slight relaxed stance while crossing arms
                hipRollTarget = hipSide * 0.045 * poseBlend;
                torsoZ = -hipSide * 0.035 * poseBlend;
                torsoX = -0.03 * poseBlend + breathe * 0.015;
                headY = hipSide * 0.12 * poseBlend;
            } else if (poseId === 3) {
                // Confident stance with hands on hips
                hipRollTarget = hipSide * 0.065 * poseBlend;
                torsoZ = -hipSide * 0.05 * poseBlend;
                lHipZ = 0.055 + 0.05 * poseBlend;
                rHipZ = -0.055 - 0.05 * poseBlend;
                headY = Math.sin(localT * Math.PI * 2.0) * 0.14 * poseBlend;
            } else if (poseId === 4) {
                // Stretch back gently
                torsoX = -0.16 * poseBlend;
                headX = -0.18 * poseBlend;
                hipBobY = breathe * 0.01 + 0.025 * poseBlend;
            } else {
                // Calm relaxed standing with gentle look around
                headY = Math.sin(localT * Math.PI * 2.0) * 0.22 * poseBlend;
                headX = breathe * 0.025;
            }
        }
    }

    // Smooth hipYaw first so torso can accurately counter-rotate to stay locked on aim
    const currentHipYaw = lerpAngle(animState.hipYaw || 0, hipYawTarget, smoothSlow);
    animState.hipYaw = currentHipYaw;

    // --- 2. ARMS, WEAPON HOLDING & UPPER BODY ---
    if (animState.isDead) {
        const isBurning = animState.isBurning || (animState as any).isBurningDead;
        const isElectrocuted = (animState as any).isElectrocuted;
        const isDrowned = (animState as any).isDrowned;
        const elapsedSec = Math.max(0, (simTime - (animState.deathStartTime || simTime)) * 0.001);

        if (isDrowned) {
            // FLOATING DROWNED: ALWAYS face-down — arms hang straight DOWN into water!
            const sway1 = Math.sin(t * 0.0017 + seed + 1.1) * 0.16;
            const sway2 = Math.cos(t * 0.0015 + seed * 1.7) * 0.16;
            lShX = -1.48 + sway1;
            rShX = -1.44 - sway2;
            lShZ = 0.22 + sway2 * 0.3;
            rShZ = -0.22 - sway1 * 0.3;
            lElbX = -0.18 - Math.abs(sway1) * 0.35;
            rElbX = -0.22 - Math.abs(sway2) * 0.35;
        } else if (isElectrocuted) {
            const convulse = Math.max(0, 1.0 - Math.max(0, elapsedSec - 0.20) / 2.25);
            const limp = 1.0 - convulse;
            const joltBurst = 0.38 + 0.62 * Math.pow(Math.max(0, Math.sin(t * 0.017 + seed)), 0.45);
            const activeSpasm = convulse * joltBurst;
            const s1 = Math.sin(t * 0.078 + seed);
            const s2 = Math.cos(t * 0.106 + seed * 1.4);
            // Clenched elbows pulled tight in electric tetany & twitching -> then relax LIMP!
            lShX = (-1.15 + s1 * 0.55) * activeSpasm - 0.18 * limp;
            rShX = (-1.10 - s2 * 0.55) * activeSpasm + 0.12 * limp;
            lShZ = (0.68 + Math.abs(s2) * 0.48) * activeSpasm + 0.78 * limp;
            rShZ = (-0.68 - Math.abs(s1) * 0.48) * activeSpasm - 0.72 * limp;
            lElbX = (-1.45 - Math.abs(s1) * 0.65) * activeSpasm - 0.32 * limp;
            rElbX = (-1.40 - Math.abs(s2) * 0.65) * activeSpasm - 0.28 * limp;
        } else if (isBurning) {
            // Arms tucked close to chest / beating at flames while rolling on the ground!
            const writhe = Math.max(0, 1.0 - Math.max(0, elapsedSec - 0.35) / 2.25);
            const limp = 1.0 - writhe;
            const w1 = Math.sin(t * 0.0085 + seed);
            const w2 = Math.cos(t * 0.0105 + seed);
            lShX = (-1.15 + w1 * 0.48) * writhe - 0.22 * limp;
            rShX = (-1.05 - w2 * 0.48) * writhe + 0.15 * limp;
            lShZ = (0.28 + w2 * 0.28) * writhe + 0.72 * limp;
            rShZ = (-0.28 - w1 * 0.28) * writhe - 0.68 * limp;
            lElbX = (-1.55 - Math.abs(w1) * 0.35) * writhe - 0.38 * limp;
            rElbX = (-1.50 - Math.abs(w2) * 0.35) * writhe - 0.32 * limp;
        } else {
            lShX = 0.25; lShZ = 0.62; lElbX = -0.35;
            rShX = -0.18; rShZ = -0.68; rElbX = -0.28;
        }
    } else if (animState.isSwimming) {
        // Breaststroke arms (bröstsim): reach straight ahead together, sweep wide out & pull back, recover forward
        const strokePhase = gaitPhase + seed;
        const pull = Math.sin(strokePhase);
        const pullOut = Math.max(0, pull);
        const recover = Math.max(0, -pull);

        lShX = -2.88 + pullOut * 1.55 + recover * 0.18;
        rShX = -2.88 + pullOut * 1.55 + recover * 0.18;
        lShZ = 0.10 + pullOut * 1.08;
        rShZ = -0.10 - pullOut * 1.08;
        lShY = -0.15 + pullOut * 0.45;
        rShY = 0.15 - pullOut * 0.45;
        lElbX = -0.12 - pullOut * 0.92 - recover * 0.35;
        rElbX = -0.12 - pullOut * 0.92 - recover * 0.35;

        // Keep head lifted cleanly above water surface looking forward
        headX = -1.26 - pullOut * 0.10;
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
        // Compute crisp recoil kickback & subtle body/shoulder vibration right after firing
        let recoil = 0;
        if (animState.lastShotTime && simTime >= animState.lastShotTime) {
            const sinceShot = simTime - animState.lastShotTime;
            if (sinceShot < 160) {
                recoil = Math.sin((1.0 - sinceShot / 160) * HALF_PI) * 0.24;
            }
        }
        if (animState.isFiring) {
            recoil = Math.max(recoil, 0.08 + Math.sin(t * 0.075) * 0.05);
        }
        const recoilVibX = recoil > 0.001 ? Math.sin(t * 0.105 + seed) * recoil * 0.16 : 0;
        const recoilVibZ = recoil > 0.001 ? Math.cos(t * 0.125 + seed) * recoil * 0.18 : 0;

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
            torsoX -= recoil * 0.22 - recoilVibX;
            torsoZ += recoilVibZ;
            headY = -stanceYaw;
            headX = -torsoX * 0.5 + recoilVibX * 0.7;
            headZ += recoilVibZ * 0.6;

            rShX = -0.58 + levelComp - recoil + aimBounce;
            rShY = 0.72;
            rShZ = strideSway * 0.4 + recoilVibZ * 0.5;
            rElbX = -0.99 - recoil * 0.65;
            rHandZ = -(stanceYaw + rShY);

            lShX = -1.12 + levelComp - recoil * 0.5 + aimBounce;
            lShY = -0.40;
            lShZ = strideSway * 0.4 + recoilVibZ * 0.5;
            lElbX = -0.18;
        } else if (holdStyle === WeaponHoldStyle.ONE_HAND_PISTOL) {
            const stanceYaw = -0.12;
            torsoY = stanceYaw - currentHipYaw;
            torsoX -= recoil * 0.18 - recoilVibX;
            torsoZ += recoilVibZ * 0.85;
            headY = -stanceYaw;
            headX = -torsoX * 0.5 + recoilVibX * 0.6;
            headZ += recoilVibZ * 0.5;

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
        if (animState.isReloading) {
            // Crisp tactical reload pose (tilts weapon & dips left hand toward magazine — 1:1 Gameplay & Model Viewer!)
            const rp = Math.sin(Math.max(0, Math.min(1, animState.reloadProgress ?? 0.5)) * Math.PI);
            rShX += 0.25 * rp;
            rElbX -= 0.42 * rp;
            rHandZ += 0.48 * rp;
            lShX += 0.35 * rp;
            lElbX -= 0.55 * rp;
            torsoX += 0.08 * rp;
            headX += 0.14 * rp;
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
        // UNARMED (Camp family members, following family members & unarmed player)
        if (animState.isMoving) {
            const swing = Math.sin(gaitPhase + seed);
            const armAmp = animState.isRushing ? 1.05 : 0.68;

            lShX = -swing * armAmp;
            rShX = swing * armAmp;
            if (animState.isRushing) {
                // Athletic sprint elbow bend (~80-110 deg) pumping vigorously
                lElbX = -1.38 - Math.max(0, swing) * 0.52;
                rElbX = -1.38 - Math.max(0, -swing) * 0.52;
            } else {
                // Natural walk elbow flex
                lElbX = -0.42 - Math.max(0, swing) * 0.55;
                rElbX = -0.42 - Math.max(0, -swing) * 0.55;
            }
            lShZ = 0.12;
            rShZ = -0.12;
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
        } else if (animState.isDodging) {
            // Athletic dodge arm pump (NEVER overwrite leg/knee angles set in Section 1!)
            const progress = Math.min(1.0, Math.max(0.0, (simTime - animState.dodgeStartTime) / 300));
            const drive = progress < 0.34
                ? -(progress / 0.34)
                : (progress < 0.84 ? Math.sin(((progress - 0.34) / 0.50) * HALF_PI) : (1.0 - (progress - 0.84) / 0.16));
            // Right arm pumps forward-up as left knee drives high; left arm drives back for counter-balance
            rShX = -0.35 - Math.max(0, drive) * 0.85 + Math.max(0, -drive) * 0.45;
            rElbX = -1.25 - Math.max(0, drive) * 0.35;
            rShZ = -0.14;
            lShX = 0.15 + Math.max(0, drive) * 0.72 - Math.max(0, -drive) * 0.35;
            lElbX = -1.15;
            lShZ = 0.14;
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
            // Matching Zero-GC random idle arm gestures (arms crossed, hands on hips, stretch, relaxed)
            const breathe = Math.sin(t * 0.0022 + seed);
            const cycleDur = 5.5;
            const timeSec = t * 0.001 + seed * 3.7;
            const slot = Math.floor(timeSec / cycleDur);
            const localT = (timeSec - slot * cycleDur) / cycleDur;
            let poseBlend = 1.0;
            if (localT < 0.18) {
                const u = localT / 0.18;
                poseBlend = u * u * (3.0 - 2.0 * u);
            } else if (localT > 0.78) {
                const u = (1.0 - localT) / 0.22;
                poseBlend = u * u * (3.0 - 2.0 * u);
            }
            const h = Math.abs(Math.sin(slot * 12.9898 + seed * 78.233) * 43758.5453);
            const poseId = Math.floor((h - Math.floor(h)) * 5.0);

            // Base calm relaxed arms
            let baseLShX = -0.05 + breathe * 0.02;
            let baseRShX = -0.05 - breathe * 0.02;
            let baseLShZ = 0.09 + breathe * 0.015;
            let baseRShZ = -0.09 - breathe * 0.015;
            let baseLElbX = -0.22;
            let baseRElbX = -0.22;

            if (poseId === 2) {
                // Arms crossed across chest ("sätta armarna i kors")
                lShX = baseLShX + (-0.62 - baseLShX) * poseBlend;
                rShX = baseRShX + (-0.68 - baseRShX) * poseBlend;
                lShY = -0.68 * poseBlend;
                rShY = 0.68 * poseBlend;
                lShZ = baseLShZ + (-0.16 - baseLShZ) * poseBlend;
                rShZ = baseRShZ + (0.16 - baseRShZ) * poseBlend;
                lElbX = baseLElbX + (-1.48 - baseLElbX) * poseBlend;
                rElbX = baseRElbX + (-1.44 - baseRElbX) * poseBlend;
            } else if (poseId === 3) {
                // Hands on hips ("hålla händerna på höfterna")
                lShX = baseLShX + (-0.18 - baseLShX) * poseBlend;
                rShX = baseRShX + (-0.18 - baseRShX) * poseBlend;
                lShY = -0.26 * poseBlend;
                rShY = 0.26 * poseBlend;
                lShZ = baseLShZ + (0.58 - baseLShZ) * poseBlend;
                rShZ = baseRShZ + (-0.58 - baseRShZ) * poseBlend;
                lElbX = baseLElbX + (-1.34 - baseLElbX) * poseBlend;
                rElbX = baseRElbX + (-1.34 - baseRElbX) * poseBlend;
            } else if (poseId === 4) {
                // Big overhead stretch ("sträcka på sig")
                lShX = baseLShX + (-2.72 - baseLShX) * poseBlend;
                rShX = baseRShX + (-2.72 - baseRShX) * poseBlend;
                lShZ = baseLShZ + (0.24 - baseLShZ) * poseBlend;
                rShZ = baseRShZ + (-0.24 - baseRShZ) * poseBlend;
                lElbX = baseLElbX + (-0.26 - baseLElbX) * poseBlend;
                rElbX = baseRElbX + (-0.26 - baseRElbX) * poseBlend;
            } else {
                lShX = baseLShX;
                rShX = baseRShX;
                lShZ = baseLShZ;
                rShZ = baseRShZ;
                lElbX = baseLElbX;
                rElbX = baseRElbX;
            }
        }
    }

    // --- 3. SMOOTHLY APPLY JOINT TRANSFORMS (Zero-GC) ---
    rig.hips.rotation.x = lerpAngle(rig.hips.rotation.x, hipPitchTarget, smoothSlow);
    rig.hips.rotation.y = currentHipYaw;
    rig.hips.rotation.z = lerpAngle(rig.hips.rotation.z, hipRollTarget, smooth);
    if (rig.weaponMount) {
        rig.weaponMount.visible = !animState.isSwimming && !animState.isDead;
    }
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

        // Drive shared GPU hair WindMaterial with renderTime & current movement speed (0 when still!)
        const motionSpd = animState.isDodging ? 1.8 : (animState.isMoving ? (animState.isRushing ? 1.65 : 0.75) : 0.0);
        HairShader.update(t * 0.001, motionSpd);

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
            const isDrowned = (animState as any).isDrowned;
            const baseScale = animState.baseScale ?? (mesh.userData.baseScale || 1.0);
            const baseY = animState.baseY ?? (mesh.userData.baseY || 0);

            // Shot / normal death: true decoupled 360° gravity ragdoll on articulated rig!
            if (rig && !isBurning && !isElectrocuted && !isBiting && !isDrowned) {
                const startTime = animState.deathStartTime || simTime;
                RagdollPhysics.updateCharacter(mesh, rig, startTime, seed + startTime * 0.0013, baseY, baseScale, delta);
                if (animState.nodes?.gun) animState.nodes.gun.visible = false;
                if (animState.nodes?.laserSight) animState.nodes.laserSight.visible = false;
                return;
            }

            const elapsedMs = Math.max(0, simTime - (animState.deathStartTime || simTime));
            const elapsedSec = elapsedMs * 0.001;

            if (isDrowned) {
                // Floating drowned corpse: ALWAYS face-down (+PI/2) bobbing at water surface, limbs hang straight down!
                const floatProg = Math.min(1.0, elapsedSec / 0.85);
                const bob = Math.sin(t * 0.0022 + seed) * 0.045;
                const roll = Math.sin(t * 0.0016 + seed * 1.3) * 0.10;
                mesh.scale.set(baseScale, baseScale, baseScale);
                mesh.rotation.x = (Math.PI * 0.5) * floatProg;
                mesh.rotation.y = 0;
                mesh.rotation.z = roll;
                mesh.position.set(0, THREE.MathUtils.lerp(baseY, 0.36, floatProg) + bob, 0);
                if (rig) updateArticulatedLimbs(rig, animState, t, simTime, delta, mesh.rotation.x);
                if (animState.nodes?.gun) animState.nodes.gun.visible = false;
                if (animState.nodes?.laserSight) animState.nodes.laserSight.visible = false;
                return;
            }
            const deathDuration = isBurning ? 480 : (isElectrocuted ? 1050 : 350);
            // For electrocution: stay upright locked in electric shock spasms (0..0.52s), then collapse to ground (0.52..1.05s) while seizing!
            const fallProgress = isElectrocuted
                ? Math.min(1.0, Math.max(0.0, (elapsedSec - 0.52) / 0.53))
                : Math.min(1.0, elapsedMs / deathDuration);

            rotationX = -Math.PI / 2 * fallProgress;
            let rotationY = 0;
            rotationZ = 0;
            // Always land cleanly ON TOP of ground level (y = 0.22), never below floor!
            let finalY = THREE.MathUtils.lerp(baseY, 0.22, fallProgress);

            let shiverX = 0;
            let shiverZ = 0;

            if (isBurning) {
                // Stop, Drop & Roll: collapse to ground, then roll shoulder-to-shoulder around LOCAL SPINE (+Y)!
                // In XYZ Euler order: Rx(-PI/2) * Ry(rollAngle) rotates around the character's spine (shoulder-to-shoulder barrel roll!)
                const rollOn = Math.min(1.0, Math.max(0.0, (elapsedSec - 0.32) / 0.35));
                const writhe = Math.max(0, 1.0 - Math.max(0, elapsedSec - 0.45) / 2.35);
                const rollPhase = elapsedSec * 4.4 + seed;
                const rollAngle = Math.sin(rollPhase) * 2.15 * writhe * rollOn;
                rotationX = -Math.PI / 2 * fallProgress;
                rotationY = rollAngle;
                rotationZ = 0;
                // Matching lateral ground roll displacement (smooth, zero pogo-hopping!)
                shiverX = Math.sin(rollPhase) * 0.42 * writhe * rollOn;
                shiverZ = 0;
                finalY = THREE.MathUtils.lerp(baseY, 0.26, fallProgress);
            }

            if (isBiting && fallProgress < 1.0) {
                shiverX = Math.sin(t * 0.05) * 0.1;
                shiverZ = Math.cos(t * 0.05) * 0.1;
            }

            if (isElectrocuted) {
                // Sharp alternating-current tetany & spasmodic shock bursts (upright -> stiff collapse -> ground spasms)!
                const convulse = Math.max(0, 1.0 - Math.max(0, elapsedSec - 0.20) / 2.25);
                if (convulse > 0.01) {
                    const joltBurst = 0.35 + 0.65 * Math.pow(Math.max(0, Math.sin(t * 0.017 + seed)), 0.45);
                    const sp = convulse * joltBurst;
                    const jit = 0.095 * sp;
                    shiverX = (Math.random() - 0.5) * jit * 2.0;
                    shiverZ = (Math.random() - 0.5) * jit * 2.0;
                    // Arch back slightly during upright shock, twitch sharply on ground
                    rotationX += (1.0 - fallProgress) * -0.18 * sp + (Math.random() - 0.5) * 0.26 * sp;
                    rotationZ = Math.sin(t * 0.082 + seed) * 0.22 * sp + (Math.random() - 0.5) * 0.20 * sp;
                    finalY += Math.abs(Math.sin(t * 0.095 + seed)) * 0.055 * sp;
                }
            }

            mesh.scale.set(baseScale, baseScale, baseScale);
            mesh.rotation.x = rotationX;
            mesh.rotation.y = rotationY;
            mesh.rotation.z = rotationZ;
            mesh.position.set(shiverX, finalY, shiverZ);

            if (rig) {
                updateArticulatedLimbs(rig, animState, t, simTime, delta, rotationX);
            }

            // Hide weapons / laser sight when dead
            if (animState.nodes?.gun) animState.nodes.gun.visible = false;
            if (animState.nodes?.laserSight) animState.nodes.laserSight.visible = false;
            return;
        }

        // Restore visibility & reset ragdoll when alive
        RagdollPhysics.reset(mesh);
        mesh.visible = true;
        if (animState.nodes?.gun) animState.nodes.gun.visible = true;

        // Dodging animation (Low grounded crouch & push-off when rig is present; leap fallback for unrigged)
        if (animState.isDodging) {
            const progress = Math.min(1.0, Math.max(0.0, (simTime - animState.dodgeStartTime) / 300));
            if (rig) {
                rotationX = 0;
                positionY = 0;
            } else {
                rotationX = 0.55 * (1.0 - progress * 0.5);
                const archFactor = Math.sin(progress * Math.PI);
                scaleY = 1.0 + (archFactor * 0.12);
                scaleXZ = 1.0 - (archFactor * 0.06);
                positionY = archFactor * 0.45;
            }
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

        // Hugging close embrace
        else if (animState.isHugging) {
            rotationX = 0.25 + Math.sin(t * 0.004 + seed) * 0.06;
            rotationZ = Math.sin(t * 0.003 + seed * 1.7) * 0.08;
            positionY = Math.sin(t * 0.003 + seed) * 0.03;
        }

        // Swimming Animation (When rig is present, rig.hips controls horizontal belly-down breaststroke — don't double-pitch!)
        else if (animState.isSwimming) {
            const swimSpeed = 0.008;
            bob = Math.sin(t * swimSpeed);
            if (rig) {
                rotationX = 0;
                positionY = bob * 0.035;
                scaleY = 1.0;
                rotationZ = Math.sin(t * swimSpeed * 0.5) * 0.04;
            } else {
                rotationX = 1.35;
                positionY = -0.7 + bob * 0.15;
                scaleY = 1.0 + bob * 0.04;
                rotationZ = Math.sin(t * swimSpeed * 0.5) * 0.08;
            }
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
                // Calm articulated random idle poses handle all motion — no frantic whole-body shivering!
                positionY = 0;
            } else {
                positionY = rig ? 0 : (sinIdleLong * 0.02);
            }
        }

        // --- 3b. Additive Live Status-Effect Motion Overlays (layers cleanly on top of idle & locomotion!) ---
        if (!animState.isDead) {
            if (animState.isBurning) {
                const intensity = 0.08 + Math.sin(t * 0.01) * 0.04;
                rotationX += (Math.random() - 0.5) * intensity;
                rotationZ += (Math.random() - 0.5) * intensity;
                positionY += (Math.random() - 0.5) * intensity * 0.5;
            }
            if (animState.isShocked) {
                const jolt = Math.sin(t * 0.075) * 0.14;
                rotationX += jolt + (Math.random() - 0.5) * 0.12;
                rotationZ += Math.cos(t * 0.095) * 0.16 + (Math.random() - 0.5) * 0.10;
                positionY += Math.abs(Math.sin(t * 0.06)) * 0.08;
            }
            if (animState.isFreezing) {
                rotationZ += Math.sin(t * 0.055) * 0.045;
                rotationX += Math.cos(t * 0.048) * 0.025;
            }
        }

        // --- 4. Apply Whole-Body Transforms (including subtle recoil vibration when firing!) ---
        const baseScale = animState.baseScale ?? (mesh.userData.baseScale || 1.0);
        const baseY = animState.baseY ?? (mesh.userData.baseY || 0);

        let bodyRecoilEnv = 0;
        if (animState.lastShotTime && simTime >= animState.lastShotTime) {
            const sinceShot = simTime - animState.lastShotTime;
            if (sinceShot < 160) {
                bodyRecoilEnv = Math.sin((1.0 - sinceShot / 160) * HALF_PI);
            }
        }
        if (animState.isFiring) {
            bodyRecoilEnv = Math.max(bodyRecoilEnv, 0.45 + Math.sin(t * 0.085) * 0.25);
        }

        let recoilJitterX = 0;
        let recoilJitterZ = 0;
        if (bodyRecoilEnv > 0.01) {
            // Crisp high-frequency micro-vibration + subtle backward kick on the whole body
            const vib1 = Math.sin(t * 0.115 + seed);
            const vib2 = Math.cos(t * 0.145 + seed * 1.3);
            recoilJitterX = vib1 * 0.018 * bodyRecoilEnv;
            recoilJitterZ = -0.026 * bodyRecoilEnv + vib2 * 0.012 * bodyRecoilEnv;
            rotationX += -0.048 * bodyRecoilEnv + vib1 * 0.016 * bodyRecoilEnv;
            rotationZ += vib2 * 0.022 * bodyRecoilEnv;
        }

        mesh.scale.set(scaleXZ * baseScale, scaleY * baseScale, scaleXZ * baseScale);
        mesh.rotation.x = rotationX;
        mesh.rotation.y = 0;
        mesh.rotation.z = rotationZ;
        mesh.position.set(recoilJitterX, (baseY * scaleY) + positionY, recoilJitterZ);

        // --- 5. Animate Articulated Limbs (Legs, Knees, Arms, Elbows, Head, Weapon Pose) ---
        if (rig) {
            updateArticulatedLimbs(rig, animState, t, simTime, delta, rotationX);
            // Shared 3D weapon hardware animation (Minigun barrel spin, held reload tilt — 1:1 Gameplay & Model Viewer!)
            if (rig.weaponMount && rig.weaponMount.children.length > 0) {
                PlayerAnimator.animateHeldWeapon(
                    rig.weaponMount,
                    animState.activeWeapon || 0,
                    !!animState.isFiring,
                    animState.lastShotTime || 0,
                    simTime,
                    delta
                );
            }
        } else {
            // Legacy fallback for non-rigged entities (e.g. pets)
            const nodes = animState.nodes;
            if (nodes?.gun) {
                nodes.gun.rotation.x = -rotationX;
            }
        }
    },

    /**
     * Shared Zero-GC 3D weapon hardware animation (Minigun rotating barrel cluster).
     * Runs identically on held weapons in gameplay AND standalone weapon meshes in Model Viewer!
     */
    animateHeldWeapon: (
        weaponRoot: THREE.Object3D,
        weaponId: number,
        isFiring: boolean,
        lastShotTime: number,
        simTime: number,
        delta: number
    ) => {
        const dt = delta > 0.0001 ? (delta < 0.1 ? delta : 0.1) : 0.016;
        // WeaponID.MINIGUN === 9
        if (weaponId === 9) {
            const recentlyFired = lastShotTime > 0 && (simTime - lastShotTime) < 180;
            let spin = (weaponRoot.userData._minigunSpin as number) || 0;
            if (isFiring || recentlyFired) {
                spin = Math.min(28.0, spin + 60.0 * dt);
            } else {
                spin *= Math.pow(0.92, dt * 60.0);
                if (spin < 0.05) spin = 0;
            }
            weaponRoot.userData._minigunSpin = spin;
            if (spin > 0.05) {
                // Zero-GC cached Minigun barrel lookup (avoids per-frame instanceof scan)
                let barrels = weaponRoot.userData._minigunBarrels as THREE.Mesh[] | undefined;
                if (!barrels) {
                    let target: THREE.Object3D = weaponRoot;
                    if (weaponRoot.name !== 'weapon_9') {
                        for (let i = 0; i < weaponRoot.children.length; i++) {
                            if (weaponRoot.children[i].name === 'weapon_9' || weaponRoot.children[i].visible) {
                                target = weaponRoot.children[i];
                                if (weaponRoot.children[i].name === 'weapon_9') break;
                            }
                        }
                    }
                    barrels = [];
                    const ch = target.children;
                    for (let i = 0; i < ch.length; i++) {
                        const obj = ch[i];
                        if ((obj as THREE.Mesh).isMesh && (obj as THREE.Mesh).geometry instanceof THREE.CylinderGeometry) {
                            barrels.push(obj as THREE.Mesh);
                        }
                    }
                    weaponRoot.userData._minigunBarrels = barrels;
                }
                const rotStep = spin * dt;
                for (let i = 0; i < barrels.length; i++) {
                    barrels[i].rotation.y += rotStep;
                }
            }
        }
    }
};
