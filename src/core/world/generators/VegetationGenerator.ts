import * as THREE from 'three';
import * as BufferGeometryUtils from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { MATERIALS, getTreeDepthMaterial } from '../../../utils/assets/materials';
import { SectorBuildContext } from '../../../game/session/SectorTypes';
import { SectorBuilder } from '../SectorBuilder';
import { VEGETATION_TYPE } from '../../../content/environment';
import { MaterialType } from '../../../content/environment';
import { GeneratorUtils } from './GeneratorUtils';
import { PhysicsGroup, ColliderType } from '../CollisionResolution';
import { ChunkManager } from '../ChunkManager';

// --- PERFORMANCE SCRATCHPADS (Zero-GC) ---
const _matrix = new THREE.Matrix4();
const _pos = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _scale = new THREE.Vector3();
const _euler = new THREE.Euler();
const _mat = new THREE.Matrix4();
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _axisX = new THREE.Vector3(1, 0, 0);
const PI2 = Math.PI * 2;
type Region = { x: number, z: number, w: number, d: number } | THREE.Vector3[];

// --- TYPES ---
interface TreePrototype {
    trunkGeo: THREE.BufferGeometry;
    leavesGeo?: THREE.BufferGeometry;
    snowGeo?: THREE.BufferGeometry;
    height: number;
    radius: number;
}

// Module-level storage for prototypes
const prototypes: Record<string, TreePrototype> = {};

// Stable enum-value → string-name lookup (avoids Object.keys() GC in hot paths)
const VTYPE_NAME: string[] = ['PINE', 'SPRUCE', 'OAK', 'BIRCH', 'DEAD_TREE', 'GRASS', 'BUSH', 'SUNFLOWER', 'FLOWER', 'WHEAT'];

// --- ZERO-GC CACHES ---
const _createCrossGeo = () => {
    const plane = new THREE.PlaneGeometry(1, 1);
    plane.translate(0, 0.5, 0); // Origin at bottom
    const p1 = plane.clone();
    const p2 = plane.clone().rotateY(Math.PI / 2);
    const p3 = plane.clone().rotateY(Math.PI / 4);
    const p4 = plane.clone().rotateY(-Math.PI / 4);
    const merged = BufferGeometryUtils.mergeGeometries([p1, p2, p3, p4]);

    // Cleanup temporary geometries
    p1.dispose(); p2.dispose(); p3.dispose(); p4.dispose(); plane.dispose();

    return merged ? merged : new THREE.BufferGeometry();
};

const _createGrassTuftGeo = () => {
    const plane = new THREE.PlaneGeometry(0.3, 0.7);
    plane.translate(0, 0.35, 0);
    const p1 = plane.clone();
    const p2 = plane.clone().rotateY(Math.PI / 2);
    const p3 = plane.clone().rotateY(Math.PI / 4);
    const merged = BufferGeometryUtils.mergeGeometries([p1, p2, p3]);
    p1.dispose(); p2.dispose(); p3.dispose(); plane.dispose();
    return merged ? merged : new THREE.BufferGeometry();
};

/**
 * Multi-stalk golden wheat sheaf (7 slender tapered stalks + sculpted grain ears at top).
 * Replaces flat intersecting ribbon planes ("bandpasta") with authentic 3D wheat tufts.
 */
const _createWheatClusterGeo = () => {
    const parts: THREE.BufferGeometry[] = [];
    const stalkCount = 7;
    for (let i = 0; i < stalkCount; i++) {
        const ang = (i / stalkCount) * Math.PI * 2 + (i % 2) * 0.35;
        const rad = i === 0 ? 0.0 : 0.14 + (i % 3) * 0.06;
        const h = 1.05 + (i % 3) * 0.16;
        const lean = i === 0 ? 0.04 : 0.12 + (i % 2) * 0.06;

        // Slender tapered straw stalk
        const stalk = new THREE.CylinderGeometry(0.012, 0.024, h, 4, 1);
        stalk.translate(0, h * 0.5, 0);
        stalk.rotateZ(lean);
        stalk.rotateY(ang);
        stalk.translate(Math.cos(ang) * rad, 0, Math.sin(ang) * rad);
        parts.push(stalk.index ? stalk.toNonIndexed() : stalk);
        if (stalk.index) stalk.dispose();

        // Sculpted wheat grain ear (plump tapered seed head leaning gently at tip)
        const earLen = 0.28 + (i % 2) * 0.06;
        const ear = new THREE.ConeGeometry(0.052, earLen, 5);
        ear.scale(1.0, 1.0, 0.72);
        ear.translate(0, earLen * 0.45, 0);
        ear.rotateZ(lean + 0.16);
        ear.rotateY(ang);
        const tipX = Math.cos(ang) * rad - Math.sin(lean) * h * Math.cos(ang);
        const tipZ = Math.sin(ang) * rad - Math.sin(lean) * h * Math.sin(ang);
        ear.translate(tipX, Math.cos(lean) * h, tipZ);
        parts.push(ear.index ? ear.toNonIndexed() : ear);
        if (ear.index) ear.dispose();
    }
    const merged = BufferGeometryUtils.mergeGeometries(parts, false);
    for (let i = 0; i < parts.length; i++) parts[i].dispose();
    return merged || new THREE.BufferGeometry();
};

/**
 * Authentic sunflower stem with 3 broad leaves and green calyx backing the flower head.
 * Crown attaches strictly at y = 2.05 to match patchSunflowerWindMaterial's crown lock.
 */
const _createSunflowerStemGeo = () => {
    const parts: THREE.BufferGeometry[] = [];
    const stemH = 2.05;
    const stalk = new THREE.CylinderGeometry(0.045, 0.075, stemH, 6, 4);
    stalk.translate(0, stemH * 0.5, 0);
    parts.push(stalk.index ? stalk.toNonIndexed() : stalk);
    if (stalk.index) stalk.dispose();

    // 3 broad alternate leaves along the stalk
    const leafSpecs: Array<[number, number, number]> = [
        [0.65, 0.4, 0.36],
        [1.15, 2.5, 0.34],
        [1.58, 4.4, 0.28]
    ];
    for (let i = 0; i < leafSpecs.length; i++) {
        const [ly, lAng, lSize] = leafSpecs[i];
        const leaf = new THREE.DodecahedronGeometry(lSize, 0);
        leaf.scale(1.25, 0.16, 0.85);
        leaf.rotateZ(-0.28);
        leaf.translate(lSize * 0.85, 0, 0);
        leaf.rotateY(lAng);
        leaf.translate(0, ly, 0);
        parts.push(leaf.index ? leaf.toNonIndexed() : leaf);
        if (leaf.index) leaf.dispose();
    }

    // Green calyx cup directly behind the flower face (tilted slightly forward +Z)
    const calyx = new THREE.ConeGeometry(0.26, 0.22, 8);
    calyx.rotateX(-Math.PI / 2 + 0.32);
    calyx.translate(0, 2.06, -0.04);
    parts.push(calyx.index ? calyx.toNonIndexed() : calyx);
    if (calyx.index) calyx.dispose();

    const merged = BufferGeometryUtils.mergeGeometries(parts, false);
    for (let i = 0; i < parts.length; i++) parts[i].dispose();
    return merged || new THREE.BufferGeometry();
};

/**
 * Radiating double-ring of 14 sculpted yellow sunflower petals around the tilted flower face.
 */
const _createSunflowerPetalsGeo = () => {
    const parts: THREE.BufferGeometry[] = [];
    const tiltMat = new THREE.Matrix4().makeRotationX(0.32);
    const petalCount = 14;
    for (let i = 0; i < petalCount; i++) {
        const ang = (i / petalCount) * Math.PI * 2;
        const isOuter = i % 2 === 0;
        const pLen = isOuter ? 0.34 : 0.28;
        const pW = isOuter ? 0.11 : 0.095;
        const petal = new THREE.ConeGeometry(pW, pLen, 4);
        petal.scale(1.0, 1.0, 0.24);
        // Point radially outward in XY plane
        petal.translate(0, 0.24 + pLen * 0.44, isOuter ? 0.02 : 0.055);
        petal.rotateZ(ang);
        petal.applyMatrix4(tiltMat);
        petal.translate(0, 2.08, 0.06);
        parts.push(petal.index ? petal.toNonIndexed() : petal);
        if (petal.index) petal.dispose();
    }
    const merged = BufferGeometryUtils.mergeGeometries(parts, false);
    for (let i = 0; i < parts.length; i++) parts[i].dispose();
    return merged || new THREE.BufferGeometry();
};

/**
 * Domed dark-brown seed disk sitting snugly inside the sunflower petal ring.
 */
