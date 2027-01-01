import * as THREE from 'three';
import { BossRig, BossModels } from '../../utils/assets/models/BossModels';
import { EnemyAttackType } from '../player/CombatTypes';

const PI = Math.PI;

export type BossAnimMode = 'idle' | 'wander' | 'chase' | 'attack_charge' | 'attack_strike';

export interface BossAnimState {
    mode: BossAnimMode;
    attackType: EnemyAttackType;
    attackProgress: number; // 0..1 within current charge or strike phase
    walkPhase: number;      // Continuous phase (radians)
    seed: number;
    baseY: number;
    /**
     * When true (Model Viewer / standalone showcase), BossAnimator also drives root
     * Y elevation & whirlwind Y rotation during FREEZE_JUMP / MAGNETIC_CHAIN.
     * In gameplay, EnemyAnimator's root handlers own position.y while BossAnimator drives
     * the whirlwind spin + full BossRig limbs & chains.
     */
    driveRootTransform: boolean;
}

/**
 * Single Source of Truth (SSoT) procedural animator for all 4 Boss rigs.
 * Used 1:1 by BOTH live gameplay (EnemyAnimator.ts) and the 3D Model Viewer (ScreenModelViewer.tsx).
 * Any adjustment made here immediately applies identically in Model Viewer and Gameplay.
 * 100% Zero-GC.
 */
export const BossAnimator = {
    update: (
        mesh: THREE.Object3D,
        rig: BossRig,
        state: BossAnimState,
        renderTime: number,
        delta: number
    ) => {
        const dt = delta > 0.0001 ? (delta < 0.1 ? delta : 0.1) : 0.016;
        const smooth = Math.min(1.0, 14.0 * dt);
        const tSec = renderTime * 0.001;

        let lHipX = 0, rHipX = 0;
        let lKneeX = 0, rKneeX = 0;
        let lShX = -0.22, rShX = -0.22, lShZ = 0.12, rShZ = -0.12;
        let torsoX = 0.06, torsoY = 0, headX = 0;
        let jawX = 0.10;
        let chainMode: 'mounted' | 'grab' | 'whip' | 'reattach' = 'mounted';
        let chainPhase = 0;

        const mode = state.mode;
        const attType = state.attackType;
        const p = Math.max(0, Math.min(1, state.attackProgress));

        if (mode === 'attack_charge') {
            if (attType === EnemyAttackType.FREEZE_JUMP) {
                // True deep knee-bend squat (knees bend deeply, torso stays upright & coiled!)
                lHipX = -0.82 * p;
                rHipX = -0.82 * p;
                lKneeX = 1.52 * p;
                rKneeX = 1.52 * p;
                torsoX = 0.14 * p;
                lShX = 0.38 * p;
                rShX = 0.38 * p;
                lShZ = 0.32 * p;
                rShZ = -0.32 * p;
                headX = -0.18 * p;
                jawX = 0.45 * p;
                if (state.driveRootTransform) {
                    mesh.position.y = state.baseY - 0.36 * p;
                }
            } else if (attType === EnemyAttackType.SMASH) {
                lShX = -2.75 * p;
                rShX = -2.75 * p;
                lShZ = 0.28 * p;
                rShZ = -0.28 * p;
                torsoX = -0.22 * p;
                jawX = 0.55 * p;
            } else if (attType === EnemyAttackType.SCREECH) {
                // Throw head far back, unhinge jaw wide, splay claws dramatically outward!
                lShZ = 1.25 * p;
                rShZ = -1.25 * p;
                lShX = -0.65 * p;
                rShX = -0.65 * p;
                torsoX = -0.38 * p;
                headX = -0.45 * p;
                jawX = 1.12 * p;
            } else if (attType === EnemyAttackType.ELECTRIC_BEAM) {
                // Thrust both clawed arms forward converging in front of chest (ref #2!)
                lShX = -1.48 * p;
                rShX = -1.52 * p;
                lShZ = -0.22 * p;
                rShZ = 0.22 * p;
                torsoX = 0.22 * p;
                headX = 0.10 * p;
                jawX = 0.82 * p;
            } else if (attType === EnemyAttackType.MAGNETIC_CHAIN) {
                // Reach BOTH hands to chest shackles, grab & detach BOTH chains from body!
                lShX = -0.75 * p;
                rShX = -0.75 * p;
                lShZ = -0.32 * p;
                rShZ = 0.32 * p;
                torsoX = 0.12 * p;
                jawX = 0.55 * p;
                chainMode = 'grab';
                chainPhase = p;
            } else {
                rShX = -2.05 * p;
                rShZ = -0.42 * p;
                lShX = -0.35 * p;
                torsoY = -0.52 * p;
                jawX = 0.45 * p;
            }
        } else if (mode === 'attack_strike') {
            const slam = Math.sin(p * PI);
            if (attType === EnemyAttackType.FREEZE_JUMP) {
                if (p < 0.78) {
                    const airP = p / 0.78;
                    const slamDown = Math.max(0, (airP - 0.55) / 0.45);
                    lShX = -2.65 + slamDown * 2.95;
                    rShX = -2.65 + slamDown * 2.95;
                    lShZ = 0.32;
                    rShZ = -0.32;
                    lHipX = 0.25 * Math.sin(airP * PI);
                    rHipX = -0.15 * Math.sin(airP * PI);
                    lKneeX = 0.35 * Math.sin(airP * PI);
                    rKneeX = 0.45 * Math.sin(airP * PI);
                    torsoX = -0.16 + slamDown * 0.55;
                    jawX = 0.85;
                    if (state.driveRootTransform) {
                        mesh.position.y = state.baseY + Math.sin(airP * PI) * 3.6;
                    }
                } else {
                    const landP = (p - 0.78) / 0.22;
                    const sq = 1.0 - landP;
                    lShX = 0.35 * sq;
                    rShX = 0.35 * sq;
                    lHipX = -0.68 * sq;
                    rHipX = -0.68 * sq;
                    lKneeX = 1.25 * sq;
                    rKneeX = 1.25 * sq;
                    torsoX = 0.28 * sq;
                    jawX = 0.5 * sq;
                    if (state.driveRootTransform) {
                        mesh.position.y = state.baseY - 0.28 * Math.sin(landP * PI);
                    }
                }
            } else if (attType === EnemyAttackType.SMASH) {
                const drop = Math.min(1.0, p * 4.0);
                lShX = -2.6 + drop * 3.1;
                rShX = -2.6 + drop * 3.1;
                torsoX = -0.20 + drop * 0.65;
                jawX = 0.75 * (1.0 - p * 0.5);
            } else if (attType === EnemyAttackType.SCREECH) {
                const shudder = Math.sin(renderTime * 0.055) * 0.18;
                lShZ = 1.28 + shudder;
                rShZ = -1.28 - shudder;
                lShX = -0.58 + shudder * 0.4;
                rShX = -0.58 - shudder * 0.4;
                torsoX = -0.32 + shudder * 0.45;
                headX = -0.42 + shudder * 0.3;
                jawX = 1.15 + Math.abs(shudder) * 0.6;
            } else if (attType === EnemyAttackType.ELECTRIC_BEAM) {
                const jitter = Math.sin(renderTime * 0.068) * 0.15;
                lShX = -1.65 + jitter;
                rShX = -1.65 - jitter;
                lShZ = -0.25 + jitter * 0.3;
                rShZ = 0.25 - jitter * 0.3;
                torsoX = 0.26;
                headX = 0.08 + Math.abs(jitter) * 0.25;
                jawX = 0.92 + Math.abs(jitter);
            } else if (attType === EnemyAttackType.MAGNETIC_CHAIN) {
                if (p < 0.78) {
                    // Full 360° whirlwind spin sweeping BOTH expanded 20-link electrified chains!
                    const whipP = p / 0.78;
                    const spinWave = Math.sin(whipP * PI * 4.0);
                    if (state.driveRootTransform) {
                        mesh.rotation.y = whipP * PI * 4.0;
                    } else {
                        mesh.rotation.y += dt * 10.5;
                    }
                    lShX = -0.65 + spinWave * 0.35;
                    rShX = -0.65 - spinWave * 0.35;
                    lShZ = 1.05 + Math.cos(whipP * PI * 4.0) * 0.22;
                    rShZ = -1.05 - Math.cos(whipP * PI * 4.0) * 0.22;
                    torsoX = 0.12 + Math.abs(spinWave) * 0.08;
                    torsoY = spinWave * 0.25;
                    jawX = 0.78;
                    chainMode = 'whip';
                    chainPhase = whipP;
                } else {
                    // Slow down spin, retract links (20 -> 7) & re-attach chains onto chest shackles!
                    const reP = (p - 0.78) / 0.22;
                    if (state.driveRootTransform) {
                        mesh.rotation.y = PI * 4.0;
                    }
                    lShX = THREE.MathUtils.lerp(-0.65, -0.45, reP);
                    rShX = THREE.MathUtils.lerp(-0.65, -0.45, reP);
                    lShZ = THREE.MathUtils.lerp(1.05, -0.25, reP);
                    rShZ = THREE.MathUtils.lerp(-1.05, 0.25, reP);
                    jawX = 0.4 * (1.0 - reP);
                    chainMode = 'reattach';
                    chainPhase = reP;
                }
            } else {
                rShX = -1.8 + slam * 2.75;
                rShZ = -0.4 + slam * 0.95;
                torsoY = -0.45 + slam * 1.05;
                torsoX = 0.25 * slam;
                jawX = 0.65 * slam;
            }
        } else if (mode === 'wander' || mode === 'chase') {
            if (state.driveRootTransform) {
                mesh.rotation.x += (0 - mesh.rotation.x) * smooth;
                mesh.rotation.y += (0 - mesh.rotation.y) * smooth;
                mesh.rotation.z += (0 - mesh.rotation.z) * smooth;
                mesh.position.x += (0 - mesh.position.x) * smooth;
                mesh.position.y += (state.baseY - mesh.position.y) * smooth;
            }
            const isChasing = mode === 'chase';
            const stride = Math.sin(state.walkPhase);
            lHipX = stride * 0.68;
            rHipX = -stride * 0.68;
            lKneeX = Math.max(0, Math.sin(state.walkPhase - 0.9)) * 0.85;
            rKneeX = Math.max(0, Math.sin(state.walkPhase + PI - 0.9)) * 0.85;
            const baseArm = isChasing ? -0.78 : -0.30;
            lShX = baseArm - stride * 0.48;
            rShX = baseArm + stride * 0.48;
            torsoX = isChasing ? 0.18 : 0.06;
            torsoY = -stride * 0.18;
        } else {
            if (state.driveRootTransform) {
                mesh.rotation.x += (0 - mesh.rotation.x) * smooth;
                mesh.rotation.y += (0 - mesh.rotation.y) * smooth;
                mesh.rotation.z += (0 - mesh.rotation.z) * smooth;
                mesh.position.x += (0 - mesh.position.x) * smooth;
                mesh.position.y += (state.baseY - mesh.position.y) * smooth;
            }
            const idle = Math.sin(tSec * 2.4 + state.seed);
            lShX = -0.22 + idle * 0.08;
            rShX = -0.22 - idle * 0.08;
            lShZ = 0.12 + idle * 0.04;
            rShZ = -0.12 - idle * 0.04;
            jawX = 0.10 + Math.max(0, Math.sin(tSec * 2.8 + state.seed)) * 0.20;
        }

        rig.leftHip.rotation.x += (lHipX - rig.leftHip.rotation.x) * smooth;
        rig.rightHip.rotation.x += (rHipX - rig.rightHip.rotation.x) * smooth;
        if (rig.leftKnee) rig.leftKnee.rotation.x += (lKneeX - rig.leftKnee.rotation.x) * smooth;
        if (rig.rightKnee) rig.rightKnee.rotation.x += (rKneeX - rig.rightKnee.rotation.x) * smooth;
        rig.leftShoulder.rotation.x += (lShX - rig.leftShoulder.rotation.x) * smooth;
        rig.rightShoulder.rotation.x += (rShX - rig.rightShoulder.rotation.x) * smooth;
        rig.leftShoulder.rotation.z += (lShZ - rig.leftShoulder.rotation.z) * smooth;
        rig.rightShoulder.rotation.z += (rShZ - rig.rightShoulder.rotation.z) * smooth;
        rig.torso.rotation.x += (torsoX - rig.torso.rotation.x) * smooth;
        rig.torso.rotation.y += (torsoY - rig.torso.rotation.y) * smooth;
        rig.head.rotation.x += (headX - rig.head.rotation.x) * smooth;
        if (rig.jaw) {
            rig.jaw.rotation.x += (jawX - rig.jaw.rotation.x) * smooth;
        }
        if (rig.core && rig.coreBaseScale) {
            const pulse = 1.0 + Math.sin(tSec * 6.0 + state.seed) * 0.10;
            rig.core.scale.set(
                rig.coreBaseScale.x * pulse,
                rig.coreBaseScale.y * pulse,
                rig.coreBaseScale.z * pulse
            );
        }

        // Physics-driven detachable chains (Metallkrossaren)
        if (rig.chains) {
            const isMoving = mode === 'wander' || mode === 'chase';
            BossModels.updateChains(rig, chainMode, chainPhase, isMoving ? 1.0 : 0.0, tSec, dt);
        }
    }
};
