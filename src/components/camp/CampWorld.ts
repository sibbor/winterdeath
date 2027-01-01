import * as THREE from 'three';
import * as BufferGeometryUtils from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { GEOMETRY, MATERIALS, ModelFactory, CAMP_PROP_PALETTE, patchCutoutMaterial } from '../../utils/assets';
import { createWildlifeModel } from '../../utils/assets/models/WildlifeModels';
import { WildlifeSpecies } from '../../types/WildlifeTypes';
import { WeaponID } from '../../entities/player/CombatTypes';
import { VegetationGenerator } from '../../core/world/generators/VegetationGenerator';
import { ChunkManager } from '../../core/world/ChunkManager';
import { WinterEngine } from '../../core/engine/WinterEngine';
import { WEATHER_SYSTEM } from '../../content/constants';
import { WeatherType } from '../../core/engine/EnvironmentalTypes';
import { LogicalLight } from '../../systems/LightSystem';
import { WaterBodyType, WaterShape } from '../../types/WaterTypes';

// ============================================================================
// CONFIGURATION CONSTANTS (Source of truth for Camp & AssetPreloader)
// ============================================================================
export const CAMP_SCENE = {
    // Fog & Background
    //bgColor: 0x161629,
    fog: {
        color: 0x161629,
        density: 20,
        height: 0.2
    },
    sky: {
        time: 0.0, // Midnight start
        timeScale: 0.0083, // ~2 minutes (120s) per full day/night cycle
        //atmosphereColor: 0xff0000, //0x161629
        celestial: {
            radius: 20,
            //color: 0xfff9e6,
            position: { x: -120, y: 80, z: -350 }
        },
        light: {
            visible: true,
            //color: 0xff0000, //0xaaccff
            //intensity: 0.2,
            castShadow: true
        },
        clouds: {
            count: 6,         // Soft, scattered look
            height: 90,       // Floating slightly above tree line height
            speed: 0.8,       // Dreamy slow drift
            opacity: 0.4      // Mood-appropriate blending
        }
    },
    wind: { strengthMin: 0.01, strengthMax: 0.05 },
    weather: {
        type: WeatherType.SNOW,
        particles: WEATHER_SYSTEM.DEFAULT_NUM_PARTICLES
    },
    ambient: 0.4,
    groundColor: 0xddddff,
    fov: 50,
    cameraOffsetZ: 40,
    cameraHeight: 25,

    // Cameras
    cameraBaseLookAt: new THREE.Vector3(0, 2, -5),
    cameraCinematicLookAt: new THREE.Vector3(0, 8, -5),

    // Lighting
    campfireLight: {
        color: 0xff7722,
        intensity: 100,
        distance: 10,
        bias: -0.0005,
        normalBias: 0.02,
        castShadow: true,
        shadowMapSizeWidth: 512,
        shadowMapSizeHeight: 512
    },

    // Stations & Interaction
    interactionRadius: 7.5,
    stationPositions: [
        { id: 'armory', pos: new THREE.Vector3(-6, 0, -3.75) },
        { id: 'sectors', pos: new THREE.Vector3(2.25, 0, -7.125) },
        { id: 'skills', pos: new THREE.Vector3(6, 0, -3.75) },
        { id: 'adventure_log', pos: new THREE.Vector3(-2.25, 0, -7.125) }
    ],

    /*
    // Global Colors (Centralized from hardcoded instances)
    colors: {
        white: 0xffffff,
        black: 0x000000,
        darkGrey: 0x111111,
        paper: 0xffffee,
        gold: 0xffff00,
        green: 0x00ff00,
        red: 0xff0000,
        purple: 0xaa00ff,
        moon: 0xffffeb,
        moonHalo: 0xffffee,
        campfireAsh: 0x111111,
        campfireStone: 0x888888,
        campfireLog: 0x5e3723,
        campfireFlame: 0xff5500,
        campfireSpark: 0xffaa00,
        campfireSmoke: 0x333333
    }
    */
};

interface Textures {
    gravel: THREE.Texture;
    stone: THREE.Texture;
    wood: THREE.Texture;
    pine: THREE.Texture;
    halo: THREE.Texture;
    moon_halo?: THREE.Texture;
    tacticalMap: THREE.Texture;
    [key: string]: any;
}

export interface CampFishState {
    mesh: THREE.Group;
    centerX: number;
    centerZ: number;
    radiusX: number;
    radiusZ: number;
    angle: number;
    speed: number;
    cruiseY: number;
    feedTimer: number;
    feedPhase: number; // 0 = cruising, >0..1 = rising, nibbling surface & diving back
    splashed: boolean;
}

export interface CampEffectsState {
    particles: {
        flames: THREE.InstancedMesh;
        sparkles: THREE.InstancedMesh;
        smokes: THREE.InstancedMesh;
        splashes?: THREE.InstancedMesh;
        // Zero-GC state buffers: [life, vy, vx, vz, speed, ...]
        flameData: Float32Array;
        sparkleData: Float32Array;
        smokeData: Float32Array;
        splashData?: Float32Array;
    };
    fish?: CampFishState[];
    fireLight: LogicalLight;
    cookingPot?: THREE.Group;
    timers: { flames: number, sparkles: number, smokes: number, breath?: number };
}

const _m1 = new THREE.Matrix4();
const _v1 = new THREE.Vector3();
const _q1 = new THREE.Quaternion();
const _s1 = new THREE.Vector3();
const _e1 = new THREE.Euler();
const _traverseStack: THREE.Object3D[] = [];

const FLAME_VARS = 8; // [life, px, py, pz, speed, rx, ry, rz]
const SPARKLE_VARS = 7; // [life, px, py, pz, vx, vy, vz]
const SMOKE_VARS = 5; // [life, px, py, pz, speed]
const _c1 = new THREE.Color();
const _flameStartColor = new THREE.Color(0xffaa22);
const _flameEndColor = new THREE.Color(0xff2200);
const _fallbackWind = new THREE.Vector2();

// ============================================================================
// SHARED CONSTANTS (Internal use)
// ============================================================================
export const CONST_GEO = {
    flame: new THREE.DodecahedronGeometry(0.6),
    spark: new THREE.BoxGeometry(0.05, 0.05, 0.05),
    smoke: new THREE.PlaneGeometry(1, 1) // Using plane for soft sprite behavior
};
CONST_GEO.flame.userData.isSharedAsset = true;
CONST_GEO.spark.userData.isSharedAsset = true;
CONST_GEO.smoke.userData.isSharedAsset = true;





// --- PERSISTENT CACHE ---
export const stationTextures: Record<string, THREE.CanvasTexture> = {};
export const stationGeometries: Record<string, THREE.BufferGeometry> = {};


const CAMP_ENV_CACHE = {
    fire: null as any
};

let cachedTerrainMat: THREE.MeshStandardMaterial | null = null;
let cachedMountainGeo: THREE.BufferGeometry | null = null;
let cachedMountainMat: THREE.MeshStandardMaterial | null = null;
let cachedRockGeo: THREE.BufferGeometry | null = null;
let cachedGrassTuftGeo: THREE.BufferGeometry | null = null;
let cachedLakeBedMat: THREE.MeshStandardMaterial | null = null;
let cachedStumpBarkMat: THREE.MeshStandardMaterial | null = null;
let cachedStumpTopMat: THREE.MeshStandardMaterial | null = null;
let lastCampWeather: WeatherType | null = null;

// Camp lake center & radii (extended toward camera on the right side of Skills station!)
const CAMP_LAKE = { x: 21.0, z: -1.5, rx: 10.2, rz: 10.2 };

const pickCampWeather = (): WeatherType => {
    const options: WeatherType[] = [WeatherType.SNOW, WeatherType.NONE, WeatherType.RAIN];
    const filtered = lastCampWeather !== null ? options.filter(w => w !== lastCampWeather) : options;
    const picked = filtered[Math.floor(Math.random() * filtered.length)];
    lastCampWeather = picked;
    return picked;
};

const isInsideCampLake = (x: number, z: number, pad = 1.2): boolean => {
    const dx = (x - CAMP_LAKE.x) / (CAMP_LAKE.rx + pad);
    const dz = (z - CAMP_LAKE.z) / (CAMP_LAKE.rz + pad);
    return dx * dx + dz * dz < 1.0;
};