const _createSunflowerCenterGeo = () => {
    const disk = new THREE.CylinderGeometry(0.24, 0.26, 0.12, 10);
    disk.rotateX(Math.PI / 2 + 0.32);
    disk.translate(0, 2.08, 0.09);
    const nonIdx = disk.index ? disk.toNonIndexed() : disk;
    if (disk.index) disk.dispose();
    return nonIdx;
};

let _ploughedSoilMat: THREE.MeshStandardMaterial | null = null;
const _getPloughedSoilMaterial = (): THREE.MeshStandardMaterial => {
    if (_ploughedSoilMat) return _ploughedSoilMat;
    let tex: THREE.CanvasTexture | null = null;
    if (typeof document !== 'undefined') {
        const c = document.createElement('canvas');
        c.width = 256; c.height = 256;
        const ctx = c.getContext('2d');
        if (ctx) {
            ctx.fillStyle = '#3b2c1e';
            ctx.fillRect(0, 0, 256, 256);
            // Straight ploughed soil furrows running along Z (vertical on texture)
            const stripes = 8;
            const sw = 256 / stripes;
            for (let i = 0; i < stripes; i++) {
                const x0 = i * sw;
                const grad = ctx.createLinearGradient(x0, 0, x0 + sw, 0);
                grad.addColorStop(0.0, '#241910');
                grad.addColorStop(0.35, '#4c3826');
                grad.addColorStop(0.55, '#59422d');
                grad.addColorStop(1.0, '#241910');
                ctx.fillStyle = grad;
                ctx.fillRect(x0, 0, sw, 256);
            }
            // Subtle organic soil clods
            let s = 1337;
            const rnd = () => { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; };
            for (let k = 0; k < 420; k++) {
                ctx.fillStyle = rnd() > 0.5 ? 'rgba(20,14,8,0.28)' : 'rgba(115,90,65,0.22)';
                ctx.fillRect(rnd() * 256, rnd() * 256, 2 + rnd() * 4, 2 + rnd() * 5);
            }
            tex = new THREE.CanvasTexture(c);
            tex.wrapS = THREE.RepeatWrapping;
            tex.wrapT = THREE.RepeatWrapping;
            tex.repeat.set(0.18, 0.18);
            tex.colorSpace = THREE.SRGBColorSpace;
        }
    }
    _ploughedSoilMat = new THREE.MeshStandardMaterial({
        map: tex || undefined,
        bumpMap: tex || undefined,
        bumpScale: 0.35,
        color: tex ? 0xffffff : 0x3b2c1e,
        roughness: 0.96,
        metalness: 0.02
    });
    _ploughedSoilMat.userData.isSharedAsset = true;
    return _ploughedSoilMat;
};

const _addPloughedFieldSoil = (ctx: SectorBuildContext, region: Region) => {
    const shape = new THREE.Shape();
    if (Array.isArray(region)) {
        if (region.length < 3) return;
        shape.moveTo(region[0].x, -region[0].z);
        for (let i = 1; i < region.length; i++) {
            shape.lineTo(region[i].x, -region[i].z);
        }
        shape.closePath();
    } else {
        shape.moveTo(region.x, -region.z);
        shape.lineTo(region.x + region.w, -region.z);
        shape.lineTo(region.x + region.w, -(region.z + region.d));
        shape.lineTo(region.x, -(region.z + region.d));
        shape.closePath();
    }
    const geo = new THREE.ShapeGeometry(shape);
    geo.rotateX(-Math.PI / 2);
    const mesh = new THREE.Mesh(geo, _getPloughedSoilMaterial());
    mesh.position.y = 0.035;
    mesh.receiveShadow = true;
    GeneratorUtils.freeze(mesh);
    ctx.scene.add(mesh);
};

const SHARED_GEO = {
    box: new THREE.BoxGeometry(1, 1, 1), // Standard centered box for general props
    hedgeBox: new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0), // Bottom-anchored pivot for wind-sway hedges
    cylinder: new THREE.CylinderGeometry(1, 1, 2, 8),
    plane: new THREE.PlaneGeometry(1, 1),
    grass: _createCrossGeo(),
    grassTuft: _createGrassTuftGeo(),
    wheatCluster: _createWheatClusterGeo(),
    sunflowerStem: _createSunflowerStemGeo(),
    sunflowerHead: _createSunflowerPetalsGeo(),
    sunflowerCenter: _createSunflowerCenterGeo()
};
for (const geo of Object.values(SHARED_GEO)) {
    geo.userData.isSharedAsset = true;
}

// --- HELPERS ---
const safeMerge = (geos: THREE.BufferGeometry[]): THREE.BufferGeometry => {
    if (geos.length === 0) return new THREE.BufferGeometry();
    // Normalize indexed/non-indexed so BoxGeometry + DodecahedronGeometry/IcosahedronGeometry always merge cleanly
    const normalized: THREE.BufferGeometry[] = [];
    for (let i = 0; i < geos.length; i++) {
        const g = geos[i];
        normalized.push(g.index ? g.toNonIndexed() : g);
    }
    const merged = BufferGeometryUtils.mergeGeometries(normalized, false);

    // VINTERDOD OPTIMIZATION: Destroy the individual parts to free up RAM
    for (let i = 0; i < geos.length; i++) {
        if (normalized[i] !== geos[i]) normalized[i].dispose();
        geos[i].dispose();
    }

    if (!merged) return new THREE.BufferGeometry();
    return merged;
};

const bakeGeo = (geo: THREE.BufferGeometry, pos: THREE.Vector3, rot: THREE.Euler, scale: THREE.Vector3) => {
    _quat.setFromEuler(rot);
    _matrix.compose(pos, _quat, scale);
    geo.applyMatrix4(_matrix);
    return geo;
};

// --- PROTOTYPE GENERATORS ---
const generatePinePrototype = (seed: number, hasSnow: boolean = false): TreePrototype => {
    const trunkGeos: THREE.BufferGeometry[] = [];
    const leafGeos: THREE.BufferGeometry[] = [];
    const snowGeos: THREE.BufferGeometry[] = [];

    let currentSeed = seed;
    const rng = () => {
        const x = Math.sin(currentSeed++) * 10000;
        return x - Math.floor(x);
    };

    const trunkH = 4.5 + rng() * 2.0;
    const trunkGeo = new THREE.CylinderGeometry(0.2, 0.45, trunkH, 7);
    trunkGeo.translate(0, trunkH / 2, 0); // Sets pivot to base

    const leanX = (rng() - 0.5) * 0.2;
    const leanZ = (rng() - 0.5) * 0.2;
    _v1.set(0, 0, 0);
    _euler.set(leanX, 0, leanZ);
    _scale.set(1, 1, 1);
    bakeGeo(trunkGeo, _v1, _euler, _scale);
    trunkGeos.push(trunkGeo);

    const layers = 4 + Math.floor(rng() * 3);
    let y = trunkH * 0.7;
    let r = 2.5 + rng() * 1.0;

    for (let i = 0; i < layers; i++) {
        const h = 1.5 + rng() * 1.0;
        const nextR = r * 0.65;

        const cone = new THREE.ConeGeometry(r, h, 7);
        cone.translate(0, h / 2, 0);

        _euler.set((rng() - 0.5) * 0.3 + leanX, 0, (rng() - 0.5) * 0.3 + leanZ);
        _pos.set(0, y, 0);
        _scale.set(1, 1, 1);

        leafGeos.push(bakeGeo(cone, _pos, _euler, _scale));

        if (hasSnow) {
            const snow = new THREE.ConeGeometry(r * 0.9, h * 0.4, 7);
            snow.translate(0, h * 0.3, 0);
            snowGeos.push(bakeGeo(snow, _pos, _euler, _scale));
        }

        y += h * 0.5;
        r = nextR;
    }

    const topH = 2.0;
    const top = new THREE.ConeGeometry(r, topH, 6);
    top.translate(0, topH / 2, 0);
    _v1.set(0, y, 0);
    _euler.set(leanX, 0, leanZ);
    _scale.set(1, 1, 1);
    leafGeos.push(bakeGeo(top, _v1, _euler, _scale));

    return {
        trunkGeo: safeMerge(trunkGeos),
        leavesGeo: safeMerge(leafGeos),
        snowGeo: hasSnow && snowGeos.length > 0 ? safeMerge(snowGeos) : undefined,
        height: y + topH,
        radius: 3.5
    };
};

