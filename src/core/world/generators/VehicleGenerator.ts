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

    createBus: (colorOverride?: number, addSnow: boolean = true) => {
        const root = new THREE.Group();
        const chassis = new THREE.Group();
        root.add(chassis);
        root.userData.chassis = chassis;

        const mat = VehicleGenerator._getVehicleMaterial(colorOverride ?? 0x009ddb);

        const cW = 3.5 * S; const cH = 2.5 * S; const cD = 12.0 * S;
        const groundClearance = 0.5 * S;
        const chassisY = groundClearance + (cH / 2);

        VehicleGenerator._addPart(chassis, cW, cH, cD, 0, chassisY, 0, mat);

        const frontSign = createSignMesh("159 DALSJÖFORS", 2.0 * S, 0.5 * S, '#ffaa00', '#000000');
        frontSign.position.set(0, chassisY + 1.0 * S, (cD / 2) + 0.01);
        chassis.add(frontSign);

        VehicleGenerator._addWindow(chassis, 3.1 * S, 1.2 * S, 0.05 * S, 0, chassisY + 0.1 * S, cD / 2);

        for (let i = 0; i < 6; i++) {
            const zPos = 5.0 * S - i * 2.0 * S;
            VehicleGenerator._addWindow(chassis, 0.05 * S, 1.0 * S, 1.5 * S, (cW / 2) + 0.01, chassisY + 0.2 * S, zPos);
            VehicleGenerator._addWindow(chassis, 0.05 * S, 1.0 * S, 1.5 * S, -(cW / 2) - 0.01, chassisY + 0.2 * S, zPos);
        }

        const backSign = createSignMesh("159", 0.8 * S, 0.4 * S, '#ffaa00', '#000000');
        backSign.position.set(0, chassisY + 1.0 * S, -(cD / 2) - 0.01);
        backSign.rotation.y = Math.PI;
        chassis.add(backSign);

        VehicleGenerator._addWindow(chassis, 3.1 * S, 0.8 * S, 0.05 * S, 0, chassisY + 0.3 * S, -(cD / 2));

        VehicleGenerator._addTires(root, 6, 0.65 * S, 0.6 * S, 1.55 * S, 4.5 * S, -4.5 * S, -2.5 * S);

        VehicleGenerator._addLights(chassis, root, cW, cH, cD, chassisY);
        VehicleGenerator._addBrakeLights(chassis, root, cW, cH, cD, chassisY);

        if (addSnow) VehicleGenerator._addSnow(chassis, cW, 0.15 * S, cD, 0, chassisY + (cH / 2), 0);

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

        root.userData.material = MaterialType.METAL;
        return root;
    }
};