const setupMountains = (scene: THREE.Scene) => {
    if (!cachedMountainGeo) {
        let seed = 7731;
        const rand = () => { seed = (seed * 9301 + 49297) % 233280; return seed / 233280; };
        const parts: THREE.BufferGeometry[] = [];
        const tmpCol = new THREE.Color();
        const colBase = new THREE.Color(0x141b2a);
        const colMid = new THREE.Color(0x233049);
        const colSnow = new THREE.Color(0x8da4c8);

        const addPeak = (px: number, pz: number, radius: number, height: number, segs: number, snowLine: number) => {
            const raw = new THREE.ConeGeometry(radius, height, segs, 3);
            const g = raw.index ? raw.toNonIndexed() : raw;
            if (g.attributes.uv) g.deleteAttribute('uv');
            const pos = g.attributes.position;
            const colors = new Float32Array(pos.count * 3);

            // Deterministic jagged ridge displacement + moonlit snow-cap vertex coloring
            for (let i = 0; i < pos.count; i++) {
                let vx = pos.getX(i);
                const vy = pos.getY(i); // -height/2 .. +height/2
                let vz = pos.getZ(i);
                const hNorm = (vy + height * 0.5) / height; // 0 at base, 1 at summit
                const angle = Math.atan2(vz, vx);
                const ridge = 1.0 + Math.sin(angle * 3.0 + px * 0.05) * 0.16 + Math.cos(angle * 5.0 + pz * 0.04) * 0.09;
                const bulge = 1.0 + (1.0 - hNorm) * 0.12;
                vx *= ridge * bulge;
                vz *= ridge * bulge;
                pos.setXYZ(i, vx + px, vy + height * 0.5 - 2.0, vz + pz);

                const jitter = Math.sin(angle * 4.0 + px * 0.1) * 0.06;
                if (hNorm + jitter > snowLine) {
                    const t = Math.min(1, (hNorm + jitter - snowLine) / (1.0 - snowLine + 0.05));
                    tmpCol.copy(colMid).lerp(colSnow, 0.35 + t * 0.65);
                } else {
                    tmpCol.copy(colBase).lerp(colMid, Math.max(0, hNorm / Math.max(0.1, snowLine)));
                }
                colors[i * 3] = tmpCol.r;
                colors[i * 3 + 1] = tmpCol.g;
                colors[i * 3 + 2] = tmpCol.b;
            }
            g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
            g.computeVertexNormals();
            parts.push(g);
            if (raw !== g) raw.dispose();
        };

        // 1. Continuous dark foothill ridge blocking the flat horizon line behind the forest (x = -420..+420)
        for (let x = -420; x <= 420; x += 48) {
            const jx = x + (rand() - 0.5) * 18;
            const jz = -148 - rand() * 34;
            // Subtle valley pass near moon direction (x ≈ -65) so the moon shines cleanly above the peaks
            const moonDip = Math.exp(-Math.pow((jx + 68) / 52, 2));
            const h = (30 + rand() * 24) * (1.0 - moonDip * 0.38);
            const r = 46 + rand() * 26;
            addPeak(jx, jz, r, h, 7, 0.72);
        }

        // 2. Towering distant Nordic alpine peaks behind the foothills
        for (let x = -460; x <= 460; x += 68) {
            const jx = x + (rand() - 0.5) * 26;
            const jz = -225 - rand() * 65;
            const moonDip = Math.exp(-Math.pow((jx + 85) / 62, 2));
            const h = (64 + rand() * 44) * (1.0 - moonDip * 0.48);
            const r = 68 + rand() * 36;
            addPeak(jx, jz, r, h, 7, 0.58);
        }

        cachedMountainGeo = BufferGeometryUtils.mergeGeometries(parts, false);
        if (cachedMountainGeo) cachedMountainGeo.userData.isSharedAsset = true;
        for (let i = 0; i < parts.length; i++) parts[i].dispose();
    }

    if (!cachedMountainMat) {
        cachedMountainMat = new THREE.MeshStandardMaterial({
            color: 0xffffff,
            vertexColors: true,
            roughness: 0.94,
            metalness: 0.03,
            flatShading: true
        });
        cachedMountainMat.userData.isSharedAsset = true;
    }

    if (cachedMountainGeo) {
        const mountains = new THREE.Mesh(cachedMountainGeo, cachedMountainMat);
        mountains.name = 'CAMP_MOUNTAINS';
        mountains.receiveShadow = false;
        mountains.castShadow = false;
        mountains.matrixAutoUpdate = false;
        mountains.updateMatrix();
        scene.add(mountains);
    }
};

const setupCampLake = (scene: THREE.Scene, ground: THREE.Mesh, isWarmup: boolean) => {
    if (!cachedLakeBedMat) {
        cachedLakeBedMat = new THREE.MeshStandardMaterial({
            color: 0x0b1622,
            roughness: 0.95,
            metalness: 0.02
        });
        cachedLakeBedMat.userData.isSharedAsset = true;
    }

    // Dark recessed lakebed beneath the ground cutout so water has rich natural depth
    const bedGeo = new THREE.CircleGeometry(CAMP_LAKE.rx + 1.2, 32);
    bedGeo.rotateX(-Math.PI / 2);
    const bed = new THREE.Mesh(bedGeo, cachedLakeBedMat);
    bed.position.set(CAMP_LAKE.x, -1.6, CAMP_LAKE.z);
    bed.receiveShadow = true;
    bed.matrixAutoUpdate = false;
    bed.updateMatrix();
    scene.add(bed);

    if (!isWarmup) {
        const engine = WinterEngine.getInstance();
        const water = engine.systems.water;
        if (water) {
            water.clear();
            water.reAttach(scene);
            water.registerGround(ground);
            const body = water.addWaterBody(
                WaterBodyType.POND,
                CAMP_LAKE.x,
                CAMP_LAKE.z,
                CAMP_LAKE.rx * 2,
                CAMP_LAKE.rz * 2,
                { shape: WaterShape.CIRCLE, maxDepth: 3.5 }
            );
            // Keep surface neatly nestled at camp elevation
            body.surface.mesh.position.y = 0.06;
            water.setClarity(0.65);
        }
    }
};

const setupCampStump = (scene: THREE.Scene, textures: Textures) => {
    if (!cachedStumpBarkMat) {
        cachedStumpBarkMat = new THREE.MeshStandardMaterial({
            color: 0x4a3525,
            map: textures.wood,
            bumpMap: textures.wood,
            bumpScale: 0.08,
            roughness: 0.92,
            metalness: 0.02
        });
        cachedStumpBarkMat.userData.isSharedAsset = true;
    }
    if (!cachedStumpTopMat) {
        const c = document.createElement('canvas');
        c.width = 128; c.height = 128;
        const ctx = c.getContext('2d')!;
        ctx.fillStyle = '#a8835a';
        ctx.fillRect(0, 0, 128, 128);
        for (let r = 8; r < 62; r += 7) {
            ctx.strokeStyle = r % 14 === 0 ? '#735334' : '#8b6844';
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.arc(64, 64, r, 0, Math.PI * 2);
            ctx.stroke();
        }
        // Subtle radial crack
        ctx.strokeStyle = '#3b2616';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.moveTo(64, 64);
        ctx.lineTo(116, 48);
        ctx.stroke();
        const tex = new THREE.CanvasTexture(c);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.userData.isSharedAsset = true;
        cachedStumpTopMat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.88, metalness: 0.02 });
        cachedStumpTopMat.userData.isSharedAsset = true;
    }

    const stump = new THREE.Group();
    stump.name = 'CAMP_STUMP';
    stump.position.set(-11.2, 0, 7.8);
    stump.rotation.y = 0.65;

    // Wide weathered old-growth pine stump (~2.4m diameter matching foreground green marker)
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(1.12, 1.38, 0.90, 12), cachedStumpBarkMat);
    trunk.position.y = 0.44;
    trunk.castShadow = true;
    trunk.receiveShadow = true;
    stump.add(trunk);

    // Sawn top ring with growth rings
    const topCap = new THREE.Mesh(new THREE.CircleGeometry(1.11, 12), cachedStumpTopMat);
    topCap.rotation.x = -Math.PI / 2;
    topCap.position.y = 0.895;
    topCap.receiveShadow = true;
    stump.add(topCap);

    // 6 flared organic roots gripping the camp ground
    for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2 + 0.3;
        const root = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.34, 1.25, 6), cachedStumpBarkMat);
        root.position.set(Math.cos(a) * 1.30, 0.16, Math.sin(a) * 1.30);
        root.rotation.set(Math.sin(a) * 1.08, -a, -Math.cos(a) * 1.08);
        root.castShadow = true;
        root.receiveShadow = true;
        stump.add(root);
    }

    scene.add(stump);
};

const setupCampRocks = (scene: THREE.Scene) => {
    if (!cachedRockGeo) {
        cachedRockGeo = new THREE.DodecahedronGeometry(1, 0);
        cachedRockGeo.userData.isSharedAsset = true;
    }

    let seed = 4913;
    const rand = () => { seed = (seed * 9301 + 49297) % 233280; return seed / 233280; };

    const rocks: Array<{ x: number; y: number; z: number; sx: number; sy: number; sz: number; rx: number; ry: number; rz: number; shade: number }> = [];

    const pushRock = (x: number, z: number, baseScale: number, flatRatio = 0.65) => {
        const sx = baseScale * (0.82 + rand() * 0.42);
        const sz = baseScale * (0.82 + rand() * 0.42);
        const sy = baseScale * flatRatio * (0.72 + rand() * 0.45);
        rocks.push({
            x, y: sy * 0.32, z,
            sx, sy, sz,
            rx: (rand() - 0.5) * 0.7,
            ry: rand() * Math.PI * 2,
            rz: (rand() - 0.5) * 0.7,
            shade: 0.68 + rand() * 0.34
        });
    };

    // 1b. Hero angular foreground boulders around the left pine (-15, 2) matching red markers
    // Large tall angular boulder to the left of the trunk
    rocks.push({ x: -17.8, y: 1.05, z: 3.2, sx: 2.75, sy: 2.55, sz: 2.45, rx: 0.22, ry: 0.45, rz: -0.18, shade: 0.82 });
    // Wide low angular rock slab spanning across the front of the trunk
    rocks.push({ x: -13.2, y: 0.36, z: 3.6, sx: 4.55, sy: 1.05, sz: 1.75, rx: 0.12, ry: -0.14, rz: 0.08, shade: 0.78 });
    // Small angular rock perched at the back-right edge of the wide slab
    rocks.push({ x: -9.8,  y: 0.22, z: 2.0, sx: 0.65, sy: 0.55, sz: 0.60, rx: -0.25, ry: 0.9, rz: 0.18, shade: 0.86 });

    // 1. Varied boulder & rock cluster ~10m left of Vapenförråd (armory is at (-6, 0, -3.75))
    const leftCluster: Array<[number, number, number]> = [
        [-16.2, -3.8, 1.95],
        [-18.0, -5.4, 2.35],
        [-14.6, -2.6, 1.15],
        [-15.4, -6.2, 1.45],
        [-17.4, -1.8, 1.25],
        [-19.2, -3.2, 1.65],
        [-14.0, -4.9, 0.75],
        [-16.8, -7.4, 1.05],
        [-13.5, -1.6, 0.58],
        [-15.1, -0.9, 0.68],
        [-18.6, -7.0, 1.35],
        [-13.8, -6.5, 0.62],
        [-16.0, -2.1, 0.52],
        [-17.2, -4.4, 0.85],
    ];
    for (let i = 0; i < leftCluster.length; i++) {
        const [bx, bz, bs] = leftCluster[i];
        pushRock(bx, bz, bs, 0.62);
    }

    // 2. Shoreline stones along the visible western edge of the lake
    for (let i = 0; i < 14; i++) {
        const a = Math.PI * 0.68 + (i / 13) * Math.PI * 0.64; // Western arc facing camp
        const wobble = 1.0 + Math.sin(a * 3.0 + 0.6) * 0.08 + Math.cos(a * 5.0 - 0.4) * 0.05;
        const rx = CAMP_LAKE.x + Math.cos(a) * (CAMP_LAKE.rx + 0.4 + rand() * 0.9) * wobble;
        const rz = CAMP_LAKE.z + Math.sin(a) * (CAMP_LAKE.rz + 0.4 + rand() * 0.9) * wobble;
        pushRock(rx, rz, 0.28 + rand() * 0.62, 0.52);
    }

    // 3. Small stones scattered across the camp ground (avoiding campfire, stations, and lake interior)
    for (let i = 0; i < 52; i++) {
        const x = (rand() - 0.5) * 34;
        const z = -10 + rand() * 24;
        if (x * x + z * z < 2.6 * 2.6) continue; // Keep campfire clear
        if (isInsideCampLake(x, z, 0.5)) continue;
        // Keep immediate station bases tidy
        let nearStation = false;
        for (let s = 0; s < CAMP_SCENE.stationPositions.length; s++) {
            const sp = CAMP_SCENE.stationPositions[s].pos;
            const d2 = (x - sp.x) * (x - sp.x) + (z - sp.z) * (z - sp.z);
            if (d2 < 2.1 * 2.1) { nearStation = true; break; }
        }
        if (nearStation) continue;
        pushRock(x, z, 0.12 + rand() * 0.26, 0.48);
    }

    // 4. Small-to-medium stones under the first tree line (z = -12..-24)
    for (let i = 0; i < 46; i++) {
        const x = (rand() - 0.5) * 52;
        const z = -12 - rand() * 12;
        if (isInsideCampLake(x, z, 0.6)) continue;
        pushRock(x, z, 0.18 + rand() * 0.42, 0.55);
    }

    const inst = new THREE.InstancedMesh(cachedRockGeo, MATERIALS.stone, rocks.length);
    inst.name = 'CAMP_ROCKS';
    inst.castShadow = false;
    inst.receiveShadow = true;
    const baseColor = new THREE.Color();
    for (let i = 0; i < rocks.length; i++) {
        const r = rocks[i];
        _v1.set(r.x, r.y, r.z);
        _e1.set(r.rx, r.ry, r.rz);
        _q1.setFromEuler(_e1);
        _s1.set(r.sx, r.sy, r.sz);
        _m1.compose(_v1, _q1, _s1);
        inst.setMatrixAt(i, _m1);
        baseColor.setRGB(0.55 * r.shade, 0.58 * r.shade, 0.64 * r.shade);
        inst.setColorAt(i, baseColor);
    }
    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    inst.matrixAutoUpdate = false;
    inst.updateMatrix();
    scene.add(inst);
};

