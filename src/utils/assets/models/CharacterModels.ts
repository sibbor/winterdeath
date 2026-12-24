import * as THREE from 'three';
import { GEOMETRY } from '../geometry';
import { PLAYER_CHARACTER, FLASHLIGHT, FamilyMemberID } from '../../../content/constants';
import { HoldableID, ToolID, WeaponID } from '../../../entities/player/CombatTypes';
import { WeaponHoldStyle, WeaponModels } from './WeaponModels';

export interface CharacterRig {
    hips: THREE.Group;
    torso: THREE.Group;
    head: THREE.Group;
    leftShoulder: THREE.Group;
    leftElbow: THREE.Group;
    leftHand: THREE.Group;
    rightShoulder: THREE.Group;
    rightElbow: THREE.Group;
    rightHand: THREE.Group;
    leftHip: THREE.Group;
    leftKnee: THREE.Group;
    rightHip: THREE.Group;
    rightKnee: THREE.Group;
    weaponMount: THREE.Group;
    weaponMeshes?: Map<HoldableID, { mesh: THREE.Group; muzzleOffset: THREE.Vector3; holdStyle: WeaponHoldStyle }>;
    activeWeaponId?: HoldableID;
    activeHoldStyle?: WeaponHoldStyle;
}

// Base height of adult character model (feet at -HALF_H, top of head at +HALF_H)
const HUMAN_HEIGHT = 2.75;
const HALF_H = HUMAN_HEIGHT * 0.5; // 1.375

// --- SHARED RESOURCES (Skapas bara en gång) ---
let cachedLaserAssets: { geometry: THREE.BufferGeometry; material: THREE.Material } | null = null;

const getLaserAssets = () => {
    if (cachedLaserAssets) return cachedLaserAssets;

    let texture: THREE.Texture | null = null;
    if (typeof document !== 'undefined') {
        const canvas = document.createElement('canvas');
        canvas.width = 4;
        canvas.height = 256;
        const ctx = canvas.getContext('2d')!;
        const grad = ctx.createLinearGradient(0, 0, 0, 256);

        // Dead Nation crisp red tactical laser sight
        grad.addColorStop(0, 'rgba(255, 60, 45, 0.95)');
        grad.addColorStop(0.45, 'rgba(255, 35, 25, 0.75)');
        grad.addColorStop(0.8, 'rgba(255, 20, 15, 0.22)');
        grad.addColorStop(1, 'rgba(255, 10, 10, 0)');

        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, 4, 256);
        texture = new THREE.CanvasTexture(canvas);
    }

    const geometry = new THREE.PlaneGeometry(0.045, 24);
    geometry.rotateX(-Math.PI / 2);
    geometry.translate(0, 0, 12);

    const material = new THREE.MeshBasicMaterial({
        map: texture,
        color: 0xff3322,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide
    });
    material.userData = { isSharedAsset: true };

    cachedLaserAssets = { geometry, material };
    return cachedLaserAssets;
};

// --- SHARED LOW-POLY GEOMETRIES FOR ARTICULATED CHARACTERS (Zero-GC reuse) ---
const CHAR_GEO = {
    // Head & facial features (faceted low-poly matching docs/*.png)
    head: new THREE.IcosahedronGeometry(0.28, 1),
    headChild: new THREE.IcosahedronGeometry(0.35, 1),
    jaw: new THREE.CylinderGeometry(0.17, 0.12, 0.14, 6),
    neck: new THREE.CylinderGeometry(0.11, 0.125, 0.16, 7),
    eye: new THREE.SphereGeometry(0.036, 6, 6),
    iris: new THREE.SphereGeometry(0.022, 6, 6),
    pupil: new THREE.SphereGeometry(0.013, 6, 6),
    brow: new THREE.BoxGeometry(0.088, 0.024, 0.028),
    nose: new THREE.ConeGeometry(0.036, 0.085, 4),
    mouth: new THREE.BoxGeometry(0.095, 0.026, 0.028),
    mustache: new THREE.BoxGeometry(0.135, 0.042, 0.042),
    ear: new THREE.DodecahedronGeometry(0.045, 0),

    // Torso & winter outerwear
    pelvis: new THREE.CylinderGeometry(0.29, 0.27, 0.22, 8),
    torso: new THREE.CylinderGeometry(0.36, 0.30, 0.80, 8),
    parkaSkirt: new THREE.CylinderGeometry(0.33, 0.39, 0.42, 8),
    pufferBand: new THREE.CylinderGeometry(0.37, 0.37, 0.15, 8),
    collar: new THREE.CylinderGeometry(0.21, 0.25, 0.16, 8),
    highCollar: new THREE.CylinderGeometry(0.24, 0.27, 0.22, 8),
    hood: new THREE.DodecahedronGeometry(0.26, 0),
    shirtV: new THREE.BoxGeometry(0.20, 0.64, 0.06),
    ribbedHem: new THREE.CylinderGeometry(0.31, 0.30, 0.10, 8),

    // Limbs (pivoted from top joints — with shoulder/elbow caps for organic silhouette)
    shoulderCap: new THREE.DodecahedronGeometry(0.148, 0),
    elbowCap: new THREE.DodecahedronGeometry(0.105, 0),
    upperArm: new THREE.CylinderGeometry(0.125, 0.105, 0.40, 8),
    forearm: new THREE.CylinderGeometry(0.102, 0.085, 0.38, 8),
    iceForearm: new THREE.CylinderGeometry(0.112, 0.092, 0.40, 6),
    hand: new THREE.DodecahedronGeometry(0.082, 0),
    mitten: new THREE.DodecahedronGeometry(0.095, 0),
    cuff: new THREE.CylinderGeometry(0.098, 0.098, 0.075, 7),
    ring: new THREE.TorusGeometry(0.022, 0.008, 4, 6),

    thigh: new THREE.CylinderGeometry(0.145, 0.12, 0.58, 7),
    shin: new THREE.CylinderGeometry(0.118, 0.10, 0.50, 7),
    boot: new THREE.BoxGeometry(0.20, 0.22, 0.33),
    bootCuff: new THREE.CylinderGeometry(0.115, 0.115, 0.09, 7),
    bootSole: new THREE.BoxGeometry(0.22, 0.06, 0.36),

    // Accessories & clothes details
    backpack: new THREE.BoxGeometry(0.46, 0.58, 0.24),
    strap: new THREE.BoxGeometry(0.08, 0.64, 0.055),
    pocket: new THREE.BoxGeometry(0.17, 0.19, 0.055),
    tag: new THREE.BoxGeometry(0.16, 0.06, 0.025),
    fannyPack: new THREE.BoxGeometry(0.34, 0.14, 0.15),
    fannyBelt: new THREE.CylinderGeometry(0.32, 0.32, 0.06, 8),
    zipper: new THREE.BoxGeometry(0.036, 0.78, 0.04),

    // Hair & Headwear
    beanie: new THREE.SphereGeometry(0.305, 10, 7, 0, Math.PI * 2, 0, Math.PI * 0.64),
    beanieRim: new THREE.TorusGeometry(0.285, 0.048, 6, 12),
    pomPom: new THREE.DodecahedronGeometry(0.09, 0),
    hairCap: new THREE.SphereGeometry(0.295, 9, 6, 0, Math.PI * 2, 0, Math.PI * 0.58),
    hairTuft: new THREE.DodecahedronGeometry(0.11, 0),
    hairCurl: new THREE.DodecahedronGeometry(0.10, 0),
    hairStrand: new THREE.ConeGeometry(0.065, 0.24, 5),
    hairLongBack: new THREE.BoxGeometry(0.48, 0.66, 0.14),
    hairLongSide: new THREE.BoxGeometry(0.11, 0.56, 0.16),
    bandanaKnot: new THREE.ConeGeometry(0.07, 0.22, 5),
    iceShard: new THREE.ConeGeometry(0.045, 0.16, 4),
};

