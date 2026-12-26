import * as THREE from 'three';
import type React from 'react';
import { GameSessionLogic } from '../game/session/GameSessionLogic';
import { System, SystemID } from './System';
import { PlayerAnimator } from '../entities/player/PlayerAnimator';
import { StatID, PlayerStatusFlags } from '../types/CareerStats';
import { WinterEngine } from '../core/engine/WinterEngine';
import { _buoyancyResult, WaterSplashType } from './WaterSystem';
import { FamilyMemberID } from '../content/constants';

// --- PERFORMANCE SCRATCHPADS (Zero-GC) ---
const _v1 = new THREE.Vector3(); // Target Position / Offset
const _v3 = new THREE.Vector3(); // Direction
const _vAim = new THREE.Vector3();
const _UP = new THREE.Vector3(0, 1, 0);
const _q1 = new THREE.Quaternion();

// Single reusable animation state — avoids per-frame object allocation
const _animState = {
    isMoving: false,
    isRushing: false,
    isDodging: false,
    dodgeStartTime: 0,
    staminaRatio: 1.0,
    isSpeaking: false,
    isThinking: false,
    isIdleLong: false,
    isWading: false,
    isSwimming: false,
    isDead: false,
    deathStartTime: 0,
    moveForward: 0,
    moveRight: 0,
    stridePhase: 0,
    hipYaw: 0,
    currentSpeedRatio: 1.0,
    seed: 0,
    renderTime: 0,
    simTime: 0
};

export class FamilySystem implements System {
    readonly systemId = SystemID.FAMILY;
    id = 'family_system';
    enabled = true;
    persistent = false;
    isFixedStep = true;
    private static readonly MAX_ENTITIES = 4;

    private playerGroup: THREE.Group;
    private activeFamilyMembers: React.MutableRefObject<any[]>;
    private isCinematicRef: React.MutableRefObject<{ active: boolean }>;
    private callbacks: {
        setFoundMember: (id: FamilyMemberID) => void;
    };

    constructor(
        playerGroup: THREE.Group,
        activeFamilyMembers: React.MutableRefObject<any[]>,
        isCinematicRef: React.MutableRefObject<{ active: boolean }>,
        callbacks: {
            setFoundMember: (id: FamilyMemberID) => void;
        }
    ) {
        this.playerGroup = playerGroup;
        this.activeFamilyMembers = activeFamilyMembers;
        this.isCinematicRef = isCinematicRef;
        this.callbacks = callbacks;
    }

    public getMembers(): any[] {
        return this.activeFamilyMembers ? this.activeFamilyMembers.current : [];
    }