const generateSprucePrototype = (seed: number, hasSnow: boolean = false): TreePrototype => {
    const trunkGeos: THREE.BufferGeometry[] = [];
    const leafGeos: THREE.BufferGeometry[] = [];
    const snowGeos: THREE.BufferGeometry[] = [];

    let currentSeed = seed;
    const rng = () => {
        const x = Math.sin(currentSeed++) * 10000;
        return x - Math.floor(x);
    };

    const trunkH = 4.0 + rng() * 2.0;
    const trunkGeo = new THREE.CylinderGeometry(0.3, 0.7, trunkH, 7);
    trunkGeo.translate(0, trunkH / 2, 0);

    const leanX = (rng() - 0.5) * 0.1;
    const leanZ = (rng() - 0.5) * 0.1;
    _v1.set(0, 0, 0);
    _euler.set(leanX, 0, leanZ);
    _scale.set(1, 1, 1);
    bakeGeo(trunkGeo, _v1, _euler, _scale);
    trunkGeos.push(trunkGeo);

    const layers = 10 + Math.floor(rng() * 5);
    let y = 0.5;
    let r = 3.5 + rng() * 1.0;

    for (let i = 0; i < layers; i++) {
        const h = 1.0 + rng() * 0.5;
        const nextR = r * 0.85;

        const cone = new THREE.ConeGeometry(r, h, 8);
        cone.translate(0, h / 2, 0);

        _euler.set((rng() - 0.5) * 0.1 + leanX, 0, (rng() - 0.5) * 0.1 + leanZ);
        _pos.set(0, y, 0);
        _scale.set(1, 1, 1);

        leafGeos.push(bakeGeo(cone, _pos, _euler, _scale));

        if (hasSnow) {
            const snow = new THREE.ConeGeometry(r * 0.95, h * 0.4, 8);
            snow.translate(0, h * 0.35, 0);
            snowGeos.push(bakeGeo(snow, _pos, _euler, _scale));
        }

        y += h * 0.55;
        r = nextR;
    }

    const topH = 1.5;
    const top = new THREE.ConeGeometry(r, topH, 6);
    top.translate(0, topH / 2, 0);
    _v1.set(0, y, 0);
    _euler.set(leanX, 0, leanZ);
    _scale.set(1, 1, 1);
    leafGeos.push(bakeGeo(top, _v1, _euler, _scale));

    return {
        trunkGeo: safeMerge(trunkGeos),
        leavesGeo: safeMerge(leafGeos),
        snowGeo: hasSnow && snowGeos.length > 0 ? safeMerge(snowGeos) : undefined,
        height: y + topH,
        radius: 4.5
    };
};

const generateOakPrototype = (seed: number): TreePrototype => {
    const trunkGeos: THREE.BufferGeometry[] = [];
    const leafGeos: THREE.BufferGeometry[] = [];

    let currentSeed = seed;
    const rng = () => {
        const x = Math.sin(currentSeed++) * 10000;
        return x - Math.floor(x);
    };

    const trunkH = 3.2 + rng() * 0.9;
    const leanX = (rng() - 0.5) * 0.12;
    const leanZ = (rng() - 0.5) * 0.12;

    // Flared sturdy oak trunk
    const trunkGeo = new THREE.CylinderGeometry(0.42, 0.78, trunkH, 7);
    trunkGeo.translate(0, trunkH / 2, 0);
    _v1.set(0, 0, 0);
    _euler.set(leanX, 0, leanZ);
    _scale.set(1, 1, 1);
    bakeGeo(trunkGeo, _v1, _euler, _scale);
    trunkGeos.push(trunkGeo);

    // Compute exact trunk top in local space using the same Euler rotation
    const trunkTop = new THREE.Vector3(0, trunkH * 0.88, 0).applyEuler(_euler);

    // Central crown core anchored directly onto the top of the trunk
    const coreCrown = new THREE.IcosahedronGeometry(2.15 + rng() * 0.35, 1);
    coreCrown.scale(1.15, 0.78, 1.15);
    coreCrown.translate(trunkTop.x, trunkTop.y + 1.35, trunkTop.z);
    leafGeos.push(coreCrown);

    // 5 sturdy angled branches radiating from upper trunk with overlapping foliage clusters seated directly on each branch tip
    const numBranches = 5;
    for (let i = 0; i < numBranches; i++) {
        const angle = (i / numBranches) * PI2 + (rng() - 0.5) * 0.45;
        const bLen = 1.9 + rng() * 0.9;
        const bPitch = 0.55 + rng() * 0.32;
        const bStartY = trunkH * (0.68 + rng() * 0.24);
        const bStart = new THREE.Vector3(0, bStartY, 0).applyEuler(_euler);

        const bDir = new THREE.Vector3(
            Math.cos(angle) * Math.sin(bPitch),
            Math.cos(bPitch),
            Math.sin(angle) * Math.sin(bPitch)
        ).normalize();
        const bEnd = bStart.clone().addScaledVector(bDir, bLen);

        const branchGeo = new THREE.CylinderGeometry(0.14, 0.28, bLen, 5);
        const bQuat = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), bDir);
        branchGeo.applyQuaternion(bQuat);
        const bMid = bStart.clone().add(bEnd).multiplyScalar(0.5);
        branchGeo.translate(bMid.x, bMid.y, bMid.z);
        trunkGeos.push(branchGeo);

        // Primary & secondary overlapping leaf clusters attached directly to the branch end
        const cSize = 1.35 + rng() * 0.5;
        const c1 = new THREE.IcosahedronGeometry(cSize, 1);
        c1.scale(1.1, 0.74, 1.1);
        c1.rotateY(rng() * PI2);
        c1.translate(bEnd.x, bEnd.y + 0.35, bEnd.z);
        leafGeos.push(c1);

        const c2 = new THREE.IcosahedronGeometry(cSize * 0.78, 0);
        c2.scale(1.05, 0.72, 1.05);
        c2.translate(
            bEnd.x + Math.cos(angle + 0.5) * 0.7,
            bEnd.y + 0.85,
            bEnd.z + Math.sin(angle + 0.5) * 0.7
        );
        leafGeos.push(c2);
    }

    return {
        trunkGeo: safeMerge(trunkGeos),
        leavesGeo: safeMerge(leafGeos),
        height: trunkH + 3.4,
        radius: 4.2
    };
};

const generateDeadTreePrototype = (seed: number): TreePrototype => {
    const trunkGeos: THREE.BufferGeometry[] = [];
    let currentSeed = seed;
    const rng = () => {
        const x = Math.sin(currentSeed++) * 10000;
        return x - Math.floor(x);
    };

    const trunkH = 3.5 + rng() * 2.5;
    const trunk = new THREE.CylinderGeometry(0.15, 0.35, trunkH, 4);
    trunk.translate(0, trunkH / 2, 0);

    const leanX = (rng() - 0.5) * 0.3;
    const leanZ = (rng() - 0.5) * 0.3;
    _v1.set(0, 0, 0);
    _euler.set(leanX, 0, leanZ);
    _scale.set(1, 1, 1);
    bakeGeo(trunk, _v1, _euler, _scale);
    trunkGeos.push(trunk);

    if (rng() > 0.5) {
        const topH = 0.5 + rng() * 0.5;
        const top = new THREE.ConeGeometry(0.15, topH, 3);
        top.translate(0, topH / 2, 0);

        const tx = trunkH * Math.sin(leanZ);
        const tz = trunkH * Math.sin(leanX);
        _pos.set(tx, trunkH, tz);
        _euler.set((rng() - 0.5) * 1.5, rng() * 3, (rng() - 0.5) * 1.5);
        _scale.set(1, 1, 1);
        bakeGeo(top, _pos, _euler, _scale);
        trunkGeos.push(top);
    }

    const branches = 2 + Math.floor(rng() * 4);
    for (let i = 0; i < branches; i++) {
        const y = 1.0 + rng() * (trunkH - 1.5);
        const len = 0.8 + rng() * 1.2;
        const branch = new THREE.CylinderGeometry(0.02, 0.12, len, 3);
        branch.translate(0, len / 2, 0);

        const rotY = rng() * PI2;
        const rotZ = Math.PI / 3 + rng() * Math.PI / 4;

        const bx = y * Math.sin(leanZ);
        const bz = y * Math.sin(leanX);

        _pos.set(bx, y, bz);
        _euler.set(rng() * 0.5, rotY, rotZ);
        _scale.set(1, 1, 1);
        bakeGeo(branch, _pos, _euler, _scale);
        trunkGeos.push(branch);
    }

    return {
        trunkGeo: safeMerge(trunkGeos),
        height: trunkH + 1.0,
        radius: 2.0
    };
};