function makeMat(color: number, roughness = 0.72, metalness = 0.05): THREE.MeshStandardMaterial {
    return new THREE.MeshStandardMaterial({
        color,
        roughness,
        metalness,
        flatShading: true
    });
}

function addPart(
    parent: THREE.Object3D,
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    x: number,
    y: number,
    z: number,
    rx = 0,
    ry = 0,
    rz = 0,
    sx = 1,
    sy = 1,
    sz = 1
): THREE.Mesh {
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, y, z);
    if (rx !== 0 || ry !== 0 || rz !== 0) mesh.rotation.set(rx, ry, rz);
    if (sx !== 1 || sy !== 1 || sz !== 1) mesh.scale.set(sx, sy, sz);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
}

interface CharacterStyle {
    id: FamilyMemberID | 'generic';
    skin: number;
    hair: number;
    eyeColor: number;
    jacket: number;
    jacketAccent: number;
    shirt: number;
    pants: number;
    boots: number;
    bootSole: number;
    bootCuff?: number;
    gloves: number;
    gloveCuff?: number;
    hasBackpack?: boolean;
    backpackColor?: number;
    hasParkaSkirt?: boolean;
    hasPufferBands?: boolean;
    hasOpenJacket?: boolean;
    hasHighCollar?: boolean;
    hasFannyPack?: boolean;
    hasZipper?: boolean;
    hasBeanie?: boolean;
    beanieColor?: number;
    hasPomPom?: boolean;
    hasBandana?: boolean;
    bandanaColor?: number;
    hairStyle: 'messy' | 'buzz' | 'curly' | 'long' | 'bangs';
    hasMustache?: boolean;
    hasStubble?: boolean;
    hasRedLips?: boolean;
    hasRings?: boolean;
    isChild?: boolean;
    hasIceArm?: boolean;
    hasWalkie?: boolean;
}

