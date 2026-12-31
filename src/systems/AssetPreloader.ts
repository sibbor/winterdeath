import * as THREE from 'three';
import { WinterEngine } from '../core/engine/WinterEngine';
import { GEOMETRY, MATERIALS, ModelFactory, createProceduralDiffuse, createProceduralTextures } from '../utils/assets';
import { MATERIALS_SKY } from '../utils/assets/materials_sky';
import { TEXTURES, AssetLoader } from '../utils/assets/AssetLoader';
import { createWaterMaterial, WaterGeometryPool } from '../utils/assets/materials_water';
import { MATERIALS_FOG } from '../utils/assets/materials_fog';
import { MATERIALS_WEATHER } from '../utils/assets/materials_weather';
import { WeatherType } from '../core/engine/EnvironmentalTypes';
import { FAMILY_MEMBERS, ZOMBIE_TYPES, BOSSES, WATER_SYSTEM, LIGHT_SYSTEM, LIGHT_SETTINGS } from '../content/constants';
import { VEGETATION_TYPE } from '../content/environment';
import { EnemyType } from '../entities/enemies/EnemyTypes';
import { VEHICLES, VehicleType } from '../content/vehicles';
import { VehicleID } from '../entities/vehicles/VehicleTypes';
import { ObjectGenerator } from '../core/world/generators/ObjectGenerator';
import { ResidentialGenerator } from '../core/world/generators/ResidentialGenerator';
import { VehicleGenerator } from '../core/world/generators/VehicleGenerator';
import { VegetationGenerator } from '../core/world/generators/VegetationGenerator';
import { PoiGenerator } from '../core/world/generators/PoiGenerator';
import { CampWorld, CAMP_SCENE } from '../components/camp/CampWorld';
import { SectorSystem } from './SectorSystem';
import { SectorBuilder } from '../core/world/SectorBuilder';
import { WaterShape } from '../types/WaterTypes';
import { ChestType } from '../game/session/SectorTypes';
import { registerSoundGenerators } from '../utils/audio/AudioLib';
import { audioEngine } from '../utils/audio/AudioEngine';
import { FXSystem } from './FXSystem';
import { ZombieRenderer } from '../core/renderers/ZombieRenderer';
import { warmupProceduralTextures, isProceduralTexturesReady } from '../utils/assets/procedural';
import { COLLECTIBLES } from '../content/collectibles';
import { WildlifeSpecies } from '../types/WildlifeTypes';
import { createWildlifeModel, createPixelModel, createSotisModel, createPanterModel } from '../utils/assets/models/WildlifeModels';
import { WEAPONS } from '../content/weapons';
import { PERKS } from '../content/perks';
import { FXParticleType } from '../types/FXTypes';
import { checkIsMobileDevice } from '../utils/device';
import { SystemID } from './System';
import { LoadingProgressStore } from '../store/LoadingProgressStore';

const warmedModules = new Set<string>();
const activePromises = new Map<string, Promise<void>>();
let lastSectorIndex = -1;

// Global asynkron kö för att skydda Zero-GC scratchpads från Race Conditions
let _globalWarmupQueue: Promise<void> = Promise.resolve();

// --- PERSISTENT SHARED MODEL POOL ---
const sharedPool: THREE.Object3D[] = [];
let sharedPoolPopulated = false;
// Tracks which lighting/fog environment signatures the sharedPool has been compiled for
// (e.g. Camp has 0 SpotLights while Sector has 1 SpotLight; fog may also differ per sector)
const compiledPoolEnvs = new Set<string>();
const _warmupFogExp2 = new THREE.FogExp2(0x020208, 0.005);

// --- PERFORMANCE SCRATCHPADS & DUMMIES (Zero-GC) ---
const _dummyMatrix = new THREE.Matrix4();
const _traverseStack: THREE.Object3D[] = [];

// Reusable arrays to prevent GC allocations during sector transitions
const _compileTargets: THREE.Object3D[] = [];
const _cullStatusObjs: THREE.Object3D[] = [];
const _cullStatusBools: boolean[] = [];
const _toRemoveObjs: THREE.Object3D[] = [];

// Pre-allocate dummy water vectors globally
const _dummyRipples: THREE.Vector4[] = [];
const _dummyObjects: THREE.Vector4[] = [];
for (let i = 0; i < WATER_SYSTEM.MAX_RIPPLES; i++) _dummyRipples.push(new THREE.Vector4(0, 0, -1000, 0));
for (let i = 0; i < WATER_SYSTEM.MAX_FLOATING_OBJECTS; i++) _dummyObjects.push(new THREE.Vector4(0, 0, -1000, 0));

// Static arrays to prevent GC allocations
const BUMP_MAPS = ['snow_bump', 'asphalt_bump', 'stone_bump', 'dirt_bump', 'concrete_bump', 'brick_bump', 'bark_rough_bump'];
const FX_SOLID = [FXParticleType.DEBRIS, FXParticleType.SCRAP, FXParticleType.GLASS, FXParticleType.GORE];
const FX_GAS = [
    FXParticleType.FIRE, FXParticleType.LARGE_FIRE, FXParticleType.FLAME, FXParticleType.SPARK, FXParticleType.SMOKE,
    FXParticleType.LARGE_SMOKE, FXParticleType.FLASH, FXParticleType.SPLASH, FXParticleType.IMPACT,
    FXParticleType.SHOCKWAVE, FXParticleType.FROST_NOVA, FXParticleType.SCREECH_WAVE, FXParticleType.ELECTRIC_BEAM,
    FXParticleType.MAGNETIC_SPARKS, FXParticleType.GROUND_IMPACT, FXParticleType.IMPACT_SPLAT,
    FXParticleType.CAMPFIRE_FLAME, FXParticleType.CAMPFIRE_SPARK, FXParticleType.CAMPFIRE_SMOKE, FXParticleType.FLAMETHROWER_FIRE,
    FXParticleType.ENEMY_EFFECT_STUN, FXParticleType.ELECTRIC_FLASH, FXParticleType.ENEMY_EFFECT_FLAME,
    FXParticleType.ENEMY_EFFECT_SPARK, FXParticleType.BLAST_RADIUS,
    FXParticleType.BLOOD_SPLATTER, FXParticleType.BLACK_SMOKE, FXParticleType.DEBRIS_TRAIL,
    FXParticleType.SNOW_PUFF
];
const ALL_FX = [...FX_SOLID, ...FX_GAS];
const DEAD_BODY_TYPES = [EnemyType.WALKER, EnemyType.RUNNER, EnemyType.TANK, EnemyType.BLOATER];
const TREE_TYPES = [VEGETATION_TYPE.PINE, VEGETATION_TYPE.SPRUCE, VEGETATION_TYPE.OAK, VEGETATION_TYPE.BIRCH, VEGETATION_TYPE.DEAD_TREE];

