/**
 * Centralized SMI (Small Integer) enums for the Audio and FX systems.
 * These are used to achieve O(1) contiguous array lookups and bypass string hashing.
 *
 * Group allocation intervals:
 * [1 - 39]   : UI Systems
 * [40 - 59]  : General Gameplay & World Interactions
 * [60 - 79]  : Explosions & Elemental Hazards
 * [80 - 119] : Weapons, Ballistics & Systems
 * [120 - 159]: Footstep Materials
 * [160 - 199]: Surface Impact Decal Responses
 * [200 - 249]: Enemy Entities & AI Vocals
 * [250 - 299]: Player & NPC State Vocals
 * [300 - 349]: Vehicles, Machinery & Mechanical Components
 * [350 - 399]: Ambient Environments & Loops
 */
export const MAX_SOUND_ID = 512;

export enum AudioBus {
    MASTER = 0,
    MUSIC = 1,
    AMBIENT = 2,
    SFX_WEAPONS = 3,
    SFX_ENEMIES = 4,
    SFX_WORLD = 5,
    VOICE = 6,
    UI = 7
}

export enum AudioSnapshot {
    GAMEPLAY = 0,
    CUTSCENE = 1,
    PAUSED = 2,
    CRITICAL_HP = 3,
    UNDERWATER = 4,
    FLASHBANG = 5
}

export enum SoundID {
    NONE = 0,

    // --- INTERVAL [1 - 39]: SYSTEM USER INTERFACE ---
    UI_HOVER = 1,
    UI_CLICK = 2,
    UI_CONFIRM = 3,
    UI_PICKUP = 4,
    LEVEL_UP = 5,
    UI_UPGRADE = 6,
    UI_OPEN_SCREEN = 7,
    UI_CLOSE_SCREEN = 8,
    UI_CHIME = 9,
    UI_VICTORY = 10,
    UI_DEFEAT = 11,
    UI_DISCOVERY = 12,
    UI_CHALLENGE = 13,

    // --- INTERVAL [40 - 59]: GENERAL GAMEPLAY & WORLD ---
    CHEST_OPEN = 40,
    LOOT_SCRAP = 41,
    DOOR_OPEN = 42,
    DOOR_SHUT = 43,
    DOOR_KNOCK = 44,
    OWL_HOOT = 45,
    BIRD_AMBIENCE = 46,

    // --- INTERVAL [60 - 79]: EXPLOSIONS & ELEMENTAL HAZARDS ---
    EXPLOSION = 60,
    GRENADE_IMPACT = 61,
    MOLOTOV_IMPACT = 62,
    FLASHBANG_IMPACT = 63,
    WATER_EXPLOSION = 64,
    WATER_SPLASH = 65,
    FIRE_IGNITE = 66,
    FIRE_ZONE_LOOP = 67,
    FLASHBANG_RING = 68,
    SHRAPNEL = 69,
    ICE_SHATTER_ERUPT = 70,

    // --- INTERVAL [80 - 119]: WEAPONS, BALLISTICS & SYSTEMS ---
    SHOT_PISTOL = 80,
    SHOT_SMG = 81,
    SHOT_RIFLE = 82,
    SHOT_REVOLVER = 83,
    SHOT_SHOTGUN = 84,
    SHOT_MINIGUN = 85,
    SHOT_ARC_CANNON = 86,
    SHOT_FLAMETHROWER = 87,
    WEAPON_EMPTY = 88,
    WEAPON_RELOAD = 89,
    WEAPON_SWITCH = 90,
    PASSIVE_GAINED = 91,
    BUFF_GAINED = 92,
    DEBUFF_GAINED = 93,
    STEAM_HISS = 94,
    HEARTBEAT = 95,
    DODGE = 96,
    WEAPON_THROW = 97,
    WEAPON_SHELL_CASING = 98,
    FLAMETHROWER_IGNITE = 99,
    ARC_CHAIN_ZAP = 100,
    COMBAT_PARRY = 101,
    GORE_GIB_EXPLODE = 102,
    GORE_LAND_SPLAT = 103,
    BODY_FALL_SNOW = 104,
    BODY_FALL_WATER = 105,
    SHOT_CRYO_CANNON = 106,
    CRYO_IGNITE = 107,

    // --- INTERVAL [120 - 159]: GAMEPLAY FOOTSTEPS ---
    FOOTSTEP_SNOW = 120,
    FOOTSTEP_METAL = 121,
    FOOTSTEP_WOOD = 122,
    FOOTSTEP_WATER = 123,
    FOOTSTEP_DIRT = 124,
    FOOTSTEP_GRAVEL = 125,
    FOOTSTEP_VEGETATION = 126,
    FOOTSTEP_ASPHALT = 127,
    FOOTSTEP_CONCRETE = 128,
    FOOTSTEP_HEAVY = 129,

    // --- INTERVAL [160 - 199]: GAMEPLAY SURFACE IMPACTS ---
    IMPACT_FLESH = 160,
    IMPACT_METAL = 161,
    IMPACT_WOOD = 162,
    IMPACT_CONCRETE = 163,
    IMPACT_STONE = 164,
    IMPACT_WATER = 165,
    IMPACT_GLASS = 166,
    IMPACT_SNOW = 167,
    IMPACT_DIRT = 168,
    IMPACT_PLANT = 169,

