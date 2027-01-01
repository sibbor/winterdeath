import { StatusEffectID } from '../perks';
import { ColorPair, ENEMY_COLORS } from '../../utils/ui/ColorUtils';

/*
Boss data:
Calculations, animations and sound effects are handled in the game loop.

Description of 'attack':

Ordinary hits:
- type = EnemyAttackType.HIT
- damage = numeric value
- cooldown = time in ms between hits

Special attacks with status effects for the player:
- type = EnemyAttackType.X (this will be used to choose the attack animation etc.)
- damage = numeric value (damage the player takes if hit by the attack)
- cooldown = time in ms before the boss can use this attack again
- range = numeric value set in meters; defines how far the attack reaches
- radius = AoE attack radius set in meters (not set or numeric value if active)
- chargeTime = time in ms it takes for the boss to activate the ability
- effect = status the player gets (StatusEffectID) if hit by the attack

Status effects are defined in the PERKS database.
*/

import { AttackDefinition, EnemyAttackType } from '../../entities/player/CombatTypes';

export const BOSSES: Record<number, { id: number; name: string; story: string; deathStory: string; hp: number; speed: number; bodyMass?: number; bodyWeight?: number; color: ColorPair; scale: number; widthScale?: number; attacks?: AttackDefinition[] }> = {
    0: {
        id: 0,
        name: 'enemies.bosses.0.name',
        story: 'enemies.bosses.0.story',
        deathStory: 'enemies.bosses.0.deathStory',
        hp: 1000,
        speed: 15.0,
        bodyMass: 36.75,
        bodyWeight: 350,
        color: ENEMY_COLORS.BOSS_0,
        scale: 3.0,
        widthScale: 3.5,
        attacks: [
            {
                type: EnemyAttackType.HIT,
                damage: 30,
                chargeTime: 280,
                activeTime: 340,
                cooldown: 500
            },
            {
                type: EnemyAttackType.FREEZE_JUMP,
                damage: 25,
                range: 25.0,
                radius: 5,
                activeTime: 1050,
                chargeTime: 520,
                cooldown: 10000,
                effect: StatusEffectID.FREEZING,
            },
        ]
    },
    1: {
        id: 1,
        name: 'enemies.bosses.1.name',
        story: 'enemies.bosses.1.story',
        deathStory: 'enemies.bosses.1.deathStory',
        hp: 1600,
        speed: 22.5,
        bodyMass: 6.75,
        bodyWeight: 250,
        color: ENEMY_COLORS.BOSS_1,
        scale: 3.0,
        widthScale: 1.5,
        attacks: [
            {
                type: EnemyAttackType.HIT,
                damage: 30,
                range: 5.5,
                chargeTime: 220,
                activeTime: 340,
                cooldown: 500
            },
            {
                type: EnemyAttackType.SCREECH,
                damage: 15,
                radius: 13,
                chargeTime: 450,
                activeTime: 2600,
                cooldown: 14000,
                effect: StatusEffectID.DISORIENTED,
            },
        ]
    },
    2: {
        id: 2,
        name: 'enemies.bosses.2.name',
        story: 'enemies.bosses.2.story',
        deathStory: 'enemies.bosses.2.deathStory',
        hp: 1200,
        speed: 15.0,
        bodyMass: 3.0,
        bodyWeight: 200,
        color: ENEMY_COLORS.BOSS_2,
        scale: 3.0,
        widthScale: 1.0,
        attacks: [
            {
                type: EnemyAttackType.HIT,
                damage: 35,
                chargeTime: 280,
                activeTime: 340,
                cooldown: 500
            },
            {
                type: EnemyAttackType.ELECTRIC_BEAM,
                damage: 20,
                range: 20.0,
                chargeTime: 1200,
                activeTime: 3000,
                cooldown: 15000,
                effect: StatusEffectID.ELECTRIFIED,
            }
        ]
    },
    3: {
        id: 3,
        name: 'enemies.bosses.3.name',
        story: 'enemies.bosses.3.story',
        deathStory: 'enemies.bosses.3.deathStory',
        hp: 2400,
        speed: 15.0,
        bodyMass: 11.34,
        bodyWeight: 280,
        color: ENEMY_COLORS.BOSS_3,
        scale: 3.5,
        widthScale: 1.8,
        attacks: [
            {
                type: EnemyAttackType.HIT,
                damage: 30,
                chargeTime: 280,
                activeTime: 340,
                cooldown: 500
            },
            {
                type: EnemyAttackType.MAGNETIC_CHAIN,
                damage: 15,
                range: 20.0,
                chargeTime: 550,
                activeTime: 2600,
                cooldown: 15000,
                effect: StatusEffectID.BURNING,
            }
        ]
    }
};
