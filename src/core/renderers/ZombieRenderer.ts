import * as THREE from 'three';
import { ZombieModels, ZombieGender, ZombieTexturePreset } from '../../utils/assets/models/ZombieModels';
import { ZOMBIE_TYPES, POOL_ZOMBIE_PER_TYPE_MAX } from '../../content/constants';
import { Enemy, AIState, EnemyDeathState, EnemyType, EnemyFlags } from '../../entities/enemies/EnemyTypes';
import { EnemyStatusFX } from '../../entities/enemies/EnemyStatusFX';
import { WeaponID, EnemyAttackType } from '../../entities/player/CombatTypes';
import { COLORS, ENEMY_COLORS } from '../../utils/ui/ColorUtils';

// Subtle per-zombie clothing & necrotic skin tint palette (Zero-GC instanced variety)
export const ZOMBIE_TINT_PALETTE = [
    0xffffff,
    0xeadcd4,
    0xd6e2dc,
    0xded6ca,
    0xcfd8e4,
    0xe8d4d0,
    0xdadcc6,
    0xd2ccc8,
];

/**
 * Deterministic variant, seed & tint resolver shared 1:1 by ZombieRenderer and CorpseRenderer
 * so transitioning a dying zombie into a static corpse has ZERO visual snap or morphing.
 */
export function getZombieVariantMeta(e: Enemy, fallbackIndex: number = 0, out: { idHash: number; isFemale: boolean; seed: number; tintHex: number }) {
    const idHash = e.id ? e.id.charCodeAt(e.id.length - 1) : (e.poolId >= 0 ? e.poolId : fallbackIndex);
    out.idHash = idHash;
    out.isFemale = (idHash & 1) === 1;
    out.seed = (idHash * 1.6180339) + (e.spawnPos ? (e.spawnPos.x * 0.17 + e.spawnPos.z * 0.11) : 0);
    out.tintHex = ZOMBIE_TINT_PALETTE[idHash & 7];
    return out;
}

