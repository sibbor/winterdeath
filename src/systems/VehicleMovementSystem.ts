import * as THREE from 'three';
import { System, SystemID } from './System';
import { GameSessionLogic } from '../game/session/GameSessionLogic';
import { FXSystem } from './FXSystem';
import { FXParticleType } from '../types/FXTypes';
import { VehicleSounds, GamePlaySounds } from '../utils/audio/AudioLib';
import { audioEngine } from '../utils/audio/AudioEngine';
import { VehicleDef } from '../content/vehicles';
import { MaterialType } from '../content/environment';
import { VehicleManager } from './VehicleManager';
import { _buoyancyResult, WaterSplashType } from './WaterSystem';
import { KMH_TO_MS, COMBAT, FLASHLIGHT } from '../content/constants';
import { VehicleState, VehicleNodes, VehicleTypes, VehicleDrivetrain, VehicleCategory, VehicleEngineState, VehicleID, VehicleWaterState } from '../entities/vehicles/VehicleTypes';
import { StatID } from '../types/CareerStats';
import { DamageType, DamageID } from '../entities/player/CombatTypes';
import { StatusEffectID } from '../types/StatusEffects';
import { SoundID } from '../utils/audio/AudioTypes';
import { InputAction } from '../core/engine/InputManager';
import { RuntimeStressHarness } from '../utils/debug/RuntimeStressHarness';

// --- PERFORMANCE SCRATCHPADS ---
const _v1 = new THREE.Vector3();
const _forward = new THREE.Vector3();
const _right = new THREE.Vector3();

export class VehicleMovementSystem implements System {
    readonly systemId = SystemID.VEHICLE_MOVEMENT;
    id = 'vehicle_movement';
    isFixedStep = true;

    constructor(private playerGroup: THREE.Group) {
    }

    update(session: GameSessionLogic, delta: number, simTime: number, renderTime: number) {
        // --- VINTERDÖD LIFECYCLE GUARD ---
        if (!session?.sectorCtx) return;

        VehicleManager.tick(session, this.playerGroup, delta, simTime, renderTime);

        const state = session.state;
        const input = session.engine.input.state;

        const interactables = session.sectorCtx.interactables;
        if (!interactables) return;

        const len = interactables.length;
        for (let i = 0; i < len; i++) {
            const obj = interactables[i];
            if (!obj) continue;

            const def = obj.userData.vehicleDef;
            if (def) {
                const isActive = (state.vehicle.active && state.vehicle.mesh === obj);

                this.handleVehiclePhysics(
                    obj,
                    this.playerGroup,
                    isActive ? input : null,
                    state,
                    delta,
                    session,
                    renderTime,
                    def
                );
            }
        }

        // Ensure engine sounds/state are reset if no vehicle is currently active
        const hasActiveVehicle = state.vehicle.active;
        if (!hasActiveVehicle && state.vehicle.engineState !== VehicleEngineState.OFF) {
            state.vehicle.engineState = VehicleEngineState.OFF;
            state.vehicle.speed = 0;
            state.vehicle.throttle = 0;

            const vState = state.vehicle as any as VehicleState;
            if (vState) {
                if (vState.engineVoiceIdx !== -1) {
                    audioEngine.stopVoice(vState.engineVoiceIdx);
                    vState.engineVoiceIdx = -1;
                }
                if (vState.skidVoiceIdx !== -1) {
                    audioEngine.stopVoice(vState.skidVoiceIdx);
                    vState.skidVoiceIdx = -1;
                }
            }
        }
    }