const setupCampGrass = (scene: THREE.Scene) => {
    if (!cachedGrassTuftGeo) {
        // 3 crossed tapered grass blades per tuft (base at y = 0 for wind shader)
        const blades: THREE.BufferGeometry[] = [];
        for (let b = 0; b < 3; b++) {
            const g = new THREE.ConeGeometry(0.11, 0.72, 3, 1);
            g.translate(0, 0.36, 0);
            g.rotateZ((b - 1) * 0.24);
            g.rotateY((b / 3) * Math.PI);
            blades.push(g);
        }
        cachedGrassTuftGeo = BufferGeometryUtils.mergeGeometries(blades, false);
        if (cachedGrassTuftGeo) cachedGrassTuftGeo.userData.isSharedAsset = true;
        for (let i = 0; i < blades.length; i++) blades[i].dispose();
    }
    if (!cachedGrassTuftGeo) return;

    let seed = 8821;
    const rand = () => { seed = (seed * 9301 + 49297) % 233280; return seed / 233280; };

    const tufts: Array<{ x: number; z: number; sx: number; sy: number; ry: number; shade: number }> = [];

    // 1. Dense foreground winter grass band nearest to the camera (camera is at (0, 10, 22))
    for (let i = 0; i < 290; i++) {
        // Bias density toward foreground (z = 8..19) and taper gently toward clearing (z = 6..9)
        const u = rand();
        const z = 6.4 + Math.pow(u, 0.72) * 13.0;
        const spreadX = 11.5 + (z - 6.4) * 0.55;
        const x = (rand() - 0.5) * 2.0 * spreadX;
        // Keep central path directly in front of Robert slightly sparser at z < 8.5
        if (z < 8.2 && Math.abs(x) < 3.2 && rand() < 0.65) continue;
        const scaleBias = 0.72 + ((z - 6.4) / 13.0) * 0.75;
        tufts.push({
            x,
            z,
            sx: (0.85 + rand() * 0.65) * scaleBias,
            sy: (0.75 + rand() * 0.85) * scaleBias,
            ry: rand() * Math.PI * 2,
            shade: 0.72 + rand() * 0.32
        });
    }

    // 2. Extra lush grass along the left edge & around the foreground stump (-11.2, 7.8) and boulders
    for (let i = 0; i < 85; i++) {
        const x = -19.0 + rand() * 12.2;
        const z = 1.5 + rand() * 16.5;
        if ((x + 11.2) * (x + 11.2) + (z - 7.8) * (z - 7.8) < 1.35 * 1.35) continue;
        tufts.push({ x, z, sx: 0.85 + rand() * 0.65, sy: 0.8 + rand() * 0.85, ry: rand() * Math.PI * 2, shade: 0.68 + rand() * 0.30 });
    }
    // Tight grass ring hugging the stump base
    for (let i = 0; i < 16; i++) {
        const a = (i / 16) * Math.PI * 2 + rand() * 0.25;
        const r = 1.42 + rand() * 0.68;
        tufts.push({ x: -11.2 + Math.cos(a) * r, z: 7.8 + Math.sin(a) * r, sx: 0.9 + rand() * 0.5, sy: 0.85 + rand() * 0.7, ry: rand() * Math.PI * 2, shade: 0.75 + rand() * 0.25 });
    }
    for (let i = 0; i < 28; i++) {
        const x = -13.0 - rand() * 6.5;
        const z = -7.5 + rand() * 8.5;
        tufts.push({ x, z, sx: 0.8 + rand() * 0.5, sy: 0.7 + rand() * 0.6, ry: rand() * Math.PI * 2, shade: 0.68 + rand() * 0.25 });
    }
    for (let i = 0; i < 28; i++) {
        const a = Math.PI * 0.66 + rand() * Math.PI * 0.68;
        const x = CAMP_LAKE.x + Math.cos(a) * (CAMP_LAKE.rx + 0.5 + rand() * 1.4);
        const z = CAMP_LAKE.z + Math.sin(a) * (CAMP_LAKE.rz + 0.5 + rand() * 1.4);
        tufts.push({ x, z, sx: 0.85 + rand() * 0.55, sy: 0.9 + rand() * 0.75, ry: rand() * Math.PI * 2, shade: 0.70 + rand() * 0.28 });
    }

    const inst = new THREE.InstancedMesh(cachedGrassTuftGeo, MATERIALS.grass, tufts.length);
    inst.name = 'CAMP_GRASS';
    inst.castShadow = false;
    inst.receiveShadow = true;
    const col = new THREE.Color();
    for (let i = 0; i < tufts.length; i++) {
        const t = tufts[i];
        _v1.set(t.x, 0.0, t.z);
        _e1.set(0, t.ry, 0);
        _q1.setFromEuler(_e1);
        _s1.set(t.sx, t.sy, t.sx);
        _m1.compose(_v1, _q1, _s1);
        inst.setMatrixAt(i, _m1);
        col.setRGB(0.62 * t.shade, 0.76 * t.shade, 0.58 * t.shade);
        inst.setColorAt(i, col);
    }
    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    inst.matrixAutoUpdate = false;
    inst.updateMatrix();
    scene.add(inst);
};

// ============================================================================
// INTERNAL HELPERS
// ============================================================================

