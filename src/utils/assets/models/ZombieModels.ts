import * as THREE from 'three';
import * as BufferGeometryUtils from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { GEOMETRY } from '../geometry';
import { MATERIALS } from '../materials';
import { EnemyType } from '../../../entities/enemies/EnemyTypes';

const _tmpColor = new THREE.Color();
const _tmpMatrix = new THREE.Matrix4();
const _tmpPos = new THREE.Vector3();
const _tmpEuler = new THREE.Euler();
const _tmpQuat = new THREE.Quaternion();
const _tmpScale = new THREE.Vector3();

/**
 * Helper to create a positioned, rotated, scaled, vertex-colored non-indexed BufferGeometry part
 * ready for Zero-GC merging into a single InstancedMesh-compatible BufferGeometry.
 */
function buildColoredPart(
    srcGeo: THREE.BufferGeometry,
    colorHex: number,
    x: number, y: number, z: number,
    rx = 0, ry = 0, rz = 0,
    sx = 1, sy = 1, sz = 1
): THREE.BufferGeometry {
    const geo = srcGeo.index ? srcGeo.toNonIndexed() : srcGeo.clone();
    // Strip UV if missing on some primitives to guarantee mergeGeometries compatibility
    if (geo.getAttribute('uv')) geo.deleteAttribute('uv');

    _tmpPos.set(x, y, z);
    _tmpEuler.set(rx, ry, rz);
    _tmpQuat.setFromEuler(_tmpEuler);
    _tmpScale.set(sx, sy, sz);
    _tmpMatrix.compose(_tmpPos, _tmpQuat, _tmpScale);
    geo.applyMatrix4(_tmpMatrix);

    const count = geo.attributes.position.count;
    const colors = new Float32Array(count * 3);
    _tmpColor.setHex(colorHex);
    for (let i = 0; i < count; i++) {
        colors[i * 3] = _tmpColor.r;
        colors[i * 3 + 1] = _tmpColor.g;
        colors[i * 3 + 2] = _tmpColor.b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    return geo;
}

/**
 * Builds a low-poly 3D zombie geometry with feet at y = -1.0 (matching EnemyAnimator baseY = 1.0 * scale)
 * and total height ~2.35-2.65 units so zombies scale menacingly next to players.
 */
function createZombieTypeGeometry(type: EnemyType): THREE.BufferGeometry {
    const parts: THREE.BufferGeometry[] = [];
    const box = new THREE.BoxGeometry(1, 1, 1);
    const cyl = new THREE.CylinderGeometry(0.5, 0.45, 1, 7, 3);
    const ico = new THREE.IcosahedronGeometry(0.5, 1);
    const dod = new THREE.DodecahedronGeometry(0.5, 0);

    const push = (
        g: THREE.BufferGeometry,
        c: number,
        x: number, y: number, z: number,
        rx = 0, ry = 0, rz = 0,
        sx = 1, sy = 1, sz = 1
    ) => {
        parts.push(buildColoredPart(g, c, x, y, z, rx, ry, rz, sx, sy, sz));
    };

    if (type === EnemyType.RUNNER) {
        // --- RUNNER: Gaunt, hunched-forward feral sprinter with long clawed arms ---
        const skin = 0x7ca66c;
        const rags = 0x3b4238;
        const pants = 0x2a2d33;
        const eye = 0xffdd33;

        // Legs (feet at y = -1.0)
        push(cyl, pants, -0.16, -0.52, -0.08, 0.25, 0, 0, 0.20, 0.92, 0.20);
        push(cyl, pants, 0.16, -0.52, 0.12, -0.25, 0, 0, 0.20, 0.92, 0.20);
        push(box, 0x262220, -0.16, -0.94, -0.12, 0, 0, 0, 0.18, 0.12, 0.28);
        push(box, 0x262220, 0.16, -0.94, 0.16, 0, 0, 0, 0.18, 0.12, 0.28);

        // Lean hunched torso
        push(cyl, rags, 0, 0.25, 0.12, 0.42, 0, 0, 0.50, 0.85, 0.36);
        // Exposed spine / ribs accent
        push(box, 0xb8b29a, 0, 0.32, -0.08, 0.42, 0, 0, 0.12, 0.50, 0.08);

        // Gaunt feral head thrust forward
        push(ico, skin, 0, 0.82, 0.38, 0.15, 0, 0, 0.44, 0.48, 0.46);
        push(box, 0x452020, 0, 0.67, 0.56, 0.2, 0, 0, 0.16, 0.10, 0.10); // Gaping jaw
        push(box, eye, -0.09, 0.86, 0.59, 0, 0, 0, 0.06, 0.04, 0.04);
        push(box, eye, 0.09, 0.86, 0.59, 0, 0, 0, 0.06, 0.04, 0.04);

        // Long reaching clawed arms
        for (const s of [-1, 1]) {
            push(cyl, rags, s * 0.34, 0.48, 0.24, -0.85, 0, s * 0.12, 0.15, 0.50, 0.15);
            push(cyl, skin, s * 0.36, 0.28, 0.62, -1.25, 0, 0, 0.13, 0.48, 0.13);
            push(dod, skin, s * 0.36, 0.18, 0.88, 0, 0, 0, 0.16, 0.14, 0.24);
        }
    } else if (type === EnemyType.TANK) {
        // --- TANK: Massive broad-shouldered armored brute with club fists ---
        const skin = 0x5c758a;
        const armor = 0x2d3a4a;
        const accent = 0x4a5968;
        const pants = 0x262c34;
        const eye = 0xff4422;

        // Heavy pillar legs (feet at y = -1.0)
        push(cyl, pants, -0.26, -0.52, 0, 0, 0, 0.05, 0.34, 0.92, 0.34);
        push(cyl, pants, 0.26, -0.52, 0, 0, 0, -0.05, 0.34, 0.92, 0.34);
        push(box, 0x22201e, -0.26, -0.92, 0.06, 0, 0, 0, 0.28, 0.16, 0.38);
        push(box, 0x22201e, 0.26, -0.92, 0.06, 0, 0, 0, 0.28, 0.16, 0.38);

        // Huge muscular torso & tactical armor plates
        push(cyl, armor, 0, 0.35, 0.02, 0.12, 0, 0, 0.95, 1.05, 0.68);
        push(box, accent, 0, 0.52, 0.34, 0.1, 0, 0, 0.68, 0.52, 0.16);   // Chest plate
        push(dod, accent, -0.52, 0.78, 0.04, 0, 0, 0.2, 0.46, 0.36, 0.44); // Left pauldron
        push(dod, accent, 0.52, 0.78, 0.04, 0, 0, -0.2, 0.46, 0.36, 0.44); // Right pauldron

        // Small hunched brutish head set low between shoulders
        push(ico, skin, 0, 0.98, 0.22, 0, 0, 0, 0.48, 0.46, 0.48);
        push(box, eye, -0.10, 1.01, 0.44, 0, 0, 0, 0.07, 0.045, 0.04);
        push(box, eye, 0.10, 1.01, 0.44, 0, 0, 0, 0.07, 0.045, 0.04);

        // Massive club arms
        for (const s of [-1, 1]) {
            push(cyl, skin, s * 0.58, 0.42, 0.12, -0.45, 0, s * 0.14, 0.30, 0.58, 0.30);
            push(cyl, skin, s * 0.60, 0.06, 0.38, -0.95, 0, 0, 0.28, 0.52, 0.28);
            push(dod, skin, s * 0.60, -0.06, 0.64, 0, 0, 0, 0.34, 0.34, 0.34); // Giant fist
        }
    } else if (type === EnemyType.BLOATER) {
        // --- BLOATER: Grotesque swollen toxic zombie covered in glowing pustules ---
        const skin = 0x768c54;
        const belly = 0x9ab34d;
        const pustule = 0xd8ff44;
        const rags = 0x3f4733;

        // Wide stubby legs (feet at y = -1.0)
        push(cyl, rags, -0.26, -0.56, 0, 0, 0, 0.08, 0.30, 0.85, 0.30);
        push(cyl, rags, 0.26, -0.56, 0, 0, 0, -0.08, 0.30, 0.85, 0.30);
        push(box, 0x26241f, -0.26, -0.93, 0.04, 0, 0, 0, 0.24, 0.14, 0.34);
        push(box, 0x26241f, 0.26, -0.93, 0.04, 0, 0, 0, 0.24, 0.14, 0.34);

        // Swollen distended torso & toxic belly
        push(ico, belly, 0, 0.22, 0.18, 0, 0, 0, 1.15, 1.05, 1.08);
        push(cyl, rags, 0, 0.58, -0.06, 0.15, 0, 0, 0.72, 0.55, 0.62);

        // Glowing toxic boils / pustules
        push(dod, pustule, -0.26, 0.32, 0.62, 0, 0, 0, 0.30, 0.30, 0.26);
        push(dod, pustule, 0.22, 0.14, 0.64, 0, 0, 0, 0.34, 0.32, 0.28);
        push(dod, pustule, 0.04, 0.52, 0.54, 0, 0, 0, 0.24, 0.24, 0.24);
        push(dod, pustule, -0.34, 0.68, -0.22, 0, 0, 0, 0.28, 0.28, 0.28);
        push(dod, pustule, 0.32, 0.45, -0.30, 0, 0, 0, 0.26, 0.26, 0.26);

        // Swollen head tilted sideways
        push(ico, skin, 0.06, 1.02, 0.16, 0.1, 0, -0.22, 0.52, 0.50, 0.50);
        push(box, pustule, -0.05, 1.04, 0.40, 0, 0, 0, 0.07, 0.05, 0.04);
        push(box, pustule, 0.15, 1.02, 0.40, 0, 0, 0, 0.07, 0.05, 0.04);

        // Mutated outstretched arms
        for (const s of [-1, 1]) {
            push(cyl, skin, s * 0.58, 0.48, 0.14, -0.65, 0, s * 0.28, 0.24, 0.52, 0.24);
            push(cyl, skin, s * 0.64, 0.20, 0.48, -1.15, 0, s * 0.1, 0.20, 0.46, 0.20);
        }
    } else {
        // --- WALKER (Default): Shambling frozen winter zombie in tattered coat ---
        const skin = 0x8ea38e;
        const coat = 0x4b403c;
        const coatDark = 0x362d2a;
        const pants = 0x2e3540;
        const eye = 0xff5544;

        // Stumbling legs (feet at y = -1.0)
        push(cyl, pants, -0.17, -0.52, 0.04, -0.10, 0, 0, 0.24, 0.92, 0.24);
        push(cyl, pants, 0.17, -0.52, -0.05, 0.12, 0, 0, 0.24, 0.92, 0.24);
        push(box, 0x2d241f, -0.17, -0.93, 0.08, 0, 0, 0, 0.20, 0.14, 0.30);
        push(box, 0x2d241f, 0.17, -0.93, -0.02, 0, 0, 0, 0.20, 0.14, 0.30);

        // Hunched tattered winter coat torso
        push(cyl, coat, 0, 0.32, 0.04, 0.18, 0, 0.04, 0.62, 0.92, 0.44);
        push(cyl, coatDark, 0, -0.06, 0.01, 0.05, 0, 0, 0.64, 0.34, 0.46); // Tattered coat hem

        // Tilted zombie head
        push(ico, skin, 0.04, 0.98, 0.18, 0.18, 0, -0.14, 0.48, 0.52, 0.48);
        push(box, 0x3b1c1c, 0.04, 0.82, 0.39, 0.15, 0, 0, 0.16, 0.08, 0.08); // Open mouth
        push(box, eye, -0.06, 1.01, 0.40, 0, 0, 0, 0.06, 0.04, 0.04);
        push(box, eye, 0.13, 0.99, 0.40, 0, 0, 0, 0.06, 0.04, 0.04);

        // Classic outstretched zombie arms reaching forward
        push(cyl, coat, -0.39, 0.52, 0.22, -1.15, 0, 0.10, 0.19, 0.46, 0.19);
        push(cyl, skin, -0.40, 0.40, 0.58, -1.35, 0, 0, 0.16, 0.44, 0.16);
        push(dod, skin, -0.40, 0.35, 0.82, 0, 0, 0, 0.18, 0.14, 0.22);

        push(cyl, coat, 0.39, 0.46, 0.20, -0.95, 0, -0.12, 0.19, 0.46, 0.19);
        push(cyl, skin, 0.40, 0.28, 0.54, -1.18, 0, 0, 0.16, 0.44, 0.16);
        push(dod, skin, 0.40, 0.22, 0.78, 0, 0, 0, 0.18, 0.14, 0.22);
    }

    box.dispose();
    cyl.dispose();
    ico.dispose();
    dod.dispose();

    const merged = BufferGeometryUtils.mergeGeometries(parts, false);
    for (let i = 0; i < parts.length; i++) parts[i].dispose();
    merged.computeVertexNormals();
    return merged;
}

// --- SHARED LOW-POLY VERTEX-COLORED ZOMBIE GEOMETRIES (Created once, Zero-GC) ---
export const ZOMBIE_GEOMETRIES: Record<number, THREE.BufferGeometry> = {
    [EnemyType.WALKER]: createZombieTypeGeometry(EnemyType.WALKER),
    [EnemyType.RUNNER]: createZombieTypeGeometry(EnemyType.RUNNER),
    [EnemyType.TANK]: createZombieTypeGeometry(EnemyType.TANK),
    [EnemyType.BLOATER]: createZombieTypeGeometry(EnemyType.BLOATER),
};

export const ZombieModels = {

    getGeometry: (typeKey: EnemyType | string): THREE.BufferGeometry => {
        const key = typeof typeKey === 'number' ? typeKey : EnemyType.WALKER;
        return ZOMBIE_GEOMETRIES[key] || ZOMBIE_GEOMETRIES[EnemyType.WALKER];
    },

    createZombie: (typeKey: EnemyType | string, typeData: any): THREE.Group => {
        const group = new THREE.Group();

        const bodyMat = new THREE.MeshStandardMaterial({
            color: 0xffffff,
            vertexColors: true,
            roughness: 0.82,
            metalness: 0.05,
            flatShading: true
        });

        const geo = ZombieModels.getGeometry(typeKey);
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
