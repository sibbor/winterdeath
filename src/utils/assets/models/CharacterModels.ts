import * as THREE from 'three';
import * as BufferGeometryUtils from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { GEOMETRY } from '../geometry';
import { PLAYER_CHARACTER, FLASHLIGHT, FamilyMemberID } from '../../../content/constants';
import { createPixelModel, createSotisModel, createPanterModel } from './WildlifeModels';
import { HoldableID, ToolID, WeaponID } from '../../../entities/player/CombatTypes';
import { WeaponHoldStyle, WeaponModels } from './WeaponModels';
import { HairShader } from '../HairShader';
import { buildCustomFamilyMember } from './FamilyCustomModels';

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
export const HUMAN_HEIGHT = 2.75;
export const HALF_H = HUMAN_HEIGHT * 0.5; // 1.375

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

// --- SCULPTED FACETED LOW-POLY GEOMETRY HELPERS (Created once, Zero-GC reuse) ---

export type HeadVariant = 'robert' | 'esmeralda' | 'loke' | 'nathalie' | 'jordan';

/**
 * Converts a geometry into crisp non-indexed faceted low-poly triangles
 * matching the clean planar aesthetic of docs/*.jpeg, and marks it as a shared asset.
 */
export function toFaceted(geo: THREE.BufferGeometry): THREE.BufferGeometry {
    const out = geo.index ? geo.toNonIndexed() : geo;
    out.computeVertexNormals();
    out.userData.isSharedAsset = true;
    return out;
}

/**
 * Builds a clean, symmetrical sculpted faceted low-poly human head tailored per character
 * (matching docs/*.jpeg turnaround silhouettes with recessed eye sockets, defined cheekbones,
 * brow ridge, and character-specific jawline).
 */
export function createSculptedHeadGeometry(variant: HeadVariant): THREE.BufferGeometry {
    const isChild = variant === 'jordan';
    const isFemale = variant === 'esmeralda' || variant === 'nathalie';
    const r = isChild ? 0.335 : 0.274;
    const geo = new THREE.SphereGeometry(r, 14, 11);
    const pos = geo.attributes.position;
    const uvs = new Float32Array(pos.count * 2);

    const xScale =
        variant === 'jordan' ? 0.98 :
        variant === 'robert' ? 0.94 :
        variant === 'loke' ? 0.90 :
        variant === 'esmeralda' ? 0.88 : 0.90;
    const yScale = isChild ? 1.00 : (variant === 'nathalie' ? 1.04 : 1.05);
    const jawTaperX =
        variant === 'jordan' ? 0.16 :
        variant === 'robert' ? 0.16 :
        variant === 'loke' ? 0.28 :
        variant === 'esmeralda' ? 0.40 : 0.36;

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
            if (nz < 0) z *= (1.0 - jawT * 0.36);
            else z *= (1.0 - jawT * (isChild ? 0.12 : 0.15));

            // Strong square masculine jaw corners on Robert
            if (variant === 'robert' && ny < -0.22 && ny > -0.72 && Math.abs(nx) > 0.42 && nz > -0.18) {
                x *= 1.09;
                z += 0.008;
            }
            // Defined chin projection on adults
            if (!isChild && nz > 0.25 && ny < -0.56) {
                z += (variant === 'robert' ? 0.032 : (variant === 'nathalie' ? 0.026 : 0.022)) * jawT;
            }
        }

        // Subtle recessed eye sockets so 3D almond eyes sit naturally beneath the brow
        if (nz > 0.58 && ny > -0.02 && ny < 0.22 && Math.abs(nx) > 0.16 && Math.abs(nx) < 0.56) {
            const ey = Math.sin(((ny + 0.02) / 0.24) * Math.PI);
            const ex = Math.sin(((Math.abs(nx) - 0.16) / 0.40) * Math.PI);
            z -= ey * ex * (isChild ? 0.008 : 0.015);
        }

        // Sculpted brow ridge (ny ~ 0.18..0.38, front)
        if (nz > 0.55 && ny > 0.18 && ny < 0.38 && Math.abs(nx) < 0.68) {
            const browW = Math.sin(((ny - 0.18) / 0.20) * Math.PI);
            z += browW * (variant === 'robert' || variant === 'loke' ? 0.018 : 0.009);
        }

        // Defined cheekbones (especially Nathalie & Robert)
        if (nz > 0.30 && ny > -0.32 && ny < 0.02 && Math.abs(nx) > 0.34 && Math.abs(nx) < 0.80) {
            const cw = Math.sin(((ny + 0.32) / 0.34) * Math.PI);
            const boost = isChild ? 0.015 : (isFemale ? 0.013 : 0.010);
            z += cw * boost;
            x *= 1.0 + cw * (isFemale ? 0.03 : 0.02);
        }

        // Slightly flatter forehead plane for crisp low-poly side profile
        if (nz > 0.65 && ny > 0.34 && ny < 0.72) {
            z *= 0.975;
        }

        // Fuller back-of-head cranium
        if (nz < -0.2 && ny > -0.15) {
            z *= 1.06;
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
    return toFaceted(geo);
}

/**
 * Builds a clean faceted low-poly 3D nose (crisp triangular bridge, defined tip & nostril wings
 * that read cleanly from both front and side views).
 */
function createSculptedNoseGeometry(isChild: boolean): THREE.BufferGeometry {
    const w = isChild ? 0.048 : 0.056;
    const h = isChild ? 0.068 : 0.106;
    const d = isChild ? 0.052 : 0.078;
    const geo = new THREE.BoxGeometry(w, h, d, 2, 3, 1);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
        let x = pos.getX(i);
        let y = pos.getY(i);
        let z = pos.getZ(i);
        const ty = (y + h * 0.5) / h; // 0 = bottom nostrils, 1 = top bridge
        // Narrow crisp bridge at top, sculpted flared nostrils at bottom
        const widthProfile = ty < 0.28 ? (0.96 + ty * 0.95) : (1.22 - (ty - 0.28) * 0.78);
        x *= widthProfile;
        // Triangular nose ridge: center vertices project forward for crisp front-view facet shading!
        const isCenterRidge = Math.abs(x) < 0.005;
        if (z > 0) {
            const tipProj = ty < 0.28 ? (0.85 + ty * 1.95) : (1.38 - (ty - 0.28) * 1.10);
            z *= tipProj * (isCenterRidge ? 1.18 : 0.86);
        }
        pos.setXYZ(i, x, y, z);
    }
    return toFaceted(geo);
}

/**
 * Builds a faceted anatomical limb segment (bicep/forearm/thigh/shin) with realistic
 * muscle/cloth taper and planar faceting instead of plain cylinders.
 */
function createSculptedLimbGeometry(
    topRx: number,
    topRz: number,
    midRx: number,
    midRz: number,
    botRx: number,
    botRz: number,
    height: number,
    radialSegs = 8,
    heightSegs = 4
): THREE.BufferGeometry {
    const geo = new THREE.CylinderGeometry(1, 1, height, radialSegs, heightSegs);
    const pos = geo.attributes.position;
    const halfH = height * 0.5;
    for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i);
        const y = pos.getY(i);
        const z = pos.getZ(i);
        const t = (y + halfH) / height; // 0 = bottom, 1 = top
        const wBot = (1 - t) * (1 - t);
        const wMid = 2 * (1 - t) * t;
        const wTop = t * t;
        const rx = botRx * wBot + midRx * wMid + topRx * wTop;
        const rz = botRz * wBot + midRz * wMid + topRz * wTop;
        pos.setXYZ(i, x * rx, y, z * rz);
    }
    return toFaceted(geo);
}

/**
 * Builds a softly pillowed faceted quilted puffer sleeve (3 segs per baffle -> plump rounded
 * down chambers with crisp stitch seams, ZERO spiky sawtooth rings!).
 */
function createQuiltedSleeveGeometry(
    topR: number,
    botR: number,
    height: number,
    baffles: number
): THREE.BufferGeometry {
    const segsPerBaffle = 3;
    const heightSegs = baffles * segsPerBaffle;
    const geo = new THREE.CylinderGeometry(1, 1, height, 8, heightSegs);
    const pos = geo.attributes.position;
    const halfH = height * 0.5;
    for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i);
        const y = pos.getY(i);
        const z = pos.getZ(i);
        const t = Math.max(0, Math.min(1, (y + halfH) / height)); // 0 = bottom, 1 = top
        // Gentle shoulder-to-wrist taper with smooth upper cap taper
        const topCapTaper = t > 0.88 ? (1.0 - ((t - 0.88) / 0.12) * 0.18) : 1.0;
        const baseR = (botR + (topR - botR) * t) * topCapTaper;
        // Soft pillowed horizontal baffle puff (broad rounded belly, crisp narrow stitch pinch; clamped >= 0 so pow never NaNs!)
        const baffleT = (t * baffles) % 1.0;
        const sinVal = Math.max(0, Math.sin(baffleT * Math.PI));
        const pillow = Math.pow(sinVal, 0.55);
        const puff = 0.93 + pillow * 0.13;
        pos.setXYZ(i, x * baseR * puff, y, z * baseR * puff);
    }
    return toFaceted(geo);
}

/**
 * Builds Nathalie's cropped open-front quilted puffer bomber torso shell:
 * softly pillowed horizontal down chambers, sloping bomber shoulders, and a clean vertical
 * front opening showing her fitted heather-grey crew-neck tee!
 */
function createOpenPufferTorsoGeometry(
    topRx: number,
    topRz: number,
    botRx: number,
    botRz: number,
    height: number,
    baffles = 4
): THREE.BufferGeometry {
    const openGap = 0.42; // clean front opening around +Z
    const thetaStart = openGap;
    const thetaLength = Math.PI * 2 - openGap * 2;
    const radialSegs = 12;
    const segsPerBaffle = 3;
    const heightSegs = baffles * segsPerBaffle;

    const geo = new THREE.CylinderGeometry(1, 1, height, radialSegs, heightSegs, false, thetaStart, thetaLength);
    const pos = geo.attributes.position;
    const halfH = height * 0.5;

    for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i);
        const y = pos.getY(i);
        const z = pos.getZ(i);
        const t = Math.max(0, Math.min(1, (y + halfH) / height)); // 0 = cropped waist hem, 1 = shoulders
        // Natural sloping shoulder curve near the top (t > 0.80) so shoulders aren't boxy!
        const shoulderSlope = t > 0.80 ? (1.0 - ((t - 0.80) / 0.20) * 0.16) : 1.0;
        const rx = (botRx + (topRx - botRx) * t) * shoulderSlope;
        const rz = (botRz + (topRz - botRz) * t) * shoulderSlope;

        // Softly pillowed down baffles (clamped >= 0 so pow never NaNs!)
        const baffleT = (t * baffles) % 1.0;
        const sinVal = Math.max(0, Math.sin(baffleT * Math.PI));
        const pillow = Math.pow(sinVal, 0.55);
        const puff = 0.94 + pillow * 0.10;
        const chestBoost = (z > 0 && t > 0.25 && t < 0.82) ? 1.10 : 1.0;

        pos.setXYZ(i, x * rx * puff, y, z * rz * puff * chestBoost);
    }
    return toFaceted(geo);
}

/**
 * Builds a continuous curved 3D faceted backpack strap wrapping snugly from the top of the
 * backpack, over the shoulder, down the front chest, and curving back under the armpit into
 * the lower backpack (ZERO floating vertical bars!).
 */
