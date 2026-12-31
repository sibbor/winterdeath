import * as THREE from 'three';
import { EnemyType, NoiseType } from '../../entities/enemies/EnemyTypes';
import { SectorDef, SectorBuildContext, ChestType, SectorID, SectorEvent, SectorEventState, SectorEventConstraint } from '../../game/session/SectorTypes';
import { SoundID, ToneType } from '../../utils/audio/AudioTypes';
import { MATERIALS, GEOMETRY } from '../../utils/assets';
import { SectorBuilder } from '../../core/world/SectorBuilder';
import { ColliderType } from '../../core/world/CollisionResolution';
import { InteractionType, InteractionSubType, InteractionShape } from '../../systems/ui/UIEventBridge';
import { PathGenerator } from '../../core/world/generators/PathGenerator';
import { ObjectGenerator } from '../../core/world/generators/ObjectGenerator';
import { PoiGenerator } from '../../core/world/generators/PoiGenerator';
import { ResidentialGenerator } from '../../core/world/generators/ResidentialGenerator';
import { VehicleGenerator } from '../../core/world/generators/VehicleGenerator';
import { GeneratorUtils } from '../../core/world/generators/GeneratorUtils';
import { CAMERA_HEIGHT } from '../constants';
import { VehicleID } from '../../entities/vehicles/VehicleTypes';
import { FamilyMemberID } from '../constants';
import { MaterialType, VEGETATION_TYPE } from '../../content/environment';
import { WeatherType, GroundType } from '../../core/engine/EnvironmentalTypes';
import { FXParticleType } from '../../types/FXTypes';
import { PoiType, PoiID } from '../../content/pois';
import { ClueID } from '../../content/clues';
import { SectorEventID } from '../../content/sector_events';
import { CollectibleID } from '../../content/collectibles';
import { TriggerType, TriggerActionType, TriggerStatus } from '../../types/TriggerTypes';
import { EnemyWaveSystem, EnemyWaveConfig } from '../../systems/EnemyWaveSystem';

const LOCATIONS = {
    SPAWN: {
        PLAYER: { x: -21, z: 15, rot: Math.PI / 4 },
        FAMILY: { x: 153, z: 404 },
        BOSS: { x: 174, z: 380 }
    },
    CINEMATIC: {
        OFFSET: { x: 15, y: 12, z: 15 },
        LOOK_AT: { x: 0, y: 1.5, z: 0 }
    },
    VEHICLES: {
        POLICE_CAR: { x: -23, z: -1, rotation: 0.95 }, // Front angled diagonally toward the house
        FAMILY_CAR: { x: -12, z: 5 },
    },
    BUILDINGS: {
        HOME: { x: 0, z: 0 },
        KINDGARTEN: { x: 150, z: 20 },
    },
    POIS: {
        SMU: { x: 150, z: 110 },
        CHURCH: { x: 165, z: 240 },
        CAFE: { x: 110, z: 250 },
        GROCERY: { x: 170, z: 300 },
        GYM: { x: 105, z: 295 },
        PIZZERIA: { x: 232, z: 250 },
        TRAIN_YARD: { x: 150, z: 400 },
    },
    COLLECTIBLES: {
        C1: { x: 174, z: 94 },
        C2: { x: 142, z: 298 }
    },
    TRIGGERS: {
        START_TRACKS: { x: 6, z: 30 },
        CHAOS_HERE: { x: 196, z: 160 },
        BLOOD_STAINS: { x: 34, z: 47 },
        STILL_TRACKING: { x: 87, z: 60 },
        TOWN_CENTER: { x: 145, z: 260 },
        BUS: { x: 138, z: 329, y: 2 },
        TUNNEL: { x: 138, z: 344 }
    },
    OVERPASS: [
        new THREE.Vector3(264, 5, 345),
        new THREE.Vector3(135, 5, 345),
        new THREE.Vector3(84, 5, 350),
        new THREE.Vector3(20, 5, 364)
    ]
} as const;

// --- PHYSICS SCRATCHPADS (Zero-GC) ---
const _activeMeshesScratch: THREE.InstancedMesh[] = new Array(16);
let _activeMeshCount = 0;

const EXPLODING_BUS_ID = 'tunnel_bus';
const EXPLODING_BUS_POS = LOCATIONS.TRIGGERS.BUS;

// ============================================================================
// ZERO-GC PRE-ALLOCATED STATIC BUFFERS (Eliminates 26MB Heap Drift completely)
// ============================================================================
const _v1 = new THREE.Vector3();
const _forestHomeSMU = new THREE.Vector3(70, 0, 50);
const _townCenterWoods = new THREE.Vector3(145, 0, 240);
const _trainYardPos = new THREE.Vector3(LOCATIONS.POIS.TRAIN_YARD.x, 0, LOCATIONS.POIS.TRAIN_YARD.z);
const _viewPos = new THREE.Vector3();
const _spawnScratch = new THREE.Vector3();
const _camOverrideTarget = new THREE.Vector3();
const _camOverrideLookAt = new THREE.Vector3();

const _busOriginalPos = new THREE.Vector3();
const _matrix = new THREE.Matrix4();
const _position = new THREE.Vector3();
const _scale = new THREE.Vector3();
const _rotation = new THREE.Euler();
const _quat = new THREE.Quaternion();

const _offsetTrainYard = new THREE.Vector3(0, 10, 22);
const _zoomOffsetTarget = new THREE.Vector3(22, 10, 0);
const _zoomOffsetLook = new THREE.Vector3(0, 2, 0);

// Pre-allocated flat array replacing the dynamic closure allocations
interface BuildingPoi {
    readonly name: string;
    readonly pos: { readonly x: number; readonly z: number };
    readonly count: number;
    readonly isMixed: boolean;
    readonly type?: EnemyType;
}

const BUILDING_POIS: readonly BuildingPoi[] = [
    { name: 'church', pos: LOCATIONS.POIS.CHURCH, count: 6, isMixed: true },
    { name: 'cafe', pos: LOCATIONS.POIS.CAFE, count: 4, isMixed: false, type: EnemyType.WALKER },
    { name: 'grocery', pos: LOCATIONS.POIS.GROCERY, count: 3, isMixed: true },
    { name: 'gym', pos: LOCATIONS.POIS.GYM, count: 3, isMixed: true },
    { name: 'pizzeria', pos: LOCATIONS.POIS.PIZZERIA, count: 4, isMixed: false, type: EnemyType.WALKER },
];

const SPOTS_ARRAY = [
    LOCATIONS.POIS.CHURCH,
    LOCATIONS.POIS.CAFE,
    LOCATIONS.POIS.GROCERY
] as const;

/*
* Creates the bus that blocks the player from continuing in the tunnel,
* the bus that the player blows up during the event.
*/
async function createExplodingBus(ctx: any) {
    const { scene } = ctx;

    const bus = VehicleGenerator.createBus(0x009ddb, false);
    bus.position.set(LOCATIONS.TRIGGERS.BUS.x, LOCATIONS.TRIGGERS.BUS.y, LOCATIONS.TRIGGERS.BUS.z);
    bus.rotation.set(Math.PI / 2, Math.PI / 2, 0);

    const busBox = new THREE.Box3().setFromObject(bus);
    const busSize = new THREE.Vector3();
    busBox.getSize(busSize);

    const busCenter = new THREE.Vector3();
    busBox.getCenter(busCenter);
    const colMesh = new THREE.Mesh(new THREE.BoxGeometry(busSize.x, busSize.y, busSize.z));
    colMesh.position.copy(busCenter);
    colMesh.visible = false;
    GeneratorUtils.freeze(colMesh);
    scene.add(colMesh);
    scene.add(bus);
    SectorBuilder.setOnFire(ctx, bus, { smoke: true, intensity: 25, distance: 50, onRoof: true });

    const obstacle_bus = { id: EXPLODING_BUS_ID, mesh: colMesh, collider: { type: ColliderType.BOX, size: busSize } };
    SectorBuilder.addObstacle(ctx, obstacle_bus);

    SectorBuilder.addInteractable(ctx, bus, {
        id: 'tunnel_bus_explode',
        label: 'ui.interact_blow_up_bus',
        type: InteractionType.SECTOR_SPECIFIC,
        subType: InteractionSubType.PLANT_EXPLOSIVE,
        collider: { type: InteractionShape.SPHERE, radius: 15.0 }
    });
    bus.userData.isInteractable = false;

    // Store references
    (ctx as any).busObject = bus;
    (ctx as any).busColMesh = colMesh;
    (ctx as any).busCenter = busCenter.clone();
    (ctx as any).busSize = busSize.clone();
    (ctx as any).busObstacle = obstacle_bus;

    // Rubble
    const rubble = await SectorBuilder.spawnRubble(ctx, EXPLODING_BUS_POS.x, EXPLODING_BUS_POS.z, 20, MATERIALS.busBlue, Math.PI);
    rubble.position.set(0, 0, 0);
    rubble.visible = false; // [VINTERDÖD FIX] Keep hidden until explosion
    rubble.frustumCulled = false;
    rubble.userData.active = false;
    rubble.userData.hasLanded = new Uint8Array(rubble.count);
    rubble.userData.positions = new Float32Array(rubble.count * 3);
    rubble.userData.velocities = new Float32Array(rubble.count * 3);
    (ctx as any).busRubble = rubble;

    // Tires (4 bouncing tires)
    const tireGeo = new THREE.DodecahedronGeometry(0.8, 1);
    const tireMat = MATERIALS.vehicleTire;
    const tires = new THREE.InstancedMesh(tireGeo, tireMat, 4);
    tires.position.set(0, 0, 0);
    tires.visible = false;
    tires.userData.active = false;
    tires.userData.hasLanded = new Uint8Array(4);
    tires.userData.positions = new Float32Array(4 * 3);
    tires.userData.velocities = new Float32Array(4 * 3);
    tires.userData.rotations = new Float32Array(4 * 3);
    tires.userData.spin = new Float32Array(4 * 3);
    tires.userData.scales = new Float32Array(4).fill(1.0);
    scene.add(tires);
    (ctx as any).busTires = tires;

    // Zero-GC Pre-allocation: Bus Explosion Ring
    const busExplosionRing = new THREE.Mesh(GEOMETRY.busExplosionRing, MATERIALS.busExplosionRing);
    busExplosionRing.rotation.x = -Math.PI / 2;
    busExplosionRing.position.set(0, -1000, 0);
    busExplosionRing.visible = false;
    scene.add(busExplosionRing);
    (ctx as any).busRing = busExplosionRing;
}