    private handleVehiclePhysics(
        vehicle: THREE.Object3D,
        playerGroup: THREE.Group,
        input: any | null,
        state: any,
        delta: number,
        session: GameSessionLogic,
        renderTime: number,
        def: VehicleDef
    ) {
        if (!vehicle.userData.state) vehicle.userData.state = VehicleTypes.createState();
        if (!vehicle.userData.nodes) vehicle.userData.nodes = VehicleManager.discoverNodes(vehicle);

        const vState = vehicle.userData.state as VehicleState;
        const vNodes = vehicle.userData.nodes as VehicleNodes;
        const isActive = (state.vehicle.active && state.vehicle.mesh === vehicle);

        const dt = delta > 0.1 ? 0.1 : delta;
        const fpsRatio = dt * 60;

        const vel = vState.velocity;
        const angVel = vState.angularVelocity;

        const elements = vehicle.matrixWorld.elements;
        _right.set(elements[0], elements[1], elements[2]).normalize();
        _forward.set(elements[8], elements[9], elements[10]).normalize();

        const isBoat = def.category === VehicleCategory.BOAT;
        const water = session.engine.systems.water;

        // --- NON-BOAT WATER SUBMERSION, SHORT-CIRCUIT & SINKING STATE MACHINE ---
        // Runs even when input === null so abandoned sinking vehicles finish sinking and bubbling!
        let inDeepWater = false;
        let waterGroundY = 0;
        let waterSurfaceY = 0.35;
        if (!isBoat && water && water.sampleWaterStatic(vehicle.position.x, vehicle.position.z)) {
            waterGroundY = _buoyancyResult.groundY;
            waterSurfaceY = _buoyancyResult.baseWaterLevel;
            inDeepWater = _buoyancyResult.flatDepth > 0.65;

            if (inDeepWater && vState.waterState === VehicleWaterState.DRY) {
                vState.waterState = VehicleWaterState.SINKING;
                vState.waterDestroyed = true;
                vState.lightShortTimer = 0.75; // Erratic flicker before permanently shorting out
                vState.bubbleTimer = 0;

                const impactSpeed = Math.sqrt(vel.x * vel.x + vel.z * vel.z);
                const massFactor = Math.max(0.65, Math.min(2.2, (def.mass || 1500) / 1500));
                const splashIntensity = Math.max(0.85, Math.min(3.4, (0.75 + impactSpeed * 0.14) * massFactor));
                water.emitSplash(WaterSplashType.VEHICLE_PLUNGE, vehicle.position.x, vehicle.position.z, renderTime, splashIntensity);

                // Kill engine immediately with short-circuit sparks & hiss
                if (vState.engineVoiceIdx !== -1) {
                    audioEngine.stopVoice(vState.engineVoiceIdx, 0.15);
                    vState.engineVoiceIdx = -1;
                }
                if (vState.skidVoiceIdx !== -1) {
                    audioEngine.stopVoice(vState.skidVoiceIdx, 0.08);
                    vState.skidVoiceIdx = -1;
                }
                if (isActive) {
                    state.vehicle.engineState = VehicleEngineState.OFF;
                    state.vehicle.speed = 0;
                    state.vehicle.throttle = 0;
                } else {
                    vehicle.userData.isInteractable = false;
                }

                // Electrical short-circuit sparks & steam at the engine hood
                const hoodX = vehicle.position.x + _forward.x * (def.size.z * 0.35);
                const hoodZ = vehicle.position.z + _forward.z * (def.size.z * 0.35);
                audioEngine.playSpatialSound(SoundID.STEAM_HISS, vehicle.position, 0.8, 55);
                FXSystem.spawnParticle(session.engine.scene, state.combat.particles, hoodX, waterSurfaceY + 0.4, hoodZ, FXParticleType.SPARK, 10, undefined, undefined, 0x77eeff, 0.9);
            }
        }

        const isSinkingOrSubmerged = vState.waterState >= VehicleWaterState.SINKING;

        let throttle = 0;
        let steer = 0;
        let handbrake = false;

        if (input && !vState.waterDestroyed) {
            const acts = input.actions;
            if (acts[InputAction.UP]) throttle += 1;
            if (acts[InputAction.DOWN]) throttle -= 1;
            if (acts[InputAction.LEFT]) steer -= 1;
            if (acts[InputAction.RIGHT]) steer += 1;
            if (acts[InputAction.DODGE]) handbrake = true;

            // Mobile dual-stick driving: LEFT stick = gas/brake (Y), RIGHT stick = steering wheel (X)
            if (input.joystickMove) {
                throttle += input.joystickMove.y * -1;
            }
            if (input.joystickAim) {
                steer += input.joystickAim.x;
            }
            throttle = Math.max(-1, Math.min(1, throttle));
            steer = Math.max(-1, Math.min(1, steer));

            if (isBoat && session.engine.systems.ground) {
                // Route through GroundSystem SSoT (cache + Y-height + proximity gate).
                session.engine.systems.ground.getGroundHeight(vehicle.position.x, vehicle.position.z, session, vehicle.position.y);
                if (!_buoyancyResult.inWater || vehicle.position.y < _buoyancyResult.waterLevel - 2.0) {
                    if (throttle > 0.1 || throttle < -0.1) throttle = 0;
                }
            } else if (!isSinkingOrSubmerged && session.engine.systems.ground) {
                // Terrain Alignment for Land Vehicles on dry land / shallow edge
                const groundY = session.engine.systems.ground.getGroundHeight(vehicle.position.x, vehicle.position.z, session, vehicle.position.y);
                const targetY = groundY;

                if (vehicle.position.y > targetY + 0.1) {
                    vel.y -= 19.8 * dt; // Gravity
                } else {
                    vehicle.position.y = THREE.MathUtils.lerp(vehicle.position.y, targetY, Math.min(1.0, 15 * dt));
                    vel.y = 0;
                }
            }
        }

        // --- HYDRODYNAMIC DRAG, NOSE-FIRST SINKING, BUBBLES & PASSENGER SUFFOCATION ---
        if (isSinkingOrSubmerged && water) {
            const massFactor = Math.max(0.65, Math.min(2.2, (def.mass || 1500) / 1500));

            if (vState.waterState === VehicleWaterState.SINKING) {
                // Rapid hydrodynamic stop (heavier vehicles glide slightly further before halting)
                const drag = Math.exp((-4.8 / Math.sqrt(massFactor)) * dt);
                vel.x *= drag;
                vel.z *= drag;
                angVel.multiplyScalar(Math.exp(-5.0 * dt));

                // Nose-first sinking toward lakebed (engine weight dips +Z front downward via positive X rotation)
                const sinkRate = (0.95 + massFactor * 0.45) * dt;
                vehicle.position.y -= sinkRate;
                vel.y = 0;

                const bedRestY = waterGroundY + 0.08;
                const depthRatio = Math.max(0, Math.min(1, (waterSurfaceY - vehicle.position.y) / Math.max(1.0, waterSurfaceY - bedRestY)));
                // Steepest nose-down tilt mid-sink (~28°), gently leveling slightly as nose hits lakebed
                const targetPitch = depthRatio < 0.78 ? 0.50 : 0.20;
                vState.sinkPitch = THREE.MathUtils.lerp(vState.sinkPitch, targetPitch, Math.min(1.0, dt * 2.8));

                // Active bubbles & surface foam while sinking
                water.pushSurfaceFoam(vehicle.position.x, vehicle.position.z, 3.2 + massFactor * 0.6);
                vState.bubbleTimer += dt;
                if (vState.bubbleTimer >= 0.18) {
                    vState.bubbleTimer = 0;
                    const jx = vehicle.position.x + (Math.random() - 0.5) * def.size.x * 0.9;
                    const jz = vehicle.position.z + (Math.random() - 0.5) * def.size.z * 0.8;
                    water.emitSplash(WaterSplashType.BUBBLE, jx, jz, renderTime, 1.15);
                }

                if (vehicle.position.y <= bedRestY) {
                    vehicle.position.y = bedRestY;
                    vel.set(0, 0, 0);
                    angVel.set(0, 0, 0);
                    vState.waterState = VehicleWaterState.SUBMERGED;
                    vState.submergedBubbleRemaining = 15.0; // 15s of bubbles when player is nearby
                    vState.bubbleTimer = 0;
                }
            } else {
                // SUBMERGED on bottom: stationary wreck
                vel.set(0, 0, 0);
                angVel.set(0, 0, 0);
                vState.sinkPitch = THREE.MathUtils.lerp(vState.sinkPitch, 0.14, Math.min(1.0, dt * 2.5));

                if (vState.submergedBubbleRemaining > 0) {
                    const pPos = playerGroup.position;
                    const dx = vehicle.position.x - pPos.x;
                    const dz = vehicle.position.z - pPos.z;
                    if (dx * dx + dz * dz < 2025.0) { // Within 45m
                        vState.submergedBubbleRemaining = Math.max(0, vState.submergedBubbleRemaining - dt);
                        water.pushSurfaceFoam(vehicle.position.x, vehicle.position.z, 2.8);
                        vState.bubbleTimer += dt;
                        if (vState.bubbleTimer >= 0.30) {
                            vState.bubbleTimer = 0;
                            const jx = vehicle.position.x + (Math.random() - 0.5) * def.size.x * 0.8;
                            const jz = vehicle.position.z + (Math.random() - 0.5) * def.size.z * 0.7;
                            water.emitSplash(WaterSplashType.BUBBLE, jx, jz, renderTime, 0.85);
                        }
                    }
                }
            }

            // If player remains seated while cabin is underwater: drain Stamina first, then HP (DROWNING)!
            if (isActive && (vehicle.position.y + def.size.y * 0.62) < waterSurfaceY) {
                const stats = state.player.statsBuffer;
                const simTime = session.engine.simTime;
                state.player.lastStaminaUseTime = simTime;
                stats[StatID.STAMINA] = Math.max(0, stats[StatID.STAMINA] - (COMBAT.STAMINA_DRAIN_SWIM * 1.4) * dt);

                if (stats[StatID.STAMINA] < 0.1 && state.callbacks && state.callbacks.handlePlayerHit) {
                    state.callbacks.handlePlayerHit(0, null, DamageType.DROWNING, DamageID.DROWNING, true, StatusEffectID.DROWNING, 1500);
                }
            }
        }

        throttle = THREE.MathUtils.clamp(throttle, -1, 1);
        steer = THREE.MathUtils.clamp(steer, -1, 1);

        let forwardSpeed = vel.dot(_forward);
        let currentLatSpeed = vel.dot(_right);
        let absLatSpeed = Math.abs(currentLatSpeed);
        const maxSpeedMS = def.maxSpeed * KMH_TO_MS;

        let isBraking = false;
        if (throttle !== 0) {
            if (throttle < 0 && forwardSpeed > 1.0) {
                vel.addScaledVector(_forward, -def.brakeForce * (throttle * -1) * dt);
                isBraking = true;
            } else if (throttle > 0 && forwardSpeed < -1.0) {
                vel.addScaledVector(_forward, def.brakeForce * throttle * dt);
                isBraking = true;
            } else {
                const maxReverseMS = maxSpeedMS * def.reverseSpeedFraction;
                const atLimit = throttle > 0 ? (forwardSpeed >= maxSpeedMS) : (forwardSpeed <= -maxReverseMS);
                if (!atLimit) {
                    let tractionMul = 1.0;
                    if (def.drivetrain === VehicleDrivetrain.FWD) tractionMul = 1.0 - Math.min(0.5, absLatSpeed * 0.05);
                    else if (def.drivetrain === VehicleDrivetrain.AWD) tractionMul = 1.0 - Math.min(0.2, absLatSpeed * 0.02);
                    vel.addScaledVector(_forward, def.acceleration * throttle * tractionMul * dt);
                }
            }
        }

        if (handbrake) {
            isBraking = true;
            const handbrakeDecel = def.brakeForce * 0.6 * dt;
            if (forwardSpeed > 0.1) vel.addScaledVector(_forward, -handbrakeDecel);
            else if (forwardSpeed < -0.1) vel.addScaledVector(_forward, handbrakeDecel);
        }

        forwardSpeed = vel.dot(_forward);
        currentLatSpeed = vel.dot(_right);
        const speedSq = vel.lengthSq();
        const speed = speedSq > 0 ? Math.sqrt(speedSq) : 0;
        const isReversing = forwardSpeed < -0.5;

        // --- STEERING ---
        if (Math.abs(steer) > 0.1 && speedSq > 0.5) {
            const directionalSteer = isReversing ? -steer : steer;
            let speedFactor = speed < 6.0 ? (speed / 6.0) : (1.0 - (speed / Math.max(1, maxSpeedMS)) * 0.3);
            const turnMult = (handbrake && speed > 6.0) ? 1.5 : 1.0;
            angVel.y -= directionalSteer * def.turnSpeed * turnMult * speedFactor * dt;
        }

        // --- DRIVETRAIN DRIFT PHYSICS ---
        let latRetention = def.lateralFriction * def.friction;
        if (handbrake) {
            latRetention = 0.95;
        } else if (Math.abs(throttle) > 0.5 && speedSq > 20 && absLatSpeed > 2.0) {
            if (def.drivetrain === VehicleDrivetrain.RWD) latRetention = 0.96;
            else if (def.drivetrain === VehicleDrivetrain.AWD) latRetention = 0.92;
            else if (def.drivetrain === VehicleDrivetrain.FWD) latRetention *= 0.85;
        }

        const baseFriction = throttle !== 0 ? 0.998 : def.friction;
        const dampedFwd = forwardSpeed * Math.pow(baseFriction, fpsRatio);
        const dampedLat = currentLatSpeed * Math.pow(latRetention, fpsRatio);

        const savedVelY = vel.y;
        vel.copy(_forward).multiplyScalar(dampedFwd);
        vel.addScaledVector(_right, dampedLat);
        vel.y = savedVelY;

        angVel.multiplyScalar(Math.pow(0.85, fpsRatio));

        // --- SUSPENSION ---
        if (!isSinkingOrSubmerged && def.suspensionStiffness !== undefined && def.suspensionDamping !== undefined) {
            vState.suspVelY -= vState.suspY * def.suspensionStiffness * dt;
            vState.suspVelY *= (1.0 - def.suspensionDamping * dt);
            vState.suspY += vState.suspVelY * dt;
            if (isBoat && speed < 10.0) {
                vState.suspY += Math.sin(renderTime * 0.005) * 0.04 * (1.0 - (speed / 10.0));
            }
            vState.suspY = THREE.MathUtils.clamp(vState.suspY, -0.3, 0.3);
        }

        // VISUAL SUSPENSION (Pitch & Roll — adds front-first sinkPitch when submerging!)
        if (vNodes.chassis) {
            const chassis = vNodes.chassis;
            chassis.position.y = vState.suspY;
            const fwdAccel = (forwardSpeed - vState.prevFwdSpeed) / dt;
            vState.prevFwdSpeed = forwardSpeed;
            const targetPitchX = isSinkingOrSubmerged
                ? vState.sinkPitch
                : THREE.MathUtils.clamp(fwdAccel * 0.003, -0.04, 0.04);
            chassis.rotation.x = THREE.MathUtils.lerp(chassis.rotation.x, targetPitchX, Math.min(1.0, dt * 8));
            chassis.rotation.z = THREE.MathUtils.lerp(chassis.rotation.z, THREE.MathUtils.clamp(-currentLatSpeed * 0.015, -0.06, 0.06), Math.min(1.0, dt * 8));
        } else if (isSinkingOrSubmerged) {
            vehicle.rotation.x = vState.sinkPitch;
        }

        vehicle.position.addScaledVector(vel, dt);

        // --- STRESS HARNESS: MONITOR PHASING ---
        RuntimeStressHarness.assertPhasing("Vehicle", vehicle.position.x, vehicle.position.z, vState.prevPos.x, vState.prevPos.z);
        vState.prevPos.copy(vehicle.position);
        vehicle.rotation.y += angVel.y * dt;
        vehicle.updateMatrixWorld(true);

        const obs = vehicle.userData.obstacleRef;
        if (speedSq > 0 || angVel.lengthSq() > 0.01) {
            if (obs) {
                session.systems.worldStreamer?.updateObstacle(obs);
            }
            // Update the vehicle's interactable logic cell in the spatial grid so it remains interactable at its new position!
            session.systems.worldStreamer?.updateInteractable(vehicle);
        }

        // --- LIGHTING SYSTEM (including short-circuit flicker & permanent burnout in water!) ---
        let shortFlickerOn = false;
        if (vState.waterDestroyed) {
            if (vState.lightShortTimer > 0) {
                vState.lightShortTimer = Math.max(0, vState.lightShortTimer - dt);
                shortFlickerOn = (Math.sin(renderTime * 0.095) * Math.cos(renderTime * 0.047)) > 0.1;
                if (shortFlickerOn && Math.random() < dt * 8.0) {
                    const hx = vehicle.position.x + _forward.x * (def.size.z * 0.38);
                    const hz = vehicle.position.z + _forward.z * (def.size.z * 0.38);
                    FXSystem.spawnParticle(session.engine.scene, state.combat.particles, hx, Math.max(vehicle.position.y + 0.5, waterSurfaceY + 0.15), hz, FXParticleType.SPARK, 2, undefined, undefined, 0x88eeff, 0.7);
                }
            }
            // Also flicker/kill the mounted headlight SpotLight when player is still inside
            if (isActive) {
                const fl = (playerGroup.userData.flashlightRef as THREE.SpotLight | undefined)
                    || (vehicle.getObjectByName(FLASHLIGHT.name) as THREE.SpotLight);
                if (fl) {
                    fl.intensity = (shortFlickerOn && state?.ui?.flashlightOn) ? FLASHLIGHT.intensity * 1.4 : 0;
                }
            }
        }

        const isEngineOn = !vState.waterDestroyed && (input !== null && state.vehicle.engineState !== VehicleEngineState.OFF);
        const isHeadlightOn = vState.waterDestroyed ? shortFlickerOn : (isEngineOn && !!(state?.ui?.flashlightOn));
        if (vNodes.headlights) {
            (vNodes.headlights.material as THREE.MeshStandardMaterial).emissiveIntensity = isHeadlightOn ? 5.0 : 0.0;
        }

        if (vNodes.brakeLights) {
            // Tail lights turn ON when engine runs, flare brightly when braking, turn OFF when parked,
            // and blink red intermittently when broken / sinking in water.
            const hazardBlinkOn = Math.sin(renderTime * 0.012) > 0;
            const brakeIntensity = vState.waterDestroyed
                ? (hazardBlinkOn ? 10.0 : 0.0)
                : (isBraking ? 20.0 : (isEngineOn ? 3.2 : 0.0));
            const brakeColor = vState.waterDestroyed ? 0xff1111 : (isBraking ? 0xff3333 : 0xbb0000);
            for (let i = 0; i < vNodes.brakeLights.length; i++) {
                const mat = vNodes.brakeLights[i].material as THREE.MeshStandardMaterial;
                mat.emissiveIntensity = brakeIntensity;
                mat.emissive.setHex(brakeColor);
            }
        }
        if (vNodes.brakeGlow) vNodes.brakeGlow.visible = !vState.waterDestroyed && isBraking;

        if (vNodes.sirenRed && vNodes.sirenBlue) {
            const matBlue = vNodes.sirenBlue.material as THREE.MeshStandardMaterial;
            const matRed = vNodes.sirenRed.material as THREE.MeshStandardMaterial;
            if (vState.waterDestroyed) {
                matBlue.emissiveIntensity = shortFlickerOn ? 10.0 : 0;
                matRed.emissiveIntensity = shortFlickerOn ? 10.0 : 0;
            } else if (isEngineOn) {
                matBlue.emissiveIntensity = Math.sin(renderTime * 0.015) > 0 ? 20.0 : 0.0;
                matRed.emissiveIntensity = Math.cos(renderTime * 0.015) > 0 ? 20.0 : 0.0;
            } else {
                matBlue.emissiveIntensity = 0; matRed.emissiveIntensity = 0;
            }
        }

        // --- HUD & AUDIO SYNC (Zero-GC Copy) ---
        if (isActive && !vState.waterDestroyed) {
            state.vehicle.speed = speed * 3.6;
            state.vehicle.throttle = throttle;
            state.vehicle.velocity.copy(vel);
            state.vehicle.angularVelocity.copy(angVel);

            // --- AUDIO & FX ---
            const speedRatio = speed / Math.max(1.0, maxSpeedMS);
            const normSpeed = Math.min(1.0, speedRatio);
            state.vehicle.engineState = VehicleEngineState.RUNNING;
            VehicleSounds.updateEngine(vState.engineVoiceIdx, Math.min(1.0, normSpeed * 0.75 + Math.abs(throttle) * 0.35), def.category);

            // Pneumatic air-brake hiss for heavy buses, trucks & ambulances on hard braking
            if (isBraking && def.category === VehicleCategory.TRUCK && speed > 5.0) {
                VehicleSounds.playAirBrake();
            }

            const isSkidding = absLatSpeed > 4.5 || (speedSq > 25 && Math.abs(angVel.y) > 0.8);
            state.vehicle.isSkidding = isSkidding;
            if (def.category !== VehicleCategory.BOAT) {
                if (isSkidding) {
                    if (vState.skidVoiceIdx === -1) {
                        const groundMat = session.systems.worldStreamer?.getGroundMaterial(vehicle.position.x, vehicle.position.z) || MaterialType.SNOW;
                        const onHardRoad = groundMat === MaterialType.ASPHALT || groundMat === MaterialType.CONCRETE || groundMat === MaterialType.METAL;
                        vState.skidVoiceIdx = VehicleSounds.startSkid(!onHardRoad);
                    }
                    VehicleSounds.updateSkid(vState.skidVoiceIdx, Math.min(1.0, absLatSpeed / 10.0));
                } else if (vState.skidVoiceIdx !== -1) {
                    audioEngine.stopVoice(vState.skidVoiceIdx, 0.12);
                    vState.skidVoiceIdx = -1;
                }
                if (speedSq > 4.0) {
                    const groundMatCenter = session.systems.worldStreamer?.getGroundMaterial(vehicle.position.x, vehicle.position.z) || 0;
                    // Bush/foliage rustling when driving through plant cover or brushing roadside hedges/bushes
                    if (groundMatCenter === MaterialType.PLANT && Math.random() < delta * 6.5) {
                        GamePlaySounds.playVegetationStep(Math.random() > 0.5, Math.min(1.6, 0.8 + speedRatio * 0.9));
                    } else if (Math.random() < delta * 8.0 && session.systems.worldStreamer) {
                        const obsPool = session.systems.worldStreamer.getObstaclePool();
                        const oIdx = obsPool.nextIndex();
                        const hitRad = (def.size.x > def.size.z ? def.size.x : def.size.z) * 0.5 + 1.4;
                        session.systems.worldStreamer.getNearbyObstacles(vehicle.position.x, vehicle.position.z, hitRad, oIdx);
                        const nearObs = obsPool.getPool(oIdx);
                        const oCount = obsPool.getCount(oIdx);
                        for (let k = 0; k < oCount; k++) {
                            if (nearObs[k] && nearObs[k].materialId === MaterialType.PLANT) {
                                GamePlaySounds.playVegetationStep(Math.random() > 0.5, Math.min(1.5, 0.7 + speedRatio * 0.8));
                                break;
                            }
                        }
                    }

                    if (Math.random() < speedRatio * 0.3) {
                        _v1.copy(_forward).multiplyScalar(-def.size.z * 0.45);
                        const groundX = vehicle.position.x + _v1.x;
                        const groundZ = vehicle.position.z + _v1.z;

                        const groundY = session.engine.systems.ground?.getGroundHeight(groundX, groundZ, session, vehicle.position.y) || 0.1;
                        const groundMat = session.systems.worldStreamer?.getGroundMaterial(groundX, groundZ) || 0;

                        let pType = FXParticleType.SMOKE;
                        let pColor = 0xaaaaaa;

                        if (groundMat === MaterialType.SNOW || groundMat === MaterialType.NONE) {
                            pType = FXParticleType.SNOW_PUFF;
                            pColor = 0xffffff;
                        } else if (groundMat === MaterialType.DIRT || groundMat === MaterialType.WOOD) {
                            pColor = 0x886644;
                        }

                        FXSystem.spawnParticle(session.engine.scene, state.combat.particles, groundX, groundY + 0.1, groundZ, pType, 1, undefined, undefined, pColor, 0.4);
                    }
                }
            } else if (speedSq > 4.0 && Math.random() < 0.4) {
                _v1.copy(_forward).multiplyScalar(-def.size.z * 0.35);
                _v1.addScaledVector(_right, (Math.random() - 0.5) * 2.0);

                const splashY = session.engine.systems.water?.getBuoyancyResult().waterLevel || 0.1;
                FXSystem.spawnParticle(session.engine.scene, state.combat.particles, vehicle.position.x + _v1.x, splashY + 0.05, vehicle.position.z + _v1.z, FXParticleType.SPLASH, 1, undefined, undefined, 0xffffff, 0.5 + Math.random() * 0.5);
            }

            // --- SYNC PLAYER TO VEHICLE ---
            playerGroup.position.copy(vehicle.position);
            playerGroup.quaternion.copy(vehicle.quaternion);
            const chassisSuspY = vNodes.chassis?.position.y || 0;
            _v1.set(def.seatOffset.x, def.seatOffset.y + chassisSuspY, def.seatOffset.z).applyQuaternion(vehicle.quaternion);
            playerGroup.position.add(_v1);
            for (let i = 0; i < playerGroup.children.length; i++) {
                const child = playerGroup.children[i];
                if (child.rotation) child.rotation.y = 0;
            }
        }
    }

    clear() {
        audioEngine.stopAllGameplayLoops(0.08);
    }
}