// Albedo colors are carefully tuned to match docs/*.png while staying clearly readable under camp firelight & winter night lighting.
const CHARACTER_STYLES: Record<string, CharacterStyle> = {
    [FamilyMemberID.ROBERT]: {
        id: FamilyMemberID.ROBERT,
        skin: 0xe0b292,
        hair: 0x916e47,
        eyeColor: 0x4580b5,
        jacket: 0x6e5139,          // Warm medium brown winter parka (Robban.jpg)
        jacketAccent: 0x543c29,
        shirt: 0x505a42,           // Olive turtleneck
        pants: 0x3a4759,           // Dark slate-blue winter pants
        boots: 0x5e3f2b,
        bootSole: 0x26211e,
        gloves: 0x333840,
        gloveCuff: 0xb32b2b,       // Signature red glove cuffs
        hasBackpack: true,
        backpackColor: 0x38485c,
        hasParkaSkirt: true,
        hairStyle: 'messy',
        hasMustache: true,
        hasStubble: true,
        hasWalkie: true,
    },
    [FamilyMemberID.ESMERALDA]: {
        id: FamilyMemberID.ESMERALDA,
        skin: 0xebbfa0,
        hair: 0xd46b2c,            // Vibrant copper-ginger curly hair (Esmeralda.png)
        eyeColor: 0x3c8a4b,
        jacket: 0x363c44,          // Charcoal-slate winter parka (readable in night lighting)
        jacketAccent: 0x272c33,
        shirt: 0x545944,           // Olive-brown turtleneck
        pants: 0x3d4854,
        boots: 0x61422c,
        bootSole: 0x25201d,
        gloves: 0x353b42,
        gloveCuff: 0xb02a2a,       // Red glove cuffs
        hasBackpack: true,
        backpackColor: 0x4b525c,
        hasParkaSkirt: true,
        hasBeanie: true,
        beanieColor: 0x454c54,     // Dark ribbed knit beanie
        hairStyle: 'curly',
        hasRedLips: true,
    },
    [FamilyMemberID.LOKE]: {
        id: FamilyMemberID.LOKE,
        skin: 0xe0b090,
        hair: 0x9e805d,            // Sandy-brown buzz cut (Loke.png)
        eyeColor: 0x38944c,
        jacket: 0x2f353f,          // Dark bomber jacket with popped collar & silver zipper
        jacketAccent: 0x22262e,
        shirt: 0x3b4048,
        pants: 0x2e4d7a,           // Baggy medium-navy blue jeans
        boots: 0x3262a8,           // Blue & white sneakers
        bootSole: 0xf0f4fa,        // Crisp white sneaker soles
        gloves: 0xe0b090,          // Bare left hand
        hasZipper: true,
        hasHighCollar: true,
        hairStyle: 'buzz',
        hasIceArm: true,           // Crystalline glowing ice right forearm & hand
    },
    [FamilyMemberID.NATHALIE]: {
        id: FamilyMemberID.NATHALIE,
        skin: 0xd49c6e,            // Warm olive-tan skin (Nathalie.png)
        hair: 0x1b1d22,            // Long straight jet-black hair
        eyeColor: 0x422f22,
        jacket: 0x4e6c3b,          // Forest-green cropped puffer jacket
        jacketAccent: 0x3b532c,
        shirt: 0x9da3a8,           // Light grey inner t-shirt
        pants: 0x282b32,           // Slim black pants
        boots: 0x734029,           // Reddish-brown winter boots
        bootSole: 0x241e1b,
        bootCuff: 0xdce2e8,        // White snow/fur boot cuffs
        gloves: 0xd49c6e,          // Bare hands with silver rings
        hasPufferBands: true,
        hasOpenJacket: true,
        hasFannyPack: true,
        hasBandana: true,
        bandanaColor: 0x5c6368,    // Grey camo bandana
        hairStyle: 'long',
        hasRedLips: true,
        hasRings: true,
    },
    [FamilyMemberID.JORDAN]: {
        id: FamilyMemberID.JORDAN,
        skin: 0xedc3a6,
        hair: 0x9c784e,            // Sandy-blonde bangs (Jordan.png)
        eyeColor: 0x697a42,
        jacket: 0x2c4060,          // Dark navy quilted puffer jacket
        jacketAccent: 0x20304a,
        shirt: 0x3b5070,
        pants: 0x30363f,           // Dark charcoal pants
        boots: 0x635043,
        bootSole: 0x9ca4ad,
        bootCuff: 0xaab2bc,        // Light grey boot cuffs
        gloves: 0x2d4468,          // Navy mittens
        hasPufferBands: true,
        hasBeanie: true,
        beanieColor: 0x485260,     // Chunky slate-grey knit beanie
        hasPomPom: true,           // Signature pom-pom
        hairStyle: 'bangs',
        isChild: true,
    }
};

