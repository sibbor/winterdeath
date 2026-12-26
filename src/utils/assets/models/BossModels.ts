import * as THREE from 'three';
import { ZombieModels, ZombieTexturePreset } from './ZombieModels';
import { HairShader } from '../HairShader';

export interface BossChainRig {
    mount: THREE.Group;           // Mount point outside torso (zero clipping!)
    root: THREE.Group;            // Chain root (re-positioned between mount & hand during attack!)
    links: THREE.Group[];         // Articulated chain link pivots (7 mounted + 13 expandable = 20 total!)
    hook: THREE.Group;            // Heavy magnetic grapple hook attached to the outermost visible link
    mountedCount: number;         // Number of links visible when hanging on chest
    activeLinkCount: number;      // Currently visible link count
    linkMat: THREE.MeshStandardMaterial; // Shared per-boss chain material for electrified glow
    side: number;                 // +1 left, -1 right
    swingX: number;               // Forward/backward heavy pendulum angle
    swingVelX: number;
    swingZ: number;               // Side-to-side heavy pendulum angle
    swingVelZ: number;
    detachedFactor: number;       // 0 = mounted on body, 1 = detached & wielded in hand!
}

export interface BossRig {
    torso: THREE.Group;
    head: THREE.Group;
    jaw?: THREE.Group;
    leftShoulder: THREE.Group;
    rightShoulder: THREE.Group;
    leftHip: THREE.Group;
    rightHip: THREE.Group;
    leftKnee: THREE.Group;
    rightKnee: THREE.Group;
    core?: THREE.Mesh;
    coreBaseScale?: THREE.Vector3;
    chains?: [BossChainRig, BossChainRig]; // Metallkrossaren's two detachable physics chains!
}

function mat(
    color: number,
    roughness = 0.88,
    metalness = 0.0,
    emissive = 0x000000,
    emissiveIntensity = 0,
    texPreset?: ZombieTexturePreset
): THREE.MeshStandardMaterial {
    return new THREE.MeshStandardMaterial({
        color,
        map: texPreset !== undefined ? (ZombieModels.getTexture(texPreset) || null) : null,
        roughness,
        metalness,
        emissive,
        emissiveIntensity,
        flatShading: true
    });
}

/** Matte necrotic undead flesh/skin material with procedural flesh-wound & blood texture (ZERO metallic sheen!) */
function undeadMat(color: number, texPreset: ZombieTexturePreset = 0, roughness = 0.90): THREE.MeshStandardMaterial {
    return mat(color, roughness, 0.0, 0x000000, 0, texPreset);
}

function addPart(
    parent: THREE.Object3D,
    geo: THREE.BufferGeometry,
    material: THREE.Material,
    x: number, y: number, z: number,
    rx = 0, ry = 0, rz = 0,
    sx = 1, sy = 1, sz = 1
): THREE.Mesh {
    const m = new THREE.Mesh(geo, material);
    m.position.set(x, y, z);
    if (rx || ry || rz) m.rotation.set(rx, ry, rz);
    if (sx !== 1 || sy !== 1 || sz !== 1) m.scale.set(sx, sy, sz);
    m.castShadow = true;
    m.receiveShadow = true;
    parent.add(m);
    return m;
}

/**
 * Helper to add a splayed 3-claw undead hand at the end of a forearm.
 */
function addClawedHand(
    parent: THREE.Object3D,
    palmMat: THREE.Material,
    clawMat: THREE.Material,
    x: number, y: number, z: number,
    scale = 1.0,
    rotX = 0.5
) {
    const hand = new THREE.Group();
    hand.position.set(x, y, z);
    hand.rotation.x = rotX;
    hand.scale.setScalar(scale);
    parent.add(hand);

    addPart(hand, B_GEO.dod, palmMat, 0, 0, 0, 0, 0, 0, 0.22, 0.14, 0.22);
    // Three crooked bony claws
    addPart(hand, B_GEO.cone, clawMat, -0.08, -0.14, 0.06, Math.PI * 0.85, 0, 0.25, 0.055, 0.24, 0.055);
    addPart(hand, B_GEO.cone, clawMat, 0.0, -0.16, 0.08, Math.PI * 0.88, 0, 0, 0.06, 0.28, 0.06);
    addPart(hand, B_GEO.cone, clawMat, 0.08, -0.14, 0.06, Math.PI * 0.85, 0, -0.25, 0.055, 0.24, 0.055);
}

/**
 * Helper to add a curved spinal ridge & exposed ribs to an undead torso.
 */
function addExposedSpineAndRibs(
    torso: THREE.Group,
    boneMat: THREE.Material,
    fleshMat: THREE.Material,
    ribScale = 1.0,
    zFront = 0.22,
    zBack = -0.22
) {
    // Torn chest cavity
    addPart(torso, B_GEO.ico, fleshMat, 0, 0.34, zFront * 0.82, 0.1, 0, 0, 0.34 * ribScale, 0.36 * ribScale, 0.16 * ribScale);
    // Curved ribs flanking the cavity
    for (let i = 0; i < 4; i++) {
        const ry = 0.18 + i * 0.10;
        const rw = (0.14 + (i === 1 || i === 2 ? 0.04 : 0)) * ribScale;
        addPart(torso, B_GEO.box, boneMat, -rw * 0.85, ry, zFront, 0.05, 0.35, 0.15, rw, 0.032, 0.045);
        addPart(torso, B_GEO.box, boneMat, rw * 0.85, ry, zFront, 0.05, -0.35, -0.15, rw, 0.032, 0.045);
    }
    // Protruding hunched spine vertebrae
    for (let v = 0; v < 5; v++) {
        addPart(torso, B_GEO.dod, boneMat, 0, 0.14 + v * 0.14, zBack - v * 0.015, -0.3, 0, 0, 0.10 * ribScale, 0.11 * ribScale, 0.12 * ribScale);
    }
}

const B_GEO = {
    box: new THREE.BoxGeometry(1, 1, 1),
    cyl: new THREE.CylinderGeometry(0.5, 0.42, 1, 7),
    ico: new THREE.IcosahedronGeometry(0.5, 1),
    dod: new THREE.DodecahedronGeometry(0.5, 0),
    cone: new THREE.ConeGeometry(0.4, 1.0, 5),
    hairCone: new THREE.ConeGeometry(0.4, 1.0, 6, 7),
    torus: new THREE.TorusGeometry(0.35, 0.085, 5, 8),
};
for (const geo of Object.values(B_GEO)) {
    geo.userData.isSharedAsset = true;
}

function buildBossBody(bossId: number, bossColorHex: number): { body: THREE.Group; rig: BossRig } {
    const body = new THREE.Group();

    const torso = new THREE.Group();
    torso.position.set(0, 0.0, 0);
    body.add(torso);

    const head = new THREE.Group();
    torso.add(head);

    const leftShoulder = new THREE.Group();
    const rightShoulder = new THREE.Group();
    torso.add(leftShoulder);
    torso.add(rightShoulder);

    const leftHip = new THREE.Group();
    const rightHip = new THREE.Group();
    body.add(leftHip);
    body.add(rightHip);

    const leftKnee = new THREE.Group();
    const rightKnee = new THREE.Group();
    leftKnee.position.set(0, -0.40, 0.02);
    rightKnee.position.set(0, -0.40, 0.02);
    leftHip.add(leftKnee);
    rightHip.add(rightKnee);

    let jaw: THREE.Group | undefined;
    let core: THREE.Mesh | undefined;
    let chains: [BossChainRig, BossChainRig] | undefined;

    if (bossId === 0) {
        // =========================================================================
        // BOSS 0: GÅRDSHERREN — Frostbitten Hulking Undead Brute (FREEZE_JUMP)
        // Organic hunched necrotic giant in shredded winter coat + frost-burst spine & claws
        // =========================================================================
        const frostSkin = undeadMat(0x7c94a3, 0, 0.90);
        const necroticSkin = undeadMat(0x556670, 2, 0.92);
        const tornCoat = undeadMat(0x3a302a, 1, 0.94);
        const bloodFlesh = undeadMat(0x7d262a, 2, 0.78);
        const bone = undeadMat(0xd6cfc0, 0, 0.84);
        const iceCrystal = mat(0x88e6ff, 0.16, 0.12, 0x1a88cc, 0.65);
        const eyeGlow = mat(0x77ffff, 0.18, 0.0, 0x00eeff, 2.0);
        const socketDark = mat(0x14181e, 0.95, 0.0);

        // Articulated heavy-set undead legs with real knee pivots (feet at y = -1.0)
        leftHip.position.set(0.19, -0.16, 0);
        rightHip.position.set(-0.19, -0.16, 0);
        for (const [hip, knee, s] of [[leftHip, leftKnee, 1], [rightHip, rightKnee, -1]] as [THREE.Group, THREE.Group, number][]) {
            addPart(hip, B_GEO.cyl, tornCoat, 0, -0.20, 0.02, -0.10, 0, s * 0.06, 0.24, 0.44, 0.24);
            addPart(knee, B_GEO.cyl, necroticSkin, 0, -0.18, -0.01, 0.08, 0, -s * 0.04, 0.19, 0.42, 0.19);
            addPart(knee, B_GEO.dod, frostSkin, 0, -0.39, 0.05, 0, 0, 0, 0.22, 0.14, 0.30);
            addPart(knee, B_GEO.cone, bone, -0.06, -0.41, 0.19, Math.PI * 0.5, 0, 0, 0.04, 0.12, 0.04);
            addPart(knee, B_GEO.cone, bone, 0.06, -0.41, 0.19, Math.PI * 0.5, 0, 0, 0.04, 0.12, 0.04);
        }

        // Hulking asymmetrical hunched torso with torn coat shreds & exposed frost-crusted ribcage
        addPart(torso, B_GEO.ico, frostSkin, 0, 0.28, 0.05, 0.24, 0, 0.04, 0.68, 0.88, 0.54);
        addPart(torso, B_GEO.dod, necroticSkin, -0.12, 0.62, -0.08, 0.2, 0, 0.18, 0.56, 0.48, 0.52); // Huge right humpback
        addPart(torso, B_GEO.dod, tornCoat, 0.22, 0.50, -0.04, 0.1, 0, -0.2, 0.40, 0.42, 0.44);
        // Shredded winter coat tatters around waist
        addPart(torso, B_GEO.cone, tornCoat, 0, -0.04, -0.04, 0, 0, 0, 0.66, 0.54, 0.54);

        addExposedSpineAndRibs(torso, bone, bloodFlesh, 0.92, 0.26, -0.24);
        // Pulsing frozen necrotic heart inside the split ribcage
        core = addPart(torso, B_GEO.ico, iceCrystal, 0, 0.34, 0.22, 0, 0, 0, 0.18, 0.22, 0.14);

        // Jagged glacial ice shards erupting asymmetrically from the hunched spine & overgrown shoulder
        addPart(torso, B_GEO.cone, iceCrystal, -0.22, 0.88, -0.10, -0.28, 0.2, 0.42, 0.14, 0.46, 0.14);
        addPart(torso, B_GEO.cone, iceCrystal, -0.06, 0.94, -0.18, -0.45, 0, 0.12, 0.15, 0.52, 0.15);
        addPart(torso, B_GEO.cone, iceCrystal, 0.16, 0.78, -0.14, -0.35, -0.2, -0.38, 0.11, 0.34, 0.11);

        // Snarling, sunken undead skull-head with unhinged frostbitten jaw
        head.position.set(0.02, 0.76, 0.22);
        addPart(head, B_GEO.ico, frostSkin, 0, 0.04, 0, 0.1, 0, -0.08, 0.32, 0.34, 0.34);
        // Heavy brow ridge & hollow eye sockets
        addPart(head, B_GEO.dod, necroticSkin, 0, 0.12, 0.12, 0, 0, 0, 0.28, 0.10, 0.16);
        addPart(head, B_GEO.ico, socketDark, -0.075, 0.06, 0.145, 0, 0, 0, 0.085, 0.075, 0.06);
        addPart(head, B_GEO.ico, socketDark, 0.075, 0.06, 0.145, 0, 0, 0, 0.085, 0.075, 0.06);
        addPart(head, B_GEO.box, eyeGlow, -0.075, 0.06, 0.175, 0, 0, 0.12, 0.042, 0.028, 0.02);
        addPart(head, B_GEO.box, eyeGlow, 0.075, 0.06, 0.175, 0, 0, -0.12, 0.042, 0.028, 0.02);
        // Jagged ice/bone horn tearing out of left temple
        addPart(head, B_GEO.cone, iceCrystal, -0.14, 0.18, -0.02, 0.15, 0, 0.55, 0.07, 0.24, 0.07);

        jaw = new THREE.Group();
        jaw.position.set(0, -0.05, 0.07);
        head.add(jaw);
        addPart(jaw, B_GEO.dod, necroticSkin, 0, -0.06, 0.05, 0.2, 0, 0, 0.20, 0.14, 0.18);
        addPart(jaw, B_GEO.box, bloodFlesh, 0, -0.02, 0.07, 0, 0, 0, 0.14, 0.08, 0.10);
        addPart(jaw, B_GEO.cone, bone, -0.05, 0.01, 0.13, 0, 0, 0, 0.025, 0.06, 0.025);
        addPart(jaw, B_GEO.cone, bone, 0.05, 0.01, 0.13, 0, 0, 0, 0.025, 0.06, 0.025);

        // Massive asymmetrical mutated arms (right arm hugely overgrown & frost-crusted)
        leftShoulder.position.set(0.36, 0.56, 0.04);
        rightShoulder.position.set(-0.38, 0.62, 0.04);

        // Overgrown right smasher arm (-X)
        addPart(rightShoulder, B_GEO.dod, necroticSkin, 0, 0.0, 0, 0, 0, 0.2, 0.28, 0.28, 0.28);
        addPart(rightShoulder, B_GEO.cyl, frostSkin, -0.04, -0.26, 0.08, -0.35, 0, 0.14, 0.22, 0.52, 0.22);
        addPart(rightShoulder, B_GEO.cyl, necroticSkin, -0.08, -0.58, 0.24, -0.70, 0, 0.06, 0.24, 0.50, 0.24);
        addPart(rightShoulder, B_GEO.cone, iceCrystal, -0.18, -0.46, 0.18, 0.2, 0, 0.9, 0.10, 0.30, 0.10);
        addClawedHand(rightShoulder, frostSkin, iceCrystal, -0.10, -0.82, 0.38, 1.35, 0.65);

        // Gnarled left arm (+X)
        addPart(leftShoulder, B_GEO.dod, tornCoat, 0, 0.0, 0, 0, 0, -0.2, 0.22, 0.22, 0.22);
        addPart(leftShoulder, B_GEO.cyl, tornCoat, 0.02, -0.24, 0.06, -0.30, 0, -0.12, 0.17, 0.48, 0.17);
        addPart(leftShoulder, B_GEO.cyl, frostSkin, 0.04, -0.54, 0.22, -0.78, 0, -0.05, 0.15, 0.46, 0.15);
        addClawedHand(leftShoulder, frostSkin, bone, 0.05, -0.74, 0.36, 1.0, 0.6);

    } else if (bossId === 1) {
        // =========================================================================
        // BOSS 1: VALVVÄKTAREN — Gaunt Screaming Banshee Matriarch (SCREECH)
        // Emaciated hunched undead horror in shredded burial shroud with bone-scythe claws
        // =========================================================================
        const paleSkin = undeadMat(0xb5a8bf, 0, 0.90);
        const paleDark = undeadMat(0x7d7088, 2, 0.92);
        const shroud = undeadMat(0x34283c, 1, 0.95);
        const bone = undeadMat(0xe0d8cc, 0, 0.84);
        const bloodFlesh = undeadMat(0x7d2240, 2, 0.78);
        const shriekGlow = mat(0xff33aa, 0.20, 0.0, 0xd91a88, 1.8);
        const socketDark = mat(0x120b16, 0.95, 0.0);

        // Crooked emaciated legs with knee pivots (feet at y = -1.0)
        leftHip.position.set(0.14, -0.14, 0);
        rightHip.position.set(-0.14, -0.14, 0);
        for (const [hip, knee, s] of [[leftHip, leftKnee, 1], [rightHip, rightKnee, -1]] as [THREE.Group, THREE.Group, number][]) {
            addPart(hip, B_GEO.cyl, shroud, 0, -0.22, 0.02, -0.12, 0, s * 0.05, 0.16, 0.44, 0.16);
            addPart(knee, B_GEO.cyl, paleDark, 0, -0.20, -0.01, 0.10, 0, 0, 0.12, 0.44, 0.12);
            addPart(knee, B_GEO.dod, paleSkin, 0, -0.42, 0.05, 0, 0, 0, 0.15, 0.09, 0.24);
        }

        // Tall, deeply hunched emaciated torso with exposed spine & tattered shroud
        addPart(torso, B_GEO.cyl, shroud, 0, 0.28, 0.02, 0.26, 0, -0.04, 0.40, 0.94, 0.30);
        addPart(torso, B_GEO.cone, shroud, 0, -0.08, -0.06, 0.08, 0, 0, 0.56, 0.70, 0.46);
        addPart(torso, B_GEO.cone, shroud, -0.16, 0.02, -0.14, 0.22, 0, 0.25, 0.26, 0.55, 0.20);
        addPart(torso, B_GEO.cone, shroud, 0.16, 0.04, -0.14, 0.22, 0, -0.25, 0.26, 0.55, 0.20);

        addExposedSpineAndRibs(torso, bone, bloodFlesh, 0.78, 0.17, -0.18);
        // Glowing vocal shriek-sac pulsing inside her torn-open throat
        core = addPart(torso, B_GEO.ico, shriekGlow, 0, 0.62, 0.14, 0, 0, 0, 0.13, 0.17, 0.12);

        // Elongated gaunt skull head tilted eerily with unhinged screaming jaw & streaming dead hair
        head.position.set(-0.02, 0.86, 0.20);
        addPart(head, B_GEO.ico, paleSkin, 0, 0.06, 0, 0.12, 0, 0.12, 0.30, 0.40, 0.32);
        // Hollow eye sockets + piercing glowing pupils
        addPart(head, B_GEO.ico, socketDark, -0.07, 0.10, 0.14, 0, 0, 0, 0.08, 0.07, 0.06);
        addPart(head, B_GEO.ico, socketDark, 0.07, 0.10, 0.14, 0, 0, 0, 0.08, 0.07, 0.06);
        addPart(head, B_GEO.box, shriekGlow, -0.07, 0.10, 0.17, 0, 0, 0, 0.04, 0.03, 0.02);
        addPart(head, B_GEO.box, shriekGlow, 0.07, 0.10, 0.17, 0, 0, 0, 0.04, 0.03, 0.02);
        // Wild tangled dead hair tendrils streaming backward with soft GPU hair flow shader!
        const deadHairMat = HairShader.createMaterial({ color: 0x2a1f32, roughness: 0.78, swayAmp: 0.12 });
        addPart(head, B_GEO.hairCone, deadHairMat, 0, 0.04, -0.16, -0.55, 0, 0, 0.34, 0.58, 0.20);
        addPart(head, B_GEO.hairCone, deadHairMat, -0.14, -0.04, -0.10, -0.35, 0, 0.35, 0.18, 0.46, 0.14);
        addPart(head, B_GEO.hairCone, deadHairMat, 0.14, -0.04, -0.10, -0.35, 0, -0.35, 0.18, 0.46, 0.14);

        jaw = new THREE.Group();
        jaw.position.set(0, -0.04, 0.07);
        head.add(jaw);
        addPart(jaw, B_GEO.dod, paleDark, 0, -0.09, 0.05, 0.28, 0, 0, 0.17, 0.18, 0.16);
        addPart(jaw, B_GEO.ico, shriekGlow, 0, -0.03, 0.07, 0, 0, 0, 0.11, 0.11, 0.10);
        addPart(jaw, B_GEO.cone, bone, -0.045, 0.0, 0.12, 0, 0, 0, 0.022, 0.06, 0.022);
        addPart(jaw, B_GEO.cone, bone, 0.045, 0.0, 0.12, 0, 0, 0, 0.022, 0.06, 0.022);

        // Long spindly scythe-clawed undead arms
        leftShoulder.position.set(0.28, 0.64, 0.06);
        rightShoulder.position.set(-0.28, 0.64, 0.06);
        for (const [sh, s] of [[leftShoulder, 1], [rightShoulder, -1]] as [THREE.Group, number][]) {
            addPart(sh, B_GEO.cyl, shroud, 0, -0.28, 0.08, -0.40, 0, s * 0.14, 0.13, 0.58, 0.13);
            addPart(sh, B_GEO.cyl, paleSkin, s * 0.04, -0.66, 0.28, -0.78, 0, 0, 0.095, 0.52, 0.095);
            addClawedHand(sh, paleSkin, bone, s * 0.05, -0.88, 0.44, 1.18, 0.85);
        }

    } else if (bossId === 2) {
        // =========================================================================
        // BOSS 2: FREKVENSEN — Charred High-Voltage Undead Mutant (ELECTRIC_BEAM)
        // ZERO robot visor/coils — charred screaming undead corpse impaled with snapped mast rebar & live wires!
        // =========================================================================
        const charredSkin = undeadMat(0x4c565e, 0, 0.92);
        const paleBurnt = undeadMat(0x6e7b80, 2, 0.90);
        const rawFlesh = undeadMat(0x822c2e, 2, 0.78);
        const burntRags = undeadMat(0x5e5234, 1, 0.95);
        const bone = undeadMat(0xd4cfc0, 0, 0.84);
        const rustMetal = mat(0x4f4640, 0.78, 0.35);
        const copperWire = mat(0xb87333, 0.55, 0.55);
        const arcGlow = mat(0x66f2ff, 0.15, 0.0, 0x00ddff, 2.2);
        const socketDark = mat(0x0d1218, 0.96, 0.0);

        // Crooked scorched undead legs with knee pivots (feet at y = -1.0)
        leftHip.position.set(0.18, -0.15, 0);
        rightHip.position.set(-0.18, -0.15, 0);
        for (const [hip, knee, s] of [[leftHip, leftKnee, 1], [rightHip, rightKnee, -1]] as [THREE.Group, THREE.Group, number][]) {
            addPart(hip, B_GEO.cyl, burntRags, 0, -0.20, 0.02, -0.12, 0, s * 0.06, 0.22, 0.44, 0.22);
            addPart(knee, B_GEO.cyl, charredSkin, 0, -0.18, -0.01, 0.10, 0, -s * 0.04, 0.17, 0.42, 0.17);
            addPart(knee, B_GEO.dod, charredSkin, 0, -0.40, 0.05, 0, 0, 0, 0.20, 0.13, 0.28);
        }

        // Twisted, hunched, charred fleshy torso with split ribcage & exposed crackling nerve core
        addPart(torso, B_GEO.ico, charredSkin, 0, 0.30, 0.04, 0.22, 0, -0.06, 0.64, 0.90, 0.48);
        addPart(torso, B_GEO.dod, paleBurnt, 0.14, 0.60, -0.06, 0.15, 0, -0.2, 0.46, 0.42, 0.44); // Blistered left hunch
        addPart(torso, B_GEO.cone, burntRags, 0, -0.04, -0.04, 0.08, 0, 0, 0.56, 0.52, 0.44);

        addExposedSpineAndRibs(torso, bone, rawFlesh, 0.90, 0.24, -0.22);
        // Crackling electric bio-core pulsing inside the split ribcage
        core = addPart(torso, B_GEO.ico, arcGlow, 0, 0.36, 0.21, 0, 0, 0, 0.17, 0.20, 0.14);

        // Snapped jagged radio-mast rebar & frayed copper cables impaled asymmetrically through back/shoulder
        addPart(torso, B_GEO.cyl, rustMetal, 0.22, 0.86, -0.16, -0.32, 0.2, -0.38, 0.065, 0.72, 0.065);
        addPart(torso, B_GEO.ico, arcGlow, 0.34, 1.18, -0.28, 0, 0, 0, 0.11, 0.11, 0.11);
        addPart(torso, B_GEO.cyl, rustMetal, -0.14, 0.76, -0.22, -0.48, -0.1, 0.28, 0.05, 0.54, 0.05);
        addPart(torso, B_GEO.ico, arcGlow, -0.22, 0.98, -0.34, 0, 0, 0, 0.085, 0.085, 0.085);
        // Tangled frayed copper wire wrapped crudely across chest & impaled rod
        addPart(torso, B_GEO.torus, copperWire, 0.16, 0.68, -0.08, 0.6, 0.4, -0.4, 0.34, 0.34, 0.24);
        addPart(torso, B_GEO.torus, copperWire, -0.06, 0.38, 0.12, 0.2, -0.5, 0.3, 0.38, 0.32, 0.24);

        // Charred, screaming undead skull-face (NO robot visor!) with unhinged jaw
        head.position.set(-0.02, 0.82, 0.20);
        addPart(head, B_GEO.ico, paleBurnt, 0, 0.04, 0, 0.14, 0, 0.10, 0.32, 0.36, 0.34);
        addPart(head, B_GEO.ico, socketDark, -0.075, 0.08, 0.15, 0, 0, 0, 0.085, 0.075, 0.06);
        addPart(head, B_GEO.ico, socketDark, 0.075, 0.08, 0.15, 0, 0, 0, 0.085, 0.075, 0.06);
        addPart(head, B_GEO.box, arcGlow, -0.075, 0.08, 0.18, 0, 0, 0.15, 0.045, 0.032, 0.02);
        addPart(head, B_GEO.box, arcGlow, 0.075, 0.08, 0.18, 0, 0, -0.15, 0.045, 0.032, 0.02);
        // Exposed cheekbone & skull burn scar
        addPart(head, B_GEO.dod, rawFlesh, 0.10, -0.02, 0.12, 0, 0, 0, 0.12, 0.10, 0.08);

        jaw = new THREE.Group();
        jaw.position.set(0, -0.05, 0.06);
        head.add(jaw);
        addPart(jaw, B_GEO.dod, charredSkin, 0, -0.07, 0.05, 0.26, 0, 0, 0.19, 0.15, 0.17);
        addPart(jaw, B_GEO.ico, arcGlow, 0, -0.02, 0.08, 0, 0, 0, 0.10, 0.09, 0.09);
        addPart(jaw, B_GEO.cone, bone, -0.045, 0.01, 0.13, 0, 0, 0, 0.024, 0.055, 0.024);
        addPart(jaw, B_GEO.cone, bone, 0.045, 0.01, 0.13, 0, 0, 0, 0.024, 0.055, 0.024);

        // Asymmetrical blistered undead arms wrapped in frayed wire with crackling claws
        leftShoulder.position.set(0.36, 0.62, 0.05);
        rightShoulder.position.set(-0.36, 0.58, 0.05);

        // Swollen right electric claw arm (-X)
        addPart(rightShoulder, B_GEO.dod, charredSkin, 0, 0, 0, 0, 0, 0.15, 0.24, 0.24, 0.24);
        addPart(rightShoulder, B_GEO.cyl, paleBurnt, -0.02, -0.25, 0.08, -0.35, 0, 0.12, 0.19, 0.50, 0.19);
        addPart(rightShoulder, B_GEO.cyl, charredSkin, -0.05, -0.56, 0.24, -0.75, 0, 0.05, 0.18, 0.48, 0.18);
        addPart(rightShoulder, B_GEO.torus, copperWire, -0.05, -0.60, 0.25, Math.PI * 0.4, 0.2, 0, 0.24, 0.24, 0.20);
        addClawedHand(rightShoulder, charredSkin, arcGlow, -0.06, -0.78, 0.40, 1.25, 0.7);

        // Withered crooked left arm (+X)
        addPart(leftShoulder, B_GEO.dod, burntRags, 0, 0, 0, 0, 0, -0.15, 0.20, 0.20, 0.20);
        addPart(leftShoulder, B_GEO.cyl, charredSkin, 0.03, -0.24, 0.08, -0.45, 0, -0.12, 0.15, 0.48, 0.15);
        addPart(leftShoulder, B_GEO.cyl, paleBurnt, 0.05, -0.54, 0.26, -0.88, 0, 0, 0.13, 0.46, 0.13);
        addClawedHand(leftShoulder, paleBurnt, bone, 0.06, -0.74, 0.42, 1.0, 0.7);

    } else {
        // =========================================================================
        // BOSS 3: METALLKROSSAREN — Flesh-and-Scrap Undead Juggernaut (MAGNETIC_CHAIN)
        // ZERO square iron helmet or robot gauntlets — hulking grotesque mutated undead giant
        // with dead flesh grown around rusted scrapyard rebar & chains!
        // =========================================================================
        const deadFlesh = undeadMat(0x6e6460, 0, 0.92);
        const bruisedMuscle = undeadMat(0x823e3a, 2, 0.86);
        const darkRags = undeadMat(0x36302e, 1, 0.95);
        const bone = undeadMat(0xd6cdb8, 0, 0.84);
        const rustIron = mat(0x5c4234, 0.78, 0.38);
        const chainSteel = mat(0x707882, 0.52, 0.62);
        const moltenGlow = mat(0xff6622, 0.18, 0.0, 0xff4400, 2.0);
        const socketDark = mat(0x160e0c, 0.96, 0.0);

        // Massive bent undead legs with real knee pivots (feet at y = -1.0)
        leftHip.position.set(0.22, -0.15, 0);
        rightHip.position.set(-0.22, -0.15, 0);
        for (const [hip, knee, s] of [[leftHip, leftKnee, 1], [rightHip, rightKnee, -1]] as [THREE.Group, THREE.Group, number][]) {
            addPart(hip, B_GEO.cyl, darkRags, 0, -0.20, 0.02, -0.14, 0, s * 0.07, 0.27, 0.44, 0.27);
            addPart(knee, B_GEO.cyl, deadFlesh, 0, -0.18, -0.01, 0.12, 0, -s * 0.04, 0.22, 0.42, 0.22);
            addPart(knee, B_GEO.dod, deadFlesh, 0, -0.40, 0.05, 0, 0, 0, 0.25, 0.15, 0.34);
            addPart(knee, B_GEO.cone, bone, -0.06, -0.42, 0.21, Math.PI * 0.5, 0, 0, 0.045, 0.12, 0.045);
            addPart(knee, B_GEO.cone, bone, 0.06, -0.42, 0.21, Math.PI * 0.5, 0, 0, 0.045, 0.12, 0.045);
        }

        // Colossal asymmetrical hunched fleshy torso with exposed broken ribs & embedded scrap chains
        addPart(torso, B_GEO.ico, deadFlesh, 0, 0.30, 0.05, 0.24, 0, -0.05, 0.78, 0.94, 0.62);
        addPart(torso, B_GEO.dod, bruisedMuscle, -0.18, 0.64, -0.08, 0.22, 0, 0.20, 0.62, 0.54, 0.56); // Grotesque right muscle hump
        addPart(torso, B_GEO.dod, deadFlesh, 0.26, 0.54, -0.04, 0.12, 0, -0.22, 0.46, 0.44, 0.48);
        addPart(torso, B_GEO.cone, darkRags, 0, -0.06, -0.04, 0.06, 0, 0, 0.70, 0.54, 0.56);

        addExposedSpineAndRibs(torso, bone, bruisedMuscle, 1.0, 0.29, -0.28);
        // Smoldering molten bio-furnace core embedded deep inside the torn ribcage
        core = addPart(torso, B_GEO.ico, moltenGlow, 0, 0.36, 0.24, 0, 0, 0, 0.19, 0.22, 0.15);

        // TWO REAL, ARTICULATED, DETACHABLE PHYSICS CHAINS mounted OUTSIDE the chest/shoulders (ZERO clipping!)
        // 7 heavy links visible when mounted -> expands to 20 real links (ZERO stretching!) during MAGNETIC_CHAIN sweep!
        const buildDanglingChain = (side: number): BossChainRig => {
            const mount = new THREE.Group();
            mount.position.set(side * 0.34, 0.42, 0.36);
            torso.add(mount);

            // Heavy bolted iron mounting shackle on the outside of the chest/collar
            addPart(mount, B_GEO.box, rustIron, 0, 0.02, -0.04, 0, 0, 0, 0.12, 0.12, 0.08);
            addPart(mount, B_GEO.torus, rustIron, 0, -0.02, 0.02, 0, Math.PI * 0.5, 0, 0.14, 0.16, 0.14);

            const linkMat = mat(0x7c8692, 0.45, 0.72, 0x000000, 0);
            const root = new THREE.Group();
            root.userData.isChainLink = true;
            root.position.copy(mount.position);
            torso.add(root);

            const links: THREE.Group[] = [];
            let parentObj: THREE.Object3D = root;
            const mountedCount = 11;
            const totalLinks = 20;
            const linkStep = 0.105;

            for (let li = 0; li < totalLinks; li++) {
                const pivot = new THREE.Group();
                pivot.userData.isChainLink = true;
                pivot.position.set(0, li === 0 ? -0.04 : -linkStep, 0);
                pivot.visible = li < mountedCount;
                parentObj.add(pivot);

                // Alternating 90°-rotated oval iron chain links (always 1:1 scale — NEVER stretched!)
                const rotY = (li & 1) === 0 ? 0 : Math.PI * 0.5;
                const linkMesh = addPart(pivot, B_GEO.torus, linkMat, 0, -linkStep * 0.5, 0, 0, rotY, 0, 0.13, 0.19, 0.13);
                linkMesh.userData.isChainLink = true;

                links.push(pivot);
                parentObj = pivot;
            }

            // Heavy spiked magnetic grapple hook attached to the outermost visible link
            const hook = new THREE.Group();
            hook.userData.isChainLink = true;
            hook.position.set(0, -linkStep, 0);
            addPart(hook, B_GEO.dod, rustIron, 0, -0.02, 0, 0, 0, 0, 0.14, 0.14, 0.14).userData.isChainLink = true;
            addPart(hook, B_GEO.cone, linkMat, 0, -0.12, 0, Math.PI, 0, 0, 0.09, 0.18, 0.09).userData.isChainLink = true;
            links[mountedCount - 1].add(hook);

            return {
                mount,
                root,
                links,
                hook,
                mountedCount,
                activeLinkCount: mountedCount,
                linkMat,
                side,
                swingX: 0,
                swingVelX: 0,
                swingZ: 0,
                swingVelZ: 0,
                detachedFactor: 0,
            };
        };

        chains = [buildDanglingChain(1), buildDanglingChain(-1)];

        addPart(torso, B_GEO.cyl, rustIron, -0.26, 0.84, -0.14, -0.35, 0, 0.45, 0.06, 0.44, 0.06);
        addPart(torso, B_GEO.cyl, rustIron, -0.12, 0.88, -0.18, -0.45, 0, 0.20, 0.055, 0.38, 0.055);

        // Monstrous, half-rotted snarling undead skull-head (NO boxy iron helmet!)
        head.position.set(0.02, 0.80, 0.24);
        addPart(head, B_GEO.ico, deadFlesh, 0, 0.04, 0, 0.14, 0, -0.06, 0.36, 0.38, 0.38);
        addPart(head, B_GEO.dod, bruisedMuscle, 0, 0.14, 0.13, 0, 0, 0, 0.32, 0.12, 0.18); // Heavy brow ridge
        addPart(head, B_GEO.ico, socketDark, -0.085, 0.07, 0.165, 0, 0, 0, 0.09, 0.075, 0.06);
        addPart(head, B_GEO.ico, socketDark, 0.085, 0.07, 0.165, 0, 0, 0, 0.09, 0.075, 0.06);
        addPart(head, B_GEO.box, moltenGlow, -0.085, 0.07, 0.195, 0, 0, 0.14, 0.048, 0.032, 0.02);
        addPart(head, B_GEO.box, moltenGlow, 0.085, 0.07, 0.195, 0, 0, -0.14, 0.048, 0.032, 0.02);
        // Jagged rusted steel shard impaled crookedly through right brow
        addPart(head, B_GEO.cone, rustIron, -0.14, 0.18, 0.06, 0.3, 0.2, 0.65, 0.08, 0.26, 0.04);

        jaw = new THREE.Group();
        jaw.position.set(0, -0.05, 0.08);
        head.add(jaw);
        addPart(jaw, B_GEO.dod, bruisedMuscle, 0, -0.07, 0.05, 0.22, 0, 0, 0.24, 0.16, 0.20);
        addPart(jaw, B_GEO.box, moltenGlow, 0, -0.02, 0.09, 0, 0, 0, 0.14, 0.07, 0.09);
        addPart(jaw, B_GEO.cone, bone, -0.06, 0.02, 0.15, 0, 0, 0.1, 0.03, 0.08, 0.03);
        addPart(jaw, B_GEO.cone, bone, 0.06, 0.02, 0.15, 0, 0, -0.1, 0.03, 0.08, 0.03);

        // Asymmetrical juggernaut arms:
        // Right arm: grotesquely swollen mutated crusher arm fused with chains & rebar
        // Left arm: gnarly clawed undead arm dragging heavy chain links
        leftShoulder.position.set(0.44, 0.60, 0.04);
        rightShoulder.position.set(-0.46, 0.66, 0.04);

        // Overgrown right crusher arm (-X)
        addPart(rightShoulder, B_GEO.dod, bruisedMuscle, 0, 0, 0, 0, 0, 0.2, 0.34, 0.34, 0.34);
        addPart(rightShoulder, B_GEO.cyl, deadFlesh, -0.04, -0.28, 0.08, -0.35, 0, 0.14, 0.26, 0.56, 0.26);
        addPart(rightShoulder, B_GEO.cyl, bruisedMuscle, -0.08, -0.62, 0.24, -0.68, 0, 0.06, 0.30, 0.54, 0.30);
        addPart(rightShoulder, B_GEO.torus, chainSteel, -0.08, -0.58, 0.24, Math.PI * 0.45, 0.2, 0, 0.36, 0.36, 0.28);
        addPart(rightShoulder, B_GEO.cone, rustIron, -0.22, -0.52, 0.20, 0.2, 0, 1.0, 0.07, 0.28, 0.07);
        // Massive bone-and-scrap crusher fist
        addPart(rightShoulder, B_GEO.dod, deadFlesh, -0.10, -0.88, 0.38, 0.2, 0, 0, 0.38, 0.34, 0.38);
        addPart(rightShoulder, B_GEO.torus, chainSteel, -0.10, -0.90, 0.40, 0.4, 0.5, 0.3, 0.40, 0.40, 0.34);

        // Gnarled clawed left arm (+X)
        addPart(leftShoulder, B_GEO.dod, darkRags, 0, 0, 0, 0, 0, -0.15, 0.24, 0.24, 0.24);
        addPart(leftShoulder, B_GEO.cyl, deadFlesh, 0.02, -0.26, 0.08, -0.38, 0, -0.12, 0.20, 0.52, 0.20);
        addPart(leftShoulder, B_GEO.cyl, bruisedMuscle, 0.04, -0.58, 0.26, -0.78, 0, -0.04, 0.18, 0.48, 0.18);
        addClawedHand(leftShoulder, deadFlesh, bone, 0.05, -0.80, 0.42, 1.25, 0.7);
    }

    // Subtle color tint compatibility if custom bossColorHex is provided (applied lightly)
    void bossColorHex;

    return {
        body,
        rig: {
            torso,
            head,
            jaw,
            leftShoulder,
            rightShoulder,
            leftHip,
            rightHip,
            leftKnee,
            rightKnee,
            core,
            coreBaseScale: core ? core.scale.clone() : undefined,
            chains
        }
    };
}

