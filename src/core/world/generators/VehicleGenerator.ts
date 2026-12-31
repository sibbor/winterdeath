import * as THREE from 'three';
import * as BufferGeometryUtils from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { MATERIALS } from '../../../utils/assets';
import { patchWinterSnowMaterial } from '../../../utils/assets/materials_snow';
import { MaterialType } from '../../../content/environment';
import { VehicleID } from '../../../entities/vehicles/VehicleTypes';

/**
 * VehicleGenerator
 * Dedicated generator for all driveable and static vehicles.
 * Optimized for Zero-GC, shared geometries, and fake emissive lighting.
 */

const S = 1.5;

// --- PERFORMANCE SCRATCHPADS ---
const _v1 = new THREE.Vector3();
const _m1 = new THREE.Matrix4();

// --- SHARED GEOMETRIES ---
const SHARED_GEOMETRIES = {
    box: new THREE.BoxGeometry(1, 1, 1),
    tire16: new THREE.CylinderGeometry(1, 1, 1, 16),
    tire12: new THREE.CylinderGeometry(1, 1, 1, 12),
    sphere: new THREE.SphereGeometry(1, 8, 8),
};
for (const geo of Object.values(SHARED_GEOMETRIES)) {
    geo.userData.isSharedAsset = true;
}

let cachedBoatGeo: THREE.BufferGeometry | null = null;
let cachedBoatMat: THREE.MeshStandardMaterial | null = null;
const vehicleBodyCache: Record<number, THREE.MeshStandardMaterial> = {};

let _vasttrafikTexCache: {
    frontLed: THREE.CanvasTexture;
    sideLed: THREE.CanvasTexture;
    backLed: THREE.CanvasTexture;
    sideLiveryLeft: THREE.CanvasTexture;
    sideLiveryRight: THREE.CanvasTexture;
    licensePlate: THREE.CanvasTexture;
} | null = null;

function getVasttrafikTextures() {
    if (_vasttrafikTexCache) return _vasttrafikTexCache;
    if (typeof document === 'undefined') return null;

    const makeDotMatrixLed = (text: string, w: number, h: number, fontSize: number) => {
        const c = document.createElement('canvas');
        c.width = w; c.height = h;
        const ctx = c.getContext('2d')!;
        ctx.fillStyle = '#0d1014';
        ctx.fillRect(0, 0, w, h);
        // Subtle LED matrix grid dots in background
        ctx.fillStyle = '#181c22';
        for (let y = 4; y < h; y += 6) {
            for (let x = 4; x < w; x += 6) {
                ctx.fillRect(x, y, 2, 2);
            }
        }
        // Glowing amber LED lettering
        ctx.save();
        ctx.shadowColor = '#ff7b00';
        ctx.shadowBlur = 10;
        ctx.fillStyle = '#ffaa28';
        ctx.font = `bold ${fontSize}px "Consolas", "Courier New", monospace`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(text, w / 2, h / 2 + 2);
        ctx.restore();
        // Overlay crisp pixel grid lines so it reads like real amber LED dots
        ctx.fillStyle = 'rgba(10,12,15,0.42)';
        for (let y = 0; y < h; y += 6) ctx.fillRect(0, y, w, 2);
        for (let x = 0; x < w; x += 6) ctx.fillRect(x, 0, 2, h);

        const tex = new THREE.CanvasTexture(c);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.anisotropy = 8;
        return tex;
    };

    const makeSideLivery = (flipX: boolean) => {
        const c = document.createElement('canvas');
        c.width = 1024; c.height = 192;
        const ctx = c.getContext('2d')!;
        ctx.clearRect(0, 0, 1024, 192);
        ctx.save();
        if (flipX) {
            ctx.translate(1024, 0);
            ctx.scale(-1, 1);
        }
        // Iconic Västtrafik slanted light-blue checkerboard/stripe mosaic between front wheel and middle door
        const baseX = 590;
        const skew = -0.18;
        ctx.save();
        ctx.transform(1, 0, skew, 1, 0, 0);
        const colW = 36;
        const rowH = 48;
        for (let col = 0; col < 5; col++) {
            for (let row = 0; row < 4; row++) {
                const isLight = (col + row) % 2 === 0;
                ctx.fillStyle = isLight ? 'rgba(138, 214, 248, 0.62)' : 'rgba(96, 194, 240, 0.32)';
                ctx.fillRect(baseX + col * colW, row * rowH, colW - 2, rowH);
            }
        }
        ctx.restore();

        // Crisp white "västtrafik" logo near rear + fleet number "6956" near front
        ctx.fillStyle = 'rgba(255,255,255,0.92)';
        ctx.font = 'bold 24px Arial, Helvetica, sans-serif';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText('västtrafik', 42, 42);
        ctx.font = 'bold 22px Arial, Helvetica, sans-serif';
        ctx.fillText('6956', 855, 118);

        // Amber side marker lamps along lower skirt
        ctx.fillStyle = '#ff8811';
        for (const mx of [130, 340, 560, 770]) {
            ctx.fillRect(mx, 152, 22, 10);
        }
        ctx.restore();

        const tex = new THREE.CanvasTexture(c);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.anisotropy = 8;
        return tex;
    };

    // Swedish EU license plate "SBA 685"
    const pCanvas = document.createElement('canvas');
    pCanvas.width = 256; pCanvas.height = 64;
    const pCtx = pCanvas.getContext('2d')!;
    pCtx.fillStyle = '#f4f4f0';
    pCtx.fillRect(0, 0, 256, 64);
    pCtx.strokeStyle = '#1b1d20';
    pCtx.lineWidth = 4;
    pCtx.strokeRect(2, 2, 252, 60);
    pCtx.fillStyle = '#003399';
    pCtx.fillRect(4, 4, 30, 56);
    pCtx.fillStyle = '#ffffff';
    pCtx.font = 'bold 22px Arial, sans-serif';
    pCtx.textAlign = 'center';
    pCtx.textBaseline = 'middle';
    pCtx.fillText('S', 19, 44);
    pCtx.fillStyle = '#111316';
    pCtx.font = '900 40px Arial, Helvetica, sans-serif';
    pCtx.fillText('SBA 685', 146, 35);
    const licensePlate = new THREE.CanvasTexture(pCanvas);
    licensePlate.colorSpace = THREE.SRGBColorSpace;
    licensePlate.anisotropy = 8;

    _vasttrafikTexCache = {
        frontLed: makeDotMatrixLed('Västtrafik', 512, 112, 68),
        sideLed: makeDotMatrixLed('Västtrafik', 256, 64, 36),
        backLed: makeDotMatrixLed('159', 256, 112, 74),
        sideLiveryLeft: makeSideLivery(false),
        sideLiveryRight: makeSideLivery(true),
        licensePlate
    };
    return _vasttrafikTexCache;
}


export const createSignMesh = (text: string, width: number, height: number, textColor: string = '#ffaa00', bgColor: string = '#000000') => {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d')!;

    // [VINTERDÖD MOD] Dynamic aspect ratio to prevent stretching
    const aspect = width / height;
    if (aspect >= 1) {
        canvas.width = 512;
        canvas.height = Math.round(512 / aspect);
    } else {
        canvas.height = 512;
        canvas.width = Math.round(512 * aspect);
    }

    ctx.fillStyle = bgColor;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Font size relative to height for consistent padding
    const fontSize = Math.round(canvas.height * 0.75);
    ctx.font = `bold ${fontSize}px Arial`;
    ctx.fillStyle = textColor;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, canvas.width / 2, canvas.height / 2);

    const tex = new THREE.CanvasTexture(canvas);
    // Återanvänd basmaterialet för skyltar för att minimera shader-program
    const mat = MATERIALS.vehicleSign.clone();
    mat.map = tex;
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, height), mat);
    return mesh;
};

