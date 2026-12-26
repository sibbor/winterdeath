import * as THREE from 'three';
import * as BufferGeometryUtils from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { GEOMETRY } from '../geometry';
import { MATERIALS } from '../materials';
import { EnemyType } from '../../../entities/enemies/EnemyTypes';

export type ZombieGender = 'male' | 'female';
export type ZombieTexturePreset = 0 | 1 | 2 | 3;

export const ZOMBIE_TEXTURE_LABELS: Record<ZombieTexturePreset, string> = {
    0: 'Köttsår',
    1: 'Vintertrasor',
    2: 'Blodig',
    3: 'Svamp / Smittad',
};

const _tmpColor = new THREE.Color();
const _tmpMatrix = new THREE.Matrix4();
const _tmpPos = new THREE.Vector3();
const _tmpEuler = new THREE.Euler();
const _tmpQuat = new THREE.Quaternion();
const _tmpScale = new THREE.Vector3();

// --- PROCEDURAL GRITTY FLESH-WOUND & TORN-CLOTH TEXTURES (Cached once, Zero-GC) ---
const zombieTextureCache = new Map<number, THREE.CanvasTexture>();

function createZombieCanvasTexture(preset: ZombieTexturePreset): THREE.CanvasTexture | null {
    if (typeof document === 'undefined') return null;
    const cached = zombieTextureCache.get(preset);
    if (cached) return cached;

    const size = 512;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    // Deterministic pseudo-random generator per preset
    let seed = 1337 + preset * 7919;
    const rand = () => {
        seed = (seed * 16807) % 2147483647;
        return (seed - 1) / 2147483646;
    };

    // Base brightness stays high (neutral-light) so vertexColors + instanceColor tint it cleanly
    const baseColors: Record<ZombieTexturePreset, { bg: string; grime: string; stain: string; wound: string; core: string }> = {
        0: { bg: '#d4d0c8', grime: 'rgba(55,48,42,0.22)', stain: 'rgba(95,22,22,0.38)', wound: '#5c1214', core: '#9e1c20' },
        1: { bg: '#b8bec6', grime: 'rgba(32,38,48,0.26)', stain: 'rgba(85,18,22,0.34)', wound: '#4f1014', core: '#8a1a20' },
        2: { bg: '#e2dcd2', grime: 'rgba(72,62,52,0.20)', stain: 'rgba(120,16,18,0.45)', wound: '#6b0f12', core: '#b81d22' },
        3: { bg: '#c8ccb4', grime: 'rgba(58,66,34,0.26)', stain: 'rgba(105,34,26,0.36)', wound: '#591a18', core: '#992822' },
    };
    const pal = baseColors[preset];

    ctx.fillStyle = pal.bg;
    ctx.fillRect(0, 0, size, size);

    // 1. Subtle woven cloth / dead skin grain
    for (let y = 0; y < size; y += 4) {
        ctx.fillStyle = y % 8 === 0 ? 'rgba(0,0,0,0.055)' : 'rgba(255,255,255,0.03)';
        ctx.fillRect(0, y, size, 2);
    }
    for (let x = 0; x < size; x += 6) {
        ctx.fillStyle = 'rgba(0,0,0,0.035)';
        ctx.fillRect(x, 0, 2, size);
    }

    // 2. Organic grime, dirt & necrotic bruising blotches
    for (let i = 0; i < 65; i++) {
        const gx = rand() * size;
        const gy = rand() * size;
        const gr = 16 + rand() * 54;
        const grad = ctx.createRadialGradient(gx, gy, 2, gx, gy, gr);
        grad.addColorStop(0, pal.grime);
        grad.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(gx, gy, gr, 0, Math.PI * 2);
        ctx.fill();
    }

    // 3. Dried bloodstains & downward blood drips
    for (let i = 0; i < 36; i++) {
        const bx = rand() * size;
        const by = rand() * size;
        const br = 8 + rand() * 30;
        const grad = ctx.createRadialGradient(bx, by, 1, bx, by, br);
        grad.addColorStop(0, pal.stain);
        grad.addColorStop(1, 'rgba(80,10,10,0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(bx, by, br, 0, Math.PI * 2);
        ctx.fill();

        // Blood drip streak
        if (rand() > 0.45) {
            ctx.fillStyle = 'rgba(90,14,16,0.34)';
            ctx.fillRect(bx - 1.5, by, 2 + rand() * 3, 18 + rand() * 48);
        }
    }

    // 4. Deep torn flesh wounds (köttsår!) with dark necrotic rim, raw crimson center & bone/sinew streaks
    const woundCount = preset === 2 ? 22 : 16;
    for (let i = 0; i < woundCount; i++) {
        const wx = 24 + rand() * (size - 48);
        const wy = 24 + rand() * (size - 48);
        const wLen = 14 + rand() * 34;
        const wWid = 5 + rand() * 11;
        const angle = (rand() - 0.5) * Math.PI;

        ctx.save();
        ctx.translate(wx, wy);
        ctx.rotate(angle);

        // Dark bruised/necrotic outer halo
        ctx.fillStyle = 'rgba(42,14,18,0.62)';
        ctx.beginPath();
        ctx.ellipse(0, 0, wLen * 0.72, wWid * 0.85, 0, 0, Math.PI * 2);
        ctx.fill();

        // Deep wound cavity
        ctx.fillStyle = pal.wound;
        ctx.beginPath();
        ctx.ellipse(0, 0, wLen * 0.56, wWid * 0.58, 0, 0, Math.PI * 2);
        ctx.fill();

        // Raw crimson exposed flesh core
        ctx.fillStyle = pal.core;
        ctx.beginPath();
        ctx.ellipse(0, 0, wLen * 0.36, wWid * 0.34, 0, 0, Math.PI * 2);
        ctx.fill();

        // Subtle torn sinew / pale bone glint inside gash
        if (rand() > 0.5) {
            ctx.strokeStyle = 'rgba(215,200,180,0.48)';
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            ctx.moveTo(-wLen * 0.28, -wWid * 0.1);
            ctx.lineTo(wLen * 0.25, wWid * 0.12);
            ctx.stroke();
        }
        ctx.restore();
    }

    // 5. Extra fungal spore mottling for preset 3 (Bomber / Infected)
    if (preset === 3) {
        for (let i = 0; i < 45; i++) {
            const sx = rand() * size;
            const sy = rand() * size;
            const sr = 4 + rand() * 14;
            ctx.fillStyle = rand() > 0.4 ? 'rgba(182,196,92,0.34)' : 'rgba(218,210,145,0.28)';
            ctx.beginPath();
            ctx.arc(sx, sy, sr, 0, Math.PI * 2);
            ctx.fill();
        }
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    zombieTextureCache.set(preset, tex);
    return tex;
}

/**
 * Helper to create a positioned, rotated, scaled, vertex-colored, UV-preserving non-indexed BufferGeometry part
 * ready for Zero-GC merging into a single InstancedMesh-compatible BufferGeometry.
 */
function buildColoredPart(
    srcGeo: THREE.BufferGeometry,
    colorHex: number,
    x: number, y: number, z: number,
    rx = 0, ry = 0, rz = 0,
    sx = 1, sy = 1, sz = 1,
    partId = 0
): THREE.BufferGeometry {
    const geo = srcGeo.index ? srcGeo.toNonIndexed() : srcGeo.clone();

    _tmpPos.set(x, y, z);
    _tmpEuler.set(rx, ry, rz);
    _tmpQuat.setFromEuler(_tmpEuler);
    _tmpScale.set(sx, sy, sz);
    _tmpMatrix.compose(_tmpPos, _tmpQuat, _tmpScale);
    geo.applyMatrix4(_tmpMatrix);

    const posAttr = geo.attributes.position;
    const count = posAttr.count;

    // Ensure every merged part has clean planar/cylindrical UVs for flesh-wound & cloth textures
    if (!geo.getAttribute('uv')) {
        const uvs = new Float32Array(count * 2);
        for (let i = 0; i < count; i++) {
            const px = posAttr.getX(i);
            const py = posAttr.getY(i);
            const pz = posAttr.getZ(i);
            uvs[i * 2] = (px + pz) * 0.65 + 0.5;
            uvs[i * 2 + 1] = py * 0.65 + 0.5;
        }
        geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    }

    const colors = new Float32Array(count * 3);
    _tmpColor.setHex(colorHex);
    for (let i = 0; i < count; i++) {
        colors[i * 3] = _tmpColor.r;
        colors[i * 3 + 1] = _tmpColor.g;
        colors[i * 3 + 2] = _tmpColor.b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));

    // Per-vertex rigid anatomical part ID for GPU shader (0=torso, 1=head, 2=leftArm, 3=rightArm, 4=legs)
    const partIds = new Float32Array(count);
    partIds.fill(partId);
    geo.setAttribute('aPartId', new THREE.BufferAttribute(partIds, 1));
    return geo;
}

/**
 * Builds a low-poly 3D zombie geometry with feet at y = -1.0 (matching EnemyAnimator baseY = 1.0 * scale)
 * with clean human proportions, male/female variants, and fungal growths for Bomber.
 */
function createZombieTypeGeometry(type: EnemyType, gender: ZombieGender = 'male'): THREE.BufferGeometry {
    const parts: THREE.BufferGeometry[] = [];
    const box = new THREE.BoxGeometry(1, 1, 1);
    const cyl = new THREE.CylinderGeometry(0.5, 0.44, 1, 7, 6);
    const ico = new THREE.IcosahedronGeometry(0.5, 1);
    const dod = new THREE.DodecahedronGeometry(0.5, 0);
    const cone = new THREE.ConeGeometry(0.5, 1, 6);

    const push = (
        g: THREE.BufferGeometry,
        c: number,
        x: number, y: number, z: number,
        rx = 0, ry = 0, rz = 0,
        sx = 1, sy = 1, sz = 1,
        partId = 0
    ) => {
        parts.push(buildColoredPart(g, c, x, y, z, rx, ry, rz, sx, sy, sz, partId));
    };

    // Helper: sprouts an organic low-poly mushroom/shelf-fungus (stalk + flared cap) oriented along (rx, ry, rz)
    const pushMushroom = (
        x: number, y: number, z: number,
        rx: number, ry: number, rz: number,
        scale: number,
        capColor: number,
        stalkColor = 0xd6cca8,
        partId = 0
    ) => {
        const dir = new THREE.Vector3(0, 1, 0).applyEuler(new THREE.Euler(rx, ry, rz));
        // Stalk
        push(cyl, stalkColor, x + dir.x * 0.06 * scale, y + dir.y * 0.06 * scale, z + dir.z * 0.06 * scale, rx, ry, rz, 0.075 * scale, 0.16 * scale, 0.075 * scale, partId);
        // Flared fungal cap
        push(cone, capColor, x + dir.x * 0.14 * scale, y + dir.y * 0.14 * scale, z + dir.z * 0.14 * scale, rx, ry, rz, 0.28 * scale, 0.12 * scale, 0.26 * scale, partId);
        // Under-gill rim
        push(dod, stalkColor, x + dir.x * 0.10 * scale, y + dir.y * 0.10 * scale, z + dir.z * 0.10 * scale, rx, ry, rz, 0.18 * scale, 0.05 * scale, 0.18 * scale, partId);
    };

    const isFemale = gender === 'female';

    if (type === EnemyType.RUNNER) {
        // --- RUNNER (Male & Female): Lean, gaunt feral sprinter in torn clothes with bloodied hands ---
        const skin = isFemale ? 0x8ea682 : 0x7ca270;
        const hair = isFemale ? 0x26201c : 0x3b352e;
        const shirt = isFemale ? 0x61444c : 0x4b5248;
        const pants = isFemale ? 0x2c2f3a : 0x33373f;
        const wound = 0x7a1c1e;
        const eye = 0xffdd33;

        // Lean sprinter legs (feet at y = -1.0)
        const legX = isFemale ? 0.135 : 0.155;
        const legW = isFemale ? 0.165 : 0.19;
        push(cyl, pants, -legX, -0.52, -0.08, 0.25, 0, 0, legW, 0.92, legW, 4);
        push(cyl, pants, legX, -0.52, 0.12, -0.25, 0, 0, legW, 0.92, legW, 4);
        push(box, 0x262220, -legX, -0.94, -0.11, 0, 0, 0, 0.16, 0.12, 0.26, 4);
        push(box, 0x262220, legX, -0.94, 0.15, 0, 0, 0, 0.16, 0.12, 0.26, 4);

        // Lean hunched human torso (slimmer shoulders & contoured waist for female)
        const torsoW = isFemale ? 0.42 : 0.49;
        push(cyl, shirt, 0, 0.26, 0.10, 0.40, 0, 0, torsoW, 0.84, 0.32, 0);
        push(cyl, pants, 0, -0.10, 0.02, 0.10, 0, 0, isFemale ? 0.44 : 0.42, 0.20, 0.30, 0);
        // Chest flesh gash & exposed spine
        push(box, wound, 0.06, 0.28, 0.26, 0.4, 0, 0.2, 0.14, 0.18, 0.05, 0);
        push(box, 0xb8b29a, 0, 0.34, -0.07, 0.40, 0, 0, 0.09, 0.46, 0.06, 0);

        // Gaunt human neck & feral head thrust forward
        push(cyl, skin, 0, 0.64, 0.24, 0.35, 0, 0, 0.14, 0.18, 0.14, 1);
        push(ico, skin, 0, 0.82, 0.36, 0.15, 0, 0, 0.40, 0.46, 0.42, 1);
        push(box, 0x4a1618, 0, 0.67, 0.53, 0.2, 0, 0, 0.15, 0.09, 0.09, 1); // Bloodied jaw
        push(box, eye, -0.08, 0.85, 0.56, 0, 0, 0, 0.055, 0.036, 0.035, 1);
        push(box, eye, 0.08, 0.85, 0.56, 0, 0, 0, 0.055, 0.036, 0.035, 1);

        // Hair (ragged long locks for female; messy short crop for male)
        if (isFemale) {
            push(ico, hair, 0, 0.88, 0.30, 0, 0, 0, 0.42, 0.34, 0.40, 1);
            push(cone, hair, 0, 0.66, 0.12, -0.65, 0, 0, 0.34, 0.52, 0.18, 1);
            push(cone, hair, -0.18, 0.70, 0.30, 0.1, 0, 0.35, 0.12, 0.38, 0.12, 1);
            push(cone, hair, 0.18, 0.70, 0.30, 0.1, 0, -0.35, 0.12, 0.38, 0.12, 1);
        } else {
            push(ico, hair, 0, 0.92, 0.32, 0, 0, 0, 0.38, 0.22, 0.36, 1);
        }

        // Long reaching clawed arms with shoulder joints anchored cleanly into torso
        const armX = isFemale ? 0.245 : 0.285;
        for (const s of [-1, 1]) {
            const armPart = s < 0 ? 2 : 3;
            push(dod, shirt, s * (armX - 0.03), 0.56, 0.14, 0, 0, 0, 0.21, 0.21, 0.21, 0);
            push(cyl, shirt, s * armX, 0.48, 0.20, -0.82, 0, s * 0.10, 0.14, 0.46, 0.14, armPart);
            push(cyl, skin, s * (armX + 0.02), 0.28, 0.56, -1.24, 0, 0, 0.115, 0.46, 0.115, armPart);
            push(dod, wound, s * (armX + 0.02), 0.18, 0.80, 0, 0, 0, 0.14, 0.12, 0.20, armPart);
        }

    } else if (type === EnemyType.TANK) {
        // --- TANK: Hulking, asymmetrical mutated undead brute (organic dead muscle & torn rags, NOT a robot) ---
        const skin = 0x6c7d72;
        const skinDark = 0x4f5c54;
        const flesh = 0x7d3230;
        const bone = 0xc8bfa6;
        const rags = 0x2d3238;
        const eye = 0xff3b22;

        // Bent, heavy-set lumbering legs with torn trousers & bare clawed feet (feet at y = -1.0)
        push(cyl, rags, -0.24, -0.34, 0.08, -0.30, 0, 0.08, 0.32, 0.56, 0.32, 4);
        push(cyl, skinDark, -0.24, -0.74, -0.02, 0.20, 0, 0, 0.25, 0.50, 0.25, 4);
        push(dod, skinDark, -0.24, -0.92, 0.08, 0, 0, 0, 0.28, 0.16, 0.36, 4);

        push(cyl, rags, 0.24, -0.34, -0.08, 0.22, 0, -0.08, 0.32, 0.56, 0.32, 4);
        push(cyl, skinDark, 0.24, -0.74, -0.02, -0.10, 0, 0, 0.25, 0.50, 0.25, 4);
        push(dod, skinDark, 0.24, -0.92, 0.04, 0, 0, 0, 0.28, 0.16, 0.36, 4);

        // Massive asymmetrical hunched fleshy torso (hunchback traps + torn chest flesh)
        push(ico, skin, 0, 0.28, 0.06, 0.26, 0, 0.04, 0.92, 0.98, 0.72, 0);
        push(dod, skinDark, 0.14, 0.66, -0.10, 0.2, 0, -0.15, 0.72, 0.56, 0.62, 0);
        push(dod, skin, -0.26, 0.56, -0.04, 0.1, 0, 0.2, 0.50, 0.44, 0.46, 0);
        push(ico, flesh, -0.06, 0.32, 0.36, 0, 0, 0.1, 0.42, 0.38, 0.16, 0);
        for (let r = 0; r < 3; r++) {
            push(box, bone, -0.06, 0.22 + r * 0.10, 0.42, 0.05, 0, 0.12, 0.32, 0.04, 0.06, 0);
        }
        for (let v = 0; v < 4; v++) {
            push(dod, bone, 0.04, 0.18 + v * 0.16, -0.30 - v * 0.03, -0.3, 0, 0, 0.14, 0.14, 0.14, 0);
        }
        push(cyl, rags, 0, -0.08, 0.0, 0.05, 0, 0, 0.72, 0.28, 0.56, 0);

        // Sunken snarling feral head buried forward between massive shoulders
        push(ico, skin, -0.04, 0.78, 0.34, 0.18, 0, 0.10, 0.44, 0.44, 0.44, 1);
        push(box, 0x3d1414, -0.04, 0.63, 0.50, 0.25, 0, 0, 0.20, 0.12, 0.14, 1);
        push(box, bone, -0.04, 0.66, 0.55, 0, 0, 0, 0.16, 0.04, 0.04, 1);
        push(box, eye, -0.13, 0.83, 0.54, 0, 0, 0.12, 0.065, 0.04, 0.04, 1);
        push(box, eye, 0.05, 0.82, 0.54, 0, 0, -0.12, 0.065, 0.04, 0.04, 1);

        // Gorilla-like asymmetrical knuckle-dragging mutated arms (100% rigid partId 2 & 3!)
        push(dod, skin, -0.52, 0.54, 0.10, 0, 0, 0.2, 0.38, 0.40, 0.38, 0);
        push(cyl, skin, -0.58, 0.24, 0.20, -0.45, 0, 0.14, 0.30, 0.56, 0.30, 2);
        push(cyl, skinDark, -0.60, -0.16, 0.44, -0.82, 0, 0.06, 0.28, 0.56, 0.28, 2);
        push(dod, flesh, -0.60, -0.34, 0.66, 0.2, 0, 0, 0.34, 0.30, 0.36, 2);

        push(dod, skinDark, 0.50, 0.48, 0.08, 0, 0, -0.2, 0.32, 0.34, 0.32, 0);
        push(cyl, skin, 0.54, 0.18, 0.22, -0.60, 0, -0.14, 0.24, 0.52, 0.24, 3);
        push(cyl, skinDark, 0.56, -0.14, 0.50, -1.05, 0, -0.05, 0.22, 0.48, 0.22, 3);
        push(dod, skin, 0.56, -0.24, 0.72, 0, 0, 0, 0.26, 0.22, 0.30, 3);

    } else if (type === EnemyType.BLOATER) {
        // --- BLOATER (BOMBER): Heavily infected fungal zombie — mushrooms & spore shelves sprouting all over body! ---
        const skin = 0x748562;
        const belly = 0x8ea35a;
        const rags = 0x3b4032;
        const ragsDark = 0x2c3026;
        const capYellow = 0xd6d25a;
        const capOchre = 0xc48b44;
        const capRust = 0x9e5236;
        const capLime = 0xb8d948;
        const stalkPale = 0xdad2b4;

        // Sturdy wide-set legs (feet at y = -1.0)
        push(cyl, ragsDark, -0.21, -0.54, 0, 0, 0, 0.05, 0.25, 0.88, 0.25, 4);
        push(cyl, ragsDark, 0.21, -0.54, 0, 0, 0, -0.05, 0.25, 0.88, 0.25, 4);
        push(box, 0x26241f, -0.21, -0.93, 0.05, 0, 0, 0, 0.21, 0.14, 0.31, 4);
        push(box, 0x26241f, 0.21, -0.93, 0.05, 0, 0, 0, 0.21, 0.14, 0.31, 4);

        // Hunched ragged upper torso & organic swollen gut
        push(cyl, rags, 0, 0.42, -0.02, 0.16, 0, 0, 0.66, 0.88, 0.48, 0);
        push(ico, belly, 0, 0.18, 0.14, 0.08, 0, 0, 0.68, 0.80, 0.60, 0);
        push(dod, ragsDark, 0, 0.64, -0.10, 0.15, 0, 0, 0.54, 0.40, 0.40, 0);

        // Infected head tilted sideways, half-overgrown with fungal crown
        push(ico, skin, 0.04, 0.96, 0.14, 0.14, 0, -0.18, 0.45, 0.45, 0.43, 1);
        push(box, 0x3b201c, 0.04, 0.81, 0.32, 0.15, 0, 0, 0.14, 0.08, 0.08, 1);
        push(box, capLime, -0.05, 0.99, 0.34, 0, 0, 0, 0.06, 0.04, 0.04, 1);
        push(box, capLime, 0.13, 0.97, 0.34, 0, 0, 0, 0.06, 0.04, 0.04, 1);

        // Heavy outstretched arms anchored solidly into torso shoulders
        for (const s of [-1, 1]) {
            const armPart = s < 0 ? 2 : 3;
            push(dod, rags, s * 0.35, 0.62, 0.05, 0, 0, 0, 0.28, 0.28, 0.26, 0);
            push(cyl, rags, s * 0.40, 0.52, 0.12, -0.55, 0, s * 0.18, 0.21, 0.46, 0.21, armPart);
            push(cyl, skin, s * 0.45, 0.26, 0.40, -1.08, 0, s * 0.08, 0.175, 0.44, 0.175, armPart);
            push(dod, skin, s * 0.45, 0.18, 0.62, 0, 0, 0, 0.19, 0.15, 0.21, armPart);
        }

        // --- FUNGAL / MUSHROOM GROWTHS SPROUTING ALL OVER THE BODY (Advanced Infection!) ---
        // 1. Head / Face fungal crown (Cordyceps-style bloom on right temple & crown)
        pushMushroom(-0.14, 1.08, 0.16, 0.25, 0, 0.55, 1.05, capOchre, stalkPale, 1);
        pushMushroom(-0.04, 1.15, 0.06, -0.15, 0, 0.15, 0.85, capYellow, stalkPale, 1);
        pushMushroom(0.16, 1.04, -0.02, -0.25, 0, -0.65, 0.72, capRust, stalkPale, 1);

        // 2. Belly & Chest fungal shelf clusters
        pushMushroom(-0.16, 0.24, 0.36, 1.25, 0, 0.35, 1.15, capLime, stalkPale, 0);
        pushMushroom(0.14, 0.10, 0.38, 1.35, 0, -0.25, 1.22, capYellow, stalkPale, 0);
        pushMushroom(0.02, 0.42, 0.32, 1.10, 0, 0.10, 0.90, capOchre, stalkPale, 0);
        pushMushroom(-0.24, 0.04, 0.24, 1.40, 0, 0.65, 0.82, capRust, stalkPale, 0);

        // 3. Shoulders & Hunched Back fungal shelves (clearly visible from top-down gameplay camera!)
        pushMushroom(-0.34, 0.74, -0.04, -0.20, 0, 0.55, 1.30, capOchre, stalkPale, 0);
        pushMushroom(0.32, 0.70, -0.06, -0.25, 0, -0.58, 1.18, capYellow, stalkPale, 0);
        pushMushroom(-0.14, 0.66, -0.26, -1.15, 0, 0.25, 1.25, capLime, stalkPale, 0);
        pushMushroom(0.16, 0.52, -0.28, -1.25, 0, -0.30, 1.10, capRust, stalkPale, 0);
        pushMushroom(0.0, 0.34, -0.28, -1.35, 0, 0.05, 0.95, capOchre, stalkPale, 0);

        // 4. Arms & Thighs fungal growths
        pushMushroom(-0.52, 0.42, 0.24, 0.4, 0, 1.1, 0.75, capYellow, stalkPale, 2);
        pushMushroom(0.54, 0.34, 0.32, 0.5, 0, -1.1, 0.72, capLime, stalkPale, 3);
        pushMushroom(-0.28, -0.34, 0.10, 1.1, 0, 0.7, 0.70, capOchre, stalkPale, 4);
        pushMushroom(0.28, -0.44, -0.08, -1.0, 0, -0.7, 0.68, capRust, stalkPale, 4);

    } else {
        // --- WALKER (Male & Female): Classic human-proportioned shambling zombie in torn clothes ---
        const skin = isFemale ? 0x9ca898 : 0x8ea08c;
        const hair = isFemale ? 0x2b221e : 0x453d36;
        const coat = isFemale ? 0x5c464a : 0x544b45;
        const coatDark = isFemale ? 0x423034 : 0x3b3430;
        const pants = isFemale ? 0x323744 : 0x363d48;
        const wound = 0x7d1c20;
        const eye = 0xff5544;

        // Grounded human legs (slimmer for female, feet at y = -1.0)
        const legX = isFemale ? 0.14 : 0.165;
        const legW = isFemale ? 0.19 : 0.23;
        push(cyl, pants, -legX, -0.52, 0.04, -0.10, 0, 0, legW, 0.92, legW, 4);
        push(cyl, pants, legX, -0.52, -0.05, 0.12, 0, 0, legW, 0.92, legW, 4);
        push(box, 0x2d241f, -legX, -0.93, 0.07, 0, 0, 0, isFemale ? 0.17 : 0.19, 0.13, 0.28, 4);
        push(box, 0x2d241f, legX, -0.93, -0.02, 0, 0, 0, isFemale ? 0.17 : 0.19, 0.13, 0.28, 4);

        // Human torso (broad ragged coat/shirt for male; tapered waist + shredded cardigan/hem for female)
        if (isFemale) {
            push(cyl, coat, 0, 0.34, 0.04, 0.16, 0, 0.03, 0.50, 0.86, 0.36, 0);
            push(cone, coatDark, 0, -0.08, 0.02, 0.05, 0, 0, 0.58, 0.44, 0.42, 0); // Torn skirt/coat hem
        } else {
            push(cyl, coat, 0, 0.32, 0.04, 0.18, 0, 0.04, 0.58, 0.90, 0.40, 0);
            push(cyl, coatDark, 0, -0.06, 0.01, 0.05, 0, 0, 0.60, 0.30, 0.42, 0);
        }
        // Visible chest/shoulder flesh wound patch
        push(box, wound, -0.08, 0.34, 0.23, 0.18, 0, -0.15, 0.16, 0.20, 0.05, 0);

        // Neck & tilted zombie head
        push(cyl, skin, 0.02, 0.78, 0.12, 0.18, 0, -0.08, 0.16, 0.18, 0.16, 1);
        push(ico, skin, 0.04, 0.98, 0.16, 0.18, 0, -0.14, 0.44, 0.50, 0.44, 1);
        push(box, 0x45181a, 0.04, 0.82, 0.36, 0.15, 0, 0, 0.15, 0.08, 0.08, 1); // Bloodstained open mouth
        push(box, eye, -0.06, 1.00, 0.37, 0, 0, 0, 0.055, 0.036, 0.035, 1);
        push(box, eye, 0.12, 0.98, 0.37, 0, 0, 0, 0.055, 0.036, 0.035, 1);

        // Hair (long ragged female hair vs short unkempt male hair)
        if (isFemale) {
            push(ico, hair, 0.04, 1.04, 0.12, 0, 0, -0.1, 0.46, 0.34, 0.44, 1);
            push(cone, hair, 0.04, 0.76, -0.06, -0.25, 0, 0, 0.40, 0.56, 0.20, 1);
            push(cone, hair, -0.16, 0.82, 0.14, 0, 0, 0.15, 0.14, 0.44, 0.14, 1);
            push(cone, hair, 0.22, 0.80, 0.14, 0, 0, -0.18, 0.14, 0.44, 0.14, 1);
        } else {
            push(ico, hair, 0.04, 1.09, 0.12, 0, 0, -0.1, 0.42, 0.22, 0.40, 1);
        }

        // Classic outstretched zombie arms with solid shoulder caps bridging torso & upper arms (zero gap!)
        const armX = isFemale ? 0.28 : 0.325;
        const armW = isFemale ? 0.16 : 0.19;
        const shCap = isFemale ? 0.23 : 0.27;
        push(dod, coat, -(armX - 0.045), 0.58, 0.09, 0, 0, 0, shCap, shCap, shCap, 0);
        push(cyl, coat, -armX, 0.52, 0.18, -1.15, 0, 0.08, armW, 0.46, armW, 2);
        push(cyl, skin, -(armX + 0.01), 0.40, 0.52, -1.35, 0, 0, armW * 0.82, 0.42, armW * 0.82, 2);
        push(dod, wound, -(armX + 0.01), 0.35, 0.74, 0, 0, 0, 0.15, 0.12, 0.19, 2);

        push(dod, coat, armX - 0.045, 0.56, 0.09, 0, 0, 0, shCap, shCap, shCap, 0);
        push(cyl, coat, armX, 0.46, 0.16, -0.95, 0, -0.10, armW, 0.46, armW, 3);
        push(cyl, skin, armX + 0.01, 0.28, 0.48, -1.18, 0, 0, armW * 0.82, 0.42, armW * 0.82, 3);
        push(dod, wound, armX + 0.01, 0.22, 0.70, 0, 0, 0, 0.15, 0.12, 0.19, 3);
    }

    box.dispose();
    cyl.dispose();
    ico.dispose();
    dod.dispose();
    cone.dispose();

    const merged = BufferGeometryUtils.mergeGeometries(parts, false);
    for (let i = 0; i < parts.length; i++) parts[i].dispose();
    merged.computeVertexNormals();
    merged.userData.isSharedAsset = true;
    return merged;
}

// --- SHARED LOW-POLY VERTEX-COLORED + UV-MAPPED ZOMBIE GEOMETRIES (Created once, Zero-GC) ---
export const ZOMBIE_GEOMETRIES: Record<string, THREE.BufferGeometry> = {
    [`${EnemyType.WALKER}_male`]: createZombieTypeGeometry(EnemyType.WALKER, 'male'),
    [`${EnemyType.WALKER}_female`]: createZombieTypeGeometry(EnemyType.WALKER, 'female'),
    [`${EnemyType.RUNNER}_male`]: createZombieTypeGeometry(EnemyType.RUNNER, 'male'),
    [`${EnemyType.RUNNER}_female`]: createZombieTypeGeometry(EnemyType.RUNNER, 'female'),
    [`${EnemyType.TANK}_male`]: createZombieTypeGeometry(EnemyType.TANK, 'male'),
    [`${EnemyType.BLOATER}_male`]: createZombieTypeGeometry(EnemyType.BLOATER, 'male'),
};

export const ZombieModels = {

    getTexture: (preset: ZombieTexturePreset = 0): THREE.CanvasTexture | null => {
        return createZombieCanvasTexture(preset);
    },

    getGeometry: (typeKey: EnemyType | string, gender: ZombieGender = 'male'): THREE.BufferGeometry => {
        const key = typeof typeKey === 'number' ? typeKey : EnemyType.WALKER;
        const gKey = (key === EnemyType.WALKER || key === EnemyType.RUNNER) ? `${key}_${gender}` : `${key}_male`;
        return ZOMBIE_GEOMETRIES[gKey] || ZOMBIE_GEOMETRIES[`${EnemyType.WALKER}_male`];
    },

    createZombie: (
        typeKey: EnemyType | string,
        typeData: any,
        gender: ZombieGender = 'male',
        texturePreset?: ZombieTexturePreset
    ): THREE.Group => {
        const group = new THREE.Group();
        const defaultPreset: ZombieTexturePreset = typeKey === EnemyType.BLOATER ? 3 : 0;
        const tex = createZombieCanvasTexture(texturePreset ?? defaultPreset);

        const bodyMat = new THREE.MeshStandardMaterial({
            color: 0xffffff,
            vertexColors: true,
            map: tex,
            roughness: 0.84,
            metalness: 0.04,
            flatShading: true
        });

        const geo = ZombieModels.getGeometry(typeKey, gender);
        const body = new THREE.Mesh(geo, bodyMat);

        const scale = typeData.scale || 1.0;
        const widthScale = typeData.widthScale || 1.0;

        body.castShadow = true;
        body.userData = { isBody: true, baseY: 0 };

        group.scale.set(widthScale * scale, scale, widthScale * scale);

        // Add Ash Pile (Hidden by default)
        const ash = new THREE.Mesh(GEOMETRY.ashPile, MATERIALS.ash);
        ash.scale.setScalar(0.1);
        ash.visible = false;
        ash.name = 'AshPile';
        group.add(ash);

        group.add(body);

        // VINTERDÖD HIGH-PERFORMANCE INSTANCING BYPASS:
        // Cache the body reference on the group and set it to invisible by default.
        // The instanced ZombieRenderer renders active, living zombies.
        group.userData.cachedBody = body;
        body.visible = false;

        return group;
    },

    createCorpse: (sourceMesh: THREE.Group): THREE.Group => {
        const oldUserData = sourceMesh.userData;
        (sourceMesh as any).userData = {};

        const corpse = sourceMesh.clone();
        sourceMesh.userData = oldUserData;
        corpse.userData = { isCorpse: true };

        const isLyingDown = Math.abs(sourceMesh.rotation.x + Math.PI / 2) < 0.5;
        if (!isLyingDown) {
            corpse.rotation.x = -Math.PI / 2;
            corpse.rotation.z = Math.random() * Math.PI * 2;
        }
        corpse.position.y = 0.2;

        corpse.traverse((child) => {
            if (child instanceof THREE.Mesh) {
                child.material = child.material.clone();
                child.material.color.multiplyScalar(0.5);
                child.visible = true;
            }
        });
        return corpse;
    }
};
