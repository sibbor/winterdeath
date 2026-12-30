import * as THREE from 'three';
import { GEOMETRY } from '../geometry';
import { PLAYER_CHARACTER, FLASHLIGHT, FamilyMemberID } from '../../../content/constants';
import { createPixelModel, createSotisModel, createPanterModel } from './WildlifeModels';
import { HoldableID, ToolID, WeaponID } from '../../../entities/player/CombatTypes';
import { WeaponHoldStyle, WeaponModels } from './WeaponModels';
import { HairShader } from '../HairShader';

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
let cachedFlashlightBeamAssets: { geometry: THREE.BufferGeometry; material: THREE.MeshBasicMaterial } | null = null;

const getFlashlightBeamAssets = () => {
    if (cachedFlashlightBeamAssets) return cachedFlashlightBeamAssets;
    const coneLen = 22;
    const coneRadius = Math.tan(FLASHLIGHT.angle * 0.62) * coneLen;
    const coneGeo = new THREE.ConeGeometry(coneRadius, coneLen, 20, 1, true);
    coneGeo.translate(0, -coneLen * 0.5, 0);
    coneGeo.rotateX(-Math.PI * 0.5);
    coneGeo.userData.isSharedAsset = true;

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
    coneMat.userData = { isSharedAsset: true };

    cachedFlashlightBeamAssets = { geometry: coneGeo, material: coneMat };
    return cachedFlashlightBeamAssets;
};

const getLaserAssets = () => {
    if (cachedLaserAssets) return cachedLaserAssets;

    let texture: THREE.Texture | null = null;
    if (typeof document !== 'undefined') {
        const canvas = document.createElement('canvas');
        canvas.width = 4;
        canvas.height = 256;
        const ctx = canvas.getContext('2d')!;
        const grad = ctx.createLinearGradient(0, 0, 0, 256);

        // Dead Nation crisp red tactical laser sight (brightened slightly for clarity)
        grad.addColorStop(0, 'rgba(255, 95, 75, 1.0)');
        grad.addColorStop(0.5, 'rgba(255, 48, 36, 0.90)');
        grad.addColorStop(0.85, 'rgba(255, 28, 20, 0.38)');
        grad.addColorStop(1, 'rgba(255, 12, 12, 0)');

        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, 4, 256);
        texture = new THREE.CanvasTexture(canvas);
    }

    const geometry = new THREE.PlaneGeometry(0.062, 24);
    geometry.rotateX(-Math.PI / 2);
    geometry.translate(0, 0, 12);
    geometry.userData.isSharedAsset = true;

    const material = new THREE.MeshBasicMaterial({
        map: texture,
        color: 0xff4433,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide
    });
    material.userData = { isSharedAsset: true };

    cachedLaserAssets = { geometry, material };
    return cachedLaserAssets;
};

// --- SCULPTED LOW-POLY GEOMETRY HELPERS (Created once, Zero-GC reuse) ---

type HeadVariant = 'robert' | 'esmeralda' | 'loke' | 'nathalie' | 'jordan';

/**
 * Builds a clean, symmetrical sculpted faceted low-poly human head tailored per character
 * (matching docs/*.jpeg turnaround silhouettes).
 * Facial features (eyes, brows, nose, lips, mustache) are built as real 3D geometry!
 */
function createSculptedHeadGeometry(variant: HeadVariant): THREE.BufferGeometry {
    const isChild = variant === 'jordan';
    const r = isChild ? 0.335 : 0.274;
    const geo = new THREE.SphereGeometry(r, 14, 11);
    const pos = geo.attributes.position;
    const uvs = new Float32Array(pos.count * 2);

    const xScale =
        variant === 'jordan' ? 0.98 :
        variant === 'robert' ? 0.91 :
        variant === 'loke' ? 0.88 :
        variant === 'esmeralda' ? 0.85 : 0.87;
    const yScale = isChild ? 1.02 : 1.12;
    const jawTaperX =
        variant === 'jordan' ? 0.16 :
        variant === 'robert' ? 0.22 :
        variant === 'loke' ? 0.32 :
        variant === 'esmeralda' ? 0.42 : 0.36;

    for (let i = 0; i < pos.count; i++) {
        let x = pos.getX(i);
        let y = pos.getY(i);
        let z = pos.getZ(i);

        const ny = y / r; // -1 (chin) .. +1 (crown)
        const nx = x / r; // -1 .. +1
        const nz = z / r; // -1 (back) .. +1 (face)

        y *= yScale;
        x *= xScale;

        // Taper jaw & chin cleanly below eye line (ny < -0.1)
        if (ny < -0.1) {
            const jawT = Math.min(1, (-0.1 - ny) / 0.9);
            x *= (1.0 - jawT * jawTaperX);
            if (nz < 0) z *= (1.0 - jawT * 0.34);
            else z *= (1.0 - jawT * (isChild ? 0.12 : 0.16));

            // Strong square masculine jaw corners on Robert
            if (variant === 'robert' && ny < -0.25 && ny > -0.68 && Math.abs(nx) > 0.45 && nz > -0.15) {
                x *= 1.07;
            }
            // Defined chin projection on adults
            if (!isChild && nz > 0.25 && ny < -0.58) {
                z += (variant === 'robert' ? 0.030 : 0.022) * jawT;
            }
        }

        // Subtle sculpted brow ridge (ny ~ 0.18..0.38, front)
        if (nz > 0.55 && ny > 0.18 && ny < 0.38 && Math.abs(nx) < 0.68) {
            const browW = Math.sin(((ny - 0.18) / 0.20) * Math.PI);
            z += browW * (variant === 'robert' || variant === 'loke' ? 0.015 : 0.008);
        }

        // Soft cheek fullness on Jordan & Nathalie
        if ((isChild || variant === 'nathalie') && nz > 0.35 && ny > -0.45 && ny < 0.0 && Math.abs(nx) > 0.25 && Math.abs(nx) < 0.78) {
            z += isChild ? 0.016 : 0.009;
        }

        // Fuller back-of-head cranium
        if (nz < -0.2 && ny > -0.15) {
            z *= 1.05;
        }

        pos.setXYZ(i, x, y, z);

        // Front-centered spherical UV: u = 0.5 at (x=0, z>0), v = 0..1 bottom..top
        const angle = Math.atan2(x, z);
        const u = 0.5 + angle / (Math.PI * 2);
        const v = Math.max(0.01, Math.min(0.99, 0.5 + ny * 0.5));
        uvs[i * 2] = u;
        uvs[i * 2 + 1] = v;
    }

    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geo.computeVertexNormals();
    return geo;
}

/**
 * Builds a clean faceted low-poly 3D nose (tapered bridge + tip).
 */
function createSculptedNoseGeometry(isChild: boolean): THREE.BufferGeometry {
    const w = isChild ? 0.042 : 0.044;
    const h = isChild ? 0.068 : 0.095;
    const d = isChild ? 0.042 : 0.056;
    const geo = new THREE.BoxGeometry(w, h, d, 2, 2, 1);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
        let x = pos.getX(i);
        let y = pos.getY(i);
        let z = pos.getZ(i);
        const ty = (y + h * 0.5) / h; // 0 = bottom, 1 = top bridge
        // Narrower at top bridge, slightly wider at nostrils/tip
        x *= (1.15 - ty * 0.52);
        // Project tip forward at bottom-front, taper into brow at top
        if (z > 0) {
            z *= (1.25 - ty * 0.75);
        }
        pos.setXYZ(i, x, y, z);
    }
    geo.computeVertexNormals();
    return geo;
}

/**
 * Builds a single seamless sculpted long-hair mesh that:
 * 1) Covers the entire top & back of the skull smoothly (zero flat cylinder caps or bald spots),
 * 2) Curves naturally over the rounded head shape and parts cleanly around the face/temples,
 * 3) Drapes downward in soft wavy locks past the shoulders with uv.y = 1 at crown -> 0 at tips
 *    so HairShader pins the crown calmly and flows naturally at the lower lengths.
 */
function createLongDrapedHairGeometry(): THREE.BufferGeometry {
    const radialSegs = 36;
    const heightSegs = 20;

    const positions: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];

    // Generous volumetric clearance over Esmeralda's skull (r=0.274 + brow=0.282) so skull NEVER pokes through!
    const rx = 0.276;
    const ry = 0.348;
    const rzFront = 0.304;
    const rzBack = 0.322;
    const drapeLen = 0.54;
    const skullCutoff = 0.44;

    for (let iy = 0; iy <= heightSegs; iy++) {
        const t = iy / heightSegs; // 0 = top center of crown, 1 = bottom curl tips

        for (let ix = 0; ix <= radialSegs; ix++) {
            const u = ix / radialSegs;
            // Base azimuth: 0 = +Z (front center), +/-PI = -Z (back center)
            let theta = (u - 0.5) * Math.PI * 2;
            const absTheta = Math.abs(theta);
            const signTheta = theta >= 0 ? 1 : -1;

            // Natural forehead hairline: solid full crown down to t=0.26, then parts cleanly around face/temples!
            const partT = Math.max(0, Math.min(1, (t - 0.24) / 0.24));
            const smoothPart = partT * partT * (3 - 2 * partT);
            const minFaceAngle = 0.84 * smoothPart;
            if (absTheta < Math.PI && minFaceAngle > 0.001) {
                const remapped = minFaceAngle + (absTheta / Math.PI) * (Math.PI - minFaceAngle);
                theta = signTheta * remapped;
            }

            const sinT = Math.sin(theta);
            const cosT = Math.cos(theta);
            const rz = cosT >= 0 ? rzFront : rzBack;

            let x = 0;
            let y = 0;
            let z = 0;
            let shaderV = 1.0; // 1.0 = 100% pinned (ZERO motion on crown!)

            if (t <= skullCutoff) {
                // Upper skull dome: curves smoothly from crown apex (phi=0) down to ear/temple equator
                const skullT = t / skullCutoff;
                const phi = skullT * Math.PI * 0.50;
                const sinP = Math.sin(phi);
                const cosP = Math.cos(phi);

                // Subtle sculpted wave ridges starting gently near temples
                const templeRidge = Math.sin(theta * 9.0) * 0.008 * skullT * skullT;
                const partDip = (1.0 - Math.min(1, absTheta / 0.40)) * 0.008 * Math.sin(skullT * Math.PI);
                x = sinP * sinT * (rx + templeRidge);
                y = cosP * ry - partDip;
                z = sinP * cosT * (rz + templeRidge);
                // Keep crown 100% locked to the skull (ZERO shader sway on top of head!)
                shaderV = 1.0;
            } else {
                // Hanging wavy & curly locks below the skull equator!
                const hangT = (t - skullCutoff) / (1.0 - skullCutoff); // 0 = ear level, 1 = bottom tips
                const eqPhi = Math.PI * 0.50;
                const sinEq = Math.sin(eqPhi);
                const cosEq = Math.cos(eqPhi);

                // Distinct sculpted 3D wavy/curly lock ridges + S-curve spiral bounce!
                const lockId = Math.floor(((theta + Math.PI) / (Math.PI * 2)) * 11.0);
                const lockPhase = lockId * 1.35;
                const lockRidge = Math.abs(Math.sin(theta * 5.5)) * 0.036 * Math.sin(hangT * Math.PI * 0.85);
                const curlWaveX = Math.sin(hangT * Math.PI * 3.2 + lockPhase) * 0.044 * hangT;
                const curlWaveZ = Math.cos(hangT * Math.PI * 3.2 + lockPhase) * 0.036 * hangT;

                // Scalloped natural lock lengths
                const lockLenMod = 0.86 + 0.16 * Math.sin(theta * 5.5) + 0.08 * Math.cos(theta * 11.0);
                // Soft outward fullness so curls frame shoulders & never clip into neck/chin
                const flare = 1.04 + hangT * 0.22;

                const radX = (sinEq * rx * flare) + lockRidge;
                const radZ = (sinEq * rz * flare) + lockRidge;

                x = sinT * radX + curlWaveX;
                y = (cosEq * ry) - (hangT * drapeLen * lockLenMod);
                z = cosT * radZ - hangT * 0.028 + curlWaveZ;
                // Only hanging lengths flex in HairShader (0 at ears -> 1 at bottom tips!)
                shaderV = 1.0 - hangT;
            }

            positions.push(x, y, z);
            uvs.push(u * 4.0, shaderV);
        }
    }

    const rowStride = radialSegs + 1;
    const frontPartCol = (radialSegs / 2) - 1;
    for (let iy = 0; iy < heightSegs; iy++) {
        for (let ix = 0; ix < radialSegs; ix++) {
            // Leave the center-part face opening cleanly open below the forehead hairline
            if (ix === frontPartCol && iy >= 5) continue;
            const a = iy * rowStride + ix;
            const b = a + 1;
            const c = (iy + 1) * rowStride + ix;
            const d = c + 1;
            indices.push(a, c, b);
            indices.push(b, c, d);
        }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
}

