import * as THREE from 'three';
import { Enemy, ENEMY_ATTACK_RANGE, EnemyType, AIState, EnemyFlags } from '../../entities/enemies/EnemyTypes';
import { AttackDefinition, EnemyAttackType, DamageID } from '../../entities/player/CombatTypes';
import { WinterEngine } from '../../core/engine/WinterEngine';
import { SoundID } from '../../utils/audio/AudioTypes';
import { audioEngine } from '../../utils/audio/AudioEngine';
import { DataResolver } from '../../core/data/DataResolver';
import { DamageType } from '../../entities/player/CombatTypes';
import { StatusEffectID } from '../../types/StatusEffects';
import { FXParticleType, FXDecalType } from '../../types/FXTypes';
import { FXSystem } from '../../systems/FXSystem';
import { WorldStreamer } from '../../core/world/WorldStreamer';
import { COMBAT } from '../../content/constants';
import { createIceMaterial } from '../../utils/assets/materials';
import { WeaponFX } from '../../systems/WeaponFX';
import { BossRig } from '../../utils/assets/models/BossModels';

// --- PROCEDURAL GROUND CRACK DECAL MATERIAL FOR TANK "HULK SMASH" (Cached once, Zero-GC) ---
let _groundCrackMat: THREE.MeshBasicMaterial | null = null;
function getGroundCrackMaterial(): THREE.MeshBasicMaterial | null {
    if (_groundCrackMat) return _groundCrackMat;
    if (typeof document === 'undefined') return null;
    const size = 512;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    const cx = size * 0.5;
    const cy = size * 0.5;
    ctx.clearRect(0, 0, size, size);

    // Dark fractured crater core
    const coreGrad = ctx.createRadialGradient(cx, cy, 4, cx, cy, size * 0.24);
    coreGrad.addColorStop(0, 'rgba(12, 10, 9, 0.88)');
    coreGrad.addColorStop(0.55, 'rgba(26, 22, 20, 0.52)');
    coreGrad.addColorStop(1, 'rgba(26, 22, 20, 0)');
    ctx.fillStyle = coreGrad;
    ctx.beginPath();
    ctx.arc(cx, cy, size * 0.24, 0, Math.PI * 2);
    ctx.fill();

    // Jagged radial primary & branched ground fractures
    let seed = 4242;
    const rand = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };

    const drawCrack = (x0: number, y0: number, angle: number, length: number, width: number, depth: number) => {
        const segs = 6;
        let px = x0;
        let py = y0;
        let curAng = angle;
        for (let s = 0; s < segs; s++) {
            const step = (length / segs) * (0.8 + rand() * 0.4);
            curAng += (rand() - 0.5) * 0.42;
            const nx = px + Math.cos(curAng) * step;
            const ny = py + Math.sin(curAng) * step;
            const t = 1 - s / segs;

            // Subtle pale fractured edge highlight
            ctx.strokeStyle = `rgba(180, 175, 165, ${0.28 * t})`;
            ctx.lineWidth = Math.max(1, width * t + 2.2);
            ctx.lineCap = 'round';
            ctx.beginPath();
            ctx.moveTo(px, py);
            ctx.lineTo(nx, ny);
            ctx.stroke();

            // Deep dark crack crevice
            ctx.strokeStyle = `rgba(10, 9, 8, ${0.92 * t})`;
            ctx.lineWidth = Math.max(0.8, width * t);
            ctx.beginPath();
            ctx.moveTo(px, py);
            ctx.lineTo(nx, ny);
            ctx.stroke();

            if (depth > 0 && s >= 1 && s <= 4 && rand() > 0.45) {
                const branchAng = curAng + (rand() > 0.5 ? 1 : -1) * (0.45 + rand() * 0.55);
                drawCrack(nx, ny, branchAng, length * 0.46, width * 0.55, depth - 1);
            }
            px = nx;
            py = ny;
        }
    };

    const mainCracks = 11;
    for (let i = 0; i < mainCracks; i++) {
        const a = (i / mainCracks) * Math.PI * 2 + (rand() - 0.5) * 0.28;
        const len = size * (0.32 + rand() * 0.14);
        drawCrack(cx + Math.cos(a) * 6, cy + Math.sin(a) * 6, a, len, 5.5 + rand() * 3.0, 1);
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.MeshBasicMaterial({
        map: tex,
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -3,
        polygonOffsetUnits: -3
    });
    mat.userData.instantScale = true;
    mat.userData.isSharedAsset = true;
    _groundCrackMat = mat;
    return mat;
}

// --- PERFORMANCE SCRATCHPADS (Zero-GC) ---
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _v4 = new THREE.Vector3();
const _v5 = new THREE.Vector3();

// --- SHARED ERUPTING ICICLE RING POOL FOR GÅRDSHERREN (True Zero-GC InstancedMesh + SoA TypedArrays) ---
const MAX_WORLD_ICICLES = 32;
let _icicleGeo: THREE.ConeGeometry | null = null;
let _icicleMat: THREE.MeshStandardMaterial | null = null;
let _icicleInstanced: THREE.InstancedMesh | null = null;
const _icLife = new Float32Array(MAX_WORLD_ICICLES);
const _icMaxLife = new Float32Array(MAX_WORLD_ICICLES);
const _icTargetH = new Float32Array(MAX_WORLD_ICICLES);
const _icPosX = new Float32Array(MAX_WORLD_ICICLES);
const _icPosY = new Float32Array(MAX_WORLD_ICICLES);
const _icPosZ = new Float32Array(MAX_WORLD_ICICLES);
const _icRotX = new Float32Array(MAX_WORLD_ICICLES);
const _icRotY = new Float32Array(MAX_WORLD_ICICLES);
const _icRotZ = new Float32Array(MAX_WORLD_ICICLES);
const _icScaleW = new Float32Array(MAX_WORLD_ICICLES);
let _icActiveCount = 0;
let _icWriteCursor = 0;

