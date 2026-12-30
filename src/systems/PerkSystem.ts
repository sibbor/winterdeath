import * as THREE from 'three';
import { System, SystemID } from './System';
import { GameSessionLogic } from '../game/session/GameSessionLogic';
import { PERKS, PerkCategory, StatusEffectID } from '../content/perks';
import { StatID, PlayerStatusFlags } from '../types/CareerStats';
import { FXSystem } from './FXSystem';
import { FXParticleType } from '../types/FXTypes';
import { DamageID, DamageType } from '../entities/player/CombatTypes';
import { FamilyMemberID } from '../content/constants';
import { audioEngine } from '../utils/audio/AudioEngine';
import { SoundID } from '../utils/audio/AudioTypes';
import { DiscoveryType } from '../components/ui/hud/game/HudTypes';
import { KMH_TO_MS, MAX_ENTITIES, COMBAT } from '../content/constants';
import { CombatEngine } from '../game/session/CombatEngine';
import { CareerStatsSystem } from './CareerStatsSystem';
import { PerkFX } from './PerkFX';

// --- PERFORMANCE SCRATCHPADS (Zero-GC) ---
// Module-level allocation ensures a single fixed hidden class for the lifetime of the module.
const _v1 = new THREE.Vector3();

// Pre-baked lookup tables: DamageID and DamageType per StatusEffectID.
// Eliminates runtime switch branching on every DoT tick path.
const _DEBUFF_DAMAGE_ID = new Int32Array(MAX_ENTITIES.PERKS);
const _DEBUFF_DAMAGE_TYPE = new Int32Array(MAX_ENTITIES.PERKS);

// Initialize all slots to fallback values
_DEBUFF_DAMAGE_ID.fill(DamageID.OTHER);
_DEBUFF_DAMAGE_TYPE.fill(DamageType.PHYSICAL);

// Populate known mappings
_DEBUFF_DAMAGE_ID[StatusEffectID.BURNING]    = DamageID.BURN;
_DEBUFF_DAMAGE_ID[StatusEffectID.BLEEDING]   = DamageID.BLEED;
_DEBUFF_DAMAGE_ID[StatusEffectID.ELECTRIFIED]= DamageID.ELECTRIC;
_DEBUFF_DAMAGE_ID[StatusEffectID.FREEZING]   = DamageID.FROST;
_DEBUFF_DAMAGE_ID[StatusEffectID.DROWNING]   = DamageID.DROWNING;

_DEBUFF_DAMAGE_TYPE[StatusEffectID.BURNING]    = DamageType.BURN;
_DEBUFF_DAMAGE_TYPE[StatusEffectID.BLEEDING]   = DamageType.BLEED;
_DEBUFF_DAMAGE_TYPE[StatusEffectID.ELECTRIFIED]= DamageType.ELECTRIC;
_DEBUFF_DAMAGE_TYPE[StatusEffectID.FREEZING]   = DamageType.FROST;
_DEBUFF_DAMAGE_TYPE[StatusEffectID.DROWNING]   = DamageType.DROWNING;


/**
 * PerkSystem
 * 
 * Centralized logic for all perks, buffs, and debuffs.
 * Handles duration management, modifier aggregation, and DoT ticks.
 */
export class PerkSystem implements System {
    readonly systemId = SystemID.PERK_SYSTEM;
    id = 'perk_system';
    enabled = true;
    persistent = false;
    isFixedStep = true;

    private _effectNextTicks = new Float32Array(MAX_ENTITIES.PERKS);



    constructor(
        private playerGroup: THREE.Group,
        private activeFamilyMembers: { current: any[] }
    ) { }

    init(session: GameSessionLogic) {
        this._effectNextTicks.fill(0);
        this.refreshBaseStats(session);
        this.processEffects(session, 0);
    }

