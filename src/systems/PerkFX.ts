import * as THREE from 'three';
import { GameSessionLogic } from '../game/session/GameSessionLogic';
import { PlayerStatusFlags } from '../types/CareerStats';
import { GEOMETRY, MATERIALS } from '../utils/assets';
import { COLORS } from '../utils/ui/ColorUtils';
import { FXSystem } from './FXSystem';
import { FXParticleType, FXDecalType, ParticleState } from '../types/FXTypes';
import { WeaponFX, WeaponLightType } from './WeaponFX';
import { PERKS, PerkCategory, StatusEffectID } from '../content/perks';
import { PlayerDeathState } from '../entities/player/CombatTypes';
import { audioEngine } from '../utils/audio/AudioEngine';
import { SoundID } from '../utils/audio/AudioTypes';
import { createSlowStarGeometry } from '../core/renderers/ZombieRenderer';

/**
 * PerkFX
 *
 * Single Source of Truth (SSoT) for ALL player buff & debuff 3D visuals AND audio.
 * Called 1:1 by BOTH live gameplay (PlayerManager -> PerkFX.updateFX) and the
 * 3D Model Viewer (ScreenModelViewer -> PerkFX.stepStatusFX) so every visual or audio
 * tweak immediately applies identically everywhere.
 *
 * Zero-GC: uses single mesh visibility toggles, pooled particles, dynamic lights,
 * arc lightning, cached body material tinting (incl. glossy ice shader state),
 * 3D orbiting stun stars, and pre-allocated scratchpads.
 */

export interface PerkFXContext {
    scene: THREE.Scene;
    playerPos: THREE.Vector3;
    playerRotY: number;
    flags: number;
    isMoving: boolean;
    isWading: boolean;
    particlesList: ParticleState[];
    decalList: THREE.Mesh[] | null;
    allowDynamicLights: boolean;
}

let _shieldMesh: THREE.Mesh | null = null;
let _shieldMaterial: THREE.MeshBasicMaterial | null = null;

// Shared 3D golden-yellow orbiting stars above the player's crown when STUNNED (Zero-GC)
let _stunStarGeo: THREE.BufferGeometry | null = null;
let _stunStarMat: THREE.MeshBasicMaterial | null = null;
let _stunStarsMesh: THREE.InstancedMesh | null = null;

// ZERO-GC Activation Transition State
let _prevShield = false;
let _prevAdrenaline = false;
let _prevGibMaster = false;
let _prevQuickFinger = false;

// ZERO-GC Ongoing Status Audio Timers (ms, renderTime-based)
let _nextBurnAudioMs = 0;
let _nextElecAudioMs = 0;
let _nextFreezeAudioMs = 0;
let _nextBleedAudioMs = 0;
let _nextDrownSplashMs = 0;
let _nextDrownCoughMs = 0;
let _nextAdrenalineAudioMs = 0;

// Cached dedicated player body materials for live status emissive / glossy-ice feedback (Zero-GC)
interface CachedMatEntry {
    mat: THREE.MeshStandardMaterial;
    baseColorHex: number;
    baseEmissiveHex: number;
    baseIntensity: number;
    baseRoughness: number;
    baseMetalness: number;
}
const _cachedBodyMats: CachedMatEntry[] = [];
const _traverseStack: THREE.Object3D[] = [];
let _bodyTintActive = false;

// Pre-allocated scratchpads (Zero-GC)
const _velScratch = new THREE.Vector3();
const _arcStart = new THREE.Vector3();
const _arcEnd = new THREE.Vector3();
const _lightPos = new THREE.Vector3();
const _tintColor = new THREE.Color();
const _iceAlbedo = new THREE.Color(0x9be8ff);
const _baseColorTmp = new THREE.Color();
const _fallbackPos = new THREE.Vector3();
const _starMatrix = new THREE.Matrix4();
const _starPos = new THREE.Vector3();
const _starQuat = new THREE.Quaternion();
const _starEuler = new THREE.Euler();
const _starScale = new THREE.Vector3();

const _sessionCtx: PerkFXContext = {
    scene: null as any,
    playerPos: _fallbackPos,
    playerRotY: 0,
    flags: 0,
    isMoving: false,
    isWading: false,
    particlesList: null as any,
    decalList: null,
    allowDynamicLights: true,
};

function resetAudioTimers() {
    _nextBurnAudioMs = 0;
    _nextElecAudioMs = 0;
    _nextFreezeAudioMs = 0;
    _nextBleedAudioMs = 0;
    _nextDrownSplashMs = 0;
    _nextDrownCoughMs = 0;
    _nextAdrenalineAudioMs = 0;
}

function cachePlayerBodyMaterials(playerGroup: THREE.Group) {
    _cachedBodyMats.length = 0;
    _bodyTintActive = false;
    const seen = new Set<THREE.Material>();

    _traverseStack.length = 0;
    _traverseStack.push(playerGroup);

    while (_traverseStack.length > 0) {
        const node = _traverseStack.pop()!;
        if (node === _shieldMesh || node === _stunStarsMesh) continue;
        if (node.name === 'laserSight' || node.name === 'weaponMount' || node.userData?.isWeapon) continue;

        if ((node as THREE.Mesh).isMesh) {
            const mat = (node as THREE.Mesh).material;
            if (mat && !Array.isArray(mat)) {
                const std = mat as THREE.MeshStandardMaterial;
                if (std.isMeshStandardMaterial && std.emissive && !std.userData?.isSharedAsset && !seen.has(std)) {
                    seen.add(std);
                    _cachedBodyMats.push({
                        mat: std,
                        baseColorHex: std.color ? std.color.getHex() : 0xffffff,
                        baseEmissiveHex: std.emissive.getHex(),
                        baseIntensity: std.emissiveIntensity,
                        baseRoughness: std.roughness,
                        baseMetalness: std.metalness
                    });
                }
            }
        }

        const children = node.children;
        for (let i = 0; i < children.length; i++) {
            _traverseStack.push(children[i]);
        }
    }
}

