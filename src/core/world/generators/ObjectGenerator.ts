import * as THREE from 'three';
import * as BufferGeometryUtils from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { MATERIALS, GEOMETRY, ModelFactory } from '../../../utils/assets';
import { EffectManager, EffectType, SubEffectType } from '../../../systems/EffectManager';
import { FXParticleType } from '../../../types/FXTypes';
import { SectorBuildContext, ChestType, TerminalType } from '../../../game/session/SectorTypes';
import { ZOMBIE_TYPES } from '../../../content/enemies/zombies';
import { EnemyType } from '../../../entities/enemies/EnemyTypes';
import { MaterialType } from '../../../content/environment';
import { GeneratorUtils } from './GeneratorUtils';
import { ColliderType } from '../CollisionResolution';
import { ResidentialGenerator } from './ResidentialGenerator';

// --- PERFORMANCE SCRATCHPADS (Zero-GC) ---
const _matrix = new THREE.Matrix4();
const _position = new THREE.Vector3();
const _scale = new THREE.Vector3();
const _rotation = new THREE.Euler();
const _quat = new THREE.Quaternion();
const _v1_og = new THREE.Vector3();

// Pre-allocate static effect offsets to prevent GC leaks
const _FIRE_LIGHT_OFFSET = new THREE.Vector3(0, 1.5, 0);
const _FIRE_FLAME_OFFSET = new THREE.Vector3(0, 0.5, 0);
const _FIRE_SPARK_OFFSET = new THREE.Vector3(0, 1.0, 0);
const _FIRE_SMOKE_OFFSET = new THREE.Vector3(0, 1.8, 0);

// --- CACHED ASSETS (ZERO-GC VRAM) ---
const SHARED_GEO = {
    box: new THREE.BoxGeometry(1, 1, 1),
    plane: new THREE.PlaneGeometry(1, 1),
    cylinder: new THREE.CylinderGeometry(1, 1, 1, 8),
    cone: new THREE.ConeGeometry(1, 1, 8),
    ring: new THREE.RingGeometry(0.8, 1.0, 32).rotateX(-Math.PI / 2),
    fencePost: new THREE.BoxGeometry(0.2, 1.2, 0.2),
    fenceRail: new THREE.BoxGeometry(0.1, 0.15, 1),
    meshFencePost: new THREE.BoxGeometry(0.12, 1, 0.12),
    meshFenceRail: new THREE.CylinderGeometry(0.04, 0.04, 1).rotateX(Math.PI / 2),
    log: new THREE.CylinderGeometry(0.3, 0.3, 6, 8).rotateX(Math.PI / 2),
    stalk: new THREE.PlaneGeometry(0.1, 1).translate(0, 0.5, 0),
    rock: new THREE.DodecahedronGeometry(1, 0),
    terminalBeam: new THREE.CylinderGeometry(0.6, 0.6, 8, 16, 1, true)
};
for (const geo of Object.values(SHARED_GEO)) {
    geo.userData.isSharedAsset = true;
}

// Unique geometries cache
let _scarecrowHeadGeo: THREE.SphereGeometry | null = null;
let _scarecrowShirtGeo: THREE.CylinderGeometry | null = null;
let _scarecrowHatGeo: THREE.ConeGeometry | null = null;
let _sharedNeonHeartGeo: THREE.ShapeGeometry | null = null;

let fenceMat: THREE.MeshStandardMaterial | null = null;
let streetLampConeGeo: THREE.ConeGeometry | null = null;
let streetLampConeMat: THREE.MeshBasicMaterial | null = null;
let _streetLampMetalGeo: THREE.BufferGeometry | null = null;
const _fenceGeoCache: Record<string, THREE.BufferGeometry> = {};
const _meshFenceFrameCache: Record<string, THREE.BufferGeometry> = {};


const neonHeartCache: Record<number, THREE.MeshBasicMaterial> = {};
const terminalMaterialCache: Record<string, THREE.MeshBasicMaterial> = {};

// Material Caches
const brickCache: Record<number, THREE.MeshStandardMaterial> = {};
const containerCache: Record<number, THREE.MeshStandardMaterial> = {};
const woodCache: Record<number, THREE.MeshStandardMaterial> = {};
const concreteCache: Record<string, THREE.MeshStandardMaterial> = {};
const neonSignCache: Record<number, THREE.MeshStandardMaterial> = {};

const spriteTextureCache: Record<string, THREE.CanvasTexture> = {};