    /**
     * Unified Perk/Buff/Debuff Activation
     * Centralized Source of Truth for all state transitions.
     */
    public applyPerk(session: GameSessionLogic, id: StatusEffectID, duration?: number, intensity?: number) {
        if (id === undefined || id < 0) return;

        const state = session.state;
        const perk = PERKS[id];
        if (!perk) return;

        const isAlreadyActive = state.combat.effectDurations[id] > 0;

        // 1. Duration Management (Zero-GC Array Access)
        // If the player is affected by the status, the timer should not reset.
        if (!isAlreadyActive) {
            const finalDuration = duration || perk.duration || 3000;
            state.combat.effectDurations[id] = finalDuration;
            state.combat.effectMaxDurations[id] = finalDuration;
        }
        state.combat.effectIntensities[id] = intensity !== undefined ? intensity : 1;

        if (perk.damageResistModifier) {
            state.combat.activeResistPerkIdx = id;
        }

        // 2. Telemetry & Discovery Signal (never persist in Playground!)
        if (!state.world.isPlayground && state.combat.perkTimesGained[id] === 0) {
            session.systems.discovery!.handleDiscovery(session, DiscoveryType.PERK, id, id, perk.displayName, perk.description);
        }

        if (!isAlreadyActive) {
            if (!state.world.isPlayground) {
                state.combat.perkTimesGained[id]++;
            }

            // Visual/Audio Feedback via 1:1 SSoT PerkFX (shared identically with Model Viewer)
            PerkFX.playStatusActivationAudio(id);
        }

        // 3. Perk-Specific Trigger Logic (Phase 11 Refactor)
        switch (id) {
            case StatusEffectID.REFLEX_SHIELD:
                this.handleReflexShieldActivation(session);
                break;

            case StatusEffectID.ADRENALINE_PATCH:
                this.handleAdrenalinePatchActivation(session);
                break;

            case StatusEffectID.QUICK_FINGER:
                // Perfect Dodge slows time significantly
                state.metrics.globalTimeScale = 0.2;
                break;

            case StatusEffectID.GIB_MASTER:
                break;
        }
    }

    private handleReflexShieldActivation(session: GameSessionLogic) {
        const state = session.state;
        const perkID = StatusEffectID.REFLEX_SHIELD;

        // SPECIFIC: Reflex Shield cleanses all active debuffs on trigger
        let cleansedCount = 0;
        for (let i = 0; i < MAX_ENTITIES.PERKS; i++) {
            const p = PERKS[i];
            if (p && p.category === PerkCategory.DEBUFF && state.combat.effectDurations[i] > 0) {
                state.combat.effectDurations[i] = 0;
                cleansedCount++;
            }
        }

        if (cleansedCount > 0 && !state.world.isPlayground) {
            state.combat.perkDebuffsCleansed[perkID] += cleansedCount;
            CareerStatsSystem.recordDebuffsResisted(session, cleansedCount);
        }
    }

    private handleAdrenalinePatchActivation(session: GameSessionLogic) {
        const state = session.state;
        const perkID = StatusEffectID.ADRENALINE_PATCH;

        // SPECIFIC: Adrenaline Patch cleanses all active debuffs on trigger
        let cleansedCount = 0;
        for (let i = 0; i < MAX_ENTITIES.PERKS; i++) {
            const p = PERKS[i];
            if (p && p.category === PerkCategory.DEBUFF && state.combat.effectDurations[i] > 0) {
                state.combat.effectDurations[i] = 0;
                cleansedCount++;
            }
        }

        if (cleansedCount > 0 && !state.world.isPlayground) {
            state.combat.perkDebuffsCleansed[perkID] += cleansedCount;
            CareerStatsSystem.recordDebuffsResisted(session, cleansedCount);
        }
    }

    update(session: GameSessionLogic, delta: number, simTime: number) {
        if (!session || !session.state) return;

        // 1. Process Active Buffs/Debuffs (Passives are handled via event-driven BASE_MULTIPLIER)
        this.processEffects(session, delta);

        // 2. Apply DoT Ticks
        this.applyStatusTicks(session, simTime);

        // 3. Adrenaline Patch check (refactored from PlayerStatsSystem)
        this.checkAdrenalinePatch(session, simTime);

        // 4. Reflex Shield check on active dodge/rush (refactored from PlayerMovementSystem)
        if (session.state.player.isDodging || session.state.player.isRushing) {
            this.checkReflexShield(session, simTime);
        }
    }

    private checkAdrenalinePatch(session: GameSessionLogic, simTime: number) {
        const state = session.state;
        const perkID = StatusEffectID.ADRENALINE_PATCH;
        const perk = PERKS[perkID];
        if (!perk) return;

        const hp = state.player.statsBuffer[StatID.HP];
        const maxHp = state.player.statsBuffer[StatID.MAX_HP];

        if (hp > 0 && hp < maxHp * COMBAT.CRISIS_HP_RATIO) {
            const cooldown = perk.cooldown ?? 60000;
            if (simTime - state.combat.lastAdrenalinePatchTime > cooldown) {
                state.combat.lastAdrenalinePatchTime = simTime;

                this.applyPerk(session, perkID);

                CareerStatsSystem.recordCrisisSave(session);
            }
        }
    }