function createBackpackStrapGeometry(side: -1 | 1, isSlim: boolean): THREE.BufferGeometry {
    const sx = side * (isSlim ? 0.190 : 0.232);
    const sideX = side * (isSlim ? 0.275 : 0.312);
    const frontZ = isSlim ? 0.180 : 0.206;
    const backZ = isSlim ? -0.22 : -0.25;
    const pts = [
        new THREE.Vector3(sx * 0.82, 0.70, backZ),         // top of backpack
        new THREE.Vector3(sx, 0.80, -0.04),                // over shoulder crest
        new THREE.Vector3(sx * 1.02, 0.70, frontZ * 0.88), // upper front chest
        new THREE.Vector3(sx * 1.06, 0.46, frontZ),        // mid front chest (flush against parka!)
        new THREE.Vector3(sideX, 0.30, 0.04),              // curving snugly under armpit
        new THREE.Vector3(sx * 0.95, 0.24, backZ),         // reconnecting into lower backpack!
    ];
    const curve = new THREE.CatmullRomCurve3(pts);
    const geo = new THREE.TubeGeometry(curve, 16, 0.032, 4, false);
    // Flatten tube into a clean woven strap ribbon
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
        const idx = Math.min(16, Math.floor(i / 5));
        const t = idx / 16;
        const c = curve.getPointAt(t);
        const dx = pos.getX(i) - c.x;
        const dy = pos.getY(i) - c.y;
        const dz = pos.getZ(i) - c.z;
        // Slightly wider across strap width, flatter against body
        pos.setXYZ(i, c.x + dx * 1.22, c.y + dy * 0.85, c.z + dz * 0.65);
    }
    return toFaceted(geo);
}

/**
 * Builds a structured faceted winter parka body (Robert.jpeg) with subtle A-line skirt flare,
 * broad shoulders, and planar cloth facets.
 */
function createParkaBodyGeometry(
    topRx: number,
    topRz: number,
    waistRx: number,
    waistRz: number,
    hemRx: number,
    hemRz: number,
    height: number
): THREE.BufferGeometry {
    const geo = new THREE.CylinderGeometry(1, 1, height, 10, 5);
    const pos = geo.attributes.position;
    const uvs = new Float32Array(pos.count * 2);
    const halfH = height * 0.5;
    for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i);
        const y = pos.getY(i);
        const z = pos.getZ(i);
        const t = (y + halfH) / height; // 0 = mid-thigh hem, 1 = shoulders
        let rx: number;
        let rz: number;
        if (t < 0.45) {
            const k = t / 0.45;
            rx = hemRx + (waistRx - hemRx) * k;
            rz = hemRz + (waistRz - hemRz) * k;
        } else {
            const k = (t - 0.45) / 0.55;
            rx = waistRx + (topRx - waistRx) * k;
            rz = waistRz + (topRz - waistRz) * k;
        }
        const chestBoost = (z > 0 && t > 0.52 && t < 0.90) ? 1.08 : 1.0;
        const fx = x * rx;
        const fz = z * rz * chestBoost;
        pos.setXYZ(i, fx, y, fz);

        const angle = Math.atan2(fx, fz);
        uvs[i * 2] = 0.5 + angle / (Math.PI * 2);
        uvs[i * 2 + 1] = t;
    }
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    return toFaceted(geo);
}

/**
 * Builds Nathalie's continuous, unified faceted chin-length bob hair shell:
 * Starts seamlessly at the top of the crown (y = +0.305), parts softly over the upper forehead,
 * drapes cleanly over both temples, ears & back of head, and curves gently INWARD at jawline/chin level!
 */
function createNathalieBobGeometry(): THREE.BufferGeometry {
    const segsY = 9;
    const segsA = 16;
    const positions: number[] = [];
    const indices: number[] = [];

    // Vertical profile from crown apex (t=0) down to chin-length bob hem (t=1)
    for (let iy = 0; iy <= segsY; iy++) {
        const t = iy / segsY;
        let y: number;
        let rx: number;
        let rz: number;
        let zCenter: number;
        let maxAngle: number; // angle from back (-Z, ang=0) toward front (+Z, ang=PI)

        if (t <= 0.28) {
            // Smooth spherical crown dome from apex (y = 0.310) down to upper temples (y = 0.165)
            const u = t / 0.28;
            const theta = u * (Math.PI * 0.5);
            y = 0.165 + Math.cos(theta) * 0.145;
            const domeR = Math.max(0.012, Math.sin(theta));
            rx = 0.270 * domeR;
            rz = 0.285 * domeR;
            zCenter = -0.015;
            // Full 360° coverage on top of crown, smoothly parting open at front forehead
            maxAngle = Math.PI - Math.pow(u, 1.8) * 0.86;
        } else {
            // Hanging bob curtain from upper temples (y = 0.165) down to jawline/chin (y = -0.215)
            const v = (t - 0.28) / 0.72; // 0 -> 1
            y = 0.165 - v * 0.380;
            // Gentle outward fullness at mid-cheek, then curving cleanly INWARD toward the jawline at bottom!
            const belly = Math.sin(v * Math.PI) * 0.022;
            const inwardTuck = v > 0.55 ? Math.pow((v - 0.55) / 0.45, 1.5) * 0.052 : 0;
            rx = 0.270 + belly - inwardTuck;
            rz = 0.285 + belly * 0.8 - inwardTuck * 0.85;
            zCenter = -0.015 - v * 0.010;
            // Clean oval face frame opening down the front (keeps hair draping smoothly in front of ears/cheeks)
            maxAngle = Math.PI - 0.86 - v * 0.08;
        }

        for (let ia = 0; ia <= segsA; ia++) {
            const frac = ia / segsA; // 0 = left front edge, 0.5 = center back (-Z), 1 = right front edge
            const ang = (frac * 2 - 1) * maxAngle; // -maxAngle .. +maxAngle (0 is back -Z)
            const x = Math.sin(ang) * rx;
            const z = zCenter - Math.cos(ang) * rz;
            // Slightly shorter at the very front edge near forehead part, full chin length on sides & back
            const edgeLift = (1 - Math.abs(frac * 2 - 1)) < 0.05 && t > 0.28 ? 0.012 : 0;
            positions.push(x, y + edgeLift, z);
        }
    }

    const rowStride = segsA + 1;
    for (let iy = 0; iy < segsY; iy++) {
        for (let ia = 0; ia < segsA; ia++) {
            const a = iy * rowStride + ia;
            const b = (iy + 1) * rowStride + ia;
            const c = (iy + 1) * rowStride + (ia + 1);
            const d = iy * rowStride + (ia + 1);
            indices.push(a, c, b);
            indices.push(a, d, c);
        }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setIndex(indices);
    return toFaceted(geo);
}

/**
 * Builds a faceted low-poly ergonomic backpack matching docs/Robert.jpeg side & front profiles:
 * sloped top flap, fuller lower compartment, angled front face.
 */
function createFacetedBackpackGeometry(): THREE.BufferGeometry {
    const geo = new THREE.BoxGeometry(0.44, 0.62, 0.26, 2, 3, 2);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
        let x = pos.getX(i);
        let y = pos.getY(i);
        let z = pos.getZ(i);
        const ty = (y + 0.31) / 0.62; // 0 = bottom, 1 = top
        // Narrower toward top & slightly rounded/faceted back profile (-Z is away from back)
        if (ty > 0.65) {
            const topT = (ty - 0.65) / 0.35;
            x *= (1.0 - topT * 0.20);
            if (z < 0) z *= (1.0 - topT * 0.38);
        }
        // Slightly tapered bottom corners
        if (ty < 0.20) {
            const botT = (0.20 - ty) / 0.20;
            x *= (1.0 - botT * 0.12);
            if (z < 0) z *= (1.0 - botT * 0.22);
        }
        // Convex outer back face (-Z)
        if (z < 0 && Math.abs(x) < 0.15) {
            z -= 0.035;
        }
        pos.setXYZ(i, x, y, z);
    }
    return toFaceted(geo);
}

/**
 * Builds a faceted ergonomic waist fanny pack matching docs/Nathalie.jpeg:
 * tapered trapezoid/crescent front pouch that hugs the hips cleanly.
 */
function createFannyPackGeometry(): THREE.BufferGeometry {
    const geo = new THREE.BoxGeometry(0.34, 0.145, 0.135, 3, 2, 2);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
        let x = pos.getX(i);
        let y = pos.getY(i);
        let z = pos.getZ(i);
        const ax = Math.abs(x) / 0.17; // 0 center .. 1 sides
        const ty = (y + 0.0725) / 0.145; // 0 bottom .. 1 top
        // Taper bottom narrower like a real hip pouch
        if (ty < 0.4) {
            x *= (0.76 + ty * 0.6);
            if (z > 0) z *= (0.78 + ty * 0.55);
        }
        // Curve side wings backward to hug the waist
        z -= ax * ax * 0.055;
        if (z > 0) z *= (1.0 - ax * 0.32);
        pos.setXYZ(i, x, y, z);
    }
    return toFaceted(geo);
}

/**
 * Builds a faceted low-poly boot toe/vamp unit (clean hiking/combat boot foot shape).
 */
function createFacetedBootFootGeometry(): THREE.BufferGeometry {
    const geo = new THREE.BoxGeometry(0.165, 0.115, 0.285, 2, 2, 3);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
        let x = pos.getX(i);
        let y = pos.getY(i);
        let z = pos.getZ(i);
        const tz = (z + 0.1425) / 0.285; // 0 heel .. 1 toe tip
        const ty = (y + 0.0575) / 0.115; // 0 bottom .. 1 top
        // Slope top down smoothly toward the toe box
        if (ty > 0.45 && tz > 0.45) {
            const slope = (tz - 0.45) / 0.55;
            y -= slope * 0.045;
        }
        // Narrow toe box slightly at front tip
        if (tz > 0.70) {
            const tip = (tz - 0.70) / 0.30;
            x *= (1.0 - tip * 0.28);
        }
        // Narrow heel slightly
        if (tz < 0.25) {
            const heel = (0.25 - tz) / 0.25;
            x *= (1.0 - heel * 0.12);
        }
        pos.setXYZ(i, x, y, z);
    }
    return toFaceted(geo);
}

/**
 * Builds a true 3D helical corkscrew curl ("korkskruvslock") for flowing wavy/curly hair.
 */
function createCorkscrewCurlGeometry(length = 0.56, helixRadius = 0.064, tubeRadius = 0.042, turns = 3.5): THREE.BufferGeometry {
    const tubularSegs = 14;
    const radialSegs = 5;
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i <= 12; i++) {
        const t = i / 12;
        const angle = t * turns * Math.PI * 2;
        const rootBlend = Math.min(1.0, 0.45 + t * 5.0);
        const downTaper = 1.0 - t * 0.56;
        const r = helixRadius * rootBlend * downTaper;
        pts.push(new THREE.Vector3(Math.cos(angle) * r, -t * length, Math.sin(angle) * r));
    }
    const curve = new THREE.CatmullRomCurve3(pts);
    const geo = new THREE.TubeGeometry(curve, tubularSegs, tubeRadius, radialSegs, false);

    const pos = geo.attributes.position;
    const uv = geo.attributes.uv;
    const ringSize = radialSegs + 1;
    for (let i = 0; i <= tubularSegs; i++) {
        const t = i / tubularSegs;
        const center = curve.getPointAt(t);
        const taper = 1.08 - t * 0.72;
        for (let j = 0; j < ringSize; j++) {
            const idx = i * ringSize + j;
            const px = center.x + (pos.getX(idx) - center.x) * taper;
            const py = center.y + (pos.getY(idx) - center.y) * taper;
            const pz = center.z + (pos.getZ(idx) - center.z) * taper;
            pos.setXYZ(idx, px, py, pz);
            uv.setXY(idx, j / radialSegs, 1.0 - t);
        }
    }
    return toFaceted(geo);
}