function buildArticulatedHuman(style: CharacterStyle, isPlayer: boolean): { body: THREE.Group; rig: CharacterRig } {
    const body = new THREE.Group();

    const matSkin = makeMat(style.skin, 0.68, 0.02);
    const matHair = makeMat(style.hair, 0.82, 0.02);
    const matEye = makeMat(style.eyeColor, 0.25, 0.12);
    const matEyeWhite = makeMat(0xf7f7f7, 0.25, 0.0);
    const matPupil = makeMat(0x111216, 0.2, 0.1);
    const matJacket = makeMat(style.jacket, 0.76, 0.05);
    const matJacketAccent = makeMat(style.jacketAccent, 0.80, 0.05);
    const matShirt = makeMat(style.shirt, 0.82, 0.02);
    const matPants = makeMat(style.pants, 0.82, 0.02);
    const matBoots = makeMat(style.boots, 0.70, 0.06);
    const matBootSole = makeMat(style.bootSole, 0.82, 0.02);
    const matGloves = makeMat(style.gloves, 0.74, 0.05);
    const matTag = makeMat(0xdce2e8, 0.45, 0.12);

    const matIce = style.hasIceArm
        ? new THREE.MeshStandardMaterial({
            color: 0x9ce6ff,
            emissive: 0x2277a8,
            emissiveIntensity: 0.55,
            roughness: 0.18,
            metalness: 0.22,
            flatShading: true
        })
        : null;

    // --- ROOT HIPS (y = -0.12 so feet sit cleanly at y = -1.375) ---
    const hips = new THREE.Group();
    hips.name = 'hips';
    hips.position.set(0, -0.12, 0);
    body.add(hips);

    addPart(hips, CHAR_GEO.pelvis, matPants, 0, -0.02, 0);

    // --- 1. ARTICULATED LEGS & BOOTS ---
    const buildLeg = (side: -1 | 1): { hip: THREE.Group; knee: THREE.Group } => {
        const hip = new THREE.Group();
        hip.name = side === 1 ? 'leftHip' : 'rightHip';
        hip.position.set(side * 0.16, -0.02, 0);
        hips.add(hip);

        // Thigh (extends down from hip pivot)
        addPart(hip, CHAR_GEO.thigh, matPants, 0, -0.29, 0);

        // Knee pivot
        const knee = new THREE.Group();
        knee.name = side === 1 ? 'leftKnee' : 'rightKnee';
        knee.position.set(0, -0.58, 0);
        hip.add(knee);

        // Shin
        addPart(knee, CHAR_GEO.shin, matPants, 0, -0.25, 0);

        // Optional light boot cuff (Jordan / Nathalie)
        if (style.bootCuff) {
            addPart(knee, CHAR_GEO.bootCuff, makeMat(style.bootCuff, 0.82), 0, -0.44, 0);
        }

        // Boot & Sole (sole bottom at y = -0.655 -> total -1.375)
        addPart(knee, CHAR_GEO.boot, matBoots, 0, -0.525, 0.05);
        addPart(knee, CHAR_GEO.bootSole, matBootSole, 0, -0.625, 0.05);

        return { hip, knee };
    };

    const leftLeg = buildLeg(1);
    const rightLeg = buildLeg(-1);

    // --- 2. TORSO & WINTER OUTERWEAR ---
    const torso = new THREE.Group();
    torso.name = 'torso';
    torso.position.set(0, 0.02, 0);
    hips.add(torso);

    addPart(torso, CHAR_GEO.torso, matJacket, 0, 0.40, 0);

    if (style.hasParkaSkirt) {
        addPart(torso, CHAR_GEO.parkaSkirt, matJacket, 0, -0.02, 0);
        addPart(torso, CHAR_GEO.pocket, matJacketAccent, -0.18, 0.06, 0.35);
        addPart(torso, CHAR_GEO.pocket, matJacketAccent, 0.18, 0.06, 0.35);
    }

    if (style.hasPufferBands) {
        addPart(torso, CHAR_GEO.pufferBand, matJacket, 0, 0.62, 0);
        addPart(torso, CHAR_GEO.pufferBand, matJacketAccent, 0, 0.42, 0);
        addPart(torso, CHAR_GEO.pufferBand, matJacket, 0, 0.22, 0);
        addPart(torso, CHAR_GEO.pufferBand, matJacketAccent, 0, 0.04, 0);
    }

    if (style.hasOpenJacket) {
        // Light grey inner t-shirt visible in front opening (Nathalie)
        addPart(torso, CHAR_GEO.shirtV, matShirt, 0, 0.36, 0.365);
    }

    if (style.hasFannyPack) {
        const matFanny = makeMat(0x282c33, 0.7, 0.1);
        addPart(torso, CHAR_GEO.fannyBelt, matFanny, 0, -0.02, 0);
        addPart(torso, CHAR_GEO.fannyPack, matFanny, 0, -0.03, 0.36);
    }

    if (style.hasZipper) {
        addPart(torso, CHAR_GEO.zipper, makeMat(0xc5cdd6, 0.3, 0.65), 0, 0.38, 0.36, -0.06, 0, 0);
        addPart(torso, CHAR_GEO.ribbedHem, matJacketAccent, 0, 0.01, 0);
    }

    // Collar / High Popped Collar / Inner Turtleneck
    if (style.hasHighCollar) {
        addPart(torso, CHAR_GEO.highCollar, matJacketAccent, 0, 0.80, -0.02);
        addPart(torso, CHAR_GEO.collar, matShirt, 0, 0.78, 0.03);
    } else {
        addPart(torso, CHAR_GEO.collar, matShirt, 0, 0.80, 0.02);
    }

    // Name Tag on left chest (+X side)
    addPart(torso, CHAR_GEO.tag, matTag, 0.19, 0.60, 0.33, 0, 0.22, 0);

    // Backpack & Hood (Robert, Esmeralda)
    if (style.hasBackpack) {
        const matPack = makeMat(style.backpackColor ?? 0x38485c, 0.78, 0.06);
        addPart(torso, CHAR_GEO.backpack, matPack, 0, 0.44, -0.35);
        addPart(torso, CHAR_GEO.strap, matPack, -0.21, 0.44, 0.32, -0.06, 0, 0);
        addPart(torso, CHAR_GEO.strap, matPack, 0.21, 0.44, 0.32, -0.06, 0, 0);
        addPart(torso, CHAR_GEO.hood, matJacketAccent, 0, 0.79, -0.24, 0.2, 0, 0, 1.05, 0.75, 0.92);
    }

    // --- 3. ARTICULATED ARMS & HANDS ---
    const buildArm = (side: -1 | 1): { shoulder: THREE.Group; elbow: THREE.Group; hand: THREE.Group } => {
        const isRightArm = side === -1; // +Z forward => -X is right
        const useIce = isRightArm && matIce !== null;

        const shoulder = new THREE.Group();
        shoulder.name = isRightArm ? 'rightShoulder' : 'leftShoulder';
        shoulder.rotation.order = 'YXZ';
        shoulder.position.set(side * 0.42, 0.72, 0);
        torso.add(shoulder);

        // Sculpted shoulder cap + upper arm (always jacket)
        addPart(shoulder, CHAR_GEO.shoulderCap, matJacket, 0, 0.0, 0, 0, 0, 0, 1.0, 0.92, 1.0);
        addPart(shoulder, CHAR_GEO.upperArm, matJacket, 0, -0.20, 0);

        // Elbow pivot + joint cap
        const elbow = new THREE.Group();
        elbow.name = isRightArm ? 'rightElbow' : 'leftElbow';
        elbow.position.set(0, -0.39, 0);
        shoulder.add(elbow);

        // Forearm
        const forearmGeo = useIce ? CHAR_GEO.iceForearm : CHAR_GEO.forearm;
        const forearmMat = useIce ? matIce! : matJacket;
        addPart(elbow, CHAR_GEO.elbowCap, forearmMat, 0, 0.0, 0);
        addPart(elbow, forearmGeo, forearmMat, 0, -0.19, 0);

        if (useIce) {
            // Faceted crystalline ice spikes on Loke's right arm!
            addPart(elbow, CHAR_GEO.iceShard, matIce!, -0.09, -0.12, 0.04, 0.3, 0, 0.85);
            addPart(elbow, CHAR_GEO.iceShard, matIce!, -0.07, -0.24, -0.06, -0.3, 0, 0.7);
            addPart(elbow, CHAR_GEO.iceShard, matIce!, 0.06, -0.18, 0.07, 0.4, 0, -0.6);
        }

        if (style.gloveCuff && !useIce) {
            addPart(elbow, CHAR_GEO.cuff, makeMat(style.gloveCuff, 0.75), 0, -0.34, 0);
        }

        // Hand pivot
        const hand = new THREE.Group();
        hand.name = isRightArm ? 'rightHand' : 'leftHand';
        hand.position.set(0, -0.39, 0);
        elbow.add(hand);

        const handGeo = style.isChild ? CHAR_GEO.mitten : CHAR_GEO.hand;
        const handMat = useIce ? matIce! : matGloves;
        addPart(hand, handGeo, handMat, 0, -0.04, 0);

        if (style.hasRings && !useIce) {
            const matSilver = makeMat(0xd0d8e0, 0.25, 0.85);
            addPart(hand, CHAR_GEO.ring, matSilver, 0, -0.05, 0.065);
            addPart(hand, CHAR_GEO.ring, matSilver, side * 0.03, -0.06, 0.06);
        }

        return { shoulder, elbow, hand };
    };

    const leftArm = buildArm(1);
    const rightArm = buildArm(-1);

    // Weapon mount inside rightHand (rotated +90° X so when arm points forward along +Z, weapon +Z points straight ahead!)
    const weaponMount = new THREE.Group();
    weaponMount.name = 'weaponMount';
    weaponMount.position.set(0, -0.05, 0.03);
    weaponMount.rotation.set(Math.PI / 2, 0, 0);
    rightArm.hand.add(weaponMount);

    // Optional Walkie-Talkie for Robert in Camp (when not player-controlled)
    if (style.hasWalkie && !isPlayer) {
        const walkie = WeaponModels.createWeapon(ToolID.RADIO);
        walkie.mesh.scale.setScalar(1.05);
        weaponMount.add(walkie.mesh);
    }

    // --- 4. NECK & HEAD ---
    addPart(torso, CHAR_GEO.neck, matSkin, 0, 0.88, 0);

    const head = new THREE.Group();
    head.name = 'head';
    head.position.set(0, style.isChild ? 1.15 : 1.13, 0.02);
    torso.add(head);

    const headGeo = style.isChild ? CHAR_GEO.headChild : CHAR_GEO.head;
    addPart(head, headGeo, matSkin, 0, 0, 0, 0, 0, 0, 0.94, 1.06, 0.96);

    // Subtle angular chin/jaw for adults
    if (!style.isChild) {
        const jawMat = style.hasStubble ? makeMat(0xba8d70, 0.82, 0.02) : matSkin;
        addPart(head, CHAR_GEO.jaw, jawMat, 0, -0.17, 0.05);
    }

    // Ears
    const earX = style.isChild ? 0.31 : 0.255;
    addPart(head, CHAR_GEO.ear, matSkin, -earX, -0.01, -0.01);
    addPart(head, CHAR_GEO.ear, matSkin, earX, -0.01, -0.01);

    // Eyes, Brows, Nose, Mouth
    const eyeY = style.isChild ? 0.01 : 0.035;
    const eyeZ = style.isChild ? 0.30 : 0.245;
    const eyeX = style.isChild ? 0.115 : 0.095;
    const eyeScale = style.isChild ? 1.45 : 1.0;

    for (const side of [-1, 1]) {
        addPart(head, CHAR_GEO.eye, matEyeWhite, side * eyeX, eyeY, eyeZ, 0, 0, 0, eyeScale * 1.18, eyeScale, eyeScale * 0.55);
        addPart(head, CHAR_GEO.iris, matEye, side * eyeX, eyeY, eyeZ + 0.014 * eyeScale, 0, 0, 0, eyeScale, eyeScale, eyeScale * 0.7);
        addPart(head, CHAR_GEO.pupil, matPupil, side * eyeX, eyeY, eyeZ + 0.022 * eyeScale, 0, 0, 0, eyeScale, eyeScale, eyeScale * 0.6);
        addPart(head, CHAR_GEO.brow, matHair, side * eyeX, eyeY + 0.068 * (style.isChild ? 1.2 : 1), eyeZ + 0.008, 0, 0, side * -0.1);
    }

    addPart(head, CHAR_GEO.nose, matSkin, 0, -0.025, eyeZ + 0.02, Math.PI * 0.45, 0, 0);

    if (style.hasMustache) {
        addPart(head, CHAR_GEO.mustache, matHair, 0, -0.092, eyeZ + 0.012);
        addPart(head, CHAR_GEO.mouth, makeMat(0x9c6552, 0.7), 0, -0.125, eyeZ - 0.006, 0, 0, 0, 0.85, 0.8, 1);
    } else if (style.hasRedLips) {
        addPart(head, CHAR_GEO.mouth, makeMat(0xb82e30, 0.48), 0, -0.105, eyeZ - 0.002);
    } else {
        addPart(head, CHAR_GEO.mouth, makeMat(0xb07c68, 0.68), 0, -0.105, eyeZ - 0.004);
    }

    // --- 5. HAIR & HEADWEAR (Faithful to docs/*.png) ---
    if (style.hairStyle === 'buzz') {
        addPart(head, CHAR_GEO.hairCap, matHair, 0, 0.03, -0.015, -0.1, 0, 0, 1.01, 1.03, 1.01);
    } else if (style.hairStyle === 'messy') {
        // Robert's sculpted wavy/spiky dirty-blonde hair
        addPart(head, CHAR_GEO.hairCap, matHair, 0, 0.04, -0.015, -0.12, 0, 0, 1.06, 1.08, 1.05);
        addPart(head, CHAR_GEO.hairTuft, matHair, -0.09, 0.27, 0.10, 0.25, 0.2, 0.35, 1.15, 0.95, 1.0);
        addPart(head, CHAR_GEO.hairTuft, matHair, 0.08, 0.29, 0.07, -0.1, 0.4, -0.25, 1.2, 1.0, 1.0);
        addPart(head, CHAR_GEO.hairTuft, matHair, 0.0, 0.26, -0.12, -0.2, 0, 0, 1.2, 1.0, 1.1);
        addPart(head, CHAR_GEO.hairTuft, matHair, -0.17, 0.18, 0.02, 0, 0, 0.4, 0.85, 0.9, 0.9);
        addPart(head, CHAR_GEO.hairTuft, matHair, 0.17, 0.18, 0.02, 0, 0, -0.4, 0.85, 0.9, 0.9);
    } else if (style.hairStyle === 'curly') {
        // Esmeralda's wild cascading copper-ginger curls bursting from under beanie
        addPart(head, CHAR_GEO.hairCap, matHair, 0, 0.03, -0.02, -0.1, 0, 0, 1.05, 1.05, 1.05);
        for (const side of [-1, 1]) {
            addPart(head, CHAR_GEO.hairCurl, matHair, side * 0.27, 0.04, 0.04, 0.2, 0, side * 0.3);
            addPart(head, CHAR_GEO.hairCurl, matHair, side * 0.32, -0.08, 0.02, 0.1, 0, side * 0.5);
            addPart(head, CHAR_GEO.hairCurl, matHair, side * 0.30, -0.20, -0.03, -0.1, 0, side * 0.35);
            addPart(head, CHAR_GEO.hairStrand, matHair, side * 0.36, -0.14, 0.06, 0.1, 0, side * 0.65);
            addPart(head, CHAR_GEO.hairStrand, matHair, side * 0.24, -0.28, 0.04, 0.2, 0, side * 0.25);
        }
        addPart(head, CHAR_GEO.hairLongBack, matHair, 0, -0.15, -0.20, 0.12, 0, 0, 1.05, 0.72, 1.1);
    } else if (style.hairStyle === 'long') {
        // Nathalie's long straight jet-black hair framing face & back
        addPart(head, CHAR_GEO.hairCap, matHair, 0, 0.03, -0.015, -0.1, 0, 0, 1.04, 1.04, 1.04);
        addPart(head, CHAR_GEO.hairLongBack, matHair, 0, -0.26, -0.20, 0.08, 0, 0);
        addPart(head, CHAR_GEO.hairLongSide, matHair, -0.24, -0.21, 0.04, 0, 0, 0.08);
        addPart(head, CHAR_GEO.hairLongSide, matHair, 0.24, -0.21, 0.04, 0, 0, -0.08);
    } else if (style.hairStyle === 'bangs') {
        // Jordan's sandy-blonde bangs peeking out from under the beanie
        addPart(head, CHAR_GEO.hairTuft, matHair, -0.09, 0.16, 0.26, 0.25, 0, 0.3, 1.0, 0.55, 0.7);
        addPart(head, CHAR_GEO.hairTuft, matHair, 0.07, 0.16, 0.26, 0.25, 0, -0.3, 0.95, 0.55, 0.7);
        addPart(head, CHAR_GEO.hairTuft, matHair, 0.0, 0.17, 0.27, 0.2, 0, 0.1, 0.85, 0.5, 0.65);
    }

    if (style.hasBeanie) {
        const matBeanie = makeMat(style.beanieColor ?? 0x454c54, 0.86, 0.02);
        const beanieScale = style.isChild ? 1.22 : 1.04;
        addPart(head, CHAR_GEO.beanie, matBeanie, 0, 0.08, -0.015, -0.18, 0, 0, beanieScale, beanieScale * 1.12, beanieScale);
        addPart(head, CHAR_GEO.beanieRim, matBeanie, 0, 0.11, 0.0, Math.PI * 0.44, 0, 0, beanieScale, beanieScale, beanieScale);
        if (style.hasPomPom) {
            addPart(head, CHAR_GEO.pomPom, matBeanie, 0, 0.44, -0.08, 0, 0, 0, 1.15, 1.15, 1.15);
        }
    }

    if (style.hasBandana) {
        const matBandana = makeMat(style.bandanaColor ?? 0x5c6368, 0.84, 0.02);
        addPart(head, CHAR_GEO.beanie, matBandana, 0, 0.06, -0.015, -0.18, 0, 0, 1.05, 0.94, 1.05);
        addPart(head, CHAR_GEO.beanieRim, matBandana, 0, 0.10, 0.0, Math.PI * 0.44, 0, 0, 1.04, 1.04, 0.85);
        // Knotted bandana tails at back of head
        addPart(head, CHAR_GEO.bandanaKnot, matBandana, -0.06, 0.02, -0.33, -0.6, 0, 0.35);
        addPart(head, CHAR_GEO.bandanaKnot, matBandana, 0.06, 0.02, -0.33, -0.6, 0, -0.35);
    }

    const rig: CharacterRig = {
        hips,
        torso,
        head,
        leftShoulder: leftArm.shoulder,
        leftElbow: leftArm.elbow,
        leftHand: leftArm.hand,
        rightShoulder: rightArm.shoulder,
        rightElbow: rightArm.elbow,
        rightHand: rightArm.hand,
        leftHip: leftLeg.hip,
        leftKnee: leftLeg.knee,
        rightHip: rightLeg.hip,
        rightKnee: rightLeg.knee,
        weaponMount,
        activeWeaponId: isPlayer ? WeaponID.SMG : (style.hasWalkie ? ToolID.RADIO : WeaponID.NONE),
        activeHoldStyle: isPlayer ? WeaponHoldStyle.TWO_HAND_RIFLE : (style.hasWalkie ? WeaponHoldStyle.RADIO : WeaponHoldStyle.NONE),
    };

    body.userData.rig = rig;
    return { body, rig };
}