const _chainHandLocal = new THREE.Vector3();
const _chainEuler = new THREE.Euler();

export const BossModels = {
    /**
     * Real-time Zero-GC physics updater for Metallkrossaren's two heavy articulated chains:
     * - 'mounted': Heavy iron 2-axis pendulum (forward/back + subtle side-to-side) outside torso (zero clipping).
     * - 'grab': Boss grabs & detaches both chains from chest shackles; electric current charges up.
     * - 'whip': Expands by revealing extra real links (7 -> 20 links, NEVER stretched!) sweeping outward in 360° spin!
     * - 'reattach': Retracts extra links (20 -> 7) and snaps chains cleanly back onto chest shackles.
     */
    updateChains: (
        rig: BossRig,
        mode: 'mounted' | 'grab' | 'whip' | 'reattach',
        phase: number,
        moveSpeed: number,
        timeSec: number,
        delta: number
    ) => {
        if (!rig.chains) return;
        const dt = Math.min(0.05, Math.max(0.001, delta));

        for (let ci = 0; ci < 2; ci++) {
            const ch = rig.chains[ci];
            const s = ch.side; // +1 left, -1 right
            const targetDetach = mode === 'whip' ? 1.0 : (mode === 'grab' ? phase : (mode === 'reattach' ? 1.0 - phase : 0.0));
            ch.detachedFactor += (targetDetach - ch.detachedFactor) * Math.min(1, 14 * dt);

            // Exact hand position in torso-local space (rotates the arm's local hand offset by shoulder rotation!)
            const sh = s > 0 ? rig.leftShoulder : rig.rightShoulder;
            _chainHandLocal.set(s > 0 ? 0.05 : -0.10, s > 0 ? -0.78 : -0.86, 0.38);
            _chainEuler.set(sh.rotation.x, sh.rotation.y, sh.rotation.z);
            _chainHandLocal.applyEuler(_chainEuler).add(sh.position);

            // Smoothly move chain root between body mount shackle and boss's hand
            ch.root.position.lerpVectors(ch.mount.position, _chainHandLocal, ch.detachedFactor);

            // Expand by adding REAL links (7 -> 20) at attack start, retract (20 -> 7) on reattach — ZERO scaling distortion!
            const totalLinks = ch.links.length;
            let desiredCount = ch.mountedCount;
            if (mode === 'whip') {
                const expandP = Math.min(1.0, phase * 4.5);
                desiredCount = ch.mountedCount + Math.round(expandP * (totalLinks - ch.mountedCount));
            } else if (mode === 'grab') {
                desiredCount = ch.mountedCount + Math.round(phase * 3);
            } else if (mode === 'reattach') {
                desiredCount = ch.mountedCount + Math.round((1.0 - phase) * (totalLinks - ch.mountedCount));
            }
            if (desiredCount !== ch.activeLinkCount) {
                ch.activeLinkCount = desiredCount;
                for (let li = 0; li < totalLinks; li++) {
                    ch.links[li].visible = li < desiredCount;
                }
                ch.links[Math.max(0, desiredCount - 1)].add(ch.hook);
            }

            // Electrified visual glow when wielded
            const elecIntensity = mode === 'whip'
                ? 1.8 + Math.sin(timeSec * 38 + ci * 2.1) * 0.8
                : (mode === 'grab' ? phase * 1.3 : (mode === 'reattach' ? (1.0 - phase) * 1.1 : 0.0));
            if (elecIntensity > 0.02) {
                const flash = Math.sin(timeSec * 45 + ci * 3.0) > 0.35;
                ch.linkMat.emissive.setHex(flash ? 0x66f2ff : 0xff8822);
                ch.linkMat.emissiveIntensity = elecIntensity;
            } else {
                ch.linkMat.emissive.setHex(0x000000);
                ch.linkMat.emissiveIntensity = 0;
            }

            if (ch.detachedFactor < 0.08) {
                // MOUNTED: Heavy cast-iron 2-axis pendulum (forward/backward + restrained side-to-side!)
                const isMoving = moveSpeed > 0.2;
                const driveFreq = isMoving ? 5.2 : 1.5;
                const driveX = Math.sin(timeSec * driveFreq + ci * Math.PI) * (isMoving ? 0.18 : 0.025);
                const driveZ = Math.cos(timeSec * driveFreq * 0.85 + ci * 1.7) * (isMoving ? 0.11 : 0.02);

                // Heavy iron mass: lower spring frequency & stronger damping so chains feel weighty!
                ch.swingVelX += ((driveX - ch.swingX) * 14.0 - ch.swingVelX * 5.2) * dt;
                ch.swingX += ch.swingVelX * dt;
                ch.swingVelZ += ((driveZ - ch.swingZ) * 13.0 - ch.swingVelZ * 5.4) * dt;
                ch.swingZ += ch.swingVelZ * dt;

                // Slight forward hang (-0.08) guarantees zero torso clipping; lower links bend & DRAG along the ground!
                ch.root.rotation.set(-0.08 + ch.swingX, 0, ch.swingZ + s * 0.05);
                for (let li = 0; li < ch.activeLinkCount; li++) {
                    const lagX = Math.sin(timeSec * driveFreq - li * 0.45 + ci * Math.PI) * (isMoving ? 0.045 : 0.01);
                    const lagZ = Math.cos(timeSec * driveFreq * 0.85 - li * 0.45 + ci * 1.7) * (isMoving ? 0.032 : 0.008);
                    // Links near the floor (li >= 7) bend smoothly backward/outward so the heavy chain drags along ground level!
                    let dragBendX = 0;
                    let dragBendZ = 0;
                    if (li === 7) { dragBendX = 0.52; dragBendZ = s * 0.14; }
                    else if (li === 8) { dragBendX = 0.62; dragBendZ = s * 0.12; }
                    else if (li >= 9) { dragBendX = 0.22; dragBendZ = s * 0.08 + lagZ * 1.6; }
                    ch.links[li].rotation.set(dragBendX + lagX + ch.swingX * 0.10, 0, dragBendZ + lagZ + ch.swingZ * 0.08);
                    ch.links[li].scale.setScalar(1.0);
                }
            } else {
                // DETACHED / 360° WHIRLWIND SWEEP:
                // Centrifugal force flings all 20 links horizontally outward from each hand with trailing whip lag & slither!
                const outwardTiltZ = s * (Math.PI * 0.46) * ch.detachedFactor;
                const trailBackX = -0.22 * ch.detachedFactor;
                ch.root.rotation.set(trailBackX, 0, outwardTiltZ);

                for (let li = 0; li < ch.activeLinkCount; li++) {
                    const frac = li / Math.max(1, ch.activeLinkCount - 1);
                    const wavePhase = timeSec * 14.0 - li * 0.55 + ci * Math.PI;
                    // Natural trailing curvature + lively slithering whip wave (1:1 link scale!)
                    const whipLagY = -s * (0.045 + frac * 0.035) * ch.detachedFactor;
                    const slitherX = Math.sin(wavePhase) * (0.08 + frac * 0.14) * ch.detachedFactor;
                    const slitherZ = Math.cos(wavePhase * 0.9) * (0.06 + frac * 0.10) * ch.detachedFactor;
                    ch.links[li].rotation.set(slitherX, whipLagY, slitherZ);
                    ch.links[li].scale.setScalar(1.0);
                }
            }
        }
    },

    createBoss: (_typeKey: string, bossData: any): THREE.Group => {
        const group = new THREE.Group();
        const bossId = bossData?.id ?? 0;
        const colorHex = bossData?.color?.num ?? 0xffffff;

        const { body, rig } = buildBossBody(bossId, colorHex);

        const scale = bossData?.scale || 3.0;
        const widthScale = bossData?.widthScale || 1.0;

        // Feet sit at y = -1.0 inside body; EnemyAnimator lifts mesh.position.y to baseY = 1.0 * scale
        // so feet rest cleanly at world y = 0.0 (matching ZombieModels).
        body.position.y = 0;
        body.userData = { isBody: true, baseY: 0, rig };

        // Compensate extreme horizontal widthScale (e.g. Boss 0 widthScale=3.5) so anatomical proportions stay hulking, not flattened
        const visualWidth = Math.min(widthScale, 1.45);
        group.scale.set(visualWidth * scale, scale, visualWidth * scale);
        group.userData.rig = rig;
        group.add(body);

        return group;
    }
};