/**
 * Builds an anatomical elliptical tapered torso with front-centered UVs for winter outerwear.
 */
export function createTorsoGeometry(
    topRx: number,
    topRz: number,
    botRx: number,
    botRz: number,
    height: number,
    radialSegs = 10,
    heightSegs = 4
): THREE.BufferGeometry {
    const geo = new THREE.CylinderGeometry(1, 1, height, radialSegs, heightSegs);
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
        const chestBoost = (z > 0 && t > 0.45 && t < 0.88) ? 1.09 : 1.0;
        const fx = x * rx;
        const fz = z * rz * chestBoost;
        pos.setXYZ(i, fx, y, fz);

        const angle = Math.atan2(fx, fz);
        uvs[i * 2] = 0.5 + angle / (Math.PI * 2);
        uvs[i * 2 + 1] = t;
    }
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    return toFaceted(geo);
}

/**
 * Builds a clean faceted low-poly hand (palm + tapered fingers).
 */
function createSculptedHandGeometry(isMitten: boolean): THREE.BufferGeometry {
    const geo = new THREE.BoxGeometry(isMitten ? 0.125 : 0.102, isMitten ? 0.155 : 0.175, isMitten ? 0.082 : 0.058, 2, 3, 1);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
        let x = pos.getX(i);
        let y = pos.getY(i);
        let z = pos.getZ(i);
        if (y < -0.02) {
            x *= 0.82;
            z *= 0.74;
        }
        if (y < 0) z += 0.016;
        pos.setXYZ(i, x, y, z);
    }
    return toFaceted(geo);
}

/**
 * Cached procedural CanvasTextures for crisp low-poly details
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
 * All facial features (eyes, eyebrows, nose, lips, mustache) are real 3D geometry.
 * For Loke ('buzz'), paints his clean buzzcut fade flush onto the skull.
 */
