import * as THREE from 'three';
import * as BufferGeometryUtils from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { SectorDef, SectorBuildContext, ChestType, SectorEvent, SectorEventState, SectorEventConstraint, BossID } from '../../game/session/SectorTypes';
import { GroundType } from '../../core/engine/EnvironmentalTypes';
import { t } from '../../utils/i18n';
import { SectorBuilder } from '../../core/world/SectorBuilder';
import { PathGenerator } from '../../core/world/generators/PathGenerator';
import { SoundID } from '../../utils/audio/AudioTypes';
import { VEGETATION_TYPE } from '../../content/environment';
import { VehicleID } from '../../entities/vehicles/VehicleTypes';
import { CAMERA_HEIGHT } from '../constants';
import { EnemyType, EnemyDeathState, NoiseType } from '../../entities/enemies/EnemyTypes';
import { FamilyMemberID } from '../constants';
import { PoiType, PoiID } from '../../content/pois';
import { ClueID } from '../../content/clues';
import { CollectibleID } from '../../content/collectibles';
import { TriggerType, TriggerActionType, TriggerStatus } from '../../types/TriggerTypes';
import { WeatherType } from '../../core/engine/EnvironmentalTypes';
import { MATERIALS } from '../../utils/assets';
import { ColliderType } from '../../core/world/CollisionResolution';
import { FXParticleType } from '../../types/FXTypes';
import { SectorEventID } from '../sector_events';
import { CutsceneCameraSystem } from '../../systems/CutsceneCameraSystem';
import { audioEngine } from '../../utils/audio/AudioEngine';
import { AudioSnapshot } from '../../utils/audio/AudioTypes';
import { HudStore } from '../../store/HudStore';
import { DiscoveryType } from '../../components/ui/hud/game/HudTypes';
import { DataResolver } from '../../core/data/DataResolver';

const LOCATIONS = {
    SPAWN: {
        PLAYER: { x: 0, z: 0, rot: Math.PI / 1.35 },
        //PLAYER: { x: 145, z: -70 },
        FAMILY: { x: 215, z: -25 },
        BOSS: { x: 192, z: -40 }
    },
    CINEMATIC: {
        OFFSET: { x: 15, y: 15, z: -10 },
        LOOK_AT: { x: 0, y: 2, z: 0 }
    },
    COLLECTIBLES: {
        // Placed in clear open ground south of buildings so both are immediately visible in the default camera angle
        C1: { x: 268, z: -158 },
        C2: { x: 204, z: -9 }
    },
    TRIGGERS: {
        FOREST_AMBIENT: { x: 20, z: -18 },
        POI_MAST: { x: 215, z: -25 },
        FOUND_ESMERALDA: { x: 215, z: -25 }
    },
    POIS: {
        FARM: { x: 150, z: -120 },
        EGG_FARM: { x: 275, z: -175 },
        BARN: { x: 318, z: -136 },
        MAST: { x: 215, z: -25 },
    },
    PATHS: {
        FOREST_TRAIL: [
            new THREE.Vector3(-17, 0, 31),
            new THREE.Vector3(-14, 0, 21),
            new THREE.Vector3(0, 0, 0),
            new THREE.Vector3(40, 0, -30),
            new THREE.Vector3(80, 0, -10),
            new THREE.Vector3(120, 0, -50),
            new THREE.Vector3(125, 0, -79),
        ],
        HAGLAREDSVAGEN: [
            new THREE.Vector3(64, 0, -83),
            new THREE.Vector3(140, 0, -83),
            new THREE.Vector3(180, 0, -120),
            new THREE.Vector3(250, 0, -150),
            new THREE.Vector3(320, 0, -120),
            new THREE.Vector3(400, 0, -80),
        ],
        ROAD_TO_MAST: [
            new THREE.Vector3(300, 0, -130),
            new THREE.Vector3(289, 0, -92),
            new THREE.Vector3(245, 0, -75),
            new THREE.Vector3(220, 0, -71),
            new THREE.Vector3(216, 0, -54),
        ],
        FARM_PATH: [
            new THREE.Vector3(159, 0, -142),
            new THREE.Vector3(176, 0, -166),
            new THREE.Vector3(212, 0, -190),
            new THREE.Vector3(255, 0, -183),
        ]
    }
} as const;

// ─── Zero-GC Scratchpads ──────────────────────────────────────────────────────
const _vS2 = new THREE.Vector3();

// Camera cutscene scratch variables (Zero-GC)
const _tempV1 = new THREE.Vector3();
const _tempV2 = new THREE.Vector3();
const _ambushPos = new THREE.Vector3();

// Ambush horde west of the lake: 15 Walkers + 5 Runners rushing the player to drive them north toward the POI path
const fieldAmbushEvent: SectorEvent = {
    id: 's2_lake_field_ambush',
    onStart: (_ctx, eventState) => {
        eventState.b1 = false;
    },
    onUpdate: (ctx, eventState) => {
        if (eventState.b1) return SectorEventConstraint.NONE;
        const { playerPos } = ctx;
        // Trigger when player crosses into the open fields west of the lake (x: 155..232, z: -150..-88)
        if (playerPos.x > 155 && playerPos.x < 232 && playerPos.z > -150 && playerPos.z < -88) {
            eventState.b1 = true;
            // Spawn 15 Walkers + 5 Runners along the southern/western edge of the field west of the lake,
            // pushing the player northward toward FARM_PATH between the POIs
            for (let i = 0; i < 15; i++) {
                const spreadX = 185 + (i % 5) * 9 + (Math.random() - 0.5) * 4;
                const spreadZ = -102 - Math.floor(i / 5) * 7 + (Math.random() - 0.5) * 3;
                _ambushPos.set(spreadX, 0, spreadZ);
                ctx.spawnZombie(EnemyType.WALKER, _ambushPos);
            }
            for (let i = 0; i < 5; i++) {
                const spreadX = 192 + i * 8 + (Math.random() - 0.5) * 3;
                const spreadZ = -114 + (Math.random() - 0.5) * 6;
                _ambushPos.set(spreadX, 0, spreadZ);
                ctx.spawnZombie(EnemyType.RUNNER, _ambushPos);
            }
            // Pull the entire ambush horde directly toward the player immediately
            const detection = ctx.engine.systems.enemyDetection;
            if (detection && typeof (detection as any).registerNoise === 'function') {
                (detection as any).registerNoise(playerPos, NoiseType.GUNSHOT, 85);
            }
        }
        return SectorEventConstraint.NONE;
    },
    onPlayerRespawn: (_ctx, _state, _engine, eventState) => {
        eventState.b1 = false;
    }
};