export const VehicleGenerator = {

    createBoat: (): THREE.Mesh => {
        if (!cachedBoatMat) {
            cachedBoatMat = new THREE.MeshStandardMaterial({
                color: 0xffffff,
                vertexColors: true,
                roughness: 0.84,
                metalness: 0.04,
                flatShading: true,
                side: THREE.DoubleSide
            });
            cachedBoatMat.userData.isSharedAsset = true;
        }

        if (!cachedBoatGeo) {
            const parts: THREE.BufferGeometry[] = [];
            const tmpColor = new THREE.Color();
            const quatScratch = new THREE.Quaternion();
            const eulerScratch = new THREE.Euler();
            const scaleScratch = new THREE.Vector3(1, 1, 1);

            const colorGeo = (geo: THREE.BufferGeometry, hex: number) => {
                const g = geo.index ? geo.toNonIndexed() : geo;
                if (g.attributes.uv) g.deleteAttribute('uv');
                const count = g.attributes.position.count;
                const colors = new Float32Array(count * 3);
                tmpColor.setHex(hex);
                for (let i = 0; i < count; i++) {
                    colors[i * 3] = tmpColor.r;
                    colors[i * 3 + 1] = tmpColor.g;
                    colors[i * 3 + 2] = tmpColor.b;
                }
                g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
                if (!g.attributes.normal) g.computeVertexNormals();
                return g;
            };

            const addBox = (
                w: number, h: number, d: number,
                tx: number, ty: number, tz: number,
                hex: number,
                rx = 0, ry = 0, rz = 0
            ) => {
                const raw = new THREE.BoxGeometry(w * S, h * S, d * S);
                eulerScratch.set(rx, ry, rz);
                quatScratch.setFromEuler(eulerScratch);
                _m1.compose(_v1.set(tx * S, ty * S, tz * S), quatScratch, scaleScratch);
                raw.applyMatrix4(_m1);
                parts.push(colorGeo(raw, hex));
                raw.dispose();
            };

            const addCyl = (
                rTop: number, rBot: number, len: number,
                tx: number, ty: number, tz: number,
                hex: number,
                rx = 0, ry = 0, rz = 0
            ) => {
                const raw = new THREE.CylinderGeometry(rTop * S, rBot * S, len * S, 6);
                eulerScratch.set(rx, ry, rz);
                quatScratch.setFromEuler(eulerScratch);
                _m1.compose(_v1.set(tx * S, ty * S, tz * S), quatScratch, scaleScratch);
                raw.applyMatrix4(_m1);
                parts.push(colorGeo(raw, hex));
                raw.dispose();
            };

            // --- PARAMETRIC NORDIC WOODEN ROWBOAT (TRÄEKA) HULL ---
            // Warm weathered pine/oak palette (reads clearly even under night flashlight!)
            const COL_HULL_OUTER = 0x7c4e2d;  // Warm weathered tarred pine hull
            const COL_HULL_LOWER = 0x613b20;  // Darker wet lower strakes
            const COL_GUNWALE    = 0x4b2c17;  // Dark oak gunwale & keel trim
            const COL_BENCH      = 0x9b6b3f;  // Sun-bleached pine seats (tofter)
            const COL_FLOOR      = 0x875c36;  // Duckboards (durkplankor)
            const COL_OAR        = 0xb48453;  // Light ash wooden oars
            const COL_IRON       = 0x2c3036;  // Forged iron oarlocks (årtullar)

            // 9 smooth cross-sections from flat transom stern (z = -2.8) to pointed upturned bow (z = +3.1)
            interface HullSection { z: number; botW: number; chineW: number; topW: number; keelY: number; chineY: number; topY: number; }
            const sections: HullSection[] = [
                { z: -2.80, botW: 0.48, chineW: 0.66, topW: 0.78, keelY: -0.02, chineY: 0.14, topY: 0.70 }, // Stern transom
                { z: -2.10, botW: 0.58, chineW: 0.82, topW: 0.98, keelY: -0.10, chineY: 0.08, topY: 0.66 },
                { z: -1.10, botW: 0.68, chineW: 0.96, topW: 1.12, keelY: -0.15, chineY: 0.04, topY: 0.63 },
                { z:  0.00, botW: 0.70, chineW: 0.98, topW: 1.15, keelY: -0.16, chineY: 0.04, topY: 0.62 }, // Midship widest
                { z:  1.00, botW: 0.60, chineW: 0.86, topW: 1.04, keelY: -0.13, chineY: 0.07, topY: 0.66 },
                { z:  1.85, botW: 0.42, chineW: 0.64, topW: 0.82, keelY: -0.06, chineY: 0.14, topY: 0.73 },
                { z:  2.55, botW: 0.20, chineW: 0.34, topW: 0.48, keelY:  0.06, chineY: 0.25, topY: 0.82 },
                { z:  3.10, botW: 0.03, chineW: 0.04, topW: 0.05, keelY:  0.22, chineY: 0.42, topY: 0.94 }, // Sharp upturned bow stem
            ];

            // Helper to emit a watertight quad (2 triangles) with vertex color
            const hullPos: number[] = [];
            const hullCol: number[] = [];
            const pushTri = (ax: number, ay: number, az: number, bx: number, by: number, bz: number, cx: number, cy: number, cz: number, hex: number) => {
                hullPos.push(ax * S, ay * S, az * S, bx * S, by * S, bz * S, cx * S, cy * S, cz * S);
                tmpColor.setHex(hex);
                hullCol.push(tmpColor.r, tmpColor.g, tmpColor.b, tmpColor.r, tmpColor.g, tmpColor.b, tmpColor.r, tmpColor.g, tmpColor.b);
            };
            const pushQuad = (ax: number, ay: number, az: number, bx: number, by: number, bz: number, cx: number, cy: number, cz: number, dx: number, dy: number, dz: number, hex: number) => {
                pushTri(ax, ay, az, bx, by, bz, cx, cy, cz, hex);
                pushTri(ax, ay, az, cx, cy, cz, dx, dy, dz, hex);
            };

            for (let i = 0; i < sections.length - 1; i++) {
                const a = sections[i];
                const b = sections[i + 1];
                // Bottom floor panels (keel -> chine, both sides)
                pushQuad(0, a.keelY, a.z,  a.chineW, a.chineY, a.z,  b.chineW, b.chineY, b.z,  0, b.keelY, b.z, COL_HULL_LOWER);
                pushQuad(0, a.keelY, a.z,  0, b.keelY, b.z,  -b.chineW, b.chineY, b.z,  -a.chineW, a.chineY, a.z, COL_HULL_LOWER);

                // Side clinker planks (chine -> mid-side -> gunwale, both sides)
                const aMidW = (a.chineW + a.topW) * 0.52;
                const bMidW = (b.chineW + b.topW) * 0.52;
                const aMidY = (a.chineY + a.topY) * 0.5;
                const bMidY = (b.chineY + b.topY) * 0.5;

                // Lower strake
                pushQuad(a.chineW, a.chineY, a.z,  aMidW, aMidY, a.z,  bMidW, bMidY, b.z,  b.chineW, b.chineY, b.z, COL_HULL_LOWER);
                pushQuad(-a.chineW, a.chineY, a.z,  -b.chineW, b.chineY, b.z,  -bMidW, bMidY, b.z,  -aMidW, aMidY, a.z, COL_HULL_LOWER);
                // Upper strake
                pushQuad(aMidW, aMidY, a.z,  a.topW, a.topY, a.z,  b.topW, b.topY, b.z,  bMidW, bMidY, b.z, COL_HULL_OUTER);
                pushQuad(-aMidW, aMidY, a.z,  -bMidW, bMidY, b.z,  -b.topW, b.topY, b.z,  -a.topW, a.topY, a.z, COL_HULL_OUTER);

                // Thick gunwale rim (reling) along top edge so top-down silhouette looks crisp & sturdy
                const rimIn = 0.11;
                pushQuad(a.topW, a.topY, a.z,  a.topW - rimIn, a.topY, a.z,  b.topW - rimIn, b.topY, b.z,  b.topW, b.topY, b.z, COL_GUNWALE);
                pushQuad(-a.topW, a.topY, a.z,  -b.topW, b.topY, b.z,  -b.topW + rimIn, b.topY, b.z,  -a.topW + rimIn, a.topY, a.z, COL_GUNWALE);
            }

            // Solid flat stern transom (akterspegel) closing section[0] cleanly
            const s0 = sections[0];
            pushQuad(-s0.chineW, s0.chineY, s0.z,  s0.chineW, s0.chineY, s0.z,  s0.topW, s0.topY, s0.z,  -s0.topW, s0.topY, s0.z, COL_HULL_OUTER);
            pushTri(0, s0.keelY, s0.z,  s0.chineW, s0.chineY, s0.z,  -s0.chineW, s0.chineY, s0.z, COL_HULL_LOWER);

            const hullGeo = new THREE.BufferGeometry();
            hullGeo.setAttribute('position', new THREE.Float32BufferAttribute(hullPos, 3));
            hullGeo.setAttribute('color', new THREE.Float32BufferAttribute(hullCol, 3));
            hullGeo.computeVertexNormals();
            parts.push(hullGeo);

            // External keel timber + vertical bow stem post
            addBox(0.12, 0.14, 5.4, 0, -0.17, -0.05, COL_GUNWALE);
            addBox(0.12, 0.85, 0.16, 0, 0.56, 3.08, COL_GUNWALE, 0.24, 0, 0);

            // Interior duckboard floor planks (durkplankor)
            for (let p = -2; p <= 2; p++) {
                const len = Math.abs(p) === 2 ? 3.2 : (Math.abs(p) === 1 ? 4.0 : 4.4);
                addBox(0.18, 0.05, len, p * 0.22, 0.07, -0.15, COL_FLOOR);
            }

            // Interior wooden ribs (spant) across floor for authentic craft detail
            for (const rz of [-1.8, -0.9, 0.0, 0.9, 1.7]) {
                const ribW = rz > 1.4 ? 1.15 : (rz < -1.5 ? 1.35 : 1.72);
                addBox(ribW, 0.06, 0.08, 0, 0.05, rz, COL_GUNWALE);
            }

            // Three wooden thwarts / benches (aktertoft, mittoft, förtoft)
            addBox(1.48, 0.08, 0.56, 0, 0.52, -2.42, COL_BENCH); // Stern seat
            addBox(2.04, 0.09, 0.52, 0, 0.48, -0.10, COL_BENCH); // Midship rowing bench
            addBox(1.32, 0.08, 0.54, 0, 0.56,  1.92, COL_BENCH); // Bow triangular-feel fore seat

            // Iron oarlocks (årtullar) on both gunwales
            addBox(0.08, 0.14, 0.10,  1.10, 0.68, 0.25, COL_IRON);
            addBox(0.08, 0.14, 0.10, -1.10, 0.68, 0.25, COL_IRON);

            // Two wooden oars stowed neatly along port & starboard sides
            for (const side of [-1, 1]) {
                // Oar shaft
                addCyl(0.032, 0.038, 3.1, side * 0.82, 0.56, -0.25, COL_OAR, Math.PI * 0.5, side * 0.07, 0);
                // Flat oar blade toward stern
                addBox(0.16, 0.03, 0.72, side * 0.72, 0.56, -1.95, COL_OAR, 0, side * 0.07, 0);
            }

            cachedBoatGeo = BufferGeometryUtils.mergeGeometries(parts, false);
            if (cachedBoatGeo) cachedBoatGeo.userData.isSharedAsset = true;
            for (let i = 0; i < parts.length; i++) parts[i].dispose();
        }

        const boatMesh = new THREE.Mesh(cachedBoatGeo, cachedBoatMat);
        boatMesh.castShadow = true;
        boatMesh.receiveShadow = true;
        return boatMesh;
    },

    createStationWagon: (colorOverride?: number, addSnow: boolean = true) => {
        const root = new THREE.Group();
        const chassis = new THREE.Group();
        root.add(chassis);
        root.userData.chassis = chassis;

        const mat = VehicleGenerator._getVehicleMaterial(colorOverride ?? 0x7c2e2e);

        const cW = 1.8 * S; const cH = 0.7 * S; const cD = 4.6 * S;
        const groundClearance = 0.3 * S;
        const chassisY = groundClearance + (cH / 2);

        VehicleGenerator._addPart(chassis, cW, cH, cD, 0, chassisY, 0, mat);
        // Front & rear dark metallic bumpers + front grille
        VehicleGenerator._addPart(chassis, cW * 1.03, 0.24 * S, 0.22 * S, 0, groundClearance + 0.14 * S, cD * 0.5 + 0.04 * S, MATERIALS.blackMetal);
        VehicleGenerator._addPart(chassis, cW * 1.03, 0.24 * S, 0.22 * S, 0, groundClearance + 0.14 * S, -cD * 0.5 - 0.04 * S, MATERIALS.blackMetal);
        VehicleGenerator._addPart(chassis, cW * 0.62, 0.24 * S, 0.06 * S, 0, chassisY + 0.02 * S, cD * 0.5 + 0.02 * S, MATERIALS.blackMetal);
        VehicleGenerator._addPart(chassis, 1.6 * S, 0.65 * S, 2.8 * S, 0, chassisY + (cH / 2) + 0.325 * S, -0.4 * S, mat);

        const cabY = chassisY + (cH / 2) + 0.325 * S;

        VehicleGenerator._addWindow(chassis, 1.4 * S, 0.5 * S, 0.05 * S, 0, cabY, 1.4 * S);
        VehicleGenerator._addWindow(chassis, 0.05 * S, 0.45 * S, 1.2 * S, 0.81 * S, cabY, 0.2 * S);
        VehicleGenerator._addWindow(chassis, 0.05 * S, 0.45 * S, 1.2 * S, -0.81 * S, cabY, 0.2 * S);
        VehicleGenerator._addWindow(chassis, 0.05 * S, 0.45 * S, 1.0 * S, 0.81 * S, cabY, -1.0 * S);
        VehicleGenerator._addWindow(chassis, 0.05 * S, 0.45 * S, 1.0 * S, -0.81 * S, cabY, -1.0 * S);
        VehicleGenerator._addWindow(chassis, 1.4 * S, 0.5 * S, 0.05 * S, 0, cabY, -1.4 * S);

        VehicleGenerator._addTires(root, 4, 0.35 * S, 0.4 * S, 0.95 * S, 1.5 * S, -1.5 * S);
        VehicleGenerator._addLights(chassis, root, cW, cH, cD, chassisY);
        VehicleGenerator._addBrakeLights(chassis, root, cW, cH, cD, chassisY);

        if (addSnow) VehicleGenerator._addSnow(chassis, cW, 0.1 * S, cD, 0, chassisY + (cH / 2), -0.4 * S);

        return VehicleGenerator._finalize(root);
    },

    createSedan: (colorOverride?: number, addSnow: boolean = true) => {
        const root = new THREE.Group();
        const chassis = new THREE.Group();
        root.add(chassis);
        root.userData.chassis = chassis;

        const mat = VehicleGenerator._getVehicleMaterial(colorOverride ?? 0x3e4c5e);

        const cW = 1.8 * S; const cH = 0.7 * S; const cD = 4.5 * S;
        const groundClearance = 0.3 * S;
        const chassisY = groundClearance + (cH / 2);

        VehicleGenerator._addPart(chassis, cW, cH, cD, 0, chassisY, 0, mat);
        // Front & rear bumpers + grille
        VehicleGenerator._addPart(chassis, cW * 1.03, 0.24 * S, 0.22 * S, 0, groundClearance + 0.14 * S, cD * 0.5 + 0.04 * S, MATERIALS.blackMetal);
        VehicleGenerator._addPart(chassis, cW * 1.03, 0.24 * S, 0.22 * S, 0, groundClearance + 0.14 * S, -cD * 0.5 - 0.04 * S, MATERIALS.blackMetal);
        VehicleGenerator._addPart(chassis, cW * 0.62, 0.24 * S, 0.06 * S, 0, chassisY + 0.02 * S, cD * 0.5 + 0.02 * S, MATERIALS.blackMetal);
        VehicleGenerator._addPart(chassis, 1.6 * S, 0.65 * S, 2.2 * S, 0, chassisY + (cH / 2) + 0.325 * S, -0.1 * S, mat);

        const cabY = chassisY + (cH / 2) + 0.325 * S;

        VehicleGenerator._addWindow(chassis, 1.4 * S, 0.5 * S, 0.05 * S, 0, cabY, 1.1 * S);
        VehicleGenerator._addWindow(chassis, 0.05 * S, 0.45 * S, 1.0 * S, 0.81 * S, cabY, 0.1 * S);
        VehicleGenerator._addWindow(chassis, 0.05 * S, 0.45 * S, 1.0 * S, -0.81 * S, cabY, 0.1 * S);
        VehicleGenerator._addWindow(chassis, 1.4 * S, 0.5 * S, 0.05 * S, 0, cabY, -1.2 * S);

        VehicleGenerator._addTires(root, 4, 0.35 * S, 0.4 * S, 0.95 * S, 1.4 * S, -1.4 * S);
        VehicleGenerator._addLights(chassis, root, cW, cH, cD, chassisY);
        VehicleGenerator._addBrakeLights(chassis, root, cW, cH, cD, chassisY);

        if (addSnow) VehicleGenerator._addSnow(chassis, cW, 0.1 * S, cD, 0, chassisY + (cH / 2), -0.1 * S);

        return VehicleGenerator._finalize(root);
    },

    createPoliceCar: (colorOverride?: number, addSnow: boolean = true) => {
        const root = new THREE.Group();
        const chassis = new THREE.Group();
        root.add(chassis);
        root.userData.chassis = chassis;

        const mat = VehicleGenerator._getVehicleMaterial(0xffffff);

        const cW = 1.8 * S; const cH = 0.7 * S; const cD = 4.6 * S;
        const groundClearance = 0.3 * S;
        const chassisY = groundClearance + (cH / 2);

        VehicleGenerator._addPart(chassis, cW, cH, cD, 0, chassisY, 0, mat);
        // Front & rear dark metallic bumpers + front grille
        VehicleGenerator._addPart(chassis, cW * 1.03, 0.24 * S, 0.22 * S, 0, groundClearance + 0.14 * S, cD * 0.5 + 0.04 * S, MATERIALS.blackMetal);
        VehicleGenerator._addPart(chassis, cW * 1.03, 0.24 * S, 0.22 * S, 0, groundClearance + 0.14 * S, -cD * 0.5 - 0.04 * S, MATERIALS.blackMetal);
        VehicleGenerator._addPart(chassis, cW * 0.62, 0.24 * S, 0.06 * S, 0, chassisY + 0.02 * S, cD * 0.5 + 0.02 * S, MATERIALS.blackMetal);
        VehicleGenerator._addPart(chassis, 1.6 * S, 0.65 * S, 2.8 * S, 0, chassisY + (cH / 2) + 0.325 * S, -0.4 * S, mat);

        const cabY = chassisY + (cH / 2) + 0.325 * S;

        const signPolis = createSignMesh("POLIS", 1.8 * S, 0.4 * S, '#000000', '#ffff00');
        signPolis.position.set(-0.91 * S, chassisY, 0);
        signPolis.rotation.y = -Math.PI / 2;
        chassis.add(signPolis);

        const signPolisR = new THREE.Mesh(signPolis.geometry, signPolis.material);
        signPolisR.position.x = 0.91 * S;
        signPolisR.rotation.y = Math.PI / 2;
        chassis.add(signPolisR);

        VehicleGenerator._addWindow(chassis, 1.4 * S, 0.5 * S, 0.05 * S, 0, cabY, 1.0 * S);
        VehicleGenerator._addWindow(chassis, 0.05 * S, 0.45 * S, 1.2 * S, 0.81 * S, cabY, 0.2 * S);
        VehicleGenerator._addWindow(chassis, 0.05 * S, 0.45 * S, 1.2 * S, -0.81 * S, cabY, 0.2 * S);
        VehicleGenerator._addWindow(chassis, 1.4 * S, 0.5 * S, 0.05 * S, 0, cabY, -1.8 * S);

        VehicleGenerator._addTires(root, 4, 0.35 * S, 0.4 * S, 0.95 * S, 1.5 * S, -1.5 * S);

        const roofY = cabY + (0.65 * S / 2);
        VehicleGenerator._addSirens(chassis, root, 0, roofY, -0.4 * S, true);

        VehicleGenerator._addLights(chassis, root, cW, cH, cD, chassisY);
        VehicleGenerator._addBrakeLights(chassis, root, cW, cH, cD, chassisY);

        if (addSnow) VehicleGenerator._addSnow(chassis, cW, 0.1 * S, cD, 0, chassisY + (cH / 2), -0.4 * S);

        return VehicleGenerator._finalize(root);
    },

    createAmbulance: (colorOverride?: number, addSnow: boolean = true) => {
        const root = new THREE.Group();
        const chassis = new THREE.Group();
        root.add(chassis);
        root.userData.chassis = chassis;

        const mat = MATERIALS.vehicleAmbulanceYellow;

        const cW = 2.2 * S; const cH = 1.0 * S; const cD = 5.2 * S;
        const groundClearance = 0.4 * S;
        const chassisY = groundClearance + (cH / 2);

        VehicleGenerator._addPart(chassis, cW, cH, cD, 0, chassisY, 0, mat);

        const cabH = 1.4 * S; const cabD = 3.8 * S;
        const cabY = chassisY + (cH / 2) + (cabH / 2);

        // Calculate roofY early for both the cross and the sirens
        const roofY = cabY + (cabH / 2);

        VehicleGenerator._addPart(chassis, 2.0 * S, cabH, cabD, 0, cabY, -0.7 * S, mat);

        // Create a single, larger cross for the roof (Square aspect ratio handled by ui.ts)
        const cross = createSignMesh("✚", 1.8 * S, 1.8 * S, '#ff0000', '#ffffff');

        // Center on the cab roof (-0.7 * S is the cab center)
        cross.position.set(0, roofY + 0.01 * S, -0.7 * S);
        cross.rotation.x = -Math.PI / 2;
        chassis.add(cross);

        VehicleGenerator._addWindow(chassis, 1.8 * S, 0.7 * S, 0.05 * S, 0, cabY, 1.2 * S);
        VehicleGenerator._addWindow(chassis, 0.05 * S, 0.6 * S, 1.0 * S, 1.01 * S, cabY, 0.5 * S);
        VehicleGenerator._addWindow(chassis, 0.05 * S, 0.6 * S, 1.0 * S, -1.01 * S, cabY, 0.5 * S);
        VehicleGenerator._addWindow(chassis, 0.05 * S, 0.8 * S, 1.5 * S, 1.01 * S, cabY, -1.5 * S);
        VehicleGenerator._addWindow(chassis, 0.05 * S, 0.8 * S, 1.5 * S, -1.01 * S, cabY, -1.5 * S);

        VehicleGenerator._addPart(chassis, 0.95 * S, 1.2 * S, 0.05 * S, 0.5 * S, cabY, -2.6 * S, mat);
        VehicleGenerator._addPart(chassis, 0.95 * S, 1.2 * S, 0.05 * S, -0.5 * S, cabY, -2.6 * S, mat);

        VehicleGenerator._addTires(root, 4, 0.45 * S, 0.5 * S, 1.15 * S, 1.6 * S, -1.8 * S);

        VehicleGenerator._addSirens(chassis, root, 0, roofY, 0.8 * S, true);

        VehicleGenerator._addLights(chassis, root, cW, cH, cD, chassisY);
        VehicleGenerator._addBrakeLights(chassis, root, cW, cH, cD, chassisY);

        return VehicleGenerator._finalize(root);
    },

    createBus: (colorOverride?: number, addSnow: boolean = true, destructible: boolean = false) => {
        const root = new THREE.Group();
        const chassis = new THREE.Group();
        root.add(chassis);
        root.userData.chassis = chassis;

        // Iconic Västtrafik Volvo city bus (bright cyan-blue #26a0de)
        const busBlue = colorOverride ?? 0x26a0de;
        const mat = VehicleGenerator._getVehicleMaterial(busBlue);
        const blackTrimMat = MATERIALS.blackMetal;
        const chromeMat = MATERIALS.steel;
        const orangeDoorMat = VehicleGenerator._getVehicleMaterial(0xd9621e);
        const yellowAccentMat = VehicleGenerator._getVehicleMaterial(0xe8c41c);
        const vtTex = getVasttrafikTextures();

        const cW = 3.5 * S;
        const cH = 2.55 * S;
        const cD = 12.0 * S;
        const groundClearance = 0.42 * S;
        const chassisY = groundClearance + (cH / 2);
        const bottomY = groundClearance;
        const topY = groundClearance + cH;
        const frontZ = cD / 2;
        const curbX = -(cW / 2) - 0.015 * S;
        const winY = chassisY + 0.34 * S;
        const winH = 1.28 * S;

        // Optional destructible component grouping (for Sector 0 bus explosion: actual bus parts fly apart!)
        const destructibleParts: THREE.Group[] = [];
        const partMap: Record<string, { group: THREE.Group; ox: number; oy: number; oz: number }> = {};

        const definePart = (key: string, ox: number, oy: number, oz: number, weight = 60, bouncy = 0.22, isTire = false) => {
            if (!destructible) return;
            const g = new THREE.Group();
            g.name = `bus_part_${key}`;
            g.position.set(ox, oy, oz);
            g.userData.origPos = new THREE.Vector3(ox, oy, oz);
            g.userData.origQuat = new THREE.Quaternion();
            g.userData.weight = weight;
            g.userData.bouncy = bouncy;
            g.userData.isTire = isTire;
            chassis.add(g);
            destructibleParts.push(g);
            partMap[key] = { group: g, ox, oy, oz };
        };

        if (destructible) {
            definePart('chassis_floor', 0, bottomY + 0.16 * S, 0, 88, 0.14);
            definePart('roof_panel', 0, topY - 0.08 * S, 0, 58, 0.22);
            definePart('roof_hvac', 0, topY + 0.16 * S, -0.8 * S, 48, 0.26);
            definePart('front_fascia', 0, chassisY, frontZ - 0.15 * S, 64, 0.20);
            definePart('rear_wall', 0, chassisY, -frontZ + 0.15 * S, 64, 0.20);
            definePart('curb_front', -cW * 0.46, chassisY, 4.4 * S, 52, 0.25);
            definePart('curb_mid', -cW * 0.46, chassisY, 0.8 * S, 52, 0.25);
            definePart('curb_rear', -cW * 0.46, chassisY, -3.5 * S, 58, 0.22);
            definePart('driver_front', cW * 0.46, chassisY, 2.8 * S, 58, 0.22);
            definePart('driver_rear', cW * 0.46, chassisY, -3.0 * S, 58, 0.22);
            definePart('mirror_right', -(cW / 2 + 0.18 * S), topY - 0.48 * S, frontZ + 0.24 * S, 28, 0.36);
            definePart('mirror_left', (cW / 2 + 0.18 * S), topY - 0.48 * S, frontZ + 0.24 * S, 28, 0.36);
        }

        const addBoxTo = (key: string, w: number, h: number, d: number, x: number, y: number, z: number, m: THREE.Material) => {
            const p = partMap[key];
            if (p) {
                return VehicleGenerator._addPart(p.group, w, h, d, x - p.ox, y - p.oy, z - p.oz, m);
            }
            return VehicleGenerator._addPart(chassis, w, h, d, x, y, z, m);
        };
        const addWinTo = (key: string, w: number, h: number, d: number, x: number, y: number, z: number) => {
            const p = partMap[key];
            if (p) {
                return VehicleGenerator._addWindow(p.group, w, h, d, x - p.ox, y - p.oy, z - p.oz);
            }
            return VehicleGenerator._addWindow(chassis, w, h, d, x, y, z);
        };
        const addMeshTo = (key: string, mesh: THREE.Object3D, x: number, y: number, z: number) => {
            const p = partMap[key];
            if (p) {
                mesh.position.set(x - p.ox, y - p.oy, z - p.oz);
                p.group.add(mesh);
            } else {
                mesh.position.set(x, y, z);
                chassis.add(mesh);
            }
            return mesh;
        };

        // 1. Main Västtrafik blue shell: modular walls/floor/roof when destructible, solid block when static
        if (destructible) {
            // Heavy floor slab
            addBoxTo('chassis_floor', cW - 0.1 * S, 0.28 * S, cD - 0.1 * S, 0, bottomY + 0.14 * S, 0, blackTrimMat);
            // Roof slab + roof crown
            addBoxTo('roof_panel', cW, 0.24 * S, cD, 0, topY - 0.16 * S, 0, mat);
            addBoxTo('roof_panel', cW - 0.16 * S, 0.18 * S, cD - 0.16 * S, 0, topY - 0.03 * S, 0, mat);
            // Front & rear bulkheads
            addBoxTo('front_fascia', cW, cH * 0.94, 0.35 * S, 0, chassisY - cH * 0.03, frontZ - 0.18 * S, mat);
            addBoxTo('rear_wall', cW, cH * 0.94, 0.35 * S, 0, chassisY - cH * 0.03, -frontZ + 0.18 * S, mat);
            // Curb side (-X) split into 3 recognizable sections (front door, mid doors, rear flank)
            addBoxTo('curb_front', 0.26 * S, cH * 0.92, 3.0 * S, -cW / 2 + 0.13 * S, chassisY - cH * 0.03, 4.3 * S, mat);
            addBoxTo('curb_mid', 0.26 * S, cH * 0.92, 4.2 * S, -cW / 2 + 0.13 * S, chassisY - cH * 0.03, 0.7 * S, mat);
            addBoxTo('curb_rear', 0.26 * S, cH * 0.92, 4.4 * S, -cW / 2 + 0.13 * S, chassisY - cH * 0.03, -3.6 * S, mat);
            // Driver side (+X) split into front & rear flanks
            addBoxTo('driver_front', 0.26 * S, cH * 0.92, 5.8 * S, cW / 2 - 0.13 * S, chassisY - cH * 0.03, 2.8 * S, mat);
            addBoxTo('driver_rear', 0.26 * S, cH * 0.92, 5.8 * S, cW / 2 - 0.13 * S, chassisY - cH * 0.03, -3.0 * S, mat);
        } else {
            VehicleGenerator._addPart(chassis, cW, cH * 0.94, cD, 0, chassisY - cH * 0.03, 0, mat);
            VehicleGenerator._addPart(chassis, cW - 0.16 * S, 0.20 * S, cD - 0.16 * S, 0, topY - 0.04 * S, 0, mat);
        }

        // Streamlined blue roof HVAC / AC pod along middle-rear roof
        addBoxTo('roof_hvac', 1.85 * S, 0.30 * S, 3.8 * S, 0, topY + 0.18 * S, -0.8 * S, mat);
        addBoxTo('roof_hvac', 1.65 * S, 0.14 * S, 4.2 * S, 0, topY + 0.08 * S, -0.8 * S, mat);

        // 2. Front face (+Z): black LED bezel, windshield, glowing "Västtrafik" LED, Volvo grille, wipers, headlights & plate
        addBoxTo('front_fascia', cW - 0.18 * S, 0.48 * S, 0.06 * S, 0, topY - 0.36 * S, frontZ + 0.01, blackTrimMat);
        addWinTo('front_fascia', cW - 0.22 * S, 1.24 * S, 0.06 * S, 0, chassisY + 0.10 * S, frontZ + 0.01);

        if (vtTex) {
            const ledMat = new THREE.MeshStandardMaterial({
                map: vtTex.frontLed,
                emissive: 0xff941a,
                emissiveMap: vtTex.frontLed,
                emissiveIntensity: 1.35,
                roughness: 0.25
            });
            const frontLed = new THREE.Mesh(new THREE.PlaneGeometry(2.75 * S, 0.38 * S), ledMat);
            addMeshTo('front_fascia', frontLed, 0, topY - 0.36 * S, frontZ + 0.055 * S);
        } else {
            const frontSign = createSignMesh("Västtrafik", 2.4 * S, 0.42 * S, '#ffaa00', '#000000');
            addMeshTo('front_fascia', frontSign, 0, topY - 0.36 * S, frontZ + 0.04 * S);
        }

        // Front Volvo grille panel: iconic diagonal chrome slash + silver Volvo emblem
        const grilleY = bottomY + 0.56 * S;
        const slash = new THREE.Mesh(new THREE.BoxGeometry(0.95 * S, 0.06 * S, 0.05 * S), chromeMat);
        slash.rotation.z = 0.62;
        addMeshTo('front_fascia', slash, 0, grilleY, frontZ + 0.03 * S);
        addBoxTo('front_fascia', 0.22 * S, 0.22 * S, 0.06 * S, 0, grilleY, frontZ + 0.035 * S, chromeMat);
        addBoxTo('front_fascia', 2.0 * S, 0.03 * S, 0.03 * S, 0, bottomY + 0.84 * S, frontZ + 0.02 * S, blackTrimMat);
        addBoxTo('front_fascia', 2.0 * S, 0.03 * S, 0.03 * S, 0, bottomY + 0.36 * S, frontZ + 0.02 * S, blackTrimMat);

        // Dual long black diagonal windshield wipers resting in V-shape
        for (const wx of [-0.55 * S, 0.55 * S]) {
            const wiper = new THREE.Mesh(new THREE.BoxGeometry(0.055 * S, 1.05 * S, 0.05 * S), blackTrimMat);
            wiper.rotation.z = wx < 0 ? -0.34 : 0.34;
            addMeshTo('front_fascia', wiper, wx * 0.72, chassisY - 0.06 * S, frontZ + 0.05 * S);
        }

        // Front recessed dark headlight housings + low bumper headlights
        const hlY = bottomY + 0.56 * S;
        const hlMeshes: THREE.Mesh[] = [];
        for (const side of [-1, 1]) {
            const hx = side * (cW / 2 - 0.42 * S);
            addBoxTo('front_fascia', 0.62 * S, 0.22 * S, 0.05 * S, hx, hlY, frontZ + 0.015 * S, blackTrimMat);
            const hl = new THREE.Mesh(SHARED_GEOMETRIES.box, MATERIALS.vehicleHeadlight);
            hl.scale.set(0.38 * S, 0.14 * S, 0.06 * S);
            hl.name = 'headlights';
            addMeshTo('front_fascia', hl, hx - side * 0.06 * S, hlY, frontZ + 0.03 * S);
            hlMeshes.push(hl);
        }
        if (!root.userData.lights) root.userData.lights = {};
        root.userData.lights.headlights = { material: MATERIALS.vehicleHeadlight, meshes: hlMeshes };

        // Swedish EU license plate ("SBA 685") centered low on front & rear bumpers
        if (vtTex) {
            const plateMat = new THREE.MeshStandardMaterial({ map: vtTex.licensePlate, roughness: 0.45, metalness: 0.1 });
            const frontPlate = new THREE.Mesh(new THREE.PlaneGeometry(0.85 * S, 0.21 * S), plateMat);
            addMeshTo('front_fascia', frontPlate, 0, bottomY + 0.18 * S, frontZ + 0.03 * S);
            const rearPlate = new THREE.Mesh(new THREE.PlaneGeometry(0.85 * S, 0.21 * S), plateMat);
            rearPlate.rotation.y = Math.PI;
            addMeshTo('rear_wall', rearPlate, 0, bottomY + 0.30 * S, -frontZ - 0.03 * S);
        }

        // Tall black bus side mirrors extending forward from top front corners
        for (const side of [-1, 1]) {
            const mKey = side === -1 ? 'mirror_right' : 'mirror_left';
            const mx = side * (cW / 2 + 0.22 * S);
            addBoxTo(mKey, 0.32 * S, 0.06 * S, 0.38 * S, side * (cW / 2 + 0.08 * S), topY - 0.32 * S, frontZ + 0.16 * S, blackTrimMat);
            addBoxTo(mKey, 0.16 * S, 0.52 * S, 0.14 * S, mx, topY - 0.56 * S, frontZ + 0.30 * S, blackTrimMat);
            if (side === -1) {
                addBoxTo(mKey, 0.10 * S, 0.26 * S, 0.03 * S, mx, topY - 0.56 * S, frontZ + 0.37 * S, yellowAccentMat);
            }
        }

        // 3. Continuous flush dark-tinted side window bands + slim black mullions
        if (destructible) {
            addWinTo('driver_front', 0.05 * S, winH, 5.5 * S, (cW / 2) + 0.005 * S, winY, 2.8 * S);
            addWinTo('driver_rear', 0.05 * S, winH, 5.5 * S, (cW / 2) + 0.005 * S, winY, -3.0 * S);
            addWinTo('curb_front', 0.05 * S, winH, 2.8 * S, -(cW / 2) - 0.005 * S, winY, 4.3 * S);
            addWinTo('curb_mid', 0.05 * S, winH, 4.1 * S, -(cW / 2) - 0.005 * S, winY, 0.7 * S);
            addWinTo('curb_rear', 0.05 * S, winH, 4.3 * S, -(cW / 2) - 0.005 * S, winY, -3.6 * S);
        } else {
            VehicleGenerator._addWindow(chassis, 0.05 * S, winH, cD - 0.7 * S, (cW / 2) + 0.005 * S, winY, -0.05 * S);
            VehicleGenerator._addWindow(chassis, 0.05 * S, winH, cD - 0.7 * S, -(cW / 2) - 0.005 * S, winY, -0.05 * S);
        }

        // Slim vertical black mullions dividing the side glass panes
        for (const mz of [4.2, 2.3, -0.6, -2.5, -4.3]) {
            const dKey = mz >= 0 ? 'driver_front' : 'driver_rear';
            const cKey = mz > 2.8 ? 'curb_front' : (mz > -1.4 ? 'curb_mid' : 'curb_rear');
            addBoxTo(dKey, 0.07 * S, winH + 0.04 * S, 0.07 * S, (cW / 2) + 0.01 * S, winY, mz * S, blackTrimMat);
            addBoxTo(cKey, 0.07 * S, winH + 0.04 * S, 0.07 * S, -(cW / 2) - 0.01 * S, winY, mz * S, blackTrimMat);
        }

        // Curb side (-X): Full-height glazed front boarding door (z = +4.95*S) + yellow step edge
        addBoxTo('curb_front', 0.06 * S, cH * 0.86, 1.15 * S, curbX, chassisY - 0.05 * S, 4.95 * S, blackTrimMat);
        addWinTo('curb_front', 0.08 * S, cH * 0.78, 0.96 * S, curbX - 0.005 * S, chassisY - 0.04 * S, 4.95 * S);
        addBoxTo('curb_front', 0.08 * S, 0.06 * S, 1.05 * S, curbX - 0.005 * S, bottomY + 0.04 * S, 4.95 * S, yellowAccentMat);

        // Curb side (-X): Tall double middle exit doors (z = +0.55*S) with iconic orange vertical trim!
        const midDoorZ = 0.55 * S;
        addBoxTo('curb_mid', 0.06 * S, cH * 0.86, 1.55 * S, curbX, chassisY - 0.05 * S, midDoorZ, blackTrimMat);
        addWinTo('curb_mid', 0.08 * S, cH * 0.78, 1.38 * S, curbX - 0.005 * S, chassisY - 0.04 * S, midDoorZ);
        addBoxTo('curb_mid', 0.09 * S, cH * 0.78, 0.06 * S, curbX - 0.01 * S, chassisY - 0.04 * S, midDoorZ, orangeDoorMat);
        addBoxTo('curb_mid', 0.09 * S, 0.06 * S, 1.44 * S, curbX - 0.01 * S, chassisY + cH * 0.35, midDoorZ, orangeDoorMat);

        // Side amber LED destination sign ("Västtrafik") + side livery decals
        if (vtTex) {
            const sideLedMat = new THREE.MeshStandardMaterial({
                map: vtTex.sideLed,
                emissive: 0xff941a,
                emissiveMap: vtTex.sideLed,
                emissiveIntensity: 1.25,
                roughness: 0.25
            });
            const sideLed = new THREE.Mesh(new THREE.PlaneGeometry(1.15 * S, 0.26 * S), sideLedMat);
            sideLed.rotation.y = -Math.PI / 2;
            addMeshTo('curb_mid', sideLed, curbX - 0.03 * S, topY - 0.42 * S, 2.35 * S);

            const livMatR = new THREE.MeshStandardMaterial({ map: vtTex.sideLiveryRight, transparent: true, roughness: 0.45, depthWrite: false });
            const livRight = new THREE.Mesh(new THREE.PlaneGeometry(cD * 0.86, cH * 0.38), livMatR);
            livRight.rotation.y = -Math.PI / 2;
            addMeshTo('curb_rear', livRight, -(cW / 2) - 0.012 * S, bottomY + cH * 0.21, -0.45 * S);

            const livMatL = new THREE.MeshStandardMaterial({ map: vtTex.sideLiveryLeft, transparent: true, roughness: 0.45, depthWrite: false });
            const livLeft = new THREE.Mesh(new THREE.PlaneGeometry(cD * 0.86, cH * 0.38), livMatL);
            livLeft.rotation.y = Math.PI / 2;
            addMeshTo('driver_rear', livLeft, (cW / 2) + 0.012 * S, bottomY + cH * 0.21, -0.45 * S);
        }

        // 4. Rear face (-Z): tinted rear window, glowing "159" amber LED display, and low red taillights
        addWinTo('rear_wall', cW - 0.35 * S, 0.92 * S, 0.06 * S, 0, chassisY + 0.38 * S, -frontZ - 0.005 * S);
        if (vtTex) {
            const backLedMat = new THREE.MeshStandardMaterial({
                map: vtTex.backLed,
                emissive: 0xff941a,
                emissiveMap: vtTex.backLed,
                emissiveIntensity: 1.2,
                roughness: 0.25
            });
            const backLed = new THREE.Mesh(new THREE.PlaneGeometry(0.95 * S, 0.38 * S), backLedMat);
            backLed.rotation.y = Math.PI;
            addMeshTo('rear_wall', backLed, 0, topY - 0.34 * S, -frontZ - 0.04 * S);
        }
        const blMeshes: THREE.Mesh[] = [];
        for (const side of [-1, 1]) {
            const bl = new THREE.Mesh(SHARED_GEOMETRIES.box, MATERIALS.vehicleBrakeLight);
            bl.scale.set(0.18 * S, 0.52 * S, 0.05 * S);
            bl.name = side < 0 ? 'brake_light_left' : 'brake_light_right';
            addMeshTo('rear_wall', bl, side * (cW / 2 - 0.24 * S), bottomY + 0.62 * S, -frontZ - 0.02 * S);
            blMeshes.push(bl);
        }
        root.userData.lights.brake = { material: MATERIALS.vehicleBrakeLight, meshes: blMeshes };

        // 5. Two-axle Volvo bus wheels with bright metallic silver rims & dark wheel wells
        const wheelR = 0.64 * S;
        const wheelW = 0.56 * S;
        const wheelX = 1.54 * S;
        const frontWheelZ = 3.55 * S;
        const rearWheelZ = -3.35 * S;

        if (destructible) {
            const wheelDefs: Array<[string, number, number]> = [
                ['wheel_fr', -wheelX, frontWheelZ],
                ['wheel_fl', wheelX, frontWheelZ],
                ['wheel_rr', -wheelX, rearWheelZ],
                ['wheel_rl', wheelX, rearWheelZ]
            ];
            for (const [wKey, wx, wz] of wheelDefs) {
                const side = wx < 0 ? -1 : 1;
                definePart(wKey, wx, wheelR, wz, 34, 0.52, true);
                const wGroup = partMap[wKey].group;
                const tire = new THREE.Mesh(SHARED_GEOMETRIES.tire16, MATERIALS.vehicleTire);
                tire.rotation.z = Math.PI / 2;
                tire.scale.set(wheelR, wheelW, wheelR);
                tire.castShadow = true;
                wGroup.add(tire);

                const hub = new THREE.Mesh(SHARED_GEOMETRIES.tire12, chromeMat);
                hub.rotation.z = Math.PI / 2;
                hub.scale.set(wheelR * 0.56, 0.08 * S, wheelR * 0.56);
                hub.position.set(side * (wheelW * 0.48), 0, 0);
                wGroup.add(hub);

                // Dark wheel arch housing attached to nearest flank
                const archKey = side < 0 ? (wz > 0 ? 'curb_front' : 'curb_rear') : (wz > 0 ? 'driver_front' : 'driver_rear');
                addBoxTo(archKey, 0.14 * S, 1.05 * S, 1.55 * S, side * (cW / 2 - 0.04 * S), wheelR + 0.08 * S, wz, blackTrimMat);
            }
            root.userData.destructibleParts = destructibleParts;
            root.userData.material = MaterialType.METAL;
            return root;
        }

        VehicleGenerator._addTires(root, 4, wheelR, wheelW, wheelX, frontWheelZ, rearWheelZ);
        for (const wz of [frontWheelZ, rearWheelZ]) {
            for (const side of [-1, 1]) {
                VehicleGenerator._addPart(chassis, 0.14 * S, 1.05 * S, 1.55 * S, side * (cW / 2 - 0.04 * S), wheelR + 0.08 * S, wz, blackTrimMat);
                const hub = new THREE.Mesh(SHARED_GEOMETRIES.tire12, chromeMat);
                hub.rotation.z = Math.PI / 2;
                hub.scale.set(wheelR * 0.56, 0.08 * S, wheelR * 0.56);
                hub.position.set(side * (wheelX + wheelW * 0.48), wheelR, wz);
                root.add(hub);
            }
        }

        if (addSnow) VehicleGenerator._addSnow(chassis, cW * 0.94, 0.14 * S, cD * 0.96, 0, topY + 0.06 * S, 0);

        return VehicleGenerator._finalize(root);
    },

    createTractor: (colorOverride?: number, addSnow: boolean = true) => {
        const root = new THREE.Group();
        const chassis = new THREE.Group();
        root.add(chassis);
        root.userData.chassis = chassis;

        const mat = VehicleGenerator._getVehicleMaterial(colorOverride ?? 0xcc2222);

        const cW = 1.4 * S; const cH = 0.8 * S; const cD = 1.5 * S;
        const groundClearance = 0.6 * S;
        const bonnetY = groundClearance + (cH / 2);

        VehicleGenerator._addPart(chassis, cW, cH, cD, 0, bonnetY, 0.5 * S, mat);

        const cabH = 1.8 * S;
        const cabY = groundClearance + (cabH / 2) + 0.2 * S;
        VehicleGenerator._addPart(chassis, 1.8 * S, cabH, 1.2 * S, 0, cabY, -0.65 * S, mat);

        VehicleGenerator._addWindow(chassis, 1.6 * S, 1.0 * S, 0.05 * S, 0, cabY, -0.05 * S);
        VehicleGenerator._addWindow(chassis, 0.05 * S, 1.0 * S, 0.8 * S, 0.9 * S, cabY, -0.65 * S);
        VehicleGenerator._addWindow(chassis, 0.05 * S, 1.0 * S, 0.8 * S, -0.9 * S, cabY, -0.65 * S);

        const addT = (isFront: boolean, tx: number, tz: number) => {
            const geo = isFront ? SHARED_GEOMETRIES.tire12 : SHARED_GEOMETRIES.tire16;
            const m = new THREE.Mesh(geo, MATERIALS.vehicleTire);
            m.rotation.z = Math.PI / 2;
            const r = (isFront ? 0.45 : 0.8) * S;
            const w = (isFront ? 0.45 : 0.7) * S;
            m.scale.set(r, w, r);
            m.position.set(tx * S, r, tz * S);
            m.castShadow = true;
            root.add(m);
        };

        addT(true, 0.85, 1.4); addT(true, -0.85, 1.4);
        addT(false, 1.1, -0.8); addT(false, -1.1, -0.8);

        VehicleGenerator._addLights(chassis, root, cW, cH, cD, bonnetY, 0.5 * S);

        return VehicleGenerator._finalize(root);
    },

    createTimberTruck: (colorOverride?: number, addSnow: boolean = true) => {
        const root = new THREE.Group();
        const chassis = new THREE.Group();
        root.add(chassis);
        root.userData.chassis = chassis;

        const mat = VehicleGenerator._getVehicleMaterial(colorOverride ?? 0x4a5c4a);

        const cW = 2.6 * S; const cH = 0.8 * S; const cD = 12.0 * S;
        const groundClearance = 0.6 * S;
        const chassisY = groundClearance + (cH / 2);

        VehicleGenerator._addPart(chassis, cW, cH, cD, 0, chassisY, 0, mat);

        const cabH = 1.8 * S;
        const cabY = chassisY + (cH / 2) + (cabH / 2);
        VehicleGenerator._addPart(chassis, 2.4 * S, cabH, 2.5 * S, 0, cabY, 4.7 * S, mat);

        VehicleGenerator._addWindow(chassis, 2.0 * S, 1.0 * S, 0.05 * S, 0, cabY + 0.1 * S, 5.96 * S);
        VehicleGenerator._addWindow(chassis, 0.05 * S, 1.0 * S, 1.2 * S, 1.21 * S, cabY + 0.1 * S, 4.7 * S);
        VehicleGenerator._addWindow(chassis, 0.05 * S, 1.0 * S, 1.2 * S, -1.21 * S, cabY + 0.1 * S, 4.7 * S);

        VehicleGenerator._addTires(root, 6, 0.6 * S, 0.6 * S, 1.3 * S, 4.5 * S, -4.5 * S, -3.0 * S);
        VehicleGenerator._addLights(chassis, root, cW, cH, cD, chassisY);
        VehicleGenerator._addBrakeLights(chassis, root, cW, cH, cD, chassisY);

        import('./ObjectGenerator').then(({ ObjectGenerator }) => {
            const logs = ObjectGenerator.createTimberPile(1.0);
            logs.position.set(0, chassisY + (cH / 2) + 0.2 * S, -1.5 * S);
            logs.rotation.set(0, Math.PI, 0);
            logs.scale.set(1.5 * S, 1.5 * S, 1.5 * S);
            chassis.add(logs);
        });

        return VehicleGenerator._finalize(root);
    },

    createVehicle: (type: VehicleID = VehicleID.STATION_WAGON, colorOverride?: number, addSnow: boolean = true): THREE.Group => {
        if (type === VehicleID.POLICE) return VehicleGenerator.createPoliceCar(colorOverride, addSnow);
        if (type === VehicleID.AMBULANCE) return VehicleGenerator.createAmbulance(colorOverride, addSnow);
        if (type === VehicleID.BUS) return VehicleGenerator.createBus(colorOverride, addSnow);
        if (type === VehicleID.TRACTOR) return VehicleGenerator.createTractor(colorOverride, addSnow);
        if (type === VehicleID.TIMBER_TRUCK) return VehicleGenerator.createTimberTruck(colorOverride, addSnow);
        if (type === VehicleID.SEDAN) return VehicleGenerator.createSedan(colorOverride, addSnow);
        return VehicleGenerator.createStationWagon(colorOverride, addSnow);
    },

    // --- INTERNAL HELPERS ---

    _getVehicleMaterial: (color: number) => {
        if (!vehicleBodyCache[color]) {
            const mat = patchWinterSnowMaterial(
                (MATERIALS.vehicleBody as THREE.MeshStandardMaterial).clone(),
                { threshold: 0.65, softness: 0.18, strength: 0.82 }
            );
            mat.color.setHex(color);
            mat.userData.isSharedAsset = true;
            vehicleBodyCache[color] = mat;
        }
        return vehicleBodyCache[color];
    },

    _addPart: (group: THREE.Group, w: number, h: number, d: number, x: number, y: number, z: number, mat: THREE.Material) => {
        const mesh = new THREE.Mesh(SHARED_GEOMETRIES.box, mat);
        mesh.scale.set(w, h, d);
        mesh.position.set(x, y, z);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        group.add(mesh);
        return mesh;
    },

    _addWindow: (group: THREE.Group, w: number, h: number, d: number, x: number, y: number, z: number) => {
        const mesh = new THREE.Mesh(SHARED_GEOMETRIES.box, MATERIALS.vehicleWindow);
        mesh.scale.set(w, h, d);
        mesh.position.set(x, y, z);
        group.add(mesh);
        return mesh;
    },

    _addTires: (group: THREE.Group, count: number, radius: number, width: number, x: number, z: number, rearZ: number, midZ?: number) => {
        const addT = (tx: number, tz: number) => {
            const m = new THREE.Mesh(SHARED_GEOMETRIES.tire16, MATERIALS.vehicleTire);
            m.rotation.z = Math.PI / 2;
            m.scale.set(radius, width, radius);
            m.position.set(tx, radius, tz);
            m.castShadow = true;
            group.add(m);
        };
        addT(x, z); addT(-x, z);
        addT(x, rearZ); addT(-x, rearZ);
        if (count === 6 && midZ !== undefined) {
            addT(x, midZ); addT(-x, midZ);
        }
    },

    _addLights: (chassis: THREE.Group, root: THREE.Group, cW: number, cH: number, cD: number, yCenter: number, zOffset: number = 0) => {
        const xOffset = (cW / 2) - (0.2 * S);
        const yPos = yCenter + (cH / 2) - (0.15 * S);
        const zPos = (cD / 2) + zOffset;

        const createL = (xPos: number) => {
            const glow = new THREE.Mesh(SHARED_GEOMETRIES.sphere, MATERIALS.vehicleHeadlight);
            glow.scale.setScalar(0.15 * S);
            glow.position.set(xPos, yPos, zPos);
            glow.name = 'headlights';
            chassis.add(glow);
            return glow;
        };

        const left = createL(-xOffset);
        const right = createL(xOffset);

        if (!root.userData.lights) root.userData.lights = {};
        root.userData.lights.headlights = { material: MATERIALS.vehicleHeadlight, meshes: [left, right] };
    },

    _addBrakeLights: (chassis: THREE.Group, root: THREE.Group, cW: number, cH: number, cD: number, yCenter: number) => {
        const xOffset = (cW / 2) - (0.3 * S);
        const yPos = yCenter + (cH / 2) - (0.15 * S);
        const zPos = -(cD / 2 + 0.01);

        const createL = (xPos: number) => {
            const glow = new THREE.Mesh(SHARED_GEOMETRIES.box, MATERIALS.vehicleBrakeLight);
            glow.scale.set(0.4 * S, 0.2 * S, 0.01);
            glow.position.set(xPos, yPos, zPos);
            glow.name = xPos < 0 ? 'brake_light_left' : 'brake_light_right';
            chassis.add(glow);
            return glow;
        };

        const left = createL(-xOffset);
        const right = createL(xOffset);

        if (!root.userData.lights) root.userData.lights = {};
        root.userData.lights.brake = { material: MATERIALS.vehicleBrakeLight, meshes: [left, right] };
    },

    _addSirens: (chassis: THREE.Group, root: THREE.Group, x: number, y: number, z: number, enableBlinking: boolean = false) => {
        VehicleGenerator._addPart(chassis, 0.8 * S, 0.15 * S, 0.4 * S, x, y + 0.05 * S, z, MATERIALS.vehicleSirenBase);

        const blue = new THREE.Mesh(SHARED_GEOMETRIES.box, MATERIALS.vehicleSirenBlue);
        blue.scale.set(0.3 * S, 0.1 * S, 0.15 * S);
        blue.position.set(x + 0.2 * S, y + 0.15 * S, z);
        blue.name = 'siren_blue';
        chassis.add(blue);

        const red = new THREE.Mesh(SHARED_GEOMETRIES.box, MATERIALS.vehicleSirenRed);
        red.scale.set(0.3 * S, 0.1 * S, 0.15 * S);
        red.position.set(x - 0.2 * S, y + 0.15 * S, z);
        red.name = 'siren_red';
        chassis.add(red);

        if (enableBlinking) {
            root.userData.sirenOn = false;
            if (!root.userData.lights) root.userData.lights = {};
            root.userData.lights.siren = { materialBlue: MATERIALS.vehicleSirenBlue, materialRed: MATERIALS.vehicleSirenRed, blueMesh: blue, redMesh: red };
        }
    },

    _addSnow: (group: THREE.Group, w: number, h: number, d: number, x: number, y: number, z: number = 0) => {
        const snow = new THREE.Mesh(SHARED_GEOMETRIES.box, MATERIALS.snow);
        snow.scale.set(w * 1.05, h, d * 1.05);
        snow.position.set(x, y, z);
        group.add(snow);
    },

    _finalize: (root: THREE.Group) => {
        // Merge unnamed static chassis parts sharing identical material (e.g., 14 bus windows -> 1 draw call, bumpers -> 1 draw call!)
        // Named/interactive parts (headlights, brake_light_*, siren_*) and tires stay untouched.
        const chassis = root.userData.chassis as THREE.Group | undefined;
        if (chassis) {
            const byMat = new Map<THREE.Material, THREE.Mesh[]>();
            for (let i = 0; i < chassis.children.length; i++) {
                const child = chassis.children[i];
                if (
                    child instanceof THREE.Mesh &&
                    !child.name &&
                    child.geometry === SHARED_GEOMETRIES.box &&
                    !Array.isArray(child.material)
                ) {
                    let list = byMat.get(child.material);
                    if (!list) {
                        list = [];
                        byMat.set(child.material, list);
                    }
                    list.push(child);
                }
            }

            byMat.forEach((meshes, mat) => {
                if (meshes.length < 2) return;
                const geos: THREE.BufferGeometry[] = [];
                let castShadow = false;
                let receiveShadow = false;
                for (let i = 0; i < meshes.length; i++) {
                    const m = meshes[i];
                    m.updateMatrix();
                    const g = m.geometry.clone();
                    g.applyMatrix4(m.matrix);
                    geos.push(g);
                    if (m.castShadow) castShadow = true;
                    if (m.receiveShadow) receiveShadow = true;
                    chassis.remove(m);
                }
                const merged = BufferGeometryUtils.mergeGeometries(geos, false);
                for (let i = 0; i < geos.length; i++) geos[i].dispose();
                if (merged) {
                    const mergedMesh = new THREE.Mesh(merged, mat);
                    mergedMesh.castShadow = castShadow;
                    mergedMesh.receiveShadow = receiveShadow;
                    chassis.add(mergedMesh);
                }
            });
        }

        // Merge static tires & hubcaps on root by material (4-6 tires -> 1 draw call, castShadow=false since chassis casts full vehicle shadow!)
        const rootByMat = new Map<THREE.Material, THREE.Mesh[]>();
        for (let i = 0; i < root.children.length; i++) {
            const child = root.children[i];
            if (child instanceof THREE.Mesh && !child.name && !Array.isArray(child.material)) {
                let list = rootByMat.get(child.material);
                if (!list) {
                    list = [];
                    rootByMat.set(child.material, list);
                }
                list.push(child);
            }
        }
        rootByMat.forEach((meshes, mat) => {
            if (meshes.length < 2) return;
            const geos: THREE.BufferGeometry[] = [];
            for (let i = 0; i < meshes.length; i++) {
                const m = meshes[i];
                m.updateMatrix();
                const g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
                if (!g.attributes.normal) g.computeVertexNormals();
                if (!g.attributes.uv) {
                    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
                }
                g.applyMatrix4(m.matrix);
                geos.push(g);
                root.remove(m);
            }
            const merged = BufferGeometryUtils.mergeGeometries(geos, false);
            for (let i = 0; i < geos.length; i++) geos[i].dispose();
            if (merged) {
                const mergedMesh = new THREE.Mesh(merged, mat);
                mergedMesh.castShadow = false;
                mergedMesh.receiveShadow = true;
                root.add(mergedMesh);
            }
        });

        root.userData.material = MaterialType.METAL;
        return root;
    }
};