const ALL_PLAYER_HOLDABLES: HoldableID[] = [
    WeaponID.SMG,
    WeaponID.SHOTGUN,
    WeaponID.RIFLE,
    WeaponID.PISTOL,
    WeaponID.REVOLVER,
    WeaponID.GRENADE,
    WeaponID.MOLOTOV,
    WeaponID.FLASHBANG,
    WeaponID.MINIGUN,
    WeaponID.FLAMETHROWER,
    WeaponID.ARC_CANNON,
    ToolID.RADIO,
];

export const CharacterModels = {

    createFlashlight: (): THREE.SpotLight => {
        const flashlight = new THREE.SpotLight(
            FLASHLIGHT.color,
            FLASHLIGHT.intensity,
            FLASHLIGHT.distance,
            FLASHLIGHT.angle,
            FLASHLIGHT.penumbra,
            FLASHLIGHT.decay
        );
        flashlight.name = FLASHLIGHT.name;
        flashlight.position.set(FLASHLIGHT.position.x, FLASHLIGHT.position.y, FLASHLIGHT.position.z);
        flashlight.target.position.set(FLASHLIGHT.targetPosition.x, FLASHLIGHT.targetPosition.y, FLASHLIGHT.targetPosition.z);
        flashlight.target.name = FLASHLIGHT.name + '_target';
        flashlight.castShadow = FLASHLIGHT.castShadows;
        flashlight.shadow.camera.near = FLASHLIGHT.cameraNear;
        flashlight.shadow.camera.far = FLASHLIGHT.cameraFar;
        flashlight.shadow.bias = FLASHLIGHT.shadowBias;
        flashlight.shadow.mapSize.set(FLASHLIGHT.shadowMapSize, FLASHLIGHT.shadowMapSize);

        // Dead Nation volumetric flashlight beam cone (soft additive haze cutting through winter night)
        if (typeof document !== 'undefined') {
            const coneLen = 15.0;
            const coneRadius = Math.tan(FLASHLIGHT.angle * 0.62) * coneLen;
            const coneGeo = new THREE.ConeGeometry(coneRadius, coneLen, 20, 1, true);
            // Tip at origin (0,0,0), expanding forward along +Z
            coneGeo.translate(0, -coneLen * 0.5, 0);
            coneGeo.rotateX(-Math.PI * 0.5);

            const canvas = document.createElement('canvas');
            canvas.width = 4;
            canvas.height = 128;
            const ctx = canvas.getContext('2d')!;
            const grad = ctx.createLinearGradient(0, 0, 0, 128);
            grad.addColorStop(0.0, 'rgba(220, 238, 255, 0.24)');
            grad.addColorStop(0.25, 'rgba(200, 226, 255, 0.13)');
            grad.addColorStop(0.7, 'rgba(180, 210, 255, 0.04)');
            grad.addColorStop(1.0, 'rgba(160, 195, 255, 0.0)');
            ctx.fillStyle = grad;
            ctx.fillRect(0, 0, 4, 128);

            const beamTex = new THREE.CanvasTexture(canvas);
            const coneMat = new THREE.MeshBasicMaterial({
                map: beamTex,
                color: 0xd8ecff,
                transparent: true,
                opacity: 0.75,
                blending: THREE.AdditiveBlending,
                depthWrite: false,
                side: THREE.DoubleSide
            });
            const beamCone = new THREE.Mesh(coneGeo, coneMat);
            beamCone.name = 'FLASHLIGHT_BEAM';
            beamCone.position.set(0, -0.35, 0.25);
            beamCone.rotation.x = 0.08;
            beamCone.renderOrder = 45;
            flashlight.add(beamCone);
            flashlight.userData.beamCone = beamCone;
        }

        flashlight.userData.isFlashlight = true;
        flashlight.userData.isPlayer = true;
        flashlight.target.userData.isPlayer = true;

        return flashlight;
    },

    /**
     * Zero-GC active weapon toggle on the player's articulated rig.
     * Switches visible 3D weapon mesh, updates holdStyle, and snaps barrelTip + laserSight to the active muzzle.
     */
    setActiveWeapon: (
        rig: CharacterRig | null | undefined,
        weaponId: HoldableID,
        nodes?: { barrelTip?: THREE.Object3D | null; laserSight?: THREE.Mesh | null } | null
    ) => {
        if (!rig || !rig.weaponMeshes) return;
        if (rig.activeWeaponId === weaponId) return;

        rig.activeWeaponId = weaponId;
        let activeEntry: { mesh: THREE.Group; muzzleOffset: THREE.Vector3; holdStyle: WeaponHoldStyle } | undefined;

        rig.weaponMeshes.forEach((entry, id) => {
            const isSelected = id === weaponId;
            entry.mesh.visible = isSelected;
            if (isSelected) activeEntry = entry;
        });

        if (activeEntry) {
            rig.activeHoldStyle = activeEntry.holdStyle;
            if (nodes?.barrelTip) {
                nodes.barrelTip.position.copy(activeEntry.muzzleOffset);
            }
            if (nodes?.laserSight) {
                nodes.laserSight.position.copy(activeEntry.muzzleOffset);
                const showLaser =
                    activeEntry.holdStyle === WeaponHoldStyle.TWO_HAND_RIFLE ||
                    activeEntry.holdStyle === WeaponHoldStyle.ONE_HAND_PISTOL ||
                    activeEntry.holdStyle === WeaponHoldStyle.HEAVY_UNDERSLUNG;
                nodes.laserSight.userData.weaponSupportsLaser = showLaser;
            }
        } else {
            rig.activeHoldStyle = WeaponHoldStyle.NONE;
        }
    },

    createPlayer: (): THREE.Group => {
        const group = new THREE.Group();
        group.userData = {
            isPlayer: true,
            id: `player_${PLAYER_CHARACTER.name}`,
            baseScale: 1.0,
            baseY: 0
        };

        const { body, rig } = buildArticulatedHuman(CHARACTER_STYLES[FamilyMemberID.ROBERT], true);
        body.position.y = HALF_H;
        body.userData = {
            isBody: true,
            isPlayer: true,
            baseY: HALF_H,
            baseScale: 1.0,
            rig
        };
        group.add(body);

        // Pre-allocate all 12 holdable 3D weapon models inside weaponMount (Zero-GC runtime swap)
        const gunContainer = rig.weaponMount;
        gunContainer.name = 'gun';
        const weaponMeshes = new Map<HoldableID, { mesh: THREE.Group; muzzleOffset: THREE.Vector3; holdStyle: WeaponHoldStyle }>();

        for (let i = 0; i < ALL_PLAYER_HOLDABLES.length; i++) {
            const wid = ALL_PLAYER_HOLDABLES[i];
            const res = WeaponModels.createWeapon(wid);
            res.mesh.visible = wid === WeaponID.SMG;
            gunContainer.add(res.mesh);
            weaponMeshes.set(wid, res);
        }
        rig.weaponMeshes = weaponMeshes;

        const defaultMuzzle = weaponMeshes.get(WeaponID.SMG)!.muzzleOffset;

        // Shared barrelTip node inside weaponMount (snapped to active weapon's muzzle)
        const barrelTip = new THREE.Object3D();
        barrelTip.name = 'barrelTip';
        barrelTip.position.copy(defaultMuzzle);
        gunContainer.add(barrelTip);

        // Laser sight mounted directly on weaponMount so it follows weapon aim & muzzle accurately
        const assets = getLaserAssets();
        const laserSight = new THREE.Mesh(assets.geometry, assets.material);
        laserSight.position.copy(defaultMuzzle);
        laserSight.frustumCulled = false;
        laserSight.renderOrder = 1000;
        (laserSight.material as THREE.Material).depthTest = true;
        laserSight.userData.isLaserSight = true;
        laserSight.userData.weaponSupportsLaser = true;
        laserSight.name = 'laserSight';
        gunContainer.add(laserSight);

        // Set initial combat ready arm pose so even frame 0 looks natural
        rig.rightShoulder.rotation.set(-1.22, 0.08, 0.05);
        rig.rightElbow.rotation.set(-0.35, 0, 0);
        rig.leftShoulder.rotation.set(-1.05, -0.52, -0.18);
        rig.leftElbow.rotation.set(-0.55, 0, 0);

        // Subtle player silhouette rim/fill light attached to player group (stays with player, not reparented onto vehicles)
        const rimFill = new THREE.PointLight(0xb8d4f0, 2.4, 9.5, 1.8);
        rimFill.name = 'PLAYER_RIM_LIGHT';
        rimFill.position.set(0.2, 3.0, 0.2);
        rimFill.castShadow = false;
        group.add(rimFill);

        return group;
    },

    createFamilyMember: (memberData: any): THREE.Group => {
        const group = new THREE.Group();
        const isAnimal = memberData.race === 'animal';
        const rawScale = memberData.scale || 1.0;
        // Gently lift child visual scale so Jordan (0.5 -> 0.65) and Loke (0.7 -> 0.80) read well next to camp & world props
        const scale = isAnimal ? rawScale * 2.0 : (0.30 + rawScale * 0.70);
        const geometryHeight = isAnimal ? 0.5 : HUMAN_HEIGHT;
        const baseY = geometryHeight / 2;

        let body: THREE.Object3D;
        let rig: CharacterRig | undefined;
        const style = CHARACTER_STYLES[memberData.id];

        if (!isAnimal && style) {
            const built = buildArticulatedHuman(style, false);
            body = built.body;
            rig = built.rig;
        } else {
            const geo = isAnimal ? GEOMETRY.petBody : GEOMETRY.human;
            const mat = new THREE.MeshStandardMaterial({ color: memberData.color.num, roughness: 0.5 });
            const mesh = new THREE.Mesh(geo, mat);
            mesh.castShadow = true;

            if (isAnimal) {
                const tail = new THREE.Mesh(GEOMETRY.petTail, mat);
                tail.castShadow = true;
                mesh.add(tail);
            }
            body = mesh;
        }

        body.position.y = baseY;
        body.userData = {
            isBody: true,
            geometryHeight,
            baseY,
            baseScale: 1.0,
            rig
        };

        group.scale.setScalar(scale);

        const uniqueId = memberData.id !== 'player' ? `family_${memberData.id}` : `player_${memberData.name}`;
        group.userData = {
            id: uniqueId,
            type: 'family',
            race: memberData.race,
            name: memberData.name,
            title: memberData.title,
            geometryHeight,
            isFamilyMember: true,
            baseScale: scale,
            baseY: 0,
            rig
        };

        group.add(body);
        return group;
    }
};