export const ObjectGenerator = {

    createTextSprite: (text: string) => {
        return GeneratorUtils.createTextSprite(text, spriteTextureCache, MATERIALS.textSprite);
    },

    createTextMesh: (text: string) => {
        return GeneratorUtils.createTextMesh(text, spriteTextureCache);
    },

    createChest: (type: ChestType = ChestType.STANDARD) => {
        const chest = new THREE.Group();
        const isBig = type === ChestType.BIG;

        if (isBig) chest.scale.set(1.5, 1.5, 1.5);

        const body = new THREE.Mesh(GEOMETRY.chestBody, isBig ? MATERIALS.chestBig : MATERIALS.chestStandard);
        body.position.y = 0.5;
        body.castShadow = true;
        chest.add(body);

        const lid = new THREE.Mesh(GEOMETRY.chestLid, isBig ? MATERIALS.chestBig : MATERIALS.chestStandard);
        lid.position.set(0, 1.0, -0.5);
        lid.name = "chestLid"; // Tagged for animation later
        lid.castShadow = true;
        chest.add(lid);

        // Glow
        const glowGeo = isBig ? GEOMETRY.chestBigGlow : GEOMETRY.chestGlow;
        const glowMat = isBig ? MATERIALS.chestBigGlow : MATERIALS.chestGlow;

        const chestGlow = new THREE.Mesh(glowGeo, glowMat);
        chestGlow.rotation.x = -Math.PI / 2;
        chestGlow.position.y = 0.08;
        chestGlow.name = 'chestGlow';
        chest.add(chestGlow);

        // Exclude the lid so it can be animated
        return GeneratorUtils.freeze(chest, ['chestLid']);
    },

    createLocomotive: () => {
        const group = new THREE.Group();

        // Classic Swedish heavy diesel freight locomotive (SJ T44 inspired):
        // Dark steel undercarriage + bogies + wheels + snowplow, deep SJ-red/orange body with yellow safety stripe, raised cab with windows & headlights
        const bodyMat = new THREE.MeshStandardMaterial({ color: 0xa82e24, roughness: 0.55, metalness: 0.25 });
        const stripeMat = new THREE.MeshStandardMaterial({ color: 0xd9a426, roughness: 0.5, metalness: 0.2 });
        const chassisMat = new THREE.MeshStandardMaterial({ color: 0x1e2024, roughness: 0.55, metalness: 0.65 });
        const roofMat = new THREE.MeshStandardMaterial({ color: 0x3b3f46, roughness: 0.6, metalness: 0.45 });
        const glassMat = new THREE.MeshStandardMaterial({ color: 0x17242e, emissive: 0x2a3d4d, emissiveIntensity: 0.35, roughness: 0.15, metalness: 0.7 });
        const lightMat = new THREE.MeshBasicMaterial({ color: 0xfff0c2 });

        const bodyGeos: THREE.BufferGeometry[] = [];
        const stripeGeos: THREE.BufferGeometry[] = [];
        const chassisGeos: THREE.BufferGeometry[] = [];
        const roofGeos: THREE.BufferGeometry[] = [];
        const glassGeos: THREE.BufferGeometry[] = [];
        const lightGeos: THREE.BufferGeometry[] = [];

        const mergeNorm = (geos: THREE.BufferGeometry[]) =>
            BufferGeometryUtils.mergeGeometries(geos.map(g => (g.index ? g.toNonIndexed() : g)), false);

        // 1. Heavy steel chassis frame + walkways + end buffer beams + snowplows
        const frame = new THREE.BoxGeometry(16.6, 0.75, 3.6);
        frame.translate(0, 1.35, 0);
        chassisGeos.push(frame);

        // Front & rear snowplows + dual round buffers
        for (const sx of [-1, 1]) {
            const plow = new THREE.BoxGeometry(0.65, 0.75, 3.1);
            plow.rotateZ(sx * 0.28);
            plow.translate(sx * 8.45, 0.85, 0);
            chassisGeos.push(plow);
            for (const bz of [-0.95, 0.95]) {
                const buf = new THREE.CylinderGeometry(0.22, 0.22, 0.65, 8);
                buf.rotateZ(Math.PI / 2);
                buf.translate(sx * 8.65, 1.35, bz);
                chassisGeos.push(buf);
            }
            // End safety handrails
            const endRail = new THREE.BoxGeometry(0.1, 1.15, 3.3);
            endRail.translate(sx * 8.2, 2.25, 0);
            stripeGeos.push(endRail);
        }

        // 2. Two bogie trucks with 4 heavy steel wheels + axles each (8 wheels total)
        for (const bx of [-4.6, 4.6]) {
            const bogie = new THREE.BoxGeometry(4.4, 0.65, 2.85);
            bogie.translate(bx, 0.75, 0);
            chassisGeos.push(bogie);
            for (const wx of [-1.45, 1.45]) {
                for (const wz of [-1.35, 1.35]) {
                    const wheel = new THREE.CylinderGeometry(0.58, 0.58, 0.26, 12);
                    wheel.rotateX(Math.PI / 2);
                    wheel.translate(bx + wx, 0.58, wz);
                    chassisGeos.push(wheel);
                }
            }
        }
        // Under-slung fuel tank between bogies
        const fuelTank = new THREE.BoxGeometry(4.2, 0.85, 2.5);
        fuelTank.translate(0, 0.72, 0);
        chassisGeos.push(fuelTank);

        // 3. Long front engine hood (+X) + short rear hood (-X) + raised driver's cab
        const longHood = new THREE.BoxGeometry(8.6, 2.25, 2.35);
        longHood.translate(2.6, 2.85, 0);
        bodyGeos.push(longHood);
        const longHoodTop = new THREE.BoxGeometry(8.7, 0.22, 2.42);
        longHoodTop.translate(2.6, 4.05, 0);
        roofGeos.push(longHoodTop);

        // Engine exhaust stacks & cooling fan grilles on hood roof
        for (const ex of [0.8, 3.6, 5.4]) {
            const stack = new THREE.CylinderGeometry(0.24, 0.28, 0.55, 8);
            stack.translate(ex, 4.4, 0);
            chassisGeos.push(stack);
        }

        // Short rear hood (-X)
        const shortHood = new THREE.BoxGeometry(2.8, 2.05, 2.35);
        shortHood.translate(-5.8, 2.75, 0);
        bodyGeos.push(shortHood);
        const shortHoodTop = new THREE.BoxGeometry(2.9, 0.2, 2.42);
        shortHoodTop.translate(-5.8, 3.85, 0);
        roofGeos.push(shortHoodTop);

        // Raised driver's cab (full width 3.3m, height 3.2m)
        const cab = new THREE.BoxGeometry(3.4, 3.15, 3.3);
        cab.translate(-2.7, 3.3, 0);
        bodyGeos.push(cab);
        const cabRoof = new THREE.BoxGeometry(3.7, 0.28, 3.55);
        cabRoof.translate(-2.7, 4.98, 0);
        roofGeos.push(cabRoof);

        // Cab windows (front, rear, and both sides)
        const cabWinF = new THREE.BoxGeometry(0.18, 1.05, 2.65);
        cabWinF.translate(-0.98, 4.15, 0);
        glassGeos.push(cabWinF);
        const cabWinB = new THREE.BoxGeometry(0.18, 1.05, 2.65);
        cabWinB.translate(-4.42, 4.15, 0);
        glassGeos.push(cabWinB);
        const cabWinSides = new THREE.BoxGeometry(2.4, 1.05, 3.38);
        cabWinSides.translate(-2.7, 4.15, 0);
        glassGeos.push(cabWinSides);

        // Yellow safety visibility stripe running along chassis & nose ends
        const sideStripe = new THREE.BoxGeometry(16.68, 0.26, 3.66);
        sideStripe.translate(0, 1.58, 0);
        stripeGeos.push(sideStripe);
        // Side walkway handrails
        for (const sz of [-1.72, 1.72]) {
            const rail = new THREE.BoxGeometry(11.4, 0.08, 0.08);
            rail.translate(1.8, 2.55, sz);
            stripeGeos.push(rail);
            for (let rx = -3.8; rx <= 7.6; rx += 1.9) {
                const stanchion = new THREE.BoxGeometry(0.08, 1.0, 0.08);
                stanchion.translate(rx, 2.08, sz);
                stripeGeos.push(stanchion);
            }
        }

        // Front & rear twin warm headlights + top marker lamp
        for (const sx of [-1, 1]) {
            const hx = sx > 0 ? 6.94 : -7.24;
            for (const hz of [-0.65, 0.65]) {
                const hl = new THREE.CylinderGeometry(0.22, 0.22, 0.14, 8);
                hl.rotateZ(Math.PI / 2);
                hl.translate(hx, 2.35, hz);
                lightGeos.push(hl);
            }
            const topHl = new THREE.CylinderGeometry(0.18, 0.18, 0.14, 8);
            topHl.rotateZ(Math.PI / 2);
            topHl.translate(hx, 3.55, 0);
            lightGeos.push(topHl);
        }

        const addMesh = (geos: THREE.BufferGeometry[], mat: THREE.Material, cast = true) => {
            if (geos.length === 0) return;
            const m = new THREE.Mesh(mergeNorm(geos), mat);
            m.castShadow = cast;
            m.receiveShadow = true;
            group.add(m);
        };
        addMesh(bodyGeos, bodyMat);
        addMesh(stripeGeos, stripeMat);
        addMesh(chassisGeos, chassisMat);
        addMesh(roofGeos, roofMat);
        addMesh(glassGeos, glassMat, false);
        addMesh(lightGeos, lightMat, false);

        group.userData.colliders = [{ type: ColliderType.BOX, size: new THREE.Vector3(18, 12, 6) }];

        return GeneratorUtils.freeze(group);
    },

    createStandardTunnel: (width: number = 6, height: number = 5, length: number = 10, wallThick: number = 0.5, roofThick: number = 0.5) => {
        const group = new THREE.Group();

        // Merge left wall, right wall & roof into 1 concrete mesh (3 draw calls -> 1!)
        const sideLGeo = new THREE.BoxGeometry(wallThick, height, length);
        sideLGeo.translate(-width / 2 - wallThick / 2, height / 2, 0);
        const sideRGeo = new THREE.BoxGeometry(wallThick, height, length);
        sideRGeo.translate(width / 2 + wallThick / 2, height / 2, 0);
        const roofGeo = new THREE.BoxGeometry(width + wallThick * 2, roofThick, length);
        roofGeo.translate(0, height + roofThick / 2, 0);
        const mergedTunnelGeo = BufferGeometryUtils.mergeGeometries([sideLGeo, sideRGeo, roofGeo], false);
        sideLGeo.dispose(); sideRGeo.dispose(); roofGeo.dispose();

        if (mergedTunnelGeo) {
            const tunnelMesh = new THREE.Mesh(mergedTunnelGeo, MATERIALS.concrete);
            tunnelMesh.castShadow = true;
            tunnelMesh.receiveShadow = true;
            group.add(tunnelMesh);
        }

        group.userData.colliders = [
            { type: ColliderType.BOX, size: new THREE.Vector3(wallThick, height, length), offset: new THREE.Vector3(-width / 2 - wallThick / 2, 0, 0) },
            { type: ColliderType.BOX, size: new THREE.Vector3(wallThick, height, length), offset: new THREE.Vector3(width / 2 + wallThick / 2, 0, 0) }
        ];

        return GeneratorUtils.freeze(group);
    },

    createFence: (length: number = 3.0) => {
        const group = new THREE.Group();

        if (!fenceMat) {
            if (!woodCache[0x4a3728]) {
                woodCache[0x4a3728] = MATERIALS.wood.clone();
                woodCache[0x4a3728].color.setHex(0x4a3728);
                woodCache[0x4a3728].userData.isSharedAsset = true;
            }
            fenceMat = woodCache[0x4a3728];
        }

        // Cached merged wood fence geometry per length (4 draw calls -> 1!)
        const key = length.toFixed(2);
        let mergedGeo = _fenceGeoCache[key];
        if (!mergedGeo) {
            const p1 = SHARED_GEO.fencePost.clone().translate(0, 0.6, -length / 2);
            const p2 = SHARED_GEO.fencePost.clone().translate(0, 0.6, length / 2);
            const r1 = SHARED_GEO.fenceRail.clone().scale(1, 1, length).translate(0, 0.4, 0);
            const r2 = SHARED_GEO.fenceRail.clone().scale(1, 1, length).translate(0, 0.9, 0);
            mergedGeo = BufferGeometryUtils.mergeGeometries([p1, p2, r1, r2], false)!;
            p1.dispose(); p2.dispose(); r1.dispose(); r2.dispose();
            mergedGeo.userData.isSharedAsset = true;
            _fenceGeoCache[key] = mergedGeo;
        }

        const fenceMesh = new THREE.Mesh(mergedGeo, fenceMat);
        fenceMesh.castShadow = true;
        fenceMesh.receiveShadow = true;
        group.add(fenceMesh);

        group.userData.material = MaterialType.WOOD;
        return GeneratorUtils.freeze(group);
    },

    createMeshFence: (length: number = 3.0, height: number = 2.5) => {
        const group = new THREE.Group();
        const postMat = MATERIALS.steel;
        const meshMat = MATERIALS.fenceMesh;

        // Cached merged steel frame (2 posts + top rail: 3 draw calls -> 1!)
        const key = `${length.toFixed(2)}_${height.toFixed(2)}`;
        let frameGeo = _meshFenceFrameCache[key];
        if (!frameGeo) {
            const p1 = SHARED_GEO.meshFencePost.clone().scale(1, height, 1).translate(0, height / 2, -length / 2);
            const p2 = SHARED_GEO.meshFencePost.clone().scale(1, height, 1).translate(0, height / 2, length / 2);
            const rail = SHARED_GEO.meshFenceRail.clone().scale(1, 1, length).translate(0, height * 0.95, 0);
            frameGeo = BufferGeometryUtils.mergeGeometries([p1, p2, rail], false)!;
            p1.dispose(); p2.dispose(); rail.dispose();
            frameGeo.userData.isSharedAsset = true;
            _meshFenceFrameCache[key] = frameGeo;
        }
        const frameMesh = new THREE.Mesh(frameGeo, postMat);
        frameMesh.castShadow = true;
        group.add(frameMesh);

        const mesh = new THREE.Mesh(SHARED_GEO.plane, meshMat);
        mesh.scale.set(length, height * 0.9, 1);
        mesh.rotation.y = Math.PI / 2;
        mesh.position.set(0, height * 0.48, 0);
        group.add(mesh);

        group.userData.material = MaterialType.METAL;
        return GeneratorUtils.freeze(group);
    },



    createBarrel: (explosive: boolean = false) => {
        const group = new THREE.Group();
        const mat = explosive ? MATERIALS.barrelExplosive : MATERIALS.barrel;
        const mesh = new THREE.Mesh(GEOMETRY.barrel, mat);
        mesh.position.y = 0.75;
        mesh.castShadow = true;
        group.add(mesh);
        group.userData.material = MaterialType.METAL;
        return GeneratorUtils.freeze(group);
    },

    createStreetLamp: () => {
        const group = new THREE.Group();

        // Cached merged streetlamp metal body (pole + arm + lamp head: 3 draw calls -> 1!)
        if (!_streetLampMetalGeo) {
            const poleGeo = SHARED_GEO.cylinder.clone().scale(0.2, 8, 0.2).translate(0, 4, 0);
            const armGeo = SHARED_GEO.box.clone().scale(0.2, 0.2, 2).translate(0, 7.5, 0.5);
            const headGeo = SHARED_GEO.box.clone().scale(0.6, 0.2, 0.8).translate(0, 7.5, 1.5);
            _streetLampMetalGeo = BufferGeometryUtils.mergeGeometries([poleGeo, armGeo, headGeo], false)!;
            poleGeo.dispose(); armGeo.dispose(); headGeo.dispose();
            _streetLampMetalGeo.userData.isSharedAsset = true;
        }
        const lampBody = new THREE.Mesh(_streetLampMetalGeo, MATERIALS.blackMetal);
        lampBody.castShadow = true;
        group.add(lampBody);

        const bulb = new THREE.Mesh(SHARED_GEO.box, MATERIALS.streetLampBulb);
        bulb.scale.set(0.4, 0.1, 0.6);
        bulb.position.set(0, 7.4, 1.5);
        group.add(bulb);

        // Dead Nation warm sodium-vapor streetlight pool (pooled via LightSystem — keeps NUM_SPOT_LIGHTS locked to 1!)
        if (!group.userData.logicalLights) group.userData.logicalLights = [];
        group.userData.logicalLights.push({
            offset: new THREE.Vector3(0, 7.2, 1.5),
            color: 0xffb866,
            intensity: 34,
            distance: 30,
            flickerRate: 0
        });

        if (!streetLampConeGeo) {
            streetLampConeGeo = new THREE.ConeGeometry(4.2, 7.4, 14, 1, true);
            streetLampConeGeo.userData.isSharedAsset = true;
        }
        if (!streetLampConeMat) {
            let coneTex: THREE.CanvasTexture | null = null;
            if (typeof document !== 'undefined') {
                const canvas = document.createElement('canvas');
                canvas.width = 4;
                canvas.height = 128;
                const ctx = canvas.getContext('2d')!;
                const grad = ctx.createLinearGradient(0, 0, 0, 128);
                grad.addColorStop(0.0, 'rgba(255, 200, 115, 0.35)');
                grad.addColorStop(0.3, 'rgba(255, 175, 85, 0.18)');
                grad.addColorStop(0.75, 'rgba(255, 150, 65, 0.05)');
                grad.addColorStop(1.0, 'rgba(255, 140, 50, 0.0)');
                ctx.fillStyle = grad;
                ctx.fillRect(0, 0, 4, 128);
                coneTex = new THREE.CanvasTexture(canvas);
                coneTex.generateMipmaps = false;
                coneTex.minFilter = THREE.LinearFilter;
            }
            streetLampConeMat = new THREE.MeshBasicMaterial({
                color: 0xffb35c,
                map: coneTex,
                transparent: true,
                opacity: 0.72,
                blending: THREE.AdditiveBlending,
                depthWrite: false,
                side: THREE.DoubleSide
            });
            streetLampConeMat.userData.isSharedAsset = true;
        }
        const lightCone = new THREE.Mesh(streetLampConeGeo, streetLampConeMat);
        lightCone.position.set(0, 3.7, 1.5);
        group.add(lightCone);

        group.userData.material = MaterialType.METAL;
        return GeneratorUtils.freeze(group);
    },

    createBuilding: (width: number, height: number, depth: number, color: number, createRoof: boolean = true, withLights: boolean = false, lightProbability: number = 0.5, variantIndex?: number) => {
        return ResidentialGenerator.createVilla(width, height, depth, color, createRoof, withLights, lightProbability, variantIndex);
    },

    createScarecrow(x: number, z: number) {
        const group = new THREE.Group();
        group.position.set(x, 0, z);

        const post = new THREE.Mesh(SHARED_GEO.cylinder, MATERIALS.scarecrowPost);
        post.scale.set(0.1, 2.5, 0.1);
        post.position.y = 1.25;
        group.add(post);

        const arms = new THREE.Mesh(SHARED_GEO.cylinder, MATERIALS.scarecrowPost);
        arms.scale.set(0.08, 1.8, 0.08);
        arms.rotation.z = Math.PI / 2;
        arms.position.y = 1.8;
        group.add(arms);

        if (!_scarecrowHeadGeo) {
            _scarecrowHeadGeo = new THREE.SphereGeometry(0.3);
            _scarecrowHeadGeo.userData.isSharedAsset = true;
        }
        const head = new THREE.Mesh(_scarecrowHeadGeo, MATERIALS.scarecrowHead);
        head.position.y = 2.4;
        group.add(head);

        if (!_scarecrowShirtGeo) {
            _scarecrowShirtGeo = new THREE.CylinderGeometry(0.3, 0.4, 1.0);
            _scarecrowShirtGeo.userData.isSharedAsset = true;
        }
        const shirt = new THREE.Mesh(_scarecrowShirtGeo, MATERIALS.scarecrowShirt);
        shirt.position.y = 1.6;
        group.add(shirt);

        if (!_scarecrowHatGeo) {
            _scarecrowHatGeo = new THREE.ConeGeometry(0.4, 0.5);
            _scarecrowHatGeo.userData.isSharedAsset = true;
        }
        const hat = new THREE.Mesh(_scarecrowHatGeo, MATERIALS.scarecrowHat);
        hat.position.y = 2.75;
        group.add(hat);

        group.userData.material = MaterialType.PLANT;
        return GeneratorUtils.freeze(group);
    },

    createFire: (ctx: SectorBuildContext, x: number, z: number, y: number = 0, scale: number = 1.0) => {
        const group = new THREE.Group();
        group.position.set(x, y, z);
        group.scale.setScalar(scale);

        group.userData.isFire = true;
        group.userData.effects = [
            { type: SubEffectType.LIGHT, color: 0xff7722, intensity: 30 * scale, distance: 40 * scale, offset: _FIRE_LIGHT_OFFSET, flicker: true },
            { type: SubEffectType.EMITTER, particle: FXParticleType.FLAME, interval: 60, count: 1, offset: _FIRE_FLAME_OFFSET, spread: 0.5, color: 0xffaa00 },
            { type: SubEffectType.EMITTER, particle: FXParticleType.SPARK, interval: 100, count: 1, offset: _FIRE_SPARK_OFFSET, spread: 0.8, color: 0xffdd00 },
            { type: SubEffectType.EMITTER, particle: FXParticleType.SMOKE, interval: 200, count: 1, offset: _FIRE_SMOKE_OFFSET, spread: 0.4 }
        ];

        ctx.scene.add(GeneratorUtils.freeze(group));
        ctx.engine?.systems.worldStreamer?.registerObstacle({
            mesh: group,
            position: group.position,
            radius: 0.8 * scale
        });
    },

    createHaybale: (scale: number = 1.0) => {
        const group = new THREE.Group();
        const mesh = new THREE.Mesh(SHARED_GEO.cylinder, MATERIALS.hay);
        mesh.scale.set(1.2, 2.4, 1.2);
        mesh.rotation.z = Math.PI / 2;
        mesh.position.y = 1.2;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        group.add(mesh);
        group.scale.setScalar(scale);
        group.userData.material = MaterialType.PLANT;
        return GeneratorUtils.freeze(group);
    },

    createTimberPile: (scale: number = 1.0) => {
        const group = new THREE.Group();
        const logRadius = 0.3;
        const materials = [MATERIALS.treeTrunkStatic, MATERIALS.logEnd || MATERIALS.treeTrunkStatic, MATERIALS.logEnd || MATERIALS.treeTrunkStatic];

        // Single InstancedMesh for all 10 stacked logs (30 draw calls -> 3!)
        const inst = new THREE.InstancedMesh(SHARED_GEO.log, materials, 10);
        inst.castShadow = true;
        inst.receiveShadow = true;
        let idx = 0;
        for (let l = 0; l < 4; l++) {
            const logsInLayer = 4 - l;
            const y = logRadius + l * (logRadius * 1.7);
            const startX = -(logsInLayer - 1) * logRadius;
            for (let i = 0; i < logsInLayer; i++) {
                _position.set(startX + i * logRadius * 2, y, 0);
                _rotation.set((Math.random() - 0.5) * 0.05, 0, 0);
                _quat.setFromEuler(_rotation);
                _scale.set(1, 1, 1);
                _matrix.compose(_position, _quat, _scale);
                inst.setMatrixAt(idx++, _matrix);
            }
        }
        inst.instanceMatrix.needsUpdate = true;
        group.add(inst);
        group.scale.setScalar(scale);
        group.userData.material = MaterialType.WOOD;
        return GeneratorUtils.freeze(group);
    },

    createWheatStalk: (scale: number = 1.0) => {
        const group = new THREE.Group();
        const height = 1.2 + Math.random() * 0.4;

        const p1 = new THREE.Mesh(SHARED_GEO.stalk, MATERIALS.wheat);
        p1.scale.y = height;
        p1.rotation.set((Math.random() - 0.5) * 0.2, Math.random() * Math.PI, 0);
        group.add(p1);

        const p2 = new THREE.Mesh(SHARED_GEO.stalk, MATERIALS.wheat);
        p2.scale.y = height;
        p2.rotation.copy(p1.rotation);
        p2.rotation.y += Math.PI / 2;
        group.add(p2);

        group.scale.setScalar(scale);
        return GeneratorUtils.freeze(group);
    },

    createDeadBody: (type: EnemyType | 'PLAYER' | 'HUMAN', rot: number = 0, blood?: boolean) => {
        const group = new THREE.Group();
        group.rotation.y = rot;

        if (blood) {
            const bloodPool = new THREE.Mesh(GEOMETRY.decal, MATERIALS.bloodDecal);
            bloodPool.rotation.x = -Math.PI / 2;
            bloodPool.position.set(0, 0.02, 0);
            const bloodScale = 4.2 + Math.random() * 2.2;
            bloodPool.scale.set(bloodScale, bloodScale * (0.85 + Math.random() * 0.3), 1);
            bloodPool.rotation.z = Math.random() * Math.PI * 2;
            group.add(bloodPool);
        }

        if (type === 'HUMAN') {
            const human = ModelFactory.createCivilian();
            const rig = human.userData?.rig;
            // Pose articulated limbs naturally sprawled on the ground (face-up or face-down)
            if (rig) {
                const faceDown = Math.random() > 0.5;
                if (rig.head) {
                    rig.head.rotation.y = (Math.random() - 0.5) * 0.9;
                    rig.head.rotation.z = (Math.random() - 0.5) * 0.4;
                }
                if (rig.leftShoulder) {
                    rig.leftShoulder.rotation.z = 0.45 + Math.random() * 0.9;
                    rig.leftShoulder.rotation.x = (Math.random() - 0.5) * 0.8;
                }
                if (rig.rightShoulder) {
                    rig.rightShoulder.rotation.z = -(0.45 + Math.random() * 0.9);
                    rig.rightShoulder.rotation.x = (Math.random() - 0.5) * 0.8;
                }
                if (rig.leftElbow) rig.leftElbow.rotation.x = -0.35 - Math.random() * 0.7;
                if (rig.rightElbow) rig.rightElbow.rotation.x = -0.35 - Math.random() * 0.7;
                if (rig.leftHip) {
                    rig.leftHip.rotation.z = 0.12 + Math.random() * 0.28;
                    rig.leftHip.rotation.x = -0.15 - Math.random() * 0.35;
                }
                if (rig.rightHip) {
                    rig.rightHip.rotation.z = -(0.12 + Math.random() * 0.28);
                    rig.rightHip.rotation.x = -0.05 - Math.random() * 0.3;
                }
                if (rig.leftKnee) rig.leftKnee.rotation.x = 0.25 + Math.random() * 0.65;
                if (rig.rightKnee) rig.rightKnee.rotation.x = 0.15 + Math.random() * 0.5;

                // Lay flat on ground cleanly
                human.rotation.x = faceDown ? Math.PI / 2 : -Math.PI / 2;
                human.position.set(0, 0.20, 0);
                group.add(human);
            } else {
                const corpse = ModelFactory.createCorpse(human);
                corpse.position.set(0, 0.1, 0);
                group.add(corpse);
            }
        } else {
            const typeData = (ZOMBIE_TYPES as any)[type] || { color: 0x445544 };
            const baseZomb = ModelFactory.createZombie(type, typeData);
            const corpse = ModelFactory.createCorpse(baseZomb);
            corpse.position.set(0, 0.1, 0);
            group.add(corpse);
        }

        group.userData.material = MaterialType.FLESH;
        return GeneratorUtils.freeze(group);
    },

    createContainer: (colorOverride?: number, addSnow: boolean = true) => {
        const group = new THREE.Group();
        const color = colorOverride ?? 0xffffff;

        if (!containerCache[color]) {
            containerCache[color] = MATERIALS.container.clone();
            if (colorOverride !== undefined) containerCache[color].color.setHex(colorOverride);
            containerCache[color].userData.isSharedAsset = true;
        }
        const mat = containerCache[color];

        const body = new THREE.Mesh(SHARED_GEO.box, mat);
        body.scale.set(6.0, 2.6, 2.4);
        body.position.y = 1.3;
        body.castShadow = true;
        body.receiveShadow = true;
        group.add(body);

        if (addSnow) {
            const snow = new THREE.Mesh(SHARED_GEO.box, MATERIALS.snow);
            snow.scale.set(6.05, 0.1, 2.45);
            snow.position.y = 2.65;
            group.add(snow);
        }

        group.userData.material = MaterialType.METAL;
        return GeneratorUtils.freeze(group);
    },

    createNeonSign: (text: string, color: number = 0x00ffff, withBacking: boolean = true, scale: number = 1.0, backgroundColor: number = 0x050505) => {
        const group = new THREE.Group();
        if (withBacking) {
            if (!neonSignCache[backgroundColor]) {
                neonSignCache[backgroundColor] = MATERIALS.blackMetal.clone();
                neonSignCache[backgroundColor].color.setHex(backgroundColor);
                neonSignCache[backgroundColor].userData.isSharedAsset = true;
            }
            const base = new THREE.Mesh(SHARED_GEO.box, neonSignCache[backgroundColor]);
            base.scale.set(text.length * 0.4 + 1, 0.8, 0.2);
            group.add(base);
        }

        const label = ObjectGenerator.createTextMesh(text);
        label.position.z = withBacking ? 0.12 : 0;
        label.scale.set(text.length * 0.4, 0.6, 1);
        group.add(label);

        EffectManager.attachEffect(group, EffectType.NEON_SIGN, { color, intensity: 15, distance: 20 });
        group.scale.setScalar(scale);
        group.userData.material = MaterialType.METAL;
        return GeneratorUtils.freeze(group);
    },

    createCaveLamp: () => {
        const group = new THREE.Group();

        // Hanging steel conduit / mounting stem & wide industrial reflector hood
        const metalParts: THREE.BufferGeometry[] = [];
        const mountPlate = new THREE.CylinderGeometry(0.28, 0.28, 0.14, 8);
        mountPlate.translate(0, 0.55, 0);
        metalParts.push(mountPlate);

        const stem = new THREE.CylinderGeometry(0.06, 0.06, 0.65, 6);
        stem.translate(0, 0.22, 0);
        metalParts.push(stem);

        const hood = new THREE.ConeGeometry(0.68, 0.32, 8, 1, true);
        hood.translate(0, -0.08, 0);
        metalParts.push(hood);

        const rim = new THREE.TorusGeometry(0.67, 0.045, 5, 10);
        rim.rotateX(Math.PI / 2);
        rim.translate(0, -0.24, 0);
        metalParts.push(rim);

        const cageRing = new THREE.TorusGeometry(0.32, 0.03, 5, 8);
        cageRing.rotateX(Math.PI / 2);
        cageRing.translate(0, -0.46, 0);
        metalParts.push(cageRing);

        const metalMesh = new THREE.Mesh(BufferGeometryUtils.mergeGeometries(metalParts), MATERIALS.blackMetal);
        metalMesh.castShadow = false;
        group.add(metalMesh);

        // Warm glowing glass bulb
        const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.26, 8, 8), MATERIALS.caveLampBulb);
        bulb.position.y = -0.34;
        group.add(bulb);

        // Wire guard cage
        const cage = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.26, 0.42, 6, 1, true), MATERIALS.caveLampCage);
        cage.position.y = -0.36;
        group.add(cage);

        group.userData.material = MaterialType.METAL;

        group.userData.logicalLights = [{
            offset: new THREE.Vector3(0, -1.0, 0),
            color: 0xffb86c,
            intensity: 48,
            distance: 28.0,
            decay: 1.4,
            flickerRate: 0.45
        }];

        return GeneratorUtils.freeze(group);
    },

    createElectricPole: (withWires: boolean = false) => {
        const group = new THREE.Group();
        const pole = new THREE.Mesh(SHARED_GEO.cylinder, MATERIALS.treeBark);
        pole.scale.set(0.2, 10, 0.2);
        pole.position.y = 5;
        group.add(pole);

        const crossArm = new THREE.Mesh(SHARED_GEO.box, MATERIALS.treeBark);
        crossArm.scale.set(3, 0.2, 0.2);
        crossArm.position.y = 9;
        group.add(crossArm);

        const xs = [-1.2, 0, 1.2];
        for (let i = 0; i < xs.length; i++) {
            const x = xs[i];
            const ins = new THREE.Mesh(SHARED_GEO.cylinder, MATERIALS.stone);
            ins.scale.set(0.1, 0.3, 0.1);
            ins.position.set(x, 9.2, 0);
            group.add(ins);
        }

        group.userData.material = MaterialType.WOOD;
        return GeneratorUtils.freeze(group);
    },



    createGlassStaircase: (width: number, height: number, depth: number) => {
        const group = new THREE.Group();
        const box = new THREE.Mesh(SHARED_GEO.box, MATERIALS.glass);
        box.scale.set(width, height, depth);
        box.position.y = height / 2;
        group.add(box);

        const numSteps = 12;
        const stepHeight = height / numSteps, stepDepth = depth / numSteps;
        for (let i = 0; i < numSteps; i++) {
            const step = new THREE.Mesh(SHARED_GEO.box, MATERIALS.concrete);
            step.scale.set(width - 0.2, 0.1, stepDepth);
            step.position.set(0, i * stepHeight + 0.1, -depth / 2 + i * stepDepth + stepDepth / 2);
            group.add(step);
        }

        EffectManager.attachEffect(group, EffectType.FLICKER_LIGHT, { color: 0x88ccff, intensity: 10, distance: 15 });
        group.userData.material = MaterialType.GLASS;
        return GeneratorUtils.freeze(group);
    },

    createStorefrontBuilding: (width: number, height: number, depth: number, opts: {
        lowerMat?: THREE.Material, upperMat?: THREE.Material, withRoof?: boolean,
        withLights?: boolean, shopWindows?: boolean, upperWindows?: boolean,
        allSides?: boolean, upperRows?: number, mapRepeat?: { x: number, y: number }
    } = {}) => {
        const group = new THREE.Group();
        const {
            lowerMat, upperMat, withRoof = true, withLights = true, shopWindows = true,
            upperWindows = true, allSides = false, upperRows = 1, mapRepeat
        } = opts;

        const midPoint = height * 0.4;

        let finalLowerMat = lowerMat || MATERIALS.whiteBrick;
        if (mapRepeat && (finalLowerMat as any).map) {
            const cacheKey = `storefront_lower_${finalLowerMat.uuid}_${mapRepeat.x}_${mapRepeat.y}`;
            if (!concreteCache[cacheKey]) {
                const clones = finalLowerMat.clone();
                (clones as any).map = (clones as any).map.clone();
                (clones as any).map.repeat.set(mapRepeat.x, mapRepeat.y);
                (clones as any).map.wrapS = (clones as any).map.wrapT = THREE.RepeatWrapping;
                (clones as any).map.matrixAutoUpdate = false;
                (clones as any).map.updateMatrix();
                (clones as any).map.needsUpdate = true;
                if ((clones as any).bumpMap) {
                    (clones as any).bumpMap = (clones as any).bumpMap.clone();
                    (clones as any).bumpMap.repeat.set(mapRepeat.x, mapRepeat.y);
                    (clones as any).bumpMap.wrapS = (clones as any).bumpMap.wrapT = THREE.RepeatWrapping;
                    (clones as any).bumpMap.matrixAutoUpdate = false;
                    (clones as any).bumpMap.updateMatrix();
                    (clones as any).bumpMap.needsUpdate = true;
                }
                clones.userData.isSharedAsset = true;
                concreteCache[cacheKey] = clones as any;
            }
            finalLowerMat = concreteCache[cacheKey];
        }

        const lowerMesh = new THREE.Mesh(SHARED_GEO.box, finalLowerMat);
        lowerMesh.scale.set(width, midPoint, depth);
        lowerMesh.position.y = midPoint / 2;
        lowerMesh.castShadow = true; lowerMesh.receiveShadow = true;
        group.add(lowerMesh);

        // Add interior walkable floor
        const floor = new THREE.Mesh(SHARED_GEO.plane, MATERIALS.concrete);
        floor.scale.set(width - 0.2, depth - 0.2, 1);
        floor.rotation.x = -Math.PI / 2;
        floor.position.y = 0.02;
        floor.name = `Ground_Floor`;
        floor.userData.materialId = MaterialType.WOOD; // As per directive
        group.add(floor);

        const upperHeight = height - midPoint;

        let finalUpperMat = upperMat || MATERIALS.wooden_fasade;
        if (mapRepeat && (finalUpperMat as any).map) {
            const cacheKey = `storefront_upper_${finalUpperMat.uuid}_${mapRepeat.x}_${mapRepeat.y}`;
            if (!concreteCache[cacheKey]) {
                const clones = finalUpperMat.clone();
                (clones as any).map = (clones as any).map.clone();
                (clones as any).map.repeat.set(mapRepeat.x, mapRepeat.y);
                (clones as any).map.wrapS = (clones as any).map.wrapT = THREE.RepeatWrapping;
                (clones as any).map.matrixAutoUpdate = false;
                (clones as any).map.updateMatrix();
                (clones as any).map.needsUpdate = true;
                if ((clones as any).bumpMap) {
                    (clones as any).bumpMap = (clones as any).bumpMap.clone();
                    (clones as any).bumpMap.repeat.set(mapRepeat.x, mapRepeat.y);
                    (clones as any).bumpMap.wrapS = (clones as any).bumpMap.wrapT = THREE.RepeatWrapping;
                    (clones as any).bumpMap.matrixAutoUpdate = false;
                    (clones as any).bumpMap.updateMatrix();
                    (clones as any).bumpMap.needsUpdate = true;
                }
                clones.userData.isSharedAsset = true;
                concreteCache[cacheKey] = clones as any;
            }
            finalUpperMat = concreteCache[cacheKey];
        }

        const upperMesh = new THREE.Mesh(SHARED_GEO.box, finalUpperMat);
        upperMesh.scale.set(width, upperHeight, depth);
        upperMesh.position.y = midPoint + upperHeight / 2;
        upperMesh.castShadow = true; upperMesh.receiveShadow = true;
        group.add(upperMesh);

        if (withRoof) {
            const roofHeight = 3;
            const roofGeo = new THREE.ConeGeometry(Math.max(width, depth) * 0.7, roofHeight, 4).rotateY(Math.PI / 4);
            const roof = new THREE.Mesh(roofGeo, MATERIALS.roofTiles);
            roof.position.y = height + roofHeight / 2;
            roof.castShadow = true;
            group.add(roof);
        }

        if (shopWindows) {
            const winWidth = 3.5;
            const winHeight = midPoint * 0.7;

            const sides = allSides ? 4 : 1;
            let totalWinCount = 0;

            for (let s = 0; s < sides; s++) {
                const isSide = s === 1 || s === 3;
                const sideWidth = isSide ? depth : width;
                for (let x = -sideWidth / 2 + 2.5; x <= sideWidth / 2 - 2.5; x += 4.5) totalWinCount++;
            }

            if (totalWinCount > 0) {
                const instancedWindows = new THREE.InstancedMesh(SHARED_GEO.plane, MATERIALS.glass, totalWinCount);
                instancedWindows.frustumCulled = false;
                let idx = 0;

                for (let s = 0; s < sides; s++) {
                    const isSide = s === 1 || s === 3;
                    const sideWidth = isSide ? depth : width;
                    const sideDepth = isSide ? width : depth;
                    const rotation = (s * Math.PI) / 2;

                    for (let x = -sideWidth / 2 + 2.5; x <= sideWidth / 2 - 2.5; x += 4.5) {
                        _position.set(x, midPoint / 2, sideDepth / 2 + 0.05);
                        _rotation.set(0, rotation, 0);
                        _quat.setFromEuler(_rotation);
                        _position.applyQuaternion(_quat);

                        _matrix.makeRotationFromQuaternion(_quat);
                        _matrix.setPosition(_position);
                        _scale.set(winWidth, winHeight, 1);
                        _matrix.scale(_scale);

                        instancedWindows.setMatrixAt(idx++, _matrix);

                        if (withLights) {
                            _v1_og.set(x, midPoint / 2, sideDepth / 2 - 1).applyQuaternion(_quat);

                            if (!group.userData.logicalLights) group.userData.logicalLights = [];
                            group.userData.logicalLights.push({
                                offset: _v1_og.clone(),
                                color: 0xffffaa,
                                intensity: 4.0,
                                distance: 10.0,
                                flickerRate: Math.random() > 0.8 ? 0.2 : 0.0
                            });
                        }
                    }
                }
                instancedWindows.instanceMatrix.needsUpdate = true;
                group.add(instancedWindows);
            }
        }

        if (upperWindows) {
            const upWinWidth = 1.2;
            const upWinHeight = 1.5;

            const sides = allSides ? 4 : 1;
            let totalUpWinCount = 0;

            for (let s = 0; s < sides; s++) {
                const isSide = s === 1 || s === 3;
                const sideWidth = isSide ? depth : width;
                for (let r = 0; r < upperRows; r++) {
                    for (let x = -sideWidth / 2 + 2; x <= sideWidth / 2 - 2; x += 4) totalUpWinCount++;
                }
            }

            if (totalUpWinCount > 0) {
                const instancedUpWindows = new THREE.InstancedMesh(SHARED_GEO.plane, MATERIALS.upWindow, totalUpWinCount);
                instancedUpWindows.frustumCulled = false;
                let idx = 0;

                for (let s = 0; s < sides; s++) {
                    const isSide = s === 1 || s === 3;
                    const sideWidth = isSide ? depth : width;
                    const sideDepth = isSide ? width : depth;
                    const rotation = (s * Math.PI) / 2;
                    const rowHeight = upperHeight / (upperRows + 1);

                    for (let r = 0; r < upperRows; r++) {
                        const yPos = midPoint + (r + 1) * rowHeight;
                        for (let x = -sideWidth / 2 + 2; x <= sideWidth / 2 - 2; x += 4) {
                            _position.set(x, yPos, sideDepth / 2 + 0.05);
                            _rotation.set(0, rotation, 0);
                            _quat.setFromEuler(_rotation);
                            _position.applyQuaternion(_quat);

                            _matrix.makeRotationFromQuaternion(_quat);
                            _matrix.setPosition(_position);
                            _scale.set(upWinWidth, upWinHeight, 1);
                            _matrix.scale(_scale);

                            instancedUpWindows.setMatrixAt(idx++, _matrix);
                        }
                    }
                }
                instancedUpWindows.instanceMatrix.needsUpdate = true;
                group.add(instancedUpWindows);
            }
        }

        group.userData = { size: new THREE.Vector3(width, height + (withRoof ? 3 : 0), depth), material: MaterialType.GLASS };
        return GeneratorUtils.freeze(group);
    },

    createNeonHeart: (color: number = 0xff0000, scale: number = 1.0) => {
        const group = new THREE.Group();

        if (!_sharedNeonHeartGeo) {
            const x = 0, y = 0;
            const heartShape = new THREE.Shape();
            heartShape.moveTo(x + 5, y + 5);
            heartShape.bezierCurveTo(x + 5, y + 5, x + 4, y, x, y);
            heartShape.bezierCurveTo(x - 6, y, x - 6, y + 7, x - 6, y + 7);
            heartShape.bezierCurveTo(x - 6, y + 11, x - 3, y + 15.4, x + 5, y + 19);
            heartShape.bezierCurveTo(x + 12, y + 15.4, x + 16, y + 11, x + 16, y + 7);
            heartShape.bezierCurveTo(x + 16, y + 7, x + 16, y, x + 10, y);
            heartShape.bezierCurveTo(x + 7, y, x + 5, y + 5, x + 5, y + 5);

            _sharedNeonHeartGeo = new THREE.ShapeGeometry(heartShape);
            _sharedNeonHeartGeo.scale(0.10, -0.10, 0.10);
            _sharedNeonHeartGeo.translate(-0.2, 0.4, 0);
            _sharedNeonHeartGeo.userData.isSharedAsset = true;
        }

        if (!neonHeartCache[color]) {
            neonHeartCache[color] = new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide });
            neonHeartCache[color].userData.isSharedAsset = true;
        }

        group.add(new THREE.Mesh(_sharedNeonHeartGeo, neonHeartCache[color]));

        const lightOffset = new THREE.Vector3(0, -1.5 * scale, 0.8 * scale);

        group.userData.logicalLights = [{
            offset: lightOffset,
            color: color,
            intensity: 15.0,
            distance: 25.0 * scale,
            flickerRate: 0.05
        }];

        group.scale.setScalar(scale);
        return GeneratorUtils.freeze(group);
    },

    // Note: Grass should be fully handled by VegetationGenerator, but keeping this optimized just in case.
    createGrassField: (ctx: SectorBuildContext, x: number, z: number, width: number, depth: number, count: number) => {
        const mesh = new THREE.InstancedMesh(SHARED_GEO.cone, MATERIALS.grass, count);
        mesh.frustumCulled = false;
        mesh.castShadow = false;
        mesh.receiveShadow = true;
        GeneratorUtils.freeze(mesh);

        for (let i = 0; i < count; i++) {
            _position.set(x + (Math.random() - 0.5) * width, 0, z + (Math.random() - 0.5) * depth);
            const scaleBase = 0.8 + Math.random() * 0.4;
            _scale.set(scaleBase * 0.05, scaleBase * 0.4 * (0.8 + Math.random() * 0.5), scaleBase * 0.05);
            _rotation.set(0, Math.random() * Math.PI, 0);
            _quat.setFromEuler(_rotation);

            _matrix.compose(_position, _quat, _scale);
            mesh.setMatrixAt(i, _matrix);
        }

        mesh.instanceMatrix.needsUpdate = true;
        ctx.scene.add(mesh);
    },

    createTerminal: (type: TerminalType, scale: number = 1.0) => {
        const group = new THREE.Group();
        group.scale.setScalar(scale);

        const baseMat = MATERIALS.blackMetal;
        const base = new THREE.Mesh(SHARED_GEO.box, baseMat);
        base.scale.set(1.2, 1.0, 0.8);
        base.position.y = 0.5;
        base.castShadow = true;
        base.userData.materialId = MaterialType.METAL;
        group.add(base);

        const screenMat = MATERIALS.steel;
        const consoleTop = new THREE.Mesh(SHARED_GEO.box, screenMat);
        consoleTop.scale.set(1.0, 0.6, 0.1);
        consoleTop.position.set(0, 1.3, -0.2);
        consoleTop.rotation.x = -Math.PI / 6;
        group.add(consoleTop);

        const color = type === TerminalType.ARMORY ? 0xffaa00 :
            type === TerminalType.SPAWNER ? 0xff0000 :
                type === TerminalType.SKILLS ? 0x00ff00 :
                    type === TerminalType.ENVIRONMENT ? 0x00ffff :
                        0xff00ff; // TerminalType.UI

        const screenCacheKey = `screen_${color}`;
        if (!terminalMaterialCache[screenCacheKey]) {
            terminalMaterialCache[screenCacheKey] = new THREE.MeshBasicMaterial({
                color: color
            });
            terminalMaterialCache[screenCacheKey].userData.isSharedAsset = true;
        }

        const screen = new THREE.Mesh(SHARED_GEO.plane, terminalMaterialCache[screenCacheKey]);
        screen.scale.set(0.9, 0.5, 1);
        screen.position.set(0, 1.3, -0.14);
        screen.rotation.x = -Math.PI / 6;
        group.add(screen);

        return GeneratorUtils.freeze(group);
    },
};
