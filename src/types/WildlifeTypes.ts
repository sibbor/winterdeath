import * as THREE from 'three';

/**
 * SMI Wildlife Species Enum (0..6)
 * Indexed directly into discoveredWildlife Uint8Array & lookup tables.
 */
export enum WildlifeSpecies {
    LYNX = 0,
    DEER = 1,
    MOOSE = 2,
    CAT = 3,
    DOG = 4,
    CROW = 5,
    FISH = 6,
    CHICKEN = 7,
    COUNT = 8
}

export enum WildlifeState {
    IDLE = 0,
    GRAZE = 1,
    ALERT = 2,
    FLEE = 3,
    PERCHED = 4,
    FLY_AWAY = 5,
    SWIM = 6,
    DEAD = 7,
    LOOTED = 8
}

export interface WildlifeSpeciesSpec {
    readonly id: WildlifeSpecies;
    readonly key: string;
    readonly maxHp: number;
    readonly walkSpeed: number;
    readonly fleeSpeed: number;
    readonly alertRadius: number;
    readonly fleeRadius: number;
    readonly hitRadius: number;
    readonly meatYield: number;
    readonly isFishYield: boolean;
    readonly eyeShineColor: number;
    readonly scale: number;
}

export const WILDLIFE_SPECS: ReadonlyArray<WildlifeSpeciesSpec> = [
    {
        id: WildlifeSpecies.LYNX,
        key: 'lynx',
        maxHp: 45,
        walkSpeed: 2.6,
        fleeSpeed: 11.5,
        alertRadius: 24,
        fleeRadius: 15,
        hitRadius: 0.9,
        meatYield: 2,
        isFishYield: false,
        eyeShineColor: 0xb8ff70,
        scale: 1.0
    },
    {
        id: WildlifeSpecies.DEER,
        key: 'deer',
        maxHp: 55,
        walkSpeed: 2.2,
        fleeSpeed: 12.0,
        alertRadius: 26,
        fleeRadius: 17,
        hitRadius: 1.05,
        meatYield: 2,
        isFishYield: false,
        eyeShineColor: 0xd8ff99,
        scale: 1.0
    },
    {
        id: WildlifeSpecies.MOOSE,
        key: 'moose',
        maxHp: 140,
        walkSpeed: 2.0,
        fleeSpeed: 9.2,
        alertRadius: 28,
        fleeRadius: 16,
        hitRadius: 1.55,
        meatYield: 4,
        isFishYield: false,
        eyeShineColor: 0xffe8a0,
        scale: 1.0
    },
    {
        id: WildlifeSpecies.CAT,
        key: 'cat',
        maxHp: 20,
        walkSpeed: 1.8,
        fleeSpeed: 9.0,
        alertRadius: 16,
        fleeRadius: 10,
        hitRadius: 0.65,
        meatYield: 1,
        isFishYield: false,
        eyeShineColor: 0xd8ff66,
        scale: 1.0
    },
    {
        id: WildlifeSpecies.DOG,
        key: 'dog',
        maxHp: 35,
        walkSpeed: 2.4,
        fleeSpeed: 10.2,
        alertRadius: 20,
        fleeRadius: 12,
        hitRadius: 0.85,
        meatYield: 2,
        isFishYield: false,
        eyeShineColor: 0xffd070,
        scale: 1.0
    },
    {
        id: WildlifeSpecies.CROW,
        key: 'crow',
        maxHp: 10,
        walkSpeed: 0.8,
        fleeSpeed: 14.0,
        alertRadius: 15,
        fleeRadius: 11,
        hitRadius: 0.65,
        meatYield: 1,
        isFishYield: false,
        eyeShineColor: 0xffdd99,
        scale: 1.0
    },
    {
        id: WildlifeSpecies.FISH,
        key: 'fish',
        maxHp: 10,
        walkSpeed: 1.6,
        fleeSpeed: 6.5,
        alertRadius: 7,
        fleeRadius: 4.5,
        hitRadius: 0.5,
        meatYield: 1,
        isFishYield: true,
        eyeShineColor: 0xaaddff,
        scale: 1.0
    },
    {
        id: WildlifeSpecies.CHICKEN,
        key: 'chicken',
        maxHp: 12,
        walkSpeed: 1.4,
        fleeSpeed: 7.4,
        alertRadius: 13,
        fleeRadius: 8.5,
        hitRadius: 0.65,
        meatYield: 1,
        isFishYield: false,
        eyeShineColor: 0xffe088,
        scale: 1.0
    }
];

export interface WildlifeRig {
    head?: THREE.Object3D;
    tail?: THREE.Object3D;
    rearSpine?: THREE.Object3D;
    legs?: THREE.Object3D[];
    legKnees?: THREE.Object3D[];
    hindHocks?: THREE.Object3D[];
    wingL?: THREE.Object3D;
    wingR?: THREE.Object3D;
    eyeShineMeshes?: THREE.Mesh[];
    breathOrigin?: THREE.Vector3;
}

export interface WildlifeEntity {
    id: number;
    species: WildlifeSpecies;
    state: WildlifeState;
    mesh: THREE.Group;
    rig: WildlifeRig;
    hp: number;
    maxHp: number;
    x: number;
    y: number;
    z: number;
    baseY: number;
    vx: number;
    vz: number;
    vy: number;
    rotY: number;
    targetRotY: number;
    spawnX: number;
    spawnZ: number;
    stateTimer: number;
    animPhase: number;
    breathTimer: number;
    groupId: number;
    hitFlashTimer: number;
    discovered: boolean;
    /** Used for fish swimming center & radius */
    swimRadius: number;
    /** True if crow is perched above ground (tree/lamp/wire) */
    perchedY: number;
}
