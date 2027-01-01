import * as THREE from 'three';
import { EnemyFlags } from './EnemyBase';
import { FXParticleType } from '../../types/FXTypes';
import { WeaponFX } from '../../systems/WeaponFX';
import { audioEngine } from '../../utils/audio/AudioEngine';
import { SoundID } from '../../utils/audio/AudioTypes';
import { ENEMY_COLORS } from '../../utils/ui/ColorUtils';

/**
 * EnemyStatusFX
 *
 * Single Source of Truth (SSoT) for live enemy & boss debuff visuals, orbiting 3D SLOWED stars,
 * material status tinting, and status audio.
 *
 * Used 1:1 by BOTH live gameplay (EnemyAI.ts + ZombieRenderer.ts) and the 3D Model Viewer
 * (ScreenModelViewer.tsx), so any visual or audio tuning here immediately updates both!
 *
 * 100% Zero-GC.
 */

export interface EnemyStatusFXContext {
    scene: THREE.Scene;
    x: number;
    feetY: number;
    z: number;
    height: number;
    scale: number;
    isBoss: boolean;
    flags: number;
    spawnParticle: (
        x: number, y: number, z: number,
        type: FXParticleType, count: number,
        mesh?: THREE.Object3D | null, vel?: THREE.Vector3,
        color?: number, scale?: number, life?: number, weight?: number
    ) => void;
    /** True in Model Viewer and for enemies within audible range in gameplay. */
    playAudio: boolean;
    /** True in live gameplay for 2D XZ spatial attenuation; false in Model Viewer for direct center playback. */
    spatialAudio?: boolean;
}

// --- ZERO-GC SCRATCHPADS ---
const _vel = new THREE.Vector3();
const _arcStart = new THREE.Vector3();
const _arcEnd = new THREE.Vector3();
const _soundPos = new THREE.Vector3();
const _starMatrix = new THREE.Matrix4();
const _starPos = new THREE.Vector3();
const _starQuat = new THREE.Quaternion();
const _starEuler = new THREE.Euler();
const _starScale = new THREE.Vector3();
const _tintColor = new THREE.Color();
const _traverseStack: THREE.Object3D[] = [];

// Cached boss material emissive entries stored per-root on userData._debuffMats
// so multi-boss Playground hordes and single-boss / Model Viewer work with ZERO thrashing!
interface BossMatEntry {
    mat: THREE.MeshStandardMaterial;
    baseHex: number;
    baseIntensity: number;
}

// Zero-GC periodic audio timers (ms, renderTime-based)
let _nextBurnAudioMs = 0;
let _nextElecAudioMs = 0;
let _nextDrownAudioMs = 0;

function getOrCacheBossMaterials(root: THREE.Object3D): BossMatEntry[] {
    let entries = root.userData._debuffMats as BossMatEntry[] | undefined;
    if (entries) return entries;

    entries = [];
    const seen = new Set<THREE.Material>();
    _traverseStack.length = 0;
    _traverseStack.push(root);

    while (_traverseStack.length > 0) {
        const node = _traverseStack.pop()!;
        if ((node as THREE.Mesh).isMesh) {
            const mat = (node as THREE.Mesh).material;
            if (mat && !Array.isArray(mat)) {
                const std = mat as THREE.MeshStandardMaterial;
                if (std.isMeshStandardMaterial && std.emissive && !std.userData?.isSharedAsset && !seen.has(std)) {
                    seen.add(std);
                    entries.push({
                        mat: std,
                        baseHex: std.emissive.getHex(),
                        baseIntensity: std.emissiveIntensity
                    });
                }
            }
        }
        const ch = node.children;
        for (let i = 0; i < ch.length; i++) _traverseStack.push(ch[i]);
    }

    root.userData._debuffMats = entries;
    root.userData._debuffTintActive = false;
    return entries;
}

function emitStatusSound(id: SoundID, volume: number, rate: number, pos?: THREE.Vector3) {
    if (pos) {
        audioEngine.playSpatialSound(id, pos, volume, 32.0, rate);
    } else {
        audioEngine.playSound(id, volume, rate);
    }
}

