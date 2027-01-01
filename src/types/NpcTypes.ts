import * as THREE from 'three';
import { WeaponID } from '../entities/player/CombatTypes';

export enum NpcRole {
    SURVIVOR = 0,
    DOCTOR = 1,
    MECHANIC = 2,
    PARAMEDIC = 3,
    FLEEING_FAMILY = 4,
    RAIL_WORKER = 5,
    FARMER = 6,
    SCRAPYARD_WORKER = 7,
    DOG = 8
}

export enum NpcBehavior {
    HIDING = 0,     // Stays crouched/guarded at safe position
    FLEEING = 1,    // Runs away from zombies, yells for help
    CHASED = 2,     // Scripted chase triggered when player approaches area
    INJURED = 3,    // Wounded & stationary until healed via medkit quest
    DEAD = 4,       // Killed by zombies or player -> zombies feast for 15s!
    FOLLOWING = 5   // Friendly dog following the player until startled by zombies or gunfire!
}

export enum NpcQuestType {
    NONE = 0,
    QUEST_FOOD = 1,       // Deliver hunted meat/fish to starving NPC
    QUEST_MEDKIT = 2,     // Retrieve medkit at waypoint and heal wounded NPC
    QUEST_SCOUT_AREA = 3, // Investigate marked location / weapon stash
    QUEST_RESCUE = 4      // Kill pursuing zombies & save fleeing NPC
}

export enum NpcQuestStatus {
    AVAILABLE = 0,
    ACTIVE = 1,
    READY_TO_TURN_IN = 2,
    COMPLETED = 3,
    FAILED = 4
}

export enum UpgradeStationType {
    WEAPONS = 0, // Opens TERMINAL_ARMORY (Gold/Yellow prompt)
    SKILLS = 1   // Opens TERMINAL_SKILLS (Purple prompt)
}

export interface LocalizedText {
    sv: string;
    en: string;
}

export interface NpcDialogueChoice {
    id: string;
    label: LocalizedText;
    reply: LocalizedText;
    /** Optional action executed when this choice is clicked */
    action?: 'OPEN_ARMORY' | 'OPEN_SKILLS' | 'ACCEPT_QUEST' | 'TURN_IN_QUEST' | 'REVEAL_WEAPON_CLUE' | 'REVEAL_TIP' | 'PET_DOG' | 'FOLLOW_PLAYER' | 'CLOSE';
    /** Optional waypoint revealed by this choice */
    waypoint?: {
        id: string;
        x: number;
        z: number;
        label: LocalizedText;
        color: 'purple' | 'gold';
    };
}

export interface NpcQuestDef {
    id: string;
    type: NpcQuestType;
    title: LocalizedText;
    description: LocalizedText;
    /** Target world coordinate for medkit / scout area */
    targetX?: number;
    targetZ?: number;
    /** Required meat/fish count for QUEST_FOOD */
    requiredFood?: number;
    /** Rewards granted on completion */
    rewardScrap: number;
    rewardSp: number;
    rewardXp: number;
    /** Optional weapon clue waypoint unlocked on completion */
    rewardWaypoint?: {
        id: string;
        x: number;
        z: number;
        label: LocalizedText;
        color: 'purple' | 'gold';
    };
}

export interface NpcSpawnDef {
    id: string;
    name: LocalizedText;
    role: NpcRole;
    behavior: NpcBehavior;
    x: number;
    z: number;
    rotY?: number;
    gender: 'male' | 'female';
    ageGroup: 'child' | 'teen' | 'adult' | 'elderly';
    jacketColor: number;
    scale?: number;
    hp?: number;
    isDog?: boolean;
    /** Scripted trigger radius (when player enters, starts chase/flee event & spawns chasers) */
    scriptTriggerRadius?: number;
    /** Optional station service offered directly by this NPC (e.g., Doctor / Paramedic) */
    stationService?: UpgradeStationType;
    /** Optional quest offered by this NPC */
    quest?: NpcQuestDef;
    /** Initial greeting spoken when opening dialogue */
    greeting: LocalizedText;
    /** Greeting when quest is active but not ready */
    activeQuestGreeting?: LocalizedText;
    /** Greeting when quest is ready to turn in */
    turnInGreeting?: LocalizedText;
    /** Greeting after quest completed */
    completedGreeting?: LocalizedText;
    /** Dialogue options shown in cutscene modal */
    choices: NpcDialogueChoice[];
    /** Short panic/ambient barks shouted in world */
    barks?: LocalizedText[];
}

export interface UpgradeStationDef {
    id: string;
    type: UpgradeStationType;
    x: number;
    z: number;
    radius: number;
    label: LocalizedText;
    /** Sector 1 military workbench lamp: only lights up when generator is running */
    requiresGeneratorLight?: boolean;
    /** Spawn a standalone 3D field workbench + lamp mesh at this station's coordinates */
    spawnWorkbenchVisual?: boolean;
}

export interface SpecialWeaponPickupDef {
    id: string;
    weaponId: WeaponID;
    x: number;
    z: number;
    clueLabel: LocalizedText;
}

export interface SectorNpcConfig {
    sectorIndex: number;
    npcs: NpcSpawnDef[];
    stations: UpgradeStationDef[];
    specialWeapon: SpecialWeaponPickupDef;
}

export interface ActiveWaypoint {
    id: string;
    x: number;
    z: number;
    label: string;
    color: 'purple' | 'gold';
}

export interface ActiveNpcDialogue {
    npcId: string;
    name: string;
    role: NpcRole;
    text: string;
    questStatus?: NpcQuestStatus;
    canTurnIn?: boolean;
    choices: Array<{
        id: string;
        label: string;
        action?: NpcDialogueChoice['action'];
        highlight?: 'purple' | 'gold' | 'white';
    }>;
}

export interface NpcRuntimeEntity {
    def: NpcSpawnDef;
    mesh: THREE.Group;
    markerMesh?: THREE.Object3D;
    x: number;
    y: number;
    z: number;
    rotY: number;
    hp: number;
    maxHp: number;
    behavior: NpcBehavior;
    questStatus: NpcQuestStatus;
    scriptTriggered: boolean;
    hasMetPlayer: boolean;
    /** Remaining time (seconds) zombies will feast on this corpse (15s on death) */
    feastTimer: number;
    barkTimer: number;
    animPhase: number;
    deadSettled: boolean;
    /** Chaser enemy references spawned for QUEST_RESCUE / scripted flight */
    pursuerCount: number;
    fleeTargetX: number;
    fleeTargetZ: number;
    followTimer?: number;
}
