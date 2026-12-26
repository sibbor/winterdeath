import * as THREE from 'three';
import { GameSessionLogic } from '../game/session/GameSessionLogic';
import { WeaponHandler } from './WeaponHandler';
import { GEOMETRY, MATERIALS } from '../utils/assets';
import { PlayerStatusFlags } from '../types/CareerStats';
import { System, SystemID } from './System';
import { InputAction } from '../core/engine/InputManager';
import { ColliderType } from '../core/world/CollisionResolution';
import { WinterEngine } from '../core/engine/WinterEngine';

export class PlayerCombatSystem implements System {
    readonly systemId = SystemID.PLAYER_COMBAT;
    id = 'player_combat';
    enabled = true;
    persistent = false;
    isFixedStep = true;

    private _p1: boolean = false;
    private _p2: boolean = false;
    private _p3: boolean = false;
    private _p4: boolean = false;
    private _p5: boolean = false;

    private _wasLocked: boolean = false;

    private aimCross: THREE.Group | null = null;
    private trajectoryLine: THREE.Mesh | null = null;
    private laserSight: THREE.Mesh | null = null;
    private beamCone: THREE.Mesh | null = null;
    private initialized = false;
    private _lastRayPx: number = Infinity;
    private _lastRayPz: number = Infinity;
    private _lastRayRotY: number = Infinity;
    private _cachedHitDist: number = 22.0;

    constructor(private playerGroup: THREE.Group) { }

    init(session: GameSessionLogic) {
        if (this.initialized) return;
        this.initialized = true;

        const scene = session.engine.scene;

        // --- Create Aim Crosshair ---
        const crossGroup = new THREE.Group();
        const aimRing = new THREE.Mesh(GEOMETRY.aimRing, MATERIALS.aimReticle);
        aimRing.rotation.x = -Math.PI / 2;
        crossGroup.add(aimRing);
        crossGroup.position.y = 0.5;
        crossGroup.visible = false;
        scene.add(crossGroup);
        this.aimCross = crossGroup;

        // --- Create Trajectory Line ---
        this.trajectoryLine = new THREE.Mesh(GEOMETRY.trajectoryLine, MATERIALS.trajectoryLine);
        this.trajectoryLine.visible = false;
        this.trajectoryLine.frustumCulled = false;
        this.trajectoryLine.renderOrder = 999;
        scene.add(this.trajectoryLine);

        // --- Cache Laser Sight ---
        // The laser is parented to 'body' (a nested child), not directly to playerGroup,
        // so we use getObjectByName to traverse the full hierarchy.
        this.laserSight = (this.playerGroup.getObjectByName('laserSight') as THREE.Mesh) || null;
        this.beamCone = (this.playerGroup.getObjectByName('FLASHLIGHT_BEAM') as THREE.Mesh) || null;
    }