const _icMat4 = new THREE.Matrix4();
const _icPos = new THREE.Vector3();
const _icEuler = new THREE.Euler();
const _icQuat = new THREE.Quaternion();
const _icScale = new THREE.Vector3();

function ensureIcicleInstancedMesh(scene: THREE.Scene): THREE.InstancedMesh {
    if (!_icicleGeo) {
        _icicleGeo = new THREE.ConeGeometry(0.28, 1.0, 5);
        _icicleGeo.translate(0, 0.5, 0);
        _icicleGeo.userData.isSharedAsset = true;
    }
    if (!_icicleMat) {
        _icicleMat = createIceMaterial();
        _icicleMat.userData.isSharedAsset = true;
    }
    if (!_icicleInstanced) {
        _icicleInstanced = new THREE.InstancedMesh(_icicleGeo, _icicleMat, MAX_WORLD_ICICLES);
        _icicleInstanced.frustumCulled = false;
        _icicleInstanced.castShadow = false;
        _icicleInstanced.receiveShadow = true;
        _icicleInstanced.count = 0;
        _icicleInstanced.visible = false;
        _icicleInstanced.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        _icicleInstanced.userData.isSharedAsset = true;
        _icicleInstanced.userData.isEngineStatic = true;
    }
    if (_icicleInstanced.parent !== scene) {
        scene.add(_icicleInstanced);
    }
    return _icicleInstanced;
}