    private checkReflexShield(session: GameSessionLogic, simTime: number) {
        const state = session.state;
        const perkID = StatusEffectID.REFLEX_SHIELD;

        const perk = PERKS[perkID];
        const cooldown = perk?.cooldown ?? 10000;

        if (simTime - state.combat.lastReflexShieldTime > cooldown) {
            state.combat.lastReflexShieldTime = simTime;

            this.applyPerk(session, perkID);
        }
    }

    /**
     * Permanent Base Upgrade: Refreshes multipliers from following family members.
     * Called ONLY on sector load and when a family member is rescued.
     */
    public refreshBaseStats(session: GameSessionLogic) {
        const family = this.activeFamilyMembers.current;
        const state = session.state;
        const stats = state.player.statsBuffer;

        // Reset Base Multipliers
        stats[StatID.BASE_MULTIPLIER_SPEED] = 1.0;
        stats[StatID.BASE_MULTIPLIER_RELOAD] = 1.0;
        stats[StatID.BASE_MULTIPLIER_FIRERATE] = 1.0;
        stats[StatID.BASE_MULTIPLIER_DMG_RESIST] = 1.0;
        stats[StatID.BASE_MULTIPLIER_RANGE] = 1.0;

        state.combat.activePassivesCount = 0;

        for (let i = 0; i < family.length; i++) {
            const member = family[i];
            if (!member.following) continue;

            let passiveId: StatusEffectID | null = null;
            if (member.id === FamilyMemberID.LOKE) passiveId = StatusEffectID.TRICKSTERS_HASTE;
            else if (member.id === FamilyMemberID.JORDAN) passiveId = StatusEffectID.EAGLES_SIGHT;
            else if (member.id === FamilyMemberID.ESMERALDA) passiveId = StatusEffectID.LEAD_FEVER;
            else if (member.id === FamilyMemberID.NATHALIE) passiveId = StatusEffectID.WINTERS_BONE;

            if (passiveId !== null) {
                state.combat.activePassives[state.combat.activePassivesCount++] = passiveId;

                // Discovery & Feedback (Only triggers the first time per sector if newly found)
                if (state.combat.perkTimesGained[passiveId] === 0) {
                    this.applyPerk(session, passiveId);
                }

                // Apply permanent base upgrade
                const perk = PERKS[passiveId];
                if (perk) {
                    if (perk.speedModifier) stats[StatID.BASE_MULTIPLIER_SPEED] += (perk.speedModifier / 100);
                    if (perk.reloadModifier) stats[StatID.BASE_MULTIPLIER_RELOAD] *= (1.0 / (1.0 + perk.reloadModifier / 100));
                    if (perk.fireRateModifier) stats[StatID.BASE_MULTIPLIER_FIRERATE] *= (1.0 / (1.0 + perk.fireRateModifier / 100));
                    if (perk.damageResistModifier) stats[StatID.BASE_MULTIPLIER_DMG_RESIST] *= (1.0 - (perk.damageResistModifier / 100));
                    if (perk.rangeModifier) stats[StatID.BASE_MULTIPLIER_RANGE] += (perk.rangeModifier / 100);
                }
            }
        }

        // WELL FED PASSIVE: Active whenever Camp has meat or fish in the cooking pot (+10% Max HP & +10% Max Stamina!)
        const careerBuf = state.careerStats?.statsBuffer;
        const hasCampFood = careerBuf && ((careerBuf[StatID.CAMP_MEAT] || 0) + (careerBuf[StatID.CAMP_FISH] || 0) > 0);
        if (hasCampFood) {
            state.combat.activePassives[state.combat.activePassivesCount++] = StatusEffectID.WELL_FED;
            if (!(state as any)._wellFedApplied) {
                (state as any)._wellFedApplied = true;
                const bonusHp = Math.round(stats[StatID.MAX_HP] * 0.10);
                const bonusStam = Math.round(stats[StatID.MAX_STAMINA] * 0.10);
                stats[StatID.MAX_HP] += bonusHp;
                stats[StatID.HP] = Math.min(stats[StatID.MAX_HP], stats[StatID.HP] + bonusHp);
                stats[StatID.MAX_STAMINA] += bonusStam;
                stats[StatID.STAMINA] = Math.min(stats[StatID.MAX_STAMINA], stats[StatID.STAMINA] + bonusStam);
            }
        }
    }