const generateBirchPrototype = (seed: number): TreePrototype => {
    const trunkGeos: THREE.BufferGeometry[] = [];
    const leafGeos: THREE.BufferGeometry[] = [];
    let currentSeed = seed;
    const rng = () => {
        const x = Math.sin(currentSeed++) * 10000;
        return x - Math.floor(x);
    };

    const height = 5.4 + rng() * 2.0;
    const trunkRadius = 0.16;
    const leanX = (rng() - 0.5) * 0.12;
    const leanZ = (rng() - 0.5) * 0.12;

    const trunk = new THREE.CylinderGeometry(trunkRadius * 0.45, trunkRadius, height, 6);
    trunk.translate(0, height / 2, 0);
    _v1.set(0, 0, 0);
    _euler.set(leanX, 0, leanZ);
    _scale.set(1, 1, 1);
    bakeGeo(trunk, _v1, _euler, _scale);
    trunkGeos.push(trunk);

    // Exact helper to get a point along the leaned trunk (fixes detached leaves!)
    const trunkPoint = (yFrac: number) => new THREE.Vector3(0, height * yFrac, 0).applyEuler(_euler);

    // Top crown cluster seated directly on the trunk apex
    const apex = trunkPoint(0.95);
    const topLeaf = new THREE.IcosahedronGeometry(1.15 + rng() * 0.25, 1);
    topLeaf.scale(0.95, 1.15, 0.95);
    topLeaf.translate(apex.x, apex.y + 0.4, apex.z);
    leafGeos.push(topLeaf);

    // 6 upward-reaching slender birch branches with foliage clusters anchored directly to each branch
    const numBranches = 6;
    for (let i = 0; i < numBranches; i++) {
        const yFrac = 0.48 + (i / numBranches) * 0.42;
        const bStart = trunkPoint(yFrac);
        const angle = i * 2.39996 + rng() * 0.4; // golden angle spiral
        const bLen = (1.35 - (yFrac - 0.48) * 0.9) + rng() * 0.35;
        const bPitch = 0.42 + rng() * 0.28;

        const bDir = new THREE.Vector3(
            Math.cos(angle) * Math.sin(bPitch),
            Math.cos(bPitch),
            Math.sin(angle) * Math.sin(bPitch)
        ).normalize();
        const bEnd = bStart.clone().addScaledVector(bDir, bLen);

        const branchGeo = new THREE.CylinderGeometry(0.035, 0.075, bLen, 4);
        const bQuat = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), bDir);
        branchGeo.applyQuaternion(bQuat);
        const bMid = bStart.clone().add(bEnd).multiplyScalar(0.5);
        branchGeo.translate(bMid.x, bMid.y, bMid.z);
        trunkGeos.push(branchGeo);

        // Airy overlapping birch leaf clusters directly on branch end & mid-upper trunk
        const cSize = 0.85 + rng() * 0.35;
        const c1 = new THREE.IcosahedronGeometry(cSize, 0);
        c1.scale(1.05, 0.85, 1.05);
        c1.rotateY(rng() * PI2);
        c1.translate(bEnd.x, bEnd.y + 0.15, bEnd.z);
        leafGeos.push(c1);
    }

    return {
        trunkGeo: safeMerge(trunkGeos),
        leavesGeo: safeMerge(leafGeos),
        height: height + 1.2,
        radius: 2.4
    };
};

// --- PRIVATE FILL HELPERS ---

const _getBounds = (region: Region) => {
    if (Array.isArray(region)) {
        let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
        for (let i = 0; i < region.length; i++) {
            const p = region[i];
            if (p.x < minX) minX = p.x; if (p.x > maxX) maxX = p.x;
            if (p.z < minZ) minZ = p.z; if (p.z > maxZ) maxZ = p.z;
        }
        return { x: minX, z: minZ, w: maxX - minX, d: maxZ - minZ };
    }
    return region;
};

const _placeTrees = async (ctx: SectorBuildContext, region: Region, spacing: number, types: VEGETATION_TYPE[], excludeArea?: THREE.Vector3[]) => {
    const bounds = _getBounds(region);
    const count = Math.floor((bounds.w * bounds.d) / (spacing * spacing));
    const matrixBuckets: Record<string, THREE.Matrix4[]> = {};
    const rand = () => Math.random();
    const isPolygon = Array.isArray(region);

    let startTime = performance.now();

    for (let i = 0; i < count; i++) {
        if (performance.now() - startTime > 12) {
            if (ctx.yield) await ctx.yield();
            startTime = performance.now();
        }

        const x = bounds.x + rand() * bounds.w;
        const z = bounds.z + rand() * bounds.d;

        if (isPolygon && !GeneratorUtils.isPointInPolygon(x, z, region as THREE.Vector3[])) continue;
        if (excludeArea && GeneratorUtils.isPointInPolygon(x, z, excludeArea)) continue;

        const scale = 0.8 + rand() * 0.6;
        const leanX = (rand() - 0.5) * 0.1, leanZ = (rand() - 0.5) * 0.1;
        _pos.set(x, 0, z);
        _euler.set(leanX, rand() * PI2, leanZ);
        _quat.setFromEuler(_euler);
        _scale.setScalar(scale);
        _mat.compose(_pos, _quat, _scale);

        const mat = _mat.clone(); // Required for delayed instancing bucket sorting

        const selectedType = types.length === 1 ? types[0] : types[Math.floor(rand() * types.length)];
        const variant = i % 3;
        const key = `${VTYPE_NAME[selectedType]}_${variant}`;

        if (!matrixBuckets[key]) matrixBuckets[key] = [];
        matrixBuckets[key].push(mat);

        _v1.set(x, 0, z);
        _quat.set(0, 0, 0, 1);
        SectorBuilder.addObstacle(ctx, {
            position: _v1.clone(),
            quaternion: _quat.clone(),
            collider: { type: ColliderType.SPHERE, radius: 0.5 * scale },
            id: `tree_fill_${i}`,
            materialId: MaterialType.WOOD
        });

        // Register tree as vegetation for rustle sounds (radius based on scale)
        ctx.engine?.systems.worldStreamer?.registerVegetation(x, z, 2.5 * scale, MaterialType.PLANT);
    }

    for (const key in matrixBuckets) {
        VegetationGenerator.addInstancedTrees(ctx, key, matrixBuckets[key]);
    }
};

const _placeGroundCover = async (
    ctx: SectorBuildContext,
    region: Region,
    density: number,
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    tallScale: boolean,
    excludeArea?: THREE.Vector3[]
) => {
    const bounds = _getBounds(region);
    const count = Math.floor(bounds.w * bounds.d * density);
    if (count <= 0) return;

    const chunkBuckets = new Map<number, { pos: THREE.Vector3, mat: THREE.Matrix4 }[]>();
    const rand = () => Math.random();
    const isPolygon = Array.isArray(region);
    let startTime = performance.now();

    for (let i = 0; i < count; i++) {
        if (performance.now() - startTime > 12) {
            if (ctx.yield) await ctx.yield();
            startTime = performance.now();
        }

        const x = bounds.x + rand() * bounds.w;
        const z = bounds.z + rand() * bounds.d;
        if (isPolygon && !GeneratorUtils.isPointInPolygon(x, z, region as THREE.Vector3[])) continue;
        if (excludeArea && GeneratorUtils.isPointInPolygon(x, z, excludeArea)) continue;

        const p = new THREE.Vector3(x, 0, z);
        _pos.copy(p);
        _euler.set(0, rand() * PI2, 0);
        _quat.setFromEuler(_euler);
        if (tallScale) {
            _scale.set(1, 1.5 + rand() * 1.5, 1);
        } else {
            _scale.setScalar(0.7 + rand() * 0.6);
        }
        _mat.compose(_pos, _quat, _scale);

        const ix = ChunkManager.getCoordIndex(x);
        const iz = ChunkManager.getCoordIndex(z);
        const key = ChunkManager.getSmiKey(ix, iz);

        let bucket = chunkBuckets.get(key);
        if (!bucket) {
            bucket = [];
            chunkBuckets.set(key, bucket);
        }
        bucket.push({ pos: p, mat: _mat.clone() });

        ctx.engine?.systems.worldStreamer?.registerVegetation(x, z, 1.2, MaterialType.PLANT);
    }

    // Create instanced mesh per chunk
    for (const [key, bucket] of chunkBuckets) {
        const ix = key >> 8;
        const iz = key & 0xFF;

        const mesh = new THREE.InstancedMesh(geo, mat, bucket.length);
        mesh.frustumCulled = true; // Restored culling!
        mesh.receiveShadow = true;

        for (let i = 0; i < bucket.length; i++) {
            mesh.setMatrixAt(i, bucket[i].mat);
        }

        mesh.instanceMatrix.needsUpdate = true;
        GeneratorUtils.freeze(mesh);
        ChunkManager.registerMesh(ix, iz, mesh);
    }
};

