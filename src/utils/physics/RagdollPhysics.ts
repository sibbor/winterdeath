import * as THREE from 'three';
import { CharacterRig } from '../assets/models/CharacterModels';
import { BossRig } from '../assets/models/BossModels';

/**
 * Lightweight, 100% Zero-GC Procedural Ragdoll Physics Engine for Vinterdöd.
 *
 * When a character or boss is shot, all scripted animations are decoupled:
 * - The body root collapses under real gravity with floor bounce & roll.
 * - Every articulated limb (shoulders, elbows, hips, knees, torso, head, jaw)
 *   is simulated as an independent damped pendulum pulled downward by world
 *   gravity projected into the falling body's local frame, with floor contact
 *   clamping & secondary bounce so limbs sprawl heavily onto the ground.
 */

export interface Joint1D {
    angle: number;
    vel: number;
}

export interface RagdollState {
    initialized: boolean;
    startTime: number;
    seed: number;
    fallForward: number; // +1 = face-down (-PI/2), -1 = face-up (+PI/2)
    fallDirX: number;    // Normalized 360° fall direction component (pitch axis)
    fallDirZ: number;    // Normalized 360° fall direction component (roll axis)
    targetRotX: number;  // Multi-directional fall target pitch (-PI/2 .. +PI/2)
    targetRotZ: number;  // Multi-directional fall target roll (-PI/2 .. +PI/2)

    // Root body kinematics
    posX: number;
    posY: number;
    posZ: number;
    velX: number;
    velY: number;
    velZ: number;
    rotX: number;
    rotZ: number;
    rotVelX: number;
    rotVelZ: number;
    bounced: boolean;

    // Independent decoupled limb joints
    lShX: Joint1D;
    lShZ: Joint1D;
    lElbX: Joint1D;
    rShX: Joint1D;
    rShZ: Joint1D;
    rElbX: Joint1D;
    lHipX: Joint1D;
    lHipZ: Joint1D;
    lKneeX: Joint1D;
    rHipX: Joint1D;
    rHipZ: Joint1D;
    rKneeX: Joint1D;
    torsoX: Joint1D;
    torsoY: Joint1D;
    torsoZ: Joint1D;
    headX: Joint1D;
    headY: Joint1D;
    headZ: Joint1D;
    jawX: Joint1D;
}

function makeJoint(): Joint1D {
    return { angle: 0, vel: 0 };
}

function createRagdollState(): RagdollState {
    return {
        initialized: false,
        startTime: -1,
        seed: 0,
        fallForward: 1,
        fallDirX: 1,
        fallDirZ: 0,
        targetRotX: -Math.PI * 0.5,
        targetRotZ: 0,
        posX: 0,
        posY: 0,
        posZ: 0,
        velX: 0,
        velY: 0,
        velZ: 0,
        rotX: 0,
        rotZ: 0,
        rotVelX: 0,
        rotVelZ: 0,
        bounced: false,
        lShX: makeJoint(),
        lShZ: makeJoint(),
        lElbX: makeJoint(),
        rShX: makeJoint(),
        rShZ: makeJoint(),
        rElbX: makeJoint(),
        lHipX: makeJoint(),
        lHipZ: makeJoint(),
        lKneeX: makeJoint(),
        rHipX: makeJoint(),
        rHipZ: makeJoint(),
        rKneeX: makeJoint(),
        torsoX: makeJoint(),
        torsoY: makeJoint(),
        torsoZ: makeJoint(),
        headX: makeJoint(),
        headY: makeJoint(),
        headZ: makeJoint(),
        jawX: makeJoint(),
    };
}

/** Deterministic pseudo-random in [-1, 1] from seed + channel (Zero-GC) */
function seededRand(seed: number, channel: number): number {
    const x = Math.sin(seed * 12.9898 + channel * 78.233) * 43758.5453;
    return (x - Math.floor(x)) * 2.0 - 1.0;
}

/**
 * Integrates one decoupled limb joint pulled toward its gravity equilibrium angle
 * with angular damping and hard anatomical/floor limits + soft bounce.
 */
function stepJoint(
    j: Joint1D,
    targetAngle: number,
    gravityStiffness: number,
    damping: number,
    minAngle: number,
    maxAngle: number,
    dt: number
) {
    // Gravity torque pulls the limp limb toward the downward equilibrium angle
    const accel = (targetAngle - j.angle) * gravityStiffness - j.vel * damping;
    j.vel += accel * dt;
    j.angle += j.vel * dt;

    // Anatomical / floor contact clamp with damped bounce
    if (j.angle < minAngle) {
        j.angle = minAngle;
        if (j.vel < 0) j.vel = -j.vel * 0.25;
    } else if (j.angle > maxAngle) {
        j.angle = maxAngle;
        if (j.vel > 0) j.vel = -j.vel * 0.25;
    }
}

