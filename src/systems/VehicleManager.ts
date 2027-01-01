import * as THREE from 'three';
import { GameSessionLogic } from '../game/session/GameSessionLogic';
import { VehicleSounds } from '../utils/audio/AudioLib';
import { audioEngine } from '../utils/audio/AudioEngine';
import { EnemyManager } from '../entities/enemies/EnemyManager';
import { EnemyDeathState } from '../entities/enemies/EnemyTypes';
import { VehicleDef } from '../content/vehicles';
import { FLASHLIGHT } from '../content/constants';
import { NoiseType, NOISE_RADIUS } from '../entities/enemies/EnemyTypes';
import { VehicleState, VehicleNodes, VehicleTypes, VehicleEngineState, VehicleImpactIntensity, VehicleWaterState } from '../entities/vehicles/VehicleTypes';
import { GEOMETRY, MATERIALS } from '../utils/assets';
import { SystemID } from './SystemID';
import { InputAction } from '../core/engine/InputManager';

const HIT_COOLDOWN_MS = 350;
const SPEED_SQ_PUSH = 1.0;

const _toEnemy = new THREE.Vector3();
const _knockDir = new THREE.Vector3();
const _forward = new THREE.Vector3();
const _dismountDir = new THREE.Vector3();

// Zero-GC context bridge for EnemyManager physics
const _vehicleKnockbackCtx: any = {
    worldStreamer: null,
    handleEnemyHit: null,
    scene: null,
    engine: null,
    particles: null
};