    private processEffects(session: GameSessionLogic, delta: number) {
        const state = session.state;
        const stats = state.player.statsBuffer;
        const durations = state.combat.effectDurations;

        // 1. Initialize Multipliers from Permanent Base Layer (Phase 11 Refactor)
        stats[StatID.MULTIPLIER_SPEED] = stats[StatID.BASE_MULTIPLIER_SPEED];
        stats[StatID.MULTIPLIER_RELOAD] = stats[StatID.BASE_MULTIPLIER_RELOAD];
        stats[StatID.MULTIPLIER_FIRERATE] = stats[StatID.BASE_MULTIPLIER_FIRERATE];
        stats[StatID.MULTIPLIER_DMG_RESIST] = stats[StatID.BASE_MULTIPLIER_DMG_RESIST];
        stats[StatID.MULTIPLIER_RANGE] = stats[StatID.BASE_MULTIPLIER_RANGE];

        // 2. Clear high-frequency flags driven by perks
        state.combat.statusFlags &= ~(
            PlayerStatusFlags.REFLEX_SHIELD |
            PlayerStatusFlags.ADRENALINE_PATCH |
            PlayerStatusFlags.GIB_MASTER |
            PlayerStatusFlags.QUICK_FINGER |
            PlayerStatusFlags.STUNNED |
            PlayerStatusFlags.DISORIENTED |
            PlayerStatusFlags.BLEEDING |
            PlayerStatusFlags.BURNING |
            PlayerStatusFlags.SLOWED |
            PlayerStatusFlags.FREEZING |
            PlayerStatusFlags.ELECTRIFIED |
            PlayerStatusFlags.DROWNING
        );

        // Reset UI category counts
        state.combat.activeBuffsCount = 0;
        state.combat.activeDebuffsCount = 0;

        // 3. Iterate All Buffs & Debuffs
        for (let i = 0; i < MAX_ENTITIES.PERKS; i++) {
            if (durations[i] <= 0) continue;

            // Decrement duration
            durations[i] = Math.max(0, durations[i] - delta * 1000);

            if (durations[i] <= 0) {
                if (state.combat.activeResistPerkIdx === i) {
                    state.combat.activeResistPerkIdx = -1;
                }
                // Expiry Logic: Reset timescale if Quick Finger expires
                if (i === StatusEffectID.QUICK_FINGER && state.metrics.globalTimeScale < 1.0) {
                    state.metrics.globalTimeScale = 1.0;
                }
                continue;
            }

            const perk = PERKS[i];
            if (!perk) continue;

            // Category tracking for UI
            if (perk.category === PerkCategory.BUFF) state.combat.activeBuffs[state.combat.activeBuffsCount++] = i;
            else if (perk.category === PerkCategory.DEBUFF) state.combat.activeDebuffs[state.combat.activeDebuffsCount++] = i;

            // Modifier stacking
            this.aggregateModifiers(stats, perk);

            // Flag syncing for systems
            this.syncPerkFlags(state.combat, i);
        }

        // --- FINAL BAKE ---
        stats[StatID.FINAL_SPEED] = stats[StatID.SPEED] * stats[StatID.MULTIPLIER_SPEED] * KMH_TO_MS;

        // Track Buff Uptime for Statistics
        if (state.combat.activeBuffsCount > 0) {
            CareerStatsSystem.recordBuffTime(session, delta);
        }
    }

    private aggregateModifiers(stats: Float32Array, perk: any) {
        if (perk.speedModifier) stats[StatID.MULTIPLIER_SPEED] += (perk.speedModifier / 100);
        if (perk.reloadModifier) stats[StatID.MULTIPLIER_RELOAD] *= (1.0 / (1.0 + perk.reloadModifier / 100));
        if (perk.fireRateModifier) stats[StatID.MULTIPLIER_FIRERATE] *= (1.0 / (1.0 + perk.fireRateModifier / 100));
        if (perk.damageResistModifier) stats[StatID.MULTIPLIER_DMG_RESIST] *= (1.0 - (perk.damageResistModifier / 100));
        if (perk.rangeModifier) stats[StatID.MULTIPLIER_RANGE] += (perk.rangeModifier / 100);
    }