/**
 * Builds a true 3D helical corkscrew curl ("korkskruvslock") that starts WIDE & VOLUMINOUS
 * at the crown/root (y=0, uv.y=1 pinned) to cover the head richly, and tapers smoothly narrower
 * down to a crisp springy ringlet tip (y=-length, uv.y=0 flowing).
 */
function createCorkscrewCurlGeometry(length = 0.56, helixRadius = 0.064, tubeRadius = 0.042, turns = 3.5): THREE.BufferGeometry {
    const tubularSegs = 14;
    const radialSegs = 5;
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i <= 12; i++) {
        const t = i / 12;
        const angle = t * turns * Math.PI * 2;
        // Wide & lush near the crown (t ~ 0.05..0.3), then gracefully tapering narrower toward the bottom tip!
        const rootBlend = Math.min(1.0, 0.45 + t * 5.0);
        const downTaper = 1.0 - t * 0.56;
        const r = helixRadius * rootBlend * downTaper;
        pts.push(new THREE.Vector3(Math.cos(angle) * r, -t * length, Math.sin(angle) * r));
    }
    const curve = new THREE.CatmullRomCurve3(pts);
    const geo = new THREE.TubeGeometry(curve, tubularSegs, tubeRadius, radialSegs, false);

    // Thick, lush volume at the top/crown -> smoothly tapered ringlet tips at the bottom!
    const pos = geo.attributes.position;
    const uv = geo.attributes.uv;
    const ringSize = radialSegs + 1;
    for (let i = 0; i <= tubularSegs; i++) {
        const t = i / tubularSegs;
        const center = curve.getPointAt(t);
        const taper = 1.08 - t * 0.72; // 1.08x wide at top -> 0.36x sleek tip at bottom
        for (let j = 0; j < ringSize; j++) {
            const idx = i * ringSize + j;
            const px = center.x + (pos.getX(idx) - center.x) * taper;
            const py = center.y + (pos.getY(idx) - center.y) * taper;
            const pz = center.z + (pos.getZ(idx) - center.z) * taper;
            pos.setXYZ(idx, px, py, pz);
            uv.setXY(idx, j / radialSegs, 1.0 - t);
        }
    }
    geo.computeVertexNormals();
    return geo;
}

/**
 * Builds an anatomical elliptical tapered torso with front-centered UVs for painted parka/puffer textures.
 */
function createTorsoGeometry(topRx: number, topRz: number, botRx: number, botRz: number, height: number): THREE.BufferGeometry {
    const geo = new THREE.CylinderGeometry(1, 1, height, 12, 3);
    const pos = geo.attributes.position;
    const uvs = new Float32Array(pos.count * 2);
    const halfH = height * 0.5;
    for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i);
        const y = pos.getY(i);
        const z = pos.getZ(i);
        const t = (y + halfH) / height; // 0 = bottom, 1 = top
        const rx = botRx + (topRx - botRx) * t;
        const rz = botRz + (topRz - botRz) * t;
        const chestBoost = (z > 0 && t > 0.45 && t < 0.88) ? 1.08 : 1.0;
        const fx = x * rx;
        const fz = z * rz * chestBoost;
        pos.setXYZ(i, fx, y, fz);

        const angle = Math.atan2(fx, fz);
        uvs[i * 2] = 0.5 + angle / (Math.PI * 2);
        uvs[i * 2 + 1] = t;
    }
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geo.computeVertexNormals();
    return geo;
}

/**
 * Builds a clean low-poly hand (palm + tapered fingers + angled thumb) matching Tripo3D silhouette.
 */
function createSculptedHandGeometry(isMitten: boolean): THREE.BufferGeometry {
    const geo = new THREE.BoxGeometry(isMitten ? 0.13 : 0.105, isMitten ? 0.16 : 0.17, isMitten ? 0.085 : 0.065, 2, 2, 1);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
        let x = pos.getX(i);
        let y = pos.getY(i);
        let z = pos.getZ(i);
        // Taper fingertips slightly downward (-Y)
        if (y < -0.02) {
            x *= 0.84;
            z *= 0.78;
        }
        // Subtle inward palm curl (+Z)
        if (y < 0) z += 0.015;
        pos.setXYZ(i, x, y, z);
    }
    geo.computeVertexNormals();
    return geo;
}

/**
 * Cached procedural CanvasTextures for crisp low-poly details
 * (512x512 painted faces, 512x512 winter outerwear + snow flecks, name patches, knit beanie, camo bandana)
 */
const textureCache = new Map<string, THREE.CanvasTexture>();

function hexToRgbStr(hex: number, mult = 1.0): string {
    const r = Math.min(255, Math.max(0, Math.round(((hex >> 16) & 255) * mult)));
    const g = Math.min(255, Math.max(0, Math.round(((hex >> 8) & 255) * mult)));
    const b = Math.min(255, Math.max(0, Math.round((hex & 255) * mult)));
    return `rgb(${r},${g},${b})`;
}

/**
 * Generates a clean skin & hairline texture for the sculpted head mesh.
 * All facial features (eyes, eyebrows, nose, lips, mustache) are real 3D geometry —
 * NO stretched photo projections!
 * For Loke ('buzz'), paints his clean buzzcut fade flush onto the skull (zero floating eggshell!).
 */