// Reusable dummy scene for compilation
const _dummyScene = new THREE.Scene();

/**
 * Computes the actual WebGL shader-program permutation key for a material.
 * Collapses hundreds of standard colored MeshStandardMaterials into a handful of true
 * GPU shader programs instead of compiling once per material.uuid!
 */
function getMaterialShaderKey(mat: any): string {
    if (!mat) return 'null';
    const customKey = typeof mat.customProgramCacheKey === 'function' ? mat.customProgramCacheKey() : '';
    const hasCustomObc = mat.onBeforeCompile && mat.onBeforeCompile !== THREE.Material.prototype.onBeforeCompile;
    // ShaderMaterials and unkeyed onBeforeCompile materials keep their uuid so no custom shader is ever skipped
    if (mat.isShaderMaterial || (hasCustomObc && !customKey)) {
        return `${mat.type}_${mat.uuid}`;
    }
    const flags =
        (mat.map ? 1 : 0) |
        (mat.bumpMap ? 2 : 0) |
        (mat.normalMap ? 4 : 0) |
        (mat.roughnessMap ? 8 : 0) |
        (mat.alphaMap ? 16 : 0) |
        (mat.emissiveMap ? 32 : 0) |
        (mat.vertexColors ? 64 : 0) |
        (mat.flatShading ? 128 : 0) |
        (mat.transparent ? 256 : 0) |
        (mat.alphaTest > 0 ? 512 : 0) |
        (mat.fog === false ? 1024 : 0) |
        (mat.metalnessMap ? 2048 : 0) |
        (mat.wireframe ? 4096 : 0) |
        (mat.envMap ? 8192 : 0) |
        ((mat.side ?? 0) << 14) |
        ((mat.blending ?? 1) << 16);
    return `${mat.type}_${customKey}_${flags}`;
}

function getMeshProgramSignature(mesh: any): string {
    const mat = mesh.material;
    let matKey = '';
    if (Array.isArray(mat)) {
        for (let m = 0; m < mat.length; m++) {
            matKey += getMaterialShaderKey(mat[m]);
            if (m < mat.length - 1) matKey += ',';
        }
    } else {
        matKey = getMaterialShaderKey(mat);
    }
    return `${matKey}_${mesh.isInstancedMesh ? 1 : 0}_${mesh.instanceColor ? 1 : 0}_${mesh.isSkinnedMesh ? 1 : 0}_${mesh.castShadow ? 1 : 0}_${mesh.receiveShadow ? 1 : 0}`;
}