const getCachedCanvasTexture = (width: number, height: number, type: 'map' | 'note') => {
    const key = `${type}_${width}x${height}`;
    if (stationTextures[key]) return stationTextures[key];

    const canvas = document.createElement('canvas');
    canvas.width = width; canvas.height = height;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = type === 'map' ? '#e3d5b8' : '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.strokeStyle = '#332211'; ctx.lineWidth = 2;

    if (type === 'map') {
        for (let i = 0; i < 8; i++) {
            ctx.beginPath();
            ctx.arc(Math.random() * width, Math.random() * height, Math.random() * 30, 0, Math.PI * 2);
            ctx.stroke();
        }
        ctx.strokeStyle = '#ff0000'; ctx.lineWidth = 5;
        ctx.beginPath(); ctx.moveTo(width / 2 - 20, height / 2 - 20); ctx.lineTo(width / 2 + 20, height / 2 + 20); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(width / 2 + 20, height / 2 - 20); ctx.lineTo(width / 2 - 20, height / 2 + 20); ctx.stroke();
    } else {
        ctx.strokeStyle = '#777777';
        for (let i = 1; i < 6; i++) {
            ctx.beginPath(); ctx.moveTo(10, i * 20); ctx.lineTo(width - 10, i * 20); ctx.stroke();
        }
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.needsUpdate = true;
    stationTextures[key] = tex;
    return tex;
};

const createOutline = (geo: THREE.BufferGeometry, mat: THREE.LineBasicMaterial) => {
    const edges = new THREE.EdgesGeometry(geo);
    const line = new THREE.LineSegments(edges, mat);
    line.visible = false;
    return line;
};

const setupTrees = async (scene: THREE.Scene, includeSnow: boolean = true) => {
    let seed = 12345;
    const srandom = () => { seed = (seed * 9301 + 49297) % 233280; return seed / 233280; };
    const treeInstances: { x: number, z: number, scale: number, darken: number }[] = [];

    for (let i = 0; i < 60; i++) {
        const x = (srandom() - 0.5) * 120;
        const z = -45 - srandom() * 80;
        let scale = 1.0 + srandom() * 2.5;
        treeInstances.push({ x, z, scale, darken: 0.12 });
    }

    for (let i = 0; i < 40; i++) {
        const z = -15 - srandom() * 25;
        const zFactor = (z + 15) / -45;
        const maxX = 35 - (zFactor * 20);
        const x = (srandom() - 0.5) * 2 * maxX;
        if (Math.abs(x) < 2) continue;
        if (isInsideCampLake(x, z, 1.5)) continue;
        let scale = 1.1 + srandom() * 0.9;
        if (x < -15 && x > -20) scale *= 0.6;
        treeInstances.push({ x, z, scale, darken: 1.0 });
    }

    treeInstances.push({ x: -15, z: 2, scale: 1.8, darken: 1.0 });
    // Foreground right tree removed so the camp lake on the right is clearly visible!
    treeInstances.push({ x: 0, z: -16, scale: 1, darken: 1.0 });

    await VegetationGenerator.initNaturePrototypes();
    const normalMatrices: Record<string, THREE.Matrix4[]> = {};
    const darkMatrices: Record<string, THREE.Matrix4[]> = {};
    const dummy = new THREE.Object3D();

    for (let i = 0; i < treeInstances.length; i++) {
        const inst = treeInstances[i];
        dummy.position.set(inst.x, -2.0, inst.z);
        dummy.rotation.set(0, srandom() * Math.PI * 2, 0);
        dummy.scale.setScalar(inst.scale);
        dummy.updateMatrix();

        const variantIdx = Math.floor(Math.abs(inst.x + inst.z)) % 3;
        const key = `PINE_${variantIdx}`;

        if (inst.darken < 0.5) {
            if (!darkMatrices[key]) darkMatrices[key] = [];
            darkMatrices[key].push(new THREE.Matrix4().copy(dummy.matrix));
        } else {
            if (!normalMatrices[key]) normalMatrices[key] = [];
            normalMatrices[key].push(new THREE.Matrix4().copy(dummy.matrix));
        }
    }

    const silhouetteMat = MATERIALS.treeSilhouette;
    for (const key in normalMatrices) VegetationGenerator.addInstancedTrees({ scene } as any, key, normalMatrices[key], undefined, includeSnow);
    for (const key in darkMatrices) VegetationGenerator.addInstancedTrees({ scene } as any, key, darkMatrices[key], silhouetteMat, false);
};


const setupCampfire = (scene: THREE.Scene, textures: Textures, isWarmup = false) => {

    // 1. Cache Geometries and Materials (Zero-GC)
    if (!CAMP_ENV_CACHE.fire) {
        const ashGeo = new THREE.CircleGeometry(1.8, 16);
        const stoneGeo = new THREE.DodecahedronGeometry(0.4);
        const logGeo = new THREE.CylinderGeometry(0.15, 0.15, 2.2);
        ashGeo.userData.isSharedAsset = true;
        stoneGeo.userData.isSharedAsset = true;
        logGeo.userData.isSharedAsset = true;
        CAMP_ENV_CACHE.fire = {
            ashGeo,
            ashMat: MATERIALS.camp_ash,
            stoneGeo,
            stoneMat: MATERIALS.camp_stone,
            logGeo,
            logMat: MATERIALS.camp_log
        };
    }

    const cache = CAMP_ENV_CACHE.fire;

    // Assign textures if not already done
    if (!cache.stoneMat.map) {
        cache.stoneMat.map = textures.stone;
        cache.stoneMat.needsUpdate = true;
    }
    if (!cache.logMat.map) {
        cache.logMat.map = textures.wood;
        cache.logMat.needsUpdate = true;
    }

    // 2. Build the visual meshes
    const fireGroup = new THREE.Group();

    const ash = new THREE.Mesh(cache.ashGeo, cache.ashMat);
    ash.rotation.x = -Math.PI / 2;
    ash.position.y = 0.02;
    fireGroup.add(ash);

    for (let i = 0; i < 15; i++) {
        const s = new THREE.Mesh(cache.stoneGeo, cache.stoneMat);
        const angle = (i / 15) * Math.PI * 2;
        s.position.set(Math.cos(angle) * 1.5, 0.15, Math.sin(angle) * 1.5);
        s.rotation.set(Math.random() * Math.PI, Math.random() * Math.PI, Math.random() * Math.PI);
        fireGroup.add(s);
    }

    for (let i = 0; i < 4; i++) {
        const log = new THREE.Mesh(cache.logGeo, cache.logMat);
        log.position.y = 0.25;
        log.rotation.z = Math.PI / 2;
        log.rotation.y = (i / 4) * Math.PI * 2 + Math.PI / 4;
        fireGroup.add(log);
    }

    scene.add(fireGroup);

    // Cast-iron cooking pot on wooden tripod over the campfire (visible when Camp has meat/fish!)
    const cookingPot = new THREE.Group();
    cookingPot.name = 'camp_cooking_pot';
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x4b321e, roughness: 0.92, userData: { isSharedAsset: true } });
    const ironMat = new THREE.MeshStandardMaterial({ color: 0x1d1f24, roughness: 0.55, metalness: 0.72, userData: { isSharedAsset: true } });
    const stewMat = new THREE.MeshStandardMaterial({ color: 0x7c3a1d, emissive: 0x3b1204, emissiveIntensity: 0.45, roughness: 0.25, userData: { isSharedAsset: true } });

    const poleGeo = new THREE.CylinderGeometry(0.055, 0.075, 3.25, 6);
    for (let i = 0; i < 3; i++) {
        const a = (i / 3) * Math.PI * 2 + 0.35;
        const pole = new THREE.Mesh(poleGeo, poleMat);
        pole.position.set(Math.cos(a) * 0.95, 1.32, Math.sin(a) * 0.95);
        pole.lookAt(0, 2.72, 0);
        pole.rotateX(Math.PI / 2);
        pole.castShadow = true;
        cookingPot.add(pole);
    }
    const chain = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 1.05, 5), ironMat);
    chain.position.set(0, 2.12, 0);
    cookingPot.add(chain);

    const potBody = new THREE.Mesh(new THREE.SphereGeometry(0.54, 14, 10, 0, Math.PI * 2, Math.PI * 0.32, Math.PI * 0.68), ironMat);
    potBody.position.set(0, 1.56, 0);
    potBody.castShadow = true;
    cookingPot.add(potBody);

    const potRim = new THREE.Mesh(new THREE.TorusGeometry(0.45, 0.045, 8, 16), ironMat);
    potRim.rotation.x = Math.PI / 2;
    potRim.position.set(0, 1.78, 0);
    cookingPot.add(potRim);

    const stew = new THREE.Mesh(new THREE.CircleGeometry(0.43, 14), stewMat);
    stew.rotation.x = -Math.PI / 2;
    stew.position.set(0, 1.72, 0);
    cookingPot.add(stew);

    const ladle = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.022, 0.92, 5), poleMat);
    ladle.position.set(0.18, 1.98, 0.08);
    ladle.rotation.set(0.28, 0.2, -0.45);
    cookingPot.add(ladle);

    cookingPot.visible = false;
    scene.add(cookingPot);

    const fireLightData: LogicalLight = {
        isLogicalLight: true,
        position: new THREE.Vector3(0, 3, 0), // Mid-fire height
        color: CAMP_SCENE.campfireLight.color,
        intensity: CAMP_SCENE.campfireLight.intensity,
        distance: CAMP_SCENE.campfireLight.distance,
        flickerRate: 0.5,      // Subtle staccato
        flickerSpeed: 0.02,    // Smooth pulse speed
        flickerSpread: 10,    // Smooth pulse amplitude (15% of base)

        // Shadow Specs
        castShadow: true,
        shadowBias: -0.005,
        shadowNormalBias: 0.02,
        shadowMapSize: 512
    };

    return { fireLightData, cookingPot };
};