const _placeWheatField = async (ctx: SectorBuildContext, region: Region, density: number, excludeArea?: THREE.Vector3[]) => {
    const bounds = _getBounds(region);
    if (bounds.w <= 0 || bounds.d <= 0) return;

    // Lay ploughed dark soil bed with straight furrows underneath the crop rows
    _addPloughedFieldSoil(ctx, region);

    const chunkBuckets = new Map<number, THREE.Matrix4[]>();
    const rand = () => Math.random();
    const isPolygon = Array.isArray(region);
    let startTime = performance.now();

    // Plant in neat straight agricultural rows (furrow spacing ~1.45m, cluster spacing along row ~0.95m)
    const rowSpacing = Math.max(1.15, Math.min(1.8, 1.45 / Math.sqrt(Math.max(0.25, density) / 0.4)));
    const stalkSpacing = 0.92;

    for (let x = bounds.x + 0.6; x < bounds.x + bounds.w - 0.4; x += rowSpacing) {
        if (performance.now() - startTime > 12) {
            if (ctx.yield) await ctx.yield();
            startTime = performance.now();
        }
        for (let z = bounds.z + 0.5; z < bounds.z + bounds.d - 0.4; z += stalkSpacing) {
            const jx = x + (rand() - 0.5) * 0.24;
            const jz = z + (rand() - 0.5) * 0.28;
            if (isPolygon && !GeneratorUtils.isPointInPolygon(jx, jz, region as THREE.Vector3[])) continue;
            if (excludeArea && GeneratorUtils.isPointInPolygon(jx, jz, excludeArea)) continue;

            _pos.set(jx, 0.03, jz);
            _euler.set(0, rand() * PI2, 0);
            _quat.setFromEuler(_euler);
            const sXZ = 0.9 + rand() * 0.32;
            const sY = 0.88 + rand() * 0.28;
            _scale.set(sXZ, sY, sXZ);
            _mat.compose(_pos, _quat, _scale);

            const ix = ChunkManager.getCoordIndex(jx);
            const iz = ChunkManager.getCoordIndex(jz);
            const key = ChunkManager.getSmiKey(ix, iz);

            let bucket = chunkBuckets.get(key);
            if (!bucket) {
                bucket = [];
                chunkBuckets.set(key, bucket);
            }
            bucket.push(_mat.clone());

            ctx.engine?.systems.worldStreamer?.registerVegetation(jx, jz, 1.0, MaterialType.PLANT);
        }
    }

    for (const [key, matrices] of chunkBuckets) {
        const ix = key >> 8;
        const iz = key & 0xFF;

        const mesh = new THREE.InstancedMesh(SHARED_GEO.wheatCluster, MATERIALS.wheat, matrices.length);
        mesh.frustumCulled = true;
        mesh.receiveShadow = true;

        for (let i = 0; i < matrices.length; i++) {
            mesh.setMatrixAt(i, matrices[i]);
        }

        mesh.userData.windAffected = true;
        mesh.instanceMatrix.needsUpdate = true;
        GeneratorUtils.freeze(mesh);
        ChunkManager.registerMesh(ix, iz, mesh);
    }
};

const _placeSunflowers = async (ctx: SectorBuildContext, region: Region, density: number, excludeArea?: THREE.Vector3[]) => {
    const bounds = _getBounds(region);
    if (bounds.w <= 0 || bounds.d <= 0) return;

    // Lay ploughed dark soil bed underneath the sunflower rows
    _addPloughedFieldSoil(ctx, region);

    const chunkBuckets = new Map<number, THREE.Matrix4[]>();
    const rand = () => Math.random();
    const isPolygon = Array.isArray(region);
    let startTime = performance.now();

    // Straight agricultural rows (row spacing ~1.85m, plant spacing ~1.45m); all flowers face roughly South-East toward the sun
    const rowSpacing = Math.max(1.5, Math.min(2.3, 1.85 / Math.sqrt(Math.max(0.25, density) / 0.4)));
    const plantSpacing = 1.45;
    const sunYaw = 0.45;

    for (let x = bounds.x + 0.8; x < bounds.x + bounds.w - 0.6; x += rowSpacing) {
        if (performance.now() - startTime > 12) {
            if (ctx.yield) await ctx.yield();
            startTime = performance.now();
        }
        for (let z = bounds.z + 0.8; z < bounds.z + bounds.d - 0.6; z += plantSpacing) {
            const jx = x + (rand() - 0.5) * 0.26;
            const jz = z + (rand() - 0.5) * 0.26;
            if (isPolygon && !GeneratorUtils.isPointInPolygon(jx, jz, region as THREE.Vector3[])) continue;
            if (excludeArea && GeneratorUtils.isPointInPolygon(jx, jz, excludeArea)) continue;

            _pos.set(jx, 0.03, jz);
            _euler.set(0, sunYaw + (rand() - 0.5) * 0.45, 0);
            _quat.setFromEuler(_euler);
            const s = 0.86 + rand() * 0.26;
            _scale.setScalar(s);
            _mat.compose(_pos, _quat, _scale);

            const ix = ChunkManager.getCoordIndex(jx);
            const iz = ChunkManager.getCoordIndex(jz);
            const key = ChunkManager.getSmiKey(ix, iz);

            let bucket = chunkBuckets.get(key);
            if (!bucket) {
                bucket = [];
                chunkBuckets.set(key, bucket);
            }
            bucket.push(_mat.clone());

            ctx.engine?.systems.worldStreamer?.registerVegetation(jx, jz, 1.35, MaterialType.PLANT);
        }
    }

    for (const [key, matrices] of chunkBuckets) {
        const ix = key >> 8;
        const iz = key & 0xFF;

        const sStem = new THREE.InstancedMesh(SHARED_GEO.sunflowerStem, MATERIALS.sunflowerStem, matrices.length);
        const sHead = new THREE.InstancedMesh(SHARED_GEO.sunflowerHead, MATERIALS.sunflowerHead, matrices.length);
        const sCent = new THREE.InstancedMesh(SHARED_GEO.sunflowerCenter, MATERIALS.sunflowerCenter, matrices.length);

        sStem.frustumCulled = true;
        sHead.frustumCulled = true;
        sCent.frustumCulled = true;

        for (let i = 0; i < matrices.length; i++) {
            sStem.setMatrixAt(i, matrices[i]);
            sHead.setMatrixAt(i, matrices[i]);
            sCent.setMatrixAt(i, matrices[i]);
        }

        for (const m of [sStem, sHead, sCent]) {
            m.userData.windAffected = true;
            m.instanceMatrix.needsUpdate = true;
            GeneratorUtils.freeze(m);
            ChunkManager.registerMesh(ix, iz, m);
        }
    }
};