export const RagdollPhysics = {
    /**
     * Gets or allocates a reusable RagdollState on the mesh's userData (Zero-GC after first death).
     */
    getState(mesh: THREE.Object3D): RagdollState {
        let st = mesh.userData._ragdoll as RagdollState | undefined;
        if (!st) {
            st = createRagdollState();
            mesh.userData._ragdoll = st;
        }
        return st;
    },

    /**
     * Resets ragdoll state when reviving a character/boss.
     */
    reset(mesh: THREE.Object3D) {
        const st = mesh.userData._ragdoll as RagdollState | undefined;
        if (st) {
            st.initialized = false;
            st.startTime = -1;
        }
    },

    /**
     * Initializes ragdoll velocities from the rig's current pose + 360° directional ballistic impulse.
     */
    initCharacter(st: RagdollState, rig: CharacterRig, startTime: number, seed: number) {
        st.initialized = true;
        st.startTime = startTime;
        st.seed = seed;
        // Full 360° fall direction: forward, backward, left side, right side, or diagonal!
        const fallAzimuth = (seededRand(seed, 1) * 0.5 + 0.5) * Math.PI * 2.0;
        const dirF = Math.cos(fallAzimuth); // +1 forward, -1 backward
        const dirS = Math.sin(fallAzimuth); // +1 right side, -1 left side
        st.fallDirX = dirF;
        st.fallDirZ = dirS;
        st.fallForward = dirF >= 0 ? 1 : -1;
        // Project 360° direction onto Euler pitch/roll so body lands flat on belly, back, side, or diagonal
        const halfPi = Math.PI * 0.5;
        st.targetRotX = -dirF * halfPi;
        st.targetRotZ = dirS * halfPi;
        st.bounced = false;

        // Root ballistic impulse along the fall direction
        st.posX = 0;
        st.posY = 0;
        st.posZ = 0;
        st.velX = -dirS * (0.75 + Math.abs(seededRand(seed, 2)) * 0.65);
        st.velY = 0.55;
        st.velZ = -dirF * (0.75 + Math.abs(seededRand(seed, 3)) * 0.65);
        st.rotX = 0;
        st.rotZ = 0;
        st.rotVelX = -dirF * (2.6 + Math.abs(seededRand(seed, 4)) * 1.4);
        st.rotVelZ = dirS * (2.6 + Math.abs(seededRand(seed, 5)) * 1.4);

        // Snapshot current joint angles so transition to ragdoll is 100% seamless (zero snap!)
        st.lShX.angle = rig.leftShoulder.rotation.x;
        st.lShZ.angle = rig.leftShoulder.rotation.z;
        st.lElbX.angle = rig.leftElbow.rotation.x;
        st.rShX.angle = rig.rightShoulder.rotation.x;
        st.rShZ.angle = rig.rightShoulder.rotation.z;
        st.rElbX.angle = rig.rightElbow.rotation.x;

        st.lHipX.angle = rig.leftHip.rotation.x;
        st.lHipZ.angle = rig.leftHip.rotation.z;
        st.lKneeX.angle = rig.leftKnee.rotation.x;
        st.rHipX.angle = rig.rightHip.rotation.x;
        st.rHipZ.angle = rig.rightHip.rotation.z;
        st.rKneeX.angle = rig.rightKnee.rotation.x;

        st.torsoX.angle = rig.torso.rotation.x;
        st.torsoY.angle = rig.torso.rotation.y;
        st.torsoZ.angle = rig.torso.rotation.z;
        st.headX.angle = rig.head.rotation.x;
        st.headY.angle = rig.head.rotation.y;
        st.headZ.angle = rig.head.rotation.z;

        // Impart loose, decoupled initial angular kicks to every limb (arms, legs, torso, head L/R!)
        st.lShX.vel = seededRand(seed, 10) * 5.5 - 1.5;
        st.lShZ.vel = 2.2 + Math.abs(seededRand(seed, 11)) * 3.5;
        st.lElbX.vel = -2.0 + seededRand(seed, 12) * 4.5;

        st.rShX.vel = seededRand(seed, 13) * 5.5 - 1.5;
        st.rShZ.vel = -2.2 - Math.abs(seededRand(seed, 14)) * 3.5;
        st.rElbX.vel = -2.0 + seededRand(seed, 15) * 4.5;

        st.lHipX.vel = seededRand(seed, 16) * 3.2;
        st.lHipZ.vel = 1.2 + Math.abs(seededRand(seed, 17)) * 2.2;
        st.lKneeX.vel = 4.2 + Math.abs(seededRand(seed, 18)) * 4.0;

        st.rHipX.vel = seededRand(seed, 19) * 3.2;
        st.rHipZ.vel = -1.2 - Math.abs(seededRand(seed, 20)) * 2.2;
        st.rKneeX.vel = 3.8 + Math.abs(seededRand(seed, 21)) * 4.0;

        st.torsoX.vel = -dirF * 2.4;
        st.torsoY.vel = seededRand(seed, 24) * 3.2;
        st.torsoZ.vel = dirS * 2.4 + seededRand(seed, 22) * 1.8;
        st.headX.vel = -dirF * 4.5;
        st.headY.vel = seededRand(seed, 25) * 5.5; // Head rotates left or right!
        st.headZ.vel = dirS * 4.2 + seededRand(seed, 23) * 2.5;
    },

    /**
     * Steps the full CharacterRagdoll simulation (root gravity + bounce + every limb joint).
     */
    updateCharacter(
        mesh: THREE.Object3D,
        rig: CharacterRig,
        startTime: number,
        seed: number,
        baseY: number,
        baseScale: number,
        delta: number
    ) {
        const dt = Math.min(0.05, Math.max(0.001, delta));
        const st = RagdollPhysics.getState(mesh);
        if (!st.initialized || st.startTime !== startTime) {
            RagdollPhysics.initCharacter(st, rig, startTime, seed);
        }

        // 1. Root body fall under gravity (m/s²) + 360° angular topple onto ground
        const targetRotX = st.targetRotX;
        const targetRotZ = st.targetRotZ;
        // Settle cleanly ON TOP of ground level (y = 0.22), never below the floor!
        const floorDropY = 0.22 - baseY;

        // Gravity torque accelerates topple along BOTH pitch (X) and roll (Z) axes
        st.rotVelX += ((targetRotX - st.rotX) * 18.0 - st.rotVelX * 3.6) * dt;
        st.rotX += st.rotVelX * dt;
        st.rotVelZ += ((targetRotZ - st.rotZ) * 18.0 - st.rotVelZ * 3.6) * dt;
        st.rotZ += st.rotVelZ * dt;

        // Clamp total body tilt magnitude to 90° (floor plane) with realistic thud & bounce
        const tiltMag = Math.hypot(st.rotX, st.rotZ);
        const halfPi = Math.PI * 0.5;
        if (tiltMag > halfPi) {
            const inv = halfPi / tiltMag;
            st.rotX *= inv;
            st.rotZ *= inv;
            const radialVel = (st.rotX * st.rotVelX + st.rotZ * st.rotVelZ) / halfPi;
            if (radialVel > 0.55) {
                st.rotVelX = -st.rotVelX * 0.26;
                st.rotVelZ = -st.rotVelZ * 0.26;
                if (!st.bounced) {
                    st.bounced = true;
                    st.lShX.vel += seededRand(st.seed, 30) * 4.5;
                    st.rShX.vel += seededRand(st.seed, 31) * 4.5;
                    st.headY.vel += seededRand(st.seed, 32) * 5.0;
                    st.headX.vel += 3.0 * st.fallForward;
                    st.lKneeX.vel -= 2.4;
                    st.rKneeX.vel -= 2.2;
                }
            } else {
                st.rotVelX *= 0.4;
                st.rotVelZ *= 0.4;
            }
        }

        // Vertical gravity drop & ground collision
        st.velY -= 24.0 * dt;
        st.posY += st.velY * dt;
        if (st.posY <= floorDropY) {
            st.posY = floorDropY;
            if (st.velY < -1.2) {
                st.velY = -st.velY * 0.22;
            } else {
                st.velY = 0;
            }
            // Ground friction slows horizontal slide
            const fric = Math.exp(-9.0 * dt);
            st.velX *= fric;
            st.velZ *= fric;
        }
        st.posX = THREE.MathUtils.clamp(st.posX + st.velX * dt, -0.55, 0.55);
        st.posZ = THREE.MathUtils.clamp(st.posZ + st.velZ * dt, -0.55, 0.55);

        // How far along the body has fallen (0 = upright, 1 = flat on ground)
        const fallRatio = Math.min(1.0, Math.hypot(st.rotX, st.rotZ) / halfPi);
        const sd = st.seed;

        // 2. TRUE WORLD-GRAVITY PROJECTION INTO BODY-LOCAL SPACE!
        //    World gravity (0, -1, 0) transformed by inverse Euler(rotX, 0, rotZ):
        //      gx = -sin(rotZ)             (+1 when lying on left side -> gravity pulls toward +X; -1 on right side -> pulls toward -X)
        //      gz = sin(rotX) * cos(rotZ)  (-1 when face-down, +1 when face-up)
        //    This guarantees upper arms & legs on a side-fall ALWAYS collapse DOWN toward the floor (NEVER stuck up in the air!).
        const gx = -Math.sin(st.rotZ);
        const sideAmt = Math.abs(gx); // 0 = flat on belly/back, 1 = lying completely on side

        // Determine if left (+X) or right (-X) side is the UPPER side facing the sky
        const leftIsUpper = gx < -0.25 ? Math.min(1.0, (-gx - 0.25) / 0.55) : 0.0;
        const rightIsUpper = gx > 0.25 ? Math.min(1.0, (gx - 0.25) / 0.55) : 0.0;

        // Arms:
        // - Flat fall (sideAmt ~ 0): sprawl gently outward on floor
        // - Side fall: UPPER arm flops heavily DOWN across chest onto floor (shZ pulls toward gx, elbow bends softly!)
        //   while LOWER arm relaxes out flat along the floor under/in front of body
        const gravArmPitch = -st.rotX * 0.80;
        const flatArmPitchL = (st.fallForward > 0 ? -0.32 : 0.22) + seededRand(sd, 42) * 0.40;
        const flatArmPitchR = (st.fallForward > 0 ? -0.22 : 0.32) + seededRand(sd, 43) * 0.40;
        const sideUpperArmPitch = -0.88 + seededRand(sd, 42) * 0.25; // Falls forward & down onto ground in front of chest

        const targetLShX = THREE.MathUtils.lerp(
            THREE.MathUtils.lerp(gravArmPitch, flatArmPitchL, fallRatio * fallRatio),
            sideUpperArmPitch,
            leftIsUpper * fallRatio
        );
        const targetRShX = THREE.MathUtils.lerp(
            THREE.MathUtils.lerp(gravArmPitch, flatArmPitchR, fallRatio * fallRatio),
            sideUpperArmPitch,
            rightIsUpper * fallRatio
        );
        const flatLShZ = 0.38 + Math.abs(seededRand(sd, 40)) * 0.55;
        const flatRShZ = -(0.38 + Math.abs(seededRand(sd, 41)) * 0.55);
        // Upper arm collapses INWARD/DOWNWARD (-0.32 for left, +0.32 for right), lower arm stays flat on floor
        const targetLShZ = THREE.MathUtils.lerp(
            THREE.MathUtils.lerp(0.14, flatLShZ, fallRatio),
            -0.38,
            leftIsUpper * fallRatio
        );
        const targetRShZ = THREE.MathUtils.lerp(
            THREE.MathUtils.lerp(-0.14, flatRShZ, fallRatio),
            0.38,
            rightIsUpper * fallRatio
        );
        const targetLElbX = THREE.MathUtils.lerp(-0.28 - Math.abs(seededRand(sd, 44)) * 0.60, -1.05, leftIsUpper * fallRatio);
        const targetRElbX = THREE.MathUtils.lerp(-0.24 - Math.abs(seededRand(sd, 45)) * 0.65, -1.05, rightIsUpper * fallRatio);

        // Legs:
        // - Upper leg on a side-fall drops heavily DOWNWARD (hipZ crosses slightly inward toward floor, hipX bends forward, knee relaxes down onto floor!)
        const flatLHipX = (st.fallForward > 0 ? -0.10 : 0.12) + seededRand(sd, 46) * 0.24;
        const flatRHipX = (st.fallForward > 0 ? -0.06 : 0.08) + seededRand(sd, 47) * 0.24;
        const targetLHipX = THREE.MathUtils.lerp(flatLHipX, -0.52, leftIsUpper * fallRatio);
        const targetRHipX = THREE.MathUtils.lerp(flatRHipX, -0.52, rightIsUpper * fallRatio);

        const flatLHipZ = 0.12 + Math.abs(seededRand(sd, 48)) * 0.20;
        const flatRHipZ = -(0.12 + Math.abs(seededRand(sd, 49)) * 0.20);
        // Pull upper leg DOWN toward the floor (negative Z for left leg, positive Z for right leg) so it NEVER sticks up in the air!
        const targetLHipZ = THREE.MathUtils.lerp(flatLHipZ, -0.26, leftIsUpper * fallRatio);
        const targetRHipZ = THREE.MathUtils.lerp(flatRHipZ, 0.26, rightIsUpper * fallRatio);

        const targetLKneeX = THREE.MathUtils.lerp(
            THREE.MathUtils.lerp(1.15, 0.22 + Math.abs(seededRand(sd, 50)) * 0.35, fallRatio),
            0.85,
            leftIsUpper * fallRatio
        );
        const targetRKneeX = THREE.MathUtils.lerp(
            THREE.MathUtils.lerp(1.10, 0.18 + Math.abs(seededRand(sd, 51)) * 0.38, fallRatio),
            0.85,
            rightIsUpper * fallRatio
        );

        // Torso & head droop heavily toward local gravity (never floating upward!)
        const targetTorsoX = st.fallForward > 0 ? 0.16 : -0.10;
        const targetTorsoY = seededRand(sd, 55) * 0.32;
        const targetTorsoZ = THREE.MathUtils.lerp(seededRand(sd, 52) * 0.14, -gx * 0.32, sideAmt * fallRatio);
        const targetHeadX = st.fallForward > 0 ? 0.26 : -0.20;
        const targetHeadY = (seededRand(sd, 56) >= 0 ? 1 : -1) * (0.45 + Math.abs(seededRand(sd, 57)) * 0.50);
        const targetHeadZ = THREE.MathUtils.lerp(
            (seededRand(sd, 53) >= 0 ? 1 : -1) * (0.28 + Math.abs(seededRand(sd, 54)) * 0.22),
            -gx * 0.58,
            sideAmt * fallRatio
        );

        // Step every joint independently with soft ragdoll stiffness & damping
        stepJoint(st.lShX, targetLShX, 18.0, 4.0, -2.5, 1.4, dt);
        stepJoint(st.lShZ, targetLShZ, 16.0, 4.2, -0.75, 1.55, dt);
        stepJoint(st.lElbX, targetLElbX, 16.0, 4.2, -2.1, -0.04, dt);

        stepJoint(st.rShX, targetRShX, 18.0, 4.0, -2.5, 1.4, dt);
        stepJoint(st.rShZ, targetRShZ, 16.0, 4.2, -1.55, 0.75, dt);
        stepJoint(st.rElbX, targetRElbX, 16.0, 4.2, -2.1, -0.04, dt);

        stepJoint(st.lHipX, targetLHipX, 16.0, 4.4, -1.2, 0.9, dt);
        stepJoint(st.lHipZ, targetLHipZ, 15.0, 4.4, -0.45, 0.55, dt);
        stepJoint(st.lKneeX, targetLKneeX, 15.0, 4.2, 0.02, 2.0, dt);

        stepJoint(st.rHipX, targetRHipX, 16.0, 4.4, -1.2, 0.9, dt);
        stepJoint(st.rHipZ, targetRHipZ, 15.0, 4.4, -0.55, 0.45, dt);
        stepJoint(st.rKneeX, targetRKneeX, 15.0, 4.2, 0.02, 2.0, dt);

        stepJoint(st.torsoX, targetTorsoX, 16.0, 4.8, -0.5, 0.5, dt);
        stepJoint(st.torsoY, targetTorsoY, 14.0, 4.6, -0.65, 0.65, dt);
        stepJoint(st.torsoZ, targetTorsoZ, 14.0, 4.6, -0.5, 0.5, dt);
        stepJoint(st.headX, targetHeadX, 20.0, 4.4, -0.75, 0.75, dt);
        stepJoint(st.headY, targetHeadY, 15.0, 4.0, -1.15, 1.15, dt);
        stepJoint(st.headZ, targetHeadZ, 16.0, 4.2, -0.85, 0.85, dt);

        // 3. Apply transforms to mesh & rig (Zero-GC)
        mesh.scale.set(baseScale, baseScale, baseScale);
        mesh.rotation.x = st.rotX;
        mesh.rotation.z = st.rotZ;
        mesh.position.set(st.posX, baseY + st.posY, st.posZ);

        rig.hips.rotation.set(0, 0, 0);
        if (rig.hips.userData.baseY !== undefined) {
            rig.hips.position.y = rig.hips.userData.baseY;
        }
        if (rig.weaponMount) rig.weaponMount.visible = false;

        rig.leftShoulder.rotation.set(st.lShX.angle, 0, st.lShZ.angle);
        rig.leftElbow.rotation.x = st.lElbX.angle;
        rig.rightShoulder.rotation.set(st.rShX.angle, 0, st.rShZ.angle);
        rig.rightElbow.rotation.x = st.rElbX.angle;

        rig.leftHip.rotation.set(st.lHipX.angle, 0, st.lHipZ.angle);
        rig.leftKnee.rotation.x = st.lKneeX.angle;
        rig.rightHip.rotation.set(st.rHipX.angle, 0, st.rHipZ.angle);
        rig.rightKnee.rotation.x = st.rKneeX.angle;

        rig.torso.rotation.set(st.torsoX.angle, st.torsoY.angle, st.torsoZ.angle);
        rig.head.rotation.set(st.headX.angle, st.headY.angle, st.headZ.angle);
    },

    /**
     * Initializes ragdoll velocities for a heavy BossRig (full 360° fall direction + head L/R + knees!).
     */
    initBoss(st: RagdollState, rig: BossRig, startTime: number, seed: number) {
        st.initialized = true;
        st.startTime = startTime;
        st.seed = seed;
        const fallAzimuth = (seededRand(seed, 1) * 0.5 + 0.5) * Math.PI * 2.0;
        const dirF = Math.cos(fallAzimuth);
        const dirS = Math.sin(fallAzimuth);
        st.fallDirX = dirF;
        st.fallDirZ = dirS;
        st.fallForward = dirF >= 0 ? 1 : -1;
        st.targetRotX = -dirF * (Math.PI * 0.5);
        st.targetRotZ = dirS * (Math.PI * 0.5);
        st.bounced = false;

        st.posX = 0;
        st.posY = 0;
        st.posZ = 0;
        st.velX = -dirS * 0.5;
        st.velY = 0.35;
        st.velZ = -dirF * 0.5;
        st.rotX = 0;
        st.rotZ = 0;
        st.rotVelX = -dirF * 1.9;
        st.rotVelZ = dirS * 1.9;

        st.lShX.angle = rig.leftShoulder.rotation.x;
        st.lShZ.angle = rig.leftShoulder.rotation.z;
        st.rShX.angle = rig.rightShoulder.rotation.x;
        st.rShZ.angle = rig.rightShoulder.rotation.z;
        st.lHipX.angle = rig.leftHip.rotation.x;
        st.lHipZ.angle = rig.leftHip.rotation.z;
        st.rHipX.angle = rig.rightHip.rotation.x;
        st.rHipZ.angle = rig.rightHip.rotation.z;
        st.lKneeX.angle = rig.leftKnee ? rig.leftKnee.rotation.x : 0;
        st.rKneeX.angle = rig.rightKnee ? rig.rightKnee.rotation.x : 0;
        st.torsoX.angle = rig.torso.rotation.x;
        st.torsoY.angle = rig.torso.rotation.y;
        st.torsoZ.angle = rig.torso.rotation.z;
        st.headX.angle = rig.head.rotation.x;
        st.headY.angle = rig.head.rotation.y;
        st.headZ.angle = rig.head.rotation.z;
        st.jawX.angle = rig.jaw ? rig.jaw.rotation.x : 0.1;

        st.lShX.vel = seededRand(seed, 10) * 4.2 - 1.0;
        st.lShZ.vel = 2.0 + Math.abs(seededRand(seed, 11)) * 2.5;
        st.rShX.vel = seededRand(seed, 13) * 4.2 - 1.0;
        st.rShZ.vel = -2.0 - Math.abs(seededRand(seed, 14)) * 2.5;
        st.lHipX.vel = seededRand(seed, 16) * 2.5;
        st.lHipZ.vel = 1.0 + Math.abs(seededRand(seed, 17)) * 1.8;
        st.lKneeX.vel = 3.2 + Math.abs(seededRand(seed, 18)) * 3.0;
        st.rHipX.vel = seededRand(seed, 19) * 2.5;
        st.rHipZ.vel = -1.0 - Math.abs(seededRand(seed, 20)) * 1.8;
        st.rKneeX.vel = 3.0 + Math.abs(seededRand(seed, 21)) * 3.0;
        st.torsoY.vel = seededRand(seed, 24) * 2.4;
        st.headX.vel = -dirF * 3.5;
        st.headY.vel = seededRand(seed, 25) * 4.8;
        st.headZ.vel = dirS * 3.5 + seededRand(seed, 23) * 2.0;
        st.jawX.vel = 4.5;
    },

    /**
     * Steps BossRagdoll physics (360° fall, knees, head L/R, jaw & arms).
     */
    updateBoss(
        mesh: THREE.Object3D,
        rig: BossRig,
        startTime: number,
        seed: number,
        baseY: number,
        delta: number,
        driveRootTransform = true
    ) {
        const dt = Math.min(0.05, Math.max(0.001, delta));
        const st = RagdollPhysics.getState(mesh);
        if (!st.initialized || st.startTime !== startTime) {
            RagdollPhysics.initBoss(st, rig, startTime, seed);
        }

        const halfPi = Math.PI * 0.5;

        if (driveRootTransform) {
            st.rotVelX += ((st.targetRotX - st.rotX) * 14.0 - st.rotVelX * 3.2) * dt;
            st.rotX += st.rotVelX * dt;
            st.rotVelZ += ((st.targetRotZ - st.rotZ) * 14.0 - st.rotVelZ * 3.2) * dt;
            st.rotZ += st.rotVelZ * dt;

            const tiltMag = Math.hypot(st.rotX, st.rotZ);
            if (tiltMag > halfPi) {
                const inv = halfPi / tiltMag;
                st.rotX *= inv;
                st.rotZ *= inv;
                const radialVel = (st.rotX * st.rotVelX + st.rotZ * st.rotVelZ) / halfPi;
                if (radialVel > 0.5) {
                    st.rotVelX = -st.rotVelX * 0.22;
                    st.rotVelZ = -st.rotVelZ * 0.22;
                    if (!st.bounced) {
                        st.bounced = true;
                        st.lShX.vel += seededRand(st.seed, 30) * 3.8;
                        st.rShX.vel += seededRand(st.seed, 31) * 3.8;
                        st.headY.vel += seededRand(st.seed, 32) * 4.2;
                        st.jawX.vel += 3.0;
                    }
                } else {
                    st.rotVelX *= 0.4;
                    st.rotVelZ *= 0.4;
                }
            }

            const floorY = 0.52;
            st.velY -= 26.0 * dt;
            st.posY += st.velY * dt;
            const currentY = baseY + st.posY;
            if (currentY <= floorY) {
                st.posY = floorY - baseY;
                if (st.velY < -1.5) st.velY = -st.velY * 0.18;
                else st.velY = 0;
            }

            mesh.rotation.x = st.rotX;
            mesh.rotation.z = st.rotZ;
            mesh.position.y = baseY + st.posY;
        } else {
            st.rotX = mesh.rotation.x;
            st.rotZ = mesh.rotation.z;
        }

        const fallRatio = Math.min(1.0, Math.hypot(st.rotX, st.rotZ) / halfPi);
        const sd = st.seed;
        const gx = -Math.sin(st.rotZ);
        const sideAmt = Math.abs(gx);
        const leftIsUpper = gx < -0.25 ? Math.min(1.0, (-gx - 0.25) / 0.55) : 0.0;
        const rightIsUpper = gx > 0.25 ? Math.min(1.0, (gx - 0.25) / 0.55) : 0.0;

        const gravArmPitch = -st.rotX * 0.80;
        const targetLShX = THREE.MathUtils.lerp(
            THREE.MathUtils.lerp(gravArmPitch, (st.fallForward > 0 ? -0.32 : 0.28) + seededRand(sd, 42) * 0.4, fallRatio * fallRatio),
            -0.85,
            leftIsUpper * fallRatio
        );
        const targetRShX = THREE.MathUtils.lerp(
            THREE.MathUtils.lerp(gravArmPitch, (st.fallForward > 0 ? -0.22 : 0.34) + seededRand(sd, 43) * 0.4, fallRatio * fallRatio),
            -0.85,
            rightIsUpper * fallRatio
        );
        const targetLShZ = THREE.MathUtils.lerp(THREE.MathUtils.lerp(0.18, 0.48 + Math.abs(seededRand(sd, 40)) * 0.55, fallRatio), -0.35, leftIsUpper * fallRatio);
        const targetRShZ = THREE.MathUtils.lerp(THREE.MathUtils.lerp(-0.18, -(0.48 + Math.abs(seededRand(sd, 41)) * 0.55), fallRatio), 0.35, rightIsUpper * fallRatio);

        const targetLHipX = THREE.MathUtils.lerp(seededRand(sd, 46) * 0.26, -0.48, leftIsUpper * fallRatio);
        const targetRHipX = THREE.MathUtils.lerp(seededRand(sd, 47) * 0.26, -0.48, rightIsUpper * fallRatio);
        const targetLHipZ = THREE.MathUtils.lerp(0.14 + Math.abs(seededRand(sd, 48)) * 0.20, -0.24, leftIsUpper * fallRatio);
        const targetRHipZ = THREE.MathUtils.lerp(-(0.14 + Math.abs(seededRand(sd, 49)) * 0.20), 0.24, rightIsUpper * fallRatio);
        const targetLKneeX = THREE.MathUtils.lerp(THREE.MathUtils.lerp(1.05, 0.22 + Math.abs(seededRand(sd, 50)) * 0.38, fallRatio), 0.82, leftIsUpper * fallRatio);
        const targetRKneeX = THREE.MathUtils.lerp(THREE.MathUtils.lerp(1.00, 0.18 + Math.abs(seededRand(sd, 51)) * 0.38, fallRatio), 0.82, rightIsUpper * fallRatio);

        stepJoint(st.lShX, targetLShX, 16.0, 3.8, -2.4, 1.4, dt);
        stepJoint(st.lShZ, targetLShZ, 14.0, 4.0, -0.65, 1.50, dt);
        stepJoint(st.rShX, targetRShX, 16.0, 3.8, -2.4, 1.4, dt);
        stepJoint(st.rShZ, targetRShZ, 14.0, 4.0, -1.50, 0.65, dt);

        stepJoint(st.lHipX, targetLHipX, 14.0, 4.2, -1.0, 0.85, dt);
        stepJoint(st.lHipZ, targetLHipZ, 12.0, 4.2, -0.42, 0.50, dt);
        stepJoint(st.lKneeX, targetLKneeX, 14.0, 4.2, 0.0, 1.85, dt);
        stepJoint(st.rHipX, targetRHipX, 14.0, 4.2, -1.0, 0.85, dt);
        stepJoint(st.rHipZ, targetRHipZ, 12.0, 4.2, -0.50, 0.42, dt);
        stepJoint(st.rKneeX, targetRKneeX, 14.0, 4.2, 0.0, 1.85, dt);

        stepJoint(st.torsoX, st.fallForward > 0 ? 0.14 : -0.10, 14.0, 4.8, -0.45, 0.45, dt);
        stepJoint(st.torsoY, seededRand(sd, 55) * 0.32, 12.0, 4.6, -0.55, 0.55, dt);
        stepJoint(st.torsoZ, THREE.MathUtils.lerp(seededRand(sd, 52) * 0.16, -gx * 0.28, sideAmt * fallRatio), 12.0, 4.6, -0.45, 0.45, dt);
        stepJoint(st.headX, st.fallForward > 0 ? 0.30 : -0.22, 16.0, 4.2, -0.7, 0.7, dt);
        stepJoint(st.headY, (seededRand(sd, 56) >= 0 ? 1 : -1) * (0.45 + Math.abs(seededRand(sd, 57)) * 0.5), 14.0, 4.0, -1.05, 1.05, dt);
        stepJoint(st.headZ, THREE.MathUtils.lerp((seededRand(sd, 53) >= 0 ? 1 : -1) * 0.30, -gx * 0.52, sideAmt * fallRatio), 14.0, 4.0, -0.75, 0.75, dt);
        stepJoint(st.jawX, 0.72, 14.0, 3.6, 0.05, 1.15, dt);

        rig.leftShoulder.rotation.set(st.lShX.angle, 0, st.lShZ.angle);
        rig.rightShoulder.rotation.set(st.rShX.angle, 0, st.rShZ.angle);
        rig.leftHip.rotation.set(st.lHipX.angle, 0, st.lHipZ.angle);
        rig.rightHip.rotation.set(st.rHipX.angle, 0, st.rHipZ.angle);
        if (rig.leftKnee) rig.leftKnee.rotation.x = st.lKneeX.angle;
        if (rig.rightKnee) rig.rightKnee.rotation.x = st.rKneeX.angle;
        rig.torso.rotation.set(st.torsoX.angle, st.torsoY.angle, st.torsoZ.angle);
        rig.head.rotation.set(st.headX.angle, st.headY.angle, st.headZ.angle);
        if (rig.jaw) rig.jaw.rotation.x = st.jawX.angle;
    },
};