const KEYS = {
    busEventState: 'state',
    busEventTimer: 'timer',
    lastBeepTime: 'n1',
    busExplosionTime: 'n2',
    originalBusPos: 'v1',
    busExploded: 'b1',
    busPlanting: 'b2',
    busInteractionTriggered: 'b3',
    busExplosionHandled: 'b4'
} as const;

/**
 * Explodes the bus blocking the tunnel
 * Spawns multiple physical rubble pieces and tires with real physics
 * (debris & tires flying in random directions)
 */
function explodeBus(delta: number, simTime: number, renderTime: number, gameState: any, eventState: SectorEventState, ctx: any, events: any) {
    if (!eventState[KEYS.busExplosionHandled]) {
        eventState[KEYS.busExplosionHandled] = true;
        eventState[KEYS.busExplosionTime] = renderTime;

        if (events.playSound) events.playSound(SoundID.EXPLOSION);
        if (events.cameraShake) events.cameraShake(15);

        _busOriginalPos.set(EXPLODING_BUS_POS.x, EXPLODING_BUS_POS.y, EXPLODING_BUS_POS.z);

        if (events.spawnParticle) {
            events.spawnParticle(_busOriginalPos.x, 2, _busOriginalPos.z, FXParticleType.SHOCKWAVE, 1, undefined, undefined, undefined, 2.5);
            events.spawnParticle(_busOriginalPos.x, 2, _busOriginalPos.z, FXParticleType.LARGE_SMOKE, 8, undefined, undefined, undefined, 2.0);
        }

        if (events.makeNoise) {
            events.makeNoise(_busOriginalPos, NoiseType.OTHER, 100);
        }

        // (Re)move the bus object
        const _busObj = (ctx as any).busObject as THREE.Object3D | null;
        if (_busObj) {
            _busObj.traverse((child) => {
                child.matrixAutoUpdate = true;
            });
            _busObj.position.set(0, -1000, 0);
            _busObj.updateMatrixWorld(true);
        }

        // Disable collision obstacle
        const _obsArray = ctx.obstacles;
        if (_obsArray) {
            for (let i = 0; i < _obsArray.length; i++) {
                const o = _obsArray[i];
                if (o && o.id === EXPLODING_BUS_ID) {
                    o.collider.size?.set(0, 0, 0);
                    if (o.position) o.position.set(99999, -1000, 99999);
                    if (o.mesh) {
                        o.mesh.position.set(99999, -1000, 99999);
                    }
                    _obsArray[i] = _obsArray[_obsArray.length - 1];
                    _obsArray.pop();
                    break;
                }
            }
        }

        // Bus rubble (actual explosion)
        const rMesh = (ctx as any).busRubble;
        if (rMesh) {
            rMesh.position.set(0, 0, 0);
            rMesh.visible = true;
            rMesh.userData.active = true;
            if (rMesh.userData.hasLanded) rMesh.userData.hasLanded.fill(0);

            const debrisData = rMesh.userData;

            for (let i = 0; i < rMesh.count; i++) {
                const ix = i * 3;
                const arcAngle = Math.random() * Math.PI * 2;
                const power = 1.5 + Math.random();
                const dirX = Math.cos(arcAngle) * power;
                const dirZ = Math.sin(arcAngle) * power;
                const dirY = 3.0 + Math.random() * 4.0; // More vertical burst
                const speed = 15 + Math.random() * 25;

                _v1.set(dirX, dirY, dirZ).normalize().multiplyScalar(speed);
                debrisData.velocities[ix] = _v1.x;
                debrisData.velocities[ix + 1] = _v1.y;
                debrisData.velocities[ix + 2] = _v1.z;

                debrisData.positions[ix] = EXPLODING_BUS_POS.x + (Math.random() - 0.5) * 8;
                debrisData.positions[ix + 1] = EXPLODING_BUS_POS.y + 1 + Math.random() * 2;
                debrisData.positions[ix + 2] = EXPLODING_BUS_POS.z + (Math.random() - 0.5) * 8;

                if (!debrisData.spin) debrisData.spin = new Float32Array(rMesh.count * 3);
                if (!debrisData.rotations) debrisData.rotations = new Float32Array(rMesh.count * 3);

                debrisData.spin[ix] = (Math.random() - 0.5) * 20;
                debrisData.spin[ix + 1] = (Math.random() - 0.5) * 20;
                debrisData.spin[ix + 2] = (Math.random() - 0.5) * 20;
            }

            // Tires:
            const tires = (ctx as any).busTires;
            if (tires) {
                tires.position.set(0, 0, 0);
                tires.visible = true;
                tires.userData.active = true;
                const tData = tires.userData;
                tData.hasLanded.fill(0);

                for (let i = 0; i < 4; i++) {
                    const ix = i * 3;
                    tData.positions[ix] = EXPLODING_BUS_POS.x + (Math.random() - 0.5) * 4;
                    tData.positions[ix + 1] = EXPLODING_BUS_POS.y + 2;
                    tData.positions[ix + 2] = EXPLODING_BUS_POS.z + (Math.random() - 0.5) * 4;

                    const angle = Math.random() * Math.PI * 2;
                    const tSpeed = 20 + Math.random() * 15;
                    tData.velocities[ix] = Math.cos(angle) * tSpeed * 0.5;
                    tData.velocities[ix + 1] = 18 + Math.random() * 12;
                    tData.velocities[ix + 2] = Math.sin(angle) * tSpeed * 0.5;

                    tData.spin[ix] = (Math.random() - 0.5) * 30;
                    tData.spin[ix + 1] = (Math.random() - 0.5) * 30;
                    tData.spin[ix + 2] = (Math.random() - 0.5) * 30;
                }
            }
        }
    }
}