// Helper: Build a merged low-poly dry-stone wall (stenmur) along a polyline with physical colliders
function createStoneWall(ctx: SectorBuildContext, points: THREE.Vector3[], wallHeight = 1.25, wallThickness = 0.85) {
    if (!points || points.length < 2) return;
    const geos: THREE.BufferGeometry[] = [];
    const _a = new THREE.Vector3();
    const _b = new THREE.Vector3();
    const _mid = new THREE.Vector3();
    const _dir = new THREE.Vector3();

    for (let i = 0; i < points.length - 1; i++) {
        _a.copy(points[i]);
        _b.copy(points[i + 1]);
        _dir.subVectors(_b, _a);
        const segLen = _dir.length();
        if (segLen < 0.5) continue;

        const angle = Math.atan2(_dir.x, _dir.z);
        const stonesCount = Math.max(1, Math.round(segLen / 1.15));
        const step = segLen / stonesCount;

        for (let s = 0; s < stonesCount; s++) {
            const tFrac = (s + 0.5) / stonesCount;
            const sx = THREE.MathUtils.lerp(_a.x, _b.x, tFrac);
            const sz = THREE.MathUtils.lerp(_a.z, _b.z, tFrac);
            const hVar = wallHeight * (0.85 + Math.sin(i * 7 + s * 3.1) * 0.15);
            const wVar = wallThickness * (0.9 + Math.cos(i * 5 + s * 2.3) * 0.12);

            const baseGeo = new THREE.BoxGeometry(wVar, hVar, step * 1.05);
            baseGeo.rotateY(angle + Math.sin(s * 4.7) * 0.04);
            baseGeo.translate(sx, hVar * 0.5, sz);
            geos.push(baseGeo);

            // Top coping stone for authentic Swedish stenmur silhouette
            const capGeo = new THREE.DodecahedronGeometry(wVar * 0.42, 0);
            capGeo.scale(1.0, 0.55, 1.3);
            capGeo.rotateY(angle + (s % 2 === 0 ? 0.2 : -0.2));
            capGeo.translate(sx, hVar + 0.1, sz);
            geos.push(capGeo);
        }

        // Solid collider for this wall segment
        _mid.addVectors(_a, _b).multiplyScalar(0.5);
        const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), angle);
        SectorBuilder.addObstacle(ctx, {
            position: new THREE.Vector3(_mid.x, wallHeight * 0.5, _mid.z),
            quaternion: q,
            collider: {
                type: ColliderType.BOX,
                size: new THREE.Vector3(wallThickness + 0.2, wallHeight + 0.6, segLen + 0.2)
            }
        });
    }

    if (geos.length > 0) {
        const normalized = geos.map(g => (g.index ? g.toNonIndexed() : g));
        const merged = BufferGeometryUtils.mergeGeometries(normalized, false);
        const wallMesh = new THREE.Mesh(merged, MATERIALS.stone);
        wallMesh.castShadow = true;
        wallMesh.receiveShadow = true;
        wallMesh.matrixAutoUpdate = false;
        wallMesh.updateMatrix();
        ctx.scene.add(wallMesh);
    }
}

const KEYS = {
    mastEventState: 'state',
    mastEventTimer: 'timer',
} as const;

