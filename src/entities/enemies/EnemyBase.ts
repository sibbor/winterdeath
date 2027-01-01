import { AttackDefinition } from '../../entities/player/CombatTypes';
import { ColorPair } from '../../utils/ui/ColorUtils';

/**
 * SMI ENUMS (Explicit values for Persistence)
 */

export enum NoiseType {
    NONE = 0,
    PLAYER_WALK = 1,
    PLAYER_RUSH = 2,
    PLAYER_DODGING = 3,
    PLAYER_SWIM = 4,
    BULLET_HIT = 5,
    GUNSHOT = 6,
    GRENADE = 7,
    MOLOTOV = 8,
    FLASHBANG = 9,
    VEHICLE_IDLE = 10,
    VEHICLE_DRIVE = 11,
    OTHER = 12
}

export enum AIState {
    IDLE = 0,
    WANDER = 1,
    SEARCH = 2,
    CHASE = 3,
    ATTACK_CHARGE = 4,
    ATTACKING = 5,
    GRAPPLE = 6,
    FEAST = 7
}

export enum EnemyDeathState {
    ALIVE = 0,
    DEAD = 1,
    SHOT = 2,
    GIBBED = 3,
    EXPLODED = 4,
    BURNED = 5,
    ELECTROCUTED = 6,
    GENERIC = 7,
    DROWNED = 8,
    FALL = 9,
    FROZEN = 10
}

export enum EnemyEffectType {
    STUN = 0,
    FLAME = 1,
    SPARK = 2
}

export enum EnemyType {
    WALKER = 0,
    RUNNER = 1,
    TANK = 2,
    BLOATER = 3,
    BOSS = 4
}

export enum EnemyDeathDecal {
    NONE = 0,
    BLOOD = 1,
    SCORCH = 2
}

export enum EnemyGrowlType {
    NONE = 0,
    WALKER = 1,
    RUNNER = 2,
    TANK = 3
}

/**
 * STATUS BITMASKING (SMI Flags)
 */
export const EnemyFlags = {
    BURNING: 1 << 0,
    BLINDED: 1 << 1,
    STUNNED: 1 << 2,
    GRAPPLING: 1 << 3,
    AIRBORNE: 1 << 4,
    IN_WATER: 1 << 5,
    WADING: 1 << 6,
    DROWNING: 1 << 7,
    FLEEING: 1 << 8,
    DISCOVERED: 1 << 9,
    BOSS: 1 << 10,
    DEAD: 1 << 11,
    STAGGERED: 1 << 12,
    SLOWED: 1 << 13,
    RAGDOLLING: 1 << 14,
    KNOCKED_BACK: 1 << 15,
    EXPLODED: 1 << 16,
    GIBBED: 1 << 17,
    ELECTROCUTED: 1 << 18,
    ASH_SPAWNED: 1 << 19,
    ASH_PERMANENT: 1 << 20,
    FLASH_ACTIVE: 1 << 21,
    FROSTED: 1 << 22
};

/**
 * Master configuration for an enemy type.
 */
export interface ZombieTypeData {
    name: string;
    story: string;
    hp: number;
    speed: number;
    bodyMass: number;
    bodyWeight: number;
    xp: number;
    color: ColorPair;
    scale: number;
    widthScale: number;
    attacks: AttackDefinition[];
}