export const VegetationGenerator = {

    initNaturePrototypes: async (yieldToMain?: () => Promise<void>) => {
        const VARIANTS = 3;
        // SSoT Mapping: Ensure prototypes are keyed via the authoritative VTYPE_NAME array
        // to prevent mismatches between generation and placement (e.g. SPRUCE_1).
        const types = [
            VEGETATION_TYPE.PINE,
            VEGETATION_TYPE.SPRUCE,
            VEGETATION_TYPE.OAK,
            VEGETATION_TYPE.BIRCH,
            VEGETATION_TYPE.DEAD_TREE
        ];

        for (let i = 0; i < VARIANTS; i++) {
            for (let t = 0; t < types.length; t++) {
                const type = types[t];
                const name = VTYPE_NAME[type];
                const key = `${name}_${i}`;

                if (!prototypes[key]) {
                    let p: TreePrototype | undefined;
                    if (type === VEGETATION_TYPE.PINE) p = generatePinePrototype(i);
                    else if (type === VEGETATION_TYPE.SPRUCE) p = generateSprucePrototype(i);
                    else if (type === VEGETATION_TYPE.OAK) p = generateOakPrototype(i);
                    else if (type === VEGETATION_TYPE.BIRCH) p = generateBirchPrototype(i);
                    else if (type === VEGETATION_TYPE.DEAD_TREE) p = generateDeadTreePrototype(i);
                    if (p) {
                        p.trunkGeo.userData.isSharedAsset = true;
                        if (p.leavesGeo) p.leavesGeo.userData.isSharedAsset = true;
                        if (p.snowGeo) p.snowGeo.userData.isSharedAsset = true;
                        prototypes[key] = p;
                    }
                }
            }
            if (yieldToMain) await yieldToMain();
        }
    },

    initNaturePrototypesSync: () => {
        const VARIANTS = 3;
        const types = [
            VEGETATION_TYPE.PINE,
            VEGETATION_TYPE.SPRUCE,
            VEGETATION_TYPE.OAK,
            VEGETATION_TYPE.BIRCH,
            VEGETATION_TYPE.DEAD_TREE
        ];

        for (let i = 0; i < VARIANTS; i++) {
            for (let t = 0; t < types.length; t++) {
                const type = types[t];
                const name = VTYPE_NAME[type];
                const key = `${name}_${i}`;

                if (!prototypes[key]) {
                    let p: TreePrototype | undefined;
                    if (type === VEGETATION_TYPE.PINE) p = generatePinePrototype(i);
                    else if (type === VEGETATION_TYPE.SPRUCE) p = generateSprucePrototype(i);
                    else if (type === VEGETATION_TYPE.OAK) p = generateOakPrototype(i);
                    else if (type === VEGETATION_TYPE.BIRCH) p = generateBirchPrototype(i);
                    else if (type === VEGETATION_TYPE.DEAD_TREE) p = generateDeadTreePrototype(i);
                    if (p) {
                        p.trunkGeo.userData.isSharedAsset = true;
                        if (p.leavesGeo) p.leavesGeo.userData.isSharedAsset = true;
                        if (p.snowGeo) p.snowGeo.userData.isSharedAsset = true;
                        prototypes[key] = p;
                    }
                }
            }
        }
    },

    createHedge: (length: number = 2.0, height: number = 1.2, thickness: number = 0.8) => {
        const geometries = [];

        // Use the shifted hedgeBox to ensure position.y=0 is the base for the wind shader.
        const mainGeo = SHARED_GEO.hedgeBox.clone();
        _matrix.makeScale(thickness, height, length);
        mainGeo.applyMatrix4(_matrix);
        geometries.push(mainGeo);

        const rand = () => Math.random();
        for (let i = 0; i < 5; i++) {
            const leafGeo = SHARED_GEO.box.clone();
            _matrix.makeScale(thickness * 1.1, height * 0.2, length * 0.2);
            _matrix.setPosition(
                (rand() - 0.5) * 0.1,
                rand() * height,
                (rand() - 0.5) * length
            );
            leafGeo.applyMatrix4(_matrix);
            geometries.push(leafGeo);
        }

        const merged = BufferGeometryUtils.mergeGeometries(geometries);
        const mesh = new THREE.Mesh(merged || new THREE.BufferGeometry(), MATERIALS.hedge);
        mesh.castShadow = true;

        GeneratorUtils.freeze(mesh);

        for (let i = 0; i < geometries.length; i++) geometries[i].dispose();

        return mesh;
    },

    createHedgePath: async (ctx: SectorBuildContext, points: THREE.Vector3[], height: number = 4, thickness: number = 1.5) => {
        if (points.length < 2) return;

        let startTime = performance.now();

        for (let i = 0; i < points.length - 1; i++) {
            if (performance.now() - startTime > 12) {
                if (ctx.yield) await ctx.yield();
                startTime = performance.now();
            }

            const p1 = points[i];
            const p2 = points[i + 1];
            const dist = p1.distanceTo(p2);

            _v1.lerpVectors(p1, p2, 0.5);
            _v2.subVectors(p2, p1).normalize();
            _quat.setFromUnitVectors(_axisX, _v2);

            // Organic sculpted leafy hedge segment (rounded foliage clusters merged into 1 draw call!)
            const hGeos: THREE.BufferGeometry[] = [];
            const coreGeo = new THREE.BoxGeometry(dist, height * 0.72, thickness * 0.82);
            coreGeo.translate(0, height * 0.36, 0);
            hGeos.push(coreGeo);

            const clusterStep = Math.max(0.9, thickness * 0.75);
            const numClusters = Math.max(2, Math.ceil(dist / clusterStep));
            for (let c = 0; c <= numClusters; c++) {
                const frac = (c / numClusters) - 0.5;
                const cx = frac * dist;
                const jitter = Math.sin(i * 13.7 + c * 4.3);
                const jitter2 = Math.cos(i * 7.1 + c * 6.9);

                // Rounded upper foliage mound
                const topBlob = new THREE.DodecahedronGeometry(thickness * 0.58 * (0.92 + jitter * 0.12), 0);
                topBlob.scale(1.15, (height * 0.48) / (thickness * 0.58), 1.05);
                topBlob.rotateY(jitter * 1.4);
                topBlob.translate(cx, height * 0.68 + jitter2 * 0.12, jitter * 0.12);
                hGeos.push(topBlob);

                // Mid-side leafy fullness
                const sideBlob = new THREE.DodecahedronGeometry(thickness * 0.48, 0);
                sideBlob.scale(1.1, 1.15, 1.15);
                sideBlob.translate(cx + jitter * 0.2, height * 0.36, jitter2 * thickness * 0.22);
                hGeos.push(sideBlob);
            }

            const mergedHedge = safeMerge(hGeos);
            const hedge = new THREE.Mesh(mergedHedge, MATERIALS.hedge);
            hedge.position.copy(_v1);
            hedge.quaternion.copy(_quat);
            hedge.castShadow = true;
            hedge.receiveShadow = true;
            GeneratorUtils.freeze(hedge);
            ctx.scene.add(hedge);

            _pos.copy(_v1).setY(_v1.y + height / 2);
            _scale.set(dist, height, thickness);

            SectorBuilder.addObstacle(ctx, {
                position: _pos.clone(),
                quaternion: _quat.clone(),
                collider: { type: ColliderType.BOX, size: _scale.clone() },
                physicsGroup: PhysicsGroup.WALL,
                materialId: MaterialType.WOOD
            });
        }
    },

    createStoneWall: (length: number = 2.0, height: number = 1.2, thickness: number = 0.8) => {
        const wall = new THREE.Mesh(SHARED_GEO.box, MATERIALS.stone);
        wall.scale.set(length, height, thickness);
        wall.position.y += height / 2;
        wall.castShadow = true;
        GeneratorUtils.freeze(wall);
        return wall;
    },

    createStoneWallPath: async (ctx: SectorBuildContext, points: THREE.Vector3[], height: number = 1.5, thickness: number = 0.8) => {
        if (points.length < 2) return;

        // First calculate total stone count across all segments so the entire rustic Swedish dry-stone wall ("kallmur")
        // renders in ONE single InstancedMesh draw call!
        const courses = Math.max(2, Math.round(height / 0.52));
        const stoneSpacing = 0.88;
        const rowsAcross = thickness >= 1.2 ? 2 : 1;
        let totalStones = 0;

        for (let i = 0; i < points.length - 1; i++) {
            const dist = points[i].distanceTo(points[i + 1]);
            const along = Math.max(1, Math.ceil(dist / stoneSpacing));
            totalStones += along * courses * rowsAcross;
        }

        // Single faceted granite boulder geometry + instanced stone material (vertex/instance colors)
        const stoneGeo = new THREE.DodecahedronGeometry(0.56, 0).toNonIndexed();
        stoneGeo.computeVertexNormals();
        const stoneMat = new THREE.MeshStandardMaterial({
            color: 0xffffff,
            roughness: 0.94,
            metalness: 0.04,
            flatShading: true
        });
        const inst = new THREE.InstancedMesh(stoneGeo, stoneMat, totalStones);
        inst.castShadow = true;
        inst.receiveShadow = true;

        const stonePalette = [0x7c8085, 0x676b70, 0x8e9296, 0x5c6166, 0x72786e, 0x84827d];
        const tmpColor = new THREE.Color();
        const dir = new THREE.Vector3();
        const right = new THREE.Vector3();
        const up = new THREE.Vector3(0, 1, 0);
        const stoneEuler = new THREE.Euler();
        const qStone = new THREE.Quaternion();
        let seed = 9187;
        const rng = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };

        let idx = 0;
        let startTime = performance.now();

        for (let i = 0; i < points.length - 1; i++) {
            if (performance.now() - startTime > 12) {
                if (ctx.yield) await ctx.yield();
                startTime = performance.now();
            }

            const p1 = points[i];
            const p2 = points[i + 1];
            const dist = p1.distanceTo(p2);

            dir.subVectors(p2, p1).normalize();
            right.crossVectors(up, dir).normalize();
            _v1.lerpVectors(p1, p2, 0.5);
            _quat.setFromUnitVectors(_axisX, dir);

            const along = Math.max(1, Math.ceil(dist / stoneSpacing));
            const stepLen = dist / along;
            const courseH = height / courses;

            for (let c = 0; c < courses; c++) {
                // Slightly narrower top course like a real tapered Swedish dry-stone wall
                const taper = 1.0 - (c / Math.max(1, courses - 1)) * 0.16;
                const stagger = (c % 2) * 0.5;
                for (let r = 0; r < rowsAcross; r++) {
                    const rowOff = rowsAcross === 1 ? 0 : (r === 0 ? -thickness * 0.23 : thickness * 0.23) * taper;
                    for (let s = 0; s < along; s++) {
                        if (idx >= totalStones) break;
                        const alongDist = Math.min(dist, Math.max(0, (s + 0.5 + (stagger - 0.25) * 0.5) * stepLen));
                        const jitterAlong = (rng() - 0.5) * 0.16;
                        const jitterSide = (rng() - 0.5) * 0.12;
                        const jitterY = (rng() - 0.5) * 0.08;

                        _pos.copy(p1)
                            .addScaledVector(dir, alongDist + jitterAlong)
                            .addScaledVector(right, rowOff + jitterSide);
                        _pos.y = p1.y + (c + 0.45) * courseH + jitterY;

                        const sx = (0.78 + rng() * 0.42) * (stepLen / 0.9);
                        const sy = (0.58 + rng() * 0.28) * (courseH / 0.55);
                        const sz = (0.68 + rng() * 0.34) * (thickness / (rowsAcross * 0.85)) * taper;
                        _scale.set(sx, sy, sz);

                        stoneEuler.set((rng() - 0.5) * 0.35, Math.atan2(dir.x, dir.z) + (rng() - 0.5) * 0.5, (rng() - 0.5) * 0.28);
                        qStone.setFromEuler(stoneEuler);
                        _matrix.compose(_pos, qStone, _scale);
                        inst.setMatrixAt(idx, _matrix);

                        tmpColor.setHex(stonePalette[Math.floor(rng() * stonePalette.length)]);
                        // Slightly brighter top stones for subtle snow/frost dusting feel
                        if (c === courses - 1) tmpColor.offsetHSL(0, 0, 0.06);
                        inst.setColorAt(idx, tmpColor);
                        idx++;
                    }
                }
            }

            _pos.copy(_v1).setY(_v1.y + height / 2);
            _scale.set(dist, height, thickness);
            SectorBuilder.addObstacle(ctx, {
                position: _pos.clone(),
                quaternion: _quat.clone(),
                collider: { type: ColliderType.BOX, size: _scale.clone() },
                physicsGroup: PhysicsGroup.WALL,
                materialId: MaterialType.STONE
            });
        }

        inst.count = idx;
        inst.instanceMatrix.needsUpdate = true;
        if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
        GeneratorUtils.freeze(inst);
        ctx.scene.add(inst);
    },

    createTree: (type: VEGETATION_TYPE = VEGETATION_TYPE.PINE, scale: number = 1.0, variant: number = 0): THREE.Group => {
        const group = new THREE.Group();
        const typeName = VTYPE_NAME[type] || 'PINE';
        const key = `${typeName}_${variant % 3}`;
        
        let proto = prototypes[key];
        if (!proto) {
            VegetationGenerator.initNaturePrototypesSync();
            proto = prototypes[key] || prototypes[`${typeName}_0`] || prototypes['PINE_0'];
        }

        if (!proto) return group;

        let trunkMat = MATERIALS.treeTrunk;
        if (type === VEGETATION_TYPE.OAK) trunkMat = MATERIALS.treeTrunkOak;
        else if (type === VEGETATION_TYPE.BIRCH) trunkMat = MATERIALS.treeTrunkBirch;
        else if (type === VEGETATION_TYPE.DEAD_TREE) trunkMat = MATERIALS.deadWood;

        const trunk = new THREE.Mesh(proto.trunkGeo, trunkMat);
        trunk.castShadow = true; trunk.receiveShadow = true;
        group.add(trunk);

        if (proto.leavesGeo) {
            let mat = MATERIALS.treeFirNeedles;
            if (type === VEGETATION_TYPE.OAK) mat = MATERIALS.treeLeavesOak;
            else if (type === VEGETATION_TYPE.BIRCH) mat = MATERIALS.treeLeavesBirch;

            const leaves = new THREE.Mesh(proto.leavesGeo, mat);
            leaves.castShadow = true; leaves.receiveShadow = true;
            leaves.customDepthMaterial = getTreeDepthMaterial(mat);
            group.add(leaves);
        }

        if (proto.snowGeo) {
            const snow = new THREE.Mesh(proto.snowGeo, MATERIALS.snow);
            // Underlying leavesGeo already casts the exact same canopy shadow — skip duplicate shadow draw!
            snow.castShadow = false;
            group.add(snow);
        }

        group.scale.setScalar(scale);
        GeneratorUtils.freeze(group);

        return group;
    },

    addInstancedTrees: (ctx: SectorBuildContext | { scene: THREE.Scene, uniqueMeshes?: any[] }, typeKey: string, matrices: THREE.Matrix4[], materialOverride?: THREE.Material, includeSnow: boolean = true) => {
        if (matrices.length === 0) return;

        let proto = prototypes[typeKey];
        if (!proto) {
            VegetationGenerator.initNaturePrototypesSync();
            proto = prototypes[typeKey];
        }

        if (!proto) {
            const baseType = typeKey.split('_')[0];
            const fallbackKey = `${baseType}_0`;
            proto = prototypes[fallbackKey] || prototypes['PINE_0'];
        }

        if (!proto) {
            console.warn(`[VegetationGenerator] Missing tree prototype for key: ${typeKey} and fallbacks. Forest will not render.`);
            return;
        }

        let baseType = typeKey.split('_')[0];
        if (typeKey.startsWith('DEAD_TREE')) baseType = 'DEAD_TREE';

        let trunkMat = materialOverride || MATERIALS.treeTrunk;
        let leavesMat = materialOverride || MATERIALS.treeFirNeedles;

        if (!materialOverride) {
            if (baseType === 'OAK') { trunkMat = MATERIALS.treeTrunkOak; leavesMat = MATERIALS.treeLeavesOak; }
            else if (baseType === 'BIRCH') { trunkMat = MATERIALS.treeTrunkBirch; leavesMat = MATERIALS.treeLeavesBirch; }
            else if (baseType === 'DEAD_TREE') { trunkMat = MATERIALS.deadWood; }
        }

        // Group matrices by chunk
        const chunkBuckets = new Map<number, THREE.Matrix4[]>();
        for (let i = 0; i < matrices.length; i++) {
            const m = matrices[i];
            _v1.setFromMatrixPosition(m);
            const ix = ChunkManager.getCoordIndex(_v1.x);
            const iz = ChunkManager.getCoordIndex(_v1.z);
            const key = ChunkManager.getSmiKey(ix, iz);

            let bucket = chunkBuckets.get(key);
            if (!bucket) {
                bucket = [];
                chunkBuckets.set(key, bucket);
            }
            bucket.push(m);
        }

        for (const [key, chunkMatrices] of chunkBuckets) {
            const ix = key >> 8;
            const iz = key & 0xFF;

            const trunkMesh = new THREE.InstancedMesh(proto.trunkGeo, trunkMat, chunkMatrices.length);
            trunkMesh.frustumCulled = true; // Restored culling!
            trunkMesh.castShadow = !materialOverride;
            trunkMesh.receiveShadow = !materialOverride;
            trunkMesh.userData.windAffected = true;
            GeneratorUtils.freeze(trunkMesh);

            let leavesMesh: THREE.InstancedMesh | undefined;
            if (proto.leavesGeo) {
                leavesMesh = new THREE.InstancedMesh(proto.leavesGeo, leavesMat, chunkMatrices.length);
                leavesMesh.frustumCulled = true; // Restored culling!
                leavesMesh.castShadow = !materialOverride;
                leavesMesh.receiveShadow = !materialOverride;
                leavesMesh.userData.windAffected = true;
                GeneratorUtils.freeze(leavesMesh);

                if (!materialOverride) {
                    leavesMesh.customDepthMaterial = getTreeDepthMaterial(leavesMat);
                }
            }

            let snowMesh: THREE.InstancedMesh | undefined;
            if (proto.snowGeo && !materialOverride && includeSnow) {
                snowMesh = new THREE.InstancedMesh(proto.snowGeo, MATERIALS.snow, chunkMatrices.length);
                snowMesh.frustumCulled = true;
                // Underlying leavesMesh already casts the exact same canopy shadow — skip duplicate shadow draw!
                snowMesh.castShadow = false;
                snowMesh.userData.windAffected = true;
                GeneratorUtils.freeze(snowMesh);
            }

            for (let i = 0; i < chunkMatrices.length; i++) {
                trunkMesh.setMatrixAt(i, chunkMatrices[i]);
                if (leavesMesh) leavesMesh.setMatrixAt(i, chunkMatrices[i]);
                if (snowMesh) snowMesh.setMatrixAt(i, chunkMatrices[i]);
            }

            trunkMesh.instanceMatrix.needsUpdate = true;
            if (leavesMesh) leavesMesh.instanceMatrix.needsUpdate = true;
            if (snowMesh) snowMesh.instanceMatrix.needsUpdate = true;

            ChunkManager.registerMesh(ix, iz, trunkMesh);
            if (leavesMesh) ChunkManager.registerMesh(ix, iz, leavesMesh);
            if (snowMesh) ChunkManager.registerMesh(ix, iz, snowMesh);
        }
    },

    fillArea: async (
        ctx: SectorBuildContext,
        type: VEGETATION_TYPE | VEGETATION_TYPE[],
        region: THREE.Vector3[] | { x: number, z: number, w: number, d: number },
        density: number = 1.0,
        excludeArea?: THREE.Vector3[]
    ) => {
        const types = Array.isArray(type) ? type : [type];
        const firstType = types[0];

        const isTree = firstType === VEGETATION_TYPE.PINE
            || firstType === VEGETATION_TYPE.SPRUCE
            || firstType === VEGETATION_TYPE.OAK
            || firstType === VEGETATION_TYPE.BIRCH
            || firstType === VEGETATION_TYPE.DEAD_TREE;

        if (isTree) {
            await _placeTrees(ctx, region, density, types, excludeArea);
            return;
        }

        switch (firstType) {
            case VEGETATION_TYPE.WHEAT: await _placeWheatField(ctx, region, density, excludeArea); break;
            case VEGETATION_TYPE.GRASS: await _placeGroundCover(ctx, region, density, SHARED_GEO.grassTuft, MATERIALS.grassTuft, false, excludeArea); break;
            case VEGETATION_TYPE.FLOWER: await _placeGroundCover(ctx, region, density, SHARED_GEO.grass, MATERIALS.flower, false, excludeArea); break;
            case VEGETATION_TYPE.SUNFLOWER: await _placeSunflowers(ctx, region, density, excludeArea); break;
            case VEGETATION_TYPE.BUSH: await _placeGroundCover(ctx, region, density, SHARED_GEO.hedgeBox, MATERIALS.hedge, false, excludeArea); break;
        }
    },

    createForest: async (ctx: SectorBuildContext,
        region: { x: number, z: number, w: number, d: number } | THREE.Vector3[],
        countOrSpacing: number,
        type: string | string[] = 'PINE') => {

        if (Array.isArray(region)) {
            await VegetationGenerator.createForestFromPolygon(ctx, region, countOrSpacing, type as string | string[]);
            return;
        }

        const area = region as { x: number, z: number, w: number, d: number };
        const count = countOrSpacing;
        const matrixBuckets: Record<string, THREE.Matrix4[]> = {};
        const rand = () => Math.random();

        let startTime = performance.now();

        for (let i = 0; i < count; i++) {
            if (performance.now() - startTime > 12) {
                if (ctx.yield) await ctx.yield();
                startTime = performance.now();
            }

            const x = area.x + (rand() - 0.5) * area.w;
            const z = area.z + (rand() - 0.5) * area.d;

            const scale = 0.8 + rand() * 0.6;
            const leanX = (rand() - 0.5) * 0.1, leanZ = (rand() - 0.5) * 0.1;

            _pos.set(x, 0, z);
            _euler.set(leanX, rand() * PI2, leanZ);
            _quat.setFromEuler(_euler);
            _scale.setScalar(scale);
            _mat.compose(_pos, _quat, _scale);

            const mat = _mat.clone();

            let selectedType = type;
            if (Array.isArray(type)) selectedType = type[Math.floor(rand() * type.length)];
            if (selectedType === 'random') selectedType = ['PINE', 'OAK', 'DEAD_TREE', 'BIRCH'][Math.floor(rand() * 4)];
            if (typeof selectedType !== 'string') selectedType = 'PINE';
            selectedType = selectedType.toUpperCase();

            const variant = i % 3;
            const key = `${selectedType}_${variant}`;

            if (!matrixBuckets[key]) matrixBuckets[key] = [];
            matrixBuckets[key].push(mat);

            _v1.set(x, 0, z);
            _quat.set(0, 0, 0, 1);
            SectorBuilder.addObstacle(ctx, {
                position: _v1.clone(),
                quaternion: _quat.clone(),
                collider: { type: ColliderType.SPHERE, radius: 0.5 * scale, height: 4 },
                id: `tree_${i}`,
                materialId: MaterialType.WOOD
            });

            // Register tree as vegetation for rustle sounds
            ctx.engine?.systems.worldStreamer?.registerVegetation(x, z, 2.5 * scale, MaterialType.PLANT);
        }

        for (const key in matrixBuckets) {
            VegetationGenerator.addInstancedTrees(ctx, key, matrixBuckets[key]);
        }
    },

    createForestFromPolygon: async (ctx: SectorBuildContext, polygon: THREE.Vector3[], spacing: number = 8, type: string | string[] = 'PINE') => {
        if (!polygon || polygon.length < 3) return;

        let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
        for (let i = 0; i < polygon.length; i++) {
            const p = polygon[i];
            if (p.x < minX) minX = p.x; if (p.x > maxX) maxX = p.x;
            if (p.z < minZ) minZ = p.z; if (p.z > maxZ) maxZ = p.z;
        }

        const width = maxX - minX, depth = maxZ - minZ;
        const count = Math.floor((width * depth) / (spacing * spacing));
        const matrixBuckets: Record<string, THREE.Matrix4[]> = {};
        const rand = () => Math.random();

        let startTime = performance.now();

        for (let i = 0; i < count; i++) {
            if (performance.now() - startTime > 12) {
                if (ctx.yield) await ctx.yield();
                startTime = performance.now();
            }

            const x = minX + rand() * width;
            const z = minZ + rand() * depth;

            if (GeneratorUtils.isPointInPolygon(x, z, polygon)) {
                const scale = 0.8 + rand() * 0.6;
                const leanX = (rand() - 0.5) * 0.1, leanZ = (rand() - 0.5) * 0.1;

                _pos.set(x, 0, z);
                _euler.set(leanX, rand() * PI2, leanZ);
                _quat.setFromEuler(_euler);
                _scale.setScalar(scale);
                _mat.compose(_pos, _quat, _scale);

                const mat = _mat.clone();

                let selectedType = type;
                if (Array.isArray(type)) selectedType = type[Math.floor(rand() * type.length)];
                if (selectedType === 'random') selectedType = ['PINE', 'OAK', 'DEAD_TREE', 'BIRCH'][Math.floor(rand() * 4)];
                if (typeof selectedType !== 'string') selectedType = 'PINE';
                selectedType = selectedType.toUpperCase();

                const variant = i % 3;
                const key = `${selectedType}_${variant}`;

                if (!matrixBuckets[key]) matrixBuckets[key] = [];
                matrixBuckets[key].push(mat);

                _v1.set(x, 0, z);
                _quat.set(0, 0, 0, 1);
                SectorBuilder.addObstacle(ctx, {
                    position: _v1.clone(),
                    quaternion: _quat.clone(),
                    collider: { type: ColliderType.SPHERE, radius: 0.5 * scale, height: 4 },
                    id: `tree_poly_${i}`,
                    materialId: MaterialType.WOOD
                });

                // Register tree as vegetation for rustle sounds
                ctx.engine?.systems.worldStreamer?.registerVegetation(x, z, 2.5 * scale, MaterialType.PLANT);
            }
        }

        for (const key in matrixBuckets) {
            VegetationGenerator.addInstancedTrees(ctx, key, matrixBuckets[key]);
        }
    },

    createDeadTree: (variant: 'standing' | 'fallen' = 'standing', scale: number = 1.0): THREE.Group => {
        const tree = VegetationGenerator.createTree(VEGETATION_TYPE.DEAD_TREE, scale, Math.floor(Math.random() * 3));
        if (variant === 'fallen') {
            tree.rotation.z = Math.PI / 2 + (Math.random() - 0.5) * 0.5;
            tree.position.y = 0.5 * scale;
        }

        GeneratorUtils.freeze(tree);
        return tree;
    },

    createDeforestation: async (ctx: SectorBuildContext, x: number, z: number, w: number, d: number, count: number) => {
        const matrixBuckets: Record<string, THREE.Matrix4[]> = {};
        const rand = () => Math.random();

        let startTime = performance.now();

        for (let i = 0; i < count; i++) {
            if (performance.now() - startTime > 12) {
                if (ctx.yield) await ctx.yield();
                startTime = performance.now();
            }

            const tx = x + (rand() - 0.5) * w;
            const tz = z + (rand() - 0.5) * d;

            const isFallen = rand() > 0.3;
            const scale = 0.8 + rand() * 0.5;

            _pos.set(tx, isFallen ? 0.5 * scale : 0, tz);

            if (isFallen) {
                _euler.set(0, rand() * PI2, Math.PI / 2 + (rand() - 0.5) * 0.5);
            } else {
                _euler.set(0, rand() * PI2, 0);
            }

            _quat.setFromEuler(_euler);
            _scale.setScalar(scale);

            _mat.compose(_pos, _quat, _scale);
            const mat = _mat.clone();

            const variant = Math.floor(rand() * 3);
            const key = `DEAD_TREE_${variant}`;

            if (!matrixBuckets[key]) matrixBuckets[key] = [];
            matrixBuckets[key].push(mat);

            if (!isFallen) {
                _v1.set(tx, 0, tz);
                SectorBuilder.addObstacle(ctx, {
                    position: _v1.clone(),
                    collider: { type: ColliderType.SPHERE, radius: 0.4, height: 4 },
                    id: `deforest_tree_${i}`
                });
            }
        }

        for (const key in matrixBuckets) {
            VegetationGenerator.addInstancedTrees(ctx, key, matrixBuckets[key]);
        }
    },
};