function getHeadSkinTexture(style: CharacterStyle): THREE.CanvasTexture | null {
    if (typeof document === 'undefined') return null;
    const key = style.id === 'generic'
        ? `head_skin_v3_g_${style.skin.toString(16)}_${style.hairStyle}_${style.hair.toString(16)}_${style.hasStubble ? 1 : 0}_${style.isChild ? 1 : 0}`
        : `head_skin_v3_${style.id}`;
    const existing = textureCache.get(key);
    if (existing) return existing;

    const W = 256;
    const H = 256;
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    // 1. Clean base skin tone
    ctx.fillStyle = hexToRgbStr(style.skin, 1.0);
    ctx.fillRect(0, 0, W, H);

    // Subtle soft cheek warmth & chin shading
    const cx = W * 0.5;
    if (style.isChild) {
        for (const side of [-1, 1]) {
            const cg = ctx.createRadialGradient(cx + side * 24, H * 0.56, 2, cx + side * 24, H * 0.56, 16);
            cg.addColorStop(0, 'rgba(225,115,105,0.26)');
            cg.addColorStop(1, 'rgba(225,115,105,0)');
            ctx.fillStyle = cg;
            ctx.beginPath();
            ctx.arc(cx + side * 24, H * 0.56, 16, 0, Math.PI * 2);
            ctx.fill();
        }
    }

    // 2. Loke's flush buzzcut fade directly on the skull (matches Loke.jpeg — zero eggshell!)
    if (style.hairStyle === 'buzz') {
        // Tapered fade gradient along sides & back
        const fadeGrad = ctx.createLinearGradient(0, H * 0.24, 0, H * 0.56);
        fadeGrad.addColorStop(0.0, hexToRgbStr(style.hair, 1.0));
        fadeGrad.addColorStop(0.55, hexToRgbStr(style.hair, 0.85));
        fadeGrad.addColorStop(1.0, hexToRgbStr(style.skin, 1.0));

        // Full back & sides faded buzz
        ctx.fillStyle = fadeGrad;
        ctx.fillRect(0, H * 0.24, W * 0.34, H * 0.38);
        ctx.fillRect(W * 0.66, H * 0.24, W * 0.34, H * 0.38);

        // Crisp dark crown + clean squared-off hairline across forehead
        ctx.fillStyle = hexToRgbStr(style.hair, 1.0);
        ctx.beginPath();
        ctx.moveTo(0, H * 0.36);
        ctx.lineTo(W * 0.35, H * 0.35);
        ctx.lineTo(W * 0.39, H * 0.25);
        ctx.lineTo(W * 0.61, H * 0.25);
        ctx.lineTo(W * 0.65, H * 0.35);
        ctx.lineTo(W, H * 0.36);
        ctx.lineTo(W, 0);
        ctx.lineTo(0, 0);
        ctx.closePath();
        ctx.fill();
    }

    // 3. Subtle beard stubble tint on Robert's jaw/chin
    if (style.hasStubble) {
        const stubGrad = ctx.createLinearGradient(0, H * 0.58, 0, H * 0.90);
        stubGrad.addColorStop(0, 'rgba(92,66,44,0)');
        stubGrad.addColorStop(0.4, 'rgba(92,66,44,0.18)');
        stubGrad.addColorStop(1, 'rgba(78,54,36,0.22)');
        ctx.fillStyle = stubGrad;
        ctx.beginPath();
        ctx.ellipse(cx, H * 0.72, 38, 30, 0, 0, Math.PI * 2);
        ctx.fill();
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    textureCache.set(key, tex);
    return tex;
}

/**
 * Generates a clean faceted winter outerwear texture (parka seams, quilted puffer baffles,
 * subtle fabric weave — NO raw photo smear!).
 */
function getJacketTexture(style: CharacterStyle): THREE.CanvasTexture | null {
    if (typeof document === 'undefined') return null;
    const key = style.id === 'generic'
        ? `jacket_v3_g_${style.jacket.toString(16)}_${style.hasPufferBands ? 1 : 0}_${style.hasParkaSkirt ? 1 : 0}`
        : `jacket_v3_${style.id}`;
    const existing = textureCache.get(key);
    if (existing) return existing;

    const W = 256;
    const H = 256;
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    // Base jacket color
    ctx.fillStyle = hexToRgbStr(style.jacket, 1.0);
    ctx.fillRect(0, 0, W, H);

    // Subtle matte fabric grain
    for (let y = 0; y < H; y += 6) {
        ctx.fillStyle = y % 12 === 0 ? 'rgba(0,0,0,0.05)' : 'rgba(255,255,255,0.025)';
        ctx.fillRect(0, y, W, 2);
    }

    // Horizontal quilted puffer seams for Nathalie & Jordan
    if (style.hasPufferBands) {
        for (let row = 1; row <= 5; row++) {
            const sy = (H / 6) * row;
            ctx.fillStyle = 'rgba(0,0,0,0.30)';
            ctx.fillRect(0, sy - 2, W, 3);
            ctx.fillStyle = 'rgba(255,255,255,0.06)';
            ctx.fillRect(0, sy + 1, W, 2);
        }
    }

    // Parka vertical storm-flap & panel seams for Robert & Esmeralda
    if (style.hasParkaSkirt) {
        const cx = W * 0.5;
        ctx.fillStyle = hexToRgbStr(style.jacketAccent, 0.90);
        ctx.fillRect(cx - 7, 0, 14, H);
        ctx.strokeStyle = 'rgba(0,0,0,0.28)';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(cx - 7, 0, 14, H);
        ctx.fillStyle = 'rgba(0,0,0,0.18)';
        ctx.fillRect(0, H * 0.58, W, 2);
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    textureCache.set(key, tex);
    return tex;
}

function getNamePatchTexture(label: string, bgHex: string, textHex: string): THREE.CanvasTexture | null {
    if (typeof document === 'undefined') return null;
    const key = `patch_${label}_${bgHex}_${textHex}`;
    const existing = textureCache.get(key);
    if (existing) return existing;

    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 44;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.fillStyle = bgHex;
    ctx.fillRect(0, 0, 128, 44);
    ctx.strokeStyle = 'rgba(0,0,0,0.45)';
    ctx.lineWidth = 4;
    ctx.strokeRect(2, 2, 124, 40);

    ctx.fillStyle = textHex;
    ctx.font = 'bold 20px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, 64, 23);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    textureCache.set(key, tex);
    return tex;
}

function getRibbedKnitTexture(baseHex: string, stripeHex: string): THREE.CanvasTexture | null {
    if (typeof document === 'undefined') return null;
    const key = `knit_${baseHex}_${stripeHex}`;
    const existing = textureCache.get(key);
    if (existing) return existing;

    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 64;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.fillStyle = baseHex;
    ctx.fillRect(0, 0, 64, 64);
    ctx.fillStyle = stripeHex;
    for (let x = 0; x < 64; x += 8) {
        ctx.fillRect(x, 0, 4, 64);
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(3, 1);
    tex.colorSpace = THREE.SRGBColorSpace;
    textureCache.set(key, tex);
    return tex;
}

function getCamoBandanaTexture(): THREE.CanvasTexture | null {
    if (typeof document === 'undefined') return null;
    const key = 'camo_bandana';
    const existing = textureCache.get(key);
    if (existing) return existing;

    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 64;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.fillStyle = '#4a524c';
    ctx.fillRect(0, 0, 64, 64);
    const patches = [
        { c: '#2f3632', x: 4, y: 8, w: 18, h: 12 },
        { c: '#656e67', x: 26, y: 4, w: 20, h: 14 },
        { c: '#383f3b', x: 42, y: 24, w: 18, h: 16 },
        { c: '#6c756d', x: 8, y: 30, w: 22, h: 14 },
        { c: '#292e2b', x: 22, y: 46, w: 24, h: 14 },
        { c: '#5c645e', x: 48, y: 46, w: 14, h: 14 },
    ];
    for (const p of patches) {
        ctx.fillStyle = p.c;
        ctx.fillRect(p.x, p.y, p.w, p.h);
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(2, 2);
    tex.colorSpace = THREE.SRGBColorSpace;
    textureCache.set(key, tex);
    return tex;
}

// --- SHARED LOW-POLY GEOMETRIES FOR ARTICULATED CHARACTERS (Zero-GC reuse) ---
const CHAR_GEO = {
    // Per-character sculpted faceted low-poly heads (matching docs/*.jpeg silhouettes!)
    headRobert: createSculptedHeadGeometry('robert'),
    headEsmeralda: createSculptedHeadGeometry('esmeralda'),
    headLoke: createSculptedHeadGeometry('loke'),
    headNathalie: createSculptedHeadGeometry('nathalie'),
    headJordan: createSculptedHeadGeometry('jordan'),
    neck: new THREE.CylinderGeometry(0.105, 0.12, 0.17, 8),
    ear: new THREE.DodecahedronGeometry(0.042, 0),
    earringHoop: new THREE.TorusGeometry(0.018, 0.005, 5, 10),

    // Real 3D sculpted facial features (eyes, brows, nose, lips, mustache!)
    eyeSclera: new THREE.SphereGeometry(0.036, 8, 6),
    eyeIris: new THREE.SphereGeometry(0.024, 8, 6),
    eyePupil: new THREE.SphereGeometry(0.013, 6, 5),
    eyeGlint: new THREE.SphereGeometry(0.006, 5, 4),
    eyeLid: new THREE.BoxGeometry(0.078, 0.015, 0.022),
    eyebrow: new THREE.BoxGeometry(0.086, 0.022, 0.024),
    noseAdult: createSculptedNoseGeometry(false),
    noseChild: createSculptedNoseGeometry(true),
    lipUpper: new THREE.BoxGeometry(0.082, 0.016, 0.022),
    lipLower: new THREE.BoxGeometry(0.072, 0.018, 0.022),
    mustacheWing: new THREE.DodecahedronGeometry(0.044, 0),
    mustacheCenter: new THREE.BoxGeometry(0.048, 0.036, 0.038),

    // Anatomical elliptical torso & winter outerwear
    pelvis: createTorsoGeometry(0.28, 0.21, 0.26, 0.19, 0.22),
    torsoAdult: createTorsoGeometry(0.35, 0.23, 0.28, 0.20, 0.80),
    torsoSlim: createTorsoGeometry(0.31, 0.21, 0.25, 0.18, 0.78),
    torsoChild: createTorsoGeometry(0.32, 0.24, 0.30, 0.23, 0.76),
    parkaSkirt: createTorsoGeometry(0.29, 0.21, 0.35, 0.26, 0.40),
    pufferBand: createTorsoGeometry(0.35, 0.25, 0.35, 0.25, 0.155),
    pufferBandSlim: createTorsoGeometry(0.32, 0.23, 0.32, 0.23, 0.145),
    collar: new THREE.CylinderGeometry(0.16, 0.19, 0.14, 8),
    highCollar: new THREE.CylinderGeometry(0.21, 0.24, 0.21, 9, 1, true, Math.PI * 0.22, Math.PI * 1.56),
    hoodRim: new THREE.TorusGeometry(0.21, 0.065, 6, 10, Math.PI * 1.45),
    hoodBack: new THREE.DodecahedronGeometry(0.21, 0),
    shirtFront: new THREE.BoxGeometry(0.17, 0.68, 0.05),
    zipperTrim: new THREE.BoxGeometry(0.024, 0.74, 0.03),
    placket: new THREE.BoxGeometry(0.055, 1.08, 0.025),
    ribbedHem: createTorsoGeometry(0.29, 0.21, 0.28, 0.20, 0.10),

    // Limbs (clean anatomical taper with sculpted hands + thumbs)
    shoulderCap: new THREE.DodecahedronGeometry(0.128, 0),
    elbowCap: new THREE.DodecahedronGeometry(0.092, 0),
    upperArm: new THREE.CylinderGeometry(0.112, 0.095, 0.40, 8),
    forearm: new THREE.CylinderGeometry(0.094, 0.078, 0.38, 8),
    iceForearm: new THREE.CylinderGeometry(0.112, 0.090, 0.40, 6),
    hand: createSculptedHandGeometry(false),
    mitten: createSculptedHandGeometry(true),
    thumb: new THREE.BoxGeometry(0.034, 0.075, 0.034),
    cuff: new THREE.CylinderGeometry(0.090, 0.090, 0.07, 8),
    ring: new THREE.TorusGeometry(0.020, 0.007, 4, 6),

    thigh: new THREE.CylinderGeometry(0.138, 0.112, 0.58, 8),
    thighSlim: new THREE.CylinderGeometry(0.122, 0.098, 0.58, 8),
    shin: new THREE.CylinderGeometry(0.110, 0.092, 0.50, 8),
    shinSlim: new THREE.CylinderGeometry(0.096, 0.080, 0.50, 8),
    // Sculpted footwear (anatomical ankle shaft, vamp, rounded toe cap, sole, heel & laces — NO boxy bricks!)
    bootShaft: new THREE.CylinderGeometry(0.088, 0.096, 0.15, 8),
    bootVamp: new THREE.BoxGeometry(0.155, 0.105, 0.19),
    bootToe: new THREE.SphereGeometry(0.078, 8, 6, 0, Math.PI * 2, 0, Math.PI * 0.55),
    bootCuff: new THREE.CylinderGeometry(0.102, 0.102, 0.075, 8),
    bootSole: new THREE.BoxGeometry(0.172, 0.044, 0.295),
    bootHeel: new THREE.BoxGeometry(0.165, 0.052, 0.11),
    bootLace: new THREE.BoxGeometry(0.088, 0.014, 0.016),
    sneakerMidsole: new THREE.BoxGeometry(0.170, 0.050, 0.295),
    sneakerToe: new THREE.SphereGeometry(0.076, 8, 6, 0, Math.PI * 2, 0, Math.PI * 0.52),

    // Accessories (hugging body cleanly)
    backpack: new THREE.BoxGeometry(0.42, 0.56, 0.21),
    backpackTop: new THREE.BoxGeometry(0.38, 0.12, 0.18),
    strapFront: new THREE.BoxGeometry(0.068, 0.56, 0.028),
    strapTop: new THREE.BoxGeometry(0.068, 0.028, 0.28),
    pocket: new THREE.BoxGeometry(0.16, 0.18, 0.042),
    pocketFlap: new THREE.BoxGeometry(0.17, 0.055, 0.052),
    tag: new THREE.BoxGeometry(0.17, 0.062, 0.018),
    fannyPack: new THREE.BoxGeometry(0.30, 0.13, 0.12),
    fannyBelt: createTorsoGeometry(0.28, 0.21, 0.28, 0.21, 0.055),

    // Hair & Headwear (sculpted per character to match docs/*.jpeg!)
    hairCap: new THREE.SphereGeometry(0.284, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.44),
    hairBack: new THREE.SphereGeometry(0.282, 12, 7, Math.PI * 1.05, Math.PI * 0.90, Math.PI * 0.25, Math.PI * 0.54),
    hairCurl: new THREE.DodecahedronGeometry(0.068, 0),
    hairCorkscrewL: createCorkscrewCurlGeometry(0.66, 0.066, 0.042, 4.0),
    hairCorkscrewM: createCorkscrewCurlGeometry(0.54, 0.060, 0.040, 3.5),
    hairCorkscrewTop: createCorkscrewCurlGeometry(0.28, 0.068, 0.046, 2.2),
    hairPixieTuft: new THREE.DodecahedronGeometry(0.088, 0),
    hairBangTuft: new THREE.ConeGeometry(0.046, 0.12, 5),
    beanieCrown: new THREE.SphereGeometry(0.300, 12, 7, 0, Math.PI * 2, 0, Math.PI * 0.52),
    beanieCuff: new THREE.CylinderGeometry(0.294, 0.302, 0.115, 12),
    pomPom: new THREE.DodecahedronGeometry(0.086, 0),
    iceShard: new THREE.ConeGeometry(0.042, 0.15, 4),
};
for (const geo of Object.values(CHAR_GEO)) {
    geo.userData.isSharedAsset = true;
}

function makeMat(color: number, roughness = 0.72, metalness = 0.05, map?: THREE.Texture | null): THREE.MeshStandardMaterial {
    return new THREE.MeshStandardMaterial({
        color,
        roughness,
        metalness,
        map: map || null,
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
    sz = 1,
    castShadow = true
): THREE.Mesh {
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, y, z);
    if (rx !== 0 || ry !== 0 || rz !== 0) mesh.rotation.set(rx, ry, rz);
    if (sx !== 1 || sy !== 1 || sz !== 1) mesh.scale.set(sx, sy, sz);
    mesh.castShadow = castShadow;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
}

interface CharacterStyle {
    id: FamilyMemberID | 'generic';
    patchLabel: string;
    patchBg: string;
    patchText: string;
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
    isSlim?: boolean;
    hasSneakers?: boolean;
    hasBackpack?: boolean;
    backpackColor?: number;
    hasHoodCollar?: boolean;
    hasParkaSkirt?: boolean;
    hasPufferBands?: boolean;
    hasOpenJacket?: boolean;
    hasHighCollar?: boolean;
    hasFannyPack?: boolean;
    hasZipperTrim?: boolean;
    hasBeanie?: boolean;
    beanieColor?: number;
    beanieStripeHex?: string;
    beanieBaseHex?: string;
    hasPomPom?: boolean;
    hasBandana?: boolean;
    hairStyle: 'curly_top' | 'buzz' | 'wavy_long' | 'pixie' | 'bangs';
    headVariant: HeadVariant;
    hasMustache?: boolean;
    mustacheColor?: number;
    hasStubble?: boolean;
    hasEarrings?: boolean;
    lipColor?: number;
    hasRings?: boolean;
    isChild?: boolean;
    hasIceArm?: boolean;
    hasWalkie?: boolean;
}

// Colors & sculpted traits matched to docs/{Robert,Esmeralda,Loke,Nathalie,Jordan}.jpeg
const CHARACTER_STYLES: Record<string, CharacterStyle> = {
    [FamilyMemberID.ROBERT]: {
        id: FamilyMemberID.ROBERT,
        headVariant: 'robert',
        patchLabel: 'WALKER',
        patchBg: '#c8cfd6',
        patchText: '#1c2026',
        skin: 0xe0b292,
        hair: 0x735135,            // Curly medium-brown hair (Robert.jpeg)
        mustacheColor: 0x8c572c,   // Warm golden-brown bushy mustache (Robert.jpeg)
        eyeColor: 0x427cb2,        // Steel-blue eyes
        jacket: 0x664c36,          // Warm brown winter parka (Robert.jpeg)
        jacketAccent: 0x4f3a28,
        shirt: 0x4b5444,           // Olive inner turtleneck
        pants: 0x2c3948,           // Dark slate-navy pants
        boots: 0x5c3e28,           // Brown laced winter boots
        bootSole: 0x1e1a18,
        gloves: 0x2c343e,          // Dark charcoal gloves
        gloveCuff: 0xb22a2a,       // Red inner sleeve cuff
        hasBackpack: true,
        backpackColor: 0x384350,
        hasHoodCollar: true,
        hasParkaSkirt: true,
        hairStyle: 'curly_top',
        hasMustache: true,
        hasStubble: true,
        lipColor: 0xb07660,
        hasWalkie: false,
    },
    [FamilyMemberID.ESMERALDA]: {
        id: FamilyMemberID.ESMERALDA,
        headVariant: 'esmeralda',
        patchLabel: 'ESMERALDA',
        patchBg: '#b8c0c8',
        patchText: '#1a1e24',
        skin: 0xe8bea6,
        hair: 0x482f5c,            // Dark purple wavy hair (per user request!)
        eyeColor: 0x4a82a8,        // Expressive blue-grey eyes (Esmeralda.jpeg)
        jacket: 0x22262a,          // Long charcoal-black winter parka
        jacketAccent: 0x181c20,
        shirt: 0x484434,           // Dark olive-brown turtleneck
        pants: 0x333c46,           // Dark slate pants
        boots: 0x4c3728,           // Dark brown laced boots
        bootSole: 0x1e1a18,
        gloves: 0x2c333c,          // Dark grey gloves
        gloveCuff: 0x383e46,
        isSlim: true,
        hasBackpack: true,
        backpackColor: 0x404852,
        hasParkaSkirt: true,
        hasBeanie: false,
        hairStyle: 'wavy_long',
        lipColor: 0xa6484c,        // Sculpted berry-rose lips
    },
    [FamilyMemberID.LOKE]: {
        id: FamilyMemberID.LOKE,
        headVariant: 'loke',
        patchLabel: 'LOKE',
        patchBg: '#3b424c',
        patchText: '#d6dde6',
        skin: 0xe0b69a,
        hair: 0x4a382b,            // Short dark-brown flush buzzcut (Loke.jpeg)
        eyeColor: 0x2e8e48,        // Sharp bright green eyes (Loke.jpeg)
        jacket: 0x20242a,          // Black zip-up hoodie/bomber jacket
        jacketAccent: 0x161a20,
        shirt: 0x3c424a,           // Dark charcoal inner tee
        pants: 0x273f64,           // Relaxed navy-blue pants
        boots: 0x29528c,           // Navy & white athletic sneakers
        bootSole: 0xedf1f7,        // Crisp white soles
        gloves: 0xe0b69a,          // Bare hands
        hasSneakers: true,
        hasOpenJacket: true,
        hasZipperTrim: true,
        hasHighCollar: true,
        hairStyle: 'buzz',
        lipColor: 0xb6826e,
        hasIceArm: false,
    },
    [FamilyMemberID.NATHALIE]: {
        id: FamilyMemberID.NATHALIE,
        headVariant: 'nathalie',
        patchLabel: 'W. SVENS.',
        patchBg: '#b8c0c6',
        patchText: '#1a1e22',
        skin: 0xd4a276,            // Warm olive-tan skin (Nathalie.jpeg)
        hair: 0x26201c,            // Short cropped dark-brown/black pixie cut (Nathalie.jpeg)
        eyeColor: 0x4a301e,        // Warm dark-brown eyes
        jacket: 0x4a633c,          // Cropped quilted olive-green puffer jacket
        jacketAccent: 0x384d2d,
        shirt: 0x949ba2,           // Heather-grey inner shirt
        pants: 0x1e2126,           // Fitted black pants
        boots: 0x764026,           // Chestnut-brown lace-up boots
        bootSole: 0x201a17,
        gloves: 0xd4a276,          // Bare hands with silver rings
        isSlim: true,
        hasPufferBands: true,
        hasOpenJacket: true,
        hasFannyPack: true,
        hasBandana: false,
        hasEarrings: true,         // Small gold hoop earrings (Nathalie.jpeg)
        hairStyle: 'pixie',
        lipColor: 0xa84d4a,        // Warm smiling rose lips
        hasRings: true,
    },
    [FamilyMemberID.JORDAN]: {
        id: FamilyMemberID.JORDAN,
        headVariant: 'jordan',
        patchLabel: 'JORDAN',
        patchBg: '#cfd6de',
        patchText: '#1c222b',
        skin: 0xecc4aa,
        hair: 0x9c7b46,            // Sandy-brown bangs peeking under beanie (Jordan.jpeg)
        eyeColor: 0x727d3b,        // Big cute hazel-olive eyes (Jordan.jpeg)
        jacket: 0x202c44,          // Deep navy quilted puffer jacket
        jacketAccent: 0x172032,
        shirt: 0x2c3b54,
        pants: 0x252a32,           // Dark charcoal snow pants
        boots: 0x5c483c,           // Brown winter snow boots
        bootSole: 0x282422,
        bootCuff: 0x9098a2,        // Light grey ankle cuffs
        gloves: 0x243b5c,          // Navy mittens
        hasPufferBands: true,
        hasBeanie: true,
        beanieColor: 0x46515c,
        beanieBaseHex: '#424c58',
        beanieStripeHex: '#54606e',
        hasPomPom: true,
        hairStyle: 'bangs',
        lipColor: 0xc48b7a,
        isChild: true,
    }
};

function buildArticulatedHuman(style: CharacterStyle, isPlayer: boolean): { body: THREE.Group; rig: CharacterRig } {
    const body = new THREE.Group();

    const matSkin = makeMat(style.skin, 0.66, 0.02);
    const matFace = makeMat(0xffffff, 0.66, 0.02, getHeadSkinTexture(style));
    const isFlowingHair = style.hairStyle === 'wavy_long';
    const matHair = isFlowingHair
        ? HairShader.createMaterial({
            color: style.hair,
            roughness: 0.56,
            swayAmp: 0.085,
        })
        : makeMat(style.hair, 0.80, 0.02);
    const matJacket = makeMat(style.jacket, 0.76, 0.05);
    const matJacketTex = makeMat(0xffffff, 0.76, 0.05, getJacketTexture(style));
    const matJacketAccent = makeMat(style.jacketAccent, 0.82, 0.04);
    const matShirt = makeMat(style.shirt, 0.82, 0.02);
    const matPants = makeMat(style.pants, 0.82, 0.02);
    const matBoots = makeMat(style.boots, 0.68, 0.08);
    const matBootSole = makeMat(style.bootSole, 0.80, 0.02);
    const matGloves = makeMat(style.gloves, 0.74, 0.05);

    const patchTex = getNamePatchTexture(style.patchLabel, style.patchBg, style.patchText);
    const matTag = makeMat(0xffffff, 0.55, 0.05, patchTex);

    const matIce = style.hasIceArm
        ? new THREE.MeshStandardMaterial({
            color: 0xa6e0ff,
            emissive: 0x246e9e,
            emissiveIntensity: 0.42,
            roughness: 0.20,
            metalness: 0.18,
            flatShading: true
        })
        : null;

    // --- ROOT HIPS (y = -0.12 for adults; -0.54 for 2.5-yr-old toddler Jordan whose legs are 0.66x tall so boots still sit cleanly at y = -1.375) ---
    const hips = new THREE.Group();
    hips.name = 'hips';
    hips.position.set(0, style.isChild ? -0.54 : -0.12, 0);
    body.add(hips);

    addPart(hips, CHAR_GEO.pelvis, matPants, 0, -0.02, 0, 0, 0, 0, style.isSlim ? 0.90 : 1.0, 1.0, 1.0);

    const matBootCuff = style.bootCuff ? makeMat(style.bootCuff, 0.82) : null;
    const matLace = makeMat(style.hasSneakers ? 0xf2f4f8 : 0x261e1a, 0.85, 0.0);
    const matGloveCuff = style.gloveCuff ? makeMat(style.gloveCuff, 0.75) : null;
    const matSilver = style.hasRings ? makeMat(0xd4dce4, 0.22, 0.85) : null;

    // --- 1. ARTICULATED LEGS & BOOTS ---
    const buildLeg = (side: -1 | 1): { hip: THREE.Group; knee: THREE.Group } => {
        const hip = new THREE.Group();
        hip.name = side === 1 ? 'leftHip' : 'rightHip';
        hip.position.set(side * (style.isSlim ? 0.135 : 0.155), -0.02, 0);
        hips.add(hip);

        addPart(hip, style.isSlim ? CHAR_GEO.thighSlim : CHAR_GEO.thigh, matPants, 0, -0.29, 0);

        const knee = new THREE.Group();
        knee.name = side === 1 ? 'leftKnee' : 'rightKnee';
        knee.position.set(0, -0.58, 0);
        hip.add(knee);

        addPart(knee, style.isSlim ? CHAR_GEO.shinSlim : CHAR_GEO.shin, matPants, 0, -0.25, 0);

        if (matBootCuff) {
            addPart(knee, CHAR_GEO.bootCuff, matBootCuff, 0, -0.44, 0);
        }
        if (style.hasSneakers) {
            // Loke's sculpted navy & white athletic sneakers (Loke.jpeg)
            addPart(knee, CHAR_GEO.bootShaft, matBoots, 0, -0.50, -0.01, 0, 0, 0, 0.96, 0.65, 1.0);
            addPart(knee, CHAR_GEO.bootVamp, matBoots, 0, -0.565, 0.045, 0.12, 0, 0, 1.0, 0.85, 0.96);
            addPart(knee, CHAR_GEO.sneakerToe, matBootSole, 0, -0.605, 0.135, 0, 0, 0, 1.02, 0.95, 1.15);
            addPart(knee, CHAR_GEO.sneakerMidsole, matBootSole, 0, -0.628, 0.048);
            // Crisp white sneaker laces (no shadow-map cost)
            addPart(knee, CHAR_GEO.bootLace, matLace, 0, -0.525, 0.095, 0.4, 0, 0, 1, 1, 1, false);
            addPart(knee, CHAR_GEO.bootLace, matLace, 0, -0.550, 0.120, 0.4, 0, 0, 1, 1, 1, false);
        } else {
            // Sculpted lace-up winter hiking boots (Robert, Esmeralda, Nathalie, Jordan)
            addPart(knee, CHAR_GEO.bootShaft, matBoots, 0, -0.495, -0.005);
            addPart(knee, CHAR_GEO.bootVamp, matBoots, 0, -0.565, 0.055, 0.10, 0, 0);
            addPart(knee, CHAR_GEO.bootToe, matBoots, 0, -0.605, 0.145, 0, 0, 0, 1.02, 1.05, 1.18);
            addPart(knee, CHAR_GEO.bootSole, matBootSole, 0, -0.628, 0.055);
            addPart(knee, CHAR_GEO.bootHeel, matBootSole, 0, -0.625, -0.035);
            // Three laced eyelets climbing the front of the boot (no shadow-map cost)
            addPart(knee, CHAR_GEO.bootLace, matLace, 0, -0.465, 0.082, 0.25, 0, 0, 1, 1, 1, false);
            addPart(knee, CHAR_GEO.bootLace, matLace, 0, -0.502, 0.095, 0.30, 0, 0, 1, 1, 1, false);
            addPart(knee, CHAR_GEO.bootLace, matLace, 0, -0.538, 0.115, 0.35, 0, 0, 1, 1, 1, false);
        }

        return { hip, knee };
    };

    const leftLeg = buildLeg(1);
    const rightLeg = buildLeg(-1);

    // Authentic 2.5-year-old toddler leg proportions for Jordan (34% shorter, slightly sturdier legs)
    if (style.isChild) {
        leftLeg.hip.scale.set(1.06, 0.66, 1.06);
        rightLeg.hip.scale.set(1.06, 0.66, 1.06);
    }

    // --- 2. TORSO & WINTER OUTERWEAR ---
    const torso = new THREE.Group();
    torso.name = 'torso';
    torso.position.set(0, 0.02, 0);
    hips.add(torso);

    const torsoGeo = style.isChild ? CHAR_GEO.torsoChild : (style.isSlim ? CHAR_GEO.torsoSlim : CHAR_GEO.torsoAdult);
    addPart(torso, torsoGeo, matJacketTex, 0, 0.40, 0);

    // Parka lower skirt, front storm placket & buttoned flap pockets (Robert, Esmeralda)
    if (style.hasParkaSkirt) {
        addPart(torso, CHAR_GEO.parkaSkirt, matJacketTex, 0, -0.02, 0, 0, 0, 0, style.isSlim ? 0.92 : 1.0, 1.0, 1.0);
        addPart(torso, CHAR_GEO.placket, matJacketAccent, 0, 0.28, style.isSlim ? 0.215 : 0.235);
        const px = style.isSlim ? 0.16 : 0.175;
        const pz = style.isSlim ? 0.22 : 0.245;
        for (const s of [-1, 1]) {
            addPart(torso, CHAR_GEO.pocket, matJacketAccent, s * px, 0.05, pz, 0, s * 0.12, 0);
            addPart(torso, CHAR_GEO.pocketFlap, matJacket, s * px, 0.135, pz + 0.008, 0, s * 0.12, 0);
        }
    }

    // Horizontal quilted puffer baffles (Nathalie, Jordan)
    if (style.hasPufferBands) {
        const bandGeo = style.isSlim ? CHAR_GEO.pufferBandSlim : CHAR_GEO.pufferBand;
        addPart(torso, bandGeo, matJacket, 0, 0.62, 0);
        addPart(torso, bandGeo, matJacketAccent, 0, 0.44, 0, 0, 0, 0, 0.99, 0.92, 0.99);
        addPart(torso, bandGeo, matJacket, 0, 0.26, 0, 0, 0, 0, 0.97, 0.92, 0.97);
        addPart(torso, bandGeo, matJacketAccent, 0, 0.09, 0, 0, 0, 0, 0.95, 0.90, 0.95);
    }

    // Open front jacket showing inner shirt (Nathalie, Loke)
    if (style.hasOpenJacket) {
        const frontZ = style.isSlim ? 0.215 : 0.225;
        addPart(torso, CHAR_GEO.shirtFront, matShirt, 0, 0.39, frontZ);
        if (style.hasZipperTrim) {
            const matZip = makeMat(0xbfc8d4, 0.35, 0.55);
            addPart(torso, CHAR_GEO.zipperTrim, matZip, -0.09, 0.39, frontZ + 0.018);
            addPart(torso, CHAR_GEO.zipperTrim, matZip, 0.09, 0.39, frontZ + 0.018);
            addPart(torso, CHAR_GEO.ribbedHem, matJacketAccent, 0, 0.01, 0);
        }
    }

    // Nathalie's waist fanny pack
    if (style.hasFannyPack) {
        const matFanny = makeMat(0x20242a, 0.70, 0.10);
        addPart(torso, CHAR_GEO.fannyBelt, matFanny, 0, -0.02, 0);
        addPart(torso, CHAR_GEO.fannyPack, matFanny, 0, -0.03, 0.235);
    }

    // Collar / Popped Bomber Collar / Folded Parka Hood Collar
    if (style.hasHighCollar) {
        addPart(torso, CHAR_GEO.highCollar, matJacketAccent, 0, 0.82, -0.01);
        addPart(torso, CHAR_GEO.collar, matShirt, 0, 0.79, 0.01);
    } else if (style.hasHoodCollar) {
        // Robert's sculpted winter parka hood OPEN in front (V-neck showing olive turtleneck, wrapping around sides & back!)
        addPart(torso, CHAR_GEO.collar, matShirt, 0, 0.80, 0.01);
        addPart(torso, CHAR_GEO.hoodRim, matJacket, 0, 0.84, -0.04, Math.PI * 0.52, 0, Math.PI * 0.775, 1.18, 1.08, 1.05);
        addPart(torso, CHAR_GEO.hoodBack, matJacketAccent, 0, 0.78, -0.22, 0.25, 0, 0, 1.18, 0.76, 0.88);
    } else {
        addPart(torso, CHAR_GEO.collar, matShirt, 0, 0.80, 0.01);
    }

    // Crisp Name Patch on left chest (+X side)
    const tagZ = style.isSlim ? 0.235 : (style.isChild ? 0.255 : 0.252);
    addPart(torso, CHAR_GEO.tag, matTag, 0.165, 0.58, tagZ, 0, 0.18, 0);

    // Backpack with cleanly hugging shoulder straps (Robert, Esmeralda)
    if (style.hasBackpack) {
        const matPack = makeMat(style.backpackColor ?? 0x334152, 0.78, 0.06);
        const packZ = style.isSlim ? -0.27 : -0.29;
        addPart(torso, CHAR_GEO.backpack, matPack, 0, 0.43, packZ);
        addPart(torso, CHAR_GEO.backpackTop, matPack, 0, 0.71, packZ + 0.01);
        const sx = style.isSlim ? 0.195 : 0.225;
        const frontStrapZ = style.isSlim ? 0.205 : 0.222;
        for (const s of [-1, 1]) {
            // Top strap hugging over shoulder
            addPart(torso, CHAR_GEO.strapTop, matPack, s * sx, 0.79, -0.02, 0.08, 0, 0);
            // Front strap curving cleanly outward toward armpit (matching Robban.jpg!)
            addPart(torso, CHAR_GEO.strapFront, matPack, s * (sx + 0.02), 0.56, frontStrapZ, -0.08, s * 0.22, s * -0.14, 1.0, 0.78, 1.0);
        }
    }

    // --- 3. ARTICULATED ARMS & HANDS ---
    const buildArm = (side: -1 | 1): { shoulder: THREE.Group; elbow: THREE.Group; hand: THREE.Group } => {
        const isRightArm = side === -1; // +Z forward => -X is right
        const useIce = isRightArm && matIce !== null;

        const shoulder = new THREE.Group();
        shoulder.name = isRightArm ? 'rightShoulder' : 'leftShoulder';
        shoulder.rotation.order = 'YXZ';
        shoulder.position.set(side * (style.isSlim ? 0.35 : 0.39), 0.72, 0);
        torso.add(shoulder);

        addPart(shoulder, CHAR_GEO.shoulderCap, matJacket, 0, 0.0, 0, 0, 0, 0, 0.96, 0.88, 0.96);
        addPart(shoulder, CHAR_GEO.upperArm, matJacket, 0, -0.20, 0, 0, 0, 0, style.isSlim ? 0.88 : 1.0, 1.0, style.isSlim ? 0.88 : 1.0);

        const elbow = new THREE.Group();
        elbow.name = isRightArm ? 'rightElbow' : 'leftElbow';
        elbow.position.set(0, -0.39, 0);
        shoulder.add(elbow);

        const forearmGeo = useIce ? CHAR_GEO.iceForearm : CHAR_GEO.forearm;
        const forearmMat = useIce ? matIce! : matJacket;
        const armScale = style.isSlim ? 0.88 : 1.0;
        addPart(elbow, CHAR_GEO.elbowCap, forearmMat, 0, 0.0, 0, 0, 0, 0, armScale, armScale, armScale);
        addPart(elbow, forearmGeo, forearmMat, 0, -0.19, 0, 0, 0, 0, armScale, 1.0, armScale);

        if (useIce) {
            // Loke's frosted crystalline ice forearm shards (Loke.png)
            addPart(elbow, CHAR_GEO.iceShard, matIce!, -0.085, -0.10, 0.04, 0.25, 0, 0.85);
            addPart(elbow, CHAR_GEO.iceShard, matIce!, -0.075, -0.24, -0.05, -0.25, 0, 0.75);
            addPart(elbow, CHAR_GEO.iceShard, matIce!, 0.055, -0.18, 0.065, 0.35, 0, -0.6);
        }

        if (matGloveCuff && !useIce) {
            addPart(elbow, CHAR_GEO.cuff, matGloveCuff, 0, -0.34, 0, 0, 0, 0, armScale, 1.0, armScale);
        }

        const hand = new THREE.Group();
        hand.name = isRightArm ? 'rightHand' : 'leftHand';
        hand.position.set(0, -0.39, 0);
        elbow.add(hand);

        const handGeo = style.isChild ? CHAR_GEO.mitten : CHAR_GEO.hand;
        const handMat = useIce ? matIce! : matGloves;
        addPart(hand, handGeo, handMat, 0, -0.06, 0);
        // Sculpted angled thumb & rings (micro-details: skip shadow map)
        addPart(hand, CHAR_GEO.thumb, handMat, -side * 0.062, -0.045, 0.022, 0.15, 0, side * 0.45, 1, 1, 1, false);

        if (matSilver && !useIce) {
            addPart(hand, CHAR_GEO.ring, matSilver, 0, -0.045, 0.062, 0, 0, 0, 1, 1, 1, false);
            addPart(hand, CHAR_GEO.ring, matSilver, side * 0.028, -0.055, 0.056, 0, 0, 0, 1, 1, 1, false);
        }

        return { shoulder, elbow, hand };
    };

    const leftArm = buildArm(1);
    const rightArm = buildArm(-1);

    // Toddler arm length for Jordan so hands sit naturally at hip level
    if (style.isChild) {
        leftArm.shoulder.scale.set(1.02, 0.84, 1.02);
        rightArm.shoulder.scale.set(1.02, 0.84, 1.02);
    }

    const weaponMount = new THREE.Group();
    weaponMount.name = 'weaponMount';
    weaponMount.position.set(0, -0.05, 0.03);
    weaponMount.rotation.set(Math.PI / 2, 0, 0);
    rightArm.hand.add(weaponMount);

    if (style.hasWalkie && !isPlayer) {
        const walkie = WeaponModels.createWeapon(ToolID.RADIO);
        walkie.mesh.scale.setScalar(1.05);
        weaponMount.add(walkie.mesh);
    }

    // --- 4. NECK, SCULPTED HEAD & REAL 3D FACIAL FEATURES ---
    addPart(torso, CHAR_GEO.neck, matSkin, 0, 0.88, 0);

    const head = new THREE.Group();
    head.name = 'head';
    head.position.set(0, style.isChild ? 1.16 : 1.14, 0.02);
    if (style.isChild) {
        // Authentic 2.5-year-old toddler head-to-body ratio (~18% larger head)
        head.scale.setScalar(1.18);
    }
    torso.add(head);

    const headGeo =
        style.headVariant === 'robert' ? CHAR_GEO.headRobert :
        style.headVariant === 'esmeralda' ? CHAR_GEO.headEsmeralda :
        style.headVariant === 'loke' ? CHAR_GEO.headLoke :
        style.headVariant === 'nathalie' ? CHAR_GEO.headNathalie :
        CHAR_GEO.headJordan;
    addPart(head, headGeo, matFace, 0, 0, 0);

    // Sculpted 3D Ears (+ gold hoop earrings for Nathalie) — micro-details skip shadow map
    const earX = style.isChild ? 0.312 : (style.headVariant === 'robert' ? 0.246 : 0.232);
    addPart(head, CHAR_GEO.ear, matSkin, -earX, -0.008, -0.015, 0, 0, 0, 0.55, 1.32, 0.90, false);
    addPart(head, CHAR_GEO.ear, matSkin, earX, -0.008, -0.015, 0, 0, 0, 0.55, 1.32, 0.90, false);
    if (style.hasEarrings) {
        const matGold = makeMat(0xe5b848, 0.22, 0.88);
        addPart(head, CHAR_GEO.earringHoop, matGold, -earX - 0.006, -0.058, -0.010, 0, Math.PI * 0.45, 0, 1, 1, 1, false);
        addPart(head, CHAR_GEO.earringHoop, matGold, earX + 0.006, -0.058, -0.010, 0, -Math.PI * 0.45, 0, 1, 1, 1, false);
    }

    // --- 4B. REAL 3D EYES, EYEBROWS, NOSE, LIPS & MUSTACHE ---
    const isChild = !!style.isChild;
    const isFemale = style.headVariant === 'esmeralda' || style.headVariant === 'nathalie';
    const matSclera = makeMat(0xf7f7f5, 0.28, 0.0);
    const matIris = makeMat(style.eyeColor, 0.22, 0.05);
    const matPupil = makeMat(0x111318, 0.15, 0.05);
    const matGlint = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const matLash = makeMat(isFemale ? 0x181416 : 0x32221a, 0.72, 0.0);
    const matBrow = makeMat(style.headVariant === 'esmeralda' ? 0x35253f : style.hair, 0.78, 0.02);
    const matLip = makeMat(style.lipColor ?? 0xa86c5c, 0.58, 0.04);

    const eyeX = isChild ? 0.106 : 0.082;
    const eyeY = isChild ? 0.018 : 0.028;
    const eyeZ = isChild ? 0.306 : 0.246;
    const eyeScale = isChild ? 1.24 : (isFemale ? 1.04 : 0.94);

    for (const side of [-1, 1]) {
        const eyeGroup = new THREE.Group();
        eyeGroup.position.set(side * eyeX, eyeY, eyeZ);
        eyeGroup.rotation.y = side * 0.24;
        head.add(eyeGroup);

        // White sclera nestled cleanly onto the face curve (facial micro-details skip shadow pass)
        addPart(eyeGroup, CHAR_GEO.eyeSclera, matSclera, 0, 0, -0.004, 0, 0, 0, 1.18 * eyeScale, (isChild ? 1.02 : 0.80) * eyeScale, 0.42, false);
        // Colored iris
        addPart(eyeGroup, CHAR_GEO.eyeIris, matIris, 0, -0.001, 0.008, 0, 0, 0, eyeScale, eyeScale, 0.36, false);
        // Dark pupil
        addPart(eyeGroup, CHAR_GEO.eyePupil, matPupil, 0, -0.001, 0.015, 0, 0, 0, eyeScale, eyeScale, 0.32, false);
        // Specular catchlight glint
        addPart(eyeGroup, CHAR_GEO.eyeGlint, matGlint, -0.008 * eyeScale, 0.008 * eyeScale, 0.019, 0, 0, 0, eyeScale, eyeScale, 0.4, false);
        // Upper eyelid / lash arch
        addPart(eyeGroup, CHAR_GEO.eyeLid, matLash, 0, (isChild ? 0.033 : 0.027) * eyeScale, 0.008, 0.12, 0, side * (isFemale ? -0.10 : -0.04), eyeScale * 1.08, isFemale ? 1.15 : 0.82, 0.9, false);

        // 3D Sculpted Eyebrow positioned cleanly above eye
        const browTilt =
            style.headVariant === 'loke' ? side * 0.16 :
            style.headVariant === 'robert' ? side * 0.08 :
            isFemale ? side * -0.10 :
            side * -0.06;
        const browY = eyeY + (isChild ? 0.072 : 0.058);
        const browZ = eyeZ + (isChild ? 0.012 : 0.014);
        addPart(
            head,
            CHAR_GEO.eyebrow,
            matBrow,
            side * eyeX,
            browY,
            browZ,
            -0.08,
            side * 0.24,
            browTilt,
            isChild ? 1.06 : (isFemale ? 0.96 : 1.08),
            isFemale ? 0.72 : (style.headVariant === 'robert' ? 1.15 : 0.98),
            0.95,
            false
        );
    }

    // 3D Sculpted Nose
    addPart(
        head,
        isChild ? CHAR_GEO.noseChild : CHAR_GEO.noseAdult,
        matSkin,
        0,
        isChild ? -0.036 : -0.024,
        isChild ? 0.328 : 0.268,
        0.08,
        0,
        0,
        1, 1, 1,
        false
    );

    // 3D Sculpted Mouth / Lips
    const mouthY = isChild ? -0.118 : -0.128;
    const mouthZ = isChild ? 0.304 : 0.244;
    const lipScaleX = isChild ? 0.82 : (style.headVariant === 'nathalie' ? 1.12 : (isFemale ? 0.98 : 0.94));
    const lipScaleY = isFemale ? 1.08 : 0.78;
    addPart(head, CHAR_GEO.lipUpper, matLip, 0, mouthY + 0.006, mouthZ, 0.10, 0, 0, lipScaleX, lipScaleY, 0.9, false);
    addPart(head, CHAR_GEO.lipLower, matLip, 0, mouthY - 0.008, mouthZ - 0.002, -0.10, 0, 0, lipScaleX * 0.92, lipScaleY, 0.9, false);

    // Robert's signature 3D sculpted bushy golden-brown mustache (Robert.jpeg!)
    if (style.hasMustache) {
        const matStache = makeMat(style.mustacheColor ?? style.hair, 0.82, 0.02);
        const my = -0.098;
        const mz = 0.258;
        addPart(head, CHAR_GEO.mustacheCenter, matStache, 0, my + 0.006, mz + 0.004, 0, 0, 0, 1.15, 0.88, 0.92, false);
        for (const side of [-1, 1]) {
            addPart(head, CHAR_GEO.mustacheWing, matStache, side * 0.044, my - 0.003, mz - 0.002, 0.08, side * 0.22, side * -0.34, 1.25, 0.72, 0.75, false);
            addPart(head, CHAR_GEO.mustacheWing, matStache, side * 0.080, my - 0.018, mz - 0.018, 0.12, side * 0.36, side * -0.58, 0.88, 0.56, 0.62, false);
        }
    }

    // --- 5. HAIR & HEADWEAR (Faithful 3D silhouettes matching docs/*.jpeg!) ---
    if (style.hairStyle === 'buzz') {
        // Loke: 100% flush buzzcut fade baked onto the sculpted head mesh — ZERO floating eggshell!
    } else if (style.hairStyle === 'curly_top') {
        // Robert: tight brown sides/back + rich cluster of sculpted 3D curly locks on crown (Robert.jpeg!)
        const matHairDark = makeMat(0x5e4028, 0.84, 0.02);
        addPart(head, CHAR_GEO.hairCap, matHairDark, 0, 0.045, -0.015, -0.22, 0, 0, 0.92, 1.06, 1.00);
        addPart(head, CHAR_GEO.hairBack, matHairDark, 0, 0.015, -0.012, 0, 0, 0, 0.92, 1.06, 1.00);
        // Sculpted curly mop locks across the top & front forehead hairline
        const curls: [number, number, number, number, number][] = [
            [0.00, 0.315, 0.08, 1.12, 0],
            [-0.085, 0.305, 0.10, 1.04, 1],
            [0.085, 0.305, 0.10, 1.04, 0],
            [-0.155, 0.255, 0.06, 0.95, 1],
            [0.155, 0.255, 0.06, 0.95, 0],
            [-0.045, 0.275, 0.17, 0.92, 0],
            [0.055, 0.270, 0.17, 0.90, 1],
            [-0.125, 0.235, 0.14, 0.86, 0],
            [0.125, 0.235, 0.14, 0.86, 1],
            [0.00, 0.335, -0.02, 1.18, 1],
            [-0.105, 0.315, -0.03, 1.06, 0],
            [0.105, 0.315, -0.03, 1.06, 1],
            [-0.185, 0.225, -0.04, 0.92, 1],
            [0.185, 0.225, -0.04, 0.92, 0],
            [0.00, 0.295, -0.14, 1.10, 0],
            [-0.105, 0.265, -0.14, 0.98, 1],
            [0.105, 0.265, -0.14, 0.98, 0],
        ];
        for (let i = 0; i < curls.length; i++) {
            const [cx, cy, cz, cs, alt] = curls[i];
            addPart(head, CHAR_GEO.hairCurl, alt ? matHairDark : matHair, cx, cy, cz, i * 0.7, i * 1.1, i * 0.5, cs, cs * 0.88, cs, false);
        }
    } else if (style.hairStyle === 'wavy_long') {
        // Esmeralda: LUSH FULL HEAD OF DARK-PURPLE CORKSCREW CURLS ("massor av korkskruvslockar")!
        // 1. Solid STATIC dark-purple scalp base (NO HairShader -> 0% clipping into skull!)
        const matPurpleBase = new THREE.MeshStandardMaterial({
            color: style.hair,
            roughness: 0.62,
            metalness: 0.04,
            flatShading: false
        });
        const matPurpleRich = new THREE.MeshStandardMaterial({
            color: 0x573870, // Subtle lighter violet-purple highlight curls for depth
            roughness: 0.56,
            metalness: 0.04,
            flatShading: false
        });
        addPart(head, CHAR_GEO.hairCap, matPurpleBase, 0, 0.052, -0.015, -0.22, 0, 0, 0.90, 1.12, 1.04);
        addPart(head, CHAR_GEO.hairBack, matPurpleBase, 0, 0.012, -0.015, 0.04, 0, 0, 0.92, 1.14, 1.06);

        // 2. Crown & upper-head corkscrew curls (STATIC, anchored solidly over top/sides/forehead hairline — ZERO skull clipping!)
        const crownCurls: [number, number, number, number, number, number, number][] = [
            // Front-crown parting curls framing forehead cleanly above brows
            [-0.10, 0.33, 0.13, 0.20, 0.3, -0.45, 0],
            [0.10, 0.33, 0.13, 0.20, -0.3, 0.45, 1],
            [-0.18, 0.28, 0.11, 0.12, 0.8, -0.58, 1],
            [0.18, 0.28, 0.11, 0.12, -0.8, 0.58, 0],
            // Top apex crown volume curls
            [0.00, 0.35, 0.05, -0.15, 0.5, 0.10, 1],
            [-0.09, 0.35, -0.02, -0.10, 1.4, -0.35, 0],
            [0.09, 0.35, -0.02, -0.10, -1.4, 0.35, 1],
            [-0.19, 0.27, -0.04, -0.05, 2.0, -0.52, 0],
            [0.19, 0.27, -0.04, -0.05, -2.0, 0.52, 1],
            // Upper-back crown curls
            [0.00, 0.32, -0.15, -0.35, 0.9, 0.0, 0],
            [-0.13, 0.28, -0.16, -0.28, 2.5, -0.30, 1],
            [0.13, 0.28, -0.16, -0.28, -2.5, 0.30, 0],
        ];
        for (let i = 0; i < crownCurls.length; i++) {
            const [cx, cy, cz, rx, ry, rz, alt] = crownCurls[i];
            addPart(head, CHAR_GEO.hairCorkscrewTop, alt ? matPurpleRich : matPurpleBase, cx, cy, cz, rx, ry, rz, 1, 1, 1, false);
        }

        // 3. Outer & lower cascading 3D corkscrew ringlets (head skull/cap already casts shadow, skip per-curl shadow pass!)
        for (const side of [-1, 1]) {
            // Front-side temple corkscrews framing her face cleanly from high up
            addPart(head, CHAR_GEO.hairCorkscrewM, matHair, side * 0.245, 0.22, 0.105, 0.04, side * 0.4, side * -0.14, 1, 1, 1, false);
            addPart(head, CHAR_GEO.hairCorkscrewL, matHair, side * 0.285, 0.21, 0.035, 0.05, side * 1.5, side * -0.16, 1, 1, 1, false);
            addPart(head, CHAR_GEO.hairCorkscrewM, matHair, side * 0.265, 0.11, 0.085, 0.04, side * 2.7, side * -0.12, 1, 1, 1, false);
            // Mid-side & behind-ear corkscrews
            addPart(head, CHAR_GEO.hairCorkscrewL, matHair, side * 0.295, 0.19, -0.055, 0.08, side * 0.9, side * -0.14, 1, 1, 1, false);
            addPart(head, CHAR_GEO.hairCorkscrewL, matHair, side * 0.265, 0.18, -0.155, 0.10, side * 2.2, side * -0.10, 1, 1, 1, false);
            addPart(head, CHAR_GEO.hairCorkscrewM, matHair, side * 0.245, 0.08, -0.105, 0.08, side * 3.8, side * -0.10, 1, 1, 1, false);
            // Back-side corkscrews
            addPart(head, CHAR_GEO.hairCorkscrewL, matHair, side * 0.185, 0.20, -0.245, 0.14, side * 1.1, side * -0.06, 1, 1, 1, false);
            addPart(head, CHAR_GEO.hairCorkscrewL, matHair, side * 0.105, 0.21, -0.285, 0.15, side * 2.9, side * -0.04, 1, 1, 1, false);
        }
        // Center-back cascading corkscrews
        addPart(head, CHAR_GEO.hairCorkscrewL, matHair, 0.0, 0.22, -0.305, 0.16, 0.5, 0, 1, 1, 1, false);
        addPart(head, CHAR_GEO.hairCorkscrewM, matHair, 0.0, 0.11, -0.285, 0.14, 3.3, 0, 1, 1, 1, false);
    } else if (style.hairStyle === 'pixie') {
        // Nathalie: stylish short cropped side-parted dark-brown/black pixie cut (Nathalie.jpeg — ZERO horns!)
        const matPixieHighlight = makeMat(0x362d27, 0.72, 0.03);
        addPart(head, CHAR_GEO.hairCap, matHair, 0, 0.050, -0.015, -0.24, 0, 0, 0.90, 1.08, 1.02);
        addPart(head, CHAR_GEO.hairBack, matHair, 0, 0.015, -0.016, 0.04, 0, 0, 0.91, 1.10, 1.04);
        // Sculpted side-parted crown volume sweeping softly across top & back (no spiky cones!)
        addPart(head, CHAR_GEO.hairPixieTuft, matPixieHighlight, -0.03, 0.285, 0.055, 0.15, 0.1, 0.18, 1.65, 0.72, 1.35);
        addPart(head, CHAR_GEO.hairPixieTuft, matHair, 0.085, 0.265, 0.035, 0.12, -0.2, -0.28, 1.35, 0.68, 1.28);
        addPart(head, CHAR_GEO.hairPixieTuft, matHair, 0.00, 0.265, -0.095, -0.18, 0, 0, 1.75, 0.85, 1.45);
        addPart(head, CHAR_GEO.hairPixieTuft, matHair, -0.175, 0.155, -0.035, 0, 0, 0.22, 0.72, 1.05, 1.15);
        addPart(head, CHAR_GEO.hairPixieTuft, matHair, 0.175, 0.155, -0.035, 0, 0, -0.22, 0.72, 1.05, 1.15);
    } else if (style.hairStyle === 'bangs') {
        // Jordan: cute sandy-brown bangs peeking cleanly under front brim of beanie + side tufts (Jordan.jpeg)
        addPart(head, CHAR_GEO.hairBangTuft, matHair, -0.055, 0.175, 0.295, 2.55, 0.15, 0.35, 1.05, 0.85, 0.62);
        addPart(head, CHAR_GEO.hairBangTuft, matHair, 0.015, 0.182, 0.302, 2.50, -0.05, -0.18, 1.12, 0.92, 0.62);
        addPart(head, CHAR_GEO.hairBangTuft, matHair, 0.082, 0.172, 0.288, 2.58, -0.20, -0.42, 0.95, 0.80, 0.60);
        // Small sandy-brown side hair tufts peeking near ears under beanie
        addPart(head, CHAR_GEO.hairBangTuft, matHair, -0.285, 0.085, 0.04, 2.8, 0, 0.18, 0.85, 0.95, 0.85);
        addPart(head, CHAR_GEO.hairBangTuft, matHair, 0.285, 0.085, 0.04, 2.8, 0, -0.18, 0.85, 0.95, 0.85);
    }

    // Ribbed knit beanie (Esmeralda & Jordan)
    if (style.hasBeanie) {
        const knitTex = getRibbedKnitTexture(style.beanieBaseHex ?? '#424a52', style.beanieStripeHex ?? '#555e68');
        const matBeanie = makeMat(0xffffff, 0.86, 0.02, knitTex);
        const bx = style.isChild ? 1.14 : 0.90;
        const by = style.isChild ? 1.16 : 1.08;
        const bz = style.isChild ? 1.12 : 0.98;
        addPart(head, CHAR_GEO.beanieCrown, matBeanie, 0, style.isChild ? 0.11 : 0.10, -0.016, -0.22, 0, 0, bx, by, bz);
        addPart(head, CHAR_GEO.beanieCuff, matBeanie, 0, style.isChild ? 0.18 : 0.16, -0.004, -0.22, 0, 0, bx, 1.0, bz);
        if (style.hasPomPom) {
            addPart(head, CHAR_GEO.pomPom, makeMat(style.beanieColor ?? 0x46515c, 0.88, 0.02), 0, 0.45, -0.075, 0, 0, 0, 1.15, 1.15, 1.15);
        }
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
    WeaponID.CRYO_CANNON,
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
        flashlight.shadow.normalBias = FLASHLIGHT.shadowNormalBias;
        flashlight.shadow.mapSize.set(FLASHLIGHT.shadowMapSize, FLASHLIGHT.shadowMapSize);

        // Dead Nation volumetric flashlight beam cone (soft additive haze cutting through winter night)
        if (typeof document !== 'undefined') {
            const coneLen = 15.0;
            const beamAssets = getFlashlightBeamAssets();
            const beamCone = new THREE.Mesh(beamAssets.geometry, beamAssets.material);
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
                if (!nodes.laserSight.userData.stabilizedOnRoot) {
                    nodes.laserSight.position.copy(activeEntry.muzzleOffset);
                }
                const showLaser =
                    activeEntry.holdStyle === WeaponHoldStyle.TWO_HAND_RIFLE ||
                    activeEntry.holdStyle === WeaponHoldStyle.ONE_HAND_PISTOL ||
                    activeEntry.holdStyle === WeaponHoldStyle.HEAVY_UNDERSLUNG;
                nodes.laserSight.userData.weaponSupportsLaser = showLaser;
            }
        } else {
            rig.activeHoldStyle = WeaponHoldStyle.NONE;
            if (nodes?.laserSight) {
                nodes.laserSight.visible = false;
                nodes.laserSight.userData.weaponSupportsLaser = false;
            }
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
        // Keep Jordan at true 2.5-year-old toddler height (<= 90 cm relative to Robert, ~1.09 world units); gently lift Loke (0.7 -> 0.79)
        const scale = isAnimal
            ? (rawScale * 1.45)
            : (memberData.id === FamilyMemberID.JORDAN ? 0.43 : (0.30 + rawScale * 0.70));
        const geometryHeight = isAnimal ? 0.65 : HUMAN_HEIGHT;
        const baseY = isAnimal ? 0 : geometryHeight / 2;

        let body: THREE.Object3D;
        let rig: CharacterRig | undefined;
        const style = CHARACTER_STYLES[memberData.id];

        if (!isAnimal && style) {
            const built = buildArticulatedHuman(style, false);
            body = built.body;
            rig = built.rig;
        } else if (isAnimal) {
            const curled = !!memberData.curledUp;
            if (memberData.id === FamilyMemberID.PIXEL) {
                body = createPixelModel();
            } else if (memberData.id === FamilyMemberID.PANTER) {
                body = createPanterModel(curled);
            } else {
                body = createSotisModel(curled);
            }
        } else {
            // Never fall back to the legacy cylinder GEOMETRY.human — always build an articulated civilian!
            const built = CharacterModels.createCivilian({
                gender: memberData.gender === 'female' ? 'female' : 'male',
                jacketColor: memberData.color?.num,
                scale: rawScale
            });
            return built;
        }

        body.position.y = baseY;
        body.userData = {
            ...body.userData,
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
            rig,
            pixelRig: body.userData?.pixelRig,
            wildlifeRig: body.userData?.wildlifeRig
        };

        group.add(body);
        return group;
    },

    /**
     * Builds an articulated human civilian with varied age (child/teen/adult/elderly),
     * gender (male/female), hair style/color, and winter clothing.
     */
    createCivilian: (opts?: {
        gender?: 'male' | 'female';
        ageGroup?: 'child' | 'teen' | 'adult' | 'elderly';
        jacketColor?: number;
        scale?: number;
    }): THREE.Group => {
        const isFemale = opts?.gender ? opts.gender === 'female' : Math.random() > 0.5;
        const ageRoll = Math.random();
        const ageGroup = opts?.ageGroup ?? (
            ageRoll < 0.14 ? 'child' :
            ageRoll < 0.32 ? 'teen' :
            ageRoll < 0.78 ? 'adult' : 'elderly'
        );

        const jacketPalette = [
            0x2b3e56, 0x6b262a, 0x3b4d38, 0x8c6d2c, 0x3f434a,
            0x6e5a48, 0x523454, 0x8a3a26, 0x264653, 0x5c3c2e
        ];
        const pantsPalette = [0x222730, 0x2e3b4e, 0x36322d, 0x1e2228, 0x3c4239, 0x453932];
        const skinPalette = [0xe8bea0, 0xdca989, 0xc99474, 0xf0c9ad, 0xa87658];
        const hairPalette = ageGroup === 'elderly'
            ? [0xc8ccd0, 0xdcdedf, 0x9ea3a8]
            : [0x231a14, 0x4a3424, 0x7c5838, 0xb88f52, 0x6e3522, 0x18171a];
        const beaniePalette = [0x7a2428, 0x243b55, 0x3a4d36, 0x52565c, 0x8c682c];

        const jacket = opts?.jacketColor ?? jacketPalette[Math.floor(Math.random() * jacketPalette.length)];
        const pants = pantsPalette[Math.floor(Math.random() * pantsPalette.length)];
        const skin = skinPalette[Math.floor(Math.random() * skinPalette.length)];
        const hair = hairPalette[Math.floor(Math.random() * hairPalette.length)];
        const hasBeanie = Math.random() < 0.42;
        const beanieColor = beaniePalette[Math.floor(Math.random() * beaniePalette.length)];

        const headVariant: HeadVariant = ageGroup === 'child'
            ? 'jordan'
            : (isFemale
                ? (ageGroup === 'teen' ? 'esmeralda' : 'nathalie')
                : (ageGroup === 'teen' ? 'loke' : 'robert'));

        const hairStyle: CharacterStyle['hairStyle'] = isFemale
            ? (Math.random() > 0.35 ? 'wavy_long' : (Math.random() > 0.5 ? 'pixie' : 'bangs'))
            : (Math.random() > 0.45 ? 'curly_top' : 'buzz');

        const style: CharacterStyle = {
            id: 'generic',
            patchLabel: '',
            patchBg: '#333840',
            patchText: '#d0d5dc',
            skin,
            hair,
            eyeColor: 0x385870,
            jacket,
            jacketAccent: (jacket & 0xfefefe) >> 1,
            shirt: 0x383d44,
            pants,
            boots: 0x26201c,
            bootSole: 0x141210,
            gloves: 0x2b2928,
            isSlim: isFemale || ageGroup === 'teen',
            hasSneakers: ageGroup === 'teen' && Math.random() > 0.4,
            hasParkaSkirt: Math.random() > 0.45,
            hasPufferBands: Math.random() > 0.5,
            hasHoodCollar: Math.random() > 0.4,
            hasOpenJacket: Math.random() > 0.65,
            hasBeanie,
            beanieColor,
            hasPomPom: hasBeanie && (isFemale || ageGroup === 'child'),
            hairStyle,
            headVariant,
            hasMustache: !isFemale && ageGroup !== 'child' && ageGroup !== 'teen' && Math.random() < 0.28,
            mustacheColor: hair,
            hasStubble: !isFemale && ageGroup === 'adult' && Math.random() < 0.35,
            isChild: ageGroup === 'child'
        };

        const rawScale = opts?.scale ?? (
            ageGroup === 'child' ? (0.58 + Math.random() * 0.12) :
            ageGroup === 'teen' ? (0.80 + Math.random() * 0.10) :
            ageGroup === 'elderly' ? (0.88 + Math.random() * 0.10) :
            (isFemale ? (0.88 + Math.random() * 0.10) : (0.96 + Math.random() * 0.12))
        );
        const finalScale = 0.30 + rawScale * 0.70;

        const group = new THREE.Group();
        const { body, rig } = buildArticulatedHuman(style, false);
        body.position.y = HALF_H;
        body.userData = {
            isBody: true,
            geometryHeight: HUMAN_HEIGHT,
            baseY: HALF_H,
            baseScale: 1.0,
            rig
        };

        group.scale.setScalar(finalScale);
        group.userData = {
            id: 'dead_civilian',
            type: 'civilian',
            race: 'human',
            gender: isFemale ? 'female' : 'male',
            ageGroup,
            geometryHeight: HUMAN_HEIGHT,
            baseScale: finalScale,
            baseY: 0,
            rig
        };
        group.add(body);
        return group;
    }
};