// Crisp 5-pointed golden-yellow 3D star geometry for SLOWED / dizzy head-orbit debuff (Zero-GC shared)
export function createSlowStarGeometry(): THREE.BufferGeometry {
    const outerR = 0.12;
    const innerR = 0.052;
    const depth = 0.028;
    const pts = 5;
    const positions: number[] = [];

    const ringX: number[] = [];
    const ringY: number[] = [];
    for (let i = 0; i < pts * 2; i++) {
        const r = (i & 1) === 0 ? outerR : innerR;
        const a = (i / (pts * 2)) * Math.PI * 2 - Math.PI * 0.5;
        ringX.push(Math.cos(a) * r);
        ringY.push(Math.sin(a) * r);
    }

    const total = pts * 2;
    for (let i = 0; i < total; i++) {
        const next = (i + 1) % total;
        // Front face triangle
        positions.push(0, 0, depth, ringX[i], ringY[i], 0, ringX[next], ringY[next], 0);
        // Back face triangle
        positions.push(0, 0, -depth, ringX[next], ringY[next], 0, ringX[i], ringY[i], 0);
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.computeVertexNormals();
    return geo;
}

export class ZombieRenderer {
    private meshes: Record<string, THREE.InstancedMesh> = {};
    private _animAttrs: Record<string, THREE.InstancedBufferAttribute> = {};
    private _animExtraAttrs: Record<string, THREE.InstancedBufferAttribute> = {};
    private _meshList: THREE.InstancedMesh[] = []; // Cached list for fast O(1) iteration
    private _animAttrList: THREE.InstancedBufferAttribute[] = [];
    private _animExtraAttrList: THREE.InstancedBufferAttribute[] = [];
    private _prevMeshCounts: Int32Array = new Int32Array(16);
    private _prevStarCount: number = -1;
    private scene: THREE.Scene;
    private maxInstances: number;

    // Single InstancedMesh for orbiting yellow stars around SLOWED enemies' heads (Zero-GC, 1 draw call!)
    private _slowStarsMesh: THREE.InstancedMesh;
    private _maxStarInstances: number;
    private _starMatrix = new THREE.Matrix4();
    private _starPos = new THREE.Vector3();
    private _starQuat = new THREE.Quaternion();
    private _starEuler = new THREE.Euler();
    private _starScale = new THREE.Vector3();

    // --- PERFORMANCE SCRATCHPADS ---
    private _tempColor = new THREE.Color();
    private _frostTint = new THREE.Color();

    // En enorm bounding sphere som säkerställer att horden inte pop:ar, 
    // men tillåter THREE att ignorera hela gruppen om du tittar bort.
    private _sharedBoundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 2000);

    constructor(scene: THREE.Scene, maxInstances: number = POOL_ZOMBIE_PER_TYPE_MAX) {
        this.scene = scene;
        this.maxInstances = maxInstances;

        // Initialize InstancedMeshes for each type + male/female variants for Walker & Runner
        this.createInstances(`${EnemyType.WALKER}_male`, EnemyType.WALKER, 'male', ZombieRenderer.createZombieMaterial(0, 0));
        this.createInstances(`${EnemyType.WALKER}_female`, EnemyType.WALKER, 'female', ZombieRenderer.createZombieMaterial(0, 1));
        this.createInstances(`${EnemyType.RUNNER}_male`, EnemyType.RUNNER, 'male', ZombieRenderer.createZombieMaterial(1, 2));
        this.createInstances(`${EnemyType.RUNNER}_female`, EnemyType.RUNNER, 'female', ZombieRenderer.createZombieMaterial(1, 0));
        this.createInstances(`${EnemyType.TANK}_male`, EnemyType.TANK, 'male', ZombieRenderer.createZombieMaterial(2, 1));
        this.createInstances(`${EnemyType.BLOATER}_male`, EnemyType.BLOATER, 'male', ZombieRenderer.createZombieMaterial(3, 3));

        // Orbiting yellow dizzy stars for SLOWED debuff (3 stars per enemy, unlit golden-yellow so visible at night!)
        this._maxStarInstances = Math.min(600, maxInstances * 3);
        const starGeo = createSlowStarGeometry();
        const starMat = new THREE.MeshBasicMaterial({ color: 0xffdd22, side: THREE.DoubleSide });
        this._slowStarsMesh = new THREE.InstancedMesh(starGeo, starMat, this._maxStarInstances);
        this._slowStarsMesh.frustumCulled = false;
        this._slowStarsMesh.count = 0;
        this._slowStarsMesh.boundingSphere = this._sharedBoundingSphere;
        this.scene.add(this._slowStarsMesh);

        this._updateMeshList();
    }

    /**
     * Shared GPU-articulated zombie material used by BOTH live gameplay (ZombieRenderer)
     * and the 3D Model Viewer so every animation tweak applies 1:1 everywhere.
     */
    public static createZombieMaterial(styleId: number, texPreset: ZombieTexturePreset = 0): THREE.MeshStandardMaterial {
        // Vertex-colored + flesh-wound textured flat-shaded zombie material with GPU articulation
        const m = new THREE.MeshStandardMaterial({
            color: 0xffffff,
            vertexColors: true,
            map: ZombieModels.getTexture(texPreset),
            roughness: 0.82,
            metalness: 0.04,
            flatShading: true
        });
        m.userData.uTime = { value: 0 };
        m.userData.uStyle = { value: styleId };
        // Share a single compiled WebGL program across all zombie styles (uStyle is a uniform)
        m.customProgramCacheKey = () => 'zombie_instanced_v2';
        m.onBeforeCompile = (shader) => {
            shader.uniforms.uTime = m.userData.uTime;
            shader.uniforms.uStyle = m.userData.uStyle;
            shader.vertexShader = `
                uniform float uTime;
                uniform float uStyle;
                attribute float aPartId;
                attribute vec4 aAnimParams;
                attribute vec4 aAnimExtra;
                ${shader.vertexShader}
            `.replace(
                '#include <begin_vertex>',
                `
                #include <begin_vertex>
                // aAnimParams: x = stable phase, y = moveWeight (0..1.4), z = attackLunge (-0.5..1.0), w = seed
                // aAnimExtra:  x = reachWeight (0=unaware/idle, 1=alert/chasing/attacking), y = attackTypeId (0..5), z = attackSignedProg (-1..0 charge, 0..1 strike), w = shambleRoll
                float zPhase = aAnimParams.x;
                float moveW = aAnimParams.y;
                float atkLunge = aAnimParams.z;
                float zSeed = aAnimParams.w;
                float reachW = aAnimExtra.x;
                float atkId = aAnimExtra.y;
                float atkProg = aAnimExtra.z;
                float shambleRoll = aAnimExtra.w;
                float idleWave = sin(uTime * 2.1 + zSeed);
                float absX = abs(transformed.x);

                // --- 0. UNIQUE ATTACK / DROWNING / RAGDOLL / FLOATING DROWNED BODY DEFORMATION ---
                float isFloatDrowned = step(7.5, atkId);
                float isRagdoll = step(6.5, atkId) * (1.0 - isFloatDrowned);
                float ragT = clamp(atkProg, 0.0, 1.5);
                // Damped impact bounce after hitting ground around t = 0.42s (zero micro-oscillation once settled >= 1.35s)
                float ragFall = clamp(ragT / 0.42, 0.0, 1.0);
                float ragBounce = (ragT > 0.42 && ragT < 1.35) ? exp(-(ragT - 0.42) * 5.2) * sin((ragT - 0.42) * 18.0) : 0.0;
                float ragDir = moveW >= 0.0 ? 1.0 : -1.0;

                if (isFloatDrowned > 0.5) {
                    // Gently bobbing spine on water surface (local -Z is world +Y when pitched +PI/2 face-down)
                    float sway = sin(uTime * 1.8 + zSeed) * 0.05;
                    transformed.x += sway * smoothstep(-0.2, 0.8, transformed.y);
                    #ifdef USE_INSTANCING
                        float wSeed = instanceMatrix[3][0] * 0.35 + instanceMatrix[3][2] * 0.35 + uTime * 1.9;
                        transformed.z -= (sin(wSeed) * 0.045 + cos(wSeed * 0.7) * 0.025);
                    #endif
                } else if (isRagdoll > 0.5) {
                    // Limp spine slump on impact
                    float slump = smoothstep(-0.1, 0.7, transformed.y);
                    transformed.x += sin(zSeed * 3.1) * 0.10 * ragFall * slump;
                    transformed.z += ragDir * (-0.06 * ragFall + ragBounce * 0.08) * slump;
                } else if (atkId > 5.5) {
                    // DROWNING: violent side-to-side body wrenching & frantic kicking
                    float thrash = sin(uTime * 11.5 + zSeed);
                    float thrash2 = cos(uTime * 8.2 + zSeed * 1.7);
                    transformed.x += thrash * 0.16 * smoothstep(-0.3, 0.8, transformed.y);
                    transformed.z += thrash2 * 0.12 * smoothstep(-0.3, 0.8, transformed.y);
                } else if (atkId > 4.5) {
                    // EXPLODE (Bloater): violent pulsing belly/torso inflation + frantic shudder
                    float chargeT = clamp(-atkProg, 0.0, 1.0);
                    float pulse = sin(uTime * 28.0 + zSeed) * 0.08 * chargeT;
                    float swell = 1.0 + chargeT * 0.34 + pulse;
                    if (transformed.y > -0.25 && transformed.y < 0.78) {
                        transformed.x *= swell;
                        transformed.z *= swell;
                    }
                    transformed.x += sin(uTime * 42.0 + zSeed) * 0.04 * chargeT;
                } else if (atkId > 2.5 && atkId < 3.5) {
                    // JUMP (Runner): crouch coil during charge (<0), spring stretch during leap (>0)
                    if (atkProg < 0.0) {
                        float coil = clamp(-atkProg, 0.0, 1.0);
                        transformed.y = mix(transformed.y, transformed.y * 0.72 - 0.18, coil);
                        transformed.z += coil * 0.14 * smoothstep(-0.3, 0.7, transformed.y);
                    } else if (atkProg > 0.0) {
                        float leap = sin(clamp(atkProg, 0.0, 1.0) * 3.14159);
                        transformed.z += leap * 0.22 * smoothstep(-0.2, 0.8, transformed.y);
                    }
                }

                // Helper factor for Tank "Hulk Smash" (atkId == 4):
                // 0.00..0.14 = fast slam down, 0.14..0.78 = hold slammed (~1.0s), 0.78..1.00 = heavy stand-up
                float isSmashAtk = step(3.5, atkId) * (1.0 - step(4.5, atkId));
                float smashCharge = isSmashAtk * clamp(-atkProg, 0.0, 1.0);
                float smashDown = 0.0;
                if (isSmashAtk > 0.5 && atkProg > 0.0) {
                    float sp = clamp(atkProg, 0.0, 1.0);
                    if (sp < 0.14) {
                        smashDown = sin((sp / 0.14) * 1.5708);
                    } else if (sp < 0.78) {
                        smashDown = 1.0;
                    } else {
                        smashDown = cos(((sp - 0.78) / 0.22) * 1.5708);
                    }
                }
                if (smashDown > 0.001) {
                    // Drop body mass low toward ground on Hulk Smash impact (feet stay planted!)
                    transformed.y -= smashDown * 0.30 * smoothstep(-0.85, -0.15, transformed.y);
                }

                // --- 1. LEGS: TRUE HIP & VISIBLE KNEE PIVOT ROTATION + SHAMBLING STRIDE (EXACT aPartId == 4) ---
                if (aPartId > 3.5) {
                    float legMask = smoothstep(0.06, 0.16, -transformed.y);
                    float sideSign = transformed.x >= 0.0 ? 1.0 : -1.0;

                    // Style-specific stride: Walker drags right leg (asymmetric limp), Runner high feral pump, Tank heavy stomp, Bloater waddle
                    float limpScale = (uStyle < 0.5 && sideSign > 0.0) ? 0.62 : 1.0;
                    float strideAmp = (uStyle > 0.5 && uStyle < 1.5) ? 0.88 : (uStyle > 1.5 ? 0.54 : 0.68);
                    float hipAngle = sin(zPhase) * sideSign * strideAmp * limpScale * moveW;
                    // Real knee bending on every step: high knee lift during forward swing-through (-sin(zPhase - 0.85) * sideSign > 0)
                    // plus subtle stance-phase weight-bearing knee flex!
                    float swingKnee = max(0.0, -sin(zPhase - 0.85) * sideSign) * (uStyle > 1.5 ? 0.96 : 1.18);
                    float stanceKnee = max(0.0, cos(zPhase) * sideSign) * 0.22;
                    float kneeBend = (0.12 + swingKnee + stanceKnee) * limpScale * moveW;
                    if (smashDown > 0.001) {
                        // Deep knee bend crouch during Hulk Smash ground slam & 1s hold
                        hipAngle -= smashDown * 0.52;
                        kneeBend += smashDown * 0.82;
                    }
                    float legSplayX = 0.0;

                    if (isFloatDrowned > 0.5) {
                        // FLOATING DROWNED (face-down +PI/2, ragDir = +1): local +Z points straight DOWN into water -> hipAngle = -1.28 hangs legs straight down!
                        float waterSway = sin(uTime * 1.9 + zSeed + sideSign * 1.2) * 0.14;
                        hipAngle = -ragDir * 1.28 + waterSway;
                        kneeBend = 0.35 + abs(waterSway) * 0.6;
                        legSplayX = sideSign * 0.08;
                    } else if (isRagdoll > 0.5) {
                        // RAGDOLL LEGS: knees buckle under gravity, legs flop heavily toward ground & splay out!
                        float rSeed = sin(zSeed * 4.7 + sideSign * 2.1);
                        float buckle = sin(ragFall * 3.14159);
                        hipAngle = (-0.22 * ragDir + rSeed * 0.32) * ragFall + ragBounce * 0.24 * sideSign;
                        kneeBend = (buckle * 1.15 + (0.28 + abs(rSeed) * 0.42) * ragFall + abs(ragBounce) * 0.25);
                        legSplayX = sideSign * (0.14 + abs(rSeed) * 0.18) * ragFall * smoothstep(0.14, 0.75, -transformed.y);
                    }

                    // Rotate leg around hip pivot (y = -0.14)
                    vec2 hipRel = vec2(transformed.y + 0.14, transformed.z);
                    float ch = cos(hipAngle);
                    float sh = sin(hipAngle);
                    vec2 hipRot = vec2(hipRel.x * ch - hipRel.y * sh, hipRel.x * sh + hipRel.y * ch);

                    // Visible knee flexion below y = -0.46 around the HIP-ROTATED knee joint (y = -0.48)
                    if (transformed.y < -0.46) {
                        float kneeMask = smoothstep(0.46, 0.58, -transformed.y);
                        vec2 rotatedKnee = vec2(-0.34 * ch, -0.34 * sh);
                        vec2 kneeRel = hipRot - rotatedKnee;
                        float ck = cos(kneeBend);
                        float sk = sin(kneeBend);
                        vec2 kneeRot = vec2(kneeRel.x * ck - kneeRel.y * sk, kneeRel.x * sk + kneeRel.y * ck);
                        hipRot = mix(hipRot, rotatedKnee + kneeRot, kneeMask);
                    }

                    transformed.x += legSplayX * legMask;
                    transformed.y = mix(transformed.y, hipRot.x - 0.14, legMask);
                    transformed.z = mix(transformed.z, hipRot.y, legMask);
                }

                // --- 2. HEAD NECK-PIVOT ROTATION (EXACT aPartId == 1, applied BEFORE torso transform so neck stays 100% welded!) ---
                bool isArmPart = (aPartId > 1.5 && aPartId < 3.5);
                bool isHeadPart = (aPartId > 0.5 && aPartId < 1.5);
                if (isHeadPart) {
                    float isRunnerH = step(0.5, uStyle) * (1.0 - step(1.5, uStyle));
                    float isTankH = step(1.5, uStyle) * (1.0 - step(2.5, uStyle));
                    float neckX = mix(mix(0.02, 0.0, isRunnerH), mix(0.04, -0.04, isTankH), step(1.5, uStyle));
                    float neckY = mix(mix(0.72, 0.60, isRunnerH), mix(0.78, 0.64, isTankH), step(1.5, uStyle));
                    float neckZ = mix(mix(0.12, 0.22, isRunnerH), mix(0.12, 0.26, isTankH), step(1.5, uStyle));

                    float hRoll = 0.0;
                    float hPitch = 0.0;
                    float hYaw = 0.0;
                    if (isFloatDrowned > 0.5) {
                        hPitch = ragDir * 0.28;
                        hRoll = sin(uTime * 1.5 + zSeed) * 0.14;
                    } else if (isRagdoll > 0.5) {
                        float hSign = sin(zSeed * 7.3) >= 0.0 ? 1.0 : -1.0;
                        hRoll = (hSign * 0.36 * ragFall + ragBounce * 0.12 * hSign);
                        hPitch = (ragDir * 0.24 * ragFall + ragBounce * 0.14);
                    } else {
                        // Natural eerie head tilt (roll), nod (pitch) & subtle turn (yaw) around neck joint — ZERO sideways sliding!
                        hRoll = sin(zPhase * 0.5 + zSeed) * 0.14 + idleWave * 0.06;
                        hPitch = sin(zPhase * 2.0 + 0.7) * 0.08 * moveW;
                        hYaw = sin(zPhase * 0.35 + zSeed * 1.7) * 0.11;
                        if (atkId > 1.5 && atkId < 2.5 && atkProg > 0.0) {
                            // BITE: snap head forward/down around neck to chomp player
                            float chomp = sin(atkProg * 3.14159);
                            hPitch += chomp * 0.38;
                        }
                    }

                    vec3 hRel = transformed - vec3(neckX, neckY, neckZ);
                    // 1. Pitch around X (nod / bite)
                    float cp = cos(hPitch); float sp = sin(hPitch);
                    hRel = vec3(hRel.x, hRel.y * cp - hRel.z * sp, hRel.y * sp + hRel.z * cp);
                    // 2. Roll around Z (sideways head tilt / loll)
                    float crH = cos(hRoll); float srH = sin(hRoll);
                    hRel = vec3(hRel.x * crH - hRel.y * srH, hRel.x * srH + hRel.y * crH, hRel.z);
                    // 3. Yaw around Y (subtle eerie head turn)
                    float cyH = cos(hYaw); float syH = sin(hYaw);
                    hRel = vec3(hRel.x * cyH + hRel.z * syH, hRel.y, -hRel.x * syH + hRel.z * cyH);
                    transformed = hRel + vec3(neckX, neckY, neckZ);
                }

                // --- 3. UPPER TORSO: SOLID RIGID STOMP/ROLL (NO JELLY WOBBLE!), ANATOMICAL LEAN & TWIST ---
                // Arms (aPartId 2 & 3) and head (1) move 100% rigidly with upper torso so Tank's low hands never shear!
                if ((transformed.y > -0.14 || isArmPart || isHeadPart) && aPartId < 3.5 && isRagdoll < 0.5 && isFloatDrowned < 0.5) {
                    // Tight waist hinge (-0.14 -> 0.06) on torso; full 1.0 on arms & head so they stay 100% rigid!
                    float torsoMask = (isArmPart || isHeadPart) ? 1.0 : smoothstep(-0.14, 0.06, transformed.y);
                    float isHeavy = step(1.5, uStyle);

                    // Rigid waist-pivot side roll (replaces soft sideways jelly shear!)
                    float rollAmp = mix(0.085, 0.048, isHeavy);
                    float rollAngle = sin(zPhase) * rollAmp * shambleRoll * moveW;
                    vec2 rollRel = vec2(transformed.x, transformed.y + 0.08);
                    float cr = cos(rollAngle);
                    float sr = sin(rollAngle);
                    vec2 rollRot = vec2(rollRel.x * cr - rollRel.y * sr, rollRel.x * sr + rollRel.y * cr);
                    transformed.x = mix(transformed.x, rollRot.x, torsoMask);
                    transformed.y = mix(transformed.y, rollRot.y - 0.08, torsoMask);

                    // Controlled rigid upper-body twist (restrained on Tank/Bloater so belly never twists like Jell-O!)
                    float twistAmp = mix(0.18, 0.075, isHeavy);
                    float twistAngle = (sin(zPhase) * twistAmp * moveW) + (idleWave * mix(0.05, 0.02, isHeavy));
                    if (atkId > 0.5 && atkId < 1.5) {
                        // HIT: strong windup twist right (-), then forceful haymaker cleave twist left (+)
                        twistAngle += (atkProg < 0.0) ? (atkProg * 0.78) : (sin(atkProg * 3.14159) * 0.88);
                    }
                    float ct = cos(twistAngle);
                    float st = sin(twistAngle);
                    vec2 xzRot = vec2(transformed.x * ct - transformed.z * st, transformed.x * st + transformed.z * ct);
                    transformed.x = mix(transformed.x, xzRot.x, torsoMask * mix(0.75, 0.65, isHeavy));
                    transformed.z = mix(transformed.z, xzRot.y, torsoMask * mix(0.75, 0.65, isHeavy));

                    // Clean waist-pivot forward/backward lean (rotates torso around waist y = -0.06 — ZERO butt-shear!)
                    float leanAngle = (mix(0.08, 0.05, isHeavy) * moveW + mix(0.10, 0.07, isHeavy) * reachW);
                    if (isSmashAtk > 0.5) {
                        // HULK SMASH: rear back slightly during charge, then slam entire upper torso deep forward toward ground & hold 1s!
                        leanAngle += -smashCharge * 0.28 + smashDown * 0.94;
                    } else if (atkId > 1.5 && atkId < 2.5) {
                        // BITE: lean torso slightly back during charge, then lunge cleanly forward from the waist to bite!
                        leanAngle += (atkProg < 0.0) ? (atkProg * 0.22) : (sin(atkProg * 3.14159) * 0.36);
                    } else {
                        leanAngle += max(0.0, atkLunge) * 0.22;
                    }
                    vec2 waistRel = vec2(transformed.y + 0.06, transformed.z);
                    float cl = cos(leanAngle);
                    float sl = sin(leanAngle);
                    vec2 waistRot = vec2(waistRel.x * cl - waistRel.y * sl, waistRel.x * sl + waistRel.y * cl);
                    transformed.y = mix(transformed.y, waistRot.x - 0.06, torsoMask);
                    transformed.z = mix(transformed.z, waistRot.y, torsoMask);
                }

                // --- 4. ARMS: 100% RIGID PER-VERTEX PART-ID ROTATION (ZERO STRETCHING ON WALKER/RUNNER/TANK/BLOATER!) ---
                if (isArmPart) {
                    float isTank = step(1.5, uStyle) * (1.0 - step(2.5, uStyle));
                    float isRunner = step(0.5, uStyle) * (1.0 - step(1.5, uStyle));
                    float shPivotY = mix(mix(0.56, 0.55, isRunner), mix(0.60, 0.51, isTank), step(1.5, uStyle));
                    float shPivotZ = mix(mix(0.10, 0.15, isRunner), mix(0.08, 0.10, isTank), step(1.5, uStyle));
                    float shPivotXAbs = mix(mix(0.28, 0.25, isRunner), mix(0.38, 0.51, isTank), step(1.5, uStyle));
                    float armSign = aPartId < 2.5 ? -1.0 : 1.0;

                    // Unaware (reachW = 0): arms hang relaxed & swing while shambling!
                    // Alert / Chasing (reachW = 1):
                    //  - Walker/Runner: raise outstretched arms straight toward player + alternating claw pump
                    //  - Tank: heavy menacing gorilla arm swings & forward lunge pumps on every chase stride!
                    //  - Bloater: heavy swaying/reaching arm drive toward player!
                    float isHeavyArm = step(1.5, uStyle);
                    float relaxedDrop = (1.0 - reachW) * mix(0.82, mix(0.55, 0.28, isTank), isHeavyArm);
                    float chaseLift = reachW * mix(0.0, mix(-0.22, -0.48, isTank), isHeavyArm);
                    float swingAmp = mix(0.32, mix(0.46, 0.58, isTank), isHeavyArm);
                    float armSwing = sin(zPhase + armSign * 1.57) * swingAmp * moveW;
                    float isHitAtk = step(0.5, atkId) * (1.0 - step(1.5, atkId));
                    float clawPitch = (sin(zPhase + armSign * 1.4) * 0.14 * moveW + idleWave * 0.04 * armSign) * reachW * (1.0 - isHitAtk);
                    float shoulderPitch = relaxedDrop + chaseLift + armSwing * mix(0.65, 1.0, isHeavyArm) + clawPitch;

                    // Unique per-attack arm choreography (100% rigid shoulder pitch + yaw around pivot — ZERO stretching!)
                    float shoulderYaw = isHeavyArm * reachW * sin(zPhase + armSign * 1.57) * 0.18 * moveW;
                    if (isFloatDrowned > 0.5) {
                        // FLOATING DROWNED: arms hang straight DOWN into water regardless of belly-up or back-up!
                        float armSway = sin(uTime * 1.7 + zSeed + armSign * 1.4) * 0.16;
                        shoulderPitch = (ragDir > 0.0 ? -0.15 : 2.85) + armSway;
                        shoulderYaw = armSign * (0.14 + armSway * 0.12);
                    } else if (isRagdoll > 0.5) {
                        // RAGDOLL ARMS: totally decoupled — go limp, drop straight down under gravity, splay out & bounce on floor!
                        float aSeed = sin(zSeed * 5.9 + armSign * 3.1);
                        float midFall = sin(ragFall * 3.14159);
                        shoulderPitch = (1.15 + aSeed * 0.45) * ragFall + midFall * 0.45 * ragDir + ragBounce * 0.48 * armSign;
                        shoulderYaw = armSign * (0.38 + abs(aSeed) * 0.35) * ragFall;
                    } else if (atkId > 0.5 && atkId < 1.5) {
                        // HIT: pure rigid shoulder pitch + horizontal sweep (haymaker cleave) — ZERO deformation!
                        if (armSign < 0.0) {
                            if (atkProg < 0.0) {
                                float w = clamp(-atkProg, 0.0, 1.0);
                                shoulderPitch = -0.85 * w;
                                shoulderYaw = 0.78 * w; // Swing arm wide out/back on windup
                            } else {
                                float sw = sin(clamp(atkProg, 0.0, 1.0) * 3.14159);
                                shoulderPitch = -0.45 + sw * 0.95;
                                shoulderYaw = 0.55 - sw * 1.35; // Powerful horizontal slash across chest!
                            }
                        } else {
                            // Left arm counter-balances slightly back during the right-arm strike
                            float sw = atkProg > 0.0 ? sin(clamp(atkProg, 0.0, 1.0) * 3.14159) : 0.0;
                            shoulderPitch += sw * 0.45;
                            shoulderYaw = -sw * 0.30;
                        }
                    } else if (atkId > 1.5 && atkId < 2.5) {
                        // BITE: spread both arms wide during charge, then clamp inward to grab player
                        float w = (atkProg < 0.0) ? (-atkProg * 0.45) : (-sin(atkProg * 3.14159) * 0.32);
                        shoulderYaw = armSign * w;
                    } else if (atkId > 2.5 && atkId < 3.5) {
                        // JUMP (Runner): sweep arms back on crouch, fling forward-wide on pounce
                        shoulderPitch += (atkProg < 0.0) ? (-atkProg * 0.85) : (-0.35 * sin(atkProg * 3.14159));
                        shoulderYaw = (atkProg > 0.0) ? armSign * 0.35 * sin(atkProg * 3.14159) : 0.0;
                    } else if (atkId > 3.5 && atkId < 4.5) {
                        // HULK SMASH (Tank): lift BOTH massive arms high overhead during charge, slam straight into the ground & hold for 1s, then rise!
                        if (atkProg < 0.0) {
                            shoulderPitch = atkProg * 2.05;
                            shoulderYaw = armSign * (-atkProg) * 0.22;
                        } else {
                            float sp = clamp(atkProg, 0.0, 1.0);
                            if (sp < 0.14) {
                                float slamP = sin((sp / 0.14) * 1.5708);
                                shoulderPitch = mix(-2.05, 0.72, slamP);
                                shoulderYaw = armSign * mix(0.22, -0.14, slamP);
                            } else if (sp < 0.78) {
                                // Planted fists in the ground for ~1.0s with subtle impact tremor at start
                                float tremor = (sp < 0.26) ? sin((sp - 0.14) * 90.0) * 0.05 * (1.0 - (sp - 0.14) / 0.12) : 0.0;
                                shoulderPitch = 0.72 + tremor;
                                shoulderYaw = -armSign * 0.14;
                            } else {
                                float recP = (sp - 0.78) / 0.22;
                                shoulderPitch = mix(0.72, 0.0, recP);
                                shoulderYaw = mix(-armSign * 0.14, 0.0, recP);
                            }
                        }
                    } else if (atkId > 5.5) {
                        // DROWNING: frantic arm flailing & splashing overhead / slapping the water!
                        float flail = sin(uTime * 15.5 + armSign * 2.5 + zSeed);
                        float flailOut = cos(uTime * 12.0 + armSign * 1.8 + zSeed);
                        shoulderPitch = -1.65 + flail * 1.35;
                        shoulderYaw = armSign * (0.42 + flailOut * 0.25);
                    } else if (atkId > 4.5) {
                        // EXPLODE (Bloater): fling arms wide out to the sides as belly swells
                        shoulderYaw = armSign * clamp(-atkProg, 0.0, 1.0) * 0.65;
                    }

                    // 1) True 100% rigid shoulder pitch rotation around style-accurate shoulder pivot
                    vec2 shRel = vec2(transformed.y - shPivotY, transformed.z - shPivotZ);
                    float ca = cos(shoulderPitch);
                    float sa = sin(shoulderPitch);
                    vec2 shRot = vec2(shRel.x * ca - shRel.y * sa, shRel.x * sa + shRel.y * ca);

                    // 2) True 100% rigid shoulder yaw (horizontal sweep) around shoulder pivot
                    float shPivotX = armSign * shPivotXAbs;
                    vec2 yawRel = vec2(transformed.x - shPivotX, shRot.y);
                    float cy = cos(shoulderYaw);
                    float sy = sin(shoulderYaw);
                    vec2 yawRot = vec2(yawRel.x * cy - yawRel.y * sy, yawRel.x * sy + yawRel.y * cy);

                    transformed.x = yawRot.x + shPivotX;
                    transformed.y = shRot.x + shPivotY;
                    transformed.z = yawRot.y + shPivotZ;
                }
                `
            );
        };
        return m;
    }

    public reAttach(scene: THREE.Scene) {
        this.scene = scene;
        for (let i = 0; i < this._meshList.length; i++) {
            const m = this._meshList[i];
            if (m.parent !== scene) scene.add(m);
        }
        if (this._slowStarsMesh && this._slowStarsMesh.parent !== scene) {
            scene.add(this._slowStarsMesh);
        }
    }

    private createInstances(meshKey: string, type: EnemyType, gender: ZombieGender, material: THREE.Material) {

        // Clone geometry wrapper (shares vertex buffers) so each variant has its own animation attributes
        const geo = ZombieModels.getGeometry(type, gender).clone();
        const animAttr = new THREE.InstancedBufferAttribute(new Float32Array(this.maxInstances * 4), 4);
        animAttr.setUsage(THREE.DynamicDrawUsage);
        geo.setAttribute('aAnimParams', animAttr);
        this._animAttrs[meshKey] = animAttr;

        const extraAttr = new THREE.InstancedBufferAttribute(new Float32Array(this.maxInstances * 4), 4);
        extraAttr.setUsage(THREE.DynamicDrawUsage);
        geo.setAttribute('aAnimExtra', extraAttr);
        this._animExtraAttrs[meshKey] = extraAttr;

        const mesh = new THREE.InstancedMesh(geo, material, this.maxInstances);
        mesh.frustumCulled = false;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        mesh.count = 0;

        // PRE-ALLOCATE COLOR BUFFER
        mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(this.maxInstances * 3), 3);

        mesh.boundingSphere = this._sharedBoundingSphere;

        this.meshes[meshKey] = mesh;
        this.scene.add(mesh);
        this._updateMeshList();
    }

    private _updateMeshList() {
        this._meshList = Object.values(this.meshes);
        this._animAttrList = Object.values(this._animAttrs);
        this._animExtraAttrList = Object.values(this._animExtraAttrs);
    }

    /**
     * Synchronizes enemy states with hardware instances
     * High-performance loop: Zero new object allocations
     */
    public sync(enemies: Enemy[], time: number) {
        // Update GPU shambling time uniform (Zero-GC)
        const sec = time * 0.001;
        this._slowStarsMesh.count = 0;
        for (let i = 0; i < this._meshList.length; i++) {
            const m = this._meshList[i];
            m.count = 0;
            const mat = m.material as THREE.MeshStandardMaterial;
            if (mat.userData.uTime) mat.userData.uTime.value = sec;
        }

        if (enemies.length === 0) {
            this._finalizeUpdates();
            return;
        }

        // 2. Map enemies to instances (Zero-GC static key routing — zero template string allocations!)
        const walkerM = this.meshes['0_male'];
        const walkerF = this.meshes['0_female'];
        const runnerM = this.meshes['1_male'];
        const runnerF = this.meshes['1_female'];
        const tankM = this.meshes['2_male'];
        const bloaterM = this.meshes['3_male'];

        const walkerAttrM = this._animAttrs['0_male'];
        const walkerAttrF = this._animAttrs['0_female'];
        const runnerAttrM = this._animAttrs['1_male'];
        const runnerAttrF = this._animAttrs['1_female'];
        const tankAttrM = this._animAttrs['2_male'];
        const bloaterAttrM = this._animAttrs['3_male'];

        const walkerExtraM = this._animExtraAttrs['0_male'];
        const walkerExtraF = this._animExtraAttrs['0_female'];
        const runnerExtraM = this._animExtraAttrs['1_male'];
        const runnerExtraF = this._animExtraAttrs['1_female'];
        const tankExtraM = this._animExtraAttrs['2_male'];
        const bloaterExtraM = this._animExtraAttrs['3_male'];

        for (let i = 0; i < enemies.length; i++) {
            const e = enemies[i];

            // Only render enemies in render-ready states (migration to CorpseRenderer handles death)
            if (e.deathState === EnemyDeathState.DEAD) continue;

            // --- ORBITING YELLOW STARS AROUND HEAD FOR SLOWED DEBUFF (1:1 SSoT EnemyStatusFX, Zero-GC) ---
            if (
                e.deathState === EnemyDeathState.ALIVE &&
                (e.statusFlags & EnemyFlags.SLOWED) !== 0
            ) {
                const s = e.originalScale || 1.0;
                const headY = e.mesh.position.y + (e.type === EnemyType.BOSS ? 2.15 : 1.62) * s;
                this._slowStarsMesh.count = EnemyStatusFX.updateSlowStars(
                    this._slowStarsMesh,
                    this._slowStarsMesh.count,
                    this._maxStarInstances,
                    e.mesh.position.x,
                    headY,
                    e.mesh.position.z,
                    s,
                    sec,
                    e.poolId * 0.7
                );
            }

            const idHash = e.id ? e.id.charCodeAt(e.id.length - 1) : i;
            const isFemale = (idHash & 1) === 1;

            let instMesh: THREE.InstancedMesh | undefined;
            let animAttr: THREE.InstancedBufferAttribute | undefined;
            let extraAttr: THREE.InstancedBufferAttribute | undefined;
            if (e.type === EnemyType.WALKER) {
                instMesh = isFemale ? walkerF : walkerM;
                animAttr = isFemale ? walkerAttrF : walkerAttrM;
                extraAttr = isFemale ? walkerExtraF : walkerExtraM;
            } else if (e.type === EnemyType.RUNNER) {
                instMesh = isFemale ? runnerF : runnerM;
                animAttr = isFemale ? runnerAttrF : runnerAttrM;
                extraAttr = isFemale ? runnerExtraF : runnerExtraM;
            } else if (e.type === EnemyType.TANK) {
                instMesh = tankM;
                animAttr = tankAttrM;
                extraAttr = tankExtraM;
            } else if (e.type === EnemyType.BLOATER) {
                instMesh = bloaterM;
                animAttr = bloaterAttrM;
                extraAttr = bloaterExtraM;
            }

            if (!instMesh || instMesh.count >= this.maxInstances) continue;

            const idx = instMesh.count;

            // --- MATRIX SYNC ---
            instMesh.setMatrixAt(idx, e.mesh.matrix);

            // --- PER-INSTANCE ZOMBIE ANIMATION PARAMS (Zero-GC) ---
            if (animAttr && extraAttr) {
                const seed = (idHash * 1.6180339) + (e.spawnPos ? (e.spawnPos.x * 0.17 + e.spawnPos.z * 0.11) : 0);
                const isMoving = e.state === AIState.CHASE || e.state === AIState.WANDER || e.state === AIState.SEARCH;
                const moveWeight = isMoving ? (e.type === EnemyType.RUNNER ? 1.32 : (e.state === AIState.WANDER ? 0.72 : 1.0)) : 0.0;
                const attackLunge = e.state === AIState.ATTACKING ? 1.0 : (e.state === AIState.ATTACK_CHARGE ? -0.45 : 0.0);
                const phase = ((e.walkTime || 0) * 0.0068) + seed;
                animAttr.setXYZW(idx, phase, moveWeight, attackLunge, seed);

                // Reach arms forward when zombie has spotted player (chasing, attacking, grappling)
                const isAlert = e.state === AIState.CHASE || e.state === AIState.ATTACK_CHARGE || e.state === AIState.ATTACKING || e.state === AIState.GRAPPLE;
                const reachWeight = isAlert ? 1.0 : 0.0;

                // Encode unique attack type, drowning flail (6), gravity ragdoll (7), OR floating drowned (8)
                let atkId = 0;
                let atkProg = 0;
                const deathAgeSec = e.deathTimer ? Math.max(0, (time - e.deathTimer) * 0.001) : 0;
                const isRagdollDeath =
                    e.deathState === EnemyDeathState.SHOT ||
                    e.deathState === EnemyDeathState.GENERIC ||
                    e.deathState === EnemyDeathState.FALL;
                const ragDir = e.mesh.userData?._ragDir ?? (e.fallForward ? 1.0 : -1.0);
                if (e.deathState === EnemyDeathState.FROZEN) {
                    // Frozen solid statue: lock pose completely still in place!
                    atkId = 0;
                    atkProg = 0;
                    animAttr.setXYZW(idx, phase, 0.0, 0.0, seed);
                    extraAttr.setXYZW(idx, 0.0, 0.0, 0.0, 1.0);
                } else if (e.deathState === EnemyDeathState.DROWNED) {
                    atkId = 8;
                    atkProg = 1.0;
                    // Always face-down (+1.0)
                    animAttr.setXYZW(idx, phase, 1.0, 0.0, seed);
                } else if (e.deathState === EnemyDeathState.BURNED) {
                    // Writhe while burning (< 2.2s), then go completely limp (ragdoll atkId = 7)!
                    if (deathAgeSec < 2.2) {
                        atkId = 6;
                        atkProg = Math.max(0, 1.0 - deathAgeSec / 2.2);
                    } else {
                        atkId = 7;
                        atkProg = 1.5;
                    }
                    animAttr.setXYZW(idx, phase, ragDir, 0.0, seed);
                } else if (e.deathState === EnemyDeathState.ELECTROCUTED) {
                    // Convulse violently (< 2.0s), then go completely limp (ragdoll atkId = 7)!
                    if (deathAgeSec < 2.0) {
                        atkId = 6;
                        atkProg = Math.max(0, 1.0 - deathAgeSec / 2.0);
                    } else {
                        atkId = 7;
                        atkProg = 1.5;
                    }
                    animAttr.setXYZW(idx, phase, ragDir, 0.0, seed);
                } else if (isRagdollDeath) {
                    atkId = 7;
                    atkProg = Math.min(1.5, deathAgeSec);
                    animAttr.setXYZW(idx, phase, ragDir, 0.0, seed);
                } else if ((e.statusFlags & EnemyFlags.DROWNING) !== 0) {
                    atkId = 6;
                    atkProg = 1.0;
                } else if ((e.state === AIState.ATTACK_CHARGE || e.state === AIState.ATTACKING) && e.attacks && e.currentAttackIndex !== undefined) {
                    const att = e.attacks[e.currentAttackIndex];
                    if (att) {
                        if (att.type === EnemyAttackType.HIT) atkId = 1;
                        else if (att.type === EnemyAttackType.BITE) atkId = 2;
                        else if (att.type === EnemyAttackType.JUMP) atkId = 3;
                        else if (att.type === EnemyAttackType.SMASH) atkId = 4;
                        else if (att.type === EnemyAttackType.EXPLODE) atkId = 5;

                        if (e.state === AIState.ATTACK_CHARGE) {
                            const dur = Math.max(0.05, (att.chargeTime || 250) * 0.001);
                            const p = 1.0 - Math.max(0, Math.min(1, (e.attackTimer || 0) / dur));
                            atkProg = -p;
                        } else {
                            const dur = Math.max(0.05, (att.activeTime || 300) * 0.001);
                            atkProg = 1.0 - Math.max(0, Math.min(1, (e.attackTimer || 0) / dur));
                        }
                    }
                }
                const shambleRoll = e.type === EnemyType.BLOATER ? 1.45 : (e.type === EnemyType.TANK ? 1.2 : 1.0);
                if (e.deathState !== EnemyDeathState.FROZEN) {
                    extraAttr.setXYZW(idx, reachWeight, atkId, atkProg, shambleRoll);
                }
            }

            // --- HIT FLASH, BURN CHARRING, ELECTROCUTION FLASH, FROZEN ICE & CLOTHING/SKIN TINT VARIATION ---
            const timeSinceHit = time - e.hitTime;
            if (e.deathState === EnemyDeathState.FROZEN) {
                // Solid frozen icy-blue corpse tint (visible through the glossy transparent ice shell!)
                this._tempColor.setHex(ZOMBIE_TINT_PALETTE[idHash & 7]).lerp(this._frostTint.setHex(0x6fd4ff), 0.78);
                instMesh.setColorAt(idx, this._tempColor);
            } else if (e.deathState === EnemyDeathState.BURNED) {
                const deathAgeMs = e.deathTimer ? Math.max(0, time - e.deathTimer) : 0;
                const charProg = Math.min(1.0, Math.max(0.0, (deathAgeMs - 250) / 2250));
                this._tempColor.setHex(ZOMBIE_TINT_PALETTE[idHash & 7]);
                // Lerp smoothly toward dark charcoal (#161414)
                const k = 1.0 - charProg * 0.90;
                this._tempColor.multiplyScalar(k);
                instMesh.setColorAt(idx, this._tempColor);
            } else if (e.deathState === EnemyDeathState.ELECTROCUTED) {
                const deathAgeMs = e.deathTimer ? Math.max(0, time - e.deathTimer) : 0;
                if (deathAgeMs < 2000 && Math.sin(time * 0.055 + idx) > 0.0) {
                    this._tempColor.setHex(ENEMY_COLORS.ELECTRIC_ARC_FLASH.num);
                } else {
                    this._tempColor.setHex(ZOMBIE_TINT_PALETTE[idHash & 7]).multiplyScalar(0.45);
                }
                instMesh.setColorAt(idx, this._tempColor);
            } else if (timeSinceHit < 100) {
                if (e.lastDamageType === WeaponID.ARC_CANNON) {
                    this._tempColor.setHex(ENEMY_COLORS.ELECTRIC_ARC_FLASH.num);
                } else if (e.lastDamageType === WeaponID.CRYO_CANNON) {
                    this._tempColor.setHex(0x99ecff);
                } else {
                    this._tempColor.setHex(ENEMY_COLORS.HIT_FLASH.num);
                }
                instMesh.setColorAt(idx, this._tempColor);
            } else if (EnemyStatusFX.applyZombieDebuffColor(e.statusFlags, time, ZOMBIE_TINT_PALETTE[idHash & 7], this._tempColor)) {
                instMesh.setColorAt(idx, this._tempColor);
            } else {
                this._tempColor.setHex(ZOMBIE_TINT_PALETTE[idHash & 7]);
                instMesh.setColorAt(idx, this._tempColor);
            }

            instMesh.count++;
        }

        this._finalizeUpdates();
    }

    /**
     * Notifies WebGL that buffer data has changed using partial update ranges (Zero idle PCIe uploads!)
     */
    private _finalizeUpdates() {
        for (let i = 0; i < this._meshList.length; i++) {
            const m = this._meshList[i];
            const c = m.count;
            const prev = this._prevMeshCounts[i];

            if (c > 0) {
                m.visible = true;
                m.instanceMatrix.clearUpdateRanges();
                m.instanceMatrix.addUpdateRange(0, c * 16);
                m.instanceMatrix.needsUpdate = true;

                if (m.instanceColor) {
                    m.instanceColor.clearUpdateRanges();
                    m.instanceColor.addUpdateRange(0, c * 3);
                    m.instanceColor.needsUpdate = true;
                }
                const animAttr = this._animAttrList[i];
                if (animAttr) {
                    animAttr.clearUpdateRanges();
                    animAttr.addUpdateRange(0, c * 4);
                    animAttr.needsUpdate = true;
                }
                const extraAttr = this._animExtraAttrList[i];
                if (extraAttr) {
                    extraAttr.clearUpdateRanges();
                    extraAttr.addUpdateRange(0, c * 4);
                    extraAttr.needsUpdate = true;
                }
            } else if (prev > 0 || m.visible) {
                m.visible = false;
            }
            this._prevMeshCounts[i] = c;
        }
        if (this._slowStarsMesh) {
            const sc = this._slowStarsMesh.count;
            if (sc > 0) {
                this._slowStarsMesh.visible = true;
                this._slowStarsMesh.instanceMatrix.clearUpdateRanges();
                this._slowStarsMesh.instanceMatrix.addUpdateRange(0, sc * 16);
                this._slowStarsMesh.instanceMatrix.needsUpdate = true;
            } else if (this._prevStarCount !== 0) {
                this._slowStarsMesh.visible = false;
            }
            this._prevStarCount = sc;
        }
    }

    public destroy() {
        for (let i = 0; i < this._meshList.length; i++) {
            const m = this._meshList[i];
            this.scene.remove(m);
            m.geometry.dispose();
            m.dispose();
            if (m.material instanceof THREE.Material) m.material.dispose();
        }
        if (this._slowStarsMesh) {
            this.scene.remove(this._slowStarsMesh);
            this._slowStarsMesh.geometry.dispose();
            this._slowStarsMesh.dispose();
            if (this._slowStarsMesh.material instanceof THREE.Material) this._slowStarsMesh.material.dispose();
        }
        this.meshes = {};
        this._animAttrs = {};
        this._meshList = [];
        this._animAttrList = [];
    }
}