function applyBodyTint(hex: number, intensity: number) {
    _tintColor.setHex(hex);
    for (let i = 0; i < _cachedBodyMats.length; i++) {
        const entry = _cachedBodyMats[i];
        if (entry.mat.color) entry.mat.color.setHex(entry.baseColorHex);
        entry.mat.roughness = entry.baseRoughness;
        entry.mat.metalness = entry.baseMetalness;
        entry.mat.emissive.copy(_tintColor);
        entry.mat.emissiveIntensity = intensity;
    }
    _bodyTintActive = true;
}

/**
 * Shared glossy translucent-looking light-blue ice material finish used 1:1 by BOTH
 * the FREEZING debuff and FROZEN death (gameplay + Model Viewer).
 */
function applyIceBodyStyle(emissiveIntensity: number, iceBlend: number) {
    _tintColor.setHex(0x38bdf8);
    for (let i = 0; i < _cachedBodyMats.length; i++) {
        const entry = _cachedBodyMats[i];
        if (entry.mat.color) {
            _baseColorTmp.setHex(entry.baseColorHex).lerp(_iceAlbedo, iceBlend);
            entry.mat.color.copy(_baseColorTmp);
        }
        entry.mat.emissive.copy(_tintColor);
        entry.mat.emissiveIntensity = emissiveIntensity;
        entry.mat.roughness = 0.10;
        entry.mat.metalness = 0.28;
    }
    _bodyTintActive = true;
}

function clearBodyTint() {
    if (!_bodyTintActive) return;
    for (let i = 0; i < _cachedBodyMats.length; i++) {
        const entry = _cachedBodyMats[i];
        if (entry.mat.color) entry.mat.color.setHex(entry.baseColorHex);
        entry.mat.emissive.setHex(entry.baseEmissiveHex);
        entry.mat.emissiveIntensity = entry.baseIntensity;
        entry.mat.roughness = entry.baseRoughness;
        entry.mat.metalness = entry.baseMetalness;
    }
    _bodyTintActive = false;
}

function ensureStunStars(): THREE.InstancedMesh {
    if (!_stunStarGeo) {
        _stunStarGeo = createSlowStarGeometry();
        _stunStarGeo.userData.isSharedAsset = true;
    }
    if (!_stunStarMat) {
        _stunStarMat = new THREE.MeshBasicMaterial({ color: 0xffdd22, side: THREE.DoubleSide });
        _stunStarMat.userData.isSharedAsset = true;
    }
    const mesh = new THREE.InstancedMesh(_stunStarGeo, _stunStarMat, 3);
    mesh.frustumCulled = false;
    mesh.visible = false;
    mesh.count = 3;
    return mesh;
}

/**
 * Shared Zero-GC orbiting light frost particles in the air around a character.
 * Used 1:1 by BOTH FREEZING debuff and FROZEN death (gameplay + Model Viewer).
 */
function emitOrbitingFrostParticles(
    scene: THREE.Scene,
    particlesList: ParticleState[],
    x: number,
    baseY: number,
    z: number,
    delta: number,
    renderTime: number
) {
    // Gentle circulating icy frost mist around the full height of the character
    if (Math.random() < Math.min(0.92, delta * 26.0)) {
        const angle = renderTime * 0.0038 + Math.random() * Math.PI * 2;
        const rad = 0.42 + Math.random() * 0.48;
        const px = x + Math.cos(angle) * rad;
        const py = baseY + 0.22 + Math.random() * 1.65;
        const pz = z + Math.sin(angle) * rad;
        _velScratch.set(-Math.sin(angle) * 1.15, 0.18 + Math.sin(renderTime * 0.004 + angle) * 0.22, Math.cos(angle) * 1.15);
        FXSystem.spawnParticle(scene, particlesList, px, py, pz, FXParticleType.SNOW_PUFF, 1, null, _velScratch, 0xcff5ff, 0.72 + Math.random() * 0.38, 0.82);
    }
    // Shimmering orbiting ice crystal flecks
    if (Math.random() < Math.min(0.82, delta * 18.0)) {
        const angle = -renderTime * 0.0052 + Math.random() * Math.PI * 2;
        const rad = 0.38 + Math.random() * 0.55;
        const px = x + Math.cos(angle) * rad;
        const py = baseY + 0.30 + Math.random() * 1.60;
        const pz = z + Math.sin(angle) * rad;
        _velScratch.set(-Math.sin(angle) * 1.35, 0.25 + Math.random() * 0.45, Math.cos(angle) * 1.35);
        FXSystem.spawnParticle(scene, particlesList, px, py, pz, FXParticleType.GLASS, 1, null, _velScratch, 0xb8f4ff, 0.85 + Math.random() * 0.35, 0.60);
    }
}