    update(_session: GameSessionLogic, delta: number, simTime: number, renderTime: number) {
        const members = this.activeFamilyMembers.current;
        const isCinematicActive = this.isCinematicRef.current.active;
        const state = _session.state;
        const isDead = (state.combat.statusFlags & PlayerStatusFlags.DEAD) !== 0;

        // --- Mirror player speed for the follow movement ---
        const baseSpeed = state.player.statsBuffer[StatID.FINAL_SPEED];
        const playerCurrentSpeed = baseSpeed * state.player.currentSpeedRatio;

        // Family follows at exactly the player's current speed
        let followSpeed = playerCurrentSpeed;

        const activeVehicle = state.vehicle.active ? state.vehicle.mesh : null;
        const inVehicle = !!activeVehicle;

        // Hoist singleton outside the loop — one lookup per update, not per member.
        const engine = WinterEngine.getInstance();

        for (let i = 0; i < members.length; i++) {
            const familyMember = members[i];
            if (!familyMember.mesh) continue;

            const fm = familyMember.mesh;
            const userData = fm.userData;

            if (!fm.visible) fm.visible = true;

            // --- 1. Ring Pulse Visual (Render Time) ---
            const ring = familyMember.ring;
            if (ring) {
                ring.visible = !familyMember.found && !isDead;

                if (ring.visible) {
                    const pulse = 1.0 + Math.sin(renderTime * 0.003) * 0.1;
                    ring.scale.set(pulse, pulse, pulse);
                    ring.updateMatrix();
                }
            }

            if (!familyMember.found) continue;

            // --- 0. VEHICLE RIDING LOGIC ---
            if (inVehicle) {
                if (!familyMember.following) continue;

                const def = activeVehicle.userData.vehicleDef;
                const suspY = state.vehicle.suspY || 0;

                if (familyMember.ring && familyMember.ring.visible) {
                    familyMember.ring.visible = false;
                }

                let pX = 0, pY = 0, pZ = 0;
                const dX = def?.seatOffset?.x || -0.4;
                const dY = def?.seatOffset?.y || 0.6;
                const dZ = def?.seatOffset?.z || 0.0;

                switch (i) {
                    case 0: pX = -dX; pY = dY; pZ = dZ; break;
                    case 1: pX = dX; pY = dY; pZ = dZ - 1.2; break;
                    case 2: pX = 0; pY = dY; pZ = dZ - 1.2; break;
                    case 3: pX = -dX; pY = dY; pZ = dZ - 1.2; break;
                    case 4: pX = dX * 0.8; pY = dY + 0.1; pZ = dZ - 2.2; break;
                    case 5: pX = -dX * 0.8; pY = dY + 0.1; pZ = dZ - 2.2; break;
                    default: pX = 0; pY = dY + 0.1; pZ = dZ - 2.2; break;
                }

                _v1.set(pX, pY + suspY, pZ);
                _v1.applyQuaternion(activeVehicle.quaternion);

                fm.position.copy(activeVehicle.position).add(_v1);
                fm.quaternion.copy(activeVehicle.quaternion);

                let body = userData.cachedBody;
                if (!body) {
                    body = fm.children.find((c: any) => c.userData.isBody);
                    if (body) userData.cachedBody = body;
                }
                if (body) {
                    _animState.seed = familyMember.seed;
                    _animState.isMoving = false;
                    _animState.isRushing = false;
                    _animState.isDodging = false;
                    _animState.isSwimming = false;
                    _animState.isWading = false;
                    _animState.isIdleLong = false;
                    _animState.renderTime = renderTime;
                    _animState.simTime = simTime;
                    PlayerAnimator.update(body, _animState, renderTime, delta);
                }

                familyMember.wasInVehicle = true;
                continue;
            }

            // --- 0.5 VEHICLE EXIT LOGIC ---
            if (familyMember.wasInVehicle) {
                familyMember.wasInVehicle = false;
                const spreadX = (i % 2 === 0 ? 1 : -1) * (1.5 + (i * 0.4));
                const spreadZ = (Math.random() - 0.5) * 2.0;

                fm.position.copy(this.playerGroup.position);
                fm.position.x += spreadX;
                fm.position.z += spreadZ;
                fm.rotation.set(0, 0, 0);
                familyMember.lastMoveTime = simTime;
            }



            // --- 2. Following Logic (Simulation Time) ---
            let fmIsMoving = false;
            let fmIsRushing = false;

            if (familyMember.following && !isCinematicActive && !isDead && !fm.userData.overrideFollowing) {
                const row = Math.floor(i / 2) + 1;

                // Tighter formation behind the player
                const backDist = 1.2 + row * 0.6;
                const sideSign = i % 2 === 0 ? -1 : 1;
                const sideDist = 0.4 + (i % 2) * 0.3;

                let localX = sideSign * sideDist;
                let localZ = -backDist;

                // --- AIM-AVOIDANCE LOGIC ---
                const input = _session.engine.input.state;
                if (input.aimVector && input.aimVector.lengthSq() > 0.1) {
                    const camAngle = _session.cameraAngle;
                    _vAim.set(input.aimVector.x, 0, input.aimVector.y).normalize();
                    if (camAngle !== 0) _vAim.applyAxisAngle(_UP, camAngle);

                    // Compute relative aim direction normalized to player rotation
                    _q1.copy(this.playerGroup.quaternion).invert();
                    _v3.copy(_vAim).applyQuaternion(_q1);
                    const relAimX = _v3.x;
                    const relAimZ = _v3.z;

                    // If player is aiming backwards or towards the follower slot
                    const dotAim = (relAimX * (localX / sideDist)) + (relAimZ * (localZ / backDist));

                    if (dotAim > 0.5) { // If they are in the crosshair cone
                        // Push laterally away from the aim ray
                        const repulsionForce = (dotAim - 0.5) * 2.0;
                        localX += sideSign * repulsionForce * 2.5;
                        localZ -= repulsionForce * 1.5; // Also push slightly further back
                    }
                }

                _v1.set(localX, 0, localZ).applyQuaternion(this.playerGroup.quaternion);
                _v1.y = 0;
                _v1.add(this.playerGroup.position);

                const fdx = _v1.x - fm.position.x;
                const fdz = _v1.z - fm.position.z;
                const distSq = fdx * fdx + fdz * fdz;

                if (distSq > 0.0225) { // 0.15m threshold, using squared to avoid sqrt
                    const dist = Math.sqrt(distSq);
                    fmIsMoving = true;

                    // --- ELASTIC CATCH-UP BOOST ---
                    // 1.0x at formation spot, scaling up to 2.5x if separated.
                    // This ensures they can close the gap even while the player is rushing.
                    const elasticBoost = 1.0 + Math.min(1.5, dist / 4.0);
                    const actualSpeed = Math.min(followSpeed * 3.0, followSpeed * elasticBoost);

                    const step = actualSpeed * delta;

                    _v3.set(fdx, 0, fdz).divideScalar(dist);

                    // Precision move (Remove the 1.9m buffer)
                    const moveDist = Math.min(step, dist);

                    fm.position.addScaledVector(_v3, moveDist);
                    // Face movement direction horizontally (pure Y yaw — never tilt on elevation)
                    const targetYaw = Math.atan2(_v3.x, _v3.z);
                    let diff = targetYaw - fm.rotation.y;
                    while (diff > Math.PI) diff -= Math.PI * 2;
                    while (diff < -Math.PI) diff += Math.PI * 2;
                    fm.rotation.set(0, fm.rotation.y + diff * Math.min(1.0, 12.0 * delta), 0);

                    familyMember.lastMoveTime = simTime;
                    fmIsRushing = state.player.isRushing || state.player.isDodging || dist > 3.0;
                }
            } else if (!familyMember.following && !isCinematicActive && !inVehicle && !isDead && familyMember.spawnPos && !fm.userData.overrideFollowing) {
                const sdx = familyMember.spawnPos.x - fm.position.x;
                const sdz = familyMember.spawnPos.z - fm.position.z;
                const distSq = sdx * sdx + sdz * sdz;
                if (distSq > 1.0) {
                    fmIsMoving = true;
                    const dist = Math.sqrt(distSq); // Only computed when branch is entered
                    const step = followSpeed * 0.8 * delta;

                    _v3.set(sdx, 0, sdz).divideScalar(dist);
                    const moveDist = Math.min(step, dist);

                    fm.position.addScaledVector(_v3, moveDist);
                    fm.rotation.set(0, Math.atan2(_v3.x, _v3.z), 0);
                    familyMember.lastMoveTime = simTime;
                }
            }

            // --- 3. Animation (Synchronized Logic + Smooth Visuals) ---
            let body = userData.cachedBody;
            if (!body) {
                const children = fm.children;
                for (let j = 0; j < children.length; j++) {
                    if (children[j].userData.isBody) {
                        body = children[j];
                        userData.cachedBody = body;
                        break;
                    }
                }
            }

            if (body) {
                const lastMove = familyMember.lastMoveTime ?? 0;
                const isIdleLong = simTime - lastMove > 5000;
                const fmIsDodging = !!(familyMember.following && state.player.isDodging);

                _animState.seed = familyMember.seed;
                _animState.isMoving = fmIsMoving;
                _animState.isRushing = fmIsRushing;
                _animState.isDodging = fmIsDodging;
                _animState.dodgeStartTime = fmIsDodging ? state.player.dodgeStartTime : 0;
                _animState.stridePhase = userData._stridePhase || 0;
                _animState.hipYaw = userData._hipYaw || 0;
                _animState.moveForward = fmIsMoving ? 1.0 : 0.0;
                _animState.moveRight = 0;
                _animState.currentSpeedRatio = fmIsRushing ? 1.65 : 1.0;
                _animState.staminaRatio = state.player.statsBuffer[StatID.STAMINA] / Math.max(1, state.player.statsBuffer[StatID.MAX_STAMINA]);

                _animState.isIdleLong = isIdleLong;

                // Simulation clock bound state flags
                _animState.isSpeaking = simTime < (familyMember.speakingUntil || 0);
                _animState.isThinking = simTime < (familyMember.thinkingUntil || 0);

                if (engine?.systems.ground) {
                    const groundY = engine.systems.ground.getGroundHeight(
                        fm.position.x, fm.position.z, { engine, state: _session.state }, fm.position.y
                    );
                    const water = engine.systems.water;
                    const fmInWater = !!(water && water.sampleWaterStatic(fm.position.x, fm.position.z));

                    if (fmInWater && water) {
                        water.checkBuoyancy(fm.position.x, fm.position.y, fm.position.z, renderTime);
                        const flatDepth = _buoyancyResult.flatDepth;
                        _animState.isSwimming = flatDepth > 1.2;
                        _animState.isWading = flatDepth > 0.4 && !_animState.isSwimming;

                        const fmScale = familyMember.scale || 1.0;
                        const swimY = _buoyancyResult.waterLevel - (1.12 * fmScale);
                        const targetY = _animState.isSwimming ? swimY : _buoyancyResult.groundY;
                        const prevY = fm.position.y;
                        const isAscending = _animState.isSwimming && prevY < swimY - 0.25;
                        fm.position.y = THREE.MathUtils.lerp(prevY, targetY, Math.min(1.0, (isAscending ? 3.2 : 4.0) * delta));

                        if (isAscending && fm.position.y >= swimY - 0.25) {
                            water.emitSplash(WaterSplashType.SURFACE_BREAK, fm.position.x, fm.position.z, renderTime, 0.8);
                        }

                        if (_animState.isWading) {
                            const rx = familyMember.lastRippleX ?? fm.position.x + 99;
                            const rz = familyMember.lastRippleZ ?? fm.position.z + 99;
                            const dx = fm.position.x - rx;
                            const dz = fm.position.z - rz;

                            if (dx * dx + dz * dz > 0.5) {
                                engine.systems.water?.spawnRipple(fm.position.x, fm.position.z, renderTime, 0.45);
                                familyMember.lastRippleX = fm.position.x;
                                familyMember.lastRippleZ = fm.position.z;
                            }
                        }
                    } else {
                        _animState.isSwimming = false;
                        _animState.isWading = false;
                        if (fm.position.y !== groundY) {
                            fm.position.y = THREE.MathUtils.lerp(fm.position.y, groundY, Math.min(1.0, 15 * delta));
                            if (Math.abs(fm.position.y - groundY) < 0.01) fm.position.y = groundY;
                        }
                    }
                } else {
                    _animState.isSwimming = false;
                    _animState.isWading = false;
                }

                _animState.renderTime = renderTime;
                _animState.simTime = simTime;
                PlayerAnimator.update(body, _animState, renderTime, delta);

                // Persist independent gait phase & hip yaw per family member (Zero-GC)
                userData._stridePhase = _animState.stridePhase || 0;
                userData._hipYaw = _animState.hipYaw || 0;
            }
        }
    }
}
