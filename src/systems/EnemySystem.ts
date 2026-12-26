import { System, SystemID } from './System';
import { GameSessionLogic } from '../game/session/GameSessionLogic';
import { EnemyManager } from '../entities/enemies/EnemyManager';
import { PlayerStatusFlags } from '../types/CareerStats';
import { INITIAL_ENEMY_POOL } from '../content/constants';
import { DamageID, DamageType, EnemyAttackType } from '../entities/player/CombatTypes';
import { StatusEffectID } from '../types/StatusEffects';

// --- TYPE DEFINITIONS ---
interface Callbacks {
    rewardXP: (amount: number) => void;
    onBossKilled: (id: number) => void;
    handlePlayerHit: (damage: number, attacker: any, damageType: DamageType, damageSource: DamageID, isDoT?: boolean, effectType?: StatusEffectID, duration?: number, intensity?: number, specificAttackType?: EnemyAttackType) => boolean;
}

/**
 * EnemySystem
 * Orchestrates the Zero-GC contiguous enemy pool and logic updates.
 */
export class EnemySystem implements System {
    readonly systemId = SystemID.ENEMY_SYSTEM;
    id = 'enemy_system';
    isFixedStep = true;

    private currentSession: GameSessionLogic | null = null;

    constructor(
        private callbacks: Callbacks,
        private initialPoolSize: number = INITIAL_ENEMY_POOL
    ) { }

    init(session: GameSessionLogic) {
        this.currentSession = session;
        EnemyManager.init(session, this.initialPoolSize);
    }

    update(session: GameSessionLogic, delta: number, simTime: number, renderTime: number) {
        this.currentSession = session;
        const state = session.state;

        const isDead = (state.combat.statusFlags & PlayerStatusFlags.DEAD) !== 0;
        const isCinematic = !!state.ui.cinematicActive;
        const isBossIntro = !!state.ui.bossIntroActive;
        const isEnemyUpdateDisabled = state.sectorState?.isEnemyUpdateDisabled || false;

        if (isDead || isCinematic || isBossIntro || isEnemyUpdateDisabled) return;

        // --- CONTIGUOUS DRIVER ---
        // We delegate the heavy lifting to EnemyManager, which uses a flat contiguous pool.
        EnemyManager.update(session, delta, simTime, renderTime);

        // Atomic end-of-tick death finalization: grants XP/scrap, freezes ragdoll/charred/drowned
        // corpses (skipped for gibbed/exploded), and recycles dead slots safely (zero race conditions!).
        EnemyManager.cleanupDeadEnemies(session, delta, simTime);
    }

    clear() {
        this.currentSession = null;
        EnemyManager.clear();
    }
}