    private syncPerkFlags(state: any, id: StatusEffectID) {
        switch (id) {
            case StatusEffectID.REFLEX_SHIELD: state.statusFlags |= PlayerStatusFlags.REFLEX_SHIELD; break;
            case StatusEffectID.ADRENALINE_PATCH: state.statusFlags |= PlayerStatusFlags.ADRENALINE_PATCH; break;
            case StatusEffectID.GIB_MASTER: state.statusFlags |= PlayerStatusFlags.GIB_MASTER; break;
            case StatusEffectID.QUICK_FINGER: state.statusFlags |= PlayerStatusFlags.QUICK_FINGER; break;
            case StatusEffectID.STUNNED: state.statusFlags |= PlayerStatusFlags.STUNNED; break;
            case StatusEffectID.DISORIENTED: state.statusFlags |= PlayerStatusFlags.DISORIENTED; break;
            case StatusEffectID.BLEEDING: state.statusFlags |= PlayerStatusFlags.BLEEDING; break;
            case StatusEffectID.BURNING: state.statusFlags |= PlayerStatusFlags.BURNING; break;
            case StatusEffectID.SLOWED: state.statusFlags |= PlayerStatusFlags.SLOWED; break;
            case StatusEffectID.FREEZING: state.statusFlags |= PlayerStatusFlags.FREEZING; break;
            case StatusEffectID.ELECTRIFIED: state.statusFlags |= PlayerStatusFlags.ELECTRIFIED; break;
            case StatusEffectID.DROWNING: state.statusFlags |= PlayerStatusFlags.DROWNING; break;
        }
    }

    private applyStatusTicks(session: GameSessionLogic, simTime: number) {
        const state = session.state;
        const durations = state.combat.effectDurations;
        const TICK_INTERVAL_MS = 1000;

        for (let i = 0; i < MAX_ENTITIES.PERKS; i++) {
            if (durations[i] <= 0) {
                this._effectNextTicks[i] = 0;
                continue;
            }

            const perk = PERKS[i];
            if (!perk || !perk.dotDamage) continue;

            if (this._effectNextTicks[i] === 0) {
                this._effectNextTicks[i] = simTime + TICK_INTERVAL_MS;
                this.dealTickDamage(session, i, perk);
                continue;
            }

            if (simTime >= this._effectNextTicks[i]) {
                this._effectNextTicks[i] = simTime + TICK_INTERVAL_MS;
                this.dealTickDamage(session, i, perk);
            }
        }
    }

    private dealTickDamage(session: GameSessionLogic, i: number, perk: any) {
        const state = session.state;
        const intensity = state.combat.effectIntensities[i] || 1.0;
        const totalDamage = perk.dotDamage * intensity;

        // Zero-GC O(1) lookup: pre-baked typed arrays replace runtime switch branching.
        const dmgID: DamageID = _DEBUFF_DAMAGE_ID[i];
        const dmgType: DamageType = _DEBUFF_DAMAGE_TYPE[i];

        CombatEngine.handlePlayerHit(session, totalDamage, null, dmgType, dmgID, true, i);

        if (!state.world.isPlayground) {
            state.combat.perkDamageDealt[i] += totalDamage;
        }
        this.spawnTickFX(session, perk.id);
    }

    private spawnTickFX(session: GameSessionLogic, effectId: StatusEffectID) {
        const state = session.state;
        const pos = this.playerGroup.position;
        const scene = session.engine.scene;

        switch (effectId) {
            case StatusEffectID.BLEEDING:
                FXSystem.spawnParticle(scene, state.combat.particles, pos.x, 1.5, pos.z, FXParticleType.BLOOD_SPLATTER, 3);
                break;
            case StatusEffectID.BURNING:
                _v1.set(pos.x + (Math.random() - 0.5) * 0.5, pos.y + 1.2, pos.z + (Math.random() - 0.5) * 0.5);
                FXSystem.spawnParticle(scene, state.combat.particles, _v1.x, _v1.y, _v1.z, FXParticleType.FLAME, 4 + Math.floor(Math.random() * 3));
                break;
            case StatusEffectID.ELECTRIFIED:
                _v1.set(pos.x + (Math.random() - 0.5) * 0.4, pos.y + 1.2, pos.z + (Math.random() - 0.5) * 0.4);
                FXSystem.spawnParticle(scene, state.combat.particles, _v1.x, _v1.y, _v1.z, FXParticleType.SPARK, 3);
                break;
            case StatusEffectID.FREEZING:
                _v1.set(pos.x + (Math.random() - 0.5) * 0.5, pos.y + 1.5, pos.z + (Math.random() - 0.5) * 0.5);
                FXSystem.spawnParticle(scene, state.combat.particles, _v1.x, _v1.y, _v1.z, FXParticleType.SNOW_PUFF, 3);
                break;
            case StatusEffectID.DROWNING:
                FXSystem.spawnParticle(scene, state.combat.particles, pos.x, 0.2, pos.z, FXParticleType.SPLASH, 3);
                break;
        }
    }

    reset() {
        this._effectNextTicks.fill(0);
    }

    clear() {
        this._effectNextTicks.fill(0);
    }
}