const esmeraldaMissionEvent: SectorEvent = {
    id: 'esmeralda_mission',
    onStart: (ctx, eventState) => {
        eventState[KEYS.mastEventState] = 0;
        eventState[KEYS.mastEventTimer] = 0;

        // Make gate immune initially
        const gate = ctx.sectorState.gateObstacle;
        if (gate) {
            gate.durability = undefined;
        }

        const enemyWaveSystem = ctx.engine.systems.enemyWave;
        if (enemyWaveSystem) {
            const mastPos = LOCATIONS.POIS.MAST;
            const spawns: Array<{ type: EnemyType; pos: { x: number; z: number } }> = [];
            const mastZombieTypes = [
                EnemyType.WALKER, EnemyType.WALKER, EnemyType.WALKER, EnemyType.WALKER, EnemyType.WALKER,
                EnemyType.WALKER, EnemyType.WALKER, EnemyType.WALKER, EnemyType.WALKER, EnemyType.WALKER,
                EnemyType.RUNNER, EnemyType.RUNNER, EnemyType.RUNNER, EnemyType.RUNNER, EnemyType.RUNNER,
                EnemyType.RUNNER, EnemyType.RUNNER, EnemyType.RUNNER,
                EnemyType.TANK, EnemyType.TANK
            ];
            for (let i = 0; i < mastZombieTypes.length; i++) {
                const angle = (i / mastZombieTypes.length) * Math.PI * 2;
                const radius = 8 + Math.random() * 18;
                const offX = Math.cos(angle) * radius;
                const offZ = Math.sin(angle) * radius;
                spawns.push({
                    type: mastZombieTypes[i],
                    pos: { x: mastPos.x + offX, z: mastPos.z + offZ }
                });
            }
            (ctx.sectorState as any).waveSpawns = spawns;

            enemyWaveSystem.startWaveChain([{
                name: 'Sector 2 Mast Compound',
                disabled: true,
                spawns: spawns,
                attractorPos: { x: mastPos.x, z: mastPos.z }
            }], {
                onWaveComplete: () => {
                    ctx.sectorState.waveActive = false;
                    ctx.sectorState.waveCompleted = true;
                    if ((eventState[KEYS.mastEventState] || 0) < 5) {
                        eventState[KEYS.mastEventState] = 5;
                        eventState[KEYS.mastEventTimer] = ctx.simTime;
                    }
                    if (ctx.setBubble) {
                        ctx.setBubble(ctx.t('sector_events.2.2.reaction'), 3000);
                    }
                }
            });
        }
    },
    onUpdate: (ctx, eventState) => {
        const { delta, simTime, renderTime, playerPos, gameState, engine } = ctx;
        const triggerSystem = engine.systems.triggerSystem;
        const sectorState = gameState.sectorState;
        let mask = SectorEventConstraint.NONE;

        if (!eventState[KEYS.mastEventState]) eventState[KEYS.mastEventState] = 0;
        const mes = eventState[KEYS.mastEventState];
        const mesTimer = eventState[KEYS.mastEventTimer] || 0;
        const mesElapsed = simTime - mesTimer;

        const mastX = LOCATIONS.POIS.MAST.x;
        const mastZ = LOCATIONS.POIS.MAST.z;
        const mastPos = LOCATIONS.POIS.MAST;

        const scene = ctx.scene;

        if (mes === 0) {
            // Step 1: Reaching the mast launches the global POI Discovery showcase (shoulder shot -> 68m tower climb -> crown orbit),
            // then seamlessly hands off to Loke's Dialogue Part 1!
            const playerDist = _tempV1.set(playerPos.x, 0, playerPos.z).distanceTo(_tempV2.set(mastPos.x, 0, mastPos.z));
            if (playerDist < 40) {
                eventState[KEYS.mastEventState] = 2;
                eventState[KEYS.mastEventTimer] = simTime;

                const session = (ctx as any).session || (ctx.ctx as any)?.session;
                if (ctx.handleDiscovery) {
                    (ctx.handleDiscovery as any)(DiscoveryType.POI, PoiID.S2_MAST, 'ui.discovered_poi', DataResolver.getPoiName(PoiID.S2_MAST));
                }

                const startLokeDialogue = () => {
                    audioEngine.setSnapshot(AudioSnapshot.GAMEPLAY, 0.3);
                    HudStore.setHudVisible(true);
                    if (ctx.startCinematic) {
                        const loke = scene?.children.find(
                            (c: any) => (c.userData.isFamilyMember || c.userData.type === 'family') && c.userData.name === 'Loke'
                        );
                        ctx.startCinematic(loke || null, 2, 0); // Sector 2, Dialogue 0 (Part 1)
                    }
                    eventState[KEYS.mastEventState] = 2.5;
                    eventState[KEYS.mastEventTimer] = ctx.simTime;
                };

                const startedPoi = session
                    ? CutsceneCameraSystem.startPoi(session, PoiID.S2_MAST, { x: mastPos.x, y: 0, z: mastPos.z }, startLokeDialogue)
                    : false;

                if (startedPoi) {
                    HudStore.setHudVisible(false);
                    audioEngine.setSnapshot(AudioSnapshot.CUTSCENE, 0.35);
                    audioEngine.playSound(SoundID.UI_CHIME, 0.55);
                } else {
                    startLokeDialogue();
                }
            }
        }
        else if (mes === 2) {
            // Waiting for CutsceneCameraSystem (Mast flyover) to finish and call startLokeDialogue()
            if (!CutsceneCameraSystem.poiActive && mesElapsed > 800) {
                if (ctx.startCinematic) {
                    const loke = scene?.children.find(
                        (c: any) => (c.userData.isFamilyMember || c.userData.type === 'family') && c.userData.name === 'Loke'
                    );
                    ctx.startCinematic(loke || null, 2, 0);
                }
                eventState[KEYS.mastEventState] = 2.5;
                eventState[KEYS.mastEventTimer] = simTime;
            }
        }
        else if (mes === 2.5) {
            // Step 4: Wait for Dialogue Part 1 to finish. Then player can destroy the gate.
            if (!gameState.ui.cinematicActive) {
                const gate = sectorState.gateObstacle;
                if (gate) {
                    gate.durability = 120; // Now gate can take damage
                }
                eventState[KEYS.mastEventState] = 3;
                eventState[KEYS.mastEventTimer] = simTime;
            }
        }
        else if (mes === 3) {
            // Wait for the gate to be destroyed
            const gate = sectorState.gateObstacle;
            if (!gate || gate.isMutated || gate.durability <= 0) {
                // Gate is destroyed, ensure wave is marked active until onWaveComplete fires
                if (!sectorState.waveCompleted) {
                    sectorState.waveActive = true;
                }
                eventState[KEYS.mastEventState] = 4;
                eventState[KEYS.mastEventTimer] = simTime;
            }
        }
        else if (mes === 4) {
            // Wait for the ZombieWave to be defeated (onWaveComplete sets waveCompleted = true & mes = 5)
            const waveSystem = engine.systems.enemyWave;
            if (sectorState.waveCompleted || (waveSystem && typeof (waveSystem as any).isChainComplete === 'function' && (waveSystem as any).isChainComplete())) {
                eventState[KEYS.mastEventState] = 5;
                eventState[KEYS.mastEventTimer] = simTime;
            }
        }
        else if (mes === 5) {
            // Step 5: Esmeralda walks out of the building
            if (mesElapsed > 1000 && scene) {
                if (!sectorState.esmeraldaMesh) {
                    sectorState.esmeraldaMesh = scene.children.find(
                        (c: any) => (c.userData.isFamilyMember || c.userData.type === 'family') && c.userData.name === 'Esmeralda'
                    );
                }
                const esmeralda = sectorState.esmeraldaMesh as any;

                if (esmeralda) {
                    if (!sectorState.esmeraldaWalkTarget) {
                        _vS2.set(mastX, 0, mastZ + 20);
                        sectorState.esmeraldaWalkTarget = _vS2.clone();
                    }

                    esmeralda.position.lerp(sectorState.esmeraldaWalkTarget, 0.04);

                    // Camera override to follow Esmeralda walking out
                    if (ctx.setCameraOverride) {
                        ctx.setCameraOverride({
                            active: true,
                            targetPos: new THREE.Vector3(esmeralda.position.x - 8, esmeralda.position.y + 12, esmeralda.position.z + 18),
                            lookAtPos: esmeralda.position.clone(),
                            endTime: renderTime + 100
                        });
                    }

                    if (esmeralda.position.distanceTo(sectorState.esmeraldaWalkTarget) < 2.0) {
                        eventState[KEYS.mastEventState] = 55;
                        eventState[KEYS.mastEventTimer] = simTime;

                        if (ctx.setCameraOverride) {
                            ctx.setCameraOverride(null);
                        }
                    }
                } else {
                    eventState[KEYS.mastEventState] = 55;
                    eventState[KEYS.mastEventTimer] = simTime;
                }
            }
        }
        else if (mes === 55) {
            // Step 6: Wait for player to reach Esmeralda
            if (scene) {
                const esmeralda = sectorState.esmeraldaMesh || scene.children.find(
                    (c: any) => (c.userData.isFamilyMember || c.userData.type === 'family') && c.userData.name === 'Esmeralda'
                );
                if (esmeralda) {
                    const dist = playerPos.distanceTo(esmeralda.position);
                    if (dist < 6.0) {
                        eventState[KEYS.mastEventState] = 6;
                        eventState[KEYS.mastEventTimer] = simTime;
                        sectorState.esmeraldaDialogueStarted = true;

                        // Start 2nd part of dialogue (Sector 2, Dialogue ID 1)
                        if (ctx.startCinematic) {
                            ctx.startCinematic(esmeralda, 2, 1); // Sector 2, Dialogue 1 (Part 2)
                        }
                    }
                }
            }
        }
        else if (mes === 6) {
            // Step 7: Dialogue part 2 finishes, Esmeralda starts following, then boss spawns.
            // Wait at least 500ms so startCinematic has activated before checking !cinematicActive.
            const flagFired = sectorState.pendingTrigger === 'ESMERALDA_DIALOGUE_DONE';
            if (flagFired) {
                sectorState.pendingTrigger = null;
                sectorState.esmeraldaFlagReceived = true;
            }
            if ((mesElapsed > 500 && !gameState.ui.cinematicActive) || (sectorState.esmeraldaFlagReceived && !gameState.ui.cinematicActive)) {
                eventState[KEYS.mastEventState] = 7;
                eventState[KEYS.mastEventTimer] = simTime;
            }
        }
        else if (mes === 7) {
            // Step 8: Boss spawns (Frekvensen)
            if (!sectorState.bossSpawned && !gameState.enemies?.bossSpawned) {
                sectorState.bossSpawned = true;
                ctx.onAction({
                    type: TriggerActionType.SPAWN_BOSS,
                    payload: { bossId: BossID.SECTOR_2, pos: LOCATIONS.SPAWN.BOSS }
                });
            }
        }

        // Apply cinematic active constraint flags
        if (mes === 1 || mes === 2 || mes === 6 || gameState.ui.cinematicActive) {
            mask |= SectorEventConstraint.DISABLE_INPUT | SectorEventConstraint.DISABLE_TELEPORT | SectorEventConstraint.HIDE_HUD;
        }

        return mask;
    },
    onPlayerRespawn: (ctx, state, engine, eventState) => {
        // If checkpoint is active for Esmeralda, player respawns at boss (gate is already destroyed)
        const isBossCheckpoint = state.checkpoint && state.checkpoint.active && state.checkpoint.familyMemberId === FamilyMemberID.ESMERALDA;
        if (isBossCheckpoint) {
            eventState[KEYS.mastEventState] = 7;
            eventState[KEYS.mastEventTimer] = engine.simTime;
            // The main GameSessionSetup.ts clears state.enemies.bossSpawned, so we match it here
            state.sectorState.bossSpawned = false; 
            return;
        }

        // Otherwise reset everything back to start
        eventState[KEYS.mastEventState] = 0;
        eventState[KEYS.mastEventTimer] = 0;
        state.sectorState.waveActive = false;
        state.sectorState.waveCompleted = false;
        state.sectorState.waveDisabled = false;
        state.sectorState.esmeraldaWalkTarget = null;
        state.sectorState.esmeraldaFlagReceived = false;
        state.sectorState.bossSpawned = false;

        const gate = state.sectorState.gateObstacle;
        if (gate) {
            gate.durability = undefined; // starts immune again
            if (gate.isMutated) {
                gate.isMutated = false;
                if (gate.mesh) gate.mesh.visible = true;
                const streamer = engine.systems.worldStreamer;
                if (streamer) {
                    streamer.registerObstacle(gate);
                }
            }
        }

        const enemyWaveSystem = engine.systems.enemyWave;
        if (enemyWaveSystem) {
            enemyWaveSystem.reset();
            const spawns = state.sectorState.waveSpawns;
            if (spawns) {
                const mastPos = LOCATIONS.POIS.MAST;
                enemyWaveSystem.startWaveChain([{
                    name: 'Sector 2 Mast Compound',
                    disabled: true,
                    spawns: spawns,
                    attractorPos: { x: mastPos.x, z: mastPos.z }
                }], {
                    onWaveComplete: () => {
                        eventState[KEYS.mastEventState] = 5;
                        eventState[KEYS.mastEventTimer] = engine.simTime;
                    }
                });
            }
        }
    }
};

