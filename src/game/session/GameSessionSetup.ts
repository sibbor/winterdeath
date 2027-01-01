import * as THREE from 'three';
import * as BufferGeometryUtils from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { TriggerSystem } from '../../systems/TriggerSystem';
import { CutsceneCameraSystem } from '../../systems/CutsceneCameraSystem';
import { GameCanvasProps } from '../../types/CanvasTypes';
import { MapItem, DiscoveryType } from '../../components/ui/hud/game/HudTypes';
import { DeathPhase } from '../../types/SessionTypes';
import { SectorBuildContext, BossID, SectorID, MAX_SECTOR_EVENTS } from '../../game/session/SectorTypes';
import { WinterEngine } from '../../core/engine/WinterEngine';
import { GameSessionLogic } from './GameSessionLogic';
import { NoiseType, EnemyType } from '../../entities/enemies/EnemyTypes';
import { VehicleEngineState } from '../../entities/vehicles/VehicleTypes';
import { SectorBuilder } from '../../core/world/SectorBuilder';
import { PathGenerator } from '../../core/world/generators/PathGenerator';
import { ChunkManager } from '../../core/world/ChunkManager';
import { ProjectileSystem } from '../../systems/ProjectileSystem';
import { ParticleSystem } from '../../systems/ParticleSystem';
import { ParticleRenderer } from '../../core/renderers/ParticleRenderer';
import { SystemID } from '../../systems/System';
import { FXSystem } from '../../systems/FXSystem';
import { FXParticleType, FXDecalType } from '../../types/FXTypes';
import { DamageNumberSystem } from '../../systems/DamageNumberSystem';
import { EnemyManager } from '../../entities/enemies/EnemyManager';
import { AssetLoader } from '../../utils/assets/AssetLoader';
import { FAMILY_MEMBERS, CAMERA_HEIGHT, BOSSES, PLAYER, FamilyMemberID, INITIAL_ENEMY_POOL, MAX_ENTITIES } from '../../content/constants';
import { ModelFactory, createProceduralTextures } from '../../utils/assets';
import { SubEffectType, clearEffects } from '../../systems/EffectManager';
import { StatID, PlayerStatusFlags } from '../../types/CareerStats';
import { PlayerDeathState, DamageID, DamageType, EnemyAttackType } from '../../entities/player/CombatTypes';
import { StatusEffectID } from '../../types/StatusEffects';
import { SoundID, ToneType, MusicID, AudioSnapshot } from '../../utils/audio/AudioTypes';
import { TriggerType, TriggerActionType, TriggerStatus } from '../../types/TriggerTypes';
import { audioEngine } from '../../utils/audio/AudioEngine';
import { WEAPONS } from '../../content/weapons';
import { PlayerMovementSystem } from '../../systems/PlayerMovementSystem';
import { VehicleMovementSystem } from '../../systems/VehicleMovementSystem';
import { VehicleManager } from '../../systems/VehicleManager';
import { WeaponHandler } from '../../systems/WeaponHandler';
import { WeaponFX } from '../../systems/WeaponFX';
import { EnemyAttackHandler } from '../../entities/enemies/EnemyAttackHandler';
import { EnemyStatusFX } from '../../entities/enemies/EnemyStatusFX';
import { RagdollPhysics } from '../../utils/physics/RagdollPhysics';
import { clearParticles } from '../../core/pools/ParticlePool';
import { worldStateRegistry } from '../../core/world/WorldStateRegistry';
import { PopupQueue } from '../../systems/ui/PopupQueue';
import { UIEventRingBuffer } from '../../systems/ui/UIEventRingBuffer';
import { StatusStore } from '../../store/StatusStore';
import { NavigationSystem } from '../../systems/NavigationSystem';
import { PlayerCombatSystem } from '../../systems/PlayerCombatSystem';
import { PlayerStatsSystem } from '../../systems/PlayerStatsSystem';
import { PlayerManager } from '../../systems/PlayerManager';
import { LootSystem } from '../../systems/LootSystem';
import { InteractionSystem } from '../../systems/InteractionSystem';
import { WildlifeSystem } from '../../systems/WildlifeSystem';
import { NpcSystem } from '../../systems/NpcSystem';
import { EnemySystem } from '../../systems/EnemySystem';
import { SectorSystem } from '../../systems/SectorSystem';
import { FamilySystem } from '../../systems/FamilySystem';
import { DialogueSystem } from '../../systems/DialogueSystem';
import { DeathSystem } from '../../systems/DeathSystem';
import { DataResolver } from '../../core/data/DataResolver';
import { CombatEngine } from './CombatEngine';
import { HudStore } from '../../store/HudStore';
import { LoadingProgressStore } from '../../store/LoadingProgressStore';
import { CareerStatsSystem } from '../../systems/CareerStatsSystem';
import { EnemyWaveSystem } from '../../systems/EnemyWaveSystem';
import { EnemyDetectionSystem } from '../../systems/EnemyDetectionSystem';
import { ChallengeSystem } from '../../systems/ChallengeSystem';
import { HudSystem } from '../../systems/HudSystem';
import { GameSessionState } from './GameSessionState';
import { CLUES } from '../../content/clues';
import { POIS } from '../../content/pois';
import { COLLECTIBLES } from '../../content/collectibles';
import { GEOMETRY, MATERIALS } from '../../utils/assets';
import { PerkFX } from '../../systems/PerkFX';
import { PerkSystem } from '../../systems/PerkSystem';
import { DiscoverySystem } from '../../systems/DiscoverySystem';
import { WorldStreamer } from '../../core/world/WorldStreamer';

const seededRandom = (seed: number) => {
    let s = seed % 2147483647;
    if (s <= 0) s += 2147483646;
    return () => { return (s = s * 16807 % 2147483647) / 2147483647; };
};

export interface SetupContext {
    engine: WinterEngine;
    session: GameSessionLogic;
    state: GameSessionState;
    props: GameCanvasProps;
    refs: any;
    ui: {
        setIsSectorLoading: (val: boolean) => void;
        setDeathPhase: (val: DeathPhase) => void;
        setBossIntroActive: (val: boolean) => void;
        setBubbleTailPosition: (val: any) => void;
        setCurrentLine: (val: any) => void;
        setCinematicActive: (val: boolean) => void;
        setInteractionType: (val: any) => void;
        setFoundMember?: (id: FamilyMemberID) => void;
        setOverlay: (type: number | null) => void;
    };
    callbacks: {
        t: (k: string) => string;
        setBubble: (text: string, duration?: number) => void;
        startCinematic: (mesh: any, sectorId?: number, dialogueId?: number, params?: any) => void;
        endCinematic: () => void;
        playCinematicLine: (index: number) => void;
        spawnParticle: (x: number, y: number, z: number, type: FXParticleType, count: number, customMesh?: THREE.Mesh, customVel?: THREE.Vector3, color?: number, scale?: number, life?: number, weight?: number) => void;
        spawnDecal: (x: number, z: number, scale: number, material?: THREE.Material, type?: FXDecalType) => void;
        showDamageText: (x: number, y: number, z: number, text: string, color?: number) => void;
        spawnZombie: (forcedType?: EnemyType, forcedPos?: THREE.Vector3) => void;
        endSector: (isCompleted: boolean) => void;
        onSectorLoaded?: () => void;
        onTrigger: (type: TriggerType, duration: number) => void;
        onBossKilled: (id: number) => void;
        onAction: (action: any) => void;
        spawnHorde: (count: number, type?: EnemyType, pos?: THREE.Vector3) => void;
        playSound: (id: SoundID) => void;
        setInteraction: (interaction: any) => void;
        collectedCluesRef: any;

        onDiscovery?: (type: DiscoveryType, id: string, titleKey: string, detailsKey: string, payload?: any) => void;
        rewardXP: (amount: number) => void;
        rewardSP: (amount: number) => void;
        rewardScrap: (amount: number) => void;
        handlePlayerHit?: (damage: number, attacker: any, damageType: DamageType, damageSource: DamageID, isDoT?: boolean, effectType?: StatusEffectID, duration?: number, intensity?: number, specificAttackType?: EnemyAttackType) => boolean;
    }
}

export class GameSessionSetup {

    static async runSectorSetup(ctx: SetupContext, currentSetupId: number) {
        const { engine, session, state, props, refs, callbacks } = ctx;
        const scene = engine.scene;
        const isMounted = refs.isMounted;
        const setupIdRef = refs.setupIdRef;

        if (!isMounted.current || setupIdRef.current !== currentSetupId) {
            console.warn('[GameSessionSetup] Early return: Setup aborted.');
            return;
        }

        refs.isBuildingSectorRef.current = true;
        refs.deathPhaseRef.current = DeathPhase.NONE;
        // CRITICAL: Reset hasEndedSector on every sector setup so subsequent sectors can trigger ScreenBossKilled!
        // (GameSession stays mounted across Sector 0 -> BOSS_KILLED -> RECAP -> Next Sector)
        if (refs.hasEndedSector) refs.hasEndedSector.current = false;

        // Centralized Zero-GC Reset
        engine.simTime = 0;
        worldStateRegistry.clear();
        UIEventRingBuffer.clear();
        PopupQueue.clear();
        HudSystem.reset();
        StatusStore.setStatusFlags(0);
        engine.input.state.flashlightOn = true;
        audioEngine.setReverb(0);
        audioEngine.setSnapshot(AudioSnapshot.GAMEPLAY, 0.1);
        GameSessionLogic.resetState(state, props);

        // Clear HudStore map items count so opening the map during sector generation doesn't show old sector data
        HudStore.patch({ mapItemsCount: 0 });

        // Purge Triggers to prevent sector pollution
        if (session.systems.triggerSystem) {
            session.systems.triggerSystem.clear();
        }

        let sectorLoaded = false;

        try {
            // Ensure sector definition is in cache — may be cold on fresh save / first Prologue load
            let currentSector = (props as any).currentSectorData || SectorSystem.getSector(props.gameState.currentSector || 0);
            if (!currentSector) {
                console.warn(`[GameSessionSetup] Sector ${props.gameState.currentSector} not in cache — loading now.`);
                currentSector = await SectorSystem.loadSector(props.gameState.currentSector || 0);
            }
            state.world.sectorName = currentSector.name || DataResolver.getSectorName(currentSector.id);

            if (currentSector.aimDirection) {
                state.player.aimDirection.x = currentSector.aimDirection.x;
                state.player.aimDirection.y = currentSector.aimDirection.y;
            }

            const rng = seededRandom(props.gameState.currentSector + 4242);

            // 1. Prepare Scene
            this.prepareScene(engine, props.isWarmup, refs, currentSector.environment);
            const startEpoch = engine.sceneEpoch;

            let lastYieldTime = performance.now();
            const yielder = async () => {
                if (!isMounted.current || setupIdRef.current !== currentSetupId || engine.sceneEpoch !== startEpoch) {
                    const err = new Error("ABORT_SETUP");
                    (err as any).isAbort = true;
                    throw err;
                }
                // Time-budgeted yield: only pause when >= 12ms of real CPU work has accumulated
                // (avoids dozens of unnecessary 4-15ms Windows timer ticks during fast sector builds)
                const now = performance.now();
                if (now - lastYieldTime >= 12) {
                    await new Promise<void>(resolve => setTimeout(resolve, 0));
                    lastYieldTime = performance.now();
                    if (!isMounted.current || setupIdRef.current !== currentSetupId || engine.sceneEpoch !== startEpoch) {
                        const err = new Error("ABORT_SETUP");
                        (err as any).isAbort = true;
                        throw err;
                    }
                }
            };

            const mapItems: MapItem[] = [];
            const burningObjects: any[] = [];
            const dynamicLights: any[] = [];
            const textures = createProceduralTextures();

            const worldStreamer = new WorldStreamer();
            session.attachSystem(worldStreamer);

            const triggerSystem = new TriggerSystem(MAX_ENTITIES.TRIGGERS);
            session.attachSystem(triggerSystem);

            // Attach the streamer to the TriggerSystem so generation can add triggers to it
            triggerSystem.setStreamer(worldStreamer);

            // 2. Setup Player & Camera
            const playerGroup = this.setupPlayerAndCamera(engine, currentSector, refs, state);
            refs.playerGroupRef.current = playerGroup;
            (session as any).playerGroup = playerGroup;

            // 3. Create Sector Context
            refs.activeFamilyMembers.current.length = 0;
            const sectorBuildContext = this.createSectorBuildContext(ctx, currentSector, textures, dynamicLights, burningObjects, mapItems, rng, playerGroup, yielder);
            refs.SectorBuildContextRef.current = sectorBuildContext;
            session.sectorCtx = sectorBuildContext;

            // 4. Bind State Callbacks
            this.bindStateCallbacks(ctx, sectorBuildContext);

            PathGenerator.resetPathLayer();
            const setupStart = performance.now();
            console.info(`[SectorBuilder] ▶ START building sector ${props.gameState.currentSector} [LIVE]`);
            LoadingProgressStore.set(72);

            performance.mark('build-start');
            await SectorBuilder.build(sectorBuildContext, currentSector);
            performance.mark('build-end');
            performance.measure('Sector Build', 'build-start', 'build-end');

            console.info(`[SectorBuilder] ✅ DONE building sector ${props.gameState.currentSector} [LIVE] in ${(performance.now() - setupStart).toFixed(1)}ms`);
            LoadingProgressStore.set(86);

            if (!isMounted.current || setupIdRef.current !== currentSetupId) return;
            await yielder();

            // 5. Finalize limits and parse effects
            this.finalizeStateLimits(state, mapItems, dynamicLights, scene, sectorBuildContext);
            await yielder();

            // 6. Setup Family Members
            this.setupFamily(currentSector, props, refs, scene);
            LoadingProgressStore.set(92);
            await yielder();

            // 7. Initialize Systems
            this.setupSystems(ctx, playerGroup, sectorBuildContext, triggerSystem);
            LoadingProgressStore.set(98);


            await yielder();

            // --- VINTERDÖD FIX: BYPASS INTRO TRIGGERS ---
            // If the sector is already cleared, mark the intro triggers as completed
            if (state.world.familyAlreadyRescued || state.enemies.bossPermanentlyDefeated) {
                const triggers = ctx.session.systems.triggerSystem;
                const activeFlags = triggers.getActiveFlags();
                const types = triggers.getTriggerTypes();
                const metadata = triggers.metadata;

                for (let i = 0; i < triggers.capacity; i++) {
                    if (activeFlags[i] === 0) continue;

                    const type = types[i];
                    const meta = metadata[i];

                    let hasCinematic = false;
                    if (meta.actions) {
                        for (let j = 0; j < meta.actions.length; j++) {
                            if (meta.actions[j].type === TriggerActionType.START_CINEMATIC) {
                                hasCinematic = true;
                                break;
                            }
                        }
                    }

                    if (type === TriggerType.SPEAK || hasCinematic) {
                        triggers.setStatusFlag(i, TriggerStatus.TRIGGERED, true);
                    }
                }
            }

            FXSystem.preload(scene);
            await yielder();

            // Convert any raw static PointLights embedded in POIs/buildings into pooled LightSystem LogicalLights
            // so WebGL NUM_POINT_LIGHTS stays 100% constant (prevents runtime shader recompilation stutters!).
            scene.updateMatrixWorld(true);
            const rawStaticLights: THREE.PointLight[] = [];
            scene.traverse((obj) => {
                if (
                    obj instanceof THREE.PointLight &&
                    !obj.userData?.isProxy &&
                    !obj.userData?.keepRawLight &&
                    obj.name !== 'PLAYER_RIM_LIGHT' &&
                    obj.parent &&
                    obj.parent !== scene &&
                    obj.parent !== playerGroup
                ) {
                    rawStaticLights.push(obj);
                }
            });
            for (let i = 0; i < rawStaticLights.length; i++) {
                const pl = rawStaticLights[i];
                const worldPos = new THREE.Vector3();
                pl.getWorldPosition(worldPos);
                sectorBuildContext.dynamicLights.push({
                    isLogicalLight: true,
                    position: worldPos,
                    color: pl.color.getHex(),
                    intensity: pl.intensity,
                    distance: pl.distance || 16,
                    decay: pl.decay ?? 1.5,
                    castShadow: false
                } as any);
                pl.parent?.remove(pl);
            }

            // VINTERDÖD FIX: Ensure static light buckets are optimized post-build
            engine.systems.light?.rebuildBuckets(sectorBuildContext.dynamicLights);
            state.world.lights.push(...sectorBuildContext.dynamicLights);

            // --- UNIVERSAL STATIC WORLD CHUNK BATCHER (All Sectors: cuts static draw calls by 50–70%!) ---
            if (!props.isWarmup) {
                const protectedRoots = new Set<THREE.Object3D>();
                if (playerGroup) protectedRoots.add(playerGroup);
                const addProtected = (arr: any[] | undefined, extractor?: (item: any) => THREE.Object3D | undefined) => {
                    if (!arr) return;
                    for (let i = 0; i < arr.length; i++) {
                        const obj = extractor ? extractor(arr[i]) : arr[i];
                        if (obj) protectedRoots.add(obj);
                    }
                };
                addProtected((sectorBuildContext as any).interactables, (x) => x?.mesh || x?.object || x);
                addProtected((sectorBuildContext as any).activeFamilyMembers, (x) => x?.mesh);
                addProtected((sectorBuildContext as any).chests, (x) => x?.mesh);
                addProtected((sectorBuildContext as any).collectibles, (x) => x?.mesh);
                addProtected((sectorBuildContext as any).vehicles, (x) => x?.mesh || x);
                const wState = state.world as any;
                addProtected(wState.interactables, (x) => x?.mesh || x?.object);
                addProtected(wState.chests, (x) => x?.mesh);
                addProtected(wState.collectibles, (x) => x?.mesh);
                addProtected(wState.vehicles, (x) => x?.mesh);
                addProtected(wState.waterPlanes, (x) => x?.mesh || x);
                // Protect destructible obstacles (e.g. Sector 2 mast gate, explosive barrels, breakable crates)
                if (wState.obstacles) {
                    for (let i = 0; i < wState.obstacles.length; i++) {
                        const o = wState.obstacles[i];
                        if (o?.mesh && (o.durability !== undefined || o.maxDurability !== undefined || o.onDestroyObject)) {
                            protectedRoots.add(o.mesh);
                        }
                    }
                }
                const sState = state.sectorState as any;
                if (sState?.gateObstacle?.mesh) protectedRoots.add(sState.gateObstacle.mesh);
                if (sState?.doorL) protectedRoots.add(sState.doorL);
                if (sState?.doorR) protectedRoots.add(sState.doorR);
                if (sState?.doorFrame) protectedRoots.add(sState.doorFrame);
                if ((sectorBuildContext as any).busObject) protectedRoots.add((sectorBuildContext as any).busObject);
                const escapeCarObj = scene.getObjectByName('s3_escape_car');
                if (escapeCarObj) protectedRoots.add(escapeCarObj);

                const isProtectedNode = (obj: THREE.Object3D): boolean => {
                    let cur: THREE.Object3D | null = obj;
                    while (cur && cur !== scene) {
                        if (protectedRoots.has(cur)) return true;
                        const ud = cur.userData;
                        if (
                            ud?.isInteractable || ud?.destructibleParts || ud?.isDynamic ||
                            ud?.isEngineStatic || ud?.isProxy || ud?.isVehicle || ud?.isBoss ||
                            ud?.isEnemy || ud?.isNpc || ud?.isWildlife || ud?.isChest ||
                            ud?.isCollectible || ud?.isWater || ud?.isDestructible || ud?.noBatch ||
                            cur.name === 'headlights' || cur.name === 'brake_light_left' ||
                            cur.name === 'brake_light_right' || cur.name === 'siren_blue' ||
                            cur.name === 'siren_red' || cur.name.startsWith('s3_')
                        ) {
                            return true;
                        }
                        cur = cur.parent;
                    }
                    return false;
                };

                scene.updateMatrixWorld(true);
                type ChunkBucket = {
                    mat: THREE.Material;
                    cast: boolean;
                    receive: boolean;
                    meshes: THREE.Mesh[];
                };
                const chunkBuckets = new Map<string, ChunkBucket>();
                const tmpBox = new THREE.Box3();
                const tmpCenter = new THREE.Vector3();
                const tmpSize = new THREE.Vector3();
                const CHUNK_SIZE = 60;

                scene.traverse((obj: any) => {
                    if (
                        !obj.isMesh || obj.isInstancedMesh || obj.isSkinnedMesh ||
                        !obj.visible || obj.matrixAutoUpdate !== false ||
                        !obj.geometry || Array.isArray(obj.material)
                    ) return;

                    const posAttr = obj.geometry.attributes?.position;
                    if (!posAttr || posAttr.count === 0 || posAttr.count > 12000) return;
                    if (isProtectedNode(obj)) return;

                    tmpBox.setFromObject(obj);
                    if (tmpBox.isEmpty()) return;
                    tmpBox.getSize(tmpSize);
                    // Skip giant terrain/ground planes so they stay standalone
                    if (tmpSize.x > 80 || tmpSize.z > 80) return;
                    // Disable wasted shadow-map draw calls on tiny low ground clutter
                    if (obj.castShadow && tmpSize.y < 0.55 && Math.max(tmpSize.x, tmpSize.z) < 0.85) {
                        obj.castShadow = false;
                    }

                    tmpBox.getCenter(tmpCenter);
                    const cx = Math.floor(tmpCenter.x / CHUNK_SIZE);
                    const cz = Math.floor(tmpCenter.z / CHUNK_SIZE);
                    const key = `${cx}_${cz}_${obj.material.uuid}_${obj.castShadow ? 1 : 0}_${obj.receiveShadow ? 1 : 0}`;
                    let bucket = chunkBuckets.get(key);
                    if (!bucket) {
                        bucket = { mat: obj.material, cast: obj.castShadow, receive: obj.receiveShadow, meshes: [] };
                        chunkBuckets.set(key, bucket);
                    }
                    bucket.meshes.push(obj);
                });

                const batchGroup = new THREE.Group();
                batchGroup.name = 'StaticWorldBatches';
                let mergedMeshCount = 0;
                let batchCount = 0;

                chunkBuckets.forEach((bucket) => {
                    if (bucket.meshes.length < 2) return;
                    const geos: THREE.BufferGeometry[] = [];
                    const validMeshes: THREE.Mesh[] = [];
                    let hasColorAttr = true;
                    let colorItemSize = 3;
                    for (let i = 0; i < bucket.meshes.length; i++) {
                        const cAttr = bucket.meshes[i].geometry.attributes.color;
                        if (!cAttr) {
                            hasColorAttr = false;
                            break;
                        }
                        if (i === 0) colorItemSize = cAttr.itemSize;
                        else if (cAttr.itemSize !== colorItemSize) {
                            hasColorAttr = false;
                            break;
                        }
                    }
                    for (let i = 0; i < bucket.meshes.length; i++) {
                        const m = bucket.meshes[i];
                        const src = m.geometry;
                        if (!src || !src.attributes?.position) continue;
                        const g = src.index ? src.toNonIndexed() : src.clone();
                        // Strip any exotic/mismatched attributes so mergeGeometries never returns null
                        for (const attrName in g.attributes) {
                            if (attrName !== 'position' && attrName !== 'normal' && attrName !== 'uv' && !(hasColorAttr && attrName === 'color')) {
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
                        validMeshes.push(m);
                    }
                    if (geos.length < 2) {
                        for (let i = 0; i < geos.length; i++) geos[i].dispose();
                        return;
                    }
                    const merged = BufferGeometryUtils.mergeGeometries(geos, false);
                    for (let i = 0; i < geos.length; i++) geos[i].dispose();
                    if (merged) {
                        // CRITICAL: Only remove originals AFTER mergeGeometries succeeds!
                        for (let i = 0; i < validMeshes.length; i++) {
                            validMeshes[i].parent?.remove(validMeshes[i]);
                        }
                        merged.computeBoundingSphere();
                        const mesh = new THREE.Mesh(merged, bucket.mat);
                        mesh.castShadow = bucket.cast;
                        mesh.receiveShadow = bucket.receive;
                        mesh.matrixAutoUpdate = false;
                        mesh.updateMatrix();
                        batchGroup.add(mesh);
                        mergedMeshCount += validMeshes.length;
                        batchCount++;
                    }
                });

                if (batchCount > 0) {
                    batchGroup.matrixAutoUpdate = false;
                    batchGroup.updateMatrix();
                    scene.add(batchGroup);
                    console.log(`[GameSessionSetup] Batched ${mergedMeshCount} static world meshes into ${batchCount} chunk draw calls!`);
                }
            }

            // If we are building LIVE (not warmup), activate systems immediately.
            if (!props.isWarmup) {
                await this.activateSector(sectorBuildContext, currentSector);
                // Pre-compile scene shaders & upload ALL VBOs/textures (including hidden combat/FX/weapons/buffs) while loading screen is up
                const hiddenWeaponObjs: THREE.Object3D[] = [];
                if (playerGroup) {
                    playerGroup.traverse((obj: any) => {
                        if (!obj.visible && (obj.isMesh || obj.name?.startsWith('weapon') || obj.parent?.name === 'weaponMount')) {
                            obj.visible = true;
                            hiddenWeaponObjs.push(obj);
                        }
                    });
                }
                PerkFX.setPrecompileVisible(true);
                WeaponFX.setPrecompileVisible(scene, true);
                FXSystem.setPrecompileVisible(scene, true);
                EnemyAttackHandler.setPrecompileVisible(scene, true);
                session.systems.occlusion?.setPrecompileVisible?.(scene, true);
                session.systems.footprint?.setPrecompileVisible?.(true);
                session.systems.damageNumber?.setPrecompileVisible?.(true);
                engine.precompileSceneForCutscenes();
                for (let w = 0; w < hiddenWeaponObjs.length; w++) hiddenWeaponObjs[w].visible = false;
                PerkFX.setPrecompileVisible(false);
                WeaponFX.setPrecompileVisible(scene, false);
                FXSystem.setPrecompileVisible(scene, false);
                EnemyAttackHandler.setPrecompileVisible(scene, false);
                session.systems.occlusion?.setPrecompileVisible?.(scene, false);
                session.systems.footprint?.setPrecompileVisible?.(false);
                session.systems.damageNumber?.setPrecompileVisible?.(false);
            }

            // Handshake: Tell App.tsx to release the loading screen
            if (isMounted.current && setupIdRef.current === currentSetupId) {
                sectorLoaded = true;
                if (callbacks.onSectorLoaded) callbacks.onSectorLoaded();
            }

        } catch (e: any) {
            if (e.isAbort || e.message === "ABORT_SETUP") {
                console.log("[GameSessionSetup] Ghost setup safely killed mid-generation.");
            } else {
                console.error("[GameSessionSetup] Critical Error:", e);
            }
            return;
        } finally {
            refs.isBuildingSectorRef.current = false;

            // HARD UNPAUSE. Guarantee that the engine resumes drawing and logic 
            // even if setup fails mid-way or if it succeeded. This prevents the "frozen screen" bug.
            engine.isRenderingPaused = false;
            engine.isSimulationPaused = false;

            // Fallback to ensure loading screen drops
            if (!sectorLoaded && isMounted.current && setupIdRef.current === currentSetupId) {
                if (callbacks.onSectorLoaded) callbacks.onSectorLoaded();
            }
        }
    }

    /**
     * Activates the live portions of a sector (Zombies, Triggers, etc.)
     * This is called either at the end of runSectorSetup (if not warmup) 
     * or manually when isWarmup toggles to false.
     */
    static async activateSector(ctx: SectorBuildContext, def: any) {
        if (!ctx || !def) return;

        const setupStart = performance.now();
        console.info(`[SectorBuilder] ▶ ACTIVATING live content for sector ${ctx.sectorId}`);

        if (def.setupZombies) {
            await def.setupZombies(ctx);
        }

        // Final world discovery - find all Ground_* meshes for the footprint system
        const { FootprintSystem } = await import('../../systems/FootprintSystem');
        FootprintSystem.init(ctx.scene);

        // Final block - initialize the Navigation FlowField grid
        const { NavigationSystem } = await import('../../systems/NavigationSystem');
        NavigationSystem.init(ctx);

        // --- PRODUCTION GENERIC EVENTS INITIALIZATION (Warmup/Load Phase) ---
        if (def.events) {
            if (def.events.length > MAX_SECTOR_EVENTS) {
                throw new Error(`[SectorSystem] Sector ${ctx.sectorId} has ${def.events.length} events, exceeding MAX_SECTOR_EVENTS limit of ${MAX_SECTOR_EVENTS}.`);
            }

            if (ctx.state.sectorState?.eventStates) {
                const startCtx = {
                    delta: 0,
                    simTime: 0,
                    renderTime: 0,
                    playerPos: ctx.state.player.position,
                    state: ctx.state,
                    gameState: ctx.state,
                    sectorState: ctx.state.sectorState,
                    ctx: ctx,
                    engine: ctx.engine,
                    scene: ctx.scene,
                    onAction: ctx.onAction,
                    spawnZombie: ctx.spawnZombie,
                    spawnHorde: ctx.spawnHorde,
                    setBubble: () => { },
                    setInteraction: () => { },
                    setOverlay: () => { },
                    playSound: () => { },
                    playTone: () => { },
                    cameraShake: () => { },
                    t: (key: string) => key,
                    spawnParticle: ctx.spawnParticle,
                    spawnDecal: ctx.spawnDecal,
                    handlePlayerHit: ctx.handlePlayerHit,
                    startCinematic: () => { },
                    setCameraOverride: () => { },
                    makeNoise: ctx.makeNoise,
                    handleDiscovery: () => false,
                    rewardXP: () => { },
                    rewardSP: () => { },
                    rewardScrap: () => { }
                } as any;

                for (let i = 0; i < def.events.length; i++) {
                    const event = def.events[i];
                    const eventState = ctx.state.sectorState.eventStates[i];
                    if (event.onStart) {
                        event.onStart(startCtx, eventState);
                    }
                }
            }
        }

        console.info(`[SectorBuilder] ✅ ACTIVATION complete in ${(performance.now() - setupStart).toFixed(1)}ms`);

        // --- VINTERDÖD FIX: RESET INITIALIZATION SPIKE ---
        // We do this last to ensure the QueryResultPool budget is 100% fresh for the first simulation tick.
        const worldStreamer = ctx.engine?.systems.worldStreamer;
        if (worldStreamer) {
            worldStreamer.resetQueryPools();
        }
    }

    // --- HELPER METHODS FOR CLEANER SETUP ---

    private static prepareScene(engine: WinterEngine, isWarmup: boolean | undefined, refs: any, env: any) {
        // Aggressively clear the scene. KEEP persistent systems alive (false).
        engine.camera.reset();
        engine.camera.set('fov', env.fov);

        // Orchestrate the transition via the authoritative engine pipeline.
        engine.mountScene(engine.scene, env, undefined, !!isWarmup);
    }

    private static setupPlayerAndCamera(engine: WinterEngine, currentSector: any, refs: any, state: GameSessionState) {
        const playerGroup = ModelFactory.createPlayer();
        refs.playerGroupRef.current = playerGroup;

        // Single source of truth link: make the state's position vector refer directly to the 3D group's position vector
        state.player.position = playerGroup.position;

        let bodyMesh = playerGroup.children[0];
        const pLen = playerGroup.children.length;
        for (let i = 0; i < pLen; i++) {
            if (playerGroup.children[i].userData.isBody || playerGroup.children[i].userData.isPlayer) {
                bodyMesh = playerGroup.children[i];
                break;
            }
        }
        refs.playerMeshRef.current = bodyMesh as THREE.Group;

        // --- PERFORMANCE CACHE ---
        // Purging getObjectByName from hot-paths by caching nodes during setup
        state.player.baseScale = bodyMesh.userData.baseScale !== undefined ? bodyMesh.userData.baseScale : 1.0;
        state.player.baseY = bodyMesh.userData.baseY !== undefined ? bodyMesh.userData.baseY : 0;

        // Cache Equipment Nodes for O(1) access
        state.player.nodes.gun = bodyMesh.getObjectByName('gun') || null;
        state.player.nodes.laserSight = bodyMesh.getObjectByName('laserSight') as THREE.Mesh || null;
        state.player.nodes.rig = bodyMesh.userData.rig || null;

        // Reparent laserSight directly onto playerGroup so weapon/body recoil never shakes the laser beam
        if (state.player.nodes.laserSight) {
            const ls = state.player.nodes.laserSight;
            playerGroup.add(ls);
            ls.position.set(0, 1.38, 0.72);
            ls.rotation.set(0, 0, 0);
            ls.userData.stabilizedOnRoot = true;
        }

        // Find or create barrel tip (Combat optimization)
        if (state.player.nodes.gun) {
            state.player.nodes.barrelTip = state.player.nodes.gun.getObjectByName('barrelTip') || null;
            if (!state.player.nodes.barrelTip) {
                // If not defined in geometry, we place it at the muzzle end
                const tip = new THREE.Object3D();
                tip.name = 'barrelTip';
                tip.position.set(0, 0, 0.5); // Standard forward offset for our Gun box
                state.player.nodes.gun.add(tip);
                state.player.nodes.barrelTip = tip;
            }
        }

        if (engine.input?.state) {
            engine.input.state.aimVector.copy(state.player.aimDirection);
        }

        // Prevent NaN poisoning if sector data is missing spawn coordinates
        const spawn = currentSector.playerSpawn || { x: 0, y: 0, z: 0 };
        playerGroup.position.set(spawn.x || 0, spawn.y || 0, spawn.z || 0);
        if (spawn.rot) playerGroup.rotation.y = spawn.rot;

        const flashlight = ModelFactory.createFlashlight();
        // Attach flashlight directly to the articulated body mesh so it rotates & falls WITH the player on death!
        const playerBodyForLight = playerGroup.children.find(c => c.userData?.isBody) || playerGroup;
        const lightBodyOffsetY = playerBodyForLight === playerGroup ? 0 : (playerBodyForLight.userData?.baseY ?? playerBodyForLight.position.y);
        flashlight.position.set(
            flashlight.position.x,
            flashlight.position.y - lightBodyOffsetY,
            flashlight.position.z
        );
        flashlight.target.position.set(
            flashlight.target.position.x,
            flashlight.target.position.y - lightBodyOffsetY,
            flashlight.target.position.z
        );
        playerBodyForLight.add(flashlight);
        playerBodyForLight.add(flashlight.target);
        playerGroup.userData.flashlightRef = flashlight;
        refs.flashlightRef.current = flashlight;
        state.ui.flashlightOn = true;

        engine.scene.add(playerGroup);

        const env = currentSector.environment;
        const envCameraZ = env?.cameraOffsetZ !== undefined ? env.cameraOffsetZ : 24;
        const envCameraY = env?.cameraHeight || CAMERA_HEIGHT;
        const envCameraAngle = env?.cameraAngle || 0;

        engine.camera.setPosition(playerGroup.position.x, envCameraY, playerGroup.position.z + envCameraZ, true);

        if (currentSector.cinematic) {
            const c = currentSector.cinematic;
            engine.camera.setCinematic(true);
            engine.camera.setPosition(playerGroup.position.x + c.offset.x, (c.offset.y !== undefined ? c.offset.y : envCameraY), playerGroup.position.z + c.offset.z, true);
            engine.camera.lookAt(playerGroup.position.x + c.lookAtOffset.x, playerGroup.position.y + c.lookAtOffset.y, playerGroup.position.z + c.lookAtOffset.z, true);
        } else {
            engine.camera.setCinematic(false);
            engine.camera.setAngle(envCameraAngle, true);
            engine.camera.follow(playerGroup.position, envCameraZ, envCameraY);
            engine.camera.snapToTarget();
        }

        refs.prevPosRef.current.copy(playerGroup.position);
        refs.hasSetPrevPosRef.current = true;

        return playerGroup;
    }

    private static createSectorBuildContext(ctx: SetupContext, currentSector: any, textures: any, dynamicLights: any[], burningObjects: any[], mapItems: MapItem[], rng: () => number, playerGroup: THREE.Group, yielder: () => Promise<void>): SectorBuildContext {
        const { engine, state, props, callbacks } = ctx;

        const spawnHorde = (count: number, type?: EnemyType, pos?: THREE.Vector3) => {
            const startPos = pos || playerGroup.position;
            EnemyManager.spawnHorde(engine.scene, startPos, count, state.enemies.bossSpawned, state.enemies.pool.length, type, false, (e) => {
                state.enemies.pool.push(e);
            });
        };

        const realSpawnZombie = (forcedType?: EnemyType, forcedPos?: THREE.Vector3) => {
            const playerPos = playerGroup.position;
            const enemy = EnemyManager.spawn(engine.scene, playerPos, forcedType, forcedPos, state.enemies.bossSpawned, state.enemies.pool.length);
            if (enemy) state.enemies.pool.push(enemy);
            return enemy;
        };

        const spawnBoss = (bossId: BossID, pos?: THREE.Vector3) => {
            if (state.enemies.bossSpawned) {
                console.warn("[GameSessionSetup] spawnBoss skipped: Boss is already spawned!");
                return null;
            }
            const pSpawn = currentSector.playerSpawn;
            const bossPos = pos || (currentSector.bossSpawn ? new THREE.Vector3(currentSector.bossSpawn.x, 0, currentSector.bossSpawn.z) : new THREE.Vector3(pSpawn.x || 0, 0, pSpawn.z || 0));
            const bossData = (BOSSES as any)[bossId];

            const boss = EnemyManager.spawnBoss(engine.scene, bossPos, bossData);
            if (boss) {
                state.enemies.bossSpawned = true;

                if (!state.world.isPlayground) {
                    const seen = props.gameState.stats.discoveredBosses[bossId] === 1;
                    if (!seen && callbacks.onDiscovery) {
                        callbacks.onDiscovery(DiscoveryType.BOSS as any, bossId as any, 'ui.discovered_boss', DataResolver.getBossName(bossId));
                    }
                }
            }
            return boss;
        };
        return {
            scene: engine.scene, engine, obstacles: state.world.obstacles, chests: state.world.chests,
            dynamicLights, burningObjects, rng, mapItems, debugMode: props.gameState.settings.debugMode,
            interactables: [], triggers: [], sectorId: props.gameState.currentSector, smokeEmitters: [],
            sectorState: state.sectorState, state: state, activeFamilyMembers: ctx.refs.activeFamilyMembers.current, yield: yielder,
            textures, spawnZombie: realSpawnZombie, spawnHorde, spawnBoss, collectibles: [],
            makeNoise: (pos: THREE.Vector3, type: NoiseType, radius: number) => ctx.session.makeNoise(pos, type, radius),
            isWarmup: props.isWarmup,

            // --- VINTERDÖD FIX: Injecting the generic bridge into the sector events API ---
            onAction: callbacks.onAction,
            spawnParticle: callbacks.spawnParticle,
            spawnDecal: callbacks.spawnDecal,
            handleEnemyHit: state.handleEnemyHit,
            handlePlayerHit: callbacks.handlePlayerHit,
            environmentalZones: []
        };
    }

    private static bindStateCallbacks(ctx: SetupContext, sectorCtx: SectorBuildContext) {
        const { engine, session, state, callbacks, refs, props } = ctx;

        Object.assign(state.callbacks || (state.callbacks = {} as any), {
            t: callbacks.t,
            spawnParticle: callbacks.spawnParticle,
            spawnDecal: callbacks.spawnDecal,
            showDamageText: callbacks.showDamageText,
            setBubble: callbacks.setBubble,
            onTrigger: callbacks.onTrigger,
            onAction: (action: any) => {
                if (!action) return;
                // Delegate all logic (Stats, Healing, Rewards) to the authoritative GameSession context
                callbacks.onAction(action);
            },
            playSound: (id: SoundID) => audioEngine.playSound(id),
            resolveDynamicPos: (familyId?: number, ownerId?: string) => {
                if (familyId !== undefined) {
                    const members = refs.activeFamilyMembers.current;
                    for (let i = 0; i < members.length; i++) {
                        if (members[i].id === familyId) {
                            if (members[i].following) return null; // Don't trigger if following
                            return members[i].mesh.position;
                        }
                    }
                }
                if (ownerId && engine.scene) {
                    const obj = engine.scene.getObjectByName(ownerId);
                    if (obj) return obj.position;
                }
                return null;
            },
            rewardXP: (amount: number) => callbacks.rewardXP(amount),
            rewardSP: (amount: number) => callbacks.rewardSP(amount),
            rewardScrap: (amount: number) => callbacks.rewardScrap(amount),
            handlePlayerHit: (damage: number, attacker: any, damageType: DamageType, damageSource: DamageID, isDoT?: boolean, effectType?: StatusEffectID, duration?: number, intensity?: number, specificAttackType?: EnemyAttackType) => {
                return CombatEngine.handlePlayerHit(session, damage, attacker, damageType, damageSource, isDoT, effectType, duration, intensity, specificAttackType);
            },
            onDiscovery: (type: DiscoveryType, id: string, titleKey: string, detailsKey: string, payload?: any) => {
                // Playground NEVER mutates careerStats or awards career SP!
                const isRespawnable = payload?.respawnable || false;
                if (state.world.isPlayground) {
                    if (isRespawnable) {
                        if (callbacks.onDiscovery) {
                            callbacks.onDiscovery(type, id, titleKey, detailsKey, payload);
                        }
                        HudStore.patch({
                            discoveryTitle: titleKey,
                            discoveryDetails: detailsKey,
                            discoveryId: id,
                            discoveryType: type
                        });
                    }
                    return;
                }

                // O(1) Optimization: Avoid React overhead if already found in this session or prior
                const careerStats = state.careerStats;
                if (!careerStats) return;

                let alreadyFound = false;

                // Replaced .some() and .includes() with Zero-GC for-loops
                switch (type) {
                    case DiscoveryType.CLUE: {
                        const clueSmi = DataResolver.resolveClueID(id);
                        if (clueSmi !== undefined && careerStats.discoveredClues) {
                            alreadyFound = careerStats.discoveredClues[clueSmi] === 1;
                            if (!alreadyFound && !isRespawnable) {
                                careerStats.discoveredClues[clueSmi] = 1;
                            }
                        }
                        break;
                    }

                    case DiscoveryType.POI: {
                        const poiSmi = DataResolver.resolvePoiID(id);
                        if (poiSmi !== undefined && careerStats.discoveredPois) {
                            alreadyFound = careerStats.discoveredPois[poiSmi] === 1;
                            if (!alreadyFound && !isRespawnable) {
                                careerStats.discoveredPois[poiSmi] = 1;
                            }
                        }
                        break;
                    }

                    case DiscoveryType.COLLECTIBLE: {
                        const colSmi = DataResolver.resolveCollectibleID(id);
                        if (colSmi !== undefined && careerStats.discoveredCollectibles) {
                            alreadyFound = careerStats.discoveredCollectibles[colSmi] === 1;
                            if (!alreadyFound && !isRespawnable) {
                                careerStats.discoveredCollectibles[colSmi] = 1;
                            }
                        }
                        break;
                    }
                }

                // First time discovery awards SP (Plan overhaul)
                // Skip SP and persistence if it's a respawnable item, but still show the screen if it's the "first time" in this context
                // Actually, if it's respawnable, we ALWAYS want to show the screen (alreadyFound = false for UI)
                const shouldShowUI = !alreadyFound || isRespawnable;

                if (shouldShowUI) {
                    // Only award SP and save if NOT respawnable and NOT already found, and is an SP-awarding discovery
                    const awardsSp = type === DiscoveryType.CLUE || type === DiscoveryType.POI || type === DiscoveryType.COLLECTIBLE;
                    if (awardsSp && !alreadyFound && !isRespawnable) {
                        // Update live DOD buffer and telemetry via unified callback
                        callbacks.rewardSP(1);

                        // Authoritative Sector-Specific Recalculation (Immune to double-registration!)
                        const currentSector = sectorCtx.sectorId;

                        if (type === DiscoveryType.CLUE) {
                            let cCount = 0;
                            const clues = careerStats.discoveredClues;
                            if (clues) {
                                for (let i = 0; i < clues.length; i++) {
                                    if (clues[i] === 1) {
                                        const resolved = DataResolver.resolveClueID(i);
                                        if (resolved !== undefined && CLUES[resolved]?.sector === currentSector) cCount++;
                                    }
                                }
                            }
                            const thisClueSmi = DataResolver.resolveClueID(id);
                            if (thisClueSmi !== undefined && (!clues || clues[thisClueSmi] !== 1)) {
                                if (CLUES[thisClueSmi]?.sector === currentSector) cCount++;
                            }
                            HudStore.patch({ discoveredCluesCount: cCount });

                        } else if (type === DiscoveryType.POI) {
                            let poiCount = 0;
                            const pois = careerStats.discoveredPois;
                            if (pois) {
                                for (let i = 0; i < pois.length; i++) {
                                    if (pois[i] === 1) {
                                        const resolved = DataResolver.resolvePoiID(i);
                                        if (resolved !== undefined && POIS[resolved]?.sector === currentSector) poiCount++;
                                    }
                                }
                            }
                            const thisPoiSmi = DataResolver.resolvePoiID(id);
                            if (thisPoiSmi !== undefined && (!pois || pois[thisPoiSmi] !== 1)) {
                                if (POIS[thisPoiSmi]?.sector === currentSector) poiCount++;
                            }
                            HudStore.patch({ discoveredPoisCount: poiCount });

                        } else if (type === DiscoveryType.COLLECTIBLE) {
                            let colCount = 0;
                            const cols = careerStats.discoveredCollectibles;
                            if (cols) {
                                for (let i = 0; i < cols.length; i++) {
                                    if (cols[i] === 1) {
                                        const resolved = DataResolver.resolveCollectibleID(i);
                                        if (resolved !== undefined && COLLECTIBLES[resolved]?.sector === currentSector) colCount++;
                                    }
                                }
                            }
                            const thisColSmi = DataResolver.resolveCollectibleID(id);
                            if (thisColSmi !== undefined && (!cols || cols[thisColSmi] !== 1)) {
                                if (COLLECTIBLES[thisColSmi]?.sector === currentSector) colCount++;
                            }
                            HudStore.patch({ discoveredCollectiblesCount: colCount });
                        }
                    }

                    if (callbacks.onDiscovery) {
                        // Pass specific payload if it's a collectible for the UI logic in App.tsx
                        callbacks.onDiscovery(type, id, titleKey, detailsKey, payload);
                    }

                    // Patch HudStore so DiscoveryPopup can pull the strings if needed
                    HudStore.patch({
                        discoveryTitle: titleKey,
                        discoveryDetails: detailsKey,
                        discoveryId: id,
                        discoveryType: type
                    });
                }
            },
            onBossKilled: (idStr: string) => {
                // In Playground, killing a boss NEVER ends the sector or logs boss kills!
                if (state.world.isPlayground) return;

                const id = parseInt(idStr);
                const stats = state.sessionStats;

                let alreadyDefeated = false;
                const bdLen = state.enemies.bossesDefeated.length;
                for (let j = 0; j < bdLen; j++) {
                    if (state.enemies.bossesDefeated[j] === id) {
                        alreadyDefeated = true;
                        break;
                    }
                }

                if (!alreadyDefeated) {
                    state.enemies.bossesDefeated.push(id);
                    state.enemies.bossDefeatedTime = engine.simTime;

                    callbacks.onBossKilled(id);
                }
            },
            makeNoise: (pos: THREE.Vector3, type: NoiseType, radius: number) => session.makeNoise(pos, type, radius),
            collectedCluesRef: refs.collectedCluesRef
        });
    }

    private static finalizeStateLimits(state: GameSessionState, mapItems: MapItem[], dynamicLights: any[], scene: THREE.Scene, sectorCtx: SectorBuildContext) {
        state.world.mapItems = mapItems;

        const sb = state.player.statsBuffer;
        sb[StatID.MAX_HP] = (sb[StatID.MAX_HP] <= 0) ? PLAYER.BASE_HP : Math.max(PLAYER.BASE_HP, sb[StatID.MAX_HP]);
        sb[StatID.HP] = sb[StatID.MAX_HP];
        sb[StatID.MAX_STAMINA] = (sb[StatID.MAX_STAMINA] <= 0) ? PLAYER.BASE_STAMINA : Math.max(PLAYER.BASE_STAMINA, sb[StatID.MAX_STAMINA]);
        sb[StatID.STAMINA] = sb[StatID.MAX_STAMINA];
        sb[StatID.SPEED] = (sb[StatID.SPEED] <= 0) ? PLAYER.BASE_SPEED : Math.max(PLAYER.BASE_SPEED, sb[StatID.SPEED]);

        const activeEffects: any[] = [];
        scene.traverse((child) => {
            if (child.userData && child.userData.effects) {
                const effects = child.userData.effects as any[];
                for (let j = 0; j < effects.length; j++) {
                    const eff = effects[j];
                    if (eff.type === SubEffectType.LIGHT) {
                        // Pool via LightSystem instead of spawning raw THREE.PointLights (prevents NUM_POINT_LIGHTS shader recompiles!)
                        const worldPos = new THREE.Vector3();
                        child.updateWorldMatrix(true, false);
                        if (eff.offset) {
                            worldPos.copy(eff.offset).applyMatrix4(child.matrixWorld);
                        } else {
                            worldPos.setFromMatrixPosition(child.matrixWorld);
                        }
                        sectorCtx.dynamicLights.push({
                            isLogicalLight: true,
                            position: worldPos,
                            targetObject: child,
                            offset: eff.offset ? eff.offset.clone() : new THREE.Vector3(),
                            color: eff.color,
                            intensity: eff.intensity,
                            distance: eff.distance,
                            flickerRate: eff.flicker ? 0.15 : 0
                        } as any);
                    }
                }
                activeEffects.push(child);
            }
        });
        state.world.activeEffects = activeEffects;
    }

    private static setupFamily(currentSector: any, props: GameCanvasProps, refs: any, scene: THREE.Scene) {
        // DO NOT wipe refs.activeFamilyMembers.current here! It was cleared at line 154
        // and may contain sector-specific family members added by SectorBuilder.
        const playerSpawn = currentSector.playerSpawn || { x: 0, y: 0, z: 0 };
        const fSpawn = currentSector.familySpawn;

        // Zero-GC arrays (replaced .filter)
        const propIndices = props.gameState.stats.rescuedFamilyIndices || [];
        const rescuedIndices = [...propIndices];
        for (let i = 0; i < propIndices.length; i++) {
            if (propIndices[i] >= props.gameState.currentSector) {
                const fmId = DataResolver.getSectorFamilyMemberId(propIndices[i]);
                if (fmId !== undefined) {
                    const idx = rescuedIndices.indexOf(propIndices[i]);
                    if (idx !== -1) rescuedIndices.splice(idx, 1);
                }
            }
        }

        // Developer override
        if (props.gameState.settings.debugMode && props.gameState.currentSector >= SectorID.MOUNTAIN_VAULT && rescuedIndices.length === 0) {
            for (let i = 0; i < props.gameState.currentSector; i++) {
                let found = false;
                for (let j = 0; j < rescuedIndices.length; j++) {
                    if (rescuedIndices[j] === i) { found = true; break; }
                }
                if (!found) rescuedIndices.push(i);
            }
        }

        if (rescuedIndices.length > 0) {
            for (let i = 0; i < rescuedIndices.length; i++) {
                const idx = rescuedIndices[i];
                const fmId = DataResolver.getSectorFamilyMemberId(idx);

                if (fmId !== undefined) {
                    const fmData = FAMILY_MEMBERS[fmId];
                    if (fmData) {
                        const mesh = ModelFactory.createFamilyMember(fmData);
                        mesh.position.set(playerSpawn.x + (Math.random() - 0.5) * 5, 0, playerSpawn.z + 5 + Math.random() * 5);
                        this.addFamilyMarker(mesh, fmData, scene);

                        let ring = null;
                        for (let c = 0; c < mesh.children.length; c++) {
                            if (mesh.children[c].userData.isRing) { ring = mesh.children[c]; break; }
                        }

                        // Removed .clone() on position.
                        refs.activeFamilyMembers.current.push({ mesh, found: true, following: true, rescued: true, name: fmData.name, id: fmData.id, scale: fmData.scale, seed: Math.random() * 100, ring, spawnPos: new THREE.Vector3(mesh.position.x, mesh.position.y, mesh.position.z) });
                    }
                }
            }
        }

        let hasRescuedCurrent = false;
        for (let i = 0; i < rescuedIndices.length; i++) {
            if (rescuedIndices[i] === props.gameState.currentSector) { hasRescuedCurrent = true; break; }
        }

        if (!props.familyAlreadyRescued) {
            const fmId = DataResolver.getSectorFamilyMemberId(props.gameState.currentSector);
            if (!hasRescuedCurrent && fmId !== undefined) {
                const fmData = FAMILY_MEMBERS[fmId];
                if (fmData) {
                    // Check if SectorBuilder already added them
                    let existingFM = null;
                    const fmArr = refs.activeFamilyMembers.current;
                    for (let i = 0; i < fmArr.length; i++) {
                        if (fmArr[i].id === fmId) { existingFM = fmArr[i]; break; }
                    }

                    if (existingFM) {
                        refs.familyMemberRef.current = existingFM;
                    } else {
                        const mesh = ModelFactory.createFamilyMember(fmData);
                        if (fSpawn) {
                            mesh.position.set(fSpawn.x, 0, fSpawn.z);
                            if (fSpawn.y) mesh.position.y = fSpawn.y;
                        } else {
                            mesh.position.set(0, -1000, 0); // Hide if no spawn defined
                            mesh.visible = false;
                        }
                        this.addFamilyMarker(mesh, fmData, scene);

                        let ring = null;
                        for (let c = 0; c < mesh.children.length; c++) {
                            if (mesh.children[c].userData.isRing) { ring = mesh.children[c]; break; }
                        }

                        const currentFamilyMember = { mesh, found: false, following: false, rescued: false, name: fmData.name, id: fmData.id, scale: fmData.scale, seed: Math.random() * 100, ring, spawnPos: new THREE.Vector3(mesh.position.x, mesh.position.y, mesh.position.z) };
                        refs.activeFamilyMembers.current.push(currentFamilyMember);
                        refs.familyMemberRef.current = currentFamilyMember;
                    }
                }
            }
        }
        if (!refs.familyMemberRef.current) {
            const fmId = DataResolver.getSectorFamilyMemberId(props.gameState.currentSector);
            if (fmId !== undefined) {
                const fmArr = refs.activeFamilyMembers.current;
                for (let i = 0; i < fmArr.length; i++) {
                    if (fmArr[i].id === fmId) {
                        refs.familyMemberRef.current = fmArr[i];
                        break;
                    }
                }
            }
        }
    }

    private static setupSystems(ctx: SetupContext, playerGroup: THREE.Group, sectorCtx: SectorBuildContext, triggerSystem: TriggerSystem) {
        const { engine, session, state, callbacks, refs, props, ui } = ctx;

        if (engine.systems.water) {
            engine.systems.water.setPlayerRef(playerGroup);
            engine.systems.water.setCallbacks({
                spawnParticle: (x, y, z, type, count, mesh, vel, col, scl, lf, wt) => callbacks.spawnParticle(x, y, z, type, count, mesh, vel, col, scl, lf, wt),
                makeNoise: (pos, type, rad) => session.makeNoise(pos, type as NoiseType, rad)
            });
        }

        session.attachSystem(new CareerStatsSystem());
        session.attachSystem(new ChallengeSystem());
        session.attachSystem(new DiscoverySystem());
        session.attachSystem(new ParticleSystem());
        session.attachSystem(new EnemyWaveSystem());
        session.attachSystem(new DamageNumberSystem(engine.scene));

        // --- ZERO-GC PARTICLE RENDERER ---
        // Dispose any previous ParticleRenderer to prevent InstancedMesh GPU buffer leaks across sector reloads!
        const prevPR = (engine as any)._particleRenderer as ParticleRenderer | undefined;
        if (prevPR) {
            prevPR.dispose();
            (engine as any)._particleRenderer = undefined;
        }
        const particleRenderer = new ParticleRenderer(engine.scene);
        (engine as any)._particleRenderer = particleRenderer;
        engine.onPreRender = () => {
            particleRenderer.render();
        };

        // EnemyDetectionSystem
        session.attachSystem(new EnemyDetectionSystem());

        // Batch register buffered triggers from construction phase
        if (sectorCtx.triggers && sectorCtx.triggers.length > 0) {
            session.systems.triggerSystem.addTriggers(sectorCtx.triggers);
        }

        // Register passive global managers in the system registry
        // EnemyManager is ticked deterministically at 60Hz by EnemySystem — register non-tickable to prevent double-update race condition!
        engine.registerSystem(SystemID.ENEMY_MANAGER, EnemyManager, false);
        engine.registerSystem(SystemID.HUD, HudSystem, false);

        session.attachSystem(new PlayerStatsSystem(playerGroup, refs.distanceTraveledRef));
        session.attachSystem(new PlayerManager(playerGroup, refs.playerMeshRef, refs, refs.propsRef));
        session.attachSystem(new PerkSystem(playerGroup, refs.activeFamilyMembers));
        session.attachSystem(new ProjectileSystem());
        PerkFX.init(playerGroup);

        session.attachSystem(new PlayerMovementSystem(playerGroup));
        session.attachSystem(new VehicleMovementSystem(playerGroup));
        session.attachSystem(new PlayerCombatSystem(playerGroup));
        session.attachSystem(new InteractionSystem(
            playerGroup, callbacks.endSector, sectorCtx.collectibles, refs.activeFamilyMembers, engine.scene,
            (id, respawnable) => {
                if (callbacks.onDiscovery) {
                    const col = DataResolver.getCollectibles()[id];
                    if (col) {
                        callbacks.onDiscovery(DiscoveryType.COLLECTIBLE, col.id, 'ui.discovered_collectible', DataResolver.getCollectibleName(col.id), { respawnable });
                    }
                }
            }
        ));
        (session as any).playerGroup = playerGroup;
        (session as any).activeFamilyMembers = refs.activeFamilyMembers;
        (session as any).setOverlay = ui.setOverlay;
        (session as any).spawnEnemies = (callbacks as any).spawnEnemies;
        session.attachSystem(new WildlifeSystem());
        session.attachSystem(new NpcSystem(props.gameState.currentSector));

        session.attachSystem(new EnemySystem({
            setBubble: callbacks.setBubble,
            rewardXP: callbacks.rewardXP,
            spawnParticle: callbacks.spawnParticle,
            spawnDecal: callbacks.spawnDecal,
            t: callbacks.t,
            onBossKilled: (id: number) => {
                engine.camera.shake(10.0);

                // PLAYGROUND: Killing a boss NEVER ends the sector, shows Recap/ScreenBossKilled,
                // awards SP, or saves career stats — gameplay continues seamlessly!
                if (state.world.isPlayground) {
                    if (refs.bossGrowlLoopIndexRef && refs.bossGrowlLoopIndexRef.current !== -1) {
                        audioEngine.stopVoice(refs.bossGrowlLoopIndexRef.current);
                        refs.bossGrowlLoopIndexRef.current = -1;
                    }
                    return;
                }

                let seen = false;
                for (let j = 0; j < state.enemies.bossesDefeated.length; j++) {
                    if (state.enemies.bossesDefeated[j] === id) { seen = true; break; }
                }
                if (!seen) state.enemies.bossesDefeated.push(id);
                state.enemies.bossDefeatedTime = engine.simTime;
                state.world.familyFound = true;

                // Trigger unified GameSession onBossKilled (plays UI_VICTORY, rewards SP, forwards to App.tsx)
                if (callbacks.onBossKilled) {
                    callbacks.onBossKilled(id);
                } else if (props.onBossKilled) {
                    props.onBossKilled(id);
                }

                const currentFM = refs.familyMemberRef.current;
                if (currentFM && !currentFM.rescued) {
                    currentFM.rescued = true;
                    callbacks.rewardSP(1);
                    // Trigger immediate family rescue callback
                    if (props.onFamilyRescued) props.onFamilyRescued(currentFM.id);
                }

                // Stop boss growl loop if active
                if (refs.bossGrowlLoopIndexRef && refs.bossGrowlLoopIndexRef.current !== -1) {
                    audioEngine.stopVoice(refs.bossGrowlLoopIndexRef.current);
                    refs.bossGrowlLoopIndexRef.current = -1;
                }

                const curSector = (props as any).currentSectorData || SectorSystem.getSector(props.gameState.currentSector || 0);
                audioEngine.playMusic(MusicID.GAMEPLAY_TENSE, 2.2);
                if (curSector?.ambientLoop) audioEngine.playAmbience(curSector.ambientLoop, 2.0);
            },
            handlePlayerHit: (damage: number, attacker: any, damageType: DamageType, damageSource: DamageID, isDoT?: boolean, effectType?: StatusEffectID, duration?: number, intensity?: number, specificAttackType?: EnemyAttackType) =>
                CombatEngine.handlePlayerHit(session, damage, attacker, damageType, damageSource, isDoT, effectType, duration, intensity, specificAttackType),
        } as any, INITIAL_ENEMY_POOL));

        session.attachSystem(new SectorSystem(playerGroup, props.gameState.currentSector, {
            setBubble: (text: string, duration?: number) => {
                callbacks.setBubble(text, duration || 3000);
            },
            t: callbacks.t,
            spawnParticle: callbacks.spawnParticle,
            startCinematic: callbacks.startCinematic,
            setInteraction: callbacks.setInteraction,

            playSound: (id: SoundID) => audioEngine.playSound(id),
            playTone: (freq: number, type: ToneType, duration: number, vol?: number) => { },
            cameraShake: (amount: number) => engine.camera.shake(amount), scene: engine.scene,
            setCameraOverride: (params: any) => { refs.cameraOverrideRef.current = params; engine.camera.setCinematic(!!params); },
            makeNoise: (pos: THREE.Vector3, type: NoiseType, radius: number) => session.makeNoise(pos, type, radius),
            spawnZombie: (type: EnemyType, pos?: THREE.Vector3) => callbacks.spawnZombie(type, pos),
            spawnHorde: (count: number, type?: EnemyType, pos?: THREE.Vector3) => sectorCtx.spawnHorde(count, type, pos),
            setOverlay: ui.setOverlay,
            onAction: (action: any) => callbacks.onAction(action),
            rewardXP: (amount: number) => callbacks.rewardXP(amount),
            rewardSP: (amount: number) => callbacks.rewardSP(amount),
            rewardScrap: (amount: number) => callbacks.rewardScrap(amount),
            onDiscovery: (type: any, id: string, titleKey: string, detailsKey: string, payload?: any) => {
                // Bridge to the GameSessionSetup internal onDiscovery logic if needed, 
                // or just call the props/callbacks version.
                if (callbacks.onDiscovery) {
                    callbacks.onDiscovery(type, id, titleKey, detailsKey, payload);
                    return true;
                }
                return false;
            },
            handlePlayerHit: (damage: number, attacker: any, damageType: DamageType, damageSource: DamageID, isDoT?: boolean, effectType?: StatusEffectID, duration?: number, intensity?: number, specificAttackType?: EnemyAttackType) => {
                return CombatEngine.handlePlayerHit(session, damage, attacker, damageType, damageSource, isDoT, effectType, duration, intensity, specificAttackType);
            },
            handleEnemyHit: (enemy: any, amount: number, damageType: DamageType, damageSource: DamageID, isHighImpact?: boolean) => {
                return CombatEngine.handleEnemyHit(session, enemy, amount, damageType, damageSource, isHighImpact);
            }
        }));

        session.attachSystem(new LootSystem(playerGroup, engine.scene, { rewardScrap: callbacks.rewardScrap }));

        session.attachSystem(new FamilySystem(playerGroup, refs.activeFamilyMembers, refs.cinematicRef, {
            setFoundMember: (id: FamilyMemberID) => ctx.ui.setFoundMember && ctx.ui.setFoundMember(id)
        }));

        session.attachSystem(new DialogueSystem({
            cinematicRef: refs.cinematicRef, camera: engine.camera as any, playerMeshRef: refs.playerMeshRef as any,
            dialogueRef: refs.dialogueRef, activeFamilyMembers: refs.activeFamilyMembers,
            callbacks: {
                setCurrentLine: ui.setCurrentLine,
                setCinematicActive: ui.setCinematicActive,
                endCinematic: callbacks.endCinematic,
                playCinematicLine: callbacks.playCinematicLine,
                onAction: callbacks.onAction
            },
            state: state
        }));

        session.attachSystem(new DeathSystem({
            playerGroupRef: refs.playerGroupRef as any, playerMeshRef: refs.playerMeshRef as any, fmMeshRef: refs.familyMemberRef, activeFamilyMembers: refs.activeFamilyMembers,
            deathPhaseRef: refs.deathPhaseRef, inputRef: () => engine.input.state, cameraRef: () => engine.camera.threeCamera, propsRef: refs.propsRef,
            distanceTraveledRef: refs.distanceTraveledRef, fxCallbacks: callbacks, setDeathPhase: ui.setDeathPhase
        }));

        // Unified 2-Pass Boot Pipeline: Initialize all systems after registration to eliminate race conditions
        session.initSystems();

        // Optimize static meshes (Zero-GC iterative traversal with TRUE subtree pruning so dynamic rigs/limbs stay animated!)
        const _optStack: THREE.Object3D[] = [];
        for (let i = 0; i < engine.scene.children.length; i++) {
            _optStack.push(engine.scene.children[i]);
        }
        while (_optStack.length > 0) {
            const obj = _optStack.pop()!;
            const ud = obj.userData;
            if (
                ud?.isPlayer || ud?.isEnemy || ud?.isProjectile || ud?.vehicleDef ||
                ud?.isFamilyMember || ud?.isBody || ud?.isCorpse || ud?.dynamic ||
                ud?.isDynamic || ud?.isInteractable || ud?.isSystemic || ud?.isPersistent ||
                ud?.isFlashlight || ud?.isRing || ud?.rig || ud?.isNpc || ud?.isWildlife ||
                ud?.isChest || ud?.isCollectible || ud?.isDestructible || ud?.noBatch
            ) {
                // Keep the entire dynamic subtree live (hips, torso, head, legs, knees, arms, weapons, chains, etc.)
                obj.traverse((child) => { child.matrixAutoUpdate = true; });
                continue;
            }
            const mesh = obj as THREE.Mesh;
            if (mesh.isMesh || (obj as THREE.Group).isGroup) {
                obj.updateMatrix();
                obj.updateMatrixWorld(true);
                obj.matrixAutoUpdate = false;
            }
            for (let i = 0; i < obj.children.length; i++) {
                _optStack.push(obj.children[i]);
            }
        }
    }

    private static addFamilyMarker(mesh: THREE.Group, fmData: any, scene: THREE.Scene) {
        const markerGroup = new THREE.Group();
        markerGroup.userData.isRing = true;
        markerGroup.position.y = 0.2;

        const darkColor = new THREE.Color(fmData.color).multiplyScalar(0.2);
        const fillMat = MATERIALS.familyRingFill.clone();
        fillMat.color.set(darkColor);
        const fill = new THREE.Mesh(GEOMETRY.familyRingFill, fillMat);
        markerGroup.add(fill);

        const borderMat = MATERIALS.familyRingBorder.clone();
        borderMat.color.set(fmData.color);
        const border = new THREE.Mesh(GEOMETRY.familyRingBorder, borderMat);
        markerGroup.add(border);
        mesh.add(markerGroup);
        scene.add(mesh);
    }

    // --- HELPER METHOD: Define this in the same class ---
    private static resetPlayerVisuals(root: THREE.Object3D, color: number) {
        const _white = new THREE.Color(color);
        root.traverse((child) => {
            if ((child as THREE.Mesh).isMesh) {
                const mesh = child as THREE.Mesh;
                if (mesh.material && (mesh.material as any).color) {
                    (mesh.material as any).color.copy(_white);
                }
            }
        });
    }

    private static clearDynamicNodes(parent: THREE.Object3D) {
        const children = parent.children;
        for (let i = children.length - 1; i >= 0; i--) {
            const child = children[i];
            const ud = child.userData;
            if (ud && (ud.isDynamic || ud.isEnemy || ud.isCorpse)) {
                parent.remove(child);
            } else {
                this.clearDynamicNodes(child);
            }
        }
    }

    /**
     * Respawns the player with full HP, stamina, ammo etc.
     * Enemies are respawned. Chests already opened remain open.
     * */
    static respawnPlayer(session: GameSessionLogic, engine: WinterEngine, state: GameSessionState, refs: any, props: any, setDeathPhase: (phase: DeathPhase) => void, atBossCheckpoint?: boolean) {
        const scene = engine.scene;
        const playerGroup = refs.playerGroupRef.current;
        const playerMesh = refs.playerMeshRef.current;

        // --- 0. CLEAN VEHICLE EXIT (Restores flashlight to playerGroup, unlocks vehicle, stops engine audio!) ---
        if (state.vehicle.active && state.vehicle.mesh && playerGroup) {
            const vMesh = state.vehicle.mesh;
            const vDef = vMesh.userData?.vehicleDef;
            if (vDef) {
                VehicleManager.exitVehicle(playerGroup, vMesh, state, vDef);
                if (vMesh.userData) vMesh.userData.isInteractable = true;
            }
        }

        // --- 1. RESET PLAYER STATE (DOD / Zero-GC) ---
        // --- STATUS & EFFECT RESET (Zero-GC Clean Slate) ---
        engine.input.clearActions();
        engine.input.state.flashlightOn = true;
        WeaponHandler.stopContinuousSounds();
        CutsceneCameraSystem.reset(engine);
        audioEngine.setReverb(0);
        audioEngine.stopAllGameplayLoops(0.1);
        audioEngine.setSnapshot(AudioSnapshot.GAMEPLAY, 0.15);

        if ((state as any)._waterShoreVoiceIdx !== undefined && (state as any)._waterShoreVoiceIdx !== -1) {
            audioEngine.stopVoice((state as any)._waterShoreVoiceIdx, 0.15);
            (state as any)._waterShoreVoiceIdx = -1;
        }
        (state as any)._lastEnvAudioSync = 0;

        if (refs.bossGrowlLoopIndexRef && refs.bossGrowlLoopIndexRef.current !== -1) {
            audioEngine.stopVoice(refs.bossGrowlLoopIndexRef.current, 0.15);
            refs.bossGrowlLoopIndexRef.current = -1;
        }
        if (refs.bossIntroRef?.current) refs.bossIntroRef.current.active = false;
        if (refs.bossIntroTimerRef?.current) {
            clearTimeout(refs.bossIntroTimerRef.current);
            refs.bossIntroTimerRef.current = null;
        }
        if (refs.cameraOverrideRef) refs.cameraOverrideRef.current = null;
        if (refs.pendingBossSpawnRef) refs.pendingBossSpawnRef.current = null;

        state.combat.statusFlags = PlayerStatusFlags.NONE; // Reset all flags (Dead, Airborne, etc.)
        state.ui.hudVisible = true;
        state.ui.flashlightOn = true;
        state.ui.cinematicActive = false;
        state.ui.bossIntroActive = false;
        refs.deathPhaseRef.current = DeathPhase.NONE;
        state.player.deathState = PlayerDeathState.ALIVE;
        state.player.statsBuffer[StatID.HP] = state.player.statsBuffer[StatID.MAX_HP];
        state.player.statsBuffer[StatID.STAMINA] = state.player.statsBuffer[StatID.MAX_STAMINA];
        state.combat.isReloading = false;
        state.triggers.isInteractionOpen = false;
        state.vehicle.active = false;
        state.vehicle.mesh = null;
        state.vehicle.nodes = null;
        state.vehicle.speed = 0;
        state.vehicle.engineState = VehicleEngineState.OFF;
        state.vehicle.velocity.set(0, 0, 0);
        state.vehicle.angularVelocity.set(0, 0, 0);

        // Reset locomotion, dodge, rush, swimming & animation state
        state.player.isDodging = false;
        state.player.dodgeStartTime = 0;
        state.player.dodgeDir.set(0, 0, 0);
        state.player.dodgeSmokeSpawned = false;
        state.player.isRushing = false;
        state.player.rushCostPaid = false;
        state.player.rushFactor = 0;
        state.player.currentSpeedRatio = 1.0;
        state.player.spacePressTime = 0;
        state.player.lastRushEndTime = 0;
        state.player.lastDodgeEndTime = 0;
        state.player.isMoving = false;
        state.player.isSwimming = false;
        state.player.isWading = false;
        state.player.velocity.set(0, 0, 0);
        state.player.deathVel.set(0, 0, 0);
        state.player.invulnerableUntil = 0;
        state.player.thinkingUntil = 0;
        state.player.speakingUntil = 0;
        state.player.speakBounce = 0;

        // Reset slow-motion time scale & killstreaks (fixes stuck 0.2x slow-mo after QUICK_FINGER death!)
        state.metrics.globalTimeScale = 1.0;
        state.metrics.hurtShake = 0;
        state.metrics.cameraShake = 0;
        state.metrics.hitStopTime = 0;
        state.metrics.killStreakBuffer.fill(0);
        CareerStatsSystem.resetKillstreak();

        // --- 1.1 RESET VISUALS (Restore original material colors if player died burned/charred!) ---
        if (playerMesh) {
            playerMesh.visible = true;
            const baseScale = playerMesh.userData.baseScale || 1.0;
            playerMesh.scale.setScalar(baseScale);
            playerMesh.rotation.set(0, 0, 0);
            RagdollPhysics.reset(playerMesh);
            playerMesh.traverse((child: any) => {
                if (child.isMesh && child.material) {
                    const mats = Array.isArray(child.material) ? child.material : [child.material];
                    for (let mi = 0; mi < mats.length; mi++) {
                        const m = mats[mi];
                        if (m && m.color && m.userData?._origColor) {
                            m.color.copy(m.userData._origColor);
                        }
                    }
                }
            });
        }

        if (playerGroup) {
            playerGroup.visible = true;
            const laserSight = playerGroup.getObjectByName('laserSight');
            if (laserSight) laserSight.visible = true;
        }

        // Reset Persistent Visual Flags
        state.player.playerBloodSpawned = false;
        state.player.playerAshSpawned = false;
        state.player.hasLastTrailPos = false;

        // Reset Numeric Effect Buffers & Perk Cooldowns (Zero-GC)
        state.combat.effectDurations.fill(0);
        state.combat.effectMaxDurations.fill(0);
        state.combat.effectIntensities.fill(0);
        state.combat.effectSources.fill(0);
        state.combat.activeResistPerkIdx = -1;
        state.combat.lastReflexShieldTime = 0;
        state.combat.lastAdrenalinePatchTime = 0;
        state.combat.lastPerfectDodgeTime = 0;
        state.combat.lastAdrenalineTime = 0;
        state.combat.lastGibMasterTime = 0;
        state.combat.lastQuickFingerTime = 0;
        (state.combat as any).lastFireState = false;
        (state.combat as any).flashbangAudioUntil = 0;

        // Clear Dynamic Status Effect Collections
        state.combat.activePassivesCount = 0;
        state.combat.activeBuffsCount = 0;
        state.combat.activeDebuffsCount = 0;
        state.combat.fireZoneCount = 0;

        // Reset Killer Metadata
        state.player.killedByEnemy = false;
        state.player.killerType = DamageType.NONE;
        state.player.killerName = '';
        state.player.killerAttackName = '';

        // Zero-out contiguous status arrays
        state.combat.activePassives.fill(0);
        state.combat.activeBuffs.fill(0);
        state.combat.activeDebuffs.fill(0);

        // Synchronize engine & session simulation clocks + emitter lastEmit timers
        engine.simTime = 0;
        state.simTime = 0;
        state.combat.lastShotTime = 0;
        state.combat.reloadEndTime = 0;
        state.combat.throwChargeStart = 0;
        state.player.lastDamageTime = 0;
        state.player.lastStaminaUseTime = 0;
        state.combat.lastBiteTime = 0;
        state.player.lastActionTime = 0;
        state.enemies.bossDefeatedTime = 0;
        state.player.lastDrownTick = 0;
        state.triggers.isInteractionOpen = false;
        state.inputState.eDepressed = false;
        state.inputState.spaceDepressed = false;
        state.inputState.fire = false;
        state.triggers.interaction.active = false;

        if (state.world.activeEffects) {
            for (let i = 0; i < state.world.activeEffects.length; i++) {
                const effs = state.world.activeEffects[i]?.userData?.effects;
                if (effs) {
                    for (let j = 0; j < effs.length; j++) effs[j].lastEmit = 0;
                }
            }
        }

        // Empty enemy pool (NOTE: do NOT empty bloodDecals before FXSystem.clearActive recycles them!)
        state.enemies.pool.length = 0;

        // Weapons:
        for (const key in state.combat.weaponAmmo) {
            state.combat.weaponAmmo[key as any] = WEAPONS[key as any]?.magSize || 0;
        }

        // --- 2. SECTOR SPECIFIC RESET ---
        if (state.sectorState) {
            for (const key in state.sectorState.spawns) {
                state.sectorState.spawns[key] = false;
            }
            state.sectorState.zombiesKilled = 0;
            state.sectorState.zombiesKillTarget = 0;
            if ((state.sectorState as any).lastSmokeTime !== undefined) (state.sectorState as any).lastSmokeTime = 0;
        }

        // --- 3. SYSTEM CLEARING ---
        if (session.systems.projectile) session.systems.projectile.clear();
        else ProjectileSystem.clear(scene, state.combat.projectiles, state.combat.fireZones);
        clearParticles();
        FXSystem.clearActive(state.combat.particles, state.world.bloodDecals);
        FXSystem.reset();
        EnemyAttackHandler.clearWorldFX();
        PerkFX.reset();
        session.systems.perkSystem?.reset();
        session.systems.damageNumber?.reset();
        session.systems.loot?.clear();
        session.systems.interaction?.clear();
        session.systems.enemyDetection?.clear();
        session.systems.enemyWave?.reset();
        session.systems.dialogue?.clear();
        engine.systems.water?.resetForRespawn();
        NavigationSystem.reset();
        UIEventRingBuffer.clear();
        PopupQueue.clear();
        HudSystem.reset();
        StatusStore.setStatusFlags(0);

        // Clear and re-initialize EnemyManager so zombieRenderer, corpseRenderer & ashRenderer all stay alive!
        EnemyManager.clear();
        EnemyManager.init(session, INITIAL_ENEMY_POOL);
        if (!atBossCheckpoint) {
            // Keep trigger states at the boss checkpoint
            session.systems.triggerSystem.resetTriggerStates();
        }

        // --- 3.1 BOSS TEARDOWN ---
        // EnemyManager.clear() removes boss mesh from scene but does NOT reset
        // bossSpawned or the HUD. Do a full state wipe so the sector can re-spawn
        // the boss on respawn as if it was never triggered.
        if (state.enemies.bossSpawned || state.enemies.activeBoss) {
            state.enemies.bossSpawned = false;
            state.enemies.activeBoss = null;
            state.enemies.bossDefeatedTime = 0;

            // Crossfade back from boss music to sector tension & ensure ambience is active
            audioEngine.playMusic(MusicID.GAMEPLAY_TENSE, 1.8);
            const currentSectorDataForAudio = (props as any).currentSectorData || SectorSystem.getSector(props.gameState.currentSector || 0);
            if (currentSectorDataForAudio?.ambientLoop) {
                audioEngine.playAmbience(currentSectorDataForAudio.ambientLoop, 1.8);
            }

            // Force HUD to reflect the cleared boss state immediately.
            HudStore.patch({ bossSpawned: false });
        }

        // --- 4. CLEAR DYNAMIC OBJECTS ---
        this.clearDynamicNodes(scene);

        // --- 5. SECTOR DATA ---
        const currentSectorData = (props as any).currentSectorData || SectorSystem.getSector(props.gameState.currentSector || 0);
        const sCtx = refs.SectorBuildContextRef.current;

        // --- 6. PLAYER RESPAWN - SECTOR-SPECIFIC RESPAWN HOOK ---
        if (sCtx && currentSectorData.onPlayerRespawn) {
            currentSectorData.onPlayerRespawn(sCtx, state, engine);
        }
        // 6.1 Generic event player respawn (without re-triggering onStart)
        if (sCtx && currentSectorData.events && state.sectorState?.eventStates) {
            for (let i = 0; i < currentSectorData.events.length; i++) {
                const event = currentSectorData.events[i];
                const eventState = state.sectorState.eventStates[i];
                if (event.onPlayerRespawn) {
                    event.onPlayerRespawn(sCtx, state, engine, eventState);
                }
            }
        }

        // --- 7. PLAYER POSITIONING ---
        // Use checkpoint or sector spawn
        const checkpoint = state.checkpoint;
        const hasCheckpoint = checkpoint?.active;
        const playerSpawn = currentSectorData.playerSpawn;
        const spawnX = hasCheckpoint ? checkpoint!.x : (playerSpawn?.x || 0);
        const spawnY = hasCheckpoint ? checkpoint!.y : (playerSpawn?.y || 0);
        const spawnZ = hasCheckpoint ? checkpoint!.z : (playerSpawn?.z || 0);

        if (refs.playerGroupRef.current) {
            refs.playerGroupRef.current.position.set(spawnX, spawnY, spawnZ);
            engine.camera.snapToTarget();
        }
        // Prevent death->spawn teleport delta from inflating distanceTraveled stats!
        session.systems.playerStats?.resetPosition(spawnX, spawnY, spawnZ);

        // --- 8. FAMILY MEMBERS ---
        // Status & positioning (player or world position)
        const currentSectorId = props.gameState.currentSector || 0;
        const currentFamilyMemberId = DataResolver.getSectorFamilyMemberId(currentSectorId);
        const fmArr = refs.activeFamilyMembers.current;
        const fSpawn = currentSectorData.familySpawn;
        const checkpointFamilyMember = hasCheckpoint && checkpoint!.familyMemberId === currentFamilyMemberId;

        for (let i = 0; i < fmArr.length; i++) {
            const fm = fmArr[i];
            fm.wasInVehicle = false;
            fm.lastMoveTime = 0;
            fm.speakingUntil = 0;
            fm.thinkingUntil = 0;

            if (fm.id === currentFamilyMemberId) {
                if (checkpointFamilyMember) {
                    // Checkpoint active: keep rescued and following, position near player spawn
                    fm.following = true;
                    fm.rescued = true;
                    fm.found = true;
                    if (fm.mesh) {
                        fm.mesh.visible = true;
                        fm.mesh.position.set(
                            spawnX + (Math.random() - 0.5) * 5,
                            spawnY,
                            spawnZ + 5 + Math.random() * 5
                        );
                    }
                } else {
                    // Reset to un-rescued state, place at their world spawn position
                    fm.following = false;
                    fm.rescued = false;
                    fm.found = false;
                    if (fm.mesh) {
                        if (fm.spawnPos) {
                            fm.mesh.visible = fm.spawnPos.y > -500;
                            fm.mesh.position.copy(fm.spawnPos);
                        } else if (fSpawn) {
                            fm.mesh.visible = true;
                            fm.mesh.position.set(fSpawn.x, fSpawn.y || 0, fSpawn.z);
                        } else {
                            fm.mesh.visible = false;
                            fm.mesh.position.set(0, -1000, 0);
                        }
                    }
                }
            } else {
                // Previously rescued: keep following, position near player spawn
                fm.following = true;
                fm.rescued = true;
                fm.found = true;
                if (fm.mesh) {
                    fm.mesh.visible = true;
                    fm.mesh.position.set(
                        spawnX + (Math.random() - 0.5) * 5,
                        spawnY,
                        spawnZ + 5 + Math.random() * 5
                    );
                }
            }
        }

        // --- 9. RE-APPLY FAMILY PASSIVES ---
        const perkSystem = engine.systems.perkSystem;
        if (perkSystem?.refreshBaseStats) {
            perkSystem.refreshBaseStats(session);
        }

        // --- 10. ZOMBIES RE-SPAWN ---
        if (sCtx && currentSectorData.setupZombies) {
            currentSectorData.setupZombies(sCtx);
        }

        // --- 11. BOSS RE-SPAWN ---
        // Only respawn boss if respawning at a checkpoint
        if (state.checkpoint && state.checkpoint.active) {
            const bossPos = currentSectorData.bossSpawn;
            if (bossPos) {
                session.onAction({ type: TriggerActionType.SPAWN_BOSS, payload: { pos: bossPos } });
            }
        }

        // --- 12. UI FIX ---
        HudStore.patch({
            isDead: false,
            hp: state.player.statsBuffer[StatID.MAX_HP],
            bossActive: false,
            bossSpawned: false,
            bossDefeated: false,
            waveActive: false,
            isDriving: false,
            interactionActive: false,
            statusEffectsCount: 0,
            activeBuffsCount: 0,
            activeDebuffsCount: 0
        });

        setDeathPhase(DeathPhase.NONE);
    }

    /**
     * Restarts the sector completely.
     */
    static async restartSector(ctx: SetupContext, currentSetupId: number) {
        const { engine, state, ui, refs, session } = ctx;

        ui.setIsSectorLoading(true);
        if (refs.hasEndedSector) refs.hasEndedSector.current = false;

        if (state.vehicle.active && state.vehicle.mesh && refs.playerGroupRef.current) {
            const vDef = state.vehicle.mesh.userData?.vehicleDef;
            if (vDef) VehicleManager.exitVehicle(refs.playerGroupRef.current, state.vehicle.mesh, state, vDef);
        }

        WeaponHandler.stopContinuousSounds();
        CutsceneCameraSystem.reset(engine);
        audioEngine.setReverb(0);
        audioEngine.stopAllGameplayLoops(0.1);
        audioEngine.setSnapshot(AudioSnapshot.GAMEPLAY, 0.15);

        if ((state as any)._waterShoreVoiceIdx !== undefined && (state as any)._waterShoreVoiceIdx !== -1) {
            audioEngine.stopVoice((state as any)._waterShoreVoiceIdx, 0.15);
            (state as any)._waterShoreVoiceIdx = -1;
        }
        (state as any)._lastEnvAudioSync = 0;

        if (refs.bossGrowlLoopIndexRef && refs.bossGrowlLoopIndexRef.current !== -1) {
            audioEngine.stopVoice(refs.bossGrowlLoopIndexRef.current, 0.15);
            refs.bossGrowlLoopIndexRef.current = -1;
        }
        if (refs.bossIntroRef?.current) refs.bossIntroRef.current.active = false;
        if (refs.bossIntroTimerRef?.current) {
            clearTimeout(refs.bossIntroTimerRef.current);
            refs.bossIntroTimerRef.current = null;
        }
        if (refs.cameraOverrideRef) refs.cameraOverrideRef.current = null;
        if (refs.pendingBossSpawnRef) refs.pendingBossSpawnRef.current = null;

        EnemyManager.clear();
        if (session?.systems.projectile) session.systems.projectile.clear();
        else ProjectileSystem.clear(engine.scene, state.combat.projectiles, state.combat.fireZones);
        clearParticles();
        FXSystem.clearActive(state.combat.particles, state.world.bloodDecals);
        FXSystem.reset();
        EnemyAttackHandler.clearWorldFX();
        EnemyStatusFX.resetAudioTimers();
        PerkFX.clear();
        clearEffects();
        worldStateRegistry.clear();
        UIEventRingBuffer.clear();
        PopupQueue.clear();
        HudSystem.reset();
        StatusStore.setStatusFlags(0);
        CareerStatsSystem.resetKillstreak();

        // Full scene & non-persistent system teardown so runSectorSetup never duplicates systems or static meshes!
        engine.clearActiveScene(false);
        engine.clearSystems();

        // Zero-GC Arrays reset
        state.enemies.pool.length = 0;
        state.world.obstacles.length = 0;
        state.world.chests.length = 0;
        state.world.bloodDecals.length = 0;
        state.metrics.globalTimeScale = 1.0;
        state.metrics.killStreakBuffer.fill(0);

        state.combat.statusFlags &= ~PlayerStatusFlags.DEAD;
        state.player.statsBuffer[StatID.HP] = state.player.statsBuffer[StatID.MAX_HP];
        state.player.statsBuffer[StatID.STAMINA] = state.player.statsBuffer[StatID.MAX_STAMINA];

        // Reset simulation timers to prevent lockout
        engine.simTime = 0;
        state.simTime = 0;
        state.combat.lastShotTime = 0;
        state.combat.reloadEndTime = 0;
        state.combat.throwChargeStart = 0;
        state.player.lastDamageTime = 0;
        state.player.lastStaminaUseTime = 0;
        state.combat.lastBiteTime = 0;
        state.player.lastActionTime = 0;
        state.enemies.bossDefeatedTime = 0;
        state.player.lastDrownTick = 0;

        await this.runSectorSetup(ctx, currentSetupId);

        ui.setDeathPhase(DeathPhase.NONE);
    }

    static disposeSector(session: GameSessionLogic, state: GameSessionState) {
        EnemyManager.clear();
        ChunkManager.clear();
        AssetLoader.getInstance().clearCache();

        const engine = WinterEngine.getInstance();
        // Idempotent disablement.
        // Only disable input if this session is the one currently driving the engine.
        // This prevents a "late" cleanup from disabling input for a newly mounted sector.
        if (engine.onUpdateContext === session) {
            engine.input.disable();
        }
        WeaponHandler.stopContinuousSounds();
        if ((state as any)._waterShoreVoiceIdx !== undefined && (state as any)._waterShoreVoiceIdx !== -1) {
            audioEngine.stopVoice((state as any)._waterShoreVoiceIdx, 0.1);
            (state as any)._waterShoreVoiceIdx = -1;
        }
        (state as any)._lastEnvAudioSync = 0;
        audioEngine.setReverb(0);
        audioEngine.setSnapshot(AudioSnapshot.GAMEPLAY, 0.1);
        audioEngine.stopAll();

        if (session?.systems.projectile) session.systems.projectile.clear();
        else ProjectileSystem.clear(engine.scene, state.combat.projectiles, state.combat.fireZones);
        clearParticles();
        FXSystem.clearActive(state.combat.particles, state.world.bloodDecals);
        FXSystem.reset();
        EnemyAttackHandler.clearWorldFX();
        EnemyStatusFX.resetAudioTimers();
        PerkFX.clear();
        clearEffects();
        worldStateRegistry.clear();
        UIEventRingBuffer.clear();
        PopupQueue.clear();
        HudSystem.reset();
        StatusStore.setStatusFlags(0);

        if (session) {
            session.dispose();
        }

        state.enemies.bossSpawned = false;
    }
}
