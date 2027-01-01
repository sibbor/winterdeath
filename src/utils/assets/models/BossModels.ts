import * as THREE from 'three';
import * as BufferGeometryUtils from 'three/examples/jsm/utils/BufferGeometryUtils.js';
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
    antennaTips?: [THREE.Object3D, THREE.Object3D]; // Frekvensen's twin crackling Tesla antenna orbs!
    glowMeshes?: THREE.Mesh[]; // Pulsing elemental emissive accents (eyes, antennae, furnace, ice)
}

// ============================================================================
// PROCEDURAL BOSS DIFFUSE + BUMP TEXTURES (Zero extra polygons, cached once!)
// ============================================================================
type BossTexKind =
    | 'frost_brute'
    | 'frost_stone'
    | 'banshee_pale'
    | 'banshee_shroud'
    | 'freq_metal'
    | 'freq_pants'
    | 'crusher_iron'
    | 'crusher_red_armor';

const _bossTexCache: Partial<Record<BossTexKind, { map: THREE.CanvasTexture; bump: THREE.CanvasTexture }>> = {};

function getBossTextures(kind: BossTexKind): { map: THREE.CanvasTexture; bump: THREE.CanvasTexture } | null {
    if (_bossTexCache[kind]) return _bossTexCache[kind]!;
    if (typeof document === 'undefined') return null;

    const S = 256;
    const c = document.createElement('canvas'); c.width = S; c.height = S;
    const ctx = c.getContext('2d')!;
    const b = document.createElement('canvas'); b.width = S; b.height = S;
    const bctx = b.getContext('2d')!;

    let seed = 1001;
    for (let i = 0; i < kind.length; i++) seed = (seed * 31 + kind.charCodeAt(i)) % 99991;
    const rand = () => { seed = (seed * 9301 + 49297) % 233280; return seed / 233280; };

    bctx.fillStyle = '#808080';
    bctx.fillRect(0, 0, S, S);

    const drawScratches = (count: number, col: string, bCol: string, maxLen: number, lw = 2) => {
        ctx.strokeStyle = col; bctx.strokeStyle = bCol;
        ctx.lineCap = 'round'; bctx.lineCap = 'round';
        for (let i = 0; i < count; i++) {
            const x = rand() * S, y = rand() * S;
            const ang = rand() * Math.PI * 2;
            const len = 10 + rand() * maxLen;
            ctx.lineWidth = 0.8 + rand() * lw;
            bctx.lineWidth = ctx.lineWidth + 0.6;
            ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len); ctx.stroke();
            bctx.beginPath(); bctx.moveTo(x, y); bctx.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len); bctx.stroke();
        }
    };

    const drawMottle = (count: number, palette: string[], minR: number, maxR: number, alpha = 0.28) => {
        ctx.save();
        ctx.globalAlpha = alpha;
        for (let i = 0; i < count; i++) {
            ctx.fillStyle = palette[i % palette.length];
            const x = rand() * S, y = rand() * S, r = minR + rand() * (maxR - minR);
            ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
            bctx.fillStyle = i % 2 === 0 ? 'rgba(170,170,170,0.22)' : 'rgba(90,90,90,0.22)';
            bctx.beginPath(); bctx.arc(x, y, r * 0.8, 0, Math.PI * 2); bctx.fill();
        }
        ctx.restore();
    };

    if (kind === 'frost_brute') {
        // Cracked glacial ice-crusted skin + bloody frozen gashes (Gårdsherren ref #4)
        ctx.fillStyle = '#a4c0d2';
        ctx.fillRect(0, 0, S, S);
        drawMottle(95, ['#d8eef9', '#7f9eb3', '#c2dfee', '#5c788c'], 6, 26, 0.38);
        // Jagged ice fracture network
        drawScratches(32, 'rgba(35, 65, 90, 0.55)', '#303030', 48, 1.4);
        drawScratches(24, 'rgba(235, 248, 255, 0.7)', '#dcdcdc', 34, 1.2);
        // Frozen blood gashes
        drawScratches(14, 'rgba(130, 24, 30, 0.75)', '#282828', 22, 2.8);
    } else if (kind === 'frost_stone') {
        // Dark frozen stone/earth legs with frost crevices (Gårdsherren ref #4)
        ctx.fillStyle = '#3f3936';
        ctx.fillRect(0, 0, S, S);
        drawMottle(85, ['#2a2624', '#564e4a', '#7c94a3', '#4e312e'], 5, 22, 0.36);
        drawScratches(26, 'rgba(20, 18, 18, 0.65)', '#262626', 36, 2.2);
        drawScratches(12, 'rgba(185, 220, 240, 0.45)', '#c8c8c8', 26, 1.3);
    } else if (kind === 'banshee_pale') {
        // Pale scarred bone-white skin with stitches & crimson blood splatters (Valvväktaren ref #1)
        ctx.fillStyle = '#cfc3ca';
        ctx.fillRect(0, 0, S, S);
        drawMottle(70, ['#e5dbe0', '#a99ba6', '#9b8693'], 6, 24, 0.30);
        // Blood streaks & splatter drops
        drawMottle(26, ['#6e1b24', '#8f2430', '#4a1218'], 2, 10, 0.55);
        drawScratches(16, 'rgba(105, 24, 32, 0.68)', '#383838', 28, 1.8);
        // Surgical scar stitches
        ctx.strokeStyle = '#38181e'; ctx.lineWidth = 2;
        for (let st = 0; st < 3; st++) {
            const sx = 35 + st * 75, sy = 30 + st * 55;
            ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(sx + 42, sy + 24); ctx.stroke();
            for (let k = 0; k < 5; k++) {
                const tx = sx + k * 9, ty = sy + k * 5;
                ctx.beginPath(); ctx.moveTo(tx - 4, ty + 6); ctx.lineTo(tx + 4, ty - 6); ctx.stroke();
            }
        }
    } else if (kind === 'banshee_shroud') {
        // Dark weathered charcoal-plum skin/shroud (Valvväktaren ref #1)
        ctx.fillStyle = '#332b36';
        ctx.fillRect(0, 0, S, S);
        drawMottle(80, ['#231d26', '#463c4a', '#52343c'], 6, 24, 0.38);
        drawScratches(24, 'rgba(18, 14, 20, 0.65)', '#303030', 38, 1.6);
    } else if (kind === 'freq_metal') {
        // Mottled steel-grey charred flesh/plating with wound scars (Frekvensen ref #2)
        ctx.fillStyle = '#627078';
        ctx.fillRect(0, 0, S, S);
        drawMottle(90, ['#434f56', '#83929c', '#353e44', '#6e282b'], 5, 24, 0.36);
        drawScratches(26, 'rgba(28, 34, 38, 0.65)', '#282828', 36, 1.8);
        drawScratches(10, 'rgba(140, 32, 34, 0.65)', '#383838', 20, 2.2);
    } else if (kind === 'freq_pants') {
        // Weathered olive-khaki utility trousers with grime & blood spots (Frekvensen ref #2)
        ctx.fillStyle = '#6d6942';
        ctx.fillRect(0, 0, S, S);
        drawMottle(75, ['#524e2f', '#848052', '#3d3922', '#5e2420'], 4, 18, 0.36);
        drawScratches(18, 'rgba(38, 35, 20, 0.55)', '#404040', 32, 1.4);
    } else if (kind === 'crusher_iron') {
        // Battered dark forged iron & scorched stone with metallic gouges & rust (Metallkrossaren ref #3)
        ctx.fillStyle = '#4a423d';
        ctx.fillRect(0, 0, S, S);
        drawMottle(95, ['#312b28', '#685d56', '#75442b', '#26211f'], 6, 26, 0.42);
        drawScratches(34, 'rgba(165, 152, 140, 0.45)', '#dcdcdc', 34, 2.0);
        drawScratches(22, 'rgba(22, 16, 14, 0.72)', '#202020', 28, 2.4);
    } else {
        // Chipped red-oxide industrial armor plate with riveted seam & scratched metal edges (Metallkrossaren ref #3)
        ctx.fillStyle = '#993428';
        ctx.fillRect(0, 0, S, S);
        drawMottle(85, ['#73241c', '#b84638', '#523c34', '#40201c'], 5, 24, 0.40);
        // Bare metal edge chips & deep battle gouges
        drawScratches(28, 'rgba(155, 148, 140, 0.55)', '#d0d0d0', 30, 2.2);
        drawScratches(16, 'rgba(30, 16, 14, 0.70)', '#282828', 24, 2.0);
        // Riveted iron band along center
        ctx.fillStyle = '#4f4844'; ctx.fillRect(0, 114, S, 24);
        bctx.fillStyle = '#c8c8c8'; bctx.fillRect(0, 114, S, 24);
        for (let rx = 16; rx < S; rx += 32) {
            ctx.fillStyle = '#8b837c'; ctx.beginPath(); ctx.arc(rx, 126, 5, 0, Math.PI * 2); ctx.fill();
            bctx.fillStyle = '#ffffff'; bctx.beginPath(); bctx.arc(rx, 126, 5, 0, Math.PI * 2); bctx.fill();
        }
    }

    const map = new THREE.CanvasTexture(c);
    map.colorSpace = THREE.SRGBColorSpace;
    map.wrapS = THREE.RepeatWrapping; map.wrapT = THREE.RepeatWrapping;
    map.userData.isSharedAsset = true;

    const bump = new THREE.CanvasTexture(b);
    bump.wrapS = THREE.RepeatWrapping; bump.wrapT = THREE.RepeatWrapping;
    bump.userData.isSharedAsset = true;

    const entry = { map, bump };
    _bossTexCache[kind] = entry;
    return entry;
}