    // --- INTERVAL [200 - 249]: ENEMY ENTITIES & AI VOCALS ---
    ZOMBIE_GROWL_WALKER = 200,
    ZOMBIE_GROWL_RUNNER = 201,
    ZOMBIE_GROWL_TANK = 202,
    ZOMBIE_GROWL_BLOATER = 203,
    ZOMBIE_ATTACK_HIT = 204,
    ZOMBIE_ATTACK_BITE = 205,
    ZOMBIE_ATTACK_SMASH = 206,
    ZOMBIE_ATTACK_SCREECH = 207,
    ZOMBIE_DEATH_SHOT = 208,
    ZOMBIE_DEATH_EXPLODE = 209,
    ZOMBIE_DEATH_BURN = 210,
    BOSS_ATTACK_ELECTRIC_BEAM = 211,
    BOSS_ATTACK_MAGNETIC_CHAIN = 212,
    BOSS_ATTACK_FREEZE_JUMP = 213,
    BOSS_ATTACK_SCREECH = 214,
    ZOMBIE_DEATH_ELECTROCUTED = 215,
    ZOMBIE_DEATH_DROWN = 216,
    ZOMBIE_IDLE_GROAN = 217,
    BOSS_ELECTRIC_CHARGE = 218,

    // --- INTERVAL [250 - 299]: PLAYER & NPC STATE VOCALS ---
    VO_PLAYER_HURT = 250,
    VO_PLAYER_DEATH = 251,
    VO_PLAYER_COUGH = 252,
    VO_FAMILY_CRY = 253,
    VO_FAMILY_CHEER = 254,
    VO_FAMILY_KISS = 255,

    // --- INTERVAL [300 - 349]: VEHICLES & MACHINERY ---
    VEHICLE_ENGINE_BOAT = 300,
    VEHICLE_ENGINE_CAR = 301,
    VEHICLE_SKID = 302,
    VEHICLE_IMPACT = 303,
    VEHICLE_ENGINE_TRUCK = 304,
    VEHICLE_ENGINE_TRACTOR = 305,
    VEHICLE_START = 306,
    VEHICLE_AIR_BRAKE = 307,
    VEHICLE_SKID_SNOW = 308,

    // --- INTERVAL [350 - 399]: ENVIRONMENTAL LOOP AMBIENTS ---
    AMBIENT_WIND = 350,
    AMBIENT_STORM = 351,
    AMBIENT_CAVE = 352,
    AMBIENT_METAL = 353,
    AMBIENT_FIRE = 354,
    RADIO = 355,
    AMBIENT_FOREST = 356,
    AMBIENT_SCRAPYARD = 357,
    AMBIENT_WATER_SHORE = 358
}

/**
 * Precomputed O(1) SoundID -> AudioBus routing lookup table (Zero-GC).
 */
export const SOUND_BUS_MAP = new Uint8Array(MAX_SOUND_ID);
for (let id = 0; id < MAX_SOUND_ID; id++) {
    if (id >= 1 && id <= 39) {
        SOUND_BUS_MAP[id] = AudioBus.UI;
    } else if (id === SoundID.OWL_HOOT || id === SoundID.BIRD_AMBIENCE) {
        SOUND_BUS_MAP[id] = AudioBus.AMBIENT;
    } else if (id >= 40 && id <= 59) {
        SOUND_BUS_MAP[id] = AudioBus.SFX_WORLD;
    } else if (id === SoundID.PASSIVE_GAINED || id === SoundID.BUFF_GAINED || id === SoundID.DEBUFF_GAINED) {
        SOUND_BUS_MAP[id] = AudioBus.UI;
    } else if (id === SoundID.HEARTBEAT || id === SoundID.RADIO) {
        SOUND_BUS_MAP[id] = AudioBus.VOICE;
    } else if (id === SoundID.FIRE_ZONE_LOOP) {
        SOUND_BUS_MAP[id] = AudioBus.SFX_WORLD;
    } else if (id >= 60 && id <= 119) {
        SOUND_BUS_MAP[id] = AudioBus.SFX_WEAPONS;
    } else if (id >= 120 && id <= 199) {
        SOUND_BUS_MAP[id] = AudioBus.SFX_WORLD;
    } else if (id >= 200 && id <= 249) {
        SOUND_BUS_MAP[id] = AudioBus.SFX_ENEMIES;
    } else if (id >= 250 && id <= 299) {
        SOUND_BUS_MAP[id] = AudioBus.VOICE;
    } else if (id >= 300 && id <= 349) {
        SOUND_BUS_MAP[id] = AudioBus.SFX_WORLD;
    } else if (id >= 350 && id <= 399) {
        SOUND_BUS_MAP[id] = AudioBus.AMBIENT;
    } else {
        SOUND_BUS_MAP[id] = AudioBus.SFX_WORLD;
    }
}

export enum ToneType {
    SINE = 0,
    SQUARE = 1,
    SAWTOOTH = 2,
    TRIANGLE = 3
}

export enum FXID {
    NONE = 0,
    BLOOD_SPLATTER = 1,
    BLOOD_DRIP = 2,
    SPARK = 3,
    SMOKE = 4,
    FIRE_PULSE = 5,
    MUZZLE_FLASH = 6,
    GROUND_IMPACT = 7,
    SHOCKWAVE = 8,
    DASH_TRAIL = 9
}

export enum MusicID {
    NONE = 0,
    PROLOGUE = 1,
    EPILOGUE = 2,
    GAMEPLAY_TENSE = 3,
    BOSS_FIGHT = 4,
    CAMP_CALM = 5,
    DEATH_SCREEN = 6
}