export const AssetPreloader = {
    systemId: SystemID.ASSET_PRELOADER,
    id: 'asset_preloader',
    enabled: true,
    persistent: true,

    isWarmedUp: (module: string = 'CORE') => warmedModules.has(module),

    warmupAsync: async (target: 'CORE' | 'CAMP' | 'SECTOR', yieldToMain?: () => Promise<void>, sectorId?: number) => {
        const moduleKey = target === 'SECTOR' ? `SECTOR_${sectorId ?? 0}` : target;

        // Kapsla in hela uppvärmningen i en task för att läggas i Promise-kön
        const warmupTask = async () => {
            // Swap-and-go 1-Slot Cache for Sectors
            if (target === 'SECTOR') {
                const currentSectorId = sectorId ?? 0;

                // If we are loading a NEW sector, evict the OLD sector from memory
                if (lastSectorIndex !== -1 && lastSectorIndex !== currentSectorId) {
                    const oldModuleKey = `SECTOR_${lastSectorIndex}`;
                    console.log(`[AssetPreloader] ♻️ Swapping cached sector: Evicting ${oldModuleKey} to make room for ${moduleKey}.`);
                    warmedModules.delete(oldModuleKey);
                }

                lastSectorIndex = currentSectorId;
            }

            if (warmedModules.has(moduleKey)) {
                console.log("[AssetPreloader] Already warmed up: ", moduleKey);
                return; // Already compiled
            }

            if (activePromises.has(moduleKey)) {
                console.log("[AssetPreloader] Already warming up: ", moduleKey);
                // Eftersom vi nu köar uppgifter är det osannolikt att detta träffas, 
                // men vi behåller det som skydd ifall UI:t dubbelklickar på något.
                await activePromises.get(moduleKey);
                return;
            }

            const isCore = target === 'CORE';
            const isCamp = target === 'CAMP';
            const isSector = target === 'SECTOR';
            const engine = WinterEngine.getInstance();

            const warmupTimings: Record<string, number> = {};
            const warmupStartTimes: Record<string, number> = {};

            const beginInternal = (id: string) => { warmupStartTimes[id] = performance.now(); };
            const endInternal = (id: string) => {
                const start = warmupStartTimes[id];
                if (start) warmupTimings[id] = (warmupTimings[id] || 0) + (performance.now() - start);
            };

            beginInternal('asset_warmup_total');
            console.info(`[AssetPreloader] ▶ START warming [${moduleKey}]`);

            // =========================================================
            // PHASE 1: CORE DATA FETCHING
            // =========================================================
            if (isCore) {
                beginInternal('core_assets');
                LoadingProgressStore.set(5);

                registerSoundGenerators();
                audioEngine.resume();
                FXSystem.preload(_dummyScene);

                if (yieldToMain) await yieldToMain();
                LoadingProgressStore.set(12);

                const procedural = createProceduralDiffuse();
                for (const key in procedural) {
                    engine.renderer.initTexture((procedural as any)[key]);
                }

                await AssetLoader.getInstance().waitForTextures();
                LoadingProgressStore.set(22);

                for (let i = 0; i < BUMP_MAPS.length; i++) {
                    const tex = (TEXTURES as any)[BUMP_MAPS[i]];
                    if (tex) engine.renderer.initTexture(tex);
                }

                const uiAssetsSet = new Set<string>([
                    `${import.meta.env.BASE_URL}assets/icons/ui/icon_dodge.png`,
                    `${import.meta.env.BASE_URL}assets/icons/ui/icon_reload.png`,
                    `${import.meta.env.BASE_URL}assets/icons/ui/icon_flashlight.png`,
                    `${import.meta.env.BASE_URL}assets/icons/ui/icon_flashlight_off.png`,
                    `${import.meta.env.BASE_URL}assets/icons/ui/icon_vehicle.svg`,
                    `${import.meta.env.BASE_URL}assets/icons/ui/skill_vitality.png`,
                    `${import.meta.env.BASE_URL}assets/icons/ui/skill_adrenaline.png`,
                    `${import.meta.env.BASE_URL}assets/icons/ui/skill_reflex.png`,
                    `${import.meta.env.BASE_URL}assets/icons/ui/popup_clue.svg`,
                    `${import.meta.env.BASE_URL}assets/icons/ui/popup_poi.svg`,
                    `${import.meta.env.BASE_URL}assets/icons/ui/popup_collectible.svg`,
                    `${import.meta.env.BASE_URL}assets/icons/ui/popup_zombie.svg`,
                    `${import.meta.env.BASE_URL}assets/icons/ui/popup_boss.svg`,
                    `${import.meta.env.BASE_URL}assets/icons/ui/popup_perk.svg`
                ]);

                for (let i = 0; i < PERKS.length; i++) {
                    const p = PERKS[i];
                    if (p && p.icon && p.icon.endsWith('.svg')) uiAssetsSet.add(p.icon);
                }

                for (const key in WEAPONS) {
                    const w = (WEAPONS as any)[key];
                    if (w.icon && w.iconIsPng) uiAssetsSet.add(w.icon);
                }

                const allUiAssets = Array.from(uiAssetsSet);
                const imagePromises: Promise<void>[] = [];
                for (let i = 0; i < allUiAssets.length; i++) {
                    const img = new Image();
                    img.src = allUiAssets[i];
                    imagePromises.push(img.decode().catch(() => { }));
                }
                await Promise.all(imagePromises);
                LoadingProgressStore.set(30);
                endInternal('core_assets');

                if (!sharedPoolPopulated) {
                    beginInternal('shared_init');
                    await AssetPreloader._populateSharedPool(engine, yieldToMain);
                    sharedPoolPopulated = true;
                    endInternal('shared_init');
                }
                LoadingProgressStore.set(40);

                warmedModules.add(moduleKey);
                endInternal('asset_warmup_total');
                console.info(`[AssetPreloader] ✅ DONE [CORE]`);
                return;
            }

            // =========================================================
            // PHASE 2: SCENE COMPILATION
            // =========================================================
            beginInternal('scene_inject');
            LoadingProgressStore.set(15);

            // Clean dummy scene beforehand
            while (_dummyScene.children.length > 0) {
                _dummyScene.remove(_dummyScene.children[0]);
            }
            _dummyScene.fog = null;

            // Sync environment config first so we know exact sky/fog/shadow permutation
            let envConfig: any = null;
            let groundType = undefined;

            if (isCamp) {
                envConfig = CAMP_SCENE;
                groundType = 0;
            } else if (isSector) {
                const sector = await SectorSystem.loadSector(sectorId ?? 0);
                envConfig = sector.environment;
                groundType = sector.ground;
            }

            // Match live SkySystem + FogSystem + LightSystem + Player lights 1:1 on _dummyScene!
            // (EnvironmentManager.sync skips reAttach on warmup, so _dummyScene previously had
            // 0 DirectionalLights, 0 HemisphereLights, and fog=null — causing 100% cache misses!)
            const hasFog = !!(envConfig?.fog && (envConfig.fog.density ?? 0) > 0);
            const dirShadow = envConfig?.sky?.light?.castShadow !== false;

            if (hasFog) {
                _warmupFogExp2.color.setHex(envConfig.fog.color ?? envConfig.bgColor ?? 0x020208);
                _warmupFogExp2.density = 0.005;
                _dummyScene.fog = _warmupFogExp2;
            } else {
                _dummyScene.fog = null;
            }

            // 1. SkySystem HemisphereLight (NUM_HEMI_LIGHTS = 1)
            const dummyHemi = new THREE.HemisphereLight(0x9ab0cc, 0x333322, 0.6);
            _dummyScene.add(dummyHemi);

            // 2. SkySystem DirectionalLight (NUM_DIR_LIGHTS = 1, NUM_DIR_LIGHT_SHADOWS = 0 or 1)
            const dummyDir = new THREE.DirectionalLight(0xaaccff, 0.8);
            dummyDir.position.set(-80, 220, -350);
            dummyDir.castShadow = dirShadow;
            if (dirShadow) {
                dummyDir.shadow.mapSize.set(1024, 1024);
            }
            _dummyScene.add(dummyDir);

            // 3. LightSystem PointLight proxy pool (MAX_VISIBLE_LIGHTS, with MAX_SHADOW_CASTING_LIGHTS shadowed)
            const ENGINE_MAX_VISIBLE = LIGHT_SYSTEM.MAX_VISIBLE_LIGHTS;
            const SHADOW_BUDGET = LIGHT_SYSTEM.MAX_SHADOW_CASTING_LIGHTS;

            for (let i = 0; i < ENGINE_MAX_VISIBLE; i++) {
                const proxy = new THREE.PointLight(LIGHT_SYSTEM.DEFAULT_COLOR, 0, LIGHT_SYSTEM.DEFAULT_DISTANCE);
                proxy.name = `PreloadProxy_${i}`;
                proxy.userData.isProxy = true;
                proxy.position.set(0, -1000, 0);

                if (i < SHADOW_BUDGET) {
                    proxy.castShadow = true;
                    proxy.shadow.mapSize.set(LIGHT_SETTINGS.SHADOW_MAP_SIZE, LIGHT_SETTINGS.SHADOW_MAP_SIZE);
                    proxy.shadow.bias = LIGHT_SETTINGS.SHADOW_BIAS;
                    proxy.shadow.radius = LIGHT_SETTINGS.SHADOW_RADIUS;
                } else {
                    proxy.castShadow = false;
                }

                _dummyScene.add(proxy);
            }

            // 4. Player silhouette rim PointLight (CharacterModels.createPlayer attaches 1 PointLight, castShadow=false)
            // Always present in both Camp and Sector -> exact live NUM_POINT_LIGHTS = MAX_VISIBLE_LIGHTS + 1!
            const dummyRimLight = new THREE.PointLight(0xb8d4f0, 2.4, 9.5, 1.8);
            dummyRimLight.castShadow = false;
            dummyRimLight.position.set(0, 3, 0);
            _dummyScene.add(dummyRimLight);

            if (envConfig) {
                engine.syncEnvironment(envConfig, groundType, _dummyScene);
            }

            // Preload FX materials (like _blackSmoke) now that we have a scene
            FXSystem.preload(_dummyScene);

            // Camp
            if (isCamp) {
                const textures = createProceduralTextures();

                // Warm up camp specific materials
                for (const key in MATERIALS) {
                    if (key.startsWith('camp_') && key !== 'camp_star' && key !== 'camp_moonHalo') {
                        const mat = (MATERIALS as any)[key];
                        // Only warm up standard/basic/phong/lambert materials on a BoxGeometry
                        if (mat.isMeshStandardMaterial || mat.isMeshBasicMaterial || mat.isMeshPhongMaterial || mat.isMeshLambertMaterial) {
                            _dummyScene.add(new THREE.Mesh(GEOMETRY.box, mat));
                            if (mat.map) engine.renderer.initTexture(mat.map);
                        }
                    }
                }


                await CampWorld.build(_dummyScene, textures as any, CAMP_SCENE.weather.type, true);

                let lampsInScene = 0;
                _dummyScene.traverse((obj) => { if (obj instanceof THREE.PointLight) lampsInScene++; });
                console.log(`[AssetPreloader] CAMP: Compiling native shader for ${lampsInScene} natural light(s).`);
            }

            // Sector Basic Prep (Flashlight & Lights only)
            else if (isSector) {
                // Players flashlight (PointLight!)
                const dummyFlashlight = ModelFactory.createFlashlight();
                dummyFlashlight.position.set(0, 5, 0);
                _dummyScene.add(dummyFlashlight);
                _dummyScene.add(dummyFlashlight.target);

                // Lighting Proxies are already added in the loop above
                let lampsInScene = 0;
                _dummyScene.traverse((obj) => {
                    if (obj instanceof THREE.PointLight) {
                        lampsInScene++;
                    }
                });
                console.log(`[AssetPreloader] SECTOR: Initialized ${lampsInScene} lighting proxies for warmup.`);
            }
            endInternal('scene_inject');

            // =========================================================
            // PHASE 3: SMART COMPILE SHARED POOL
            // =========================================================
            beginInternal('compilation');

            const isMobile = checkIsMobileDevice();

            // =========================================================
            // SMART SHADER-SIGNATURE COMPILE (Fast on Desktop, Safe Time-Slicing on Mobile)
            // =========================================================
            const safeCompileAsync = async (rootNode: THREE.Object3D, logName: string) => {
                // Deduplicate meshes by true WebGL shader-program signature so we only compile each
                // unique GPU program once (reduces ~1,200 meshes down to ~15-35 unique programs!)
                _compileTargets.length = 0;
                const seenPrograms = new Set<string>();
                const hiddenDuplicates: THREE.Object3D[] = [];

                _traverseStack.length = 0;
                _traverseStack.push(rootNode);

                while (_traverseStack.length > 0) {
                    const obj = _traverseStack.pop() as any;
                    if ((obj.isMesh || obj.isSkinnedMesh) && obj.visible) {
                        const sig = getMeshProgramSignature(obj);
                        if (!seenPrograms.has(sig)) {
                            seenPrograms.add(sig);
                            _compileTargets.push(obj);
                        } else {
                            // Temporarily hide duplicate-program meshes so renderer.compile skips them!
                            obj.visible = false;
                            hiddenDuplicates.push(obj);
                        }
                    }
                    for (let i = 0; i < obj.children.length; i++) _traverseStack.push(obj.children[i]);
                }

                // Desktop fast path: compile all unique shader permutations cleanly without 20ms rAF sleeps
                if (!isMobile) {
                    if (_compileTargets.length <= 60) {
                        engine.renderer.compile(_dummyScene, engine.camera.threeCamera);
                    } else {
                        for (let i = 0; i < _compileTargets.length; i++) _compileTargets[i].visible = false;
                        const DESKTOP_CHUNK = 35;
                        for (let i = 0; i < _compileTargets.length; i += DESKTOP_CHUNK) {
                            const chunkEnd = Math.min(i + DESKTOP_CHUNK, _compileTargets.length);
                            for (let c = i; c < chunkEnd; c++) _compileTargets[c].visible = true;
                            engine.renderer.compile(_dummyScene, engine.camera.threeCamera);
                            for (let c = i; c < chunkEnd; c++) _compileTargets[c].visible = false;
                            if (yieldToMain) await yieldToMain();
                        }
                        for (let i = 0; i < _compileTargets.length; i++) _compileTargets[i].visible = true;
                    }
                } else {
                    // Mobile / iOS Watchdog protection: time-slice unique shader compilations
                    console.log(`📱 [AssetPreloader] Time-slicing ${logName} (${_compileTargets.length} unique shaders)...`);
                    for (let i = 0; i < _compileTargets.length; i++) _compileTargets[i].visible = false;
                    const CHUNK_SIZE = 12;
                    for (let i = 0; i < _compileTargets.length; i += CHUNK_SIZE) {
                        const chunkEnd = Math.min(i + CHUNK_SIZE, _compileTargets.length);
                        for (let c = i; c < chunkEnd; c++) _compileTargets[c].visible = true;

                        engine.renderer.compile(_dummyScene, engine.camera.threeCamera);

                        for (let c = i; c < chunkEnd; c++) _compileTargets[c].visible = false;

                        if (yieldToMain) {
                            await yieldToMain();
                        } else {
                            await new Promise<void>(resolve => requestAnimationFrame(() => setTimeout(resolve, 0)));
                        }
                    }
                    for (let i = 0; i < _compileTargets.length; i++) _compileTargets[i].visible = true;
                }

                // Restore visibility of duplicate-program meshes
                for (let i = 0; i < hiddenDuplicates.length; i++) {
                    hiddenDuplicates[i].visible = true;
                }
            };

            // Compile shared pool once per unique lighting/fog environment signature!
            // (Camp has 0 SpotLights; Sector has 1 SpotLight; fog/dirShadow may differ per sector)
            const poolEnvKey = `${isSector ? 'S' : 'C'}_fog${hasFog ? 1 : 0}_dirShadow${dirShadow ? 1 : 0}`;
            LoadingProgressStore.set(35);

            if (!compiledPoolEnvs.has(poolEnvKey) && sharedPoolPopulated) {
                console.log(`[AssetPreloader] Compiling Shared Pool for [${poolEnvKey}]...`);

                const dummyRoot = new THREE.Group();
                _dummyScene.add(dummyRoot);

                const compiledSignatures = new Set<string>();

                for (let i = 0; i < sharedPool.length; i++) {
                    const obj = sharedPool[i];
                    let isUniquePermutation = false;

                    _traverseStack.length = 0;
                    _traverseStack.push(obj);

                    while (_traverseStack.length > 0) {
                        const current = _traverseStack.pop() as any;

                        for (let c = 0; c < current.children.length; c++) {
                            _traverseStack.push(current.children[c]);
                        }

                        if (current.isMesh && current.material) {
                            const signature = getMeshProgramSignature(current);
                            if (!compiledSignatures.has(signature)) {
                                compiledSignatures.add(signature);
                                isUniquePermutation = true;
                            }
                        }
                    }

                    if (isUniquePermutation) {
                        obj.visible = true;
                        dummyRoot.add(obj);
                    }
                }

                await safeCompileAsync(dummyRoot, `Shared Pool (${poolEnvKey})`);

                for (let i = 0; i < dummyRoot.children.length; i++) {
                    dummyRoot.children[i].visible = false;
                }
                _dummyScene.remove(dummyRoot);
                compiledPoolEnvs.add(poolEnvKey);
            }
            LoadingProgressStore.set(55);

            // 4. LIGHTWEIGHT SECTOR SHADER WARMUP (Eliminates building the entire sector twice!)
            // Instead of running full SectorBuilder.build() and throwing the whole world away right
            // before GameSessionSetup builds it live, we only warm up the sector's unique GPU shaders:
            // ground, procedural textures, boss, and GPU-instanced ZombieRenderer!
            let warmupZombieRenderer: ZombieRenderer | null = null;
            if (isSector) {
                beginInternal('sector_build');
                if (!isProceduralTexturesReady()) {
                    await warmupProceduralTextures();
                }

                const sectorDef = SectorSystem.getSector(sectorId ?? 0);
                if (sectorDef && sectorDef.ground !== undefined && sectorDef.ground !== null) {
                    const warmupCtx = SectorBuilder.createWarmupContext(_dummyScene, sectorId ?? 0, yieldToMain);
                    await SectorBuilder.generateGround(warmupCtx, sectorDef.ground, { width: 1, depth: 1 });
                }

                // Boss unique materials/shaders (chains, ice, necrotic textures, HairShader)
                const bossData = BOSSES[sectorId ?? 0];
                if (bossData) {
                    _dummyScene.add(ModelFactory.createBoss('Boss', bossData));
                }

                // GPU instanced ZombieRenderer shader warmup (all 6 variants share 1 compiled program)
                warmupZombieRenderer = new ZombieRenderer(_dummyScene, 4);

                endInternal('sector_build');
            }

            await safeCompileAsync(_dummyScene, "Sector Specifics");
            LoadingProgressStore.set(68);

            const originalVp = new THREE.Vector4();
            engine.renderer.getViewport(originalVp);
            engine.renderer.setViewport(0, 0, 1, 1);

            // Forced GPU Processing (Zero-GC Array implementation)
            _cullStatusObjs.length = 0;
            _cullStatusBools.length = 0;

            _dummyScene.traverse(obj => {
                if ((obj as any).isMesh || (obj as any).isSkinnedMesh) {
                    _cullStatusObjs.push(obj);
                    _cullStatusBools.push(obj.frustumCulled);
                    obj.frustumCulled = false;
                }
            });

            engine.renderer.render(_dummyScene, engine.camera.threeCamera);

            // Restore culling status (Zero-GC fast loop)
            for (let i = 0; i < _cullStatusObjs.length; i++) {
                _cullStatusObjs[i].frustumCulled = _cullStatusBools[i];
            }

            engine.renderer.setViewport(originalVp);

            // Dispose temporary warmup ZombieRenderer if created
            if (warmupZombieRenderer) {
                warmupZombieRenderer.destroy();
                warmupZombieRenderer = null;
            }

            // Dummy Scene Zero-GC clean-up
            for (let i = _dummyScene.children.length - 1; i >= 0; i--) {
                const child = _dummyScene.children[i];
                _dummyScene.remove(child);

                // If it's a sector warmup, we want to be more aggressive with GC hints
                // by ensuring no hidden references remain in the object hierarchy.
                if (isSector) {
                    child.traverse((obj) => {
                        (obj as any)._preloaderWarmed = true;
                    });
                }
            }

            warmedModules.add(moduleKey);
            warmedModules.add(target);

            endInternal('compilation');
            endInternal('asset_warmup_total');

            const t = warmupTimings;
            const fmt = (k: string) => t[k] !== undefined ? `${t[k].toFixed(1)}ms` : 'skipped';
            console.info(
                `[AssetPreloader] ✅ DONE [${moduleKey}] in ${(t['asset_warmup_total'] ?? 0).toFixed(0)}ms\n` +
                `  ├─ scene inject: ${fmt('scene_inject')}\n` +
                `  └─ compilation:  ${fmt('compilation')}`
            );
        };

        // --- VINTERDÖD FIX: THE RACE CONDITION QUEUE ---
        // Ställ den nya uppvärmningen i kö efter den pågående (om det finns en).
        // Detta skyddar våra globala scratchpads från att bli överskrivna.
        const previousTaskInQueue = _globalWarmupQueue;

        const myPromise = previousTaskInQueue.then(() => {
            const promise = warmupTask().finally(() => { activePromises.delete(moduleKey); });
            activePromises.set(moduleKey, promise);
            return promise;
        });

        // Uppdatera det globala låset till att peka på den nya uppgiften.
        // Vi fångar eventuella fel (.catch) så att kön inte låser sig permanent om en sektor kraschar.
        _globalWarmupQueue = myPromise.catch((err) => {
            console.error(`[AssetPreloader] Warmup failed for ${moduleKey}:`, err);
        });

        return myPromise;
    },

    _populateSharedPool: async (engine: WinterEngine, yieldToMain?: () => Promise<void>) => {

        const matSignatureSet = new Set<string>();

        // Fast shader-program deduplication while populating shared pool
        const add = (obj: THREE.Object3D, createInstanced: boolean = false, forceShadow: boolean = false) => {
            // Strip any embedded PointLights from warmup prototypes so _dummyScene's NUM_POINT_LIGHTS
            // always matches live gameplay 1:1 (MAX_VISIBLE_LIGHTS + 1)!
            const embeddedLights: THREE.Object3D[] = [];
            _traverseStack.length = 0;
            _traverseStack.push(obj);
            while (_traverseStack.length > 0) {
                const curr = _traverseStack.pop() as any;
                if (curr.isPointLight) embeddedLights.push(curr);
                for (let c = 0; c < curr.children.length; c++) _traverseStack.push(curr.children[c]);
            }
            for (let l = 0; l < embeddedLights.length; l++) {
                embeddedLights[l].parent?.remove(embeddedLights[l]);
            }

            let hasUniqueMat = false;
            _traverseStack.length = 0;
            _traverseStack.push(obj);
            while (_traverseStack.length > 0) {
                const curr = _traverseStack.pop() as any;
                if (curr.isMesh && curr.material) {
                    const sig = getMeshProgramSignature(curr);
                    if (!matSignatureSet.has(sig)) {
                        matSignatureSet.add(sig);
                        hasUniqueMat = true;
                    }
                }
                for (let c = 0; c < curr.children.length; c++) _traverseStack.push(curr.children[c]);
            }
            if (!hasUniqueMat && !createInstanced) return;

            obj.visible = false;
            obj.matrixAutoUpdate = false;
            obj.updateMatrix();

            _traverseStack.length = 0;
            _traverseStack.push(obj);

            while (_traverseStack.length > 0) {
                const current = _traverseStack.pop() as any;

                current.matrixAutoUpdate = false;
                current.updateMatrix();

                for (let c = 0; c < current.children.length; c++) {
                    _traverseStack.push(current.children[c]);
                }

                if (current.isMesh) {
                    const mesh = current as THREE.Mesh;
                    if (forceShadow) mesh.castShadow = true;

                    const mat = mesh.material as any;
                    if (forceShadow) {
                        mesh.receiveShadow = mat && !mat.isMeshBasicMaterial && !mat.isShaderMaterial;
                    }

                    if (createInstanced && !current.isInstancedMesh) {
                        const iMesh = new THREE.InstancedMesh(mesh.geometry, mesh.material, 1);
                        iMesh.visible = false;
                        iMesh.matrixAutoUpdate = false;
                        iMesh.updateMatrix();
                        iMesh.setMatrixAt(0, _dummyMatrix);
                        iMesh.castShadow = mesh.castShadow;
                        iMesh.receiveShadow = mesh.receiveShadow;
                        sharedPool.push(iMesh);
                    }
                }
            }
            sharedPool.push(obj);
        };

        // --- PRUNED SHARED POOL (CORE ONLY) ---
        // We only add the absolutely essential base geometries and materials here.
        // Everything else is warmed up via Sector skeletons.

        // Universal Sky System Materials (Shared)
        for (const skyKey in MATERIALS_SKY) {
            const mat = (MATERIALS_SKY as any)[skyKey];
            if (mat.isShaderMaterial) {
                add(new THREE.Points(GEOMETRY.box, mat), false);
            } else if (mat.isSpriteMaterial) {
                add(new THREE.Sprite(mat), false);
            } else {
                add(new THREE.Mesh(GEOMETRY.box, mat), false);
            }
        }
        add(new THREE.Mesh(GEOMETRY.celestialBody, MATERIALS_SKY.moon), false);
        add(new THREE.Mesh(GEOMETRY.celestialBody, MATERIALS_SKY.sun), false);

        // Core UI/Material testers
        for (const key of ['snow', 'dirt', 'asphalt', 'stone', 'concrete', 'gravel']) {
            const mat = (MATERIALS as any)[key];
            if (mat) add(new THREE.Mesh(GEOMETRY.box, mat), false);
        }


        // Using globally pre-allocated vectors to prevent GC spikes and pre-warm high-density geometry
        const cachedGeo = WaterGeometryPool.getGeometry(10, 10, WaterShape.RECT);
        const coreWaterMat = createWaterMaterial(10, 10, _dummyRipples, _dummyObjects, WaterShape.RECT);
        add(new THREE.Mesh(cachedGeo, coreWaterMat), false);

        // Volumetric Fog material & geometry (Shared)
        const dummyFogMat = MATERIALS_FOG.getMaterial();
        add(new THREE.InstancedMesh(GEOMETRY.plane, dummyFogMat, 1), false);

        // FX (no per-item rAF sleep — creating 32 single-instance meshes takes < 2ms!)
        for (let f = 0; f < ALL_FX.length; f++) {
            const fxType = ALL_FX[f];
            const fxMesh = FXSystem._getInstancedMesh(null as any, fxType);
            const dummy = new THREE.InstancedMesh(fxMesh.geometry, fxMesh.material, 1);

            dummy.matrixAutoUpdate = false;
            dummy.updateMatrix();
            dummy.setMatrixAt(0, _dummyMatrix);

            const isSolid = FX_SOLID.indexOf(fxType) !== -1;
            dummy.castShadow = isSolid;
            dummy.receiveShadow = isSolid;

            add(dummy, false);
        }
        if (yieldToMain) await yieldToMain();

        // Weather materials (instanced volumetric custom ShaderMaterials)
        const weatherTypes = [WeatherType.RAIN, WeatherType.SNOW, WeatherType.ASH, WeatherType.EMBER];
        for (let i = 0; i < weatherTypes.length; i++) {
            const mat = MATERIALS_WEATHER.getMaterial(weatherTypes[i]);
            const iMesh = new THREE.InstancedMesh(GEOMETRY.weatherParticle, mat, 1);
            iMesh.matrixAutoUpdate = false;
            iMesh.updateMatrix();
            iMesh.setMatrixAt(0, _dummyMatrix);
            iMesh.castShadow = false;
            add(iMesh, false);
        }

        // --- COMMON GAME ASSETS ---
        // Only pass createInstanced=true for props actually rendered as InstancedMeshes!
        add(ObjectGenerator.createChest(ChestType.BIG), false, true);
        add(ObjectGenerator.createChest(ChestType.STANDARD), false, true);
        add(ObjectGenerator.createBarrel(false), true, true);
        add(ObjectGenerator.createStreetLamp(), true, true);
        add(ObjectGenerator.createFence(), true, true);

        // POI - Representative complex buildings (brick/bump, emissive signs, transparent glass stairwell) & campfire
        add(PoiGenerator.createChurch(), false, true);
        add(PoiGenerator.createGroceryStore(), false, true);
        add(PoiGenerator.createGym(), false, true);
        add(PoiGenerator.createCampfire(), false, true);

        // Zombie & articulated civilian corpse material warmup
        add(ObjectGenerator.createDeadBody(DEAD_BODY_TYPES[0]), false, true);
        add(ObjectGenerator.createDeadBody('HUMAN', 0, true), false, true);

        // Wildlife & family pet textures/shaders warmup (Pixel blue merle, spotted lynx/deer/moose fur, eye-shine, crows, fish)
        add(createPixelModel(), false, true);
        add(createSotisModel(true), false, true);
        add(createPanterModel(true), false, true);
        add(createWildlifeModel(WildlifeSpecies.LYNX, 0), false, true);
        add(createWildlifeModel(WildlifeSpecies.DEER, 0), false, true);
        add(createWildlifeModel(WildlifeSpecies.MOOSE, 0), false, true);
        add(createWildlifeModel(WildlifeSpecies.CROW, 0), false, true);
        add(createWildlifeModel(WildlifeSpecies.CHICKEN, 0), false, true);
        add(createWildlifeModel(WildlifeSpecies.FISH, 0), false, false);

        // Representative vehicle shaders (standard car, Västtrafik bus with LED/livery, boat)
        add(VehicleGenerator.createVehicle(VehicleID.STATION_WAGON as any), false, true);
        add(VehicleGenerator.createBus(0x26a0de, false), false, true);
        add(VehicleGenerator.createBoat(), false, true);

        // Player (includes all 12 weapons + laserSight + standard flat-shaded materials)
        // Strip PLAYER_RIM_LIGHT from the sharedPool dummy so _dummyScene's PointLight count stays exact (MAX_VISIBLE_LIGHTS + 1)
        const warmupPlayer = ModelFactory.createPlayer();
        const warmupRim = warmupPlayer.getObjectByName('PLAYER_RIM_LIGHT');
        if (warmupRim) warmupPlayer.remove(warmupRim);
        add(warmupPlayer, false, true);
        const esmeraldaData = FAMILY_MEMBERS.find((fm) => fm.id === 2) || FAMILY_MEMBERS[0];
        if (esmeraldaData) {
            add(ModelFactory.createFamilyMember(esmeraldaData), false, true);
        }

        // Collectible models (1 representative — all share standard shader)
        const firstCollectibleKey = Object.keys(COLLECTIBLES)[0];
        if (firstCollectibleKey && (COLLECTIBLES as any)[firstCollectibleKey]?.modelType) {
            add(ModelFactory.createCollectible((COLLECTIBLES as any)[firstCollectibleKey].modelType), false, true);
        }

        await VegetationGenerator.initNaturePrototypes(yieldToMain);
        for (let i = 0; i < TREE_TYPES.length; i++) add(VegetationGenerator.createTree(TREE_TYPES[i], 1.0, 0), true, true);

        const outlineGeo = new THREE.EdgesGeometry(GEOMETRY.box);
        const outlineMat = new THREE.LineBasicMaterial({ color: 0xffffff });
        add(new THREE.LineSegments(outlineGeo, outlineMat), false);

        // --- SPECIAL SHADER PERMUTATIONS (Bypass Runtime Compilation Stutter) ---
        add(new THREE.Mesh(GEOMETRY.chestGlow, MATERIALS.chestGlow), false, false);
        add(new THREE.Mesh(GEOMETRY.chestBigGlow, MATERIALS.chestBigGlow), false, false);
        add(new THREE.Mesh(GEOMETRY.fakeBrakeGlow, MATERIALS.brakeGlow), false, false);
        add(new THREE.Mesh(GEOMETRY.shard, MATERIALS.glassShard), true, false);

        // --- DECAL MATERIALS WARMUP (Instanced + Non-Instanced permutations = ZERO combat shader recompiles!) ---
        add(new THREE.Mesh(GEOMETRY.decal, MATERIALS.bloodDecal), false, false);
        add(new THREE.Mesh(GEOMETRY.decal, MATERIALS.bloodStainDecal), false, false);
        add(new THREE.Mesh(GEOMETRY.decal, MATERIALS.scorchDecal), false, false);
        add(new THREE.Mesh(GEOMETRY.decal, MATERIALS.footprintDecal), false, false);
        add(new THREE.Mesh(GEOMETRY.splatterDecal, MATERIALS.bloodDecal), false, false);
        add(new THREE.Mesh(GEOMETRY.splatterDecal, MATERIALS.bloodStainDecal), false, false);
        add(new THREE.InstancedMesh(GEOMETRY.decal, MATERIALS.bloodDecal, 1), false, false);
        add(new THREE.InstancedMesh(GEOMETRY.splatterDecal, MATERIALS.bloodDecal, 1), false, false);
        add(new THREE.InstancedMesh(GEOMETRY.scorchDecal, MATERIALS.scorchDecal, 1), false, false);

        // --- BUILDINGS & WINDOWS (Exact live castShadow/receiveShadow flags, deterministic lit + dark windows!) ---
        // Pre-compile all 4 residential facade families (Mexitegel, wood planks, brick, plaster) + roof styles!
        const resWarmup = ResidentialGenerator.getWarmupMeshes();
        for (let r = 0; r < resWarmup.length; r++) {
            add(resWarmup[r], true, true);
        }
        add(ObjectGenerator.createBuilding(12, 10, 12, 0x888888, true, true, 1.0, 0), false, false);
        add(ObjectGenerator.createBuilding(12, 10, 12, 0x888888, true, true, 0.0, 1), false, false);
        add(ObjectGenerator.createStorefrontBuilding(12, 10, 12, { withRoof: true, withLights: false, shopWindows: true, upperWindows: true }), false, false);

        // Deterministic InstancedMesh window permutations (lit, dark, shop glass, upper window)
        const winMats = [MATERIALS.windowLit, MATERIALS.windowDark, MATERIALS.glass, MATERIALS.upWindow];
        for (let w = 0; w < winMats.length; w++) {
            const wm = winMats[w];
            if (!wm) continue;
            const im = new THREE.InstancedMesh(GEOMETRY.plane, wm, 1);
            im.setMatrixAt(0, _dummyMatrix);
            im.castShadow = false;
            im.receiveShadow = false;
            add(im, false, false);
        }

        // --- COMPLETE MATERIALS SWEEP (Zero Runtime Recompiles Guarantee) ---
        // Deduplicated by getMeshProgramSignature, so all 120+ MATERIALS collapse to ~25-40 unique GPU programs.
        // Covers BOTH receiveShadow=false and receiveShadow=true, and BOTH Mesh and InstancedMesh!
        for (const matKey in MATERIALS) {
            if (matKey.startsWith('camp_') || matKey.startsWith('debug')) continue;
            const mat = (MATERIALS as any)[matKey];
            if (!mat || !mat.isMaterial) continue;

            if (mat.isLineBasicMaterial || mat.isLineDashedMaterial) {
                add(new THREE.Line(GEOMETRY.box, mat), false, false);
                continue;
            }
            if (mat.isSpriteMaterial) {
                add(new THREE.Sprite(mat), false, false);
                continue;
            }
            if (mat.isPointsMaterial) {
                add(new THREE.Points(GEOMETRY.box, mat), false, false);
                continue;
            }

            const isLit = !!(mat.isMeshStandardMaterial || mat.isMeshPhongMaterial || mat.isMeshLambertMaterial || mat.isMeshPhysicalMaterial);

            // Standard Mesh (no shadow receive)
            const mNoShadow = new THREE.Mesh(GEOMETRY.box, mat);
            mNoShadow.castShadow = false;
            mNoShadow.receiveShadow = false;
            add(mNoShadow, false, false);

            // InstancedMesh (no shadow receive)
            const iNoShadow = new THREE.InstancedMesh(GEOMETRY.plane, mat, 1);
            iNoShadow.setMatrixAt(0, _dummyMatrix);
            iNoShadow.castShadow = false;
            iNoShadow.receiveShadow = false;
            add(iNoShadow, false, false);

            if (isLit) {
                // Standard Mesh (cast + receive shadow)
                const mShadow = new THREE.Mesh(GEOMETRY.box, mat);
                mShadow.castShadow = true;
                mShadow.receiveShadow = true;
                add(mShadow, false, false);

                // InstancedMesh (cast + receive shadow)
                const iShadow = new THREE.InstancedMesh(GEOMETRY.plane, mat, 1);
                iShadow.setMatrixAt(0, _dummyMatrix);
                iShadow.castShadow = true;
                iShadow.receiveShadow = true;
                add(iShadow, false, false);
            }
        }
    },

    getLastSectorIndex: () => lastSectorIndex,

    setLastSectorIndex: (idx: number) => { lastSectorIndex = idx; },

};