function bossTexMat(
    kind: BossTexKind,
    tintHex = 0xffffff,
    roughness = 0.86,
    metalness = 0.08,
    bumpScale = 0.055
): THREE.MeshStandardMaterial {
    const t = getBossTextures(kind);
    return new THREE.MeshStandardMaterial({
        color: tintHex,
        map: t?.map || null,
        bumpMap: t?.bump || null,
        bumpScale,
        roughness,
        metalness,
        flatShading: true
    });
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
    sx = 1, sy = 1, sz = 1,
    castShadow = true
): THREE.Mesh {
    const m = new THREE.Mesh(geo, material);
    m.position.set(x, y, z);
    if (rx || ry || rz) m.rotation.set(rx, ry, rz);
    if (sx !== 1 || sy !== 1 || sz !== 1) m.scale.set(sx, sy, sz);
    m.castShadow = castShadow;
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
    // Three crooked bony claws (micro-details: skip shadow map)
    addPart(hand, B_GEO.cone, clawMat, -0.08, -0.14, 0.06, Math.PI * 0.85, 0, 0.25, 0.055, 0.24, 0.055, false);
    addPart(hand, B_GEO.cone, clawMat, 0.0, -0.16, 0.08, Math.PI * 0.88, 0, 0, 0.06, 0.28, 0.06, false);
    addPart(hand, B_GEO.cone, clawMat, 0.08, -0.14, 0.06, Math.PI * 0.85, 0, -0.25, 0.055, 0.24, 0.055, false);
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
    let antennaTips: [THREE.Object3D, THREE.Object3D] | undefined;
    const glowMeshes: THREE.Mesh[] = [];

    if (bossId === 0) {
        // =========================================================================
        // BOSS 0: GÅRDSHERREN — Glacial Ice-Crusted Brute (FREEZE_JUMP, Frost Damage!)
        // =========================================================================
        const frostSkin = bossTexMat('frost_brute', 0xd8eef9, 0.62, 0.10, 0.075);
        const necroticSkin = bossTexMat('frost_stone', 0x9aa8b4, 0.84, 0.06, 0.07);
        const tornCoat = bossTexMat('frost_stone', 0x6e6660, 0.90, 0.04, 0.065);
        const bloodFlesh = undeadMat(0x8c1e24, 2, 0.72);
        const bone = undeadMat(0xe2dac8, 0, 0.80);
        const iceCrystal = new THREE.MeshStandardMaterial({
            color: 0xa8ecff,
            emissive: 0x2288cc,
            emissiveIntensity: 0.55,
            roughness: 0.08,
            metalness: 0.18,
            transparent: true,
            opacity: 0.84,
            flatShading: true
        });
        const eyeGlow = mat(0xd8ffff, 0.12, 0.0, 0x55eeff, 2.4);
        const socketDark = mat(0x101820, 0.95, 0.0);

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
        const eyeL0 = addPart(head, B_GEO.box, eyeGlow, -0.075, 0.06, 0.175, 0, 0, 0.12, 0.048, 0.032, 0.025);
        const eyeR0 = addPart(head, B_GEO.box, eyeGlow, 0.075, 0.06, 0.175, 0, 0, -0.12, 0.048, 0.032, 0.025);
        glowMeshes.push(eyeL0, eyeR0);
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
        // BOSS 1: VALVVÄKTAREN — Scarred Banshee with Glowing Ruby Crystal Heart (SCREECH)
        // =========================================================================
        const paleSkin = bossTexMat('banshee_pale', 0xffffff, 0.84, 0.02, 0.055);
        const paleDark = bossTexMat('banshee_pale', 0xb8aab4, 0.88, 0.02, 0.06);
        const shroud = bossTexMat('banshee_shroud', 0xffffff, 0.90, 0.04, 0.055);
        const bone = undeadMat(0xe5ddd0, 0, 0.82);
        const bloodFlesh = undeadMat(0x821e38, 2, 0.76);
        const rubyHeart = mat(0xff1e42, 0.14, 0.16, 0xe00e30, 1.9);
        const shriekGlow = mat(0xff55cc, 0.16, 0.0, 0xe822aa, 2.2);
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
        // Faceted glowing ruby-red crystal heart inside the ribcage (ref #1!)
        core = addPart(torso, B_GEO.ico, rubyHeart, 0, 0.34, 0.18, 0, 0, 0, 0.26, 0.22, 0.16);
        glowMeshes.push(core);

        // Elongated gaunt skull head tilted eerily with unhinged screaming jaw & streaming dead hair
        head.position.set(-0.02, 0.86, 0.20);
        addPart(head, B_GEO.ico, paleSkin, 0, 0.06, 0, 0.12, 0, 0.12, 0.30, 0.40, 0.32);
        // Hollow eye sockets + piercing glowing pupils
        addPart(head, B_GEO.ico, socketDark, -0.07, 0.10, 0.14, 0, 0, 0, 0.08, 0.07, 0.06);
        addPart(head, B_GEO.ico, socketDark, 0.07, 0.10, 0.14, 0, 0, 0, 0.08, 0.07, 0.06);
        const eyeL1 = addPart(head, B_GEO.box, shriekGlow, -0.07, 0.10, 0.17, 0, 0, 0, 0.046, 0.034, 0.025);
        const eyeR1 = addPart(head, B_GEO.box, shriekGlow, 0.07, 0.10, 0.17, 0, 0, 0, 0.046, 0.034, 0.025);
        glowMeshes.push(eyeL1, eyeR1);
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
        // BOSS 2: FREKVENSEN — Crackling High-Voltage Undead Mutant (ELECTRIC_BEAM)
        // =========================================================================
        const charredSkin = bossTexMat('freq_metal', 0xd8e2e8, 0.76, 0.18, 0.065);
        const paleBurnt = bossTexMat('freq_metal', 0xf0f6fa, 0.74, 0.14, 0.06);
        const rawFlesh = undeadMat(0x9a262a, 2, 0.76);
        const burntRags = bossTexMat('freq_pants', 0xffffff, 0.92, 0.02, 0.05);
        const bone = undeadMat(0xe0dac8, 0, 0.82);
        const rustMetal = mat(0x6b5c4e, 0.66, 0.48);
        const copperWire = mat(0xe0a224, 0.40, 0.65);
        const arcGlow = mat(0xd8faff, 0.10, 0.0, 0x38e4ff, 2.8);
        const socketDark = mat(0x0b1218, 0.96, 0.0);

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

        // Snapped jagged radio-mast rebar & glowing twin Tesla orbs on back (ref #2!)
        addPart(torso, B_GEO.cyl, rustMetal, 0.22, 0.86, -0.16, -0.32, 0.2, -0.38, 0.065, 0.72, 0.065);
        const antTip1 = addPart(torso, B_GEO.ico, arcGlow, 0.34, 1.18, -0.28, 0, 0, 0, 0.15, 0.15, 0.15);
        addPart(torso, B_GEO.cyl, rustMetal, -0.14, 0.76, -0.22, -0.48, -0.1, 0.28, 0.055, 0.56, 0.055);
        const antTip2 = addPart(torso, B_GEO.ico, arcGlow, -0.22, 0.98, -0.34, 0, 0, 0, 0.12, 0.12, 0.12);
        antennaTips = [antTip1, antTip2];
        glowMeshes.push(antTip1, antTip2);
        if (core) glowMeshes.push(core);
        // Tangled frayed copper wire wrapped crudely across chest & impaled rod
        addPart(torso, B_GEO.torus, copperWire, 0.16, 0.68, -0.08, 0.6, 0.4, -0.4, 0.34, 0.34, 0.24);
        addPart(torso, B_GEO.torus, copperWire, -0.06, 0.38, 0.12, 0.2, -0.5, 0.3, 0.38, 0.32, 0.24);

        // Charred, screaming undead skull-face (NO robot visor!) with unhinged jaw
        head.position.set(-0.02, 0.82, 0.20);
        addPart(head, B_GEO.ico, paleBurnt, 0, 0.04, 0, 0.14, 0, 0.10, 0.32, 0.36, 0.34);
        addPart(head, B_GEO.ico, socketDark, -0.075, 0.08, 0.15, 0, 0, 0, 0.085, 0.075, 0.06);
        addPart(head, B_GEO.ico, socketDark, 0.075, 0.08, 0.15, 0, 0, 0, 0.085, 0.075, 0.06);
        const eyeL2 = addPart(head, B_GEO.box, arcGlow, -0.075, 0.08, 0.18, 0, 0, 0.15, 0.050, 0.036, 0.025);
        const eyeR2 = addPart(head, B_GEO.box, arcGlow, 0.075, 0.08, 0.18, 0, 0, -0.15, 0.050, 0.036, 0.025);
        glowMeshes.push(eyeL2, eyeR2);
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
        // BOSS 3: METALLKROSSAREN — Molten-Iron Furnace Juggernaut (Flaming Chains & Fire Damage!)
        // =========================================================================
        const deadFlesh = bossTexMat('crusher_iron', 0xe2d8d0, 0.74, 0.36, 0.08);
        const bruisedMuscle = bossTexMat('crusher_red_armor', 0xffffff, 0.68, 0.30, 0.075);
        const darkRags = bossTexMat('crusher_iron', 0x988e88, 0.82, 0.28, 0.07);
        const bone = undeadMat(0xe2d8c2, 0, 0.82);
        const rustIron = mat(0x6b4a38, 0.68, 0.48);
        const chainSteel = mat(0x8a929c, 0.42, 0.72);
        const moltenGlow = mat(0xffaa28, 0.12, 0.0, 0xff5200, 2.6);
        const socketDark = mat(0x160c0a, 0.96, 0.0);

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

                // Alternating 90°-rotated oval iron chain links (skip per-link shadow pass for 40 links!)
                const rotY = (li & 1) === 0 ? 0 : Math.PI * 0.5;
                const linkMesh = addPart(pivot, B_GEO.torus, linkMat, 0, -linkStep * 0.5, 0, 0, rotY, 0, 0.13, 0.19, 0.13, false);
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
        const eyeL3 = addPart(head, B_GEO.box, moltenGlow, -0.085, 0.07, 0.195, 0, 0, 0.14, 0.052, 0.036, 0.025);
        const eyeR3 = addPart(head, B_GEO.box, moltenGlow, 0.085, 0.07, 0.195, 0, 0, -0.14, 0.052, 0.036, 0.025);
        glowMeshes.push(eyeL3, eyeR3);
        if (core) glowMeshes.push(core);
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
            chains,
            antennaTips,
            glowMeshes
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

            // Blazing molten-fire chain glow when ignited & wielded (+ subtle smoldering ember heat when mounted!)
            const fireIntensity = mode === 'whip'
                ? 2.2 + Math.sin(timeSec * 28 + ci * 2.1) * 0.75
                : (mode === 'grab' ? phase * 1.6 : (mode === 'reattach' ? (1.0 - phase) * 1.3 : 0.22 + Math.sin(timeSec * 4.5 + ci) * 0.08));
            if (fireIntensity > 0.35) {
                const hotFlash = Math.sin(timeSec * 36 + ci * 3.0) > 0.35;
                ch.linkMat.emissive.setHex(hotFlash ? 0xffbb22 : 0xff3b00);
                ch.linkMat.emissiveIntensity = fireIntensity;
            } else {
                ch.linkMat.emissive.setHex(0x882200);
                ch.linkMat.emissiveIntensity = fireIntensity;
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
                }
            }
        }
    },

    createBoss: (_typeKey: string, bossData: any): THREE.Group => {
        const group = new THREE.Group();
        const bossId = bossData?.id ?? 0;
        const colorHex = bossData?.color?.num ?? 0xffffff;

        const { body, rig } = buildBossBody(bossId, colorHex);

        // Per-bone static mesh batching: collapses spikes, ribs, armor plates, claws, bolts & limb segments
        // sharing identical material into 1 draw call per bone while preserving ALL animated pivots, chains,
        // jaw, glowMeshes, and antennaTips!
        const protectedNodes = new Set<THREE.Object3D>();
        const protect = (o: any) => { if (o) protectedNodes.add(o); };
        protect(rig.torso);
        protect(rig.head);
        protect(rig.jaw);
        protect(rig.leftShoulder);
        protect(rig.rightShoulder);
        protect(rig.leftHip);
        protect(rig.rightHip);
        protect(rig.leftKnee);
        protect(rig.rightKnee);
        protect(rig.core);
        if (rig.glowMeshes) for (let i = 0; i < rig.glowMeshes.length; i++) protect(rig.glowMeshes[i]);
        if (rig.antennaTips) for (let i = 0; i < rig.antennaTips.length; i++) protect(rig.antennaTips[i]);
        if (rig.chains) {
            for (let i = 0; i < rig.chains.length; i++) {
                const ch = rig.chains[i];
                protect(ch.mount);
                protect(ch.root);
                protect(ch.hook);
                for (let j = 0; j < ch.links.length; j++) protect(ch.links[j]);
            }
        }

        const boneGroups: THREE.Object3D[] = [body];
        body.traverse((obj) => {
            if (obj !== body && obj.children.length >= 2) {
                boneGroups.push(obj);
            }
        });

        for (let gi = 0; gi < boneGroups.length; gi++) {
            const grp = boneGroups[gi];
            const byMat = new Map<THREE.Material, THREE.Mesh[]>();
            for (let i = 0; i < grp.children.length; i++) {
                const c = grp.children[i];
                if (
                    c instanceof THREE.Mesh &&
                    !protectedNodes.has(c) &&
                    c.children.length === 0 &&
                    c.geometry &&
                    !Array.isArray(c.material)
                ) {
                    let list = byMat.get(c.material);
                    if (!list) {
                        list = [];
                        byMat.set(c.material, list);
                    }
                    list.push(c);
                }
            }
            byMat.forEach((meshes, mat) => {
                if (meshes.length < 2) return;
                const geos: THREE.BufferGeometry[] = [];
                const valid: THREE.Mesh[] = [];
                let castShadow = false;
                let receiveShadow = false;
                for (let i = 0; i < meshes.length; i++) {
                    const m = meshes[i];
                    if (!m.geometry.attributes?.position) continue;
                    m.updateMatrix();
                    const g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
                    for (const attrName in g.attributes) {
                        if (attrName !== 'position' && attrName !== 'normal' && attrName !== 'uv') {
                            g.deleteAttribute(attrName);
                        }
                    }
                    g.morphAttributes = {};
                    if (!g.attributes.normal) g.computeVertexNormals();
                    if (!g.attributes.uv) {
                        g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
                    }
                    g.applyMatrix4(m.matrix);
                    geos.push(g);
                    valid.push(m);
                    if (m.castShadow) castShadow = true;
                    if (m.receiveShadow) receiveShadow = true;
                }
                if (geos.length < 2) {
                    for (let i = 0; i < geos.length; i++) geos[i].dispose();
                    return;
                }
                const merged = BufferGeometryUtils.mergeGeometries(geos, false);
                for (let i = 0; i < geos.length; i++) geos[i].dispose();
                if (merged) {
                    for (let i = 0; i < valid.length; i++) {
                        grp.remove(valid[i]);
                        if (!valid[i].geometry.userData?.isSharedAsset) valid[i].geometry.dispose();
                    }
                    const mm = new THREE.Mesh(merged, mat);
                    mm.castShadow = castShadow;
                    mm.receiveShadow = receiveShadow;
                    grp.add(mm);
                }
            });
        }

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