export function getHeadSkinTexture(style: CharacterStyle): THREE.CanvasTexture | null {
    if (typeof document === 'undefined') return null;
    const key = style.id === 'generic'
        ? `head_skin_v4_g_${style.skin.toString(16)}_${style.hairStyle}_${style.hair.toString(16)}_${style.hasStubble ? 1 : 0}_${style.isChild ? 1 : 0}`
        : `head_skin_v4_${style.id}`;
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

    // Subtle soft cheek warmth
    const cx = W * 0.5;
    if (style.isChild || style.headVariant === 'nathalie') {
        const blushAlpha = style.isChild ? 0.28 : 0.14;
        for (const side of [-1, 1]) {
            const cg = ctx.createRadialGradient(cx + side * 24, H * 0.56, 2, cx + side * 24, H * 0.56, 17);
            cg.addColorStop(0, `rgba(220,110,98,${blushAlpha})`);
            cg.addColorStop(1, 'rgba(220,110,98,0)');
            ctx.fillStyle = cg;
            ctx.beginPath();
            ctx.arc(cx + side * 24, H * 0.56, 17, 0, Math.PI * 2);
            ctx.fill();
        }
    }

    // 2. Loke's flush buzzcut fade directly on the skull
    if (style.hairStyle === 'buzz') {
        const fadeGrad = ctx.createLinearGradient(0, H * 0.24, 0, H * 0.56);
        fadeGrad.addColorStop(0.0, hexToRgbStr(style.hair, 1.0));
        fadeGrad.addColorStop(0.55, hexToRgbStr(style.hair, 0.85));
        fadeGrad.addColorStop(1.0, hexToRgbStr(style.skin, 1.0));

        ctx.fillStyle = fadeGrad;
        ctx.fillRect(0, H * 0.24, W * 0.34, H * 0.38);
        ctx.fillRect(W * 0.66, H * 0.24, W * 0.34, H * 0.38);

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
        stubGrad.addColorStop(0.4, 'rgba(92,66,44,0.14)');
        stubGrad.addColorStop(1, 'rgba(78,54,36,0.18)');
        ctx.fillStyle = stubGrad;
        ctx.beginPath();
        ctx.ellipse(cx, H * 0.72, 36, 28, 0, 0, Math.PI * 2);
        ctx.fill();
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    textureCache.set(key, tex);
    return tex;
}

/**
 * Generates a clean faceted winter outerwear texture (parka seams, quilted puffer stitch lines).
 */
export function getJacketTexture(style: CharacterStyle): THREE.CanvasTexture | null {
    if (typeof document === 'undefined') return null;
    const key = style.id === 'generic'
        ? `jacket_v4_g_${style.jacket.toString(16)}_${style.hasPufferBands ? 1 : 0}_${style.hasParkaSkirt ? 1 : 0}`
        : `jacket_v4_${style.id}`;
    const existing = textureCache.get(key);
    if (existing) return existing;

    const W = 256;
    const H = 256;
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.fillStyle = hexToRgbStr(style.jacket, 1.0);
    ctx.fillRect(0, 0, W, H);

    // Subtle matte fabric grain
    for (let y = 0; y < H; y += 6) {
        ctx.fillStyle = y % 12 === 0 ? 'rgba(0,0,0,0.04)' : 'rgba(255,255,255,0.02)';
        ctx.fillRect(0, y, W, 2);
    }

    if (style.hasPufferBands) {
        for (let row = 1; row <= 4; row++) {
            const sy = (H / 5) * row;
            ctx.fillStyle = 'rgba(0,0,0,0.34)';
            ctx.fillRect(0, sy - 2, W, 3);
            ctx.fillStyle = 'rgba(255,255,255,0.06)';
            ctx.fillRect(0, sy + 1, W, 2);
        }
    }

    if (style.hasParkaSkirt) {
        const cx = W * 0.5;
        ctx.fillStyle = hexToRgbStr(style.jacketAccent, 0.90);
        ctx.fillRect(cx - 6, 0, 12, H);
        ctx.strokeStyle = 'rgba(0,0,0,0.28)';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(cx - 6, 0, 12, H);
        ctx.fillStyle = 'rgba(0,0,0,0.16)';
        ctx.fillRect(0, H * 0.56, W, 2);
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    textureCache.set(key, tex);
    return tex;
}

function getNamePatchTexture(label: string, bgHex: string, textHex: string): THREE.CanvasTexture | null {
    if (typeof document === 'undefined' || !label) return null;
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

export function getRibbedKnitTexture(baseHex: string, stripeHex: string): THREE.CanvasTexture | null {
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

// --- SHARED FACETED LOW-POLY GEOMETRIES FOR ARTICULATED CHARACTERS (Zero-GC reuse) ---
export const CHAR_GEO = {
    // Per-character sculpted faceted low-poly heads (matching docs/*.jpeg silhouettes!)
    headRobert: createSculptedHeadGeometry('robert'),
    headEsmeralda: createSculptedHeadGeometry('esmeralda'),
    headLoke: createSculptedHeadGeometry('loke'),
    headNathalie: createSculptedHeadGeometry('nathalie'),
    headJordan: createSculptedHeadGeometry('jordan'),
    neck: toFaceted(new THREE.CylinderGeometry(0.102, 0.118, 0.18, 8)),
    ear: toFaceted(new THREE.DodecahedronGeometry(0.042, 0)),
    earringHoop: toFaceted(new THREE.TorusGeometry(0.020, 0.0055, 5, 10)),

    // Real 3D sculpted facial features (almond eyes, 2-part brows, nose, smiling lips, mustache!)
    eyeSclera: toFaceted(new THREE.SphereGeometry(0.036, 8, 6)),
    eyeIris: toFaceted(new THREE.SphereGeometry(0.023, 8, 6)),
    eyePupil: toFaceted(new THREE.SphereGeometry(0.013, 6, 5)),
    eyeGlint: toFaceted(new THREE.SphereGeometry(0.0055, 5, 4)),
    eyeLid: toFaceted(new THREE.BoxGeometry(0.076, 0.014, 0.022)),
    eyebrowSeg: toFaceted(new THREE.BoxGeometry(0.048, 0.020, 0.022)),
    noseAdult: createSculptedNoseGeometry(false),
    noseChild: createSculptedNoseGeometry(true),
    lipUpper: toFaceted(new THREE.BoxGeometry(0.076, 0.015, 0.022)),
    lipLower: toFaceted(new THREE.BoxGeometry(0.068, 0.017, 0.022)),
    lipCorner: toFaceted(new THREE.BoxGeometry(0.028, 0.011, 0.018)),
    mustacheCenter: toFaceted(new THREE.BoxGeometry(0.056, 0.042, 0.042)),
    mustacheWing: toFaceted(new THREE.DodecahedronGeometry(0.048, 0)),

    // Anatomical faceted torso & winter outerwear
    pelvis: createTorsoGeometry(0.275, 0.205, 0.255, 0.185, 0.22, 10, 2),
    pelvisSlim: createTorsoGeometry(0.245, 0.185, 0.235, 0.175, 0.22, 10, 2),
    torsoAdult: createTorsoGeometry(0.35, 0.23, 0.28, 0.20, 0.80, 10, 4),
    torsoSlim: createTorsoGeometry(0.30, 0.20, 0.24, 0.175, 0.78, 10, 4),
    torsoChild: createTorsoGeometry(0.32, 0.24, 0.30, 0.23, 0.76, 10, 3),
    // Robert's cohesive structured mid-thigh winter parka
    parkaBody: createParkaBodyGeometry(0.365, 0.245, 0.325, 0.225, 0.365, 0.255, 1.18),
    parkaSkirt: createTorsoGeometry(0.29, 0.21, 0.35, 0.26, 0.40, 10, 2),
    // Nathalie's cropped open-front quilted puffer bomber
    openPufferTorso: createOpenPufferTorsoGeometry(0.325, 0.235, 0.275, 0.205, 0.60, 4),
    pufferCollar: toFaceted(new THREE.CylinderGeometry(0.185, 0.205, 0.16, 10, 2, false, 0.46, Math.PI * 2 - 0.92)),
    pufferBand: createTorsoGeometry(0.35, 0.25, 0.35, 0.25, 0.155, 10, 2),
    pufferBandSlim: createTorsoGeometry(0.32, 0.23, 0.32, 0.23, 0.145, 10, 2),
    collar: toFaceted(new THREE.CylinderGeometry(0.155, 0.185, 0.14, 8)),
    turtleneck: toFaceted(new THREE.CylinderGeometry(0.145, 0.175, 0.16, 8)),
    highCollar: toFaceted(new THREE.CylinderGeometry(0.21, 0.24, 0.21, 9, 1, true, Math.PI * 0.22, Math.PI * 1.56)),
    hoodRim: toFaceted(new THREE.TorusGeometry(0.215, 0.072, 6, 10, Math.PI * 1.48)),
    hoodBack: toFaceted(new THREE.DodecahedronGeometry(0.22, 0)),
    collarSnap: toFaceted(new THREE.CylinderGeometry(0.014, 0.014, 0.010, 6)),
    shirtFront: toFaceted(new THREE.BoxGeometry(0.17, 0.68, 0.05)),
    zipperTrim: toFaceted(new THREE.BoxGeometry(0.020, 0.58, 0.026)),
    placket: toFaceted(new THREE.BoxGeometry(0.056, 1.14, 0.028)),
    weltPocket: toFaceted(new THREE.BoxGeometry(0.028, 0.20, 0.024)),
    ribbedHem: createTorsoGeometry(0.29, 0.21, 0.28, 0.20, 0.10, 10, 1),

    // Limbs (anatomical faceted contours + Nathalie's quilted puffer sleeves!)
    shoulderCap: toFaceted(new THREE.SphereGeometry(0.118, 8, 6)),
    elbowCap: toFaceted(new THREE.DodecahedronGeometry(0.092, 0)),
    upperArm: createSculptedLimbGeometry(0.112, 0.110, 0.106, 0.104, 0.094, 0.092, 0.40, 8, 3),
    forearm: createSculptedLimbGeometry(0.096, 0.094, 0.090, 0.088, 0.078, 0.076, 0.38, 8, 3),
    upperArmQuilted: createQuiltedSleeveGeometry(0.114, 0.098, 0.40, 3),
    forearmQuilted: createQuiltedSleeveGeometry(0.098, 0.078, 0.37, 3),
    armPocket: toFaceted(new THREE.BoxGeometry(0.028, 0.145, 0.108)),
    armPocketFlap: toFaceted(new THREE.BoxGeometry(0.034, 0.042, 0.114)),
    iceForearm: toFaceted(new THREE.CylinderGeometry(0.112, 0.090, 0.40, 6)),
    hand: createSculptedHandGeometry(false),
    mitten: createSculptedHandGeometry(true),
    glovePalmInner: toFaceted(new THREE.BoxGeometry(0.072, 0.135, 0.026)),
    thumb: toFaceted(new THREE.BoxGeometry(0.034, 0.078, 0.034)),
    cuff: toFaceted(new THREE.CylinderGeometry(0.084, 0.080, 0.066, 8)),
    ring: toFaceted(new THREE.TorusGeometry(0.019, 0.0065, 4, 6)),

    // Legs (anatomical faceted trousers & sleek feminine leggings!)
    thigh: createSculptedLimbGeometry(0.148, 0.150, 0.134, 0.136, 0.112, 0.114, 0.58, 8, 4),
    thighSlim: createSculptedLimbGeometry(0.134, 0.138, 0.114, 0.118, 0.088, 0.090, 0.58, 8, 4),
    shin: createSculptedLimbGeometry(0.112, 0.114, 0.108, 0.110, 0.092, 0.094, 0.50, 8, 4),
    shinSlim: createSculptedLimbGeometry(0.088, 0.092, 0.090, 0.094, 0.068, 0.070, 0.50, 8, 4),

    // Sculpted faceted footwear (hiking boots, tall combat boots, sneakers)
    bootShaft: toFaceted(new THREE.CylinderGeometry(0.094, 0.102, 0.165, 8)),
    bootShaftTall: toFaceted(new THREE.CylinderGeometry(0.086, 0.094, 0.255, 8, 2)),
    bootFoot: createFacetedBootFootGeometry(),
    bootVamp: toFaceted(new THREE.BoxGeometry(0.155, 0.105, 0.19)),
    bootCuff: toFaceted(new THREE.CylinderGeometry(0.102, 0.100, 0.058, 8)),
    bootSole: toFaceted(new THREE.BoxGeometry(0.178, 0.048, 0.308)),
    bootHeel: toFaceted(new THREE.BoxGeometry(0.168, 0.056, 0.118)),
    bootLace: toFaceted(new THREE.BoxGeometry(0.084, 0.012, 0.018)),
    sneakerMidsole: toFaceted(new THREE.BoxGeometry(0.170, 0.050, 0.295)),
    sneakerToe: toFaceted(new THREE.SphereGeometry(0.076, 8, 6, 0, Math.PI * 2, 0, Math.PI * 0.52)),

    // Accessories (hugging body cleanly)
    backpack: createFacetedBackpackGeometry(),
    backpackPouch: toFaceted(new THREE.BoxGeometry(0.34, 0.24, 0.095)),
    strapLeft: createBackpackStrapGeometry(1, false),
    strapRight: createBackpackStrapGeometry(-1, false),
    strapLeftSlim: createBackpackStrapGeometry(1, true),
    strapRightSlim: createBackpackStrapGeometry(-1, true),
    pocket: toFaceted(new THREE.BoxGeometry(0.175, 0.185, 0.024)),
    pocketFlap: toFaceted(new THREE.BoxGeometry(0.184, 0.058, 0.032)),
    tag: toFaceted(new THREE.BoxGeometry(0.17, 0.062, 0.018)),
    fannyPack: createFannyPackGeometry(),
    fannyZipper: toFaceted(new THREE.BoxGeometry(0.175, 0.014, 0.016)),
    fannyBelt: createTorsoGeometry(0.258, 0.192, 0.258, 0.192, 0.052, 10, 1),

    // Hair & Headwear (sculpted per character to match docs/*.jpeg!)
    hairCap: toFaceted(new THREE.SphereGeometry(0.284, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.44)),
    hairBack: toFaceted(new THREE.SphereGeometry(0.282, 12, 7, Math.PI * 1.05, Math.PI * 0.90, Math.PI * 0.25, Math.PI * 0.54)),
    hairCurl: toFaceted(new THREE.DodecahedronGeometry(0.064, 0)),
    hairCurlRing: toFaceted(new THREE.TorusGeometry(0.044, 0.022, 4, 6, Math.PI * 1.55)),
    hairCorkscrewL: createCorkscrewCurlGeometry(0.66, 0.066, 0.042, 4.0),
    hairCorkscrewM: createCorkscrewCurlGeometry(0.54, 0.060, 0.040, 3.5),
    hairNathalieBob: createNathalieBobGeometry(),
    hairPixieTuft: toFaceted(new THREE.DodecahedronGeometry(0.088, 0)),
    hairBangTuft: toFaceted(new THREE.ConeGeometry(0.046, 0.12, 5)),
    beanieCrown: toFaceted(new THREE.SphereGeometry(0.300, 12, 7, 0, Math.PI * 2, 0, Math.PI * 0.52)),
    beanieCuff: toFaceted(new THREE.CylinderGeometry(0.294, 0.302, 0.115, 12)),
    pomPom: toFaceted(new THREE.DodecahedronGeometry(0.086, 0)),
    iceShard: toFaceted(new THREE.ConeGeometry(0.042, 0.15, 4)),
};
for (const geo of Object.values(CHAR_GEO)) {
    geo.userData.isSharedAsset = true;
}

export function makeFacetedMat(color: number, roughness = 0.72, metalness = 0.05, map?: THREE.Texture | null): THREE.MeshStandardMaterial {
    return new THREE.MeshStandardMaterial({
        color,
        roughness,
        metalness,
        map: map || null,
        flatShading: true
    });
}

const makeMat = makeFacetedMat;

export function addPart(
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

export interface CharacterStyle {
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
    glovePalmAccent?: number;
    isSlim?: boolean;
    hasSneakers?: boolean;
    hasTallBoots?: boolean;
    hasBackpack?: boolean;
    backpackColor?: number;
    hasHoodCollar?: boolean;
    hasParkaSkirt?: boolean;
    hasArmPocket?: boolean;
    hasPufferBands?: boolean;
    hasOpenPuffer?: boolean;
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
    hasSmile?: boolean;
    hasRings?: boolean;
    isChild?: boolean;
    hasIceArm?: boolean;
    hasWalkie?: boolean;
}

export interface CharacterMaterials {
    matSkin: THREE.MeshStandardMaterial;
    matFace: THREE.MeshStandardMaterial;
    matHair: THREE.Material;
    matJacket: THREE.MeshStandardMaterial;
    matJacketTex: THREE.MeshStandardMaterial;
    matJacketAccent: THREE.MeshStandardMaterial;
    matShirt: THREE.MeshStandardMaterial;
    matPants: THREE.MeshStandardMaterial;
    matBoots: THREE.MeshStandardMaterial;
    matBootSole: THREE.MeshStandardMaterial;
    matGloves: THREE.MeshStandardMaterial;
}

export interface CustomBuildHooks {
    skipDefaultOuterwear?: boolean;
    skipDefaultFootwear?: boolean;
    skipDefaultFace?: boolean;
    skipDefaultHair?: boolean;
    skipNamePatch?: boolean;
    onTorso?: (torso: THREE.Group, mats: CharacterMaterials) => void;
    onHead?: (head: THREE.Group, mats: CharacterMaterials) => void;
    onArm?: (side: -1 | 1, arm: { shoulder: THREE.Group; elbow: THREE.Group; hand: THREE.Group }, mats: CharacterMaterials) => void;
    onLeg?: (side: -1 | 1, leg: { hip: THREE.Group; knee: THREE.Group }, mats: CharacterMaterials) => void;
}

export interface CharacterModelHelpers {
    CHAR_GEO: typeof CHAR_GEO;
    CHARACTER_STYLES: typeof CHARACTER_STYLES;
    toFaceted: typeof toFaceted;
    makeFacetedMat: typeof makeFacetedMat;
    addPart: typeof addPart;
    createSculptedHeadGeometry: typeof createSculptedHeadGeometry;
    createTorsoGeometry: typeof createTorsoGeometry;
    getHeadSkinTexture: typeof getHeadSkinTexture;
    getJacketTexture: typeof getJacketTexture;
    getRibbedKnitTexture: typeof getRibbedKnitTexture;
    buildSculptedFace: typeof buildSculptedFace;
    buildArticulatedHuman: typeof buildArticulatedHuman;
}

// Colors & sculpted traits matched to docs/{Robert,Esmeralda,Loke,Nathalie,Jordan}.jpeg
export const CHARACTER_STYLES: Record<string, CharacterStyle> = {
    [FamilyMemberID.ROBERT]: {
        id: FamilyMemberID.ROBERT,
        headVariant: 'robert',
        patchLabel: '',
        patchBg: '#c8cfd6',
        patchText: '#1c2026',
        skin: 0xe2b696,            // Warm fair-peachy skin (Robert.jpeg)
        hair: 0x7a5436,            // Curly medium-brown hair (Robert.jpeg)
        mustacheColor: 0x9c6434,   // Prominent warm golden-ginger bushy mustache (Robert.jpeg)
        eyeColor: 0x3f75a6,        // Expressive blue-grey eyes (Robert.jpeg)
        jacket: 0x6e5038,          // Warm brown winter parka (Robert.jpeg)
        jacketAccent: 0x563d2a,    // Deeper brown parka seams/pockets
        shirt: 0x5a6252,           // Olive-grey turtleneck peeking at collar (Robert.jpeg)
        pants: 0x303c4a,           // Dark charcoal-slate trousers (Robert.jpeg)
        boots: 0x6c4c34,           // Warm brown lace-up hiking boots (Robert.jpeg)
        bootSole: 0x24201c,        // Dark lugged boot soles
        bootCuff: 0x2e2824,        // Dark padded boot ankle collar (Robert.jpeg)
        gloves: 0x323c48,          // Dark slate winter gloves (Robert.jpeg)
        gloveCuff: 0xb82c2c,       // Red inner wrist cuffs peeking out (Robert.jpeg)
        glovePalmAccent: 0xb82c2c, // Red inner palm/thumb accents (Robert.jpeg)
        hasBackpack: true,
        backpackColor: 0x3a434e,   // Dark slate faceted backpack (Robert.jpeg)
        hasHoodCollar: true,
        hasParkaSkirt: true,
        hasArmPocket: true,        // Right upper-arm utility flap pocket (Robert.jpeg)
        hairStyle: 'curly_top',
        hasMustache: true,
        hasStubble: true,
        lipColor: 0xb47a66,
        hasWalkie: false,
    },
    [FamilyMemberID.ESMERALDA]: {
        id: FamilyMemberID.ESMERALDA,
        headVariant: 'esmeralda',
        patchLabel: '',
        patchBg: '#b8c0c8',
        patchText: '#1a1e24',
        skin: 0xe8bea6,
        hair: 0x8aa4b8,            // Icy dusty-steel-blue wavy hair (Esmeralda.jpeg)
        eyeColor: 0x4a82a8,        // Expressive blue-grey eyes (Esmeralda.jpeg)
        jacket: 0x26282a,          // Long charcoal-black winter parka
        jacketAccent: 0x1a1d20,
        shirt: 0x4c5244,           // Olive-grey turtleneck
        pants: 0x333c46,           // Dark slate pants
        boots: 0x4c3c32,           // Dark brown-grey laced boots
        bootSole: 0x1e1a18,
        gloves: 0x2c333c,          // Dark slate gloves
        gloveCuff: 0x383e46,
        isSlim: true,
        hasBackpack: true,
        backpackColor: 0x404852,
        hasParkaSkirt: true,
        hasBeanie: true,
        beanieColor: 0x34383e,
        beanieBaseHex: '#2f3339',
        beanieStripeHex: '#3f454d',
        hairStyle: 'wavy_long',
        lipColor: 0xa65456,
    },
    [FamilyMemberID.LOKE]: {
        id: FamilyMemberID.LOKE,
        headVariant: 'loke',
        patchLabel: '',
        patchBg: '#3b424c',
        patchText: '#d6dde6',
        skin: 0xe0b69a,
        hair: 0x4a382b,            // Short dark-brown flush buzzcut (Loke.jpeg)
        eyeColor: 0x2e8e48,        // Sharp bright green eyes (Loke.jpeg)
        jacket: 0x232528,          // Black zip-up hooded bomber jacket
        jacketAccent: 0x17191c,
        shirt: 0x3a3e44,           // Dark charcoal inner tee
        pants: 0x2c4266,           // Relaxed medium-dark blue jeans
        boots: 0x2b5590,           // White & blue high-top sneakers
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
        patchLabel: '',
        patchBg: '#b8c0c6',
        patchText: '#1a1e22',
        skin: 0xd8a47c,            // Warm olive-tan skin (Nathalie.jpeg)
        hair: 0x2a231f,            // Sleek short cropped dark-brown/black pixie cut (Nathalie.jpeg)
        eyeColor: 0x422a1a,        // Warm dark-brown eyes (Nathalie.jpeg)
        jacket: 0x536f45,          // Cropped olive-green quilted puffer bomber (Nathalie.jpeg)
        jacketAccent: 0x3d5432,    // Deeper olive puffer seams/cuffs
        shirt: 0x9ea5ac,           // Light heather-grey crew-neck shirt (Nathalie.jpeg)
        pants: 0x202328,           // Fitted athletic black leggings (Nathalie.jpeg)
        boots: 0x8d5236,           // Tall cognac/tan-brown lace-up combat boots (Nathalie.jpeg)
        bootSole: 0x241e1b,        // Dark lugged combat boot soles
        gloves: 0xd8a47c,          // Bare hands with silver rings (Nathalie.jpeg)
        isSlim: true,
        hasTallBoots: true,
        hasOpenPuffer: true,
        hasFannyPack: true,
        hasBandana: false,
        hasEarrings: true,         // Small gold hoop earrings (Nathalie.jpeg)
        hairStyle: 'pixie',
        lipColor: 0xb0544c,        // Warm smiling rose-terracotta lips (Nathalie.jpeg)
        hasSmile: true,
        hasRings: true,
    },
    [FamilyMemberID.JORDAN]: {
        id: FamilyMemberID.JORDAN,
        headVariant: 'jordan',
        patchLabel: '',
        patchBg: '#cfd6de',
        patchText: '#1c222b',
        skin: 0xecc4aa,
        hair: 0x9c7b46,            // Sandy-blonde bangs peeking under beanie (Jordan.jpeg)
        eyeColor: 0x727d3b,        // Big expressive warm hazel-olive toddler eyes (Jordan.jpeg)
        jacket: 0x253046,          // Navy-blue horizontal quilted puffer jacket (Jordan.jpeg)
        jacketAccent: 0x1a2334,
        shirt: 0x2c3b54,
        pants: 0x252a32,           // Dark charcoal trousers
        boots: 0x5c483c,           // Brown toddler snow boots
        bootSole: 0x282422,
        bootCuff: 0x949ca6,        // Light-grey ankle boot cuffs
        gloves: 0x243b5c,          // Dark navy mittens/gloves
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

/**
 * Shared high-craft faceted low-poly face builder (almond eyes, 2-part expressive brows,
 * sculpted nose bridge/tip, natural or smiling lips, ears, earrings, and mustache).
 */
export function buildSculptedFace(head: THREE.Group, style: CharacterStyle, matSkin: THREE.Material): void {
    const isChild = !!style.isChild;
    const isFemale = style.headVariant === 'esmeralda' || style.headVariant === 'nathalie';

    // Sculpted 3D Ears (+ gold hoop earrings for Nathalie) — micro-details skip shadow map
    const earX = isChild ? 0.312 : (style.headVariant === 'robert' ? 0.248 : 0.232);
    addPart(head, CHAR_GEO.ear, matSkin, -earX, -0.008, -0.015, 0, 0, 0.08, 0.52, 1.32, 0.88, false);
    addPart(head, CHAR_GEO.ear, matSkin, earX, -0.008, -0.015, 0, 0, -0.08, 0.52, 1.32, 0.88, false);
    if (style.hasEarrings) {
        const matGold = makeMat(0xe8bc4c, 0.20, 0.90);
        addPart(head, CHAR_GEO.earringHoop, matGold, -earX - 0.008, -0.058, -0.008, 0, Math.PI * 0.45, 0, 1, 1, 1, false);
        addPart(head, CHAR_GEO.earringHoop, matGold, earX + 0.008, -0.058, -0.008, 0, -Math.PI * 0.45, 0, 1, 1, 1, false);
    }

    // Real 3D Almond Eyes, Two-Part Expressive Eyebrows, Sculpted Nose & Lips
    const matSclera = makeMat(0xf8f8f6, 0.24, 0.0);
    const matIris = makeMat(style.eyeColor, 0.20, 0.06);
    const matPupil = makeMat(0x101216, 0.14, 0.05);
    const matGlint = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const matLash = makeMat(isFemale ? 0x161214 : 0x2e2018, 0.72, 0.0);
    const matBrow = makeMat(
        style.headVariant === 'esmeralda' ? 0x4b5660 :
        style.headVariant === 'robert' ? 0x6b482c :
        style.hair,
        0.78,
        0.02
    );
    const matLip = makeMat(style.lipColor ?? 0xa86c5c, 0.52, 0.04);

    const eyeX = isChild ? 0.106 : 0.084;
    const eyeY = isChild ? 0.018 : 0.036;
    const eyeZ = isChild ? 0.304 : 0.244;
    const eyeScale = isChild ? 1.24 : (isFemale ? 1.06 : 0.96);

    for (const side of [-1, 1]) {
        const eyeGroup = new THREE.Group();
        eyeGroup.position.set(side * eyeX, eyeY, eyeZ);
        eyeGroup.rotation.y = side * 0.24;
        head.add(eyeGroup);

        // Almond sclera nestled cleanly in the recessed socket
        addPart(eyeGroup, CHAR_GEO.eyeSclera, matSclera, 0, 0, -0.003, 0, 0, side * (isFemale ? 0.06 : 0.0), 1.22 * eyeScale, (isChild ? 1.02 : 0.78) * eyeScale, 0.40, false);
        // Colored iris
        addPart(eyeGroup, CHAR_GEO.eyeIris, matIris, 0, -0.001, 0.008, 0, 0, 0, eyeScale * 0.96, eyeScale * 0.96, 0.35, false);
        // Dark pupil
        addPart(eyeGroup, CHAR_GEO.eyePupil, matPupil, 0, -0.001, 0.015, 0, 0, 0, eyeScale, eyeScale, 0.30, false);
        // Crisp catchlight glint
        addPart(eyeGroup, CHAR_GEO.eyeGlint, matGlint, -0.007 * eyeScale, 0.007 * eyeScale, 0.019, 0, 0, 0, eyeScale, eyeScale, 0.4, false);
        // Sculpted upper eyelid / lash arc
        addPart(eyeGroup, CHAR_GEO.eyeLid, matLash, 0, (isChild ? 0.032 : 0.025) * eyeScale, 0.009, 0.14, 0, side * (isFemale ? -0.08 : -0.02), eyeScale * 1.14, isFemale ? 1.20 : 0.85, 0.9, false);

        // Two-segment sculpted expressive eyebrows (inner rises cleanly toward arch -> outer tapers gently!)
        // Note: on side=+1 (+X), positive rz raises the outer (+X) end; negative rz lowers it!
        const browY = eyeY + (isChild ? 0.070 : (style.headVariant === 'robert' ? 0.050 : 0.056));
        const browZ = eyeZ + (isChild ? 0.014 : 0.018);
        const innerTilt =
            style.headVariant === 'loke' ? side * -0.08 :
            style.headVariant === 'robert' ? side * 0.04 :
            isFemale ? side * 0.18 :
            side * 0.08;
        const outerTilt =
            style.headVariant === 'loke' ? side * -0.10 :
            style.headVariant === 'robert' ? side * -0.10 :
            isFemale ? side * -0.24 :
            side * -0.12;
        const browThickY = isFemale ? 0.78 : (style.headVariant === 'robert' ? 1.18 : 1.00);

        // Inner brow segment
        addPart(
            head,
            CHAR_GEO.eyebrowSeg,
            matBrow,
            side * (eyeX - 0.018),
            browY,
            browZ + 0.003,
            -0.06,
            side * 0.16,
            innerTilt,
            1.02,
            browThickY,
            0.95,
            false
        );
        // Outer arched brow tail
        addPart(
            head,
            CHAR_GEO.eyebrowSeg,
            matBrow,
            side * (eyeX + 0.024),
            browY + (isFemale ? 0.004 : -0.002),
            browZ - 0.006,
            -0.06,
            side * 0.34,
            outerTilt,
            0.92,
            browThickY * 0.80,
            0.90,
            false
        );
    }

    // 3D Sculpted Nose (pronounced triangular bridge + tip visible from front & side)
    addPart(
        head,
        isChild ? CHAR_GEO.noseChild : CHAR_GEO.noseAdult,
        matSkin,
        0,
        isChild ? -0.034 : -0.018,
        isChild ? 0.326 : 0.270,
        0.06,
        0,
        0,
        1, 1, 1,
        false
    );

    // 3D Sculpted Mouth / Lips (cleanly proud of face surface — ZERO buried dot artifact!)
    const mouthY = isChild ? -0.114 : -0.112;
    const mouthZ = isChild ? 0.312 : 0.255;
    const lipScaleX = isChild ? 0.85 : (style.headVariant === 'nathalie' ? 1.24 : (isFemale ? 1.06 : 0.96));
    const lipScaleY = isFemale ? 1.15 : 0.82;
    addPart(head, CHAR_GEO.lipUpper, matLip, 0, mouthY + 0.007, mouthZ, 0.08, 0, 0, lipScaleX, lipScaleY, 1.0, false);
    addPart(head, CHAR_GEO.lipLower, matLip, 0, mouthY - 0.009, mouthZ - 0.001, -0.08, 0, 0, lipScaleX * 0.88, lipScaleY * 1.12, 1.0, false);
    if (style.hasSmile) {
        // Warm smiling upturned lip corners (Nathalie.jpeg!)
        for (const side of [-1, 1]) {
            addPart(head, CHAR_GEO.lipCorner, matLip, side * 0.048, mouthY + 0.008, mouthZ - 0.010, 0, side * 0.38, side * 0.36, 1.12, 1.0, 0.95, false);
        }
    }

    // Robert's signature 3D sculpted bushy golden-ginger mustache (Robert.jpeg!)
    if (style.hasMustache) {
        const stacheBase = style.mustacheColor ?? style.hair;
        const matStache = makeMat(stacheBase, 0.80, 0.02);
        const matStacheLight = makeMat(0xb47842, 0.78, 0.02);
        const my = -0.082;
        const mz = 0.266;
        // Full central philtrum mass
        addPart(head, CHAR_GEO.mustacheCenter, matStache, 0, my + 0.006, mz + 0.006, 0.06, 0, 0, 1.38, 1.08, 1.05, false);
        addPart(head, CHAR_GEO.mustacheCenter, matStacheLight, 0, my + 0.015, mz + 0.011, 0.08, 0, 0, 1.08, 0.62, 0.82, false);
        for (const side of [-1, 1]) {
            // Sweeping bushy mid-wing
            addPart(head, CHAR_GEO.mustacheWing, matStache, side * 0.050, my - 0.002, mz - 0.001, 0.08, side * 0.20, side * -0.26, 1.48, 0.88, 0.86, false);
            // Lighter upper highlight ridge
            addPart(head, CHAR_GEO.mustacheWing, matStacheLight, side * 0.042, my + 0.010, mz + 0.007, 0.06, side * 0.18, side * -0.20, 1.05, 0.56, 0.68, false);
            // Downturned tapered corner tip
            addPart(head, CHAR_GEO.mustacheWing, matStache, side * 0.092, my - 0.018, mz - 0.019, 0.14, side * 0.38, side * -0.56, 1.04, 0.68, 0.70, false);
        }
    }
}

export function buildArticulatedHuman(
    style: CharacterStyle,
    isPlayer: boolean,
    hooks?: CustomBuildHooks
): { body: THREE.Group; rig: CharacterRig } {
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
    const matBoots = makeMat(style.boots, 0.64, 0.08);
    const matBootSole = makeMat(style.bootSole, 0.82, 0.02);
    const matGloves = makeMat(style.gloves, 0.74, 0.05);

    const mats: CharacterMaterials = {
        matSkin,
        matFace,
        matHair,
        matJacket,
        matJacketTex,
        matJacketAccent,
        matShirt,
        matPants,
        matBoots,
        matBootSole,
        matGloves,
    };

    const patchTex = style.patchLabel && !hooks?.skipNamePatch
        ? getNamePatchTexture(style.patchLabel, style.patchBg, style.patchText)
        : null;
    const matTag = patchTex ? makeMat(0xffffff, 0.55, 0.05, patchTex) : null;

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

    // --- ROOT HIPS (y = -0.12 for adults; -0.54 for toddler Jordan so boots sit cleanly at y = -1.375) ---
    const hips = new THREE.Group();
    hips.name = 'hips';
    hips.position.set(0, style.isChild ? -0.54 : -0.12, 0);
    body.add(hips);

    addPart(hips, style.isSlim ? CHAR_GEO.pelvisSlim : CHAR_GEO.pelvis, matPants, 0, -0.02, 0);

    const matBootCuff = style.bootCuff ? makeMat(style.bootCuff, 0.82) : null;
    const matLace = makeMat(style.hasSneakers ? 0xf2f4f8 : 0x241c18, 0.85, 0.0);
    const matGloveCuff = style.gloveCuff ? makeMat(style.gloveCuff, 0.74) : null;
    const matGlovePalm = style.glovePalmAccent ? makeMat(style.glovePalmAccent, 0.72) : null;
    const matSilver = style.hasRings ? makeMat(0xd4dce4, 0.22, 0.85) : null;

    // --- 1. ARTICULATED LEGS & BOOTS ---
    const buildLeg = (side: -1 | 1): { hip: THREE.Group; knee: THREE.Group } => {
        const hip = new THREE.Group();
        hip.name = side === 1 ? 'leftHip' : 'rightHip';
        hip.position.set(side * (style.isSlim ? 0.128 : 0.155), -0.02, 0);
        hips.add(hip);

        addPart(hip, style.isSlim ? CHAR_GEO.thighSlim : CHAR_GEO.thigh, matPants, 0, -0.29, 0);

        const knee = new THREE.Group();
        knee.name = side === 1 ? 'leftKnee' : 'rightKnee';
        knee.position.set(0, -0.58, 0);
        hip.add(knee);

        addPart(knee, style.isSlim ? CHAR_GEO.shinSlim : CHAR_GEO.shin, matPants, 0, -0.25, 0);

        if (!hooks?.skipDefaultFootwear) {
            if (style.hasSneakers) {
                // Sculpted navy & white athletic sneakers
                addPart(knee, CHAR_GEO.bootShaft, matBoots, 0, -0.50, -0.01, 0, 0, 0, 0.96, 0.65, 1.0);
                addPart(knee, CHAR_GEO.bootVamp, matBoots, 0, -0.565, 0.045, 0.12, 0, 0, 1.0, 0.85, 0.96);
                addPart(knee, CHAR_GEO.sneakerToe, matBootSole, 0, -0.605, 0.135, 0, 0, 0, 1.02, 0.95, 1.15);
                addPart(knee, CHAR_GEO.sneakerMidsole, matBootSole, 0, -0.628, 0.048);
                addPart(knee, CHAR_GEO.bootLace, matLace, 0, -0.525, 0.095, 0.4, 0, 0, 1, 1, 1, false);
                addPart(knee, CHAR_GEO.bootLace, matLace, 0, -0.550, 0.120, 0.4, 0, 0, 1, 1, 1, false);
            } else if (style.hasTallBoots) {
                // Nathalie's tall cognac lace-up combat boots (Nathalie.jpeg!)
                addPart(knee, CHAR_GEO.bootShaftTall, matBoots, 0, -0.445, -0.004);
                addPart(knee, CHAR_GEO.bootFoot, matBoots, 0, -0.565, 0.068);
                addPart(knee, CHAR_GEO.bootSole, matBootSole, 0, -0.628, 0.058);
                addPart(knee, CHAR_GEO.bootHeel, matBootSole, 0, -0.624, -0.036);
                // 5 crisp rows of dark combat-boot laces climbing the tall shaft
                const laceYs = [-0.365, -0.405, -0.445, -0.485, -0.525];
                const laceZs = [0.082, 0.086, 0.090, 0.098, 0.115];
                for (let li = 0; li < laceYs.length; li++) {
                    addPart(knee, CHAR_GEO.bootLace, matLace, 0, laceYs[li], laceZs[li], 0.22 + li * 0.04, 0, 0, 0.96, 1, 1, false);
                }
            } else {
                // Robert's sculpted brown lace-up hiking boots (Robert.jpeg!)
                if (matBootCuff) {
                    addPart(knee, CHAR_GEO.bootCuff, matBootCuff, 0, -0.415, -0.004);
                }
                addPart(knee, CHAR_GEO.bootShaft, matBoots, 0, -0.495, -0.005);
                addPart(knee, CHAR_GEO.bootFoot, matBoots, 0, -0.565, 0.068);
                addPart(knee, CHAR_GEO.bootSole, matBootSole, 0, -0.628, 0.058);
                addPart(knee, CHAR_GEO.bootHeel, matBootSole, 0, -0.624, -0.036);
                // Four laced eyelets climbing the front of the boot
                addPart(knee, CHAR_GEO.bootLace, matLace, 0, -0.445, 0.086, 0.22, 0, 0, 1, 1, 1, false);
                addPart(knee, CHAR_GEO.bootLace, matLace, 0, -0.478, 0.092, 0.26, 0, 0, 1, 1, 1, false);
                addPart(knee, CHAR_GEO.bootLace, matLace, 0, -0.510, 0.102, 0.30, 0, 0, 1, 1, 1, false);
                addPart(knee, CHAR_GEO.bootLace, matLace, 0, -0.542, 0.120, 0.34, 0, 0, 1, 1, 1, false);
            }
        }

        if (hooks?.onLeg) {
            hooks.onLeg(side, { hip, knee }, mats);
        }

        return { hip, knee };
    };

    const leftLeg = buildLeg(1);
    const rightLeg = buildLeg(-1);

    if (style.isChild) {
        leftLeg.hip.scale.set(1.06, 0.66, 1.06);
        rightLeg.hip.scale.set(1.06, 0.66, 1.06);
    }

    // --- 2. TORSO & WINTER OUTERWEAR ---
    const torso = new THREE.Group();
    torso.name = 'torso';
    torso.position.set(0, 0.02, 0);
    hips.add(torso);

    if (!hooks?.skipDefaultOuterwear) {
        if (style.hasOpenPuffer) {
            // Nathalie's CROPPED olive-green quilted puffer bomber worn OPEN over heather-grey crew-neck tee!
            // 1. Fitted heather-grey crew-neck shirt torso (visible in open front AND waist gap above fanny pack!)
            addPart(torso, CHAR_GEO.torsoSlim, matShirt, 0, 0.37, 0.006, 0, 0, 0, 0.96, 1.02, 0.96);
            // 2. Cropped open-front quilted olive-green puffer shell (ends cleanly at natural waist y=0.18!)
            addPart(torso, CHAR_GEO.openPufferTorso, matJacket, 0, 0.48, 0);
            // 3. Subtle dark charcoal-grey zipper trim along left & right open front edges
            const matZipEdge = makeMat(0x3a4046, 0.55, 0.25);
            addPart(torso, CHAR_GEO.zipperTrim, matZipEdge, -0.106, 0.48, 0.202, 0, -0.26, 0, 0.85, 0.98, 0.92);
            addPart(torso, CHAR_GEO.zipperTrim, matZipEdge, 0.106, 0.48, 0.202, 0, 0.26, 0, 0.85, 0.98, 0.92);
            // 4. Neat stand-up olive-green puffer collar open at throat
            addPart(torso, CHAR_GEO.pufferCollar, matJacket, 0, 0.83, -0.01);
            addPart(torso, CHAR_GEO.collar, matShirt, 0, 0.78, 0.01, 0, 0, 0, 0.92, 0.82, 0.92);
        } else if (style.hasParkaSkirt && !style.isSlim) {
            // Robert's cohesive structured warm-brown mid-thigh winter parka (Robert.jpeg!)
            addPart(torso, CHAR_GEO.parkaBody, matJacketTex, 0, 0.24, 0);
            // Central storm flap placket
            addPart(torso, CHAR_GEO.placket, matJacketAccent, 0, 0.25, 0.248);
            // Small metallic collar snap button near upper-right lapel (Robert.jpeg!)
            const matSnap = makeMat(0xc8ced4, 0.28, 0.82);
            addPart(torso, CHAR_GEO.collarSnap, matSnap, -0.10, 0.74, 0.235, Math.PI * 0.5, 0, 0, 1, 1, 1, false);
            // Two angled chest hand-warmer welt seams
            for (const s of [-1, 1]) {
                addPart(torso, CHAR_GEO.weltPocket, matJacketAccent, s * 0.21, 0.42, 0.225, 0, s * 0.28, s * 0.14, 1, 1, 1, false);
            }
            // Two tailored rectangular lower front flap pockets (clean & flat, NOT thick bricks!)
            for (const s of [-1, 1]) {
                addPart(torso, CHAR_GEO.pocket, matJacketAccent, s * 0.180, -0.08, 0.242, 0, s * 0.16, 0);
                addPart(torso, CHAR_GEO.pocketFlap, matJacket, s * 0.180, 0.015, 0.250, 0.06, s * 0.16, 0);
            }
            // Olive-grey turtleneck visible in V-opening + open resting parka hood behind neck/shoulders!
            addPart(torso, CHAR_GEO.turtleneck, matShirt, 0, 0.81, 0.015);
            addPart(torso, CHAR_GEO.hoodRim, matJacket, 0, 0.84, -0.03, Math.PI * 0.52, 0, Math.PI * 0.76, 1.24, 1.12, 1.10);
            addPart(torso, CHAR_GEO.hoodBack, matJacketAccent, 0, 0.79, -0.24, 0.28, 0, 0, 1.32, 0.90, 1.02);
        } else {
            const torsoGeo = style.isChild ? CHAR_GEO.torsoChild : (style.isSlim ? CHAR_GEO.torsoSlim : CHAR_GEO.torsoAdult);
            addPart(torso, torsoGeo, matJacketTex, 0, 0.40, 0);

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

            if (style.hasPufferBands) {
                const bandGeo = style.isSlim ? CHAR_GEO.pufferBandSlim : CHAR_GEO.pufferBand;
                addPart(torso, bandGeo, matJacket, 0, 0.62, 0);
                addPart(torso, bandGeo, matJacketAccent, 0, 0.44, 0, 0, 0, 0, 0.99, 0.92, 0.99);
                addPart(torso, bandGeo, matJacket, 0, 0.26, 0, 0, 0, 0, 0.97, 0.92, 0.97);
                addPart(torso, bandGeo, matJacketAccent, 0, 0.09, 0, 0, 0, 0, 0.95, 0.90, 0.95);
            }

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

            if (style.hasHighCollar) {
                addPart(torso, CHAR_GEO.highCollar, matJacketAccent, 0, 0.82, -0.01);
                addPart(torso, CHAR_GEO.collar, matShirt, 0, 0.79, 0.01);
            } else if (style.hasHoodCollar) {
                addPart(torso, CHAR_GEO.collar, matShirt, 0, 0.80, 0.01);
                addPart(torso, CHAR_GEO.hoodRim, matJacket, 0, 0.84, -0.04, Math.PI * 0.52, 0, Math.PI * 0.775, 1.18, 1.08, 1.05);
                addPart(torso, CHAR_GEO.hoodBack, matJacketAccent, 0, 0.78, -0.22, 0.25, 0, 0, 1.18, 0.76, 0.88);
            } else {
                addPart(torso, CHAR_GEO.collar, matShirt, 0, 0.80, 0.01);
            }
        }

        // Nathalie's black waist fanny pack with dark grey belt & silver zipper centered on hips!
        if (style.hasFannyPack) {
            const matFanny = makeMat(0x26292e, 0.68, 0.12);
            const matBelt = makeMat(0x3c4148, 0.78, 0.08);
            const matZipper = makeMat(0xc8d0d8, 0.25, 0.82);
            addPart(torso, CHAR_GEO.fannyBelt, matBelt, 0, -0.01, 0);
            addPart(torso, CHAR_GEO.fannyPack, matFanny, 0, -0.025, 0.215);
            addPart(torso, CHAR_GEO.fannyZipper, matZipper, 0, 0.006, 0.285, 0, 0, 0, 1, 1, 1, false);
        }

        // Optional Name Patch
        if (matTag) {
            const tagZ = style.isSlim ? 0.235 : (style.isChild ? 0.255 : 0.252);
            addPart(torso, CHAR_GEO.tag, matTag, 0.165, 0.58, tagZ, 0, 0.18, 0);
        }

        // Faceted Backpack with continuous curved shoulder straps wrapping over shoulders & under arms!
        if (style.hasBackpack) {
            const matPack = makeMat(style.backpackColor ?? 0x3a434e, 0.76, 0.06);
            const matPackDark = makeMat(0x2b323b, 0.82, 0.05);
            const matStrap = makeMat(0x3e4c5c, 0.78, 0.05);
            const packZ = style.isSlim ? -0.28 : -0.32;
            addPart(torso, CHAR_GEO.backpack, matPack, 0, 0.43, packZ);
            addPart(torso, CHAR_GEO.backpackPouch, matPackDark, 0, 0.28, packZ - 0.125);
            addPart(torso, style.isSlim ? CHAR_GEO.strapLeftSlim : CHAR_GEO.strapLeft, matStrap, 0, 0, 0);
            addPart(torso, style.isSlim ? CHAR_GEO.strapRightSlim : CHAR_GEO.strapRight, matStrap, 0, 0, 0);
        }
    }

    if (hooks?.onTorso) {
        hooks.onTorso(torso, mats);
    }

    // --- 3. ARTICULATED ARMS & HANDS ---
    const buildArm = (side: -1 | 1): { shoulder: THREE.Group; elbow: THREE.Group; hand: THREE.Group } => {
        const isRightArm = side === -1; // +Z forward => -X is right
        const useIce = isRightArm && matIce !== null;
        const useQuiltedSleeves = !!style.hasOpenPuffer;

        const shoulder = new THREE.Group();
        shoulder.name = isRightArm ? 'rightShoulder' : 'leftShoulder';
        shoulder.rotation.order = 'YXZ';
        // Tucked slightly inward & lower with natural relaxed outward A-pose (~10 deg) so shoulders slope cleanly!
        shoulder.position.set(side * (style.isSlim ? 0.315 : 0.365), 0.69, 0);
        shoulder.rotation.z = side * 0.17;
        torso.add(shoulder);

        const armScale = style.isSlim ? (useQuiltedSleeves ? 0.94 : 0.88) : 1.02;
        addPart(shoulder, CHAR_GEO.shoulderCap, matJacket, -side * 0.015, 0.015, 0, 0, 0, side * -0.18, 0.92 * armScale, 0.88, 0.94 * armScale);
        addPart(
            shoulder,
            useQuiltedSleeves ? CHAR_GEO.upperArmQuilted : CHAR_GEO.upperArm,
            matJacket,
            0,
            -0.20,
            0,
            0,
            0,
            0,
            armScale,
            1.0,
            armScale
        );

        // Robert's right upper-arm utility flap pocket (prominent in Robert.jpeg side view!)
        if (isRightArm && style.hasArmPocket) {
            addPart(shoulder, CHAR_GEO.armPocket, matJacketAccent, -0.115, -0.16, 0.0, 0, 0, 0.06);
            addPart(shoulder, CHAR_GEO.armPocketFlap, matJacket, -0.120, -0.095, 0.0, 0, 0, 0.06);
        }

        const elbow = new THREE.Group();
        elbow.name = isRightArm ? 'rightElbow' : 'leftElbow';
        elbow.position.set(0, -0.39, 0);
        shoulder.add(elbow);

        const forearmGeo = useIce
            ? CHAR_GEO.iceForearm
            : (useQuiltedSleeves ? CHAR_GEO.forearmQuilted : CHAR_GEO.forearm);
        const forearmMat = useIce ? matIce! : matJacket;
        addPart(elbow, CHAR_GEO.elbowCap, forearmMat, 0, 0.0, 0, 0, 0, 0, armScale * 0.95, armScale * 0.95, armScale * 0.95);
        addPart(elbow, forearmGeo, forearmMat, 0, -0.19, 0, 0, 0, 0, armScale, 1.0, armScale);

        if (useIce) {
            addPart(elbow, CHAR_GEO.iceShard, matIce!, -0.085, -0.10, 0.04, 0.25, 0, 0.85);
            addPart(elbow, CHAR_GEO.iceShard, matIce!, -0.075, -0.24, -0.05, -0.25, 0, 0.75);
            addPart(elbow, CHAR_GEO.iceShard, matIce!, 0.055, -0.18, 0.065, 0.35, 0, -0.6);
        }

        // Wrist cuff: Robert's red inner cuff peeking out, or Nathalie's snug dark-olive bomber cuff
        if (matGloveCuff && !useIce) {
            addPart(elbow, CHAR_GEO.cuff, matGloveCuff, 0, -0.365, 0, 0, 0, 0, armScale * 0.96, 1.0, armScale * 0.96);
        } else if (useQuiltedSleeves) {
            addPart(elbow, CHAR_GEO.cuff, matJacketAccent, 0, -0.365, 0, 0, 0, 0, armScale * 0.86, 0.92, armScale * 0.86);
        }

        const hand = new THREE.Group();
        hand.name = isRightArm ? 'rightHand' : 'leftHand';
        hand.position.set(0, -0.39, 0);
        elbow.add(hand);

        const handGeo = style.isChild ? CHAR_GEO.mitten : CHAR_GEO.hand;
        const handMat = useIce ? matIce! : matGloves;
        addPart(hand, handGeo, handMat, 0, -0.065, 0);
        // Sculpted angled thumb
        addPart(hand, CHAR_GEO.thumb, handMat, -side * 0.062, -0.048, 0.022, 0.15, 0, side * 0.45, 1, 1, 1, false);

        // Robert's red inner palm/thumb accents on dark slate gloves (Robert.jpeg!)
        if (matGlovePalm && !useIce) {
            addPart(hand, CHAR_GEO.glovePalmInner, matGlovePalm, -side * 0.022, -0.072, 0.018, 0, side * 0.45, 0, 1, 1, 1, false);
            addPart(hand, CHAR_GEO.thumb, matGlovePalm, -side * 0.055, -0.052, 0.028, 0.15, 0, side * 0.45, 0.82, 0.86, 0.72, false);
        }

        // Nathalie's silver rings on bare hands (Nathalie.jpeg!)
        if (matSilver && !useIce) {
            addPart(hand, CHAR_GEO.ring, matSilver, 0, -0.088, 0.022, Math.PI * 0.48, 0, 0, 1.0, 1.0, 1.0, false);
            addPart(hand, CHAR_GEO.ring, matSilver, side * 0.032, -0.095, 0.018, Math.PI * 0.48, 0, 0, 0.95, 0.95, 0.95, false);
            addPart(hand, CHAR_GEO.ring, matSilver, -side * 0.032, -0.082, 0.020, Math.PI * 0.48, 0, 0, 0.92, 0.92, 0.92, false);
        }

        if (hooks?.onArm) {
            hooks.onArm(side, { shoulder, elbow, hand }, mats);
        }

        return { shoulder, elbow, hand };
    };

    const leftArm = buildArm(1);
    const rightArm = buildArm(-1);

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

    if (!hooks?.skipDefaultFace) {
        buildSculptedFace(head, style, matSkin);
    }

    // --- 5. HAIR & HEADWEAR (Faithful faceted 3D silhouettes matching docs/*.jpeg!) ---
    if (!hooks?.skipDefaultHair) {
        if (style.hairStyle === 'buzz') {
            // Flush buzzcut fade baked onto the sculpted head mesh
        } else if (style.hairStyle === 'curly_top') {
            // Robert: lush curly medium-brown mop with flush dark-brown scalp base under curls so ZERO bare scalp shows!
            const matHairDark = makeMat(0x5c3d24, 0.84, 0.02);
            const matHairLight = makeMat(0x946b48, 0.78, 0.02);
            // Flush crown + back hair base sitting tightly under the curls (prevents any bald scalp patches on top!)
            addPart(head, CHAR_GEO.hairCap, matHairDark, 0, 0.036, -0.012, -0.14, 0, 0, 0.94, 1.04, 1.02);
            addPart(head, CHAR_GEO.hairBack, matHairDark, 0, 0.025, -0.020, 0.06, 0, 0, 0.95, 1.02, 1.00);
            // Tapered side hair / sideburns framing the front & back of both ears (Robert.jpeg side profile!)
            for (const s of [-1, 1]) {
                addPart(head, CHAR_GEO.hairPixieTuft, matHairDark, s * 0.222, 0.085, 0.045, 0.1, 0, s * -0.15, 0.45, 0.95, 0.78, false);
                addPart(head, CHAR_GEO.hairPixieTuft, matHairDark, s * 0.218, 0.045, -0.085, 0.0, 0, s * -0.12, 0.55, 1.12, 1.05, false);
            }
            // Dense tousled curly clusters fully blanketing crown, upper temples & forehead fringe!
            const curls: [number, number, number, number, number][] = [
                // Lower forehead curly fringe (breaks up hairline naturally!)
                [0.00, 0.185, 0.215, 0.96, 0],
                [-0.080, 0.180, 0.200, 0.95, 2],
                [0.080, 0.180, 0.200, 0.95, 0],
                [-0.152, 0.165, 0.155, 0.92, 1],
                [0.152, 0.165, 0.155, 0.92, 0],
                // Mid-front & temple curls
                [-0.042, 0.245, 0.195, 1.08, 2],
                [0.048, 0.242, 0.195, 1.08, 0],
                [-0.130, 0.225, 0.150, 1.04, 0],
                [0.130, 0.225, 0.150, 1.04, 1],
                [-0.200, 0.185, 0.065, 0.98, 1],
                [0.200, 0.185, 0.065, 0.98, 0],
                // Dense crown blanket (eliminates all gaps on top of head!)
                [0.00, 0.295, 0.125, 1.20, 0],
                [-0.095, 0.285, 0.115, 1.16, 2],
                [0.095, 0.285, 0.115, 1.16, 0],
                [-0.175, 0.252, 0.050, 1.08, 2],
                [0.175, 0.252, 0.050, 1.08, 1],
                [0.00, 0.320, 0.015, 1.28, 2],
                [-0.090, 0.310, 0.010, 1.20, 0],
                [0.090, 0.310, 0.010, 1.20, 1],
                [-0.175, 0.248, -0.045, 1.08, 0],
                [0.175, 0.248, -0.045, 1.08, 2],
                [-0.110, 0.298, -0.065, 1.18, 0],
                [0.110, 0.298, -0.065, 1.18, 1],
                [0.00, 0.312, -0.085, 1.22, 0],
                [-0.200, 0.205, -0.060, 1.02, 1],
                [0.200, 0.205, -0.060, 1.02, 0],
                // Back crown curls
                [0.00, 0.278, -0.150, 1.18, 0],
                [-0.115, 0.248, -0.145, 1.10, 1],
                [0.115, 0.248, -0.145, 1.10, 2],
                [0.00, 0.185, -0.215, 1.10, 1],
                [-0.110, 0.175, -0.195, 1.02, 0],
                [0.110, 0.175, -0.195, 1.02, 1],
            ];
            for (let i = 0; i < curls.length; i++) {
                const [cx, cy, cz, cs, tone] = curls[i];
                const m = tone === 1 ? matHairDark : (tone === 2 ? matHairLight : matHair);
                addPart(head, CHAR_GEO.hairCurl, m, cx, cy, cz, i * 0.7, i * 1.1, i * 0.5, cs, cs * 0.88, cs, false);
            }
            // Faceted curly ringlet arcs along forehead fringe & crown silhouette
            const rings: [number, number, number, number, number, number][] = [
                [-0.06, 0.21, 0.22, 0.4, 0.2, 0.5],
                [0.06, 0.21, 0.22, 0.4, -0.2, -0.5],
                [-0.15, 0.19, 0.15, 0.3, 0.7, 0.4],
                [0.15, 0.19, 0.15, 0.3, -0.7, -0.4],
                [0.00, 0.33, 0.08, -0.2, 0.1, 0.8],
                [-0.10, 0.31, -0.02, -0.3, 0.5, -0.4],
                [0.10, 0.31, -0.02, -0.3, -0.5, 0.4],
                [0.00, 0.29, -0.13, -0.6, 0.2, 0.3],
            ];
            for (let i = 0; i < rings.length; i++) {
                const [rx, ry, rz, ax, ay, az] = rings[i];
                addPart(head, CHAR_GEO.hairCurlRing, i % 2 === 0 ? matHairLight : matHair, rx, ry, rz, ax, ay, az, 1.05, 1.05, 1.05, false);
            }
        } else if (style.hairStyle === 'wavy_long') {
            const matBase = makeMat(style.hair, 0.68, 0.03);
            addPart(head, CHAR_GEO.hairCap, matBase, 0, 0.052, -0.015, -0.22, 0, 0, 0.90, 1.12, 1.04);
            addPart(head, CHAR_GEO.hairBack, matBase, 0, 0.012, -0.015, 0.04, 0, 0, 0.92, 1.14, 1.06);
            for (const side of [-1, 1]) {
                addPart(head, CHAR_GEO.hairCorkscrewM, matHair, side * 0.245, 0.22, 0.105, 0.04, side * 0.4, side * -0.14, 1, 1, 1, false);
                addPart(head, CHAR_GEO.hairCorkscrewL, matHair, side * 0.285, 0.21, 0.035, 0.05, side * 1.5, side * -0.16, 1, 1, 1, false);
                addPart(head, CHAR_GEO.hairCorkscrewL, matHair, side * 0.295, 0.19, -0.055, 0.08, side * 0.9, side * -0.14, 1, 1, 1, false);
                addPart(head, CHAR_GEO.hairCorkscrewL, matHair, side * 0.265, 0.18, -0.155, 0.10, side * 2.2, side * -0.10, 1, 1, 1, false);
                addPart(head, CHAR_GEO.hairCorkscrewL, matHair, side * 0.185, 0.20, -0.245, 0.14, side * 1.1, side * -0.06, 1, 1, 1, false);
            }
            addPart(head, CHAR_GEO.hairCorkscrewL, matHair, 0.0, 0.22, -0.305, 0.16, 0.5, 0, 1, 1, 1, false);
        } else if (style.hairStyle === 'pixie') {
            // Nathalie: unified, continuous faceted chin-length dark espresso-brown BOB starting seamlessly from crown apex!
            const matBobMain = makeMat(0x261d19, 0.62, 0.04);
            const matBobSheen = makeMat(0x362a23, 0.56, 0.05);
            matBobMain.side = THREE.DoubleSide;
            matBobSheen.side = THREE.DoubleSide;

            // Single continuous crown-to-chin sculpted bob shell (full top crown, smooth sides, inward-curved jawline hem!)
            addPart(head, CHAR_GEO.hairNathalieBob, matBobMain, 0, 0, 0, 0, 0, 0, 1.0, 1.0, 1.0, true);
            // Subtle inner dark back-crown fill so zero scalp ever shows from any angle
            addPart(head, CHAR_GEO.hairCap, matBobSheen, 0, 0.036, -0.015, -0.16, 0, 0, 0.91, 1.02, 1.00, false);
        } else if (style.hairStyle === 'bangs') {
            addPart(head, CHAR_GEO.hairBangTuft, matHair, -0.055, 0.175, 0.295, 2.55, 0.15, 0.35, 1.05, 0.85, 0.62);
            addPart(head, CHAR_GEO.hairBangTuft, matHair, 0.015, 0.182, 0.302, 2.50, -0.05, -0.18, 1.12, 0.92, 0.62);
            addPart(head, CHAR_GEO.hairBangTuft, matHair, 0.082, 0.172, 0.288, 2.58, -0.20, -0.42, 0.95, 0.80, 0.60);
            addPart(head, CHAR_GEO.hairBangTuft, matHair, -0.285, 0.085, 0.04, 2.8, 0, 0.18, 0.85, 0.95, 0.85);
            addPart(head, CHAR_GEO.hairBangTuft, matHair, 0.285, 0.085, 0.04, 2.8, 0, -0.18, 0.85, 0.95, 0.85);
        }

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
    }

    if (hooks?.onHead) {
        hooks.onHead(head, mats);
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

    // --- PER-BONE STATIC MESH BATCHING (Slashes character draw calls by ~80% while preserving 100% of animations!) ---
    const articulatedBones: THREE.Object3D[] = [
        hips, torso, head,
        leftArm.shoulder, leftArm.elbow, leftArm.hand,
        rightArm.shoulder, rightArm.elbow, rightArm.hand,
        leftLeg.hip, leftLeg.knee,
        rightLeg.hip, rightLeg.knee,
        weaponMount
    ];
    const boneSet = new Set<THREE.Object3D>(articulatedBones);
    body.updateMatrixWorld(true);
    const invBoneMat = new THREE.Matrix4();
    const relMat = new THREE.Matrix4();

    for (let b = 0; b < articulatedBones.length; b++) {
        const bone = articulatedBones[b];
        if (bone === weaponMount) continue;

        type MergeBucket = { mat: THREE.Material; cast: boolean; receive: boolean; meshes: THREE.Mesh[] };
        const buckets = new Map<string, MergeBucket>();
        const emptySubGroups: THREE.Group[] = [];

        const collect = (node: THREE.Object3D) => {
            for (let i = 0; i < node.children.length; i++) {
                const ch = node.children[i];
                if (boneSet.has(ch)) continue;
                if (ch instanceof THREE.Mesh && ch.geometry && !Array.isArray(ch.material) && !(ch as any).isSkinnedMesh && !ch.name) {
                    const mat = ch.material;
                    const key = `${mat.uuid}_${ch.castShadow ? 1 : 0}_${ch.receiveShadow ? 1 : 0}`;
                    let bucket = buckets.get(key);
                    if (!bucket) {
                        bucket = { mat, cast: ch.castShadow, receive: ch.receiveShadow, meshes: [] };
                        buckets.set(key, bucket);
                    }
                    bucket.meshes.push(ch);
                } else if (ch instanceof THREE.Group && !ch.name && ch.children.length > 0) {
                    collect(ch);
                    emptySubGroups.push(ch);
                }
            }
        };
        collect(bone);

        invBoneMat.copy(bone.matrixWorld).invert();
        buckets.forEach((bucket) => {
            if (bucket.meshes.length < 2) return;
            const geos: THREE.BufferGeometry[] = [];
            for (let i = 0; i < bucket.meshes.length; i++) {
                const m = bucket.meshes[i];
                const g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
                if (!g.attributes.normal) g.computeVertexNormals();
                if (!g.attributes.uv) {
                    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
                }
                if (g.attributes.color) g.deleteAttribute('color');
                relMat.multiplyMatrices(invBoneMat, m.matrixWorld);
                g.applyMatrix4(relMat);
                geos.push(g);
                m.parent?.remove(m);
            }
            const merged = BufferGeometryUtils.mergeGeometries(geos, false);
            for (let i = 0; i < geos.length; i++) geos[i].dispose();
            if (merged) {
                const mergedMesh = new THREE.Mesh(merged, bucket.mat);
                mergedMesh.castShadow = bucket.cast;
                mergedMesh.receiveShadow = bucket.receive;
                bone.add(mergedMesh);
            }
        });

        for (let i = 0; i < emptySubGroups.length; i++) {
            if (emptySubGroups[i].children.length === 0) {
                emptySubGroups[i].parent?.remove(emptySubGroups[i]);
            }
        }
    }

    return { body, rig };
}

const CHARACTER_MODEL_HELPERS: CharacterModelHelpers = {
    CHAR_GEO,
    CHARACTER_STYLES,
    toFaceted,
    makeFacetedMat,
    addPart,
    createSculptedHeadGeometry,
    createTorsoGeometry,
    getHeadSkinTexture,
    getJacketTexture,
    getRibbedKnitTexture,
    buildSculptedFace,
    buildArticulatedHuman,
};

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
            const customBuilt = buildCustomFamilyMember(memberData.id as FamilyMemberID, CHARACTER_MODEL_HELPERS);
            const built = customBuilt ?? buildArticulatedHuman(style, false);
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