export const EnemyStatusFX = {

    /** Resets periodic status audio timers (call on Model Viewer switch / sector clear). */
    resetAudioTimers: () => {
        _nextBurnAudioMs = 0;
        _nextElecAudioMs = 0;
        _nextDrownAudioMs = 0;
    },

    /**
     * 1:1 SSoT activation audio when a debuff is applied to a zombie or boss.
     */
    playDebuffAudio: (flag: number, pos?: THREE.Vector3) => {
        if ((flag & EnemyFlags.BURNING) !== 0) {
            emitStatusSound(SoundID.FIRE_IGNITE, 0.72, 1.0, pos);
        } else if ((flag & EnemyFlags.ELECTROCUTED) !== 0) {
            emitStatusSound(SoundID.ARC_CHAIN_ZAP, 0.78, 1.05, pos);
        } else if ((flag & EnemyFlags.STUNNED) !== 0) {
            emitStatusSound(SoundID.IMPACT_FLESH, 0.55, 0.78, pos);
            emitStatusSound(SoundID.DEBUFF_GAINED, 0.55, 0.92, pos);
        } else if ((flag & EnemyFlags.SLOWED) !== 0) {
            emitStatusSound(SoundID.DEBUFF_GAINED, 0.58, 0.78, pos);
        } else if ((flag & EnemyFlags.BLINDED) !== 0) {
            emitStatusSound(SoundID.FLASHBANG_RING, 0.30, 1.12, pos);
        } else if ((flag & EnemyFlags.DROWNING) !== 0) {
            emitStatusSound(SoundID.WATER_SPLASH, 0.74, 1.0, pos);
            emitStatusSound(SoundID.ZOMBIE_DEATH_DROWN, 0.45, 1.14, pos);
        }
    },

    /**
     * 1:1 SSoT per-frame debuff visuals + periodic spatial audio for Zombies & Bosses.
     * Shared identically by live gameplay (EnemyAI.ts) and Model Viewer (ScreenModelViewer.tsx).
     */
    stepVisuals: (ctx: EnemyStatusFXContext, delta: number, renderTime: number) => {
        const flags = ctx.flags;
        if (flags === 0) return;

        const { scene, x, feetY, z, height, scale, isBoss, spawnParticle, playAudio, spatialAudio } = ctx;
        const spread = (isBoss ? 0.52 : 0.34) * Math.max(0.85, scale);
        const pScale = isBoss ? 1.35 : Math.max(0.8, Math.min(1.4, scale));
        const audioPos = (playAudio && spatialAudio) ? _soundPos.set(x, feetY + height * 0.5, z) : undefined;

        // --- 1. BURNING (Volumetric flames engulfing body + rising smoke + sparks + crackle SFX) ---
        if ((flags & EnemyFlags.BURNING) !== 0) {
            const fireChance = Math.min(0.95, delta * (isBoss ? 34.0 : 22.0));
            if (Math.random() < fireChance) {
                const px = x + (Math.random() - 0.5) * spread * 2.0;
                const py = feetY + height * (0.18 + Math.random() * 0.68);
                const pz = z + (Math.random() - 0.5) * spread * 2.0;
                spawnParticle(px, py, pz, FXParticleType.FIRE, 1, null, undefined, undefined, (0.65 + Math.random() * 0.45) * pScale, 0.52);
            }
            if (Math.random() < Math.min(0.65, delta * (isBoss ? 14.0 : 8.5))) {
                const px = x + (Math.random() - 0.5) * spread * 1.4;
                const pz = z + (Math.random() - 0.5) * spread * 1.4;
                spawnParticle(px, feetY + height * 0.85, pz, FXParticleType.SMOKE, 1, null, undefined, undefined, (0.8 + Math.random() * 0.4) * pScale);
            }
            if (Math.random() < Math.min(0.6, delta * 12.0)) {
                const px = x + (Math.random() - 0.5) * spread * 1.8;
                const pz = z + (Math.random() - 0.5) * spread * 1.8;
                spawnParticle(px, feetY + height * (0.4 + Math.random() * 0.45), pz, FXParticleType.SPARK, 1, null, undefined, 0xffaa22, 0.7 * pScale);
            }
            if (playAudio && renderTime >= _nextBurnAudioMs) {
                _nextBurnAudioMs = renderTime + 680 + Math.random() * 280;
                emitStatusSound(SoundID.FIRE_IGNITE, 0.30, 1.08 + Math.random() * 0.25, audioPos);
            }
        }

        // --- 2. ELECTROCUTED / ELECTRIFIED (Crackling cyan-white arcs across body + sparks + flash + zap SFX) ---
        if ((flags & EnemyFlags.ELECTROCUTED) !== 0) {
            if (Math.random() < Math.min(0.92, delta * (isBoss ? 28.0 : 18.0))) {
                const a1 = Math.random() * Math.PI * 2;
                const a2 = a1 + 1.1 + Math.random() * 2.4;
                _arcStart.set(
                    x + Math.cos(a1) * spread,
                    feetY + height * (0.15 + Math.random() * 0.72),
                    z + Math.sin(a1) * spread
                );
                _arcEnd.set(
                    x + Math.cos(a2) * spread * 1.15,
                    feetY + height * (0.22 + Math.random() * 0.75),
                    z + Math.sin(a2) * spread * 1.15
                );
                WeaponFX.drawArcLightning(scene, _arcStart, _arcEnd, false);
            }
            if (Math.random() < Math.min(0.9, delta * (isBoss ? 26.0 : 16.0))) {
                const px = x + (Math.random() - 0.5) * spread * 2.0;
                const py = feetY + height * (0.2 + Math.random() * 0.7);
                const pz = z + (Math.random() - 0.5) * spread * 2.0;
                const angle = Math.random() * Math.PI * 2;
                const spd = 2.8 + Math.random() * 3.8;
                _vel.set(Math.cos(angle) * spd, 1.0 + Math.random() * 2.8, Math.sin(angle) * spd);
                const col = Math.random() > 0.35 ? 0x44eeff : 0xffffff;
                spawnParticle(px, py, pz, FXParticleType.SPARK, 1, null, _vel, col, 1.05 * pScale, 0.30);
            }
            if (Math.random() < Math.min(0.35, delta * 8.0)) {
                spawnParticle(x, feetY + height * 0.55, z, FXParticleType.ELECTRIC_FLASH, 1, null, undefined, 0x77ffff, 0.8 * pScale);
            }
            if (playAudio && renderTime >= _nextElecAudioMs) {
                _nextElecAudioMs = renderTime + 460 + Math.random() * 260;
                emitStatusSound(SoundID.ARC_CHAIN_ZAP, 0.38, 0.92 + Math.random() * 0.28, audioPos);
            }
        }

        // --- 3. STUNNED (Orbiting golden stun sparks around head) ---
        if ((flags & EnemyFlags.STUNNED) !== 0) {
            if (Math.random() < Math.min(0.8, delta * 18.0)) {
                const angle = renderTime * 0.011 + Math.random() * 0.8;
                const rad = 0.45 * Math.max(0.85, scale);
                const px = x + Math.cos(angle) * rad;
                const py = feetY + height * 1.03 + Math.sin(renderTime * 0.014) * 0.08 * scale;
                const pz = z + Math.sin(angle) * rad;
                _vel.set(-Math.sin(angle) * 1.2, 0.25, Math.cos(angle) * 1.2);
                spawnParticle(px, py, pz, FXParticleType.SPARK, 1, null, _vel, 0xffdd22, 1.15 * pScale, 0.34);
            }
        }

        // --- 4. SLOWED (Heavy dark-grey drag wisps curling around feet; 3D yellow stars handled by updateSlowStars!) ---
        if ((flags & EnemyFlags.SLOWED) !== 0) {
            if (Math.random() < Math.min(0.55, delta * 11.0)) {
                const angle = Math.random() * Math.PI * 2;
                const rad = 0.44 * Math.max(0.85, scale);
                _vel.set((Math.random() - 0.5) * 0.35, 0.3 + Math.random() * 0.35, (Math.random() - 0.5) * 0.35);
                spawnParticle(x + Math.cos(angle) * rad, feetY + 0.16, z + Math.sin(angle) * rad, FXParticleType.SMOKE, 1, null, _vel, 0x556070, 0.85 * pScale, 0.62);
            }
        }

        // --- 5. BLINDED (Flashbang white-amber dazzling burst around eyes/face) ---
        if ((flags & EnemyFlags.BLINDED) !== 0) {
            if (Math.random() < Math.min(0.82, delta * 20.0)) {
                const angle = -renderTime * 0.012 + Math.random() * 1.4;
                const rad = 0.42 * Math.max(0.85, scale);
                const px = x + Math.cos(angle) * rad;
                const py = feetY + height * 0.90 + (Math.random() - 0.5) * 0.25 * scale;
                const pz = z + Math.sin(angle) * rad;
                _vel.set(-Math.sin(angle) * 1.5, 0.35, Math.cos(angle) * 1.5);
                const col = Math.random() > 0.4 ? 0xffffff : 0xffee88;
                spawnParticle(px, py, pz, FXParticleType.SPARK, 1, null, _vel, col, 1.15 * pScale, 0.32);
            }
        }

        // --- 6. DROWNING (Frantic water splashes + periodic splash audio) ---
        if ((flags & EnemyFlags.DROWNING) !== 0) {
            if (Math.random() < Math.min(0.75, delta * 15.0)) {
                const angle = Math.random() * Math.PI * 2;
                const spd = 1.6 + Math.random() * 2.4;
                _vel.set(Math.cos(angle) * spd, 1.4 + Math.random() * 2.5, Math.sin(angle) * spd);
                spawnParticle(x, feetY + height * 0.55, z, FXParticleType.SPLASH, 2, null, _vel, undefined, 1.7 * pScale, 0.78);
            }
            if (playAudio && renderTime >= _nextDrownAudioMs) {
                _nextDrownAudioMs = renderTime + 820 + Math.random() * 260;
                emitStatusSound(SoundID.WATER_SPLASH, 0.42, 0.90 + Math.random() * 0.24, audioPos);
            }
        }
    },

    /**
     * 1:1 SSoT orbiting 3D golden-yellow 5-pointed stars above a SLOWED enemy/boss head.
     * Writes 3 star instance matrices into `instancedStars` starting at `startIdx`, returning new count.
     */
    updateSlowStars: (
        instancedStars: THREE.InstancedMesh,
        startIdx: number,
        maxInstances: number,
        x: number,
        headY: number,
        z: number,
        scale: number,
        timeSec: number,
        seed: number
    ): number => {
        if (startIdx + 3 > maxInstances) return startIdx;
        const s = scale || 1.0;
        const orbitR = 0.44 * s;
        const starScale = 0.85 * Math.max(0.8, Math.min(1.8, s));
        _starScale.set(starScale, starScale, starScale);

        let idx = startIdx;
        for (let k = 0; k < 3; k++) {
            const angle = timeSec * 4.4 + (k * 2.0943951) + seed;
            _starPos.set(
                x + Math.cos(angle) * orbitR,
                headY + Math.sin(timeSec * 6.5 + k * 2.1) * 0.06 * s,
                z + Math.sin(angle) * orbitR
            );
            _starEuler.set(0.55, angle + timeSec * 3.0, Math.sin(timeSec * 5.0 + k) * 0.25);
            _starQuat.setFromEuler(_starEuler);
            _starMatrix.compose(_starPos, _starQuat, _starScale);
            instancedStars.setMatrixAt(idx++, _starMatrix);
        }
        return idx;
    },

    /**
     * 1:1 SSoT live zombie instanced color feedback for active debuffs (Zero-GC).
     * Returns true if a debuff tint was written to `outColor` (otherwise caller keeps base tint).
     */
    applyZombieDebuffColor: (flags: number, renderTime: number, baseHex: number, outColor: THREE.Color): boolean => {
        if ((flags & EnemyFlags.ELECTROCUTED) !== 0) {
            if (Math.sin(renderTime * 0.05) > -0.15) {
                outColor.setHex(ENEMY_COLORS.ELECTRIC_ARC_FLASH.num);
            } else {
                outColor.setHex(baseHex).lerp(_tintColor.setHex(0x44eeff), 0.38);
            }
            return true;
        }
        if ((flags & EnemyFlags.FROSTED) !== 0) {
            // Distinct icy-blue frost tint on chilled/freezing enemies
            const pulse = 0.58 + (Math.sin(renderTime * 0.014) * 0.5 + 0.5) * 0.16;
            outColor.setHex(baseHex).lerp(_tintColor.setHex(0x38bdf8), pulse);
            return true;
        }
        if ((flags & EnemyFlags.BURNING) !== 0) {
            const pulse = 0.35 + (Math.sin(renderTime * 0.022) * 0.5 + 0.5) * 0.38;
            outColor.setHex(baseHex).lerp(_tintColor.setHex(0xff6611), pulse);
            return true;
        }
        if ((flags & EnemyFlags.BLINDED) !== 0) {
            const pulse = 0.25 + (Math.sin(renderTime * 0.018) * 0.5 + 0.5) * 0.40;
            outColor.setHex(baseHex).lerp(_tintColor.setHex(0xfff6cc), pulse);
            return true;
        }
        return false;
    },

    /**
     * 1:1 SSoT live emissive material tinting for Boss models (Zero-GC, safe for multi-boss hordes).
     */
    applyBossDebuffTint: (bossRoot: THREE.Object3D, flags: number, renderTime: number) => {
        const entries = getOrCacheBossMaterials(bossRoot);
        let hex = -1;
        let intensity = 0;

        if ((flags & EnemyFlags.ELECTROCUTED) !== 0) {
            const pulse = Math.sin(renderTime * 0.048) * 0.5 + 0.5;
            hex = 0x22eeff;
            intensity = 0.45 + pulse * 1.05;
        } else if ((flags & EnemyFlags.FROSTED) !== 0) {
            const pulse = Math.sin(renderTime * 0.014) * 0.5 + 0.5;
            hex = 0x38bdf8;
            intensity = 0.42 + pulse * 0.26;
        } else if ((flags & EnemyFlags.BURNING) !== 0) {
            const pulse = Math.sin(renderTime * 0.022) * 0.5 + 0.5;
            hex = 0xff5500;
            intensity = 0.38 + pulse * 0.65;
        } else if ((flags & EnemyFlags.BLINDED) !== 0) {
            const pulse = Math.sin(renderTime * 0.018) * 0.5 + 0.5;
            hex = 0xffee99;
            intensity = 0.35 + pulse * 0.55;
        } else if ((flags & EnemyFlags.STUNNED) !== 0) {
            const pulse = Math.sin(renderTime * 0.016) * 0.5 + 0.5;
            hex = 0xffcc22;
            intensity = 0.22 + pulse * 0.30;
        }

        if (hex >= 0) {
            _tintColor.setHex(hex);
            for (let i = 0; i < entries.length; i++) {
                const entry = entries[i];
                entry.mat.emissive.copy(_tintColor);
                entry.mat.emissiveIntensity = intensity;
            }
            bossRoot.userData._debuffTintActive = true;
        } else {
            EnemyStatusFX.clearBossTint(bossRoot, false);
        }
    },

    /** Restores original emissive colors on a Boss model and optionally releases its cached list. */
    clearBossTint: (bossRoot: THREE.Object3D | null, releaseCache = false) => {
        if (!bossRoot || !bossRoot.userData) return;
        const entries = bossRoot.userData._debuffMats as BossMatEntry[] | undefined;
        if (entries && bossRoot.userData._debuffTintActive) {
            for (let i = 0; i < entries.length; i++) {
                const entry = entries[i];
                entry.mat.emissive.setHex(entry.baseHex);
                entry.mat.emissiveIntensity = entry.baseIntensity;
            }
            bossRoot.userData._debuffTintActive = false;
        }
        if (releaseCache) {
            bossRoot.userData._debuffMats = undefined;
        }
    }
};
