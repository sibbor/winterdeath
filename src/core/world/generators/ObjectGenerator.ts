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
        chestGlow.position.y = 0.05;
        chestGlow.name = 'chestGlow';
        chest.add(chestGlow);

        // Exclude the lid so it can be animated
        return GeneratorUtils.freeze(chest, ['chestLid']);
    },

    createLocomotive: () => {
        const group = new THREE.Group();
        const chassis = new THREE.Mesh(new THREE.BoxGeometry(16, 1.5, 4), MATERIALS.blackMetal);
        chassis.position.y = 1.5;
        group.add(chassis);

        const boilerGeo = new THREE.CylinderGeometry(1.8, 1.8, 10, 16);
        boilerGeo.rotateZ(Math.PI / 2);
        boilerGeo.translate(2, 4.0, 0);

        const cabinBodyGeo = new THREE.BoxGeometry(5, 2, 4.2);
        cabinBodyGeo.translate(-5, 2.3, 0);

        const mergedTrainGeo = BufferGeometryUtils.mergeGeometries([boilerGeo, cabinBodyGeo]);
        const trainBody = new THREE.Mesh(mergedTrainGeo, MATERIALS.train);
        group.add(trainBody);

        group.userData.colliders = [{ type: ColliderType.BOX, size: new THREE.Vector3(18, 12, 6) }];

        return GeneratorUtils.freeze(group);
    },

    createStandardTunnel: (width: number = 6, height: number = 5, length: number = 10, wallThick: number = 0.5, roofThick: number = 0.5) => {
        const group = new THREE.Group();

        const sideL = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), MATERIALS.concrete);
        sideL.scale.set(wallThick, height, length);
        sideL.position.set(-width / 2 - wallThick / 2, height / 2, 0);
        group.add(sideL);

        const sideR = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), MATERIALS.concrete);
        sideR.scale.set(wallThick, height, length);
        sideR.position.set(width / 2 + wallThick / 2, height / 2, 0);
        group.add(sideR);

        const roof = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), MATERIALS.concrete);
        roof.scale.set(width + wallThick * 2, roofThick, length);
        roof.position.set(0, height + roofThick / 2, 0);
        group.add(roof);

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

        const p1 = new THREE.Mesh(SHARED_GEO.fencePost, fenceMat); p1.position.set(0, 0.6, -length / 2); group.add(p1);
        const p2 = new THREE.Mesh(SHARED_GEO.fencePost, fenceMat); p2.position.set(0, 0.6, length / 2); group.add(p2);

        const r1 = new THREE.Mesh(SHARED_GEO.fenceRail, fenceMat); r1.scale.z = length; r1.position.set(0, 0.4, 0); group.add(r1);
        const r2 = new THREE.Mesh(SHARED_GEO.fenceRail, fenceMat); r2.scale.z = length; r2.position.set(0, 0.9, 0); group.add(r2);

        group.userData.material = MaterialType.WOOD;
        return GeneratorUtils.freeze(group);
    },

    createMeshFence: (length: number = 3.0, height: number = 2.5) => {
        const group = new THREE.Group();
        const postMat = MATERIALS.steel;
        const meshMat = MATERIALS.fenceMesh;

        const p1 = new THREE.Mesh(SHARED_GEO.meshFencePost, postMat); p1.scale.y = height; p1.position.set(0, height / 2, -length / 2); group.add(p1);
        const p2 = new THREE.Mesh(SHARED_GEO.meshFencePost, postMat); p2.scale.y = height; p2.position.set(0, height / 2, length / 2); group.add(p2);

        const mesh = new THREE.Mesh(SHARED_GEO.plane, meshMat);
        mesh.scale.set(length, height * 0.9, 1);
        mesh.rotation.y = Math.PI / 2;
        mesh.position.set(0, height * 0.48, 0);
        group.add(mesh);

        const rail = new THREE.Mesh(SHARED_GEO.meshFenceRail, postMat);
        rail.scale.y = length;
        rail.position.set(0, height * 0.95, 0);
        group.add(rail);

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

        const pole = new THREE.Mesh(SHARED_GEO.cylinder, MATERIALS.blackMetal);
        pole.scale.set(0.2, 8, 0.2);
        pole.position.set(0, 4, 0);
        pole.castShadow = true;
        group.add(pole);

        const arm = new THREE.Mesh(SHARED_GEO.box, MATERIALS.blackMetal);
        arm.scale.set(0.2, 0.2, 2);
        arm.position.set(0, 7.5, 0.5);
        arm.castShadow = true;
        group.add(arm);

        const head = new THREE.Mesh(SHARED_GEO.box, MATERIALS.blackMetal);
        head.scale.set(0.6, 0.2, 0.8);
        head.position.set(0, 7.5, 1.5);
        head.castShadow = true;
        group.add(head);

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

    createBuilding: (width: number, height: number, depth: number, color: number, createRoof: boolean = true, withLights: boolean = false, lightProbability: number = 0.5) => {
        const group = new THREE.Group();

        if (!brickCache[color]) {
            brickCache[color] = MATERIALS.brick.clone();
            brickCache[color].color.setHex(color);
            brickCache[color].userData.isSharedAsset = true;
        }
        const material = brickCache[color];

        // 1. Skapa huskroppen som en separat mesh
        const bodyGeo = new THREE.BoxGeometry(width, height, depth);

        // Scale UV coordinates for correct brick bumpmap tiling (every 2.5 meters)
        const uvAttr = bodyGeo.attributes.uv;
        for (let face = 0; face < 6; face++) {
            let rx = 1, ry = 1;
            if (face === 0 || face === 1) { // Left/Right (depth x height)
                rx = depth / 2.5; ry = height / 2.5;
            } else if (face === 2 || face === 3) { // Top/Bottom (width x depth)
                rx = width / 2.5; ry = depth / 2.5;
            } else { // Front/Back (width x height)
                rx = width / 2.5; ry = height / 2.5;
            }
            for (let v = 0; v < 4; v++) {
                const i = face * 4 + v;
                uvAttr.setXY(i, uvAttr.getX(i) * rx, uvAttr.getY(i) * ry);
            }
        }
        bodyGeo.translate(0, height / 2, 0);

        const bodyMesh = new THREE.Mesh(bodyGeo, material);
        bodyMesh.castShadow = true;
        bodyMesh.receiveShadow = true;
        group.add(bodyMesh);

        let actualRoofHeight = 0;

        // 2. Skapa taket som en separat mesh (Undviker BufferGeometryUtils)
        if (createRoof) {
            actualRoofHeight = height * 0.5;
            const shape = new THREE.Shape();
            shape.moveTo(-width / 2, 0);
            shape.lineTo(width / 2, 0);
            shape.lineTo(0, actualRoofHeight);
            shape.closePath();

            const roofGeo = new THREE.ExtrudeGeometry(shape, { depth: depth, bevelEnabled: false });
            roofGeo.translate(0, height, -depth / 2);

            const roofMesh = new THREE.Mesh(roofGeo, MATERIALS.roofTiles);
            roofMesh.castShadow = true;
            roofMesh.receiveShadow = true;
            group.add(roofMesh);
        }

        // 3. Fönster (InstancedMesh bibehålls för GPU-prestanda)
        if (withLights) {
            let litCount = 0;
            let darkCount = 0;

            const winStates: boolean[] = [];
            for (let x = -width / 2 + 2; x < width / 2 - 1; x += 4) {
                for (let y = 2; y < height - 1; y += 4) {
                    const isLit = Math.random() < lightProbability;
                    winStates.push(isLit);
                    if (isLit) litCount++;
                    else darkCount++;
                }
            }

            if (litCount > 0 || darkCount > 0) {
                const litWindows = litCount > 0 ? new THREE.InstancedMesh(SHARED_GEO.plane, MATERIALS.windowLit, litCount) : null;
                if (litWindows) litWindows.frustumCulled = false;
                const darkWindows = darkCount > 0 ? new THREE.InstancedMesh(SHARED_GEO.plane, MATERIALS.windowDark, darkCount) : null;
                if (darkWindows) darkWindows.frustumCulled = false;

                let idx = 0, litIdx = 0, darkIdx = 0;

                for (let x = -width / 2 + 2; x < width / 2 - 1; x += 4) {
                    for (let y = 2; y < height - 1; y += 4) {
                        const isLit = winStates[idx++];
                        _matrix.makeTranslation(x, y, depth / 2 + 0.05);
                        _scale.set(1.2, 1.5, 1);
                        _matrix.scale(_scale);

                        if (isLit && litWindows) {
                            litWindows.setMatrixAt(litIdx++, _matrix);
                        } else if (!isLit && darkWindows) {
                            darkWindows.setMatrixAt(darkIdx++, _matrix);
                        }
                    }
                }

                if (litWindows) {
                    litWindows.instanceMatrix.needsUpdate = true;
                    group.add(litWindows);
                }
                if (darkWindows) {
                    darkWindows.instanceMatrix.needsUpdate = true;
                    group.add(darkWindows);
                }
            }
        }

        group.userData = {
            size: new THREE.Vector3(width, height + actualRoofHeight, depth),
            material: MaterialType.CONCRETE
        };

        return GeneratorUtils.freeze(group);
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
        const logHeight = 6, logRadius = 0.3;
        const materials = [MATERIALS.treeTrunkStatic, MATERIALS.logEnd || MATERIALS.treeTrunkStatic, MATERIALS.logEnd || MATERIALS.treeTrunkStatic];

        for (let l = 0; l < 4; l++) {
            const logsInLayer = 4 - l;
            const y = logRadius + l * (logRadius * 1.7);
            const startX = -(logsInLayer - 1) * logRadius;
            for (let i = 0; i < logsInLayer; i++) {
                const log = new THREE.Mesh(SHARED_GEO.log, materials);
                log.scale.set(logRadius / 0.3, logHeight / 6, logRadius / 0.3);
                log.position.set(startX + i * logRadius * 2, y, 0);
                log.rotation.x = (Math.random() - 0.5) * 0.05;
                group.add(log);
            }
        }
        group.castShadow = true;
        group.receiveShadow = true;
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
            bloodPool.scale.set(5, 5, 1);
            group.add(bloodPool);
        }

        const typeData = (ZOMBIE_TYPES as any)[type] || { color: 0x445544 };
        const baseZomb = ModelFactory.createZombie(type, typeData);
        const corpse = ModelFactory.createCorpse(baseZomb);
        corpse.position.set(0, 0.1, 0);
        group.add(corpse);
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
        const base = new THREE.Mesh(SHARED_GEO.cylinder, MATERIALS.blackMetal);
        base.scale.set(0.3, 0.2, 0.3);
        group.add(base);

        const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.2), MATERIALS.caveLampBulb);
        bulb.position.y = -0.15;
        group.add(bulb);

        const cage = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.35, 0.5, 6, 1, true), MATERIALS.caveLampCage);
        cage.position.y = -0.2;
        group.add(cage);

        group.userData.material = MaterialType.METAL;

        group.userData.logicalLights = [{
            offset: new THREE.Vector3(0, -1.0, 0),
            color: 0xffddaa,
            intensity: 45,
            distance: 100.0,
            decay: 0.8,
            flickerRate: 0.5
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