const busExplosionEvent: SectorEvent = {
    id: 'bus_explosion',
    onUpdate: (ctx, eventState) => {
        const { delta, simTime, renderTime, playerPos, gameState, engine } = ctx;
        const triggerSystem = engine.systems.triggerSystem;
        let mask = SectorEventConstraint.NONE;

        if (!eventState[KEYS.busEventState]) {
            const busTrigIdx = triggerSystem.getTriggerById(SectorEventID.S0_TUNNEL_BLOCKED, TriggerType.EVENT);
            if (triggerSystem.isTriggered(busTrigIdx)) {
                eventState[KEYS.busEventState] = 1;
                eventState[KEYS.busEventTimer] = simTime;
                ctx.setBubble(ctx.t("sector_events.0.0.reaction"));
            }
        }
        else if (eventState[KEYS.busEventState] === 1 && simTime - eventState[KEYS.busEventTimer] > 2000) {
            eventState[KEYS.busEventState] = 2;
            eventState[KEYS.busEventTimer] = simTime;

            if (ctx.playSound) ctx.playSound(SoundID.EXPLOSION);
            if (ctx.cameraShake) ctx.cameraShake(15);

            ctx.setBubble(ctx.t("sector_events.0.1.reaction"));
        }
        else if (eventState[KEYS.busEventState] === 2 && simTime - eventState[KEYS.busEventTimer] > 2000) {
            eventState[KEYS.busEventState] = 3;
            eventState[KEYS.busEventTimer] = simTime;

            if (ctx.setCameraOverride) {
                _camOverrideTarget.copy(_trainYardPos).add(_offsetTrainYard);
                _camOverrideLookAt.copy(_trainYardPos);
                ctx.setCameraOverride({
                    active: true,
                    targetPos: _camOverrideTarget,
                    lookAtPos: _camOverrideLookAt,
                    endTime: renderTime + 4000
                });
            }
        }
        else if (eventState[KEYS.busEventState] === 3 && simTime - eventState[KEYS.busEventTimer] > 2000) {
            eventState[KEYS.busEventState] = 4;
            eventState[KEYS.busEventTimer] = simTime;

            if (ctx.playSound) ctx.playSound(SoundID.EXPLOSION);
            if (ctx.cameraShake) ctx.cameraShake(15.0);

            if (ctx.makeNoise) {
                ctx.makeNoise(_trainYardPos, NoiseType.OTHER, 100);
            }
        }
        else if (eventState[KEYS.busEventState] === 4 && simTime - eventState[KEYS.busEventTimer] > 2000) {
            eventState[KEYS.busEventState] = 5;
            eventState[KEYS.busEventTimer] = simTime;

            if (ctx.setCameraOverride) ctx.setCameraOverride(null);

            ctx.setBubble(ctx.t("sector_events.0.4.reaction"));

            const enemyWaveSystem = engine.systems.enemyWave as EnemyWaveSystem;
            if (enemyWaveSystem) {
                const spawns: Array<{ type: EnemyType; pos: { x: number; z: number } }> = [];
                for (let i = 0; i < SPOTS_ARRAY.length; i++) {
                    const spot = SPOTS_ARRAY[i];
                    for (let j = 0; j < 6; j++) {
                        spawns.push({
                            type: EnemyType.WALKER,
                            pos: { x: spot.x, z: spot.z }
                        });
                    }
                }
                const waveConfigs: EnemyWaveConfig[] = [{
                    name: 'Wave 1: The Tunnel Horde',
                    targetRatio: 0.8,
                    spawns: spawns,
                    attractorPos: { x: LOCATIONS.TRIGGERS.TUNNEL.x, z: LOCATIONS.TRIGGERS.TUNNEL.z }
                }];
                enemyWaveSystem.startWaveChain(waveConfigs);
            }
        }
        else if (eventState[KEYS.busEventState] === 5) {
            if (!ctx.sectorState.waveActive) {
                eventState[KEYS.busEventState] = 6;
                eventState[KEYS.busEventTimer] = simTime;
                ctx.setBubble(ctx.t("sector_events.0.2.reaction"));

                ctx.sectorState.busCanBeInteractedWith = true;

                const busObj = (ctx.ctx as any).busObject;
                if (busObj) {
                    busObj.userData.isInteractable = true;
                }
            }
        }
        else if (eventState[KEYS.busEventState] === 6) {
            if (eventState[KEYS.busPlanting] && simTime - eventState[KEYS.busEventTimer] > 3000) {
                eventState[KEYS.busInteractionTriggered] = true;
            }
            if (eventState[KEYS.busInteractionTriggered]) {
                eventState[KEYS.busEventState] = 7;
                eventState[KEYS.busEventTimer] = simTime;
                eventState[KEYS.lastBeepTime] = simTime;

                const busObj = (ctx.ctx as any).busObject;
                if (busObj) {
                    eventState[KEYS.originalBusPos].copy(busObj.position);
                    const busPos = busObj.position;

                    if (ctx.setCameraOverride) {
                        _camOverrideTarget.copy(busPos).add(_zoomOffsetTarget);
                        _camOverrideLookAt.copy(busPos).add(_zoomOffsetLook);
                        ctx.setCameraOverride({
                            active: true,
                            targetPos: _camOverrideTarget,
                            lookAtPos: _camOverrideLookAt,
                            endTime: renderTime + 4000
                        });
                    }

                    const busRing = (ctx.ctx as any).busRing;
                    if (busRing) {
                        busRing.position.copy(busPos);
                        busRing.position.y = 1.0;
                        busRing.visible = true;
                        busRing.material.opacity = 0;
                    }
                }

                if (ctx.playTone) ctx.playTone(880, ToneType.SINE, 0.1, 0.2);
                if (ctx.setInteraction) ctx.setInteraction(null);
            }
        }
        else if (eventState[KEYS.busEventState] === 7) {
            const elapsed = simTime - eventState[KEYS.busEventTimer];
            const pos = eventState[KEYS.originalBusPos].lengthSq() > 0 ? eventState[KEYS.originalBusPos] : LOCATIONS.TRIGGERS.BUS;
            _busOriginalPos.copy(pos);

            if (elapsed < 3000) {
                const beepInterval = elapsed > 2000 ? 250 : 500;
                if (simTime - eventState[KEYS.lastBeepTime] > beepInterval) {
                    eventState[KEYS.lastBeepTime] = simTime;
                    if (ctx.playTone) ctx.playTone(880, ToneType.SINE, 0.1, 0.15);
                }

                const busRing = (ctx.ctx as any).busRing;
                if (busRing) {
                    const elapsedRender = renderTime - (eventState[KEYS.busEventTimer] || renderTime);
                    const pulse = (Math.sin(elapsedRender * 0.01) + 1) * 0.5;
                    busRing.material.opacity = 0.3 + (pulse * 0.5);
                    busRing.scale.setScalar(1.0 + (pulse * 0.2));
                    busRing.material.color.setRGB(1.0, pulse, 0.0);
                }
            } else {
                eventState[KEYS.busEventState] = 8;
                eventState[KEYS.busEventTimer] = simTime;

                const busRing = (ctx.ctx as any).busRing;
                if (busRing) {
                    busRing.visible = false;
                    busRing.position.y = -1000;
                }

                eventState[KEYS.busExploded] = true;
            }
        }
        else if (eventState[KEYS.busEventState] === 8) {
            const elapsed = simTime - eventState[KEYS.busEventTimer];

            explodeBus(delta, simTime, renderTime, gameState, eventState, ctx.ctx, ctx);

            if (elapsed > 10000 || (elapsed > 1000 && (!(ctx.ctx as any).busRubble?.userData.active))) {
                eventState[KEYS.busEventState] = 9;
                eventState[KEYS.busEventTimer] = simTime;

                if (ctx.setCameraOverride) ctx.setCameraOverride(null);

                ctx.setBubble(ctx.t("sector_events.0.3.reaction"));
            }
        }
        else if (eventState[KEYS.busEventState] === 9 && !ctx.sectorState.lokeUnlocked) {
            ctx.sectorState.lokeUnlocked = true;
        }
        else if (ctx.sectorState.lokeUnlocked && !ctx.sectorState.lokeCinematicTriggered) {
            _v1.set(LOCATIONS.SPAWN.FAMILY.x, 0, LOCATIONS.SPAWN.FAMILY.z);
            if (playerPos.distanceToSquared(_v1) < 4) {
                ctx.sectorState.lokeCinematicTriggered = true;
                if (ctx.startCinematic) {
                    const lokeMesh = ctx.ctx.activeFamilyMembers?.find((fm: any) => fm.id === FamilyMemberID.LOKE)?.mesh || null;
                    ctx.startCinematic(lokeMesh, 0, 0);
                }
            }
        }

        const s = eventState[KEYS.busEventState];
        if (s >= 1 && s <= 3) {
            mask |= SectorEventConstraint.DISABLE_INPUT | SectorEventConstraint.DISABLE_ENEMIES | SectorEventConstraint.DISABLE_TELEPORT | SectorEventConstraint.HIDE_HUD;
        }

        return mask;
    },

    onInteract: (id, object, ctx, eventState) => {
        const subType = object.userData.interactionSubType;
        if (id === 'tunnel_bus_explode' || subType === InteractionSubType.PLANT_EXPLOSIVE) {
            if (eventState[KEYS.busExploded] || eventState[KEYS.busPlanting]) return true;

            eventState[KEYS.busPlanting] = true;
            eventState[KEYS.busEventTimer] = ctx.simTime;
            object.userData.isInteractable = false;

            if (ctx.setBubble) ctx.setBubble(ctx.t("ui.planting_explosives"), 3000);
            if (ctx.playSound) ctx.playSound(SoundID.IMPACT_METAL);
            return true;
        }
        return false;
    },

    onPlayerRespawn: (ctx, state, engine, eventState) => {
        state.sectorState.waveActive = false;
        state.sectorState.waveName = '';
        state.sectorState.waveProgress = 0;
        state.sectorState.waveKills = 0;
        state.sectorState.waveTarget = 0;

        if (state.checkpoint && state.checkpoint.active && state.checkpoint.familyMemberId === FamilyMemberID.LOKE) {
            eventState[KEYS.busEventState] = 9;
            state.sectorState.lokeUnlocked = true;
            state.sectorState.lokeCinematicTriggered = true;
            eventState[KEYS.busExploded] = true;
            return;
        }

        eventState[KEYS.busEventState] = 0;
        eventState[KEYS.busEventTimer] = 0;
        eventState[KEYS.lastBeepTime] = 0;
        eventState[KEYS.busExploded] = false;
        eventState[KEYS.busPlanting] = false;
        eventState[KEYS.busInteractionTriggered] = false;
        eventState[KEYS.busExplosionHandled] = false;
        eventState[KEYS.busExplosionTime] = 0;

        const bus = (ctx as any).busObject;
        if (bus) {
            bus.position.set(LOCATIONS.TRIGGERS.BUS.x, LOCATIONS.TRIGGERS.BUS.y, LOCATIONS.TRIGGERS.BUS.z);
            bus.userData.isInteractable = false;
        }

        const rubble = (ctx as any).busRubble;
        if (rubble) {
            rubble.visible = false;
            rubble.position.y = -1000;
            if (rubble.userData) rubble.userData.active = false;
        }

        const tires = (ctx as any).busTires;
        if (tires) {
            tires.visible = false;
            tires.position.y = -1000;
            if (tires.userData) tires.userData.active = false;
        }

        const busRing = (ctx as any).busRing;
        if (busRing) {
            busRing.visible = false;
            busRing.position.y = -1000;
        }

        const colMesh = (ctx as any).busColMesh;
        const busSize = new THREE.Vector3();
        if (bus) {
            const busBox = new THREE.Box3().setFromObject(bus);
            busBox.getSize(busSize);
            const busCenter = new THREE.Vector3();
            busBox.getCenter(busCenter);

            if (colMesh) {
                colMesh.position.copy(busCenter);
                colMesh.visible = false;
            }

            const obstacle_bus = {
                id: EXPLODING_BUS_ID,
                mesh: colMesh,
                position: busCenter,
                collider: { type: ColliderType.BOX, size: busSize }
            };

            let exists = false;
            for (let i = 0; i < ctx.obstacles.length; i++) {
                if (ctx.obstacles[i] && ctx.obstacles[i].id === EXPLODING_BUS_ID) {
                    ctx.obstacles[i] = obstacle_bus;
                    exists = true;
                    break;
                }
            }
            if (!exists) {
                const streamer = engine?.systems.worldStreamer || ctx.engine?.systems.worldStreamer;
                if (streamer && typeof streamer.registerObstacle === 'function') {
                    streamer.registerObstacle(obstacle_bus);
                }
            }
        }

        const triggerSystem = engine.systems.triggerSystem;
        if (triggerSystem) {
            const existingIdx = triggerSystem.getTriggerById(SectorEventID.S0_TUNNEL_BLOCKED, TriggerType.EVENT);
            if (existingIdx === -1) {
                triggerSystem.addTrigger({
                    id: SectorEventID.S0_TUNNEL_BLOCKED,
                    type: TriggerType.EVENT,
                    x: LOCATIONS.TRIGGERS.BUS.x,
                    y: 0,
                    z: LOCATIONS.TRIGGERS.BUS.z,
                    radius: 15,
                    statusFlags: TriggerStatus.ACTIVE | TriggerStatus.ONCE,
                    actions: []
                });
            }

            const lokeIdx = triggerSystem.getTriggerById(FamilyMemberID.LOKE, TriggerType.EVENT);
            if (lokeIdx === -1) {
                triggerSystem.addTrigger({
                    id: FamilyMemberID.LOKE,
                    type: TriggerType.EVENT,
                    x: LOCATIONS.SPAWN.FAMILY.x,
                    y: 0,
                    z: LOCATIONS.SPAWN.FAMILY.z,
                    radius: 8,
                    statusFlags: TriggerStatus.ACTIVE | TriggerStatus.ONCE,
                    actions: [{ type: TriggerActionType.START_CINEMATIC, payload: { familyId: FamilyMemberID.LOKE, dialogueId: 0, sectorId: 0 } }]
                });
            }
        }
    }
};