// ============================================================================
// EXPORTED MODULE: CampWorld
// ============================================================================
export const CampWorld = {

    setupSky: (scene: THREE.Scene, config: any, textures: Textures) => {
        const engine = WinterEngine.getInstance();
        engine.systems.sky?.reAttach(scene);
        engine.systems.sky?.sync(config);
    },

    build: async (scene: THREE.Scene, textures: Textures, weather: WeatherType, isWarmup = false) => {

        const engine = WinterEngine.getInstance();
        // Vary Camp weather between loads (Snow, Clear, Rain) so trees & water reflect the mood!
        const activeWeather = isWarmup ? weather : pickCampWeather();
        const hasSnow = activeWeather === WeatherType.SNOW;

        // Warm-up Camp
        if (!isWarmup) {
            engine.clearActiveScene(false);

            const camera = engine.camera;

            camera.reset();
            camera.setPosition(0, 10, 22, true);
            camera.set('fov', 50);
            camera.set('far', 2500);
            camera.lookAt(CAMP_SCENE.cameraBaseLookAt.x, CAMP_SCENE.cameraBaseLookAt.y, CAMP_SCENE.cameraBaseLookAt.z, true);

            // --- AUTHORITATIVE ENVIRONMENT SYNC ---
            // Orchestrates the transition using the centralized engine pipeline.
            const envConfig = {
                ...CAMP_SCENE,
                weather: {
                    ...CAMP_SCENE.weather,
                    type: activeWeather,
                    particles: activeWeather === WeatherType.NONE ? 0 : CAMP_SCENE.weather.particles
                }
            };
            engine.mountScene(scene, envConfig, undefined, isWarmup);
        }
        // Safe fallback for warmup phase (AssetPreloader)
        else {
            // FogSystem:
            if (engine.systems.fog) {
                const fogDefaultColor = 0x161629;
                const fogConfig = CAMP_SCENE.fog || { color: fogDefaultColor, density: 25 };
                _c1.setHex(fogConfig.color !== undefined ? fogConfig.color : fogDefaultColor);
                engine.systems.fog.sync(fogConfig.density, undefined, _c1);
            }
            // Background color
            if (CAMP_SCENE && (CAMP_SCENE as any).bgColor !== undefined) {
                scene.background = new THREE.Color((CAMP_SCENE as any).bgColor);
            }
        }

        if (!isWarmup) {
            // Flush any stale chunk registrations from the AssetPreloader warmup pass.
            // The warmup calls CampWorld.build(_dummyScene, ..., true) which registers
            // tree meshes against _dummyScene. If not cleared here, the _lastChunkX/Z
            // guard in ChunkManager.update fires as a no-op and trees stay invisible.
            ChunkManager.clear();
        }

        const terrainSize = isWarmup ? 1 : 1500;
        await CampWorld.setupTerrain(scene, textures, terrainSize, hasSnow, isWarmup);

        if (!isWarmup) {
            ChunkManager.update(new THREE.Vector3(0, 0, 0), scene);
        }

        const { interactables, outlines } = CampWorld.setupStations(scene, textures, CAMP_SCENE.stationPositions);
        const envState = CampWorld.initEffects(scene, textures, activeWeather, isWarmup);

        return { interactables, outlines, envState };
    },

    setupTerrain: async (scene: THREE.Scene, textures: Textures, size: number = 1500, hasSnow: boolean = true, isWarmup: boolean = false) => {
        // Clone MATERIALS.dirt (without world-space anti-tile double-scaling!) and patch ONLY the water cutout
        // so the Camp ground stays crisp & smooth while cleanly cutting out the lake!
        if (!cachedTerrainMat) {
            cachedTerrainMat = patchCutoutMaterial(
                new THREE.MeshStandardMaterial().copy(MATERIALS.dirt as THREE.MeshStandardMaterial)
            );
            cachedTerrainMat.userData.isSharedAsset = true;
        } else if (!cachedTerrainMat.map && MATERIALS.dirt.map) {
            cachedTerrainMat.map = MATERIALS.dirt.map;
            if (MATERIALS.dirt.bumpMap) cachedTerrainMat.bumpMap = MATERIALS.dirt.bumpMap;
        }

        if (cachedTerrainMat.map && cachedTerrainMat.map.repeat.x !== 60) {
            cachedTerrainMat.map.repeat.set(60, 60);
            cachedTerrainMat.map.updateMatrix();
        }
        if (cachedTerrainMat.bumpMap && cachedTerrainMat.bumpMap.repeat.x !== 60) {
            cachedTerrainMat.bumpMap.repeat.set(60, 60);
            cachedTerrainMat.bumpMap.updateMatrix();
        }

        const groundGeo = new THREE.PlaneGeometry(size, size);
        const ground = new THREE.Mesh(groundGeo, cachedTerrainMat);
        ground.name = 'GROUND';

        ground.rotation.x = -Math.PI / 2;
        ground.receiveShadow = true;
        scene.add(ground);

        setupMountains(scene);
        setupCampLake(scene, ground, isWarmup);
        setupCampStump(scene, textures);
        setupCampRocks(scene);
        setupCampGrass(scene);
        await setupTrees(scene, hasSnow);
    },

    setupStations: (scene: THREE.Scene, textures: Textures, stationsPos: { id: string, pos: THREE.Vector3 }[]) => {
        const interactables: THREE.Mesh[] = [];
        const outlines: Record<string, THREE.LineSegments> = {};
        const { camp_warmWood: warmWoodMat, camp_darkerWood: darkerWoodMat, camp_metal: metalMat, camp_ammoGreen: ammoGreenMat } = MATERIALS;

        const rackGroup = new THREE.Group();
        const p1 = new THREE.Mesh(GEOMETRY.box, darkerWoodMat); p1.scale.set(0.2, 4.0, 0.2); p1.position.set(-1.8, 2, -0.4); rackGroup.add(p1);
        const p2 = new THREE.Mesh(GEOMETRY.box, darkerWoodMat); p2.scale.set(0.2, 4.0, 0.2); p2.position.set(1.8, 2, -0.4); rackGroup.add(p2);
        for (let i = 0; i < 5; i++) {
            const slat = new THREE.Mesh(GEOMETRY.box, warmWoodMat);
            slat.scale.set(3.6, 0.3, 0.1);
            slat.position.set(0, 0.8 + i * 0.7, -0.4); rackGroup.add(slat);
        }

        const rackWeapons = [WeaponID.RIFLE, WeaponID.SHOTGUN, WeaponID.SMG, WeaponID.FLAMETHROWER];
        for (let i = 0; i < rackWeapons.length; i++) {
            const wep = ModelFactory.createWeapon(rackWeapons[i]).mesh;
            wep.scale.setScalar(1.65);
            wep.position.set(-1.2 + i * 0.8, 0.95, 0.05);
            wep.rotation.set(-Math.PI / 2 + 0.25, 0, 0);
            rackGroup.add(wep);
        }

        const c1 = new THREE.Mesh(GEOMETRY.box, ammoGreenMat); c1.scale.set(0.8, 0.5, 0.6); c1.position.set(-2.0, 0.25, 0.6); c1.rotation.y = 0.3; rackGroup.add(c1);
        const c2 = new THREE.Mesh(GEOMETRY.box, ammoGreenMat); c2.scale.set(0.8, 0.5, 0.6); c2.position.set(-0.9, 0.25, 0.4); c2.rotation.y = 1.4; rackGroup.add(c2);
        const c3 = new THREE.Mesh(GEOMETRY.box, ammoGreenMat); c3.scale.set(0.8, 0.5, 0.6); c3.position.set(-1.8, 0.75, 0.65); c3.rotation.y = 0.6; rackGroup.add(c3);

        const deskGroup = new THREE.Group();
        const dW = 2.4, dD = 1.4, dH = 1.1;
        const dTop = new THREE.Mesh(GEOMETRY.box, warmWoodMat);
        dTop.scale.set(dW, 0.1, dD);
        dTop.position.y = dH; deskGroup.add(dTop);
        const legPositions = [[-1, -1], [1, -1], [-1, 1], [1, 1]];
        for (let i = 0; i < legPositions.length; i++) {
            const p = legPositions[i];
            const l = new THREE.Mesh(GEOMETRY.box, darkerWoodMat);
            l.scale.set(0.15, dH, 0.15);
            l.position.set(p[0] * (dW / 2 - 0.2), dH / 2, p[1] * (dD / 2 - 0.2));
            deskGroup.add(l);
        }
        for (let i = 0; i < 3; i++) {
            // Reuse color palette to avoid "new Material()"
            const b = new THREE.Mesh(GEOMETRY.box, CAMP_PROP_PALETTE[i % CAMP_PROP_PALETTE.length]);
            b.scale.set(0.7, 0.12, 0.9);
            b.position.set(-0.6, dH + 0.06 + (i * 0.13), -0.1);
            b.rotation.y = (Math.random() - 0.5) * 0.4;
            deskGroup.add(b);
        }
        const openBook = new THREE.Group();
        const pageL = new THREE.Mesh(GEOMETRY.box, MATERIALS.camp_paper); pageL.scale.set(0.42, 0.03, 0.65); pageL.position.set(-0.2, 0.15, 0); pageL.rotation.z = 0.15; openBook.add(pageL);
        const pageR = new THREE.Mesh(GEOMETRY.box, MATERIALS.camp_paper); pageR.scale.set(0.42, 0.03, 0.65); pageR.position.set(0.2, 0.15, 0); pageR.rotation.z = -0.15; openBook.add(pageR);
        openBook.position.set(0.6, dH + 0.02, 0.3); openBook.rotation.y = -0.3; deskGroup.add(openBook);

        const mapGroup = new THREE.Group();
        const bW = 3.5, bH = 2.2;
        const mL = new THREE.Mesh(GEOMETRY.box, darkerWoodMat); mL.scale.set(0.2, 4.0, 0.2); mL.position.set(-bW / 2, 2, 0); mapGroup.add(mL);
        const mR = new THREE.Mesh(GEOMETRY.box, darkerWoodMat); mR.scale.set(0.2, 4.0, 0.2); mR.position.set(bW / 2, 2, 0); mapGroup.add(mR);
        const board = new THREE.Mesh(GEOMETRY.box, warmWoodMat); board.scale.set(bW, bH, 0.1); board.position.y = 2.8; mapGroup.add(board);
        const mapGeo = stationGeometries.map_plane || new THREE.PlaneGeometry(2.0, 1.4);
        stationGeometries.map_plane = mapGeo;
        const map = new THREE.Mesh(mapGeo, MATERIALS.camp_paper.clone());
        (map.material as THREE.MeshStandardMaterial).map = getCachedCanvasTexture(256, 256, 'map');
        map.position.set(0, 2.8, 0.06); mapGroup.add(map);
        const noteTex = getCachedCanvasTexture(128, 128, 'note');
        const noteGeo = stationGeometries.note_plane || new THREE.PlaneGeometry(0.4, 0.5);
        stationGeometries.note_plane = noteGeo;
        const sharedNoteMat = MATERIALS.camp_paper.clone();
        sharedNoteMat.map = noteTex;
        sharedNoteMat.transparent = true;
        sharedNoteMat.userData = { isSharedAsset: true };
        for (let i = 0; i < 3; i++) {
            const note = new THREE.Mesh(noteGeo, sharedNoteMat);
            const angle = (i / 4) * Math.PI * 2;
            note.position.set(Math.cos(angle) * 1.2, 2.8 + Math.sin(angle) * 0.7, 0.8);
            note.rotation.z = (Math.random() - 0.5) * 1.2;
            mapGroup.add(note);
        }

        const medGroup = new THREE.Group();
        const cH = 5.0, cW = 2.0, cD = 0.8, th = 0.1;
        const back = new THREE.Mesh(GEOMETRY.box, warmWoodMat); back.scale.set(cW, cH, th); back.position.set(0, cH / 2, -cD / 2 + th / 2); medGroup.add(back);
        const sL = new THREE.Mesh(GEOMETRY.box, warmWoodMat); sL.scale.set(th, cH, cD); sL.position.set(-cW / 2 + th / 2, cH / 2, 0); medGroup.add(sL);
        const sR = new THREE.Mesh(GEOMETRY.box, warmWoodMat); sR.scale.set(th, cH, cD); sR.position.set(cW / 2 - th / 2, cH / 2, 0); medGroup.add(sR);
        const top = new THREE.Mesh(GEOMETRY.box, warmWoodMat); top.scale.set(cW, th, cD); top.position.set(0, cH - th / 2, 0); medGroup.add(top);
        const bot = new THREE.Mesh(GEOMETRY.box, warmWoodMat); bot.scale.set(cW, th, cD); bot.position.set(0, th / 2, 0); medGroup.add(bot);
        const cDoor = new THREE.Mesh(GEOMETRY.box, darkerWoodMat); cDoor.scale.set(cW - 0.1, cH * 0.3, th); cDoor.position.set(0, cH * 0.15, cD / 2); medGroup.add(cDoor);
        for (let h = 0; h < 3; h++) {
            const yBase = cH * 0.4 + (h * 1.0);
            const shelf = new THREE.Mesh(GEOMETRY.box, darkerWoodMat); shelf.scale.set(cW - th * 2, th / 2, cD - th); shelf.position.set(0, yBase, 0); medGroup.add(shelf);
            for (let f = 0; f < 3; f++) {
                const isRound = Math.random() > 0.5;
                // Reuse color palette for bottles
                const bMat = CAMP_PROP_PALETTE[(f + h) % CAMP_PROP_PALETTE.length];
                const b = new THREE.Mesh(isRound ? new THREE.SphereGeometry(0.12, 8, 8) : new THREE.BoxGeometry(0.15, 0.4, 0.15), bMat);
                b.position.set(-0.7 + f * 0.28, yBase + 0.25, 0);
                medGroup.add(b);
                if (isRound) {
                    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.2), bMat);
                    neck.position.set(b.position.x, b.position.y + 0.15, b.position.z); medGroup.add(neck);
                }
            }
        }
        const medkit = new THREE.Group();
        const box = new THREE.Mesh(GEOMETRY.box, MATERIALS.camp_medkitRed); box.scale.set(0.7, 0.4, 0.4); medkit.add(box);
        const crossMat = MATERIALS.camp_cross;
        const crossV = new THREE.Mesh(GEOMETRY.box, crossMat); crossV.scale.set(0.15, 0.35, 0.42); crossV.position.set(0, 0, 0.01); medkit.add(crossV);
        const crossH = new THREE.Mesh(GEOMETRY.box, crossMat); crossH.scale.set(0.35, 0.15, 0.42); crossH.position.set(0, 0, 0.01); medkit.add(crossH);
        medkit.position.set(0.5, cH * 0.4 + 0.25, 0); medGroup.add(medkit);

        const rad = 7.5;
        rackGroup.position.set(-rad * 0.8, 0, -rad * 0.5); rackGroup.lookAt(0, 0, 0); scene.add(rackGroup);
        deskGroup.position.set(-rad * 0.3, 0, -rad * 0.95); deskGroup.lookAt(0, 0, 0); scene.add(deskGroup);
        mapGroup.position.set(rad * 0.3, 0, -rad * 0.95); mapGroup.lookAt(0, 0, 0); scene.add(mapGroup);
        medGroup.position.set(rad * 0.8, 0, -rad * 0.5); medGroup.lookAt(0, 0, 0); scene.add(medGroup);

        // Batch all static visual station meshes across all 4 camp stations by material (-50+ draw calls!)
        // Must run BEFORE adding invisible interactable hitboxes & hover outlines.
        const stationGroups = [rackGroup, deskGroup, mapGroup, medGroup];
        const stationBuckets = new Map<THREE.Material, THREE.Mesh[]>();
        for (let i = 0; i < stationGroups.length; i++) {
            stationGroups[i].updateMatrixWorld(true);
            stationGroups[i].traverse((obj: any) => {
                if (obj.isMesh && !obj.isInstancedMesh && obj.geometry && !Array.isArray(obj.material)) {
                    let list = stationBuckets.get(obj.material);
                    if (!list) {
                        list = [];
                        stationBuckets.set(obj.material, list);
                    }
                    list.push(obj);
                }
            });
        }
        const batchGroup = new THREE.Group();
        batchGroup.name = 'CAMP_STATIONS_BATCH';
        stationBuckets.forEach((meshes, mat) => {
            if (meshes.length < 2) return;
            const geos: THREE.BufferGeometry[] = [];
            const valid: THREE.Mesh[] = [];
            for (let i = 0; i < meshes.length; i++) {
                const m = meshes[i];
                if (!m.geometry.attributes?.position) continue;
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
                g.applyMatrix4(m.matrixWorld);
                geos.push(g);
                valid.push(m);
            }
            if (geos.length < 2) {
                for (let i = 0; i < geos.length; i++) geos[i].dispose();
                return;
            }
            const merged = BufferGeometryUtils.mergeGeometries(geos, false);
            for (let i = 0; i < geos.length; i++) geos[i].dispose();
            if (merged) {
                for (let i = 0; i < valid.length; i++) {
                    valid[i].parent?.remove(valid[i]);
                }
                const mm = new THREE.Mesh(merged, mat);
                mm.castShadow = true;
                mm.receiveShadow = true;
                mm.matrixAutoUpdate = false;
                mm.updateMatrix();
                batchGroup.add(mm);
            }
        });
        if (batchGroup.children.length > 0) {
            scene.add(batchGroup);
        }

        const rackInteract = new THREE.Mesh(new THREE.BoxGeometry(4, 4, 2), MATERIALS.camp_interactable);
        rackInteract.position.y = 2; rackInteract.userData = { id: 'armory', name: 'armory' }; rackGroup.add(rackInteract); interactables.push(rackInteract);
        const rackOutline = createOutline(new THREE.BoxGeometry(4, 4, 2), MATERIALS.camp_outline_gold); rackOutline.position.y = 2; rackGroup.add(rackOutline); outlines['armory'] = rackOutline;

        const logInteract = new THREE.Mesh(new THREE.BoxGeometry(2.5, 1.5, 1.5), MATERIALS.camp_interactable);
        logInteract.position.y = 0.75; logInteract.userData = { id: 'adventure_log', name: 'adventure_log' }; deskGroup.add(logInteract); interactables.push(logInteract);
        const logOutline = createOutline(new THREE.BoxGeometry(2.5, 1.5, 1.5), MATERIALS.camp_outline_green); logOutline.position.y = 0.75; deskGroup.add(logOutline); outlines['adventure_log'] = logOutline;

        const mapInteract = new THREE.Mesh(new THREE.BoxGeometry(4, 4, 1), MATERIALS.camp_interactable);
        mapInteract.position.y = 2; mapInteract.userData = { id: 'sectors', name: 'sectors' }; mapGroup.add(mapInteract); interactables.push(mapInteract);
        const mapOutline = createOutline(new THREE.BoxGeometry(4, 4, 1), MATERIALS.camp_outline_red); mapOutline.position.y = 2; mapGroup.add(mapOutline); outlines['sectors'] = mapOutline;

        const skillInteract = new THREE.Mesh(new THREE.BoxGeometry(2.5, 5, 2), MATERIALS.camp_interactable);
        skillInteract.position.y = 2.5; skillInteract.userData = { id: 'skills', name: 'skills' }; medGroup.add(skillInteract); interactables.push(skillInteract);
        const skillOutline = createOutline(new THREE.BoxGeometry(2.5, 5, 2), MATERIALS.camp_outline_purple); skillOutline.position.y = 2.5; medGroup.add(skillOutline); outlines['skills'] = skillOutline;

        for (let i = 0; i < stationGroups.length; i++) {
            _traverseStack.length = 0;
            _traverseStack.push(stationGroups[i]);

            while (_traverseStack.length > 0) {
                const c = _traverseStack.pop() as any;
                for (let childIdx = 0; childIdx < c.children.length; childIdx++) {
                    _traverseStack.push(c.children[childIdx]);
                }

                if (c.isMesh && c.material !== MATERIALS.camp_interactable) {
                    c.castShadow = true;
                    c.userData = c.userData || {};
                    c.userData.isSharedAsset = true;
                }
            }
        }

        return { interactables, outlines };
    },

    initEffects: (scene: THREE.Scene, textures: Textures, weatherType: WeatherType, isWarmup = false): CampEffectsState => {
        const engine = WinterEngine.getInstance();

        // ARCHITECTURAL UNIFICATION: Environmental sync is now handled by the engine during mountScene.
        const envConfig = { ...CAMP_SCENE, weather: { ...CAMP_SCENE.weather, type: weatherType } };

        const { fireLightData: fireData, cookingPot } = setupCampfire(scene, textures, isWarmup);

        const zeroMatrix = new THREE.Matrix4().makeScale(0, 0, 0);

        const flameCount = 40;
        const flames = new THREE.InstancedMesh(CONST_GEO.flame, MATERIALS.camp_flame, flameCount);
        flames.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        for (let i = 0; i < flameCount; i++) flames.setMatrixAt(i, zeroMatrix);
        scene.add(flames);
        const flameData = new Float32Array(flameCount * FLAME_VARS);

        const sparkleCount = 60;
        const sparkles = new THREE.InstancedMesh(CONST_GEO.spark, MATERIALS.camp_spark, sparkleCount);
        sparkles.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        for (let i = 0; i < sparkleCount; i++) sparkles.setMatrixAt(i, zeroMatrix);
        scene.add(sparkles);
        const sparkleData = new Float32Array(sparkleCount * SPARKLE_VARS);

        const smokeCount = 30;
        const smokeGeo = CONST_GEO.smoke.clone();
        const smokes = new THREE.InstancedMesh(smokeGeo, MATERIALS.camp_smoke, smokeCount);
        smokes.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        for (let i = 0; i < smokeCount; i++) smokes.setMatrixAt(i, zeroMatrix);

        // Setup custom alpha attribute on cloned per-visit smoke geometry so CONST_GEO.smoke stays clean
        const smokeAlphas = new Float32Array(smokeCount);
        smokes.geometry.setAttribute('instanceAlpha', new THREE.InstancedBufferAttribute(smokeAlphas, 1));

        scene.add(smokes);
        const smokeData = new Float32Array(smokeCount * SMOKE_VARS);

        // Swimming fish in the visible western half of the Camp lake + pooled water-splash droplets!
        const splashCount = 32;
        const splashMat = new THREE.MeshBasicMaterial({ color: 0xbfe6ff, transparent: true, opacity: 0.78 });
        const splashes = new THREE.InstancedMesh(CONST_GEO.spark, splashMat, splashCount);
        splashes.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        for (let i = 0; i < splashCount; i++) splashes.setMatrixAt(i, zeroMatrix);
        if (!isWarmup) scene.add(splashes);
        const splashData = new Float32Array(splashCount * SPARKLE_VARS);

        const fish: CampFishState[] = [];
        if (!isWarmup) {
            const fishConfigs: Array<[number, number, number, number, number]> = [
                [15.8,  1.2, 2.4, 2.0,  0.52],
                [17.5, -2.4, 2.8, 2.3, -0.44],
                [14.6, -0.8, 1.9, 2.2,  0.58],
                [18.8,  2.2, 2.6, 1.8, -0.48],
                [16.2, -4.6, 2.5, 2.0,  0.46],
                [19.4, -0.5, 3.0, 2.6,  0.39],
            ];
            for (let i = 0; i < fishConfigs.length; i++) {
                const [cx, cz, rx, rz, spd] = fishConfigs[i];
                const mesh = createWildlifeModel(WildlifeSpecies.FISH, i);
                mesh.scale.setScalar(0.85 + (i % 3) * 0.14);
                mesh.position.set(cx + rx, -0.35, cz);
                scene.add(mesh);
                fish.push({
                    mesh,
                    centerX: cx,
                    centerZ: cz,
                    radiusX: rx,
                    radiusZ: rz,
                    angle: (i / fishConfigs.length) * Math.PI * 2,
                    speed: spd,
                    cruiseY: -0.18 - (i % 3) * 0.05,
                    feedTimer: 1.4 + i * 1.15,
                    feedPhase: 0,
                    splashed: false
                });
            }
        }

        const state: CampEffectsState = {
            particles: { flames, sparkles, smokes, splashes, flameData, sparkleData, smokeData, splashData },
            fish,
            fireLight: fireData,
            cookingPot,
            timers: { flames: 0, sparkles: 0, smokes: 0, breath: 0 }
        };

        // Pre-warm the simulation
        for (let i = 0; i < 20; i++) {
            CampWorld.updateEffects(scene, state, 0.016, i * 0.016);
        }
        return state;
    },

    updateEffects: (scene: THREE.Scene, state: CampEffectsState, delta: number, now: number, activeMembers?: any[]) => {
        const engine = WinterEngine.getInstance();
        const wind = engine.systems.wind?.current || _fallbackWind;
        const camera = engine.camera.threeCamera;

        const { flames, sparkles, smokes, flameData, sparkleData, smokeData } = state.particles;

        // Create a TimeScale (1.0 at 60 FPS, 2.0 at 30 FPS)
        const timeScale = delta * 60.0;

        // Update our timers
        state.timers.flames += delta;
        state.timers.sparkles += delta;
        state.timers.smokes += delta;

        // 1. FLAMES (Previously spawned every second frame = ~0.033s)
        if (state.timers.flames > 0.033) {
            state.timers.flames = 0; // Reset
            for (let i = 0; i < flames.count; i++) {
                const idx = i * FLAME_VARS;
                if (flameData[idx] <= 0) {
                    flameData[idx] = 1.0;
                    flameData[idx + 1] = (Math.random() - 0.5) * 0.6;
                    flameData[idx + 2] = 0.45;
                    flameData[idx + 3] = (Math.random() - 0.5) * 0.6;
                    flameData[idx + 4] = 0.03 + Math.random() * 0.04;
                    flameData[idx + 5] = Math.random() * Math.PI;
                    flameData[idx + 6] = Math.random() * Math.PI;
                    flameData[idx + 7] = Math.random() * Math.PI;
                    break;
                }
            }
        }

        for (let i = 0; i < flames.count; i++) {
            const idx = i * FLAME_VARS;
            if (flameData[idx] > 0) {
                // Apply timeScale to all movements:
                flameData[idx] -= 0.015 * timeScale;
                flameData[idx + 1] += wind.x * timeScale;
                flameData[idx + 2] += flameData[idx + 4] * timeScale;
                flameData[idx + 3] += wind.y * timeScale;
                flameData[idx + 6] += 0.05 * timeScale;

                _v1.set(flameData[idx + 1], flameData[idx + 2], flameData[idx + 3]);
                const s = Math.max(0.01, flameData[idx]);
                _s1.set(s, s * 1.2, s);
                _e1.set(flameData[idx + 5], flameData[idx + 6], flameData[idx + 7]);
                _q1.setFromEuler(_e1);
                _m1.compose(_v1, _q1, _s1);
                flames.setMatrixAt(i, _m1);

                _c1.copy(_flameStartColor).lerp(_flameEndColor, 1.0 - flameData[idx]).multiplyScalar(flameData[idx]);
                flames.setColorAt(i, _c1);

                if (flameData[idx] <= 0) { _m1.makeScale(0, 0, 0); flames.setMatrixAt(i, _m1); }
            }
        }
        flames.instanceMatrix.needsUpdate = true;
        if (flames.instanceColor) flames.instanceColor.needsUpdate = true;

        // 2. SPARKLES (Same logic, spawn every ~0.033s)
        if (state.timers.sparkles > 0.033) {
            state.timers.sparkles = 0;
            for (let i = 0; i < sparkles.count; i++) {
                const idx = i * SPARKLE_VARS;
                if (sparkleData[idx] <= 0) {
                    sparkleData[idx] = 1.0;
                    sparkleData[idx + 1] = (Math.random() - 0.5) * 1.0;
                    sparkleData[idx + 2] = 1.0;
                    sparkleData[idx + 3] = (Math.random() - 0.5) * 1.0;
                    sparkleData[idx + 4] = (Math.random() - 0.5) * 0.02;
                    sparkleData[idx + 5] = 0.05 + Math.random() * 0.05;
                    sparkleData[idx + 6] = (Math.random() - 0.5) * 0.02;
                    break;
                }
            }
        }

        for (let i = 0; i < sparkles.count; i++) {
            const idx = i * SPARKLE_VARS;
            if (sparkleData[idx] > 0) {
                sparkleData[idx] -= 0.01 * timeScale;
                sparkleData[idx + 1] += (sparkleData[idx + 4] + wind.x * 2.5) * timeScale;
                sparkleData[idx + 2] += sparkleData[idx + 5] * timeScale;
                sparkleData[idx + 3] += (sparkleData[idx + 6] + wind.y * 2.5) * timeScale;

                _v1.set(sparkleData[idx + 1], sparkleData[idx + 2], sparkleData[idx + 3]);
                const s = Math.max(0.001, sparkleData[idx] * 0.5);
                _s1.set(s, s, s);
                _m1.compose(_v1, _q1.identity(), _s1);
                sparkles.setMatrixAt(i, _m1);
                if (sparkleData[idx] <= 0) { _m1.makeScale(0, 0, 0); sparkles.setMatrixAt(i, _m1); }
            }
        }
        sparkles.instanceMatrix.needsUpdate = true;

        // 3. SMOKES (Previously spawned every 10th frame = ~0.16s)
        if (state.timers.smokes > 0.166) {
            state.timers.smokes = 0;
            for (let i = 0; i < smokes.count; i++) {
                const idx = i * SMOKE_VARS;
                if (smokeData[idx] <= 0) {
                    smokeData[idx] = 1.0;
                    smokeData[idx + 1] = (Math.random() - 0.5) * 0.5;
                    smokeData[idx + 2] = 2.0;
                    smokeData[idx + 3] = (Math.random() - 0.5) * 0.5;
                    smokeData[idx + 4] = 0.02;
                    break;
                }
            }
        }

        // 4. COLD BREATH PUFFS for player & human family members around the campfire (Zero-GC reuse of smokes pool!)
        if (activeMembers && activeMembers.length > 0) {
            state.timers.breath = (state.timers.breath || 0) + delta;
            if (state.timers.breath > 0.85) {
                state.timers.breath = 0;
                const fm = activeMembers[Math.floor(Math.random() * activeMembers.length)];
                if (fm?.mesh?.visible && fm.mesh.userData?.race !== 'animal') {
                    for (let i = 0; i < smokes.count; i++) {
                        const idx = i * SMOKE_VARS;
                        if (smokeData[idx] <= 0) {
                            const rY = fm.mesh.rotation.y;
                            const h = (fm.mesh.userData?.geometryHeight || 1.6) * (fm.mesh.scale?.y || 1) * 0.88;
                            smokeData[idx] = 0.36; // Shorter lifetime -> small frosty puff
                            smokeData[idx + 1] = fm.mesh.position.x + Math.sin(rY) * 0.25;
                            smokeData[idx + 2] = fm.mesh.position.y + h;
                            smokeData[idx + 3] = fm.mesh.position.z + Math.cos(rY) * 0.25;
                            smokeData[idx + 4] = 0.012;
                            break;
                        }
                    }
                }
            }
        }

        const smokeAlphas = smokes.geometry.getAttribute('instanceAlpha') as THREE.InstancedBufferAttribute;
        for (let i = 0; i < smokes.count; i++) {
            const idx = i * SMOKE_VARS;
            if (smokeData[idx] > 0) {
                smokeData[idx] -= 0.005 * timeScale;
                smokeData[idx + 2] += smokeData[idx + 4] * timeScale;
                smokeData[idx + 1] += wind.x * 1.5 * timeScale;
                smokeData[idx + 3] += wind.y * 1.5 * timeScale;

                _v1.set(smokeData[idx + 1], smokeData[idx + 2], smokeData[idx + 3]);

                const age = (1.0 - smokeData[idx]);
                const s = 1.2 + age * 2.5; // Scale does not need timeScale, it is based on 'age'
                _s1.set(s, s, s);

                _q1.copy(camera.quaternion);
                _m1.compose(_v1, _q1, _s1);
                smokes.setMatrixAt(i, _m1);

                smokeAlphas.setX(i, smokeData[idx] * 0.3);

                _c1.setHex(0x444444);
                smokes.setColorAt(i, _c1);

                if (smokeData[idx] <= 0) { _m1.makeScale(0, 0, 0); smokes.setMatrixAt(i, _m1); smokeAlphas.setX(i, 0); }
            }
        }
        smokes.instanceMatrix.needsUpdate = true;
        smokeAlphas.needsUpdate = true;
        if (smokes.instanceColor) smokes.instanceColor.needsUpdate = true;

        // 5. SWIMMING FISH IN CAMP LAKE + SURFACE FEEDING RIPPLES & SPLASH DROPLETS (Zero-GC)
        const fishList = state.fish;
        const splashes = state.particles.splashes;
        const splashData = state.particles.splashData;
        if (fishList && fishList.length > 0) {
            const waterSys = engine.systems.water;
            for (let i = 0; i < fishList.length; i++) {
                const f = fishList[i];
                f.angle += f.speed * delta;
                const fx = f.centerX + Math.cos(f.angle) * f.radiusX;
                const fz = f.centerZ + Math.sin(f.angle) * f.radiusZ;
                const vx = -Math.sin(f.angle) * f.radiusX * f.speed;
                const vz =  Math.cos(f.angle) * f.radiusZ * f.speed;

                let fy = f.cruiseY + Math.sin(now * 0.002 + i * 1.7) * 0.05;
                let pitch = 0;

                if (f.feedPhase > 0) {
                    f.feedPhase += delta * 1.15;
                    if (f.feedPhase >= 1.0) {
                        f.feedPhase = 0;
                        f.splashed = false;
                        f.feedTimer = 3.2 + Math.random() * 4.5;
                    } else {
                        // Smooth arc up to water surface (y ≈ 0.09) to nibble, then dive back down
                        const arc = Math.sin(f.feedPhase * Math.PI);
                        fy = f.cruiseY + (0.09 - f.cruiseY) * arc;
                        pitch = -Math.cos(f.feedPhase * Math.PI) * 0.42;

                        if (!f.splashed && f.feedPhase >= 0.42) {
                            f.splashed = true;
                            waterSys?.spawnRipple(fx, fz, now, 0.07);
                            if (splashData) {
                                let spawned = 0;
                                for (let p = 0; p < splashData.length / SPARKLE_VARS && spawned < 6; p++) {
                                    const idx = p * SPARKLE_VARS;
                                    if (splashData[idx] <= 0) {
                                        const a = (spawned / 6) * Math.PI * 2 + Math.random() * 0.5;
                                        const spd = 0.7 + Math.random() * 0.85;
                                        splashData[idx] = 0.55 + Math.random() * 0.25;
                                        splashData[idx + 1] = fx;
                                        splashData[idx + 2] = 0.10;
                                        splashData[idx + 3] = fz;
                                        splashData[idx + 4] = Math.cos(a) * spd;
                                        splashData[idx + 5] = 1.6 + Math.random() * 1.1;
                                        splashData[idx + 6] = Math.sin(a) * spd;
                                        spawned++;
                                    }
                                }
                            }
                        }
                    }
                } else {
                    f.feedTimer -= delta;
                    if (f.feedTimer <= 0) {
                        f.feedPhase = 0.001;
                        f.splashed = false;
                    }
                }

                f.mesh.position.set(fx, fy, fz);
                f.mesh.rotation.set(pitch, Math.atan2(vx, vz), 0);
                // Gentle tail wag
                const tail = f.mesh.userData?.wildlifeRig?.tail;
                if (tail) tail.rotation.y = Math.sin(now * 0.011 + i * 2.1) * 0.42;
            }
        }

        if (splashes && splashData) {
            let anySplash = false;
            for (let i = 0; i < splashes.count; i++) {
                const idx = i * SPARKLE_VARS;
                if (splashData[idx] > 0) {
                    anySplash = true;
                    splashData[idx] -= delta;
                    splashData[idx + 5] -= 7.5 * delta; // Gravity
                    splashData[idx + 1] += splashData[idx + 4] * delta;
                    splashData[idx + 2] += splashData[idx + 5] * delta;
                    splashData[idx + 3] += splashData[idx + 6] * delta;
                    if (splashData[idx] <= 0 || splashData[idx + 2] < 0.02) {
                        splashData[idx] = 0;
                        _m1.makeScale(0, 0, 0);
                        splashes.setMatrixAt(i, _m1);
                    } else {
                        const s = Math.max(0.25, splashData[idx] * 2.2);
                        _v1.set(splashData[idx + 1], splashData[idx + 2], splashData[idx + 3]);
                        _s1.set(s, s, s);
                        _m1.compose(_v1, _q1.identity(), _s1);
                        splashes.setMatrixAt(i, _m1);
                    }
                }
            }
            if (anySplash) splashes.instanceMatrix.needsUpdate = true;
        }
    },

    warmupStationAssets: () => {
        const engine = WinterEngine.getInstance();
        const t1 = getCachedCanvasTexture(256, 256, 'map');
        const t2 = getCachedCanvasTexture(128, 128, 'note');

        if (engine.renderer) {
            engine.renderer.initTexture(t1);
            engine.renderer.initTexture(t2);
        }

        if (!stationGeometries.barrel) stationGeometries.barrel = new THREE.CylinderGeometry(0.03, 0.03, 1.2);
        if (!stationGeometries.map_plane) stationGeometries.map_plane = new THREE.PlaneGeometry(2.0, 1.4);
        if (!stationGeometries.note_plane) stationGeometries.note_plane = new THREE.PlaneGeometry(0.4, 0.5);
    },

    setupFamilyMembers: (scene: THREE.Scene, rescuedIndices: number[], debugMode: boolean, playerCharacter: any, familyMembersData: any[]) => {
        const familyGroup = new THREE.Group();
        const interactables: THREE.Mesh[] = [];
        const familyMembers: any[] = [];
        const activeMembers: any[] = [];
        const rescuedSet = new Set(rescuedIndices || []);

        // Always include all potential members to support Zero-GC toggling
        const allMembers = [playerCharacter, ...familyMembersData];
        const humans = allMembers.filter(m => m.race === 'human');
        const animals = allMembers.filter(m => m.race === 'animal');

        for (let globalIdx = 0; globalIdx < allMembers.length; globalIdx++) {
            const memberData = allMembers[globalIdx];
            const isAnimal = memberData.race === 'animal';
            const member = ModelFactory.createFamilyMember(isAnimal ? { ...memberData, curledUp: true } : memberData);

            // Visibility Logic: Player & Pixel (curled by the fire!) are always visible; others depend on rescue status OR debug mode
            const isPixel = memberData.name === 'Pixel';
            const isRescued = globalIdx === 0 || isPixel || rescuedSet.has(familyMembersData.indexOf(memberData));
            member.visible = isRescued || debugMode;

            if (globalIdx === 0) {
                member.userData.id = `player_${memberData.name}`;
                member.userData.type = 'family';
            }
            let angle = 0, radius = isAnimal ? 3.35 : 5.0;

            if (isAnimal) {
                angle = 1.02 + animals.indexOf(memberData) * 0.34;
            } else {
                const idx = humans.indexOf(memberData);
                angle = -(humans.length - 1) * 0.36 / 2 + idx * 0.36;
            }

            member.position.set(Math.sin(angle) * radius, 0, Math.cos(angle) * radius);
            // Use clean Y-only yaw facing the campfire (0, 0, 0) — avoids lookAt's (-PI, 0, -PI) Euler gimbal flip
            member.rotation.set(0, Math.atan2(-member.position.x, -member.position.z), 0);

            // Zero-GC replacement for .find()
            let bodyMesh = null;
            for (let c = 0; c < member.children.length; c++) {
                if (member.children[c].userData.isBody) {
                    bodyMesh = member.children[c];
                    break;
                }
            }

            const emissiveMaterials: THREE.MeshStandardMaterial[] = [];

            // Zero-GC Stack Traversal instead of .traverse(closure)
            _traverseStack.length = 0;
            _traverseStack.push(member);

            while (_traverseStack.length > 0) {
                const current = _traverseStack.pop() as any;

                for (let c = 0; c < current.children.length; c++) {
                    _traverseStack.push(current.children[c]);
                }

                if (current.isMesh) {
                    const m = current as THREE.Mesh;
                    m.castShadow = true;
                    m.userData.groupId = member.userData.id;
                    m.userData.id = member.userData.id;
                    m.userData.name = member.userData.name;
                    m.userData.type = 'family';

                    if (m.material) {
                        const mats = Array.isArray(m.material) ? m.material : [m.material];
                        const clonedMats = [];

                        for (let i = 0; i < mats.length; i++) {
                            // [VINTERDÖD OPTIMIZATION] Avoid .clone() on materials unless strictly necessary
                            if ('emissive' in mats[i]) {
                                const srcMat = mats[i] as THREE.MeshStandardMaterial;
                                const newMat = new THREE.MeshStandardMaterial().copy(srcMat);
                                newMat.userData = newMat.userData || {};
                                newMat.userData.isSharedAsset = true;
                                newMat.userData.baseEmissiveHex = srcMat.emissive.getHex();
                                newMat.userData.baseEmissiveIntensity = srcMat.emissiveIntensity;
                                emissiveMaterials.push(newMat);
                                clonedMats.push(newMat);
                            } else {
                                mats[i].userData = mats[i].userData || {};
                                mats[i].userData.isSharedAsset = true;
                                clonedMats.push(mats[i]);
                            }
                        }

                        // Avoid array wrapper if there's only one material
                        m.material = Array.isArray(m.material) || clonedMats.length > 1 ? clonedMats : clonedMats[0];
                    }
                }
            }
            familyGroup.add(member);

            const fmWrapper = {
                id: memberData.id,
                mesh: member,
                bodyMesh: bodyMesh || member,
                baseY: member.userData.baseY ?? 0,
                phase: Math.random() * Math.PI * 2,
                bounce: 0,
                name: memberData.name,
                seed: Math.random() * 100,
                emissiveMaterials
            };

            familyMembers.push(fmWrapper);

            if (member.visible) {
                activeMembers.push(fmWrapper);
                if (bodyMesh) interactables.push(bodyMesh as THREE.Mesh);
            }
        }
        scene.add(familyGroup);
        return { familyMembers, interactables, activeMembers };
    },

};