export const PerkFX = {

    init: (playerGroup: THREE.Group) => {
        // Detach any prior shield / stun-star meshes cleanly (safe across re-init / Model Viewer swaps)
        if (_shieldMesh && _shieldMesh.parent) {
            _shieldMesh.parent.remove(_shieldMesh);
        }
        if (_stunStarsMesh) {
            if (_stunStarsMesh.parent) _stunStarsMesh.parent.remove(_stunStarsMesh);
            _stunStarsMesh.dispose();
            _stunStarsMesh = null;
        }

        // --- TAPERED FULL-HEIGHT SHIELD GEOMETRY (height 1.85m, bottom at y=0, fades out cleanly at crown y=1.85) ---
        // Reuse shared material instance across sector transitions so WebGL never recompiles on first buff trigger!
        if (!_shieldMaterial) {
            _shieldMaterial = MATERIALS.perkShield.clone();
            _shieldMaterial.userData.isSharedAsset = true;
        }
        _shieldMaterial.opacity = 0;
        _shieldMesh = new THREE.Mesh(GEOMETRY.perkShield, _shieldMaterial);
        _shieldMesh.position.set(0, 0.925, 0.46);
        _shieldMesh.rotation.set(0, 0, 0);
        _shieldMesh.visible = false;
        playerGroup.add(_shieldMesh);

        // --- 3D ORBITING GOLDEN-YELLOW STUN STARS (local to playerGroup at crown height) ---
        _stunStarsMesh = ensureStunStars();
        playerGroup.add(_stunStarsMesh);

        // Cache dedicated player materials once for Zero-GC debuff/buff/ice glow
        cachePlayerBodyMaterials(playerGroup);

        // Reset transition & audio tracking
        _prevShield = false;
        _prevAdrenaline = false;
        _prevGibMaster = false;
        _prevQuickFinger = false;
        resetAudioTimers();
    },

    /** Resets active visual & audio status overlays on player respawn (keeps cached player materials intact). */
    reset: () => {
        clearBodyTint();
        _prevShield = false;
        _prevAdrenaline = false;
        _prevGibMaster = false;
        _prevQuickFinger = false;
        resetAudioTimers();
        if (_shieldMesh) {
            _shieldMesh.visible = false;
        }
        if (_shieldMaterial) {
            _shieldMaterial.opacity = 0;
        }
        if (_stunStarsMesh) {
            _stunStarsMesh.visible = false;
        }
    },

    /**
     * Temporarily reveals hidden status meshes (shield + stun stars) during sector shader precompilation
     * so the very first Reflex Shield / Stun trigger has zero WebGL pipeline compile stutter.
     */
    setPrecompileVisible: (visible: boolean) => {
        if (_shieldMesh) _shieldMesh.visible = visible;
        if (_shieldMaterial) _shieldMaterial.opacity = visible ? 0.001 : 0;
        if (_stunStarsMesh) _stunStarsMesh.visible = visible;
    },

    /** Releases cached player material & mesh references on sector dispose/exit or Model Viewer teardown. */
    clear: () => {
        clearBodyTint();
        _cachedBodyMats.length = 0;
        if (_shieldMesh && _shieldMesh.parent) {
            _shieldMesh.parent.remove(_shieldMesh);
        }
        if (_stunStarsMesh) {
            if (_stunStarsMesh.parent) _stunStarsMesh.parent.remove(_stunStarsMesh);
            _stunStarsMesh.dispose();
        }
        _shieldMesh = null;
        _stunStarsMesh = null;
        _prevShield = false;
        _prevAdrenaline = false;
        _prevGibMaster = false;
        _prevQuickFinger = false;
        resetAudioTimers();
    },

    /**
     * 1:1 SSoT Frozen Death visual overlay (same glossy light-blue ice material + circulating frost
     * particles as FREEZING debuff). Called by BOTH DeathSystem.ts (gameplay) and ScreenModelViewer.tsx!
     */
    applyFrozenDeathFX: (
        scene: THREE.Scene,
        particlesList: ParticleState[],
        pos: THREE.Vector3,
        delta: number,
        renderTime: number
    ) => {
        const pulse = Math.sin(renderTime * 0.004) * 0.5 + 0.5;
        applyIceBodyStyle(0.48 + pulse * 0.26, 0.72);
        if (scene && particlesList && pos) {
            emitOrbitingFrostParticles(scene, particlesList, pos.x, pos.y, pos.z, delta, renderTime);
        }
        if (_shieldMesh) _shieldMesh.visible = false;
        if (_stunStarsMesh) _stunStarsMesh.visible = false;
    },

    /**
     * 1:1 SSoT Activation Audio for all Buffs, Debuffs & Passives.
     * Called by BOTH PerkSystem.applyPerk() in gameplay and ScreenModelViewer when toggling effects.
     */
    playStatusActivationAudio: (id: StatusEffectID) => {
        const perk = PERKS[id];
        if (!perk) return;

        switch (id) {
            case StatusEffectID.REFLEX_SHIELD:
                audioEngine.playSound(SoundID.BUFF_GAINED, 0.72, 1.0);
                audioEngine.playSound(SoundID.UI_CHIME, 0.65, 1.15);
                return;
            case StatusEffectID.ADRENALINE_PATCH:
                audioEngine.playSound(SoundID.BUFF_GAINED, 0.75, 1.1);
                audioEngine.playSound(SoundID.UI_CHIME, 0.55, 1.0);
                audioEngine.playSound(SoundID.HEARTBEAT, 0.62, 1.28);
                return;
            case StatusEffectID.GIB_MASTER:
                audioEngine.playSound(SoundID.BUFF_GAINED, 0.78, 0.92);
                audioEngine.playSound(SoundID.COMBAT_PARRY, 0.55, 1.22);
                return;
            case StatusEffectID.QUICK_FINGER:
                audioEngine.playSound(SoundID.BUFF_GAINED, 0.72, 1.28);
                audioEngine.playSound(SoundID.DODGE, 0.55, 1.18);
                return;

            case StatusEffectID.BURNING:
                audioEngine.playSound(SoundID.DEBUFF_GAINED, 0.55, 1.0);
                audioEngine.playSound(SoundID.FIRE_IGNITE, 0.78, 1.04);
                return;
            case StatusEffectID.BLEEDING:
                audioEngine.playSound(SoundID.DEBUFF_GAINED, 0.52, 0.95);
                audioEngine.playSound(SoundID.IMPACT_FLESH, 0.72, 0.88);
                return;
            case StatusEffectID.FREEZING:
                audioEngine.playSound(SoundID.DEBUFF_GAINED, 0.52, 1.12);
                audioEngine.playSound(SoundID.ICE_SHATTER_ERUPT, 0.50, 1.38);
                return;
            case StatusEffectID.ELECTRIFIED:
                audioEngine.playSound(SoundID.DEBUFF_GAINED, 0.52, 1.08);
                audioEngine.playSound(SoundID.ARC_CHAIN_ZAP, 0.82, 1.05);
                return;
            case StatusEffectID.STUNNED:
                audioEngine.playSound(SoundID.DEBUFF_GAINED, 0.65, 0.92);
                audioEngine.playSound(SoundID.FLASHBANG_RING, 0.30, 0.88);
                return;
            case StatusEffectID.SLOWED:
                audioEngine.playSound(SoundID.DEBUFF_GAINED, 0.65, 0.78);
                return;
            case StatusEffectID.DISORIENTED:
                audioEngine.playSound(SoundID.DEBUFF_GAINED, 0.62, 1.18);
                audioEngine.playSound(SoundID.FLASHBANG_RING, 0.24, 1.18);
                return;
            case StatusEffectID.DROWNING:
                audioEngine.playSound(SoundID.WATER_SPLASH, 0.75, 1.0);
                audioEngine.playSound(SoundID.VO_PLAYER_COUGH, 0.62, 1.0);
                return;
            default:
                if (perk.category === PerkCategory.BUFF) {
                    audioEngine.playSound(SoundID.BUFF_GAINED, 0.72);
                } else if (perk.category === PerkCategory.DEBUFF) {
                    audioEngine.playSound(SoundID.DEBUFF_GAINED, 0.65);
                } else if (perk.category === PerkCategory.PASSIVE) {
                    audioEngine.playSound(SoundID.PASSIVE_GAINED, 0.72);
                }
        }
    },

    /**
     * Radial activation burst centered on a world position when a perk triggers (Zero-GC).
     */
    triggerActivationBurstAt: (scene: THREE.Scene, particlesList: ParticleState[], playerPos: THREE.Vector3, colorNum: number) => {
        if (!scene || !particlesList || !playerPos) return;
        const sparkCount = 32;
        const speed = 8.0;
        const baseY = playerPos.y;
        for (let i = 0; i < sparkCount; i++) {
            const angle = (i / sparkCount) * Math.PI * 2;
            _velScratch.set(Math.cos(angle) * speed, 0.5 + Math.random() * 2.5, Math.sin(angle) * speed);
            FXSystem.spawnParticle(scene, particlesList, playerPos.x, baseY + 0.3, playerPos.z, FXParticleType.SPARK, 1, null, _velScratch, colorNum, 1.3, 0.45);
        }
    },

    triggerActivationBurst: (session: GameSessionLogic, colorNum: number, _particleType: FXParticleType) => {
        const playerPos = session.state.player.position;
        if (!playerPos) return;
        PerkFX.triggerActivationBurstAt(session.engine.scene, session.state.combat.particles, playerPos, colorNum);
    },

    /**
     * 1:1 SSoT per-frame Status Visuals + Ongoing Status Audio.
     * Driven directly by BOTH live gameplay (updateFX) and the 3D Model Viewer.
     */
    stepStatusFX: (ctx: PerkFXContext, delta: number, renderTime: number) => {
        if (!_shieldMesh || !_shieldMaterial) return;

        const flags = ctx.flags;
        const isDead = (flags & PlayerStatusFlags.DEAD) !== 0;

        const hasShield = (flags & PlayerStatusFlags.REFLEX_SHIELD) !== 0;
        const hasAdrenaline = (flags & PlayerStatusFlags.ADRENALINE_PATCH) !== 0;
        const hasGibMaster = (flags & PlayerStatusFlags.GIB_MASTER) !== 0;
        const hasQuickFinger = (flags & PlayerStatusFlags.QUICK_FINGER) !== 0;
        const hasAnyBuff = hasShield || hasAdrenaline || hasGibMaster || hasQuickFinger;

        const hasBleeding = (flags & PlayerStatusFlags.BLEEDING) !== 0;
        const hasBurning = (flags & PlayerStatusFlags.BURNING) !== 0;
        const hasFreezing = (flags & PlayerStatusFlags.FREEZING) !== 0;
        const hasElectrified = (flags & PlayerStatusFlags.ELECTRIFIED) !== 0;
        const hasStunned = (flags & PlayerStatusFlags.STUNNED) !== 0;
        const hasSlowed = (flags & PlayerStatusFlags.SLOWED) !== 0;
        const hasDisoriented = (flags & PlayerStatusFlags.DISORIENTED) !== 0;
        const hasDrowning = (flags & PlayerStatusFlags.DROWNING) !== 0;

        const playerPos = ctx.playerPos;
        const scene = ctx.scene;
        const particlesList = ctx.particlesList;
        const decalList = ctx.decalList;
        const baseY = playerPos ? playerPos.y : 0;

        // Active shield/buff color (shared between shield mesh, body tint & side-flank glowing particles!)
        const activeShieldColor = hasShield
            ? COLORS.YELLOW.num
            : (hasGibMaster ? COLORS.PURPLE.num : (hasAdrenaline ? COLORS.GREEN.num : 0x38bdf8));

        // --- BODY MATERIAL STATUS TINT (Priority: Electrified > Burning > Freezing (glossy ice!) > Bleeding > Any Buff Shield) ---
        if (!isDead) {
            if (hasElectrified) {
                const pulse = Math.sin(renderTime * 0.045) * 0.5 + 0.5;
                applyBodyTint(0x22eeff, 0.45 + pulse * 1.15);
            } else if (hasBurning) {
                const pulse = Math.sin(renderTime * 0.022) * 0.5 + 0.5;
                applyBodyTint(0xff5500, 0.40 + pulse * 0.65);
            } else if (hasFreezing) {
                const pulse = Math.sin(renderTime * 0.008) * 0.5 + 0.5;
                applyIceBodyStyle(0.42 + pulse * 0.34, 0.64);
            } else if (hasBleeding) {
                const pulse = Math.sin(renderTime * 0.012) * 0.5 + 0.5;
                applyBodyTint(0xaa0014, 0.22 + pulse * 0.32);
            } else if (hasAnyBuff) {
                // Every active buff shield tints the player model with its shield color (just like Quick Finger!)
                const pulse = Math.sin(renderTime * 0.018) * 0.5 + 0.5;
                applyBodyTint(activeShieldColor, 0.22 + pulse * 0.26);
            } else {
                clearBodyTint();
            }
        } else {
            clearBodyTint();
        }

        // --- 3D ORBITING YELLOW STARS AT CROWN HEIGHT FOR STUNNED DEBUFF ---
        if (_stunStarsMesh) {
            if (!isDead && hasStunned) {
                _stunStarsMesh.visible = true;
                const tSec = renderTime * 0.001;
                const orbitR = 0.36;
                const crownY = 2.14;
                _starScale.set(0.62, 0.62, 0.62);
                for (let k = 0; k < 3; k++) {
                    const angle = tSec * 4.6 + (k * 2.0943951);
                    _starPos.set(
                        Math.cos(angle) * orbitR,
                        crownY + Math.sin(tSec * 6.5 + k * 2.1) * 0.045,
                        Math.sin(angle) * orbitR
                    );
                    _starEuler.set(0.55, angle + tSec * 3.0, Math.sin(tSec * 5.0 + k) * 0.22);
                    _starQuat.setFromEuler(_starEuler);
                    _starMatrix.compose(_starPos, _starQuat, _starScale);
                    _stunStarsMesh.setMatrixAt(k, _starMatrix);
                }
                _stunStarsMesh.instanceMatrix.needsUpdate = true;
            } else {
                _stunStarsMesh.visible = false;
            }
        }

        if (playerPos && scene && particlesList && !isDead) {
            const rightX = Math.cos(ctx.playerRotY);
            const rightZ = -Math.sin(ctx.playerRotY);

            // --- 1. BURNING (Volumetric flames across whole body + rising smoke + embers + warm orange light + crackle SFX) ---
            if (hasBurning) {
                if (Math.random() < Math.min(0.95, delta * 38.0)) {
                    const px = playerPos.x + (Math.random() - 0.5) * 0.65;
                    const py = baseY + 0.35 + Math.random() * 1.45;
                    const pz = playerPos.z + (Math.random() - 0.5) * 0.65;
                    FXSystem.spawnParticle(scene, particlesList, px, py, pz, FXParticleType.FIRE, 1, null, undefined, undefined, 0.72 + Math.random() * 0.48, 0.55);
                }
                if (Math.random() < Math.min(0.65, delta * 14.0)) {
                    const px = playerPos.x + (Math.random() - 0.5) * 0.45;
                    const pz = playerPos.z + (Math.random() - 0.5) * 0.45;
                    FXSystem.spawnParticle(scene, particlesList, px, baseY + 1.55, pz, FXParticleType.SMOKE, 1, null, undefined, undefined, 0.85 + Math.random() * 0.45);
                }
                if (Math.random() < Math.min(0.75, delta * 18.0)) {
                    const px = playerPos.x + (Math.random() - 0.5) * 0.6;
                    const pz = playerPos.z + (Math.random() - 0.5) * 0.6;
                    FXSystem.spawnParticle(scene, particlesList, px, baseY + 0.8 + Math.random() * 0.9, pz, FXParticleType.SPARK, 1, null, undefined, 0xffaa22, 0.75);
                }
                if (ctx.allowDynamicLights && Math.random() < Math.min(0.35, delta * 12.0)) {
                    _lightPos.set(playerPos.x, baseY + 1.4, playerPos.z);
                    WeaponFX.spawnDynamicLight(scene, _lightPos, COLORS.FIRE_ORANGE.num, 7.5 + Math.random() * 3.0, 9.0, 0.16, WeaponLightType.FIRE);
                }
                if (_nextBurnAudioMs === 0) {
                    _nextBurnAudioMs = renderTime + 620;
                } else if (renderTime >= _nextBurnAudioMs) {
                    _nextBurnAudioMs = renderTime + 640 + Math.random() * 260;
                    audioEngine.playSound(SoundID.FIRE_IGNITE, 0.34, 1.12 + Math.random() * 0.28);
                }
            } else {
                _nextBurnAudioMs = 0;
            }

            // --- 2. BLEEDING (Fine realistic 3D blood droplets + crimson ground drops + rhythmic heartbeat) ---
            if (hasBleeding) {
                if (Math.random() < Math.min(0.85, delta * 24.0)) {
                    const px = playerPos.x + (Math.random() - 0.5) * 0.35;
                    const py = baseY + 0.85 + Math.random() * 0.70;
                    const pz = playerPos.z + (Math.random() - 0.5) * 0.35;
                    const speed = 1.6 + Math.random() * 2.6;
                    const angle = Math.random() * Math.PI * 2;
                    _velScratch.set(Math.cos(angle) * speed, 1.2 + Math.random() * 2.4, Math.sin(angle) * speed);
                    FXSystem.spawnParticle(scene, particlesList, px, py, pz, FXParticleType.BLOOD_SPLATTER, 2, null, _velScratch, undefined, 0.60 + Math.random() * 0.45, 0.78);
                }
                if (decalList && Math.random() < Math.min(0.25, delta * 3.8)) {
                    FXSystem.spawnDecal(
                        scene,
                        decalList,
                        playerPos.x + (Math.random() - 0.5) * 0.8,
                        playerPos.z + (Math.random() - 0.5) * 0.8,
                        0.45 + Math.random() * 0.35,
                        MATERIALS.bloodDecal,
                        FXDecalType.BLOOD
                    );
                }
                if (_nextBleedAudioMs === 0) {
                    _nextBleedAudioMs = renderTime + 950;
                } else if (renderTime >= _nextBleedAudioMs) {
                    _nextBleedAudioMs = renderTime + 1150;
                    audioEngine.playSound(SoundID.HEARTBEAT, 0.36, 0.94);
                }
            } else {
                _nextBleedAudioMs = 0;
            }

            // --- 3. FREEZING (Shared circulating light frost particles + glossy ice body + cold blue light + crystalline audio) ---
            if (hasFreezing) {
                emitOrbitingFrostParticles(scene, particlesList, playerPos.x, baseY, playerPos.z, delta, renderTime);
                if (ctx.allowDynamicLights && Math.random() < Math.min(0.25, delta * 8.0)) {
                    _lightPos.set(playerPos.x, baseY + 1.3, playerPos.z);
                    WeaponFX.spawnDynamicLight(scene, _lightPos, 0x38bdf8, 5.5, 7.5, 0.18, WeaponLightType.ELECTRIC);
                }
                if (_nextFreezeAudioMs === 0) {
                    _nextFreezeAudioMs = renderTime + 950;
                } else if (renderTime >= _nextFreezeAudioMs) {
                    _nextFreezeAudioMs = renderTime + 1050 + Math.random() * 300;
                    audioEngine.playSound(SoundID.ICE_SHATTER_ERUPT, 0.22, 1.48 + Math.random() * 0.22);
                }
            } else {
                _nextFreezeAudioMs = 0;
            }

            // --- 4. ELECTRIFIED (Crackling cyan-white arcs across body + sparks + flash light + electric crackle SFX) ---
            if (hasElectrified) {
                if (Math.random() < Math.min(0.95, delta * 30.0)) {
                    const a1 = Math.random() * Math.PI * 2;
                    const a2 = a1 + 1.2 + Math.random() * 2.5;
                    _arcStart.set(
                        playerPos.x + Math.cos(a1) * 0.45,
                        baseY + 0.2 + Math.random() * 1.5,
                        playerPos.z + Math.sin(a1) * 0.45
                    );
                    _arcEnd.set(
                        playerPos.x + Math.cos(a2) * 0.55,
                        baseY + 0.35 + Math.random() * 1.65,
                        playerPos.z + Math.sin(a2) * 0.55
                    );
                    WeaponFX.drawArcLightning(scene, _arcStart, _arcEnd, false);
                }
                if (Math.random() < Math.min(0.95, delta * 32.0)) {
                    const px = playerPos.x + (Math.random() - 0.5) * 0.7;
                    const py = baseY + 0.35 + Math.random() * 1.55;
                    const pz = playerPos.z + (Math.random() - 0.5) * 0.7;
                    const speed = 3.5 + Math.random() * 4.5;
                    const angle = Math.random() * Math.PI * 2;
                    _velScratch.set(Math.cos(angle) * speed, 1.2 + Math.random() * 3.5, Math.sin(angle) * speed);
                    const col = Math.random() > 0.35 ? 0x44eeff : 0xffffff;
                    FXSystem.spawnParticle(scene, particlesList, px, py, pz, FXParticleType.SPARK, 1, null, _velScratch, col, 1.15 + Math.random() * 0.45, 0.32);
                }
                if (ctx.allowDynamicLights && Math.random() < Math.min(0.4, delta * 14.0)) {
                    _lightPos.set(playerPos.x, baseY + 1.4, playerPos.z);
                    WeaponFX.spawnDynamicLight(scene, _lightPos, COLORS.ELECTRIC_FLASH.num, 10.0 + Math.random() * 4.0, 10.0, 0.12, WeaponLightType.ELECTRIC);
                }
                if (_nextElecAudioMs === 0) {
                    _nextElecAudioMs = renderTime + 420;
                } else if (renderTime >= _nextElecAudioMs) {
                    _nextElecAudioMs = renderTime + 420 + Math.random() * 260;
                    audioEngine.playSound(SoundID.ARC_CHAIN_ZAP, 0.42, 0.92 + Math.random() * 0.28);
                }
            } else {
                _nextElecAudioMs = 0;
            }

            // --- 5. STUNNED (3D golden stars handled by _stunStarsMesh above + subtle shimmer sparks at crown) ---
            if (hasStunned && Math.random() < Math.min(0.45, delta * 10.0)) {
                const angle = renderTime * 0.011 + Math.random() * Math.PI * 2;
                const px = playerPos.x + Math.cos(angle) * 0.38;
                const py = baseY + 2.14 + (Math.random() - 0.5) * 0.08;
                const pz = playerPos.z + Math.sin(angle) * 0.38;
                _velScratch.set(-Math.sin(angle) * 0.9, 0.15, Math.cos(angle) * 0.9);
                FXSystem.spawnParticle(scene, particlesList, px, py, pz, FXParticleType.SPARK, 1, null, _velScratch, 0xffee66, 0.65, 0.26);
            }

            // --- 6. SLOWED (Two separate orbiting particle rings around LEFT & RIGHT ankles — same style as Disoriented!) ---
            if (hasSlowed && Math.random() < Math.min(0.95, delta * 36.0)) {
                const ankleSep = 0.20;
                const ringRad = 0.21;
                for (let side = -1; side <= 1; side += 2) {
                    const cx = playerPos.x + rightX * (side * ankleSep);
                    const cz = playerPos.z + rightZ * (side * ankleSep);
                    const angle = (renderTime * 0.011 * side) + (side > 0 ? 0 : Math.PI) + Math.random() * 1.4;
                    const px = cx + Math.cos(angle) * ringRad;
                    const py = baseY + 0.16 + Math.sin(renderTime * 0.014 + angle) * 0.06;
                    const pz = cz + Math.sin(angle) * ringRad;
                    _velScratch.set(-Math.sin(angle) * 1.35 * side, 0.18, Math.cos(angle) * 1.35 * side);
                    const col = Math.random() > 0.4 ? 0x94a3b8 : 0xcbd5e1;
                    FXSystem.spawnParticle(scene, particlesList, px, py, pz, FXParticleType.SPARK, 1, null, _velScratch, col, 0.95, 0.36);
                }
            }

            // --- 7. DISORIENTED (Dense multi-orbit violet-magenta particles circling head AND bobbing up & down!) ---
            if (hasDisoriented && Math.random() < Math.min(0.98, delta * 46.0)) {
                const rad = 0.52;
                for (let k = 0; k < 3; k++) {
                    const phaseOffset = k * 2.0943951;
                    const angle = -renderTime * 0.011 + phaseOffset + Math.random() * 0.45;
                    const bobY = Math.sin(renderTime * 0.015 + phaseOffset * 1.5) * 0.28;
                    const px = playerPos.x + Math.cos(angle) * rad;
                    const py = baseY + 1.84 + bobY;
                    const pz = playerPos.z + Math.sin(angle) * rad;
                    const velY = Math.cos(renderTime * 0.015 + phaseOffset * 1.5) * 1.25;
                    _velScratch.set(-Math.sin(angle) * 1.9, velY, Math.cos(angle) * 1.9);
                    const col = k === 1 ? 0xff66ff : 0xdd44ff;
                    FXSystem.spawnParticle(scene, particlesList, px, py, pz, FXParticleType.SPARK, 1, null, _velScratch, col, 1.05, 0.40);
                }
            }

            // --- 8. WADING & DROWNING SPLASHES (Water splatters, air bubbles & frantic audio) ---
            const wading = ctx.isWading || hasDrowning;
            if (wading && Math.random() < Math.min(0.7, delta * 16.0)) {
                const px = playerPos.x;
                const py = baseY + (hasDrowning ? 1.15 : 0.15);
                const pz = playerPos.z;
                const speed = 1.8 + Math.random() * 2.4;
                const angle = Math.random() * Math.PI * 2;
                _velScratch.set(Math.cos(angle) * speed, 1.5 + Math.random() * 2.8, Math.sin(angle) * speed);
                FXSystem.spawnParticle(scene, particlesList, px, py, pz, FXParticleType.SPLASH, 3, null, _velScratch, undefined, 2.0, 0.85);
            }
            if (hasDrowning) {
                if (_nextDrownSplashMs === 0) {
                    _nextDrownSplashMs = renderTime + 750;
                    _nextDrownCoughMs = renderTime + 1900;
                } else {
                    if (renderTime >= _nextDrownSplashMs) {
                        _nextDrownSplashMs = renderTime + 780 + Math.random() * 240;
                        audioEngine.playSound(SoundID.WATER_SPLASH, 0.44, 0.9 + Math.random() * 0.25);
                    }
                    if (renderTime >= _nextDrownCoughMs) {
                        _nextDrownCoughMs = renderTime + 2400 + Math.random() * 500;
                        audioEngine.playSound(SoundID.VO_PLAYER_COUGH, 0.48, 0.95 + Math.random() * 0.12);
                    }
                }
            } else {
                _nextDrownSplashMs = 0;
                _nextDrownCoughMs = 0;
            }

            // --- 9. ENHANCED BUFFS: GLOWING LEFT & RIGHT FLANK PARTICLES IN SHIELD COLOR + VORTEX ---
            if (hasAnyBuff) {
                // Symmetrical glowing particles emitted from LEFT & RIGHT flanks in the active shield's exact color!
                if (Math.random() < Math.min(0.95, delta * 34.0)) {
                    for (let side = -1; side <= 1; side += 2) {
                        const flankDist = 0.56 + Math.random() * 0.22;
                        const px = playerPos.x + rightX * (side * flankDist) + (Math.random() - 0.5) * 0.16;
                        const py = baseY + 0.20 + Math.random() * 1.45;
                        const pz = playerPos.z + rightZ * (side * flankDist) + (Math.random() - 0.5) * 0.16;
                        _velScratch.set(
                            rightX * (side * (0.65 + Math.random() * 0.85)),
                            1.15 + Math.random() * 1.45,
                            rightZ * (side * (0.65 + Math.random() * 0.85))
                        );
                        FXSystem.spawnParticle(
                            scene,
                            particlesList,
                            px, py, pz,
                            FXParticleType.SPARK,
                            1,
                            null,
                            _velScratch,
                            activeShieldColor,
                            1.15 + Math.random() * 0.45,
                            0.55
                        );
                    }
                }

                // Swirling energy wisps in the same shield color
                const spawnCount = 2;
                for (let k = 0; k < spawnCount; k++) {
                    const t = renderTime * 0.008 + (k * Math.PI);
                    const radius = 0.72;
                    const px = playerPos.x + Math.cos(t) * radius;
                    const py = baseY + 0.25 + (Math.sin(renderTime * 0.004 + k) * 0.5 + 0.5) * 1.55;
                    const pz = playerPos.z + Math.sin(t) * radius;

                    _velScratch.set(-Math.sin(t) * 3.0, 1.1, Math.cos(t) * 3.0);

                    FXSystem.spawnParticle(
                        scene,
                        particlesList,
                        px, py, pz,
                        FXParticleType.ENEMY_EFFECT_STUN,
                        1,
                        null,
                        _velScratch,
                        activeShieldColor,
                        1.5,
                        1.0
                    );
                }

                if (ctx.isMoving && Math.random() < 0.25) {
                    const playerRotY = ctx.playerRotY;
                    _velScratch.set((Math.random() - 0.5) * 0.4, 0.15, (Math.random() - 0.5) * 0.4);
                    FXSystem.spawnParticle(
                        scene,
                        particlesList,
                        playerPos.x - Math.cos(playerRotY) * 0.4,
                        baseY + 0.1,
                        playerPos.z + Math.sin(playerRotY) * 0.4,
                        FXParticleType.SMOKE,
                        2,
                        null,
                        _velScratch,
                        0xbbbbbb,
                        2.2,
                        0.9
                    );
                }

                if (hasAdrenaline) {
                    if (_nextAdrenalineAudioMs === 0) {
                        _nextAdrenalineAudioMs = renderTime + 560;
                    } else if (renderTime >= _nextAdrenalineAudioMs) {
                        _nextAdrenalineAudioMs = renderTime + 560;
                        audioEngine.playSound(SoundID.HEARTBEAT, 0.28, 1.35);
                    }
                } else {
                    _nextAdrenalineAudioMs = 0;
                }
            } else {
                _nextAdrenalineAudioMs = 0;
            }
        } else {
            resetAudioTimers();
        }

        // --- TRANSITION BURSTS DETECT ---
        if (!isDead && scene && particlesList && playerPos) {
            if (hasShield && !_prevShield) {
                PerkFX.triggerActivationBurstAt(scene, particlesList, playerPos, COLORS.YELLOW.num);
            }
            if (hasAdrenaline && !_prevAdrenaline) {
                PerkFX.triggerActivationBurstAt(scene, particlesList, playerPos, COLORS.GREEN.num);
            }
            if (hasGibMaster && !_prevGibMaster) {
                PerkFX.triggerActivationBurstAt(scene, particlesList, playerPos, COLORS.PURPLE.num);
            }
            if (hasQuickFinger && !_prevQuickFinger) {
                PerkFX.triggerActivationBurstAt(scene, particlesList, playerPos, 0x38bdf8);
            }
        }

        _prevShield = hasShield && !isDead;
        _prevAdrenaline = hasAdrenaline && !isDead;
        _prevGibMaster = hasGibMaster && !isDead;
        _prevQuickFinger = hasQuickFinger && !isDead;

        if (!isDead && hasAnyBuff) {
            if (!_shieldMesh.visible) {
                _shieldMesh.visible = true;
                _shieldMaterial.opacity = 0; // Fade in
            }

            _shieldMaterial.color.setHex(activeShieldColor);
            const targetOpacity = hasShield
                ? 0.56 + Math.sin(renderTime * 0.01) * 0.12
                : (hasGibMaster ? 0.62 + Math.sin(renderTime * 0.02) * 0.14 : 0.48 + Math.sin(renderTime * 0.014) * 0.10);
            _shieldMaterial.opacity = THREE.MathUtils.lerp(_shieldMaterial.opacity, targetOpacity, Math.min(1.0, 10 * delta));

            // Subtle radial scale pulse (keeps height locked flush with player crown!)
            const pulse = 1.0 + Math.sin(renderTime * 0.015) * 0.025;
            _shieldMesh.scale.set(pulse, 1.0, pulse);
        } else {
            if (_shieldMesh.visible) {
                _shieldMaterial.opacity = THREE.MathUtils.lerp(_shieldMaterial.opacity, 0, Math.min(1.0, 15 * delta));
                if (_shieldMaterial.opacity < 0.01) {
                    _shieldMesh.visible = false;
                }
            }
        }
    },

    updateFX: (session: GameSessionLogic, delta: number, _simTime: number, renderTime: number) => {
        const state = session.state;
        if (!state || !_shieldMesh || !_shieldMaterial) return;

        // Preserve glossy frozen ice body & circulating frost particles when dead by freezing
        if ((state.combat.statusFlags & PlayerStatusFlags.DEAD) !== 0 && state.player.deathState === PlayerDeathState.FREEZED) {
            PerkFX.applyFrozenDeathFX(session.engine.scene, state.combat.particles, state.player.position || _fallbackPos, delta, renderTime);
            return;
        }

        _sessionCtx.scene = session.engine.scene;
        _sessionCtx.playerPos = state.player.position || _fallbackPos;
        _sessionCtx.playerRotY = _shieldMesh.parent ? _shieldMesh.parent.rotation.y : 0;
        _sessionCtx.flags = state.combat.statusFlags;
        _sessionCtx.isMoving = !!state.player.isMoving;
        _sessionCtx.isWading = !!state.player.isWading;
        _sessionCtx.particlesList = state.combat.particles;
        _sessionCtx.decalList = state.world.bloodDecals;
        _sessionCtx.allowDynamicLights = true;

        PerkFX.stepStatusFX(_sessionCtx, delta, renderTime);
    }
};