export const Sector0: SectorDef = {
    id: SectorID.VILLAGE,
    environment: {
        bgColor: 0x050812,
        groundColor: 0x9fb0c8,
        ambient: 0.38,
        fov: 48,
        sky: {
            time: 0.05,
            atmosphereColor: 0x070c18,
            celestial: {
                radius: 40,
                color: 0x7ba8dc,
                position: { x: -80, y: 220, z: -350 }
            },
            light: {
                visible: true,
                color: 0x7aa4d6,
                intensity: 0.95,
                castShadow: true
            }
        },
        cameraOffsetZ: 24,
        cameraHeight: CAMERA_HEIGHT,
        wind: {
            strengthMin: 0.5,
            strengthMax: 1.0,
            direction: { x: 1, z: 1 },
            angleVariance: Math.PI / 4
        },
        fog: {
            density: 200,
            color: 0x020208,
            height: 10
        },
        weather: {
            type: WeatherType.SNOW,
            particles: 2000
        },
    },
    ground: GroundType.SNOW,
    ambientLoop: SoundID.AMBIENT_WIND,

    playerSpawn: LOCATIONS.SPAWN.PLAYER,
    familySpawn: LOCATIONS.SPAWN.FAMILY,
    bossSpawn: LOCATIONS.SPAWN.BOSS,

    collectibles: [
        { id: CollectibleID.S0_COLLECTIBLE_1, x: LOCATIONS.COLLECTIBLES.C1.x, z: LOCATIONS.COLLECTIBLES.C1.z },
        { id: CollectibleID.S0_COLLECTIBLE_2, x: LOCATIONS.COLLECTIBLES.C2.x, z: LOCATIONS.COLLECTIBLES.C2.z }
    ],

    cinematic: {
        offset: LOCATIONS.CINEMATIC.OFFSET,
        lookAtOffset: LOCATIONS.CINEMATIC.LOOK_AT,
    },

    setupProps: async (ctx: SectorBuildContext) => {
        const { scene, obstacles } = ctx;

        let startTime = performance.now();
        const yieldIfBudgetExceeded = async () => {
            if (performance.now() - startTime > 12) {
                if (ctx.yield) await ctx.yield();
                startTime = performance.now();
            }
        };

        await SectorBuilder.spawnChest(ctx, LOCATIONS.SPAWN.BOSS.x, LOCATIONS.SPAWN.BOSS.z, ChestType.BIG);
        await yieldIfBudgetExceeded();

        // Asphalt driveway extending all the way up to the garage door
        await PathGenerator.createRoad(ctx, [
            new THREE.Vector3(-4, 0, 2),
            new THREE.Vector3(-42, 0, 2),
        ], 10);
        await yieldIfBudgetExceeded();

        await PathGenerator.createRoad(ctx, [
            new THREE.Vector3(-42, 0, 2),
            new THREE.Vector3(-42, 0, 35),
            new THREE.Vector3(-42, 0, -48)
        ], 16);
        await yieldIfBudgetExceeded();

        for (let z = -40; z <= 30; z += 35) {
            await SectorBuilder.spawnStreetLight(ctx, -50, z, Math.PI / 2);
            await yieldIfBudgetExceeded();
        }

        // Forest dirt path starting right at the hedge opening & end of stepping stones (19, 37)
        await PathGenerator.createDirtPath(ctx, [
            new THREE.Vector3(19, 0, 37),
            new THREE.Vector3(35, 0, 48),
            new THREE.Vector3(79, 0, 49),
            new THREE.Vector3(103, 0, 74),
            new THREE.Vector3(203, 0, 78),
        ], 4, undefined, false, true);
        await yieldIfBudgetExceeded();

        await PathGenerator.createRoad(ctx, [
            new THREE.Vector3(210, 0, 30),
            new THREE.Vector3(210, 0, 150),
            new THREE.Vector3(188, 0, 164),
            new THREE.Vector3(35, 0, 225)
        ], 16, undefined, MaterialType.ASPHALT, true);
        await yieldIfBudgetExceeded();

        await PathGenerator.createRoad(ctx, [
            new THREE.Vector3(135, 0, 193),
            new THREE.Vector3(147, 0, 270)
        ], 8);
        await yieldIfBudgetExceeded();

        await PathGenerator.createRoad(ctx, [
            new THREE.Vector3(236, 0, 271),
            new THREE.Vector3(63, 0, 271),
        ], 16);
        await yieldIfBudgetExceeded();

        for (let x = 70; x <= 230; x += 40) {
            await SectorBuilder.spawnStreetLight(ctx, x, 280, Math.PI);
            await yieldIfBudgetExceeded();
        }

        await PathGenerator.createDecalPath(ctx, [
            new THREE.Vector3(9, 0, 4),
            new THREE.Vector3(14, 0, 14),
            new THREE.Vector3(18, 0, 28),
            new THREE.Vector3(20, 0, 37),
            new THREE.Vector3(28, 0, 43),
            new THREE.Vector3(38, 0, 48)
        ], { spacing: 0.6, size: 0.4, material: MATERIALS.footprintDecal, variance: 0.2 });
        await yieldIfBudgetExceeded();

        await PathGenerator.createDecalPath(ctx, [
            new THREE.Vector3(168, 0, 86),
            new THREE.Vector3(174, 0, 94),
            new THREE.Vector3(176, 0, 104),
            new THREE.Vector3(175, 0, 114),
            new THREE.Vector3(172, 0, 122),
            new THREE.Vector3(180, 0, 134),
            new THREE.Vector3(194, 0, 148)
        ], { spacing: 0.6, size: 0.4, material: MATERIALS.footprintDecal, variance: 0.2 });
        await yieldIfBudgetExceeded();

        // Hero Home Villa + Garage + Front Timber Deck + Gravel Path + Greenhouse Terrace + Black Woodshed + Stone Border + Stepping Stones
        const homeVillaPos = new THREE.Vector3(LOCATIONS.BUILDINGS.HOME.x - 2, 0, LOCATIONS.BUILDINGS.HOME.z + 14);
        const homeVilla = ResidentialGenerator.createHomeVillaPlot();
        homeVilla.position.copy(homeVillaPos);
        scene.add(homeVilla);
        if (homeVilla.userData.colliders) {
            for (let i = 0; i < homeVilla.userData.colliders.length; i++) {
                const c = homeVilla.userData.colliders[i];
                const wPos = homeVillaPos.clone();
                if (c.offset) wPos.add(c.offset);
                await SectorBuilder.addObstacle(ctx, {
                    position: wPos,
                    collider: { type: ColliderType.BOX, size: c.size },
                    materialId: MaterialType.CONCRETE
                });
            }
        }
        await yieldIfBudgetExceeded();

        VehicleGenerator.createPoliceCar().position.set(LOCATIONS.VEHICLES.POLICE_CAR.x, 0, LOCATIONS.VEHICLES.POLICE_CAR.z);

        await SectorBuilder.spawnVehicle(ctx, LOCATIONS.VEHICLES.POLICE_CAR.x, LOCATIONS.VEHICLES.POLICE_CAR.z, LOCATIONS.VEHICLES.POLICE_CAR.rotation, VehicleID.POLICE);
        const familyCar = await SectorBuilder.spawnVehicle(ctx, LOCATIONS.VEHICLES.FAMILY_CAR.x, LOCATIONS.VEHICLES.FAMILY_CAR.z, 0.3, VehicleID.STATION_WAGON, 0x333333, false);
        await SectorBuilder.setOnFire(ctx, familyCar, { smoke: true, intensity: 100, distance: 30, onRoof: true });
        await yieldIfBudgetExceeded();

        // Garden perimeter hedges:
        // - North hedge shifted north (-3.5) leaving walkable gravel passage behind garage
        // - East hedge stops before the apple tree (30, 26) & woodshed (30, 36); no hedge east of the forest path
        await SectorBuilder.createHedgePath(ctx, [
            new THREE.Vector3(-19, 0, 8),
            new THREE.Vector3(-29, 0, 8),
            new THREE.Vector3(-29, 0, 32),
            new THREE.Vector3(-17, 0, 40),
            new THREE.Vector3(11, 0, 40),
            new THREE.Vector3(16, 0, 38)
        ]);
        await SectorBuilder.createHedgePath(ctx, [
            new THREE.Vector3(-6, 0, -3.5),
            new THREE.Vector3(28.5, 0, -3.5),
            new THREE.Vector3(28.5, 0, 36.5)
        ]);
        await yieldIfBudgetExceeded();

        // Three neighboring white Mexitegel villas along Vargstigen (matches satellite photo Bild 1!)
        // 1. North neighbor (ridge east-west) + standalone black flat-roofed garage on their driveway
        await SectorBuilder.spawnBuilding(ctx, 2, -28, 13, 7.2, 19, Math.PI / 2, 0xf0ede6, true, true, 0.75, 13);
        const northGarage = new THREE.Group();
        const ngBody = new THREE.Mesh(
            new THREE.BoxGeometry(7.2, 3.3, 5.4),
            new THREE.MeshStandardMaterial({ color: 0x1e2024, roughness: 0.82, metalness: 0.12 })
        );
        ngBody.position.y = 1.65;
        ngBody.castShadow = true; ngBody.receiveShadow = true;
        northGarage.add(ngBody);
        const ngRoof = new THREE.Mesh(
            new THREE.BoxGeometry(7.6, 0.28, 5.8),
            MATERIALS.roofTiles
        );
        ngRoof.position.y = 3.44;
        ngRoof.castShadow = true; ngRoof.receiveShadow = true;
        northGarage.add(ngRoof);
        const ngDoor = new THREE.Mesh(
            new THREE.BoxGeometry(0.18, 2.35, 3.4),
            new THREE.MeshStandardMaterial({ color: 0x2f3339, roughness: 0.65, metalness: 0.25 })
        );
        ngDoor.position.set(-3.62, 1.2, 0);
        northGarage.add(ngDoor);
        northGarage.position.set(-4, 0, -11.5);
        scene.add(northGarage);
        await SectorBuilder.addObstacle(ctx, {
            position: new THREE.Vector3(-4, 1.7, -11.5),
            collider: { type: ColliderType.BOX, size: new THREE.Vector3(7.4, 3.6, 5.6) },
            materialId: MaterialType.WOOD
        });
        // 2. Directly West neighbor across Vargstigen (white Mexitegel, ridge north-south)
        await SectorBuilder.spawnBuilding(ctx, -64, 14, 13, 7.2, 17, 0, 0xf0ede6, true, true, 0.7, 0);
        // 3. North-West neighbor across Vargstigen (white Mexitegel, ridge north-south)
        await SectorBuilder.spawnBuilding(ctx, -64, -22, 13, 7.2, 16, 0, 0xf0ede6, true, true, 0.65, 21);
        await yieldIfBudgetExceeded();

        // Crashed & abandoned cars along Vargstigen (north-south street between the houses)
        const vargstigenWrecks: Array<{ x: number; z: number; rot: number; type: VehicleID; color: number; fire?: boolean }> = [
            { x: -40.5, z: -17, rot: 0.65, type: VehicleID.STATION_WAGON, color: 0x3b4d5e, fire: true },
            { x: -44.2, z: -12.5, rot: -0.92, type: VehicleID.SEDAN, color: 0x7a2b2b },
            { x: -39.2, z: 21, rot: 2.45, type: VehicleID.SEDAN, color: 0xb8bdc2 },
            { x: -44.8, z: -34, rot: 0.28, type: VehicleID.STATION_WAGON, color: 0x2f3b32 }
        ];
        for (let i = 0; i < vargstigenWrecks.length; i++) {
            const w = vargstigenWrecks[i];
            const car = await SectorBuilder.spawnVehicle(ctx, w.x, w.z, w.rot, w.type, w.color, false);
            if (w.fire && car) {
                await SectorBuilder.setOnFire(ctx, car, { smoke: true, intensity: 65, distance: 22, onRoof: true });
            }
            await yieldIfBudgetExceeded();
        }

        const kindergarten = new THREE.Mesh(new THREE.BoxGeometry(60, 10, 50), MATERIALS.building);
        kindergarten.position.set(LOCATIONS.BUILDINGS.KINDGARTEN.x, 0, LOCATIONS.BUILDINGS.KINDGARTEN.z);
        kindergarten.castShadow = true;
        scene.add(kindergarten);
        await SectorBuilder.addObstacle(ctx, {
            mesh: kindergarten,
            collider: { type: ColliderType.BOX, size: new THREE.Vector3(60, 20, 50) }
        });
        await yieldIfBudgetExceeded();

        await SectorBuilder.createFence(ctx, [
            new THREE.Vector3(104, 0, 19),
            new THREE.Vector3(104, 0, 67),
            new THREE.Vector3(203, 0, 73)
        ], 'mesh', 1.5, false);
        await yieldIfBudgetExceeded();

        const randomBuildings = [
            { x: 54, z: 15, s: [15, 12, 15], rotation: 0, color: 0x776655 },
            { x: 237, z: 92, s: [18, 15, 20], rotation: 1.55, color: 0x555566 },
            { x: 235, z: 117, s: [12, 10, 12], rotation: 1.5, color: 0x665555 },
            { x: 224, z: 168, s: [20, 8, 20], rotation: Math.PI / 3, color: 0x444444 },
            { x: 117, z: 170, s: [16, 14, 16], rotation: Math.PI / 6, color: 0x777777 }
        ];
        for (let i = 0; i < randomBuildings.length; i++) {
            const b = randomBuildings[i];
            await SectorBuilder.spawnBuilding(ctx, b.x, b.z, b.s[0], b.s[1], b.s[2], b.rotation, b.color, true, true);
            await yieldIfBudgetExceeded();
        }

        await SectorBuilder.spawnPoi(ctx, PoiType.SMU, LOCATIONS.POIS.SMU.x, LOCATIONS.POIS.SMU.z, Math.PI / 2);
        await yieldIfBudgetExceeded();

        await SectorBuilder.spawnContainer(ctx, LOCATIONS.POIS.SMU.x - 35, LOCATIONS.POIS.SMU.z - 5, 0, 0x0044cc);
        await SectorBuilder.spawnContainer(ctx, LOCATIONS.POIS.SMU.x - 35, LOCATIONS.POIS.SMU.z + 5, 0, 0x0044cc);
        await yieldIfBudgetExceeded();

        const carColors = [0x3355ff, 0xcccccc, 0xcc2222];
        const carType = [VehicleID.SEDAN, VehicleID.STATION_WAGON, VehicleID.SEDAN] as const;
        for (let i = 0; i < 3; i++) {
            const rotation = (i === 0 ? 0.45 : i === 1 ? -0.35 : 1.15);
            const carPos = { x: LOCATIONS.POIS.SMU.x + 22, z: LOCATIONS.POIS.SMU.z + (i * 12) - 12 };
            const car = await SectorBuilder.spawnVehicle(ctx, carPos.x, carPos.z, rotation, carType[i], carColors[i]);
            await SectorBuilder.setOnFire(ctx, car, { smoke: true, intensity: 80, distance: 25, onRoof: true });
            await yieldIfBudgetExceeded();
        }

        // 5 parked cars lined up along the SMU stone wall with alternating front/trunk orientation & spacing
        const smuParkedCars: Array<{ x: number; z: number; rot: number; type: VehicleID; color: number }> = [
            { x: 197.5, z: 84,  rot:  Math.PI * 0.5 + 0.04, type: VehicleID.SEDAN,         color: 0x2c3e50 },
            { x: 197.5, z: 96,  rot: -Math.PI * 0.5 - 0.05, type: VehicleID.STATION_WAGON, color: 0x8b2e2e },
            { x: 197.5, z: 108, rot:  Math.PI * 0.5 - 0.03, type: VehicleID.SEDAN,         color: 0xc2c8cc },
            { x: 197.5, z: 120, rot: -Math.PI * 0.5 + 0.06, type: VehicleID.STATION_WAGON, color: 0x354d38 },
            { x: 197.5, z: 132, rot:  Math.PI * 0.5 + 0.02, type: VehicleID.SEDAN,         color: 0x475569 }
        ];
        for (let i = 0; i < smuParkedCars.length; i++) {
            const p = smuParkedCars[i];
            await SectorBuilder.spawnVehicle(ctx, p.x, p.z, p.rot, p.type, p.color, false);
            await yieldIfBudgetExceeded();
        }

        // Burning street wrecks along main roads, behind Gym, at ICA and at Pizzeria
        const burningStreetCars: Array<{ x: number; z: number; rot: number; type: VehicleID; color: number }> = [
            // Main road from SMU toward town center
            { x: 198, z: 158, rot: 0.72,  type: VehicleID.STATION_WAGON, color: 0x3b444f },
            { x: 155, z: 178, rot: -1.15, type: VehicleID.SEDAN,         color: 0x7c2d2d },
            { x: 110, z: 196, rot: 1.95,  type: VehicleID.SEDAN,         color: 0x9ca3af },
            // Town center main street
            { x: 132, z: 268, rot: 0.35,  type: VehicleID.STATION_WAGON, color: 0x2f3b4c },
            { x: 186, z: 273, rot: -0.58, type: VehicleID.SEDAN,         color: 0x5c4738 },
            // Behind Gym
            { x: 94,  z: 316, rot: 2.35,  type: VehicleID.STATION_WAGON, color: 0x374151 },
            // At ICA Hjärtat
            { x: 156, z: 290, rot: 0.85,  type: VehicleID.SEDAN,         color: 0x991b1b },
            { x: 184, z: 286, rot: -1.42, type: VehicleID.STATION_WAGON, color: 0x4b5563 },
            // At Gånghester Pizzeria
            { x: 244, z: 260, rot: 1.25,  type: VehicleID.SEDAN,         color: 0x2b4560 }
        ];
        for (let i = 0; i < burningStreetCars.length; i++) {
            const bc = burningStreetCars[i];
            const bCar = await SectorBuilder.spawnVehicle(ctx, bc.x, bc.z, bc.rot, bc.type, bc.color, false);
            if (bCar) {
                await SectorBuilder.setOnFire(ctx, bCar, { smoke: true, intensity: 70, distance: 24, onRoof: true });
            }
            await yieldIfBudgetExceeded();
        }

        await SectorBuilder.createStoneWallPath(ctx, [
            new THREE.Vector3(203, 0, 71),
            new THREE.Vector3(206, 0, 112),
            new THREE.Vector3(205, 0, 134),
            new THREE.Vector3(203, 0, 146)
        ], 1.5, 1.5);
        await yieldIfBudgetExceeded();

        // Hedges near the town church
        await SectorBuilder.createHedgePath(ctx, [new THREE.Vector3(130, 0, 199), new THREE.Vector3(136, 0, 231)]);
        await SectorBuilder.createHedgePath(ctx, [new THREE.Vector3(141, 0, 196), new THREE.Vector3(146, 0, 230)]);
        await yieldIfBudgetExceeded();

        await SectorBuilder.spawnPoi(ctx, PoiType.CHURCH, LOCATIONS.POIS.CHURCH.x, LOCATIONS.POIS.CHURCH.z, 0);
        await SectorBuilder.spawnPoi(ctx, PoiType.CAFE, LOCATIONS.POIS.CAFE.x, LOCATIONS.POIS.CAFE.z, 0);
        await SectorBuilder.spawnPoi(ctx, PoiType.GROCERY_STORE, LOCATIONS.POIS.GROCERY.x, LOCATIONS.POIS.GROCERY.z, 0);
        await SectorBuilder.spawnContainer(ctx, LOCATIONS.POIS.GROCERY.x - 5, LOCATIONS.POIS.GROCERY.z + 20, Math.PI / 2.5, 0x111111);
        await SectorBuilder.spawnContainer(ctx, LOCATIONS.POIS.GROCERY.x + 5, LOCATIONS.POIS.GROCERY.z + 20, Math.PI / 2.5, 0x111111);
        await yieldIfBudgetExceeded();

        await SectorBuilder.spawnPoi(ctx, PoiType.GYM, LOCATIONS.POIS.GYM.x, LOCATIONS.POIS.GYM.z, Math.PI);
        await SectorBuilder.spawnPoi(ctx, PoiType.PIZZERIA, LOCATIONS.POIS.PIZZERIA.x, LOCATIONS.POIS.PIZZERIA.z, 0);
        // Train Station corrugated workshop shed (world structure — NOT a POI)
        const trainWorkshop = PoiGenerator.createTrainWorkshop();
        trainWorkshop.position.set(172, 0, 392);
        ctx.scene.add(trainWorkshop);
        await yieldIfBudgetExceeded();

        const embankmentWest = [
            new THREE.Vector3(20, 5, 364),
            new THREE.Vector3(84, 5, 350),
            new THREE.Vector3(134.5, 5, 344)
        ];
        await SectorBuilder.createEmbankment(ctx, embankmentWest, 18, 5, MATERIALS.dirt);

        const embankmentEast = [
            new THREE.Vector3(141.5, 5, 344),
            new THREE.Vector3(264, 5, 345)
        ];
        await SectorBuilder.createEmbankment(ctx, embankmentEast, 18, 5, MATERIALS.dirt);

        // Seal any residual gap between embankment flanks & tunnel walls so player cannot slip under the overpass
        await SectorBuilder.addObstacle(ctx, {
            position: new THREE.Vector3(131.5, 3, 344),
            collider: { type: ColliderType.BOX, size: new THREE.Vector3(6.5, 6.5, 24) },
            materialId: MaterialType.CONCRETE
        });
        await SectorBuilder.addObstacle(ctx, {
            position: new THREE.Vector3(144.5, 3, 344),
            collider: { type: ColliderType.BOX, size: new THREE.Vector3(6.5, 6.5, 24) },
            materialId: MaterialType.CONCRETE
        });
        await yieldIfBudgetExceeded();

        const overpassPoints = LOCATIONS.OVERPASS.map(p => p.clone());
        await PathGenerator.createRoad(ctx, overpassPoints, 12);

        const guardRailSouth = [
            new THREE.Vector3(264, 5, 351),
            new THREE.Vector3(135, 5, 351),
            new THREE.Vector3(84, 5, 356),
            new THREE.Vector3(20, 5, 370)
        ];
        await SectorBuilder.createGuardrail(ctx, guardRailSouth, true);

        const guardRailNorthWest = [
            new THREE.Vector3(113, 5, 339),
            new THREE.Vector3(84, 5, 344),
            new THREE.Vector3(20, 5, 358)
        ];
        await SectorBuilder.createGuardrail(ctx, guardRailNorthWest, true);

        const guardRailNorthEast = [
            new THREE.Vector3(264, 5, 339),
            new THREE.Vector3(135, 5, 339)
        ];
        await SectorBuilder.createGuardrail(ctx, guardRailNorthEast, true);
        await yieldIfBudgetExceeded();

        const debrisGeo = new THREE.BoxGeometry(0.15, 0.3, 5);
        const debrisPositions = [
            { x: 113, z: 339, ry: 0.2, rz: 0.1 },
            { x: 113, z: 338, ry: 0.5, rz: -0.5 },
            { x: 135, z: 337, ry: 0.8, rz: -0.8 },
            { x: 135, z: 339, ry: -0.2, rz: 0.1 }
        ];
        for (let i = 0; i < debrisPositions.length; i++) {
            const d = debrisPositions[i];
            const mesh = new THREE.Mesh(debrisGeo, MATERIALS.guardrail);
            mesh.position.set(d.x, 5, d.z);
            mesh.rotation.set(0, d.ry, d.rz);
            mesh.castShadow = true;
            ctx.scene.add(mesh);
            await yieldIfBudgetExceeded();
        }

        await PathGenerator.createDecalPath(ctx, [
            new THREE.Vector3(80, 6, 344),
            new THREE.Vector3(95, 6, 344),
            new THREE.Vector3(110, 6, 341.5),
            new THREE.Vector3(125, 6, 339.5)
        ], { spacing: 0.2, size: 0.5, material: MATERIALS.skidMark, variance: 0.02 });

        await PathGenerator.createDecalPath(ctx, [
            new THREE.Vector3(80, 6, 346.5),
            new THREE.Vector3(95, 6, 345.5),
            new THREE.Vector3(110, 6, 343.5),
            new THREE.Vector3(125, 6, 341.5)
        ], { spacing: 0.2, size: 0.5, material: MATERIALS.skidMark, variance: 0.02 });
        await yieldIfBudgetExceeded();

        const tunnelPos = new THREE.Vector3(LOCATIONS.TRIGGERS.TUNNEL.x, 0, LOCATIONS.TRIGGERS.TUNNEL.z);
        const tunnel = ObjectGenerator.createStandardTunnel(6, 6, 24, 1, 1);
        tunnel.position.copy(tunnelPos);
        ctx.scene.add(tunnel);

        for (let i = 0; i < tunnel.userData.colliders.length; i++) {
            const c = tunnel.userData.colliders[i];
            const wPos = tunnelPos.clone();
            if (c.offset) wPos.add(c.offset);
            await SectorBuilder.addObstacle(ctx, {
                position: wPos,
                collider: { type: c.type as any, size: c.size, radius: c.radius },
                materialId: MaterialType.CONCRETE
            });
            await yieldIfBudgetExceeded();
        }

        // Create the explodeable bus, blocking the tunnel
        createExplodingBus(ctx);

        const ty = LOCATIONS.POIS.TRAIN_YARD;
        const fenceHeight = 3;

        await SectorBuilder.createFence(ctx, [
            new THREE.Vector3(ty.x - 60, 0, ty.z + 40),
            new THREE.Vector3(ty.x + 60, 0, ty.z + 40)
        ], 'mesh', fenceHeight, true);

        // North train-yard fence terminating diagonally into both sides of the tunnel opening
        await SectorBuilder.createFence(ctx, [
            new THREE.Vector3(ty.x - 60, 0, ty.z - 40),
            new THREE.Vector3(ty.x - 19, 0, ty.z - 40),
            new THREE.Vector3(134.5, 0, 355.5),
        ], 'mesh', fenceHeight, true);
        await SectorBuilder.createFence(ctx, [
            new THREE.Vector3(141.5, 0, 355.5),
            new THREE.Vector3(ty.x - 3, 0, ty.z - 40),
            new THREE.Vector3(ty.x + 60, 0, ty.z - 40)
        ], 'mesh', fenceHeight, true);

        await SectorBuilder.createFence(ctx, [
            new THREE.Vector3(ty.x - 60, 0, ty.z - 40),
            new THREE.Vector3(ty.x - 60, 0, ty.z - 6)
        ], 'mesh', fenceHeight, true);
        await SectorBuilder.createFence(ctx, [
            new THREE.Vector3(ty.x - 60, 0, ty.z),
            new THREE.Vector3(ty.x - 60, 0, ty.z + 40)
        ], 'mesh', fenceHeight, true);

        await SectorBuilder.createFence(ctx, [
            new THREE.Vector3(ty.x + 60, 0, ty.z - 40),
            new THREE.Vector3(ty.x + 60, 0, ty.z + 5),
        ], 'mesh', fenceHeight, true);
        await SectorBuilder.createFence(ctx, [
            new THREE.Vector3(ty.x + 60, 0, ty.z + 11),
            new THREE.Vector3(ty.x + 60, 0, ty.z + 40)
        ], 'mesh', fenceHeight, true);
        await yieldIfBudgetExceeded();

        const stationGround = new THREE.Mesh(new THREE.PlaneGeometry(120, 80), MATERIALS.asphalt);
        stationGround.rotation.x = -Math.PI / 2;
        stationGround.position.set(LOCATIONS.POIS.TRAIN_YARD.x, 0.025, LOCATIONS.POIS.TRAIN_YARD.z);
        stationGround.receiveShadow = true;
        scene.add(stationGround);

        await PathGenerator.createRailTrack(ctx, [
            new THREE.Vector3(-17, 0, 450),
            new THREE.Vector3(0, 0, 435),
            new THREE.Vector3(65, 0, 400),
            new THREE.Vector3(150, 0, 400),
            new THREE.Vector3(260, 0, 415),
        ]);
        await yieldIfBudgetExceeded();

        const locomotive = ObjectGenerator.createLocomotive();
        locomotive.position.set(LOCATIONS.POIS.TRAIN_YARD.x, -0.05, LOCATIONS.POIS.TRAIN_YARD.z);
        locomotive.rotation.y = -0.05;
        ctx.scene.add(locomotive);
        if (locomotive.userData.colliders) {
            for (const col of locomotive.userData.colliders) {
                SectorBuilder.addObstacle(ctx, {
                    mesh: locomotive,
                    position: locomotive.position.clone().add(col.offset || new THREE.Vector3()),
                    quaternion: locomotive.quaternion,
                    collider: col,
                    type: 'PoiCollider'
                });
            }
        }

        const cColors = [0x1a4a2a, 0x4a2a1a, 0x1a2a4a, 0x8b0000];
        const containersData = [
            { x: ty.x - 30, z: ty.z - 20, r: 0.1, c: cColors[0] },
            { x: ty.x - 28, z: ty.z - 17, r: 0.2, c: cColors[1] },
            { x: ty.x + 35, z: ty.z - 15, r: -0.1, c: cColors[2] },
            { x: ty.x + 40, z: ty.z + 10, r: Math.PI / 2 + 0.05, c: cColors[3] },
            { x: ty.x - 45, z: ty.z + 20, r: Math.PI / 2 - 0.1, c: cColors[0] }
        ];

        for (let i = 0; i < containersData.length; i++) {
            const data = containersData[i];
            const container = ObjectGenerator.createContainer(data.c, true);
            container.position.set(data.x, 0, data.z);
            container.rotation.y = data.r;
            scene.add(container);
            SectorBuilder.addObstacle(ctx, {
                mesh: container,
                collider: { type: ColliderType.BOX, size: new THREE.Vector3(6.0, 2.6, 2.4) }
            });
        }

        let forestPolygon = [
            new THREE.Vector3(37, 0, 44),
            new THREE.Vector3(36, 0, 30),
            new THREE.Vector3(103, 0, 30),
            new THREE.Vector3(99, 0, 67),
            new THREE.Vector3(76, 0, 43),
        ];

        await SectorBuilder.fillVegetation(ctx, VEGETATION_TYPE.SPRUCE, forestPolygon, 8);
        await yieldIfBudgetExceeded();

        forestPolygon = [
            new THREE.Vector3(-27, 0, 45),
            new THREE.Vector3(-27, 0, 80),
            new THREE.Vector3(57, 0, 89),
            new THREE.Vector3(82, 0, 110),
            new THREE.Vector3(85, 0, 147),
            new THREE.Vector3(55, 0, 177),
            new THREE.Vector3(123, 0, 148),
            new THREE.Vector3(123, 0, 115),
            new THREE.Vector3(109, 0, 115),
            new THREE.Vector3(101, 0, 96),
            new THREE.Vector3(96, 0, 78),
            new THREE.Vector3(70, 0, 55),
            new THREE.Vector3(32, 0, 55),
            new THREE.Vector3(24, 0, 37),
        ];
        await SectorBuilder.fillVegetation(ctx, [VEGETATION_TYPE.PINE, VEGETATION_TYPE.SPRUCE], forestPolygon, 12);
        await yieldIfBudgetExceeded();

        forestPolygon = [
            new THREE.Vector3(188, 0, 151),
            new THREE.Vector3(188, 0, 140),
            new THREE.Vector3(174, 0, 137),
            new THREE.Vector3(125, 0, 137),
            new THREE.Vector3(129, 0, 163),
            new THREE.Vector3(142, 0, 173),
        ];
        await SectorBuilder.fillVegetation(ctx, VEGETATION_TYPE.PINE, forestPolygon, 12);
        await yieldIfBudgetExceeded();

        forestPolygon = [
            new THREE.Vector3(128, 0, 200),
            new THREE.Vector3(65, 0, 234),
            new THREE.Vector3(68, 0, 253),
            new THREE.Vector3(68, 0, 253),
            new THREE.Vector3(100, 0, 253),
            new THREE.Vector3(100, 0, 237),
            new THREE.Vector3(122, 0, 237),
            new THREE.Vector3(122, 0, 253),
            new THREE.Vector3(138, 0, 253),
        ];
        await SectorBuilder.fillVegetation(ctx, VEGETATION_TYPE.BIRCH, forestPolygon, 12);
        await yieldIfBudgetExceeded();

        forestPolygon = [
            new THREE.Vector3(20, 0, 230),
            new THREE.Vector3(66, 0, 230),
            new THREE.Vector3(66, 0, 285),
            new THREE.Vector3(72, 0, 285),
            new THREE.Vector3(72, 0, 340),
            new THREE.Vector3(28, 0, 350),
        ];
        await SectorBuilder.fillVegetation(ctx, VEGETATION_TYPE.BIRCH, forestPolygon, 10);
        await yieldIfBudgetExceeded();

        forestPolygon = [
            new THREE.Vector3(145, 0, 198),
            new THREE.Vector3(147, 0, 218),
            new THREE.Vector3(175, 0, 218),
            new THREE.Vector3(175, 0, 239),
            new THREE.Vector3(175, 0, 255),
            new THREE.Vector3(192, 0, 255),
            new THREE.Vector3(192, 0, 239),
            new THREE.Vector3(210, 0, 239),
            new THREE.Vector3(210, 0, 255),
            new THREE.Vector3(240, 0, 255),
            new THREE.Vector3(240, 0, 285),
            new THREE.Vector3(180, 0, 285),
            new THREE.Vector3(180, 0, 333),
            new THREE.Vector3(250, 0, 333),
            new THREE.Vector3(270, 0, 300),
            new THREE.Vector3(276, 0, 252),
            new THREE.Vector3(227, 0, 187),
            new THREE.Vector3(203, 0, 172),
        ];
        await SectorBuilder.fillVegetation(ctx, VEGETATION_TYPE.BIRCH, forestPolygon, 8);
        await yieldIfBudgetExceeded();

        forestPolygon = [
            new THREE.Vector3(88, 0, 364),
            new THREE.Vector3(88, 0, 392),
            new THREE.Vector3(53, 0, 401),
            new THREE.Vector3(33, 0, 409),
            new THREE.Vector3(31, 0, 375),
        ];
        await SectorBuilder.fillVegetation(ctx, VEGETATION_TYPE.SPRUCE, forestPolygon, 8);
        await yieldIfBudgetExceeded();

        forestPolygon = [
            new THREE.Vector3(212, 0, 359),
            new THREE.Vector3(250, 0, 359),
            new THREE.Vector3(250, 0, 408),
            new THREE.Vector3(212, 0, 403),
        ];
        await SectorBuilder.fillVegetation(ctx, VEGETATION_TYPE.SPRUCE, forestPolygon, 8);
        await yieldIfBudgetExceeded();

        forestPolygon = [
            new THREE.Vector3(88, 0, 403),
            new THREE.Vector3(88, 0, 441),
            new THREE.Vector3(212, 0, 441),
            new THREE.Vector3(212, 0, 412),
            new THREE.Vector3(250, 0, 417),
            new THREE.Vector3(250, 0, 470),
            new THREE.Vector3(50, 0, 470),
            new THREE.Vector3(36, 0, 418),
            new THREE.Vector3(54, 0, 409),
        ];
        await SectorBuilder.fillVegetation(ctx, VEGETATION_TYPE.SPRUCE, forestPolygon, 8);
        await yieldIfBudgetExceeded();

        SectorBuilder.spawnDeadBody(ctx, 37, 44, EnemyType.WALKER, 0, true);

        // Dead civilian bodies with blood pools: 2 at SMU + scattered around town center
        const civilianCorpses: Array<[number, number, number]> = [
            // SMU
            [164, 104, 0.6],
            [170, 118, 2.3],
            // Town center (Church, Café, Pizzeria, Gym, ICA, main street)
            [154, 246, 1.1],
            [122, 256, 3.8],
            [191, 258, 0.4],
            [144, 274, 2.9],
            [164, 282, 4.7],
            [116, 286, 1.8],
            [178, 294, 5.2],
            [102, 312, 0.9]
        ];
        for (let i = 0; i < civilianCorpses.length; i++) {
            const [cx, cz, crot] = civilianCorpses[i];
            SectorBuilder.spawnDeadBody(ctx, cx, cz, 'HUMAN', crot, true);
        }

        SectorBuilder.spawnChest(ctx, 45, 45, ChestType.STANDARD);
        SectorBuilder.spawnChest(ctx, 110, 80, ChestType.STANDARD);
        SectorBuilder.spawnChest(ctx, LOCATIONS.POIS.CAFE.x, LOCATIONS.POIS.CAFE.z + 5, ChestType.STANDARD);

        SectorBuilder.spawnFamily(ctx, FamilyMemberID.LOKE, LOCATIONS.SPAWN.FAMILY.x, LOCATIONS.SPAWN.FAMILY.z, Math.PI, { following: false, found: false, visible: true });
    },

    setupContent: async (ctx: SectorBuildContext) => {
        if (ctx.isWarmup) return;

        // ZERO-GC FIX: Added ONCE bitmask to ensure triggers stop firing after touch
        SectorBuilder.addTriggers(ctx, [
            { id: ClueID.S0_START_TRACKS, position: LOCATIONS.TRIGGERS.START_TRACKS, radius: 10, type: TriggerType.CLUE, content: "clues.0.0.reaction", statusFlags: TriggerStatus.ACTIVE | TriggerStatus.ONCE, actions: [{ type: TriggerActionType.GIVE_REWARD, payload: { xp: 50 } }] },
            { id: ClueID.S0_BLOOD_STAINS, position: LOCATIONS.TRIGGERS.BLOOD_STAINS, radius: 10, type: TriggerType.CLUE, content: "clues.0.1.reaction", statusFlags: TriggerStatus.ACTIVE | TriggerStatus.ONCE, actions: [{ type: TriggerActionType.GIVE_REWARD, payload: { xp: 50 } }] },
            { id: ClueID.S0_THEY_MUST_BE_SCARED, position: LOCATIONS.TRIGGERS.CHAOS_HERE, radius: 8, type: TriggerType.CLUE, content: "clues.0.2.reaction", statusFlags: TriggerStatus.ACTIVE | TriggerStatus.ONCE, actions: [{ type: TriggerActionType.GIVE_REWARD, payload: { xp: 50 } }] },
            { id: ClueID.S0_STILL_TRACKING, position: LOCATIONS.TRIGGERS.STILL_TRACKING, radius: 15, type: TriggerType.CLUE, content: "clues.0.3.reaction", statusFlags: TriggerStatus.ACTIVE | TriggerStatus.ONCE, actions: [{ type: TriggerActionType.GIVE_REWARD, payload: { xp: 50 } }] },
            { id: ClueID.S0_TOWN_CENTER, position: LOCATIONS.TRIGGERS.TOWN_CENTER, radius: 80, type: TriggerType.CLUE, content: "clues.0.4.reaction", statusFlags: TriggerStatus.ACTIVE | TriggerStatus.ONCE, actions: [{ type: TriggerActionType.GIVE_REWARD, payload: { xp: 50 } }] },

            { id: PoiID.S0_BUILDING_ON_FIRE, position: LOCATIONS.POIS.SMU, size: { width: 80, depth: 80 }, type: TriggerType.POI, content: "pois.0.0.reaction", statusFlags: TriggerStatus.ACTIVE | TriggerStatus.ONCE, actions: [{ type: TriggerActionType.GIVE_REWARD, payload: { xp: 500 } }] },
            { id: PoiID.S0_CHURCH, position: LOCATIONS.POIS.CHURCH, size: { width: 42, depth: 42 }, type: TriggerType.POI, content: "pois.0.1.reaction", statusFlags: TriggerStatus.ACTIVE | TriggerStatus.ONCE, actions: [{ type: TriggerActionType.GIVE_REWARD, payload: { xp: 500 } }] },
            { id: PoiID.S0_CAFE, position: LOCATIONS.POIS.CAFE, size: { width: 45, depth: 45 }, type: TriggerType.POI, content: "pois.0.2.reaction", statusFlags: TriggerStatus.ACTIVE | TriggerStatus.ONCE, actions: [{ type: TriggerActionType.GIVE_REWARD, payload: { xp: 500 } }] },
            { id: PoiID.S0_PIZZERIA, position: LOCATIONS.POIS.PIZZERIA, size: { width: 38, depth: 38 }, type: TriggerType.POI, content: "pois.0.3.reaction", statusFlags: TriggerStatus.ACTIVE | TriggerStatus.ONCE, actions: [{ type: TriggerActionType.GIVE_REWARD, payload: { xp: 500 } }] },
            { id: PoiID.S0_GROCERY, position: LOCATIONS.POIS.GROCERY, size: { width: 45, depth: 60 }, type: TriggerType.POI, content: "pois.0.4.reaction", statusFlags: TriggerStatus.ACTIVE | TriggerStatus.ONCE, actions: [{ type: TriggerActionType.GIVE_REWARD, payload: { xp: 500 } }] },
            { id: PoiID.S0_GYM, position: LOCATIONS.POIS.GYM, size: { width: 65, depth: 45 }, type: TriggerType.POI, content: "pois.0.5.reaction", statusFlags: TriggerStatus.ACTIVE | TriggerStatus.ONCE, actions: [{ type: TriggerActionType.GIVE_REWARD, payload: { xp: 500 } }] },
            { id: PoiID.S0_TRAIN_YARD, position: LOCATIONS.POIS.TRAIN_YARD, size: { width: 150, depth: 110 }, type: TriggerType.POI, content: "pois.0.6.reaction", statusFlags: TriggerStatus.ACTIVE | TriggerStatus.ONCE, actions: [{ type: TriggerActionType.GIVE_REWARD, payload: { xp: 500 } }] },

            { id: SectorEventID.S0_TUNNEL_BLOCKED, position: LOCATIONS.TRIGGERS.BUS, radius: 15, type: TriggerType.EVENT, statusFlags: TriggerStatus.ACTIVE, actions: [] },

            {
                id: FamilyMemberID.LOKE,
                position: LOCATIONS.SPAWN.FAMILY,
                familyId: FamilyMemberID.LOKE,
                radius: 5,
                type: TriggerType.EVENT,
                statusFlags: TriggerStatus.ACTIVE | TriggerStatus.ONCE,
                actions: [{ type: TriggerActionType.START_CINEMATIC, payload: { familyId: FamilyMemberID.LOKE, dialogueId: 0, sectorId: 0 } }]
            }
        ]);
    },

    onSectorUpdate: ({ delta, simTime, renderTime, playerPos, gameState, sectorState, ctx, engine, ...events }) => {
        if (!sectorState.spawns) sectorState.spawns = {};

        if (!sectorState.spawns.initial && simTime - gameState.startTime > 0) {
            sectorState.spawns.initial = true;
            for (let i = 0; i < 3; i++) {
                if (events.spawnZombie) events.spawnZombie(EnemyType.WALKER, new THREE.Vector3(14, 0, 1));
            }
        }

        _v1.set(_forestHomeSMU.x, 0, _forestHomeSMU.z);
        if (!sectorState.spawns.forest_home_smu && playerPos.distanceToSquared(_v1) < 1600) {
            sectorState.spawns.forest_home_smu = true;
            for (let i = 0; i < 6; i++) {
                const type = Math.random() > 0.7 ? EnemyType.RUNNER : EnemyType.WALKER;
                const offX = (Math.random() - 0.5) * 30;
                const offZ = (Math.random() - 0.5) * 30;
                _spawnScratch.set(_forestHomeSMU.x + offX, 0, _forestHomeSMU.z + offZ);
                if (events.spawnZombie) events.spawnZombie(type, _spawnScratch);
            }
        }

        // SMU zombies: 1 Tank + 4 Runners + 3 Walkers guarding the courtyard
        _v1.set(LOCATIONS.POIS.SMU.x, 0, LOCATIONS.POIS.SMU.z);
        if (!sectorState.spawns.smu && playerPos.distanceToSquared(_v1) < 5625) {
            sectorState.spawns.smu = true;
            if (events.spawnZombie) {
                _spawnScratch.set(LOCATIONS.POIS.SMU.x + 16, 0, LOCATIONS.POIS.SMU.z - 2);
                events.spawnZombie(EnemyType.TANK, _spawnScratch);
                for (let i = 0; i < 4; i++) {
                    const ang = (i / 4) * Math.PI * 2 + 0.4;
                    _spawnScratch.set(LOCATIONS.POIS.SMU.x + 14 + Math.cos(ang) * 14, 0, LOCATIONS.POIS.SMU.z + Math.sin(ang) * 16);
                    events.spawnZombie(EnemyType.RUNNER, _spawnScratch);
                }
                for (let i = 0; i < 3; i++) {
                    const ang = (i / 3) * Math.PI * 2;
                    _spawnScratch.set(LOCATIONS.POIS.SMU.x + 10 + Math.cos(ang) * 18, 0, LOCATIONS.POIS.SMU.z + Math.sin(ang) * 18);
                    events.spawnZombie(EnemyType.WALKER, _spawnScratch);
                }
            }
        }

        // ZERO-GC FIX: Use pre-allocated flat array, eliminating array and closure allocations
        const bLen = BUILDING_POIS.length;
        for (let idx = 0; idx < bLen; idx++) {
            const poi = BUILDING_POIS[idx];
            if (!sectorState.spawns[poi.name]) {
                _v1.set(poi.pos.x, 0, poi.pos.z);
                if (playerPos.distanceToSquared(_v1) < 5625) {
                    sectorState.spawns[poi.name] = true;
                    for (let i = 0; i < poi.count; i++) {
                        let type: EnemyType = EnemyType.WALKER;
                        if (poi.isMixed) type = Math.random() > 0.8 ? EnemyType.RUNNER : EnemyType.WALKER;
                        else if (poi.type) type = poi.type;

                        const offX = (Math.random() - 0.5) * 20;
                        const offZ = (Math.random() - 0.5) * 20;
                        _spawnScratch.set(poi.pos.x + offX, 0, poi.pos.z + offZ);
                        if (events.spawnZombie) events.spawnZombie(type, _spawnScratch);
                    }
                }
            }
        }

        _v1.set(_townCenterWoods.x, 0, _townCenterWoods.z);
        if (!sectorState.spawns.town_forest && playerPos.distanceToSquared(_v1) < 5625) {
            sectorState.spawns.town_forest = true;
            for (let i = 0; i < 8; i++) {
                let type = EnemyType.WALKER;
                const rand = Math.random();
                if (rand > 0.8) type = EnemyType.TANK;
                else if (rand > 0.9) type = EnemyType.BLOATER;
                else if (rand > 0.7) type = EnemyType.RUNNER;

                const offX = (Math.random() - 0.5) * 40;
                const offZ = (Math.random() - 0.5) * 40;
                _spawnScratch.set(_townCenterWoods.x + offX, 0, _townCenterWoods.z + offZ);
                if (events.spawnZombie) events.spawnZombie(type, _spawnScratch);
            }
        }

        if (events.spawnParticle) {
            const interval = 80;
            if (simTime - (sectorState.lastSmokeTime || 0) > interval) {
                sectorState.lastSmokeTime = simTime;
                const tPos = LOCATIONS.POIS.TRAIN_YARD;
                const yRot = -0.05;
                const localX = 6, localY = 7.0, localZ = 0;
                const wx = tPos.x + (localX * Math.cos(yRot) - localZ * Math.sin(yRot));
                const wz = tPos.z + (localX * Math.sin(yRot) + localZ * Math.cos(yRot));

                events.spawnParticle(wx, localY, wz, FXParticleType.BLACK_SMOKE, 1);
            }
        }

        // Rubble / Tire physics update
        const eventState = sectorState.eventStates?.[0];
        if (eventState) {
            _activeMeshCount = 0;
            const busRubble = (ctx as any).busRubble;
            const busTires = (ctx as any).busTires;

            if (busRubble && busRubble.userData.active) _activeMeshesScratch[_activeMeshCount++] = busRubble;
            if (busTires && busTires.userData.active) _activeMeshesScratch[_activeMeshCount++] = busTires;

            const explosionTime = eventState[KEYS.busExplosionTime] || 0;
            const elapsed = renderTime - explosionTime;

            for (let mIdx = 0; mIdx < _activeMeshCount; mIdx++) {
                const rubble = _activeMeshesScratch[mIdx];
                const isTire = rubble === busTires;
                const rubbleWeight = isTire ? 35.0 : 75.0;
                const bouncy = isTire ? 0.5 : 0.2;
                const data = rubble.userData;
                let stillMoving = false;

                for (let i = 0; i < rubble.count; i++) {
                    const ix = i * 3;

                    const streamer = engine?.systems.worldStreamer;
                    const groundY = (streamer && streamer.getGroundHeight)
                        ? streamer.getGroundHeight(data.positions[ix], data.positions[ix + 2])
                        : 0.1;
                    const minHeight = groundY + (isTire ? 0.8 : 0.2);

                    const isAboveGround = data.positions[ix + 1] > minHeight;
                    const hasVelY = Math.abs(data.velocities[ix + 1]) > 0.1;
                    const hasVelX = Math.abs(data.velocities[ix]) > 0.1;
                    const hasVelZ = Math.abs(data.velocities[ix + 2]) > 0.1;

                    if (isAboveGround || hasVelY || hasVelX || hasVelZ) {
                        stillMoving = true;
                        const safeDelta = Math.min(delta, 0.05);

                        data.velocities[ix + 1] -= rubbleWeight * safeDelta;
                        data.positions[ix] += data.velocities[ix] * safeDelta;
                        data.positions[ix + 1] += data.velocities[ix + 1] * safeDelta;
                        data.positions[ix + 2] += data.velocities[ix + 2] * safeDelta;

                        if (data.positions[ix + 1] <= minHeight) {
                            data.positions[ix + 1] = minHeight;
                            data.velocities[ix] *= 0.6;
                            data.velocities[ix + 2] *= 0.6;
                            data.velocities[ix + 1] *= -bouncy;

                            if (data.spin) {
                                data.spin[ix] *= 0.6;
                                data.spin[ix + 1] *= 0.6;
                                data.spin[ix + 2] *= 0.6;
                            }

                            if (data.hasLanded && !data.hasLanded[i] && events.playSound && explosionTime) {
                                if (simTime - explosionTime < 10000) {
                                    if (!isTire || Math.abs(data.velocities[ix + 1]) > 2) {
                                        events.playSound(isTire ? SoundID.BODY_FALL_SNOW : SoundID.IMPACT_METAL);
                                    }
                                }
                                if (Math.abs(data.velocities[ix + 1]) < 2) data.hasLanded[i] = 1;
                            }
                        }

                        if (data.rotations && data.spin) {
                            data.rotations[ix] += data.spin[ix] * safeDelta;
                            data.rotations[ix + 1] += data.spin[ix + 1] * safeDelta;
                            data.rotations[ix + 2] += data.spin[ix + 2] * safeDelta;
                        }

                        _position.set(data.positions[ix], data.positions[ix + 1], data.positions[ix + 2]);
                        if (data.rotations) {
                            _rotation.set(data.rotations[ix], data.rotations[ix + 1], data.rotations[ix + 2]);
                            _quat.setFromEuler(_rotation);
                        } else {
                            _quat.set(0, 0, 0, 1);
                        }

                        if (isTire) {
                            _scale.set(1, 1, 1);
                        } else {
                            const s = data.scales ? data.scales[i] : 1.0;
                            const type = i % 3;
                            if (type === 0) _scale.set(4.0 * s, 0.4 * s, 6.0 * s);
                            else if (type === 1) _scale.set(1.5 * s, 0.5 * s, 10.0 * s);
                            else _scale.set(1.5 * s, 1.5 * s, 1.5 * s);
                        }

                        _matrix.compose(_position, _quat, _scale);
                        rubble.setMatrixAt(i, _matrix);
                    }
                }
                rubble.instanceMatrix.needsUpdate = true;
                if (!stillMoving || elapsed > 15000) {
                    data.active = false;
                }
                _activeMeshesScratch[mIdx] = null as any;
            }
        }
    },

    events: [busExplosionEvent]
};