export const VehicleManager = {
    systemId: SystemID.VEHICLE_MANAGER,
    id: 'vehicle_manager',

    handleEngineSounds: (state: any, def: VehicleDef) => {
        const vState = state.vehicle;
        if (vState.engineVoiceIdx === -1) return;

        const speed = vState.speed || 0;
        const throttle = vState.throttle || 0;

        // Dynamic RPM simulation: Idle + (Throttle * 0.5) + (Speed * 0.015)
        const rpm = 0.15 + (Math.abs(throttle) * 0.45) + (speed / Math.max(15, def.maxSpeed)) * 0.55;
        VehicleSounds.updateEngine(vState.engineVoiceIdx, Math.min(1.0, rpm), def.category);
    },

    tick: (session: GameSessionLogic, playerGroup: THREE.Group, delta: number, simTime: number, renderTime: number) => {
        const state = session.state;
        const input = session.engine.input.state;

        // 1. Enter / Exit Logic
        const engineState = state.vehicle.engineState as VehicleEngineState;
        const isRunning = state.vehicle.active && engineState === VehicleEngineState.RUNNING;
        const vehicle = state.vehicle.mesh;

        if (state.vehicle.active && vehicle) {
            const def = vehicle.userData.vehicleDef;
            const vState = state.vehicle; // O(1) Ref

            const vInstState = vehicle.userData.state as VehicleState | undefined;
            const isWaterDestroyed = !!vInstState?.waterDestroyed;

            if (!isWaterDestroyed) {
                if (engineState === VehicleEngineState.OFF) {
                    state.vehicle.engineState = VehicleEngineState.STARTING;
                    state.vehicle.engineStartTime = simTime;
                    state.vehicle.engineVoiceIdx = VehicleSounds.startEngine(def.category);
                }

                if (engineState === VehicleEngineState.STARTING && simTime - state.vehicle.engineStartTime > 800) {
                    state.vehicle.engineState = VehicleEngineState.RUNNING;
                }
            }

            // Always allow exiting a water-destroyed/sinking vehicle even after its engine dies!
            if (input.actions[InputAction.INTERACT] && !state.inputState.eDepressed && (engineState !== VehicleEngineState.OFF || isWaterDestroyed)) {
                VehicleManager.exitVehicle(playerGroup, vehicle, state, def);
            }

            // 2. Collision Logic (OPTIMIZED - Using direct state)
            if (engineState !== VehicleEngineState.OFF && !isWaterDestroyed) {
                VehicleManager.handleEngineSounds(state, def);
                const vel = vState.velocity;
                VehicleManager.handleEnemyCollisions(vehicle, vel, def, session, delta, simTime, renderTime);
                VehicleManager.handleObstacleCollisions(vehicle, vel, def, session);

                // --- ENGINE & MOVEMENT NOISE ---
                const speedSq = vel.lengthSq();
                const noiseType = speedSq > 5 ? NoiseType.VEHICLE_DRIVE : NoiseType.VEHICLE_IDLE;
                const noiseRadius = NOISE_RADIUS[noiseType];

                if (simTime - vState._lastNoiseTime > 500) {
                    session.makeNoise(vehicle.position, noiseType, noiseRadius);
                    vState._lastNoiseTime = simTime;
                }
            }
        }
    },

    discoverNodes: (vehicle: THREE.Object3D): VehicleNodes => {
        const nodes = VehicleTypes.createNodes();
        nodes.visualMesh = vehicle.children[0] || null;

        vehicle.traverse((child: any) => {
            if (child.userData.chassis) nodes.chassis = child;
            if (child.name === 'headlights') {
                if (child.material && child.material.clone) {
                    child.material = child.material.clone();
                }
                nodes.headlights = child;
            }
            if (child.name.includes('brake_light')) {
                if (!nodes.brakeLights) nodes.brakeLights = [];
                nodes.brakeLights.push(child);
            }
            if (child.name === 'siren_blue') nodes.sirenBlue = child;
            if (child.name === 'siren_red') nodes.sirenRed = child;
            if (child.name.includes('wheel')) nodes.wheels.push(child);
        });

        // Clone one dedicated brake/tail light material per vehicle so each car turns on/off & blinks independently
        if (nodes.brakeLights && nodes.brakeLights.length > 0) {
            const firstMat = nodes.brakeLights[0].material as THREE.MeshStandardMaterial;
            if (firstMat && firstMat.clone) {
                const perVehicleBrakeMat = firstMat.clone();
                perVehicleBrakeMat.emissiveIntensity = 0;
                for (let i = 0; i < nodes.brakeLights.length; i++) {
                    nodes.brakeLights[i].material = perVehicleBrakeMat;
                }
            }
        }

        // GC FIX: Pre-allocate brake glow decal once
        const def = vehicle.userData.vehicleDef as VehicleDef;
        const glowMesh = new THREE.Mesh(GEOMETRY.fakeBrakeGlow, MATERIALS.brakeGlow);
        let rearZ = def ? -(def.size.z / 2) : -2;
        if (nodes.brakeLights && nodes.brakeLights[0]) {
            rearZ = nodes.brakeLights[0].position.z;
        }
        glowMesh.position.set(0, 0.1, rearZ - 0.2);
        glowMesh.visible = false;
        vehicle.add(glowMesh);
        nodes.brakeGlow = glowMesh;

        return nodes;
    },

    enterVehicle: (
        playerGroup: THREE.Group,
        vehicle: THREE.Object3D,
        state: any,
        def: VehicleDef
    ) => {
        // Cannot re-enter a drowned/submerged wreck
        if (vehicle.userData.state?.waterDestroyed) return;

        // 1. Ensure DOD structures exist on the vehicle instance
        if (!vehicle.userData.state) {
            vehicle.userData.state = VehicleTypes.createState();
        }
        if (!vehicle.userData.nodes) {
            vehicle.userData.nodes = VehicleManager.discoverNodes(vehicle);
        }

        const vState = vehicle.userData.state as VehicleState;
        const vNodes = vehicle.userData.nodes as VehicleNodes;

        // 2. Point Global G to this vehicle's buffers
        state.vehicle.mesh = vehicle;
        state.vehicle.nodes = vNodes;

        // Zero-GC Transfer: Copy properties from instance to GameSessionState active buffer
        state.vehicle.type = def.type;
        state.vehicle.active = true;
        state.vehicle.engineState = VehicleEngineState.RUNNING;
        // Never keep swimming/wading state after boarding a boat/vehicle!
        state.player.isSwimming = false;
        state.player.isWading = false;

        // Link reference values
        state.vehicle.velocity = vState.velocity;
        state.vehicle.angularVelocity = vState.angularVelocity;
        state.vehicle.speed = vState.speed;
        state.vehicle.throttle = vState.throttle;
        state.vehicle.suspY = vState.suspY;
        state.vehicle.suspVelY = vState.suspVelY;

        vState.velocity.set(0, 0, 0);
        vState.angularVelocity.set(0, 0, 0);

        // Hide only visual children of playerGroup (NEVER set playerGroup.visible = false!)
        // so PLAYER_RIM_LIGHT stays in Three.js's active light graph with intensity = 0,
        // keeping NUM_POINT_LIGHTS constant and preventing a massive synchronous shader recompile on first vehicle entry!
        for (let i = 0; i < playerGroup.children.length; i++) {
            const child = playerGroup.children[i];
            if (child.name === 'PLAYER_RIM_LIGHT') {
                const rim = child as THREE.PointLight;
                if (rim.userData._origIntensity === undefined) {
                    rim.userData._origIntensity = rim.intensity;
                }
                rim.intensity = 0;
            } else if (child.name !== FLASHLIGHT.name) {
                child.visible = false;
            }
        }

        vehicle.userData.isInteractable = false;

        const headlight = (playerGroup.userData.flashlightRef as THREE.SpotLight | undefined)
            || (playerGroup.getObjectByName(FLASHLIGHT.name) as THREE.SpotLight);
        if (headlight) {
            playerGroup.userData.flashlightRef = headlight;
            let frontZ = 0;
            let lightY = 0;

            if (vNodes.headlights) {
                // If headlights mesh is found, use its local Z position
                frontZ = vNodes.headlights.position.z;
                lightY = vNodes.headlights.position.y;
            } else {
                // Fallback: Use data-driven size from def to stay in local space
                frontZ = def.size.z * 0.5;
                lightY = def.size.y * 0.4;
            }

            headlight.position.set(0, lightY, frontZ + 0.2);
            headlight.target.position.set(0, lightY, frontZ + 20);
            headlight.updateMatrix();

            const mountTarget = vNodes.chassis || vehicle;
            mountTarget.add(headlight);
            if (headlight.target) mountTarget.add(headlight.target);

            const isFlashlightOn = !!(state?.ui?.flashlightOn);
            headlight.intensity = isFlashlightOn ? FLASHLIGHT.intensity * 2.0 : 0;
            headlight.distance = FLASHLIGHT.distance * 2.0;
            headlight.angle = Math.PI / 4;
            if (headlight.userData.beamCone) {
                headlight.userData.beamCone.visible = false;
            }

            headlight.updateMatrixWorld(true);
            if (headlight.target) headlight.target.updateMatrixWorld(true);
        }
    },

    exitVehicle: (
        playerGroup: THREE.Group,
        vehicle: THREE.Object3D,
        state: any,
        def: VehicleDef
    ) => {
        state.inputState.eDepressed = true;
        state.vehicle.active = false;
        state.vehicle.mesh = null;
        state.vehicle.nodes = null;
        state.vehicle.type = 0; // STATION_WAGON (0)
        state.vehicle.speed = 0;
        state.vehicle.engineState = VehicleEngineState.OFF;

        const vState = vehicle.userData.state as VehicleState;

        if (vState && vState.engineVoiceIdx !== -1) {
            audioEngine.stopVoice(vState.engineVoiceIdx);
            vState.engineVoiceIdx = -1;
        }
        if (state.vehicle.engineVoiceIdx !== undefined && state.vehicle.engineVoiceIdx !== -1) {
            audioEngine.stopVoice(state.vehicle.engineVoiceIdx);
            state.vehicle.engineVoiceIdx = -1;
        }
        if (state.vehicle.skidVoiceIdx !== undefined && state.vehicle.skidVoiceIdx !== -1) {
            audioEngine.stopVoice(state.vehicle.skidVoiceIdx);
            state.vehicle.skidVoiceIdx = -1;
        }

        VehicleSounds.playExit(def.category);

        _dismountDir.set(def.dismountOffset.x, def.dismountOffset.y, def.dismountOffset.z)
            .applyQuaternion(vehicle.quaternion);
        playerGroup.position.copy(vehicle.position).add(_dismountDir);

        // If exiting a sinking or submerged vehicle, spawn at the vehicle's underwater depth
        // so the player (and following family members) naturally swim up to the surface!
        const isUnderwaterExit = !!(vState && (vState.waterState >= VehicleWaterState.SINKING || vehicle.position.y < -0.25));
        if (isUnderwaterExit) {
            playerGroup.position.y = Math.min(-0.35, vehicle.position.y + 0.55);
            state.player.isSwimming = true;
            state.player.isWading = false;
        } else {
            playerGroup.position.y = Math.max(0, vehicle.position.y);
        }

        playerGroup.visible = true;
        for (let i = 0; i < playerGroup.children.length; i++) {
            const child = playerGroup.children[i];
            if (child.name === 'PLAYER_RIM_LIGHT') {
                const rim = child as THREE.PointLight;
                rim.intensity = rim.userData._origIntensity ?? 2.4;
            } else if (child.name !== FLASHLIGHT.name) {
                child.visible = true;
            }
        }

        const headlight = (playerGroup.userData.flashlightRef as THREE.SpotLight | undefined)
            || (vehicle.getObjectByName(FLASHLIGHT.name) as THREE.SpotLight);
        if (headlight) {
            const playerBodyForLight = playerGroup.children.find(c => c.userData?.isBody) || playerGroup;
            const lightBodyOffsetY = playerBodyForLight === playerGroup ? 0 : (playerBodyForLight.userData?.baseY ?? playerBodyForLight.position.y);
            playerBodyForLight.add(headlight);
            headlight.position.set(FLASHLIGHT.position.x, FLASHLIGHT.position.y - lightBodyOffsetY, FLASHLIGHT.position.z);

            if (headlight.target) {
                playerBodyForLight.add(headlight.target);
                headlight.target.position.set(
                    FLASHLIGHT.targetPosition.x,
                    FLASHLIGHT.targetPosition.y - lightBodyOffsetY,
                    FLASHLIGHT.targetPosition.z
                );
                headlight.target.updateMatrix();
            }

            const isFlashlightOn = !!(state?.ui?.flashlightOn);
            headlight.intensity = isFlashlightOn ? FLASHLIGHT.intensity : 0;
            headlight.distance = FLASHLIGHT.distance;
            headlight.angle = FLASHLIGHT.angle;
            if (headlight.userData.beamCone) {
                headlight.userData.beamCone.visible = isFlashlightOn;
            }

            playerGroup.updateMatrix();
            playerGroup.updateMatrixWorld(true);
            headlight.updateMatrixWorld(true);
            if (headlight.target) headlight.target.updateMatrixWorld(true);
        }

        const vNodes = vehicle.userData.nodes as VehicleNodes;
        if (vNodes?.brakeGlow) {
            vNodes.brakeGlow.visible = false;
        }

        // Water-destroyed/sunken vehicles become permanent wrecks (cannot be re-entered)
        vehicle.userData.isInteractable = !(vState && vState.waterDestroyed);
    },

    handleEnemyCollisions: (
        vehicle: THREE.Object3D,
        vel: THREE.Vector3,
        def: VehicleDef,
        session: GameSessionLogic,
        delta: number,
        simTime: number,
        renderTime: number
    ) => {
        const vState = vehicle.userData.state as VehicleState;
        if (!vState) return;
        const speedSq = vel.lengthSq();
        if (speedSq < SPEED_SQ_PUSH) return;

        const state = session.state;
        const hitRadius = (def.size.x > def.size.z ? def.size.x : def.size.z) * 0.5 + 1.0;

        // --- THE PLOW OFFSET ---
        // Project the knockback center slightly in front of the vehicle
        // so enemies are pushed forward and sideways, not pulled in from behind.
        _knockDir.copy(vel).normalize();
        if (_knockDir.lengthSq() < 0.01) {
            const elements = vehicle.matrixWorld.elements;
            _forward.set(elements[8], elements[9], elements[10]).normalize();
            _knockDir.copy(_forward);
        }

        _toEnemy.copy(vehicle.position).addScaledVector(_knockDir, 1.0);

        // --- WORLD STREAMER ENEMY LOOKUP ---
        // Look around the *front* of the vehicle
        const streamer = session.systems.worldStreamer;
        const enPool = streamer.getEnemyPool();
        const enPoolIdx = enPool.nextIndex();
        streamer.getNearbyEnemies(_toEnemy.x, _toEnemy.z, hitRadius, enPoolIdx);

        const enemies = enPool.getPool(enPoolIdx);
        const eCount = enPool.getCount(enPoolIdx);

        let hitAnyone = false;
        let isHeavyHit = false;
        const speedMS = Math.sqrt(speedSq);
        const speedKmh = speedMS * 3.6;

        // Mass ratio determines how easily the vehicle bowls over enemies
        const massRatio = (def.mass * 0.001);

        for (let i = 0; i < eCount; i++) {
            const e = enemies[i];
            if (e.deathState !== EnemyDeathState.ALIVE) continue;

            const vdx = e.mesh.position.x - _toEnemy.x;
            const vdz = e.mesh.position.z - _toEnemy.z;
            const distSq = vdx * vdx + vdz * vdz;
            const collisionRad = (hitRadius * 0.7) + e.widthScale * e.originalScale;

            if (distSq > collisionRad * collisionRad) continue;

            const lastHit = e.lastVehicleHit;
            if (simTime - lastHit < HIT_COOLDOWN_MS) continue;
            e.lastVehicleHit = simTime;
            hitAnyone = true;

            // Prepare context for EnemyManager
            _vehicleKnockbackCtx.worldStreamer = session.systems.worldStreamer;
            _vehicleKnockbackCtx.handleEnemyHit = state.handleEnemyHit;
            _vehicleKnockbackCtx.scene = session.engine.scene;
            _vehicleKnockbackCtx.engine = session.engine;
            _vehicleKnockbackCtx.particles = state.combat.particles;

            // Execute the single-target impact handler
            EnemyManager.ramEnemies(
                e,
                _knockDir,
                speedMS,
                def,
                state,
                session,
                delta,
                simTime,
                renderTime
            );

            if (speedKmh > 30) isHeavyHit = true;
        }

        if (hitAnyone) {
            if (isHeavyHit) {
                vState.suspVelY += 2.0;
                VehicleSounds.playImpact(isHeavyHit ? VehicleImpactIntensity.HEAVY : VehicleImpactIntensity.LIGHT, vehicle.position);
            }
        }
    },

    handleObstacleCollisions: (
        vehicle: THREE.Object3D,
        vel: THREE.Vector3,
        def: VehicleDef,
        session: GameSessionLogic,
    ) => {
        const state = session.state;
        const hitRadius = (def.size.x > def.size.z ? def.size.x : def.size.z) * 0.5;

        // --- WORLD STREAMER OBSTACLE LOOKUP ---
        const streamer = session.systems.worldStreamer;
        const obsPool = streamer.getObstaclePool();
        const obsPoolIdx = obsPool.nextIndex();
        streamer.getNearbyObstacles(vehicle.position.x, vehicle.position.z, hitRadius + 2.0, obsPoolIdx);

        const obstacles = obsPool.getPool(obsPoolIdx);
        const oCount = obsPool.getCount(obsPoolIdx);

        for (let i = 0; i < oCount; i++) {
            const obs = obstacles[i];
            if (obs.mesh === vehicle) continue;

            const obsPos = obs.position;
            _toEnemy.subVectors(vehicle.position, obsPos);
            _toEnemy.y = 0;
            const distSq = _toEnemy.lengthSq();
            const combinedRad = hitRadius + (obs.radius || 2.0);

            if (distSq < combinedRad * combinedRad && distSq > 0.01) {
                const dist = Math.sqrt(distSq);
                const overlap = combinedRad - dist;

                _toEnemy.normalize();
                vehicle.position.addScaledVector(_toEnemy, overlap * 0.6);

                const impactDot = vel.dot(_toEnemy);
                if (impactDot < 0) {
                    vel.addScaledVector(_toEnemy, -impactDot * 1.2);
                }

                const vState = vehicle.userData.state as VehicleState;
                if (vState) vState.suspVelY += impactDot < 0 ? -impactDot * 0.5 : impactDot * 0.5;
                vel.multiplyScalar(0.85);

                const impactSpeed = Math.abs(impactDot);
                if (impactSpeed > 2.0) {
                    VehicleSounds.playImpact(impactSpeed > 10.0 ? VehicleImpactIntensity.HEAVY : VehicleImpactIntensity.LIGHT, vehicle.position);
                }
            }
        }
    }
};