export const Sector2: SectorDef = {
    id: 2,
    environment: {
        bgColor: 0x051015,
        fog: {
            density: 200,
            color: 0x020208,
            height: 10
        },
        groundColor: 0x112211,
        ambient: 0.5,
        fov: 50,
        sky: {
            time: 0.2,
            atmosphereColor: 0x051015,
            hemi: {
                skyColor: 0x1a2e3a,   // Cool rain-cloud teal — overcast night sky fill
                groundColor: 0x1a1a12, // Muted wet earth tone
                intensity: 0.6
            },
            celestial: {
                radius: 22,
                color: 0xffffff,
                position: { x: 160, y: 220, z: -260 }
            },
            light: {
                visible: true,
                color: 0x88ffaa,
                intensity: 0.6,
                castShadow: true
            }
        },
        cameraOffsetZ: 40,
        cameraHeight: CAMERA_HEIGHT,
        weather: {
            type: WeatherType.RAIN,
            particles: 3000
        },
        wind: {
            strengthMin: 0.5,
            strengthMax: 1.0,
            //direction: { x: 1, z: 1 },
            angleVariance: Math.PI / 4
        }
    },

    // Set to SNOW as requested for clear visual debugging
    ground: GroundType.SNOW,
    ambientLoop: SoundID.AMBIENT_CAVE,

    playerSpawn: LOCATIONS.SPAWN.PLAYER,
    bossSpawn: LOCATIONS.SPAWN.BOSS,

    collectibles: [
        { id: CollectibleID.S2_COLLECTIBLE_1, x: LOCATIONS.COLLECTIBLES.C1.x, z: LOCATIONS.COLLECTIBLES.C1.z },
        { id: CollectibleID.S2_COLLECTIBLE_2, x: LOCATIONS.COLLECTIBLES.C2.x, z: LOCATIONS.COLLECTIBLES.C2.z }
    ],

    setupProps: async (ctx: SectorBuildContext) => {
        const { scene } = ctx;

        let startTime = performance.now();
        const yieldIfBudgetExceeded = async () => {
            if (performance.now() - startTime > 12) {
                if (ctx.yield) await ctx.yield();
                startTime = performance.now();
            }
        };

        // --- 1. PATHS AND SPLINES ---
        const trailCurve = await PathGenerator.createDirtPath(ctx, [...LOCATIONS.PATHS.FOREST_TRAIL], 3);
        await yieldIfBudgetExceeded();
        const hagCurve = await PathGenerator.createGravelRoad(ctx, [...LOCATIONS.PATHS.HAGLAREDSVAGEN], 6);
        await yieldIfBudgetExceeded();
        await PathGenerator.createGravelRoad(ctx, [...LOCATIONS.PATHS.ROAD_TO_MAST], 6);
        await yieldIfBudgetExceeded();

        // Rocks around the mast
        SectorBuilder.spawnRock(ctx, 223, -93, 20, 15);
        SectorBuilder.spawnRock(ctx, 224, -90, 15, 25);
        SectorBuilder.spawnRock(ctx, 211, -80, 22, 10);
        SectorBuilder.spawnRock(ctx, 203, -62, 11, 18);
        SectorBuilder.spawnRock(ctx, 233, -64, 10, 8);
        SectorBuilder.spawnRock(ctx, 233, -64, 10, 8);

        // Farm path bending SOUTH
        const farmCurve = await PathGenerator.createDirtPath(ctx, [...LOCATIONS.PATHS.FARM_PATH], 3);
        await yieldIfBudgetExceeded();

        const gravelGeo = new THREE.CylinderGeometry(25, 25, 0.1, 16);
        const gravelMat = new THREE.MeshStandardMaterial({ color: 0x4a4a4a, roughness: 1.0 });

        const farmGravel = new THREE.Mesh(gravelGeo, gravelMat);
        farmGravel.position.set(LOCATIONS.POIS.FARM.x, 0.02, LOCATIONS.POIS.FARM.z);
        farmGravel.receiveShadow = true;
        scene.add(farmGravel);

        const fhGravel = new THREE.Mesh(gravelGeo, gravelMat);
        fhGravel.position.set(LOCATIONS.POIS.EGG_FARM.x, 0.02, LOCATIONS.POIS.EGG_FARM.z);
        fhGravel.receiveShadow = true;
        scene.add(fhGravel);

        const barnGravel = new THREE.Mesh(gravelGeo, gravelMat);
        barnGravel.position.set(LOCATIONS.POIS.BARN.x, 0.02, LOCATIONS.POIS.BARN.z);
        barnGravel.receiveShadow = true;
        scene.add(barnGravel);

        await SectorBuilder.spawnChest(ctx, LOCATIONS.SPAWN.BOSS.x, LOCATIONS.SPAWN.BOSS.z, ChestType.BIG);
        await yieldIfBudgetExceeded();

        // --- 2. BUILDINGS & PROPS ---
        // POI 1 - Farm (Front facing Southeast: rotY = Math.PI / 4)
        await SectorBuilder.spawnPoi(ctx, PoiType.FARM, LOCATIONS.POIS.FARM.x, LOCATIONS.POIS.FARM.z, Math.PI / 4);
        await yieldIfBudgetExceeded();

        await SectorBuilder.spawnDeadBody(ctx, LOCATIONS.POIS.FARM.x + 5, LOCATIONS.POIS.FARM.z + 5, EnemyType.WALKER, Math.random() * Math.PI);
        await SectorBuilder.spawnDeadBody(ctx, LOCATIONS.POIS.FARM.x - 5, LOCATIONS.POIS.FARM.z + 10, EnemyType.RUNNER, Math.random() * Math.PI);
        await SectorBuilder.spawnDeadBody(ctx, LOCATIONS.POIS.FARM.x + 10, LOCATIONS.POIS.FARM.z - 5, EnemyType.TANK, Math.random() * Math.PI);
        await SectorBuilder.spawnChest(ctx, LOCATIONS.POIS.FARM.x - 16, LOCATIONS.POIS.FARM.z - 6, ChestType.STANDARD);
        await yieldIfBudgetExceeded();

        await SectorBuilder.spawnHaybale(ctx, LOCATIONS.POIS.FARM.x + 15, LOCATIONS.POIS.FARM.z - 5, Math.random() * Math.PI, 1.2);
        await SectorBuilder.spawnHaybale(ctx, LOCATIONS.POIS.FARM.x + 18, LOCATIONS.POIS.FARM.z - 2, Math.random() * Math.PI, 1.1);
        await SectorBuilder.spawnHaybale(ctx, LOCATIONS.POIS.FARM.x + 4, LOCATIONS.POIS.FARM.z - 8, Math.random() * Math.PI, 1.0);
        await yieldIfBudgetExceeded();

        // Timber piles + timber truck relocated north of the stone wall (~170, -173), spread naturally
        await SectorBuilder.spawnTimberPile(ctx, 163, -171, 0.42, 1.2);
        await SectorBuilder.spawnTimberPile(ctx, 169, -178, -0.35, 1.05);
        await SectorBuilder.spawnTimberPile(ctx, 184, -172, 0.85, 1.1);
        await SectorBuilder.spawnDriveableVehicle(ctx, 177, -180, -Math.PI / 5, VehicleID.TIMBER_TRUCK, 0x334433);
        await yieldIfBudgetExceeded();

        // POI 2 - Egg farm (Rotated 180 degrees from previous 3*PI/4 -> -PI/4)
        await SectorBuilder.spawnPoi(ctx, PoiType.EGG_FARM, LOCATIONS.POIS.EGG_FARM.x, LOCATIONS.POIS.EGG_FARM.z, -Math.PI / 4);
        await SectorBuilder.spawnChest(ctx, LOCATIONS.POIS.EGG_FARM.x - 14, LOCATIONS.POIS.EGG_FARM.z + 12, ChestType.STANDARD);
        await SectorBuilder.spawnHaybale(ctx, LOCATIONS.POIS.EGG_FARM.x + 16, LOCATIONS.POIS.EGG_FARM.z - 8, 0.5, 1.1);
        await SectorBuilder.spawnBarrel(ctx, LOCATIONS.POIS.EGG_FARM.x + 12, LOCATIONS.POIS.EGG_FARM.z + 10, false);
        await SectorBuilder.spawnBarrel(ctx, LOCATIONS.POIS.EGG_FARM.x + 13.4, LOCATIONS.POIS.EGG_FARM.z + 10.6, false);
        await yieldIfBudgetExceeded();

        // POI 3 - Old Barn (Rotated 180 degrees -> -PI/4, shifted slightly further southeast)
        await SectorBuilder.spawnPoi(ctx, PoiType.BARN, LOCATIONS.POIS.BARN.x, LOCATIONS.POIS.BARN.z, -Math.PI / 4);
        await SectorBuilder.spawnDriveableVehicle(ctx, LOCATIONS.POIS.BARN.x - 16, LOCATIONS.POIS.BARN.z + 10, Math.PI * 0.75, VehicleID.TRACTOR);
        await SectorBuilder.spawnChest(ctx, LOCATIONS.POIS.BARN.x + 14, LOCATIONS.POIS.BARN.z + 8, ChestType.STANDARD);
        await SectorBuilder.spawnHaybale(ctx, LOCATIONS.POIS.BARN.x + 16, LOCATIONS.POIS.BARN.z - 6, 0.3, 1.25);
        await SectorBuilder.spawnHaybale(ctx, LOCATIONS.POIS.BARN.x + 18, LOCATIONS.POIS.BARN.z - 3, 1.1, 1.1);
        // Shootable explosive oil barrels strategically placed around the burning barn & tractor
        SectorBuilder.spawnBarrel(ctx, LOCATIONS.POIS.BARN.x - 11, LOCATIONS.POIS.BARN.z + 15, true);
        SectorBuilder.spawnBarrel(ctx, LOCATIONS.POIS.BARN.x - 9.4, LOCATIONS.POIS.BARN.z + 15.6, true);
        SectorBuilder.spawnBarrel(ctx, LOCATIONS.POIS.BARN.x - 20, LOCATIONS.POIS.BARN.z + 4, true);
        SectorBuilder.spawnBarrel(ctx, LOCATIONS.POIS.BARN.x + 6, LOCATIONS.POIS.BARN.z + 16, true);
        SectorBuilder.spawnBarrel(ctx, LOCATIONS.POIS.BARN.x + 14, LOCATIONS.POIS.BARN.z - 12, true);
        await yieldIfBudgetExceeded();

        // Abandoned House 1: North of Farmhouse (Birch Forest)
        const house1Coords = { x: 350, z: -130 };
        await SectorBuilder.spawnBuilding(ctx, house1Coords.x, house1Coords.z, 12, 5, 12, Math.PI / 4, 0x445544, false);
        await SectorBuilder.spawnDeadBody(ctx, house1Coords.x + 5, house1Coords.z + 5, 'HUMAN', Math.random() * Math.PI);
        await yieldIfBudgetExceeded();

        // Abandoned House 2: South near boundary
        const house2Coords = { x: 310, z: -90 };
        await SectorBuilder.spawnBuilding(ctx, house2Coords.x, house2Coords.z, 15, 6, 15, -Math.PI / 3, 0x333333, false);
        await SectorBuilder.spawnDeadBody(ctx, house2Coords.x - 5, house2Coords.z - 5, 'HUMAN', Math.random() * Math.PI);
        await yieldIfBudgetExceeded();

        // --- 3. SPLINE-BASED PROCEDURAL VEGETATION ---
        const trailPts = trailCurve.getSpacedPoints(80);
        const hagPts = hagCurve.getSpacedPoints(120);
        const farmPathPts = farmCurve.getSpacedPoints(60);

        // --- 4.3 Forest ---
        const forestOffset = 7;
        const forestDepth = 35;

        // Strict filters: x < 115 stops before crossroads. z > -75 prevents bleeding onto Haglaredsvägen (z:-83).
        const filterTrailNorth = (points: THREE.Vector3[]) => points.filter(p => p.x < 115 && p.z > -75);
        const sprucePolyNorth = [
            ...filterTrailNorth(PathGenerator.getOffsetPoints(trailPts, -forestOffset)),
            ...filterTrailNorth(PathGenerator.getOffsetPoints(trailPts, -(forestOffset + forestDepth))).reverse()
        ];
        for (let i = 0; i < sprucePolyNorth.length; i++) sprucePolyNorth[i].y = 0;
        await SectorBuilder.fillVegetation(ctx, [VEGETATION_TYPE.SPRUCE, VEGETATION_TYPE.PINE], sprucePolyNorth, 12);
        await yieldIfBudgetExceeded();

        // Dead trees
        const filterTrailSouth = (points: THREE.Vector3[]) => points.filter(p => p.x < 115);
        const deadTreePoly = [
            ...filterTrailSouth(PathGenerator.getOffsetPoints(trailPts, forestOffset)),
            ...filterTrailSouth(PathGenerator.getOffsetPoints(trailPts, forestOffset + forestDepth)).reverse()
        ];
        for (let i = 0; i < deadTreePoly.length; i++) deadTreePoly[i].y = 0;
        await SectorBuilder.fillVegetation(ctx, [VEGETATION_TYPE.DEAD_TREE], deadTreePoly, 12);
        await yieldIfBudgetExceeded();

        // --- 4.4 Wheat Fields ---
        const wheatOffset = 7;
        const wheatDepth = 35;

        const wheatField1 = [
            new THREE.Vector3(112, 0, -86),
            new THREE.Vector3(112, 0, -120),
            new THREE.Vector3(77, 0, -120),
            new THREE.Vector3(77, 0, -88),
        ]
        await SectorBuilder.fillVegetation(ctx, VEGETATION_TYPE.WHEAT, wheatField1, 0.4);
        await yieldIfBudgetExceeded();
        await SectorBuilder.createScarecrow(ctx, 100, -100);
        await yieldIfBudgetExceeded();

        const filterWheat2 = (points: THREE.Vector3[]) => points.filter(p => p.x > 170 && p.x < 240);
        const wheatPoly2 = [
            ...filterWheat2(PathGenerator.getOffsetPoints(hagPts, wheatOffset)),
            ...filterWheat2(PathGenerator.getOffsetPoints(hagPts, wheatOffset + wheatDepth)).reverse()
        ];
        for (let i = 0; i < wheatPoly2.length; i++) wheatPoly2[i].y = 0;
        await SectorBuilder.fillVegetation(ctx, VEGETATION_TYPE.WHEAT, wheatPoly2, 0.4);
        await yieldIfBudgetExceeded();
        await SectorBuilder.createScarecrow(ctx, 205, -135);
        await yieldIfBudgetExceeded();

        // 4.7 Flowers (Nested dynamically between Farm Path and Haglaredsvägen)
        const filterFlowersFarm = (points: THREE.Vector3[]) => points.filter(p => p.x > 160 && p.x < 250);
        const filterFlowersHag = (points: THREE.Vector3[]) => points.filter(p => p.x > 160 && p.x < 250);

        const flowerPoly = [
            ...filterFlowersFarm(PathGenerator.getOffsetPoints(farmPathPts, 4)),       // Outer south boundary of farm path
            ...filterFlowersHag(PathGenerator.getOffsetPoints(hagPts, -4)).reverse()   // Inner north boundary of Haglaredsvägen
        ];
        for (let i = 0; i < flowerPoly.length; i++) flowerPoly[i].y = 0;
        await SectorBuilder.fillVegetation(ctx, VEGETATION_TYPE.FLOWER, flowerPoly, 0.9);
        await yieldIfBudgetExceeded();

        // 4.8 Sunflowers (Strictly SOUTH of Haglaredsvägen, East of Mast Road)
        const sunflowerPoly1 = [
            new THREE.Vector3(310, 0, -110),
            new THREE.Vector3(360, 0, -110),
            new THREE.Vector3(360, 0, -80),
            new THREE.Vector3(310, 0, -80)
        ];
        await SectorBuilder.fillVegetation(ctx, VEGETATION_TYPE.SUNFLOWER, sunflowerPoly1, 0.4);
        await yieldIfBudgetExceeded();

        const sunflowerPoly2 = [
            new THREE.Vector3(310, 0, -70),
            new THREE.Vector3(360, 0, -70),
            new THREE.Vector3(360, 0, -40),
            new THREE.Vector3(310, 0, -40)
        ];
        await SectorBuilder.fillVegetation(ctx, VEGETATION_TYPE.SUNFLOWER, sunflowerPoly2, 0.4);
        await yieldIfBudgetExceeded();

        // 4.4 Birch Forest — Full Northern Deciduous Boundary + Physical Boundary Colliders
        // Prevents the player from leaving the northern edge of the map while framing the valley naturally
        const northBirchWest = [
            new THREE.Vector3(50, 0, -265),
            new THREE.Vector3(215, 0, -265),
            new THREE.Vector3(215, 0, -214),
            new THREE.Vector3(145, 0, -206),
            new THREE.Vector3(80, 0, -180),
            new THREE.Vector3(50, 0, -180)
        ];
        await SectorBuilder.fillVegetation(ctx, [VEGETATION_TYPE.BIRCH, VEGETATION_TYPE.OAK], northBirchWest, 14);
        await yieldIfBudgetExceeded();

        const northBirchEast = [
            new THREE.Vector3(215, 0, -265),
            new THREE.Vector3(410, 0, -265),
            new THREE.Vector3(410, 0, -185),
            new THREE.Vector3(355, 0, -185),
            new THREE.Vector3(325, 0, -212),
            new THREE.Vector3(215, 0, -214)
        ];
        await SectorBuilder.fillVegetation(ctx, [VEGETATION_TYPE.BIRCH, VEGETATION_TYPE.OAK], northBirchEast, 14);
        await yieldIfBudgetExceeded();

        // Invisible solid northern map boundary colliders along the birch tree line
        const northBarrierSegments: Array<{ x: number; z: number; w: number; d: number }> = [
            { x: 135, z: -214, w: 170, d: 6 },
            { x: 315, z: -214, w: 195, d: 6 }
        ];
        for (let i = 0; i < northBarrierSegments.length; i++) {
            const b = northBarrierSegments[i];
            SectorBuilder.addObstacle(ctx, {
                position: new THREE.Vector3(b.x, 3, b.z),
                collider: { type: ColliderType.BOX, size: new THREE.Vector3(b.w, 8, b.d) }
            });
        }

        // 4.4b Natural non-overlapping fields around buildings (avoiding roads, buildings, and lake)
        // Wheat field northwest of Farm (between Farm & Northern Birch Forest)
        const farmNorthField = [
            new THREE.Vector3(85, 0, -172),
            new THREE.Vector3(145, 0, -196),
            new THREE.Vector3(156, 0, -162),
            new THREE.Vector3(122, 0, -142),
            new THREE.Vector3(85, 0, -135)
        ];
        await SectorBuilder.fillVegetation(ctx, VEGETATION_TYPE.WHEAT, farmNorthField, 0.45);
        await yieldIfBudgetExceeded();

        // Tall grass & meadow north of Egg Farm (clear of Egg Farm gravel pad & north birch forest)
        const eggFarmNorthMeadow = [
            new THREE.Vector3(222, 0, -210),
            new THREE.Vector3(315, 0, -210),
            new THREE.Vector3(315, 0, -198),
            new THREE.Vector3(222, 0, -196)
        ];
        await SectorBuilder.fillVegetation(ctx, VEGETATION_TYPE.GRASS, eggFarmNorthMeadow, 0.5);
        await yieldIfBudgetExceeded();

        // Golden wheat field east of the Burning Barn (clear of Barn & Abandoned House 1)
        const barnEastField = [
            new THREE.Vector3(334, 0, -178),
            new THREE.Vector3(388, 0, -178),
            new THREE.Vector3(388, 0, -148),
            new THREE.Vector3(334, 0, -148)
        ];
        await SectorBuilder.fillVegetation(ctx, VEGETATION_TYPE.WHEAT, barnEastField, 0.45);
        await SectorBuilder.createScarecrow(ctx, 360, -163);
        await yieldIfBudgetExceeded();

        // 4.4c Swedish dry-stone wall (stenmur) following the northern side of FARM_PATH (clear of road & buildings)
        const farmPathNorthWallPts = PathGenerator.getOffsetPoints(farmPathPts, -4.5)
            .filter(p => p.x > 164 && p.x < 252);
        // Sample every ~4 points for crisp, natural wall segments
        const wallControlPts: THREE.Vector3[] = [];
        for (let i = 0; i < farmPathNorthWallPts.length; i += 4) {
            wallControlPts.push(farmPathNorthWallPts[i]);
        }
        if (farmPathNorthWallPts.length > 0 && wallControlPts[wallControlPts.length - 1] !== farmPathNorthWallPts[farmPathNorthWallPts.length - 1]) {
            wallControlPts.push(farmPathNorthWallPts[farmPathNorthWallPts.length - 1]);
        }
        createStoneWall(ctx, wallControlPts, 1.25, 0.85);
        await yieldIfBudgetExceeded();

        // 4.5 Dead Trees (soth & east the mast)
        const deadForestPoly = [
            new THREE.Vector3(185, 0, 16),
            new THREE.Vector3(185, 0, 50),
            new THREE.Vector3(285, 0, 50),
            new THREE.Vector3(302, 0, -60),
            new THREE.Vector3(270, 0, -70),
            new THREE.Vector3(252, 0, -67),
            new THREE.Vector3(245, 0, -46),
            new THREE.Vector3(245, 0, 16),
        ];
        await SectorBuilder.fillVegetation(ctx, VEGETATION_TYPE.DEAD_TREE, deadForestPoly, 18);
        await yieldIfBudgetExceeded();

        // --- 4. LAKE & GRASS ---
        const lakeCoords = { x: 255, z: -117 };
        const lake = SectorBuilder.addLake(ctx, lakeCoords.x, lakeCoords.z, 25, 7.0);

        // Rock in the lake
        const rockInLake = SectorBuilder.spawnRock(ctx, lakeCoords.x - 20, lakeCoords.z + 10, 25, 25, 15);
        if (lake && rockInLake) lake.registerSplashSource(rockInLake);
        await yieldIfBudgetExceeded();

        // Boat
        const boatGroup = await SectorBuilder.spawnFloatableVehicle(ctx, lakeCoords.x - 12.5, lakeCoords.z, Math.random() * Math.PI);
        if (lake && boatGroup) {
            lake.registerFloatingProp(boatGroup);
            lake.registerSplashSource(boatGroup);
        }
        await yieldIfBudgetExceeded();

        // Scattered rocks/stones of varying sizes south of the lake (avoiding ROAD_TO_MAST)
        const southLakeRocks: Array<[number, number, number, number]> = [
            [236, -89, 2.2, 1.4],
            [243, -86, 3.6, 2.2],
            [248, -90, 1.5, 0.9],
            [254, -84, 4.2, 2.6],
            [259, -89, 1.8, 1.1],
            [264, -85, 2.9, 1.8],
            [270, -88, 3.8, 2.4],
            [276, -86, 1.6, 1.0],
            [280, -91, 2.4, 1.5],
            [250, -80, 1.4, 0.8],
            [261, -79, 2.5, 1.5],
            [268, -81, 1.9, 1.1],
            [274, -80, 3.1, 1.9],
            [240, -82, 1.7, 1.0],
            [266, -90, 1.3, 0.8],
            [256, -88, 2.0, 1.2],
        ];
        for (let i = 0; i < southLakeRocks.length; i++) {
            const [rx, rz, rScale, rHeight] = southLakeRocks[i];
            const st = SectorBuilder.spawnRock(ctx, rx, rz, rScale, rHeight);
            if (st) {
                st.position.y = -rHeight * 0.12;
                st.updateMatrix();
            }
        }
        await yieldIfBudgetExceeded();

        // Sparse Grass (Stretching from South/East of Lake down to the Mast)
        const sparseGrassPoly = [
            new THREE.Vector3(90, 0, 50),
            new THREE.Vector3(180, 0, 40),
            new THREE.Vector3(220, 0, 5),   // Approaching mast
            new THREE.Vector3(180, 0, -10),
            new THREE.Vector3(120, 0, 10)
        ];
        await SectorBuilder.fillVegetation(ctx, VEGETATION_TYPE.GRASS, sparseGrassPoly, 0.4);
        await yieldIfBudgetExceeded();

        // --- 5. MOUNTAIN BOUNDARY (Automatic dual-side colliders generated inside TerrainGenerator.createMountain) ---
        SectorBuilder.createMountain(ctx, [
            new THREE.Vector3(124, 0, 16),
            new THREE.Vector3(139, 0, -22),
            new THREE.Vector3(150, 0, -53),
            new THREE.Vector3(233, 0, -106)
        ], 10, 7);
        await yieldIfBudgetExceeded();

        // --- 6. THE MAST ---
        const mastPos = LOCATIONS.POIS.MAST;

        const asphalt = new THREE.Mesh(new THREE.PlaneGeometry(60, 60), new THREE.MeshStandardMaterial({ color: 0x222222 }));
        asphalt.rotation.x = -Math.PI / 2;
        asphalt.position.set(mastPos.x, 0.05, mastPos.z);
        asphalt.receiveShadow = true;
        scene.add(asphalt);

        await SectorBuilder.createFence(ctx, [
            new THREE.Vector3(mastPos.x - 30, 0, mastPos.z + 30),
            new THREE.Vector3(mastPos.x - 30, 0, mastPos.z - 30),
            new THREE.Vector3(mastPos.x - 5, 0, mastPos.z - 30)
        ], 'black', 2.5);
        await yieldIfBudgetExceeded();

        await SectorBuilder.createFence(ctx, [
            new THREE.Vector3(mastPos.x + 5, 0, mastPos.z - 30),
            new THREE.Vector3(mastPos.x + 30, 0, mastPos.z - 30),
            new THREE.Vector3(mastPos.x + 30, 0, mastPos.z + 30),
            new THREE.Vector3(mastPos.x - 30, 0, mastPos.z + 30)
        ], 'black', 2.5);
        await yieldIfBudgetExceeded();

        // --- 6.1 DESTROYABLE COMPOUND GATE ---
        const gateGroup = new THREE.Group();
        gateGroup.userData.isDestructible = true;
        gateGroup.userData.noBatch = true;
        gateGroup.position.set(mastPos.x, 0, mastPos.z - 30);

        const postGeo = new THREE.BoxGeometry(0.2, 2.5, 0.2);
        const postMat = MATERIALS.blackMetal || new THREE.MeshStandardMaterial({ color: 0x111111, metalness: 0.8 });
        const postLeft = new THREE.Mesh(postGeo, postMat);
        postLeft.position.set(-5, 1.25, 0);
        gateGroup.add(postLeft);

        const postRight = new THREE.Mesh(postGeo, postMat);
        postRight.position.set(5, 1.25, 0);
        gateGroup.add(postRight);

        const gateFrameGeo = new THREE.BoxGeometry(10, 0.15, 0.15);
        const frameTop = new THREE.Mesh(gateFrameGeo, postMat);
        frameTop.position.set(0, 2.3, 0);
        gateGroup.add(frameTop);

        const frameBottom = new THREE.Mesh(gateFrameGeo, postMat);
        frameBottom.position.set(0, 0.2, 0);
        gateGroup.add(frameBottom);

        const frameMiddle = new THREE.Mesh(gateFrameGeo, postMat);
        frameMiddle.position.set(0, 1.25, 0);
        gateGroup.add(frameMiddle);

        const barGeo = new THREE.CylinderGeometry(0.05, 0.05, 2.1, 8);
        for (let i = -4.5; i <= 4.5; i += 0.9) {
            const bar = new THREE.Mesh(barGeo, postMat);
            bar.position.set(i, 1.25, 0);
            gateGroup.add(bar);
        }
        scene.add(gateGroup);

        const gateObstacle = {
            mesh: gateGroup,
            position: gateGroup.position,
            collider: {
                type: ColliderType.BOX,
                size: new THREE.Vector3(10, 2.5, 1.0),
                center: new THREE.Vector3(0, 1.25, 0)
            },
            durability: undefined, // starts immune; set to 120 after camera flyover
            maxDurability: 120,
            excludedWeapons: [],
            onDestroyObject: (session: any, obstacle: any) => {
                const waveSystem = session.systems.enemyWave;
                if (waveSystem) {
                    waveSystem.enableActiveWave();
                }

                // Spawn debris particles / sparks / sounds when gate is destroyed
                if (session.systems.weaponFX) {
                    const pos = obstacle.position;
                    session.systems.weaponFX.spawnParticle(pos.x, 1.25, pos.z, FXParticleType.DEBRIS, 30);
                    session.systems.weaponFX.spawnParticle(pos.x, 1.25, pos.z, FXParticleType.SPARK, 20);
                }
            }
        };
        SectorBuilder.addObstacle(ctx, gateObstacle);
        (ctx.sectorState as any).gateObstacle = gateObstacle;
        await yieldIfBudgetExceeded();

        await SectorBuilder.spawnBuilding(ctx, mastPos.x, mastPos.z, 15, 5, 12, Math.PI / 2, 0x555555, false);
        await yieldIfBudgetExceeded();

        // The Mast
        const mastGroup = new THREE.Group();
        mastGroup.position.set(mastPos.x, 5, mastPos.z);

        const mast = await SectorBuilder.spawnPoi(ctx, PoiType.MAST, mastPos.x, mastPos.z, 0);
        mast.name = "POI_MAST";
        (ctx as any).mastLightHub = mast.getObjectByName("mastWarningLights") || null;
        await yieldIfBudgetExceeded();

        // Esmeralda - Inside the building, not following yet
        await SectorBuilder.spawnFamily(ctx, FamilyMemberID.ESMERALDA, LOCATIONS.SPAWN.FAMILY.x, LOCATIONS.SPAWN.FAMILY.z, Math.PI, { following: false, found: false, visible: true });
    },

    setupContent: async (ctx: SectorBuildContext) => {
        if (ctx.isWarmup) return; // Triggers produce no GPU state — skip during preloader ghost-render
        // Triggers:
        SectorBuilder.addTriggers(ctx, [
            // ESMERALDA CINEMATIC TRIGGER — starts INACTIVE.
            // Activated by onUpdate once all mast-area zombies are cleared.
            {
                id: FamilyMemberID.ESMERALDA,
                position: LOCATIONS.TRIGGERS.FOUND_ESMERALDA,
                familyId: FamilyMemberID.ESMERALDA,
                radius: 8,
                type: TriggerType.EVENT,
                content: '',
                statusFlags: TriggerStatus.ONCE, // Starts INACTIVE — activated after kill clear
                actions: [{ type: TriggerActionType.START_CINEMATIC, payload: { familyId: FamilyMemberID.ESMERALDA, sectorId: 2, dialogueId: 0 } }]
            },
            // MAST ZONE — player entering this activates the zombie kill event
            {
                id: SectorEventID.S2_MAST_ZONE_ENTER,
                position: LOCATIONS.TRIGGERS.POI_MAST,
                radius: 40,
                type: TriggerType.EVENT,
                content: "pois.2.0.reaction",
                statusFlags: TriggerStatus.ACTIVE | TriggerStatus.ONCE,
                actions: [] // Consumed in onUpdate via mastEventState
            },
            { id: ClueID.S2_FOREST_NOISE, position: LOCATIONS.TRIGGERS.FOREST_AMBIENT, radius: 8, type: TriggerType.CLUE, content: "clues.2.0.reaction", statusFlags: TriggerStatus.ACTIVE, actions: [{ type: TriggerActionType.GIVE_REWARD, payload: { xp: 50 } }] },
            /*
            {
                id: PoiID.S2_MAST,
                position: LOCATIONS.TRIGGERS.POI_MAST,
                radius: 50,
                type: TriggerType.POI,
                content: "pois.2.0.reaction",
                statusFlags: TriggerStatus.ACTIVE,
                actions: [
                    { type: TriggerActionType.GIVE_REWARD, payload: { xp: 500 } }
                ]
            },
            */
            { id: PoiID.S2_FARM, position: LOCATIONS.POIS.FARM, radius: 20, type: TriggerType.POI, content: "pois.2.2.reaction", statusFlags: TriggerStatus.ACTIVE, actions: [{ type: TriggerActionType.GIVE_REWARD, payload: { xp: 500 } }] },
            { id: ClueID.S2_TRACTOR, position: { x: LOCATIONS.POIS.BARN.x - 16, z: LOCATIONS.POIS.BARN.z + 10 }, radius: 10, type: TriggerType.CLUE, content: "clues.2.1.reaction", statusFlags: TriggerStatus.ACTIVE, actions: [{ type: TriggerActionType.GIVE_REWARD, payload: { xp: 50 } }] },
            { id: PoiID.S2_EGG_FARM, position: LOCATIONS.POIS.EGG_FARM, radius: 20, type: TriggerType.POI, content: "pois.2.1.reaction", statusFlags: TriggerStatus.ACTIVE, actions: [{ type: TriggerActionType.GIVE_REWARD, payload: { xp: 500 } }] },
            { id: PoiID.S2_BARN, position: LOCATIONS.POIS.BARN, radius: 20, type: TriggerType.POI, content: "pois.2.3.reaction", statusFlags: TriggerStatus.ACTIVE, actions: [{ type: TriggerActionType.GIVE_REWARD, payload: { xp: 500 } }] }
        ]);
    },

    setupZombies: async (ctx: SectorBuildContext) => {
        if (ctx.isWarmup || !ctx.spawnHorde) return; // No enemy spawning during preloader ghost-render

        const hordeSpots = [
            new THREE.Vector3(40, 0, -30),
            new THREE.Vector3(150, 0, -120),
            new THREE.Vector3(180, 0, -130),
            new THREE.Vector3(-250, 0, -50),
            new THREE.Vector3(300, 0, -100)
        ];

        for (let i = 0; i < hordeSpots.length; i++) {
            const count = 5 + Math.floor(ctx.rng() * 5);
            ctx.spawnHorde(count, undefined, hordeSpots[i]);
        }
    },

    onSectorUpdate: ({ delta, simTime, renderTime, playerPos, gameState, sectorState, ctx, ...events }) => {
        // --- SECTOR 2: ESMERALDA MISSION LOGIC ---
        // Rotating & strongly blinking mast warning beacon (every frame, Zero-GC)
        const mastLightHub = (ctx as any).mastLightHub;
        if (mastLightHub) {
            mastLightHub.rotation.y += delta * 2.8;
            const mastRoot = mastLightHub.parent;
            if (mastRoot?.userData?.pulsingBeaconMat) {
                const blink = Math.pow(0.5 + 0.5 * Math.sin(renderTime * 0.008), 3.0);
                mastRoot.userData.pulsingBeaconMat.emissiveIntensity = 0.6 + blink * 10.0;
                if (mastRoot.userData.pulsingBeamMat) {
                    mastRoot.userData.pulsingBeamMat.opacity = 0.1 + blink * 0.52;
                }
            }
        }
    },

    events: [esmeraldaMissionEvent, fieldAmbushEvent]
};