function spawnWorldIcicleRing(scene: THREE.Scene, cx: number, cy: number, cz: number, radius: number, count = 16) {
    const imesh = ensureIcicleInstancedMesh(scene);
    for (let i = 0; i < count; i++) {
        const slot = _icWriteCursor;
        _icWriteCursor = (_icWriteCursor + 1) % MAX_WORLD_ICICLES;

        const ang = (i / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.14;
        const r = radius * (0.85 + Math.random() * 0.18);
        _icPosX[slot] = cx + Math.cos(ang) * r;
        _icPosY[slot] = cy;
        _icPosZ[slot] = cz + Math.sin(ang) * r;
        _icRotX[slot] = Math.sin(ang) * (0.18 + Math.random() * 0.16);
        _icRotY[slot] = Math.random() * Math.PI * 2;
        _icRotZ[slot] = -Math.cos(ang) * (0.18 + Math.random() * 0.16);
        _icScaleW[slot] = 0.85 + Math.random() * 0.6;
        _icLife[slot] = 1.9;
        _icMaxLife[slot] = 1.9;
        _icTargetH[slot] = 1.35 + Math.random() * 1.25;

        _icPos.set(_icPosX[slot], _icPosY[slot], _icPosZ[slot]);
        _icEuler.set(_icRotX[slot], _icRotY[slot], _icRotZ[slot]);
        _icQuat.setFromEuler(_icEuler);
        _icScale.set(_icScaleW[slot], 0.05, _icScaleW[slot]);
        _icMat4.compose(_icPos, _icQuat, _icScale);
        imesh.setMatrixAt(slot, _icMat4);
    }
    _icActiveCount = MAX_WORLD_ICICLES;
    imesh.count = MAX_WORLD_ICICLES;
    imesh.visible = true;
    imesh.instanceMatrix.needsUpdate = true;
}

function stepWorldIcicles(delta: number) {
    if (!_icicleInstanced || _icActiveCount === 0) return;
    let alive = 0;
    for (let i = 0; i < MAX_WORLD_ICICLES; i++) {
        const life = _icLife[i];
        if (life <= 0) {
            _icScale.set(0, 0, 0);
            _icPos.set(0, -1000, 0);
            _icQuat.identity();
            _icMat4.compose(_icPos, _icQuat, _icScale);
            _icicleInstanced.setMatrixAt(i, _icMat4);
            continue;
        }
        const nextLife = life - delta;
        _icLife[i] = nextLife;
        if (nextLife <= 0) {
            _icScale.set(0, 0, 0);
            _icPos.set(0, -1000, 0);
            _icQuat.identity();
            _icMat4.compose(_icPos, _icQuat, _icScale);
            _icicleInstanced.setMatrixAt(i, _icMat4);
            continue;
        }
        alive++;
        const age = _icMaxLife[i] - nextLife;
        let hFactor = 1.0;
        if (age < 0.14) hFactor = age / 0.14;
        else if (nextLife < 0.35) hFactor = nextLife / 0.35;

        _icPos.set(_icPosX[i], _icPosY[i], _icPosZ[i]);
        _icEuler.set(_icRotX[i], _icRotY[i], _icRotZ[i]);
        _icQuat.setFromEuler(_icEuler);
        _icScale.set(_icScaleW[i], Math.max(0.02, _icTargetH[i] * hFactor), _icScaleW[i]);
        _icMat4.compose(_icPos, _icQuat, _icScale);
        _icicleInstanced.setMatrixAt(i, _icMat4);
    }
    _icActiveCount = alive;
    if (alive === 0) {
        _icicleInstanced.count = 0;
        _icicleInstanced.visible = false;
    } else {
        _icicleInstanced.count = MAX_WORLD_ICICLES;
        _icicleInstanced.visible = true;
        _icicleInstanced.instanceMatrix.needsUpdate = true;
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
    callbacks.playSound(SoundID.COMBAT_PARRY);
}

function clearWorldIcicles() {
    _icLife.fill(0);
    _icActiveCount = 0;
    _icWriteCursor = 0;
    if (_icicleInstanced) {
        _icicleInstanced.count = 0;
        _icicleInstanced.visible = false;
    }
}

const _lShPos = new THREE.Vector3();
const _rShPos = new THREE.Vector3();
const _lHandPos = new THREE.Vector3();
const _rHandPos = new THREE.Vector3();
const _fwdTmp = new THREE.Vector3();

export const EnemyAttackHandler = {
    updateWorldFX: stepWorldIcicles,
    clearWorldFX: clearWorldIcicles,

    setPrecompileVisible: (scene: THREE.Scene, visible: boolean) => {
        getGroundCrackMaterial();
        const imesh = ensureIcicleInstancedMesh(scene);
        if (visible) {
            _icPos.set(0, -1000, 0);
            _icQuat.identity();
            _icScale.set(0.001, 0.001, 0.001);
            _icMat4.compose(_icPos, _icQuat, _icScale);
            imesh.setMatrixAt(0, _icMat4);
            imesh.instanceMatrix.needsUpdate = true;
            imesh.count = 1;
            imesh.visible = true;
        } else {
            imesh.count = _icActiveCount > 0 ? MAX_WORLD_ICICLES : 0;
            imesh.visible = _icActiveCount > 0;
        }
    },

    /**
     * Shared Gårdsherren FREEZE_JUMP landing burst (icicles + ice shards + frost clouds + frost nova).
     * Used 1:1 by BOTH live gameplay and Model Viewer!
     */
    spawnFreezeJumpLanding: (
        scene: THREE.Scene | null,
        x: number,
        y: number,
        z: number,
        rad: number,
        spawnParticle?: (x: number, y: number, z: number, type: FXParticleType, count: number, mesh?: THREE.Object3D | null, vel?: THREE.Vector3, color?: number, scale?: number, life?: number, weight?: number) => void
    ) => {
        if (spawnParticle) {
            spawnParticle(x, y + 0.15, z, FXParticleType.GROUND_IMPACT, 14, undefined, undefined, 0x88f0ff, rad);
            spawnParticle(x, y + 0.12, z, FXParticleType.FROST_NOVA, 1, undefined, undefined, 0x88f0ff, rad * 1.15, 0.55);
            spawnParticle(x, y + 0.16, z, FXParticleType.FROST_NOVA, 1, undefined, undefined, 0xffffff, rad * 0.90, 0.35);
            for (let i = 0; i < 14; i++) {
                const ang = (i / 14) * Math.PI * 2;
                const rr = rad * (0.35 + Math.random() * 0.55);
                spawnParticle(x + Math.cos(ang) * rr, y + 0.25, z + Math.sin(ang) * rr, FXParticleType.SNOW_PUFF, 2, undefined, undefined, 0xbef2ff, 1.4);
                spawnParticle(x + Math.cos(ang) * rr * 0.8, y + 0.2, z + Math.sin(ang) * rr * 0.8, FXParticleType.SMOKE, 1, undefined, undefined, 0xc8f4ff, 1.8);
            }
        }
        if (scene) {
            spawnWorldIcicleRing(scene, x, y, z, rad, 16);
        }
    },

    /**
     * Shared Tank "Hulk Smash" impact burst: ground crack decal + 360° flying stone/debris + billowing smoke/dust + shockwave.
     * Used 1:1 by BOTH live gameplay and Model Viewer!
     */
    spawnSmashImpactFX: (
        scene: THREE.Scene | null,
        x: number,
        y: number,
        z: number,
        radius: number,
        spawnParticle?: (x: number, y: number, z: number, type: FXParticleType, count: number, mesh?: THREE.Object3D | null, vel?: THREE.Vector3, color?: number, scale?: number, life?: number, weight?: number) => void,
        spawnDecal?: (x: number, z: number, scale: number, mat?: any, type?: FXDecalType) => void
    ) => {
        const crackMat = getGroundCrackMaterial();
        if (crackMat) {
            if (spawnDecal) {
                spawnDecal(x, z, radius * 1.05, crackMat, FXDecalType.BLOOD);
            } else if (scene) {
                const session = WinterEngine.getInstance().onUpdateContext;
                const decals = session?.state?.world?.bloodDecals;
                if (decals) {
                    FXSystem.spawnDecal(scene, decals, x, z, radius * 1.05, crackMat, FXDecalType.BLOOD);
                }
            }
        }

        if (spawnParticle) {
            spawnParticle(x, y + 0.16, z, FXParticleType.SHOCKWAVE, 1, undefined, undefined, 0xd8c8b0, radius, 0.50);
            spawnParticle(x, y + 0.22, z, FXParticleType.GROUND_IMPACT, 14, undefined, undefined, undefined, radius);

            // 360° flying rock/earth debris + thick smoke & dust puffs all around the Tank
            const ringCount = 16;
            for (let i = 0; i < ringCount; i++) {
                const ang = (i / ringCount) * Math.PI * 2 + (Math.random() - 0.5) * 0.22;
                const cosA = Math.cos(ang);
                const sinA = Math.sin(ang);
                const rDist = 0.65 + Math.random() * 1.1;

                // Outward & upward flying debris chunks
                _v5.set(cosA * (4.5 + Math.random() * 5.5), 4.5 + Math.random() * 5.0, sinA * (4.5 + Math.random() * 5.5));
                spawnParticle(x + cosA * rDist, y + 0.25, z + sinA * rDist, FXParticleType.DEBRIS, 1, undefined, _v5, 0x5c5750, 0.75 + Math.random() * 0.55);

                // Billowing smoke & snow/dust clouds shooting outward around Tank
                if (i % 2 === 0) {
                    _v4.set(cosA * (2.5 + Math.random() * 3.0), 1.4 + Math.random() * 1.6, sinA * (2.5 + Math.random() * 3.0));
                    spawnParticle(x + cosA * (rDist * 1.2), y + 0.28, z + sinA * (rDist * 1.2), FXParticleType.SMOKE, 1, undefined, _v4, 0x9aa2aa, 1.4 + Math.random() * 0.8, 1.15);
                    spawnParticle(x + cosA * (rDist * 1.5), y + 0.22, z + sinA * (rDist * 1.5), FXParticleType.SNOW_PUFF, 1, undefined, _v4, 0xdce4ee, 1.25 + Math.random() * 0.6);
                }
            }
        }
    },

    /**
     * Shared attack impact visuals for Model Viewer & gameplay parity.
     */
    spawnAttackImpactFX: (
        scene: THREE.Scene,
        attackType: EnemyAttackType,
        x: number,
        y: number,
        z: number,
        forwardDir: THREE.Vector3,
        radius: number,
        spawnParticle: (x: number, y: number, z: number, type: FXParticleType, count: number, mesh?: THREE.Object3D | null, vel?: THREE.Vector3, color?: number, scale?: number, life?: number, weight?: number) => void,
        spawnDecal?: (x: number, z: number, scale: number, mat?: any, type?: FXDecalType) => void
    ) => {
        if (attackType === EnemyAttackType.SMASH) {
            EnemyAttackHandler.spawnSmashImpactFX(scene, x, y, z, radius, spawnParticle, spawnDecal);
        } else if (attackType === EnemyAttackType.FREEZE_JUMP) {
            EnemyAttackHandler.spawnFreezeJumpLanding(scene, x, y, z, radius, spawnParticle);
        } else if (attackType === EnemyAttackType.SCREECH) {
            spawnParticle(x, y + 0.08, z, FXParticleType.SCREECH_WAVE, 1, undefined, undefined, 0xff22aa, radius, 0.72);
        } else if (attackType === EnemyAttackType.BITE) {
            spawnParticle(x + forwardDir.x * 0.55, y + 1.52, z + forwardDir.z * 0.55, FXParticleType.BLOOD_SPLATTER, 10);
        } else if (attackType === EnemyAttackType.EXPLODE) {
            // Bloater organic burst: visceral blood splatter & crimson shockwave (NO fire/orange explosion!)
            spawnParticle(x, y + 1.0, z, FXParticleType.BLOOD_SPLATTER, 26);
            spawnParticle(x, y + 0.65, z, FXParticleType.BLOOD_SPLATTER, 18);
            spawnParticle(x, y + 0.12, z, FXParticleType.SHOCKWAVE, 1, undefined, undefined, 0x8b1118, radius, 0.45);
        } else if (attackType === EnemyAttackType.HIT) {
            spawnParticle(x + forwardDir.x * 0.9, y + 1.2, z + forwardDir.z * 0.9, FXParticleType.SPARK, 5, undefined, undefined, 0xffaa66, 0.7);
        }
    },

    /**
     * Shared boss passive elemental aura & sparks (1:1 SSoT for Gameplay + Model Viewer!):
     * - Boss 0 (Gårdsherren): swirling frost mist & sparkling ice flakes
     * - Boss 1 (Valvväktaren): pulsing ruby crystal heart & faint eerie mist
     * - Boss 2 (Frekvensen): crackling Tesla arcs between twin antennae + cyan/gold electric sparks & glow
     * - Boss 3 (Metallkrossaren): furnace embers, flames & dark smoke from mouth & smoldering chains
     */
    updateBossAmbientFX: (
        scene: THREE.Scene | null,
        bossId: number | undefined,
        mesh: THREE.Object3D,
        rig: BossRig | null | undefined,
        renderTime: number,
        delta: number,
        spawnParticle?: (x: number, y: number, z: number, type: FXParticleType, count: number, mesh?: THREE.Object3D | null, vel?: THREE.Vector3, color?: number, scale?: number, life?: number, weight?: number) => void,
        isMoving: boolean = false
    ) => {
        if (!rig || bossId === undefined) return;
        const tSec = renderTime * 0.001;
        const scaleY = mesh.scale.y || 1.0;
        const moveMult = isMoving ? 2.4 : 1.0;

        // Pulse elemental emissive glow meshes (eyes, Tesla orbs, ruby heart, furnace core)
        if (rig.glowMeshes && rig.glowMeshes.length > 0) {
            const pulse = bossId === 2
                ? 2.4 + Math.sin(tSec * 22.0) * 0.8 + (Math.random() > 0.82 ? 1.0 : 0)
                : (bossId === 3
                    ? 2.2 + Math.sin(tSec * 8.5) * 0.65
                    : 1.9 + Math.sin(tSec * 5.2) * 0.50);
            for (let i = 0; i < rig.glowMeshes.length; i++) {
                const gm = rig.glowMeshes[i].material as THREE.MeshStandardMaterial;
                if (gm && 'emissiveIntensity' in gm) gm.emissiveIntensity = pulse;
            }
        }

        if (bossId === 0 && spawnParticle) {
            // Gårdsherren (Frost): swirling cold frost mist & glittering ice crystals (boosted when moving!)
            if (Math.random() < Math.min(0.85, delta * 9.5 * moveMult)) {
                const a = Math.random() * Math.PI * 2;
                const r = (0.35 + Math.random() * 0.6) * scaleY;
                spawnParticle(mesh.position.x + Math.cos(a) * r, Math.max(0.15, mesh.position.y - scaleY * 0.72 + Math.random() * 0.5), mesh.position.z + Math.sin(a) * r, FXParticleType.SNOW_PUFF, 1, undefined, undefined, 0xbef2ff, 0.75 + Math.random() * 0.45);
            }
            if (Math.random() < Math.min(0.48, delta * 4.5 * moveMult)) {
                rig.torso.getWorldPosition(_lShPos);
                spawnParticle(_lShPos.x + (Math.random() - 0.5) * 0.75 * scaleY, _lShPos.y + (0.15 + Math.random() * 0.55) * scaleY, _lShPos.z + (Math.random() - 0.5) * 0.75 * scaleY, FXParticleType.GLASS, 1, undefined, undefined, 0xcffafe, 0.55);
            }
        } else if (bossId === 1 && spawnParticle) {
            // Valvväktaren (Smoke): eerie dark violet-charcoal smoke billowing as she stalks & glides!
            if (Math.random() < Math.min(0.85, delta * 8.5 * moveMult)) {
                const a = Math.random() * Math.PI * 2;
                const r = (0.28 + Math.random() * 0.52) * scaleY;
                const smokeCol = Math.random() < 0.6 ? 0x2a1f36 : 0x4b3256;
                spawnParticle(mesh.position.x + Math.cos(a) * r, Math.max(0.22, mesh.position.y - scaleY * 0.45 + Math.random() * 0.85), mesh.position.z + Math.sin(a) * r, FXParticleType.SMOKE, 1, undefined, undefined, smokeCol, 0.95 + Math.random() * 0.55, 1.05);
            }
        } else if (bossId === 2) {
            // Frekvensen (Electricity): crackling electric arcs + bright cyan/gold sparks (intensified when moving!)
            if (scene && rig.antennaTips && Math.random() < Math.min(0.75, delta * 11.0 * moveMult)) {
                rig.antennaTips[0].getWorldPosition(_lShPos);
                rig.antennaTips[1].getWorldPosition(_rShPos);
                WeaponFX.drawArcLightning(scene, _lShPos, _rShPos, false);
                if (Math.random() < 0.45) {
                    rig.rightShoulder.getWorldPosition(_rHandPos);
                    WeaponFX.drawArcLightning(scene, _lShPos, _rHandPos, false);
                }
            }
            if (spawnParticle && Math.random() < Math.min(0.90, delta * 14.0 * moveMult)) {
                const useAnt = rig.antennaTips && Math.random() < 0.5;
                if (useAnt && rig.antennaTips) {
                    rig.antennaTips[Math.random() < 0.5 ? 0 : 1].getWorldPosition(_lHandPos);
                } else {
                    (Math.random() < 0.5 ? rig.leftShoulder : rig.rightShoulder).getWorldPosition(_lHandPos);
                    _lHandPos.y -= 0.25 * scaleY;
                }
                const sparkCol = Math.random() < 0.65 ? 0x88f4ff : 0xffdd66;
                spawnParticle(_lHandPos.x + (Math.random() - 0.5) * 0.4, _lHandPos.y + (Math.random() - 0.5) * 0.4, _lHandPos.z + (Math.random() - 0.5) * 0.4, FXParticleType.SPARK, 1, undefined, undefined, sparkCol, 0.65 + Math.random() * 0.4);
            }
        } else if (bossId === 3 && spawnParticle) {
            // Metallkrossaren (Fire / Ember): rising embers, furnace flames & dark smoke (intensified when moving!)
            if (Math.random() < Math.min(0.88, delta * 12.0 * moveMult)) {
                rig.head.getWorldPosition(_lShPos);
                spawnParticle(_lShPos.x + (Math.random() - 0.5) * 0.55, _lShPos.y + (Math.random() - 0.2) * 0.4, _lShPos.z + (Math.random() - 0.5) * 0.55, FXParticleType.SPARK, 1, undefined, undefined, Math.random() < 0.5 ? 0xff7722 : 0xffbb22, 0.58 + Math.random() * 0.35);
            }
            if (Math.random() < Math.min(0.55, delta * 6.0 * moveMult)) {
                rig.torso.getWorldPosition(_rShPos);
                spawnParticle(_rShPos.x + (Math.random() - 0.5) * 0.6 * scaleY, _rShPos.y + 0.40 * scaleY, _rShPos.z + (Math.random() - 0.5) * 0.5 * scaleY, FXParticleType.SMOKE, 1, undefined, undefined, 0x3a2a24, 0.85 + Math.random() * 0.4);
            }
            if (rig.chains && Math.random() < Math.min(0.75, delta * 9.0 * moveMult)) {
                const ch = rig.chains[Math.random() < 0.5 ? 0 : 1];
                ch.hook.getWorldPosition(_rHandPos);
                spawnParticle(_rHandPos.x, _rHandPos.y + 0.15, _rHandPos.z, FXParticleType.FIRE, 1, undefined, undefined, 0xff5500, 0.58 + Math.random() * 0.35, 0.40);
            }
        }
    },

    /**
     * Roaring fire & molten spark trail along Metallkrossaren's ignited chains during MAGNETIC_CHAIN!
     * Shared 1:1 between Gameplay & Model Viewer.
     */
    spawnFlamingChainFX: (
        rig: BossRig | null | undefined,
        spawnParticle?: (x: number, y: number, z: number, type: FXParticleType, count: number, mesh?: THREE.Object3D | null, vel?: THREE.Vector3, color?: number, scale?: number, life?: number, weight?: number) => void
    ) => {
        if (!rig?.chains || !spawnParticle) return;
        for (let ci = 0; ci < 2; ci++) {
            const ch = rig.chains[ci];
            ch.root.getWorldPosition(_lShPos);
            ch.hook.getWorldPosition(_rHandPos);
            // Ignite along root, midpoint & blazing hook!
            for (let s = 0; s < 3; s++) {
                const t = s === 0 ? 0.25 : (s === 1 ? 0.62 : 1.0);
                const px = _lShPos.x + (_rHandPos.x - _lShPos.x) * t;
                const py = _lShPos.y + (_rHandPos.y - _lShPos.y) * t;
                const pz = _lShPos.z + (_rHandPos.z - _lShPos.z) * t;
                spawnParticle(px, py, pz, FXParticleType.FIRE, 1, undefined, undefined, s === 2 ? 0xffaa22 : 0xff4400, s === 2 ? 1.05 : 0.78, 0.42);
                if (s >= 1) {
                    spawnParticle(px, py, pz, FXParticleType.SPARK, 2, undefined, undefined, 0xff9922, 0.72);
                }
            }
        }
    },

    /**
     * Shared boss charge-phase FX (Frekvensen arm crackles + Metallkrossaren flaming chain ignition).
     */
    updateBossChargeFX: (
        scene: THREE.Scene,
        attackType: EnemyAttackType,
        rig: BossRig | null | undefined,
        spawnParticle?: (x: number, y: number, z: number, type: FXParticleType, count: number, mesh?: THREE.Object3D | null, vel?: THREE.Vector3, color?: number, scale?: number, life?: number) => void
    ) => {
        if (!rig) return;
        if (attackType === EnemyAttackType.ELECTRIC_BEAM) {
            rig.leftShoulder.getWorldPosition(_lShPos);
            rig.rightShoulder.getWorldPosition(_rShPos);
            _lHandPos.copy(_lShPos).add(_v1.set(0.15, -0.35, 0.85));
            _rHandPos.copy(_rShPos).add(_v2.set(-0.15, -0.35, 0.85));
            WeaponFX.drawArmCrackles(scene, _lShPos, _lHandPos, _rShPos, _rHandPos, spawnParticle);
            audioEngine.playSpatialSound(SoundID.BOSS_ELECTRIC_CHARGE, _lShPos, 0.55, 65, 1.0, 0.45);
        } else if (attackType === EnemyAttackType.MAGNETIC_CHAIN && rig.chains && rig.chains.length >= 2) {
            // Metallkrossaren ignites his chains in roaring fire!
            EnemyAttackHandler.spawnFlamingChainFX(rig, spawnParticle);
        }
    },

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

        if (engine.systems.performanceMonitor?.aiLoggingEnabled ?? false) {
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

            case EnemyAttackType.JUMP: {
                // Lock ballistic takeoff -> landing coordinates (clamped to max attack range; NO mid-air homing!)
                const maxJumpRange = att.range || 6.0;
                const jdx = playerPos.x - pos.x;
                const jdz = playerPos.z - pos.z;
                const jDist = Math.hypot(jdx, jdz);
                if (jDist > maxJumpRange + 0.75) {
                    return false; // Player already escaped max jump takeoff distance
                }
                const travelDist = Math.min(jDist, maxJumpRange);
                const nx = jDist > 0.001 ? jdx / jDist : Math.sin(e.mesh.rotation.y);
                const nz = jDist > 0.001 ? jdz / jDist : Math.cos(e.mesh.rotation.y);
                (e as any)._jumpTargetX = pos.x + nx * travelDist;
                (e as any)._jumpTargetZ = pos.z + nz * travelDist;
                (e as any)._jumpTravelDist = travelDist;
                (e as any)._jumpActive = true;
                e.mesh.rotation.y = Math.atan2(nx, nz);

                // Damage and Grapple state transition is verified strictly by actual landing contact in EnemyAI.
                callbacks.playSound(SoundID.ZOMBIE_ATTACK_SMASH);
                return true;
            }

            case EnemyAttackType.EXPLODE:
                if (inRange) callbacks.handlePlayerHit(att.damage, e, DamageType.EXPLOSION, DamageID.EXPLOSION, false, att.effect, att.effectDuration, att.effectDamage, att.type);
                const radius = att.radius || 10.0;
                if (callbacks.spawnParticle) {
                    // Bloater organic burst: visceral blood splatter & crimson shockwave (NO fire/orange explosion!)
                    callbacks.spawnParticle(pos.x, pos.y + 1.0, pos.z, FXParticleType.BLOOD_SPLATTER, 26);
                    callbacks.spawnParticle(pos.x, pos.y + 0.65, pos.z, FXParticleType.BLOOD_SPLATTER, 18);
                    callbacks.spawnParticle(pos.x, pos.y + 0.12, pos.z, FXParticleType.SHOCKWAVE, 1, undefined, undefined, 0x8b1118, radius, 0.45);
                }

                callbacks.playSound(SoundID.ZOMBIE_DEATH_EXPLODE);
                {
                    const dCam = Math.hypot(playerPos.x - pos.x, playerPos.z - pos.z);
                    if (dCam < 38) {
                        WinterEngine.getInstance().camera?.shake(3.2 * (1.0 - dCam / 38));
                    }
                }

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
                        _v1.y = 0;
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

                // Kill the Bloater via handleEnemyHit (while hp > 0 so CombatEngine processes death -> EXPLODED gore burst + immediate model vanish!)
                e.lastDamageType = DamageID.EXPLOSION;
                if (callbacks.handleEnemyHit) {
                    callbacks.handleEnemyHit(e, COMBAT.LETHAL_DAMAGE, DamageType.EXPLOSION, DamageID.EXPLOSION, true);
                } else {
                    e.hp = 0;
                }
                break;

            case EnemyAttackType.SMASH:
                if (inRange) {
                    const hitLanded = callbacks.handlePlayerHit(att.damage, e, DamageType.PHYSICAL, DamageID.PHYSICAL, false, att.effect, att.effectDuration, att.effectDamage, att.type);
                    if (!hitLanded) {
                        triggerParryReaction(e, playerPos, callbacks);
                    }
                }
                EnemyAttackHandler.spawnSmashImpactFX(WinterEngine.getInstance().scene, pos.x, pos.y, pos.z, effectiveRange, callbacks.spawnParticle);
                WinterEngine.getInstance().camera?.shake(2.6);
                callbacks.playSound(SoundID.ZOMBIE_ATTACK_SMASH);
                return true;

            case EnemyAttackType.FREEZE_JUMP:
                // Takeoff whoosh! Massive ice slam & icicle eruption sound triggers on landing in updateContinuousAttack.
                (e as any)._freezeJumpLanded = false;
                audioEngine.playSpatialSound(SoundID.DODGE, pos, 0.72, 65, 0.65);
                return true;

            case EnemyAttackType.SCREECH:
                if (inRange) callbacks.handlePlayerHit(att.damage, e, DamageType.PHYSICAL, DamageID.PHYSICAL, false, att.effect, att.effectDuration, att.effectDamage, att.type);
                (e as any)._screechRingTimer = 0;
                (e as any)._screechRingCount = 1;
                if (callbacks.spawnParticle) {
                    callbacks.spawnParticle(pos.x, 0.08, pos.z, FXParticleType.SCREECH_WAVE, 1, undefined, undefined, 0xff22aa, effectiveRange);
                }
                audioEngine.duckMix(0.55, 0.25, 0.6);
                audioEngine.playSpatialSound(SoundID.BOSS_ATTACK_SCREECH, pos, 0.92, 85);
                WinterEngine.getInstance().camera?.shake(2.2);
                return true;

            case EnemyAttackType.ELECTRIC_BEAM:
                if (inRange) callbacks.handlePlayerHit(att.damage, e, DamageType.ELECTRIC, DamageID.ELECTRIC, false, att.effect, att.effectDuration, att.effectDamage, att.type);
                audioEngine.duckMix(0.60, 0.2, 0.5);
                audioEngine.playSpatialSound(SoundID.BOSS_ATTACK_ELECTRIC_BEAM, pos, 0.90, 85);
                WinterEngine.getInstance().camera?.shake(1.8);
                return true;
            case EnemyAttackType.MAGNETIC_CHAIN:
                if (inRange) callbacks.handlePlayerHit(att.damage, e, DamageType.BURN, DamageID.BURN, false, att.effect ?? StatusEffectID.BURNING, att.effectDuration ?? 4.0, att.effectDamage ?? 5, att.type);
                audioEngine.playSpatialSound(SoundID.BOSS_ATTACK_MAGNETIC_CHAIN, pos, 0.90, 80);
                WinterEngine.getInstance().camera?.shake(1.8);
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
        // Top-down 2D horizontal distance so tall bosses (y = 3.0-3.5m) don't lose attack radius!
        const currentDistSq = dx * dx + dz * dz;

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
                    engine.camera?.shake(4.2);
                    audioEngine.duckMix(0.52, 0.16, 0.5);
                    audioEngine.playSpatialSound(SoundID.BOSS_ATTACK_FREEZE_JUMP, pos, 0.95, 95);

                    if (currentDistSq < (rad * COMBAT.HYSTERESIS) * (rad * COMBAT.HYSTERESIS)) {
                        const hitLanded = callbacks.handlePlayerHit(att.damage, e, DamageType.FROST, DamageID.FROST, false, att.effect ?? StatusEffectID.FREEZING, att.effectDuration ?? 4.0, att.effectDamage, att.type);
                        if (!hitLanded) {
                            triggerParryReaction(e, playerPos, { playSound: () => {}, spawnParticle: callbacks.spawnParticle });
                        }
                    }

                    EnemyAttackHandler.spawnFreezeJumpLanding(engine.scene || null, pos.x, 0.0, pos.z, rad, callbacks.spawnParticle);
                }
                break;
            }

            case EnemyAttackType.SCREECH: {
                // Spawn ~15 violently pulsating sonic rings at ground level throughout the screech!
                const ringTimer = ((e as any)._screechRingTimer || 0) + delta;
                const count = (e as any)._screechRingCount || 0;
                if (ringTimer >= 0.16 && count < 15) {
                    (e as any)._screechRingTimer = 0;
                    (e as any)._screechRingCount = count + 1;
                    const rad = att.radius || 10.0;
                    const col = count % 3 === 0 ? 0xff22aa : (count % 3 === 1 ? 0xff66dd : 0xcc44ff);
                    if (callbacks.spawnParticle) {
                        callbacks.spawnParticle(pos.x, 0.08, pos.z, FXParticleType.SCREECH_WAVE, 1, undefined, undefined, col, rad, 0.72);
                    }
                    WinterEngine.getInstance().camera?.shake(1.1);
                } else {
                    (e as any)._screechRingTimer = ringTimer;
                }
                break;
            }

            case EnemyAttackType.ELECTRIC_BEAM: {
                const engine = WinterEngine.getInstance();
                const scene = engine.scene;
                const invDist = (dist > 0.0001) ? 1.0 / dist : 0.0;
                const fx = invDist > 0 ? dx * invDist : Math.sin(e.mesh.rotation.y);
                const fz = invDist > 0 ? dz * invDist : Math.cos(e.mesh.rotation.y);
                const rx = fz;
                const rz = -fx;

                const rig = e.mesh.userData?.rig as BossRig | undefined;
                if (rig) {
                    rig.leftShoulder.getWorldPosition(_lShPos);
                    rig.rightShoulder.getWorldPosition(_rShPos);
                    _lHandPos.set(_lShPos.x + fx * 1.25 - rx * 0.1, _lShPos.y - 0.05, _lShPos.z + fz * 1.25 - rz * 0.1);
                    _rHandPos.set(_rShPos.x + fx * 1.25 + rx * 0.1, _rShPos.y - 0.05, _rShPos.z + fz * 1.25 + rz * 0.1);
                } else {
                    const handY = pos.y + 1.95;
                    _lShPos.set(pos.x - rx * 0.7, handY, pos.z - rz * 0.7);
                    _rShPos.set(pos.x + rx * 0.7, handY, pos.z + rz * 0.7);
                    _lHandPos.set(pos.x + fx * 0.85 - rx * 0.72, handY, pos.z + fz * 0.85 - rz * 0.72);
                    _rHandPos.set(pos.x + fx * 0.85 + rx * 0.72, handY, pos.z + fz * 0.85 + rz * 0.72);
                }

                const beamLen = dist > 0.1 ? Math.min(r, dist) : r;
                _fwdTmp.set(fx, 0, fz).normalize();

                // Shared 1:1 Frekvensen composite 3D plasma beam + 10 converging arcs + arm crackles!
                const fxTimer = ((e as any)._beamFxTimer || 0) + delta;
                if (fxTimer >= 0.065) {
                    (e as any)._beamFxTimer = 0;
                    if (scene) {
                        WeaponFX.drawArmCrackles(scene, _lShPos, _lHandPos, _rShPos, _rHandPos, callbacks.spawnParticle);
                        WeaponFX.drawCompositeElectricBeam(scene, _lHandPos, _rHandPos, _fwdTmp, beamLen, callbacks.spawnParticle);
                    }
                } else {
                    (e as any)._beamFxTimer = fxTimer;
                }

                if (currentDistSq < rangeSq) {
                    if (callbacks.spawnParticle) {
                        callbacks.spawnParticle(playerPos.x, playerPos.y + 1.0, playerPos.z, FXParticleType.ELECTRIC_FLASH, 2);
                    }
                    callbacks.handlePlayerHit(att.damage * delta, e, DamageType.ELECTRIC, DamageID.ELECTRIC, true, att.effect, att.effectDuration, att.effectDamage, att.type);
                }
                break;
            }

            case EnemyAttackType.MAGNETIC_CHAIN: {
                const engine = WinterEngine.getInstance();
                const rig = e.mesh.userData?.rig as BossRig | undefined;
                const chainFxTimer = ((e as any)._chainFxTimer || 0) + delta;
                if (chainFxTimer >= 0.065) {
                    (e as any)._chainFxTimer = 0;
                    if (engine.scene && rig) {
                        // Metallkrossaren whips his roaring flaming chains 360° around him!
                        EnemyAttackHandler.spawnFlamingChainFX(rig, callbacks.spawnParticle);
                    }
                } else {
                    (e as any)._chainFxTimer = chainFxTimer;
                }

                if (currentDistSq < rangeSq) {
                    if (callbacks.spawnParticle) callbacks.spawnParticle(playerPos.x, playerPos.y + 1.1, playerPos.z, FXParticleType.FIRE, 2, undefined, undefined, 0xff5500, 0.85, 0.4);
                    callbacks.handlePlayerHit(att.damage * delta, e, DamageType.BURN, DamageID.BURN, true, att.effect ?? StatusEffectID.BURNING, att.effectDuration ?? 4.0, att.effectDamage ?? 5, att.type);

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
    }
};
