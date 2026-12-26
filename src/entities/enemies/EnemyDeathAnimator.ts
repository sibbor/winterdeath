import * as THREE from 'three';
import { EnemyDeathState } from './EnemyBase';
import { BossRig } from '../../utils/assets/models/BossModels';
import { RagdollPhysics } from '../../utils/physics/RagdollPhysics';
import { FXParticleType } from '../../types/FXTypes';
import { WeaponFX } from '../../systems/WeaponFX';

// --- ZERO-GC SCRATCHPADS ---
const _axisX = new THREE.Vector3(1, 0, 0);
const _axisY = new THREE.Vector3(0, 1, 0);
const _axisZ = new THREE.Vector3(0, 0, 1);
const _qHeading = new THREE.Quaternion();
const _qPitch = new THREE.Quaternion();
const _qRoll = new THREE.Quaternion();
const _boltStart = new THREE.Vector3();
const _boltEnd = new THREE.Vector3();

export interface DeathShaderParams {
    atkId: number;
    atkProg: number;
    ragDir: number;
}

export interface EnemyDeathPoseParams {
    mesh: THREE.Object3D;
    deathState: EnemyDeathState;
    ageMs: number;
    deathStartMs: number;
    renderTimeMs: number;
    delta: number;
    seed: number;
    baseY: number;
    floorY: number;
    waterLevelY: number;
    scale: number;
    isBoss: boolean;
    fallForward: boolean;
    headingYaw: number;
    rig?: BossRig | null;
    scene?: THREE.Scene | null;
    spawnParticle?: ((x: number, y: number, z: number, type: FXParticleType, count: number, mesh?: any, vel?: THREE.Vector3, color?: number, scale?: number, life?: number, weight?: number) => void) | null;
    /** When true (gameplay SHOT), root position/velocity is integrated externally by ballistic physics; when false (Model Viewer), applies clean drop+bounce to floorY. */
    externalBallistics?: boolean;
    /** Optional base anchor X/Z for burn-roll / electrocution jitter (e.g. enemy.targetPos or studio origin). */
    anchorX?: number;
    anchorZ?: number;
}

const _shaderOut: DeathShaderParams = { atkId: 0, atkProg: 0, ragDir: 1.0 };

/**
 * Single Source of Truth (SSoT) death animation & death FX driver for Zombies & Bosses.
 * Used 1:1 by BOTH live gameplay (EnemyManager.processDeathAnimation) AND Model Viewer (ScreenModelViewer.tsx).
 * Any adjustment made here immediately applies identically everywhere.
 * 100% Zero-GC.
 */
export const EnemyDeathAnimator = {
    update: (p: EnemyDeathPoseParams): DeathShaderParams => {
        const {
            mesh, deathState, ageMs, deathStartMs, renderTimeMs, delta, seed,
            baseY, floorY, waterLevelY, scale, isBoss, fallForward, headingYaw,
            rig, scene, spawnParticle, externalBallistics
        } = p;

        const dt = delta > 0.0001 ? (delta < 0.1 ? delta : 0.1) : 0.016;
        const elapsedSec = Math.max(0, ageMs * 0.001);
        const tSec = renderTimeMs * 0.001;
        const ax = p.anchorX ?? mesh.position.x;
        const az = p.anchorZ ?? mesh.position.z;

        _shaderOut.atkId = 0;
        _shaderOut.atkProg = 0;
        _shaderOut.ragDir = 1.0;

        switch (deathState) {
            case EnemyDeathState.DROWNED: {
                // ALWAYS float FACE-DOWN (+PI/2) bobbing at water surface, limbs hang straight DOWN into water!
                const floatDur = isBoss ? 0.90 : 0.85;
                const prog = Math.min(1.0, elapsedSec / floatDur);
                const bobY = Math.sin(tSec * (isBoss ? 2.0 : 2.2) + seed) * (isBoss ? 0.06 : 0.045);
                const rockZ = Math.sin(tSec * (isBoss ? 1.4 : 1.6) + seed) * (isBoss ? 0.08 : 0.10);
                const pitchX = (Math.PI * 0.5) * prog;

                _qHeading.setFromAxisAngle(_axisY, headingYaw);
                _qPitch.setFromAxisAngle(_axisX, pitchX);
                _qRoll.setFromAxisAngle(_axisZ, rockZ);
                mesh.quaternion.copy(_qHeading).multiply(_qPitch).multiply(_qRoll);

                const targetSurfaceY = waterLevelY + (isBoss ? 0.28 : -0.12) + bobY;
                mesh.position.y = THREE.MathUtils.lerp(baseY, targetSurfaceY, prog);

                if (rig) {
                    const sway = Math.sin(tSec * 1.7 + seed) * 0.14;
                    rig.leftShoulder.rotation.set(-1.45 + sway, 0, 0.2);
                    rig.rightShoulder.rotation.set(-1.42 - sway, 0, -0.2);
                    rig.leftHip.rotation.set(-1.25 - sway, 0, 0.12);
                    rig.rightHip.rotation.set(-1.22 + sway, 0, -0.12);
                    if (rig.leftKnee) rig.leftKnee.rotation.x = 0.35;
                    if (rig.rightKnee) rig.rightKnee.rotation.x = 0.35;
                    rig.head.rotation.set(-0.38, Math.sin(tSec * 1.1 + seed) * 0.3, 0);
                    if (rig.jaw) rig.jaw.rotation.x = 0.55;
                }

                if (spawnParticle && elapsedSec < 3.5 && Math.random() < dt * 6.0) {
                    spawnParticle(mesh.position.x, waterLevelY + 0.08, mesh.position.z, FXParticleType.SPLASH, 3);
                }

                _shaderOut.atkId = 8;
                _shaderOut.atkProg = 1.0;
                _shaderOut.ragDir = 1.0;
                return _shaderOut;
            }

            case EnemyDeathState.BURNED: {
                // Full 1:1 scale (NO shrinking!) — collapse & roll shoulder-to-shoulder around local spine (+Y)!
                const collapseDur = isBoss ? 0.58 : 0.48;
                const collapse = Math.min(1.0, elapsedSec / collapseDur);
                const rollOn = Math.min(1.0, Math.max(0.0, (elapsedSec - (isBoss ? 0.38 : 0.30)) / 0.35));
                const writhe = Math.max(0.0, 1.0 - Math.max(0.0, elapsedSec - 0.40) / 2.30);

                const targetPitchX = fallForward ? -Math.PI * 0.5 : Math.PI * 0.5;
                const pitchX = THREE.MathUtils.lerp(0, targetPitchX, collapse);
                const rollSpeed = isBoss ? 3.8 : 4.4;
                const rollPhase = elapsedSec * rollSpeed + seed;
                const rollAngle = Math.sin(rollPhase) * (isBoss ? 1.95 : 2.15) * writhe * rollOn;

                _qHeading.setFromAxisAngle(_axisY, headingYaw);
                _qPitch.setFromAxisAngle(_axisX, pitchX);
                _qRoll.setFromAxisAngle(_axisY, rollAngle);
                mesh.quaternion.copy(_qHeading).multiply(_qPitch).multiply(_qRoll);

                const restY = floorY + (isBoss ? 0.52 : 0.24 * scale);
                mesh.position.y = THREE.MathUtils.lerp(baseY, restY, collapse);

                if (!externalBallistics) {
                    const rollShift = Math.sin(rollPhase) * (isBoss ? 0.50 : 0.38) * writhe * rollOn;
                    mesh.position.x = ax + Math.cos(headingYaw) * rollShift;
                    mesh.position.z = az - Math.sin(headingYaw) * rollShift;
                }

                if (rig) {
                    const w1 = Math.sin(elapsedSec * 6.5 + seed);
                    const w2 = Math.cos(elapsedSec * 8.2 + seed);
                    rig.leftShoulder.rotation.x = -1.1 + w1 * 0.45 * writhe;
                    rig.rightShoulder.rotation.x = -1.05 - w2 * 0.45 * writhe;
                    rig.leftShoulder.rotation.z = 0.28 + w2 * 0.25 * writhe;
                    rig.rightShoulder.rotation.z = -0.28 - w1 * 0.25 * writhe;
                    rig.leftHip.rotation.x = -0.55 + w1 * 0.35 * writhe;
                    rig.rightHip.rotation.x = -0.45 - w1 * 0.35 * writhe;
                    if (rig.jaw) rig.jaw.rotation.x = 0.25 + Math.abs(w1) * 0.45 * writhe;
                }

                // Full-body flames (0..2.6s) + embers + lingering campfire-style smoke (1.5..7.2s)
                if (spawnParticle) {
                    const flameEnd = 2.6;
                    const smokeEnd = 7.2;
                    const isFallen = elapsedSec > 0.42;
                    const spread = (isFallen ? 1.45 : 0.65) * scale * (isBoss ? 1.3 : 1.0);
                    const ySpan = isFallen ? (0.18 + Math.random() * 0.42 * scale) : (0.25 + Math.random() * 1.85 * scale);

                    if (elapsedSec < flameEnd) {
                        const flameIntensity = elapsedSec < 1.8 ? 1.0 : Math.max(0, 1.0 - (elapsedSec - 1.8) / (flameEnd - 1.8));
                        if (Math.random() < Math.min(1.0, dt * 42.0 * flameIntensity)) {
                            spawnParticle(
                                mesh.position.x + (Math.random() - 0.5) * spread,
                                floorY + ySpan,
                                mesh.position.z + (Math.random() - 0.5) * spread,
                                FXParticleType.ENEMY_EFFECT_FLAME,
                                1, undefined, undefined, undefined, isBoss ? 1.25 : 0.9
                            );
                        }
                        if (Math.random() < Math.min(1.0, dt * 16.0 * flameIntensity)) {
                            spawnParticle(
                                mesh.position.x + (Math.random() - 0.5) * spread,
                                floorY + 0.30 + Math.random() * 0.45 * scale,
                                mesh.position.z + (Math.random() - 0.5) * spread,
                                FXParticleType.SPARK,
                                1
                            );
                        }
                    }

                    if (elapsedSec > 1.5 && elapsedSec < smokeEnd) {
                        const smokeFade = elapsedSec < 5.4 ? 1.0 : Math.max(0, 1.0 - (elapsedSec - 5.4) / (smokeEnd - 5.4));
                        if (Math.random() < Math.min(1.0, dt * 14.0 * smokeFade)) {
                            spawnParticle(
                                mesh.position.x + (Math.random() - 0.5) * spread * 0.9,
                                floorY + 0.24,
                                mesh.position.z + (Math.random() - 0.5) * spread * 0.9,
                                FXParticleType.CAMPFIRE_SMOKE,
                                1, undefined, undefined, undefined, isBoss ? 1.35 : 0.95
                            );
                        }
                    }
                }

                if (writhe > 0.01) {
                    _shaderOut.atkId = 6;
                    _shaderOut.atkProg = writhe * 0.65;
                } else {
                    _shaderOut.atkId = 7;
                    _shaderOut.atkProg = 1.2;
                }
                _shaderOut.ragDir = fallForward ? 1.0 : -1.0;
                return _shaderOut;
            }

            case EnemyDeathState.ELECTROCUTED: {
                // Rigid electric tetany upright (0..0.48s) -> stiff collapse + bursty spasms -> limp!
                const fallDelay = isBoss ? 0.52 : 0.48;
                const fallDur = isBoss ? 0.58 : 0.52;
                const fallP = Math.min(1.0, Math.max(0.0, (elapsedSec - fallDelay) / fallDur));
                const convulse = Math.max(0.0, 1.0 - Math.max(0.0, elapsedSec - 0.20) / 2.25);
                const joltBurst = 0.35 + 0.65 * Math.pow(Math.max(0, Math.sin(tSec * (isBoss ? 16.0 : 17.0) + seed)), 0.45);
                const sp = convulse * joltBurst;

                const pitchX = -fallP * (Math.PI * 0.5) + (1.0 - fallP) * -0.16 * sp + (Math.random() - 0.5) * 0.24 * sp;
                const rollZ = Math.sin(tSec * (isBoss ? 75.0 : 82.0) + seed) * 0.22 * sp + (Math.random() - 0.5) * 0.18 * sp;
                const yawJit = headingYaw + (Math.random() - 0.5) * 0.16 * sp;

                _qHeading.setFromAxisAngle(_axisY, yawJit);
                _qPitch.setFromAxisAngle(_axisX, pitchX);
                _qRoll.setFromAxisAngle(_axisZ, rollZ);
                mesh.quaternion.copy(_qHeading).multiply(_qPitch).multiply(_qRoll);

                const restY = floorY + (isBoss ? 0.52 : 0.22);
                mesh.position.y = THREE.MathUtils.lerp(baseY, restY, fallP) + Math.abs(Math.sin(tSec * 95.0 + seed)) * (isBoss ? 0.08 : 0.05) * sp;
                if (!externalBallistics) {
                    mesh.position.x = ax + (Math.random() - 0.5) * (isBoss ? 0.16 : 0.12) * sp;
                    mesh.position.z = az + (Math.random() - 0.5) * (isBoss ? 0.16 : 0.12) * sp;
                }

                if (rig && convulse > 0.01) {
                    const s1 = Math.sin(tSec * 42.0 + seed);
                    const s2 = Math.cos(tSec * 55.0 + seed);
                    rig.leftShoulder.rotation.x = -0.8 * convulse + s1 * 0.75 * convulse;
                    rig.rightShoulder.rotation.x = -0.8 * convulse - s2 * 0.75 * convulse;
                    rig.leftShoulder.rotation.z = 0.55 + Math.abs(s2) * 0.55 * convulse;
                    rig.rightShoulder.rotation.z = -0.55 - Math.abs(s1) * 0.55 * convulse;
                    if (rig.jaw) rig.jaw.rotation.x = 0.45 + Math.abs(s1) * 0.55 * convulse;
                }

                // Full-body electric arcs (WeaponFX.drawArcLightning) + sparks + flashes across entire body!
                if (convulse > 0.02 && Math.random() < Math.min(1.0, dt * 28.0)) {
                    const isFallen = fallP > 0.5;
                    const spread = (isFallen ? 1.5 : 0.8) * scale * (isBoss ? 1.35 : 1.0);
                    const hMax = (isFallen ? 0.55 : 2.0) * scale * (isBoss ? 1.25 : 1.0);
                    _boltStart.set(
                        mesh.position.x + (Math.random() - 0.5) * spread,
                        floorY + 0.18 + Math.random() * hMax,
                        mesh.position.z + (Math.random() - 0.5) * spread
                    );
                    _boltEnd.set(
                        mesh.position.x + (Math.random() - 0.5) * spread,
                        floorY + 0.18 + Math.random() * hMax,
                        mesh.position.z + (Math.random() - 0.5) * spread
                    );
                    if (scene) {
                        WeaponFX.drawArcLightning(scene, _boltStart, _boltEnd, false);
                    }
                    if (spawnParticle) {
                        spawnParticle(_boltStart.x, _boltStart.y, _boltStart.z, FXParticleType.SPARK, 2, undefined, undefined, 0x55eeff, 0.95);
                        if (Math.random() > 0.45) {
                            spawnParticle(_boltEnd.x, _boltEnd.y, _boltEnd.z, FXParticleType.ELECTRIC_FLASH, 1, undefined, undefined, 0x77ffff, 0.85);
                        }
                    }
                }

                if (convulse > 0.01) {
                    _shaderOut.atkId = 6;
                    _shaderOut.atkProg = sp;
                } else {
                    _shaderOut.atkId = 7;
                    _shaderOut.atkProg = 1.2;
                }
                _shaderOut.ragDir = fallForward ? 1.0 : -1.0;
                return _shaderOut;
            }

            case EnemyDeathState.SHOT:
            case EnemyDeathState.GENERIC:
            case EnemyDeathState.FALL:
            default: {
                // 360° gravity-accelerated ragdoll fall with floor impact bounce!
                if (isBoss && rig) {
                    RagdollPhysics.updateBoss(
                        mesh,
                        rig,
                        deathStartMs,
                        seed + deathStartMs * 0.001,
                        floorY,
                        dt,
                        !externalBallistics
                    );
                } else {
                    const fallT = Math.min(1.0, elapsedSec / 0.42);
                    const easedFall = fallT * fallT;
                    const bounce = elapsedSec > 0.42
                        ? Math.exp(-(elapsedSec - 0.42) * 5.8) * Math.abs(Math.sin((elapsedSec - 0.42) * 14.0)) * 0.16
                        : 0;
                    const azim = ((seed * 1.6180339 + deathStartMs * 0.001) % 1.0) * Math.PI * 2.0;
                    const dirF = Math.cos(azim);
                    const dirS = Math.sin(azim);
                    const tilt = Math.max(0, easedFall - bounce) * (Math.PI * 0.5);

                    _qHeading.setFromAxisAngle(_axisY, headingYaw);
                    _qPitch.setFromAxisAngle(_axisX, -dirF * tilt);
                    _qRoll.setFromAxisAngle(_axisZ, dirS * tilt);
                    mesh.quaternion.copy(_qHeading).multiply(_qPitch).multiply(_qRoll);

                    if (!externalBallistics) {
                        const restY = floorY + (isBoss ? 0.52 : 0.22);
                        const yBounce = elapsedSec > 0.42
                            ? Math.exp(-(elapsedSec - 0.42) * 6.5) * Math.abs(Math.sin((elapsedSec - 0.42) * 14.0)) * 0.14
                            : 0;
                        mesh.position.y = THREE.MathUtils.lerp(baseY, restY, easedFall) + yBounce;
                    }

                    _shaderOut.ragDir = dirF >= 0 ? 1.0 : -1.0;
                }

                _shaderOut.atkId = 7;
                _shaderOut.atkProg = Math.min(1.5, elapsedSec);
                return _shaderOut;
            }
        }
    }
};