    update(session: GameSessionLogic, delta: number, simTime: number, renderTime: number) {
        if (!this.initialized) return;
        const state = session.state;
        const input = session.engine.input.state;

        // Combine session input lock with cinematic and death states
        const isLocked = session.inputDisabled || state.ui.cinematicActive || (state.combat.statusFlags & PlayerStatusFlags.DEAD) !== 0;

        // --- CINEMATIC & DEATH LOCK ---
        if (isLocked) {
            if (!this._wasLocked) {
                if (this.laserSight) this.laserSight.visible = false;
                if (this.aimCross) this.aimCross.visible = false;
                if (this.trajectoryLine) this.trajectoryLine.visible = false;

                // Reset inputs internally to prevent holding a trigger through a cinematic
                input.actions[InputAction.FIRE] = 0;
                input.actions[InputAction.RELOAD] = 0;
                input.actions[InputAction.SLOT_1] = 0;
                input.actions[InputAction.SLOT_2] = 0;
                input.actions[InputAction.SLOT_3] = 0;
                input.actions[InputAction.SLOT_4] = 0;
                input.actions[InputAction.SLOT_5] = 0;

                this._wasLocked = true;
            }
            return; // Player cannot perform any combat actions
        }

        // Restore state when waking up or cinematic ends
        if (this._wasLocked) {
            this._wasLocked = false;
            // Prevent immediate actions from UI clicks that woke us up
            session.engine.input.clearActions();
        }

        // --- Weapon Slot Switching ---
        const acts = input.actions;
        if (acts[InputAction.SLOT_1] && !this._p1) WeaponHandler.handleSlotSwitch(state, state.gameState.loadout, InputAction.SLOT_1);
        if (acts[InputAction.SLOT_2] && !this._p2) WeaponHandler.handleSlotSwitch(state, state.gameState.loadout, InputAction.SLOT_2);
        if (acts[InputAction.SLOT_3] && !this._p3) WeaponHandler.handleSlotSwitch(state, state.gameState.loadout, InputAction.SLOT_3);
        if (acts[InputAction.SLOT_4] && !this._p4) WeaponHandler.handleSlotSwitch(state, state.gameState.loadout, InputAction.SLOT_4);
        if (acts[InputAction.SLOT_5] && !this._p5) WeaponHandler.handleSlotSwitch(state, state.gameState.loadout, InputAction.SLOT_5);

        this._p1 = !!acts[InputAction.SLOT_1];
        this._p2 = !!acts[InputAction.SLOT_2];
        this._p3 = !!acts[InputAction.SLOT_3];
        this._p4 = !!acts[InputAction.SLOT_4];
        this._p5 = !!acts[InputAction.SLOT_5];

        WeaponHandler.handleInput(input, state, state.gameState.loadout, simTime, false);

        // Sync inputState.fire so ProjectileSystem.handleContinuousFire can read it.
        // This is the bridge between the legacy inputState and the modern InputAction system.
        state.inputState.fire = !!acts[InputAction.FIRE];

        WeaponHandler.handleFiring(
            session,
            session.engine.scene,
            this.playerGroup,
            input,
            state,
            state.gameState.loadout,
            this.aimCross,
            this.trajectoryLine,
            delta,
            simTime,
            renderTime
        );

        // Visibility & Zero-GC obstacle occlusion clipping for laserSight + volumetric flashlight beam
        if (this.laserSight) {
            const supportsLaser = this.laserSight.userData.weaponSupportsLaser !== false;
            this.laserSight.visible = !state.vehicle.active && supportsLaser;
        }
        if (!this.beamCone) {
            this.beamCone = (this.playerGroup.getObjectByName('FLASHLIGHT_BEAM') as THREE.Mesh) || null;
        }

        if (!state.vehicle.active && (this.laserSight?.visible || this.beamCone?.visible)) {
            const maxRay = 22.0;
            const px = this.playerGroup.position.x;
            const pz = this.playerGroup.position.z;
            const rotY = this.playerGroup.rotation.y;

            // Spatial raycast cache: skip obstacle grid query when player position & aim angle are unchanged
            const dpx = px - this._lastRayPx;
            const dpz = pz - this._lastRayPz;
            const drot = rotY - this._lastRayRotY;
            let hitDist = this._cachedHitDist;

            if ((dpx * dpx + dpz * dpz) > 0.0004 || (drot * drot) > 0.000025) {
                this._lastRayPx = px;
                this._lastRayPz = pz;
                this._lastRayRotY = rotY;
                const dx = Math.sin(rotY);
                const dz = Math.cos(rotY);

                hitDist = maxRay;
                const streamer = session.systems.worldStreamer;
                if (streamer) {
                    const obsPool = streamer.getObstaclePool();
                    const poolIdx = obsPool.nextIndex();
                    streamer.getNearbyObstacles(px + dx * 10.0, pz + dz * 10.0, 14.0, poolIdx);
                    const obsList = obsPool.getPool(poolIdx);
                    const obsCount = obsPool.getCount(poolIdx);

                    for (let i = 0; i < obsCount; i++) {
                        const obs = obsList[i];
                        if (obs.isMutated) continue;
                        const h = obs.collider?.size ? obs.collider.size.y : (obs.height ?? 2.0);
                        if (h < 0.85) continue;

                        const ox = obs.position.x;
                        const oz = obs.position.z;

                        if (obs.collider && obs.collider.type === ColliderType.BOX && obs.collider.size) {
                            const hx = obs.collider.size.x * 0.5;
                            const hz = obs.collider.size.z * 0.5;
                            const rot = obs.rotation || 0;
                            const relX = px - ox;
                            const relZ = pz - oz;
                            let lx = relX, lz = relZ, ldx = dx, ldz = dz;
                            if (rot !== 0) {
                                const c = Math.cos(-rot);
                                const s = Math.sin(-rot);
                                lx = relX * c - relZ * s;
                                lz = relX * s + relZ * c;
                                ldx = dx * c - dz * s;
                                ldz = dx * s + dz * c;
                            }
                            let tmin = 0.0;
                            let tmax = hitDist;
                            if (Math.abs(ldx) < 1e-5) {
                                if (lx < -hx || lx > hx) continue;
                            } else {
                                const invX = 1.0 / ldx;
                                let t1 = (-hx - lx) * invX;
                                let t2 = (hx - lx) * invX;
                                if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
                                if (t1 > tmin) tmin = t1;
                                if (t2 < tmax) tmax = t2;
                                if (tmin > tmax) continue;
                            }
                            if (Math.abs(ldz) < 1e-5) {
                                if (lz < -hz || lz > hz) continue;
                            } else {
                                const invZ = 1.0 / ldz;
                                let t1 = (-hz - lz) * invZ;
                                let t2 = (hz - lz) * invZ;
                                if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
                                if (t1 > tmin) tmin = t1;
                                if (t2 < tmax) tmax = t2;
                                if (tmin > tmax) continue;
                            }
                            if (tmin > 0.25 && tmin < hitDist) {
                                hitDist = tmin;
                            }
                        } else {
                            const r = obs.radius || 1.0;
                            const ocx = px - ox;
                            const ocz = pz - oz;
                            const b = ocx * dx + ocz * dz;
                            const c = (ocx * ocx + ocz * ocz) - r * r;
                            const disc = b * b - c;
                            if (disc >= 0) {
                                const t = -b - Math.sqrt(disc);
                                if (t > 0.25 && t < hitDist) {
                                    hitDist = t;
                                }
                            }
                        }
                    }
                }
                this._cachedHitDist = hitDist;
            }

            if (this.laserSight && this.laserSight.visible) {
                const laserLen = Math.min(20.0, Math.max(0.4, hitDist - 0.55));
                this.laserSight.scale.z = laserLen / 20.0;
            }
            if (this.beamCone && this.beamCone.visible) {
                const coneRatio = Math.min(1.0, Math.max(0.08, (hitDist + 0.15) / maxRay));
                this.beamCone.scale.setScalar(coneRatio);
            }
        }
    }

    clear() {
        const engine = WinterEngine.getInstance();
        const scene = engine?.scene;
        if (!scene) return;

        if (this.aimCross) {
            scene.remove(this.aimCross);
            const children = this.aimCross.children;
            for (let i = 0; i < children.length; i++) {
                const child = children[i] as THREE.Mesh;
                if (child.isMesh) {
                    if (child.geometry) child.geometry.dispose();
                    if (child.material && (child.material as THREE.Material).dispose) {
                        (child.material as THREE.Material).dispose();
                    }
                }
            }
        }

        if (this.trajectoryLine) {
            scene.remove(this.trajectoryLine);
        }

        this.initialized = false;
    }
}

