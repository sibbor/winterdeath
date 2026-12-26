import * as THREE from 'three';
import type React from 'react';
import { System, SystemID } from './System';
import { GameSessionLogic } from '../game/session/GameSessionLogic';
import { PlayerAnimator } from '../entities/player/PlayerAnimator';
import { CharacterModels } from '../utils/assets/models/CharacterModels';
import { VehicleManager } from './VehicleManager';
import { audioEngine } from '../utils/audio/AudioEngine';
import { SoundID } from '../utils/audio/AudioTypes';
import { FXParticleType } from '../types/FXTypes';
import { StatID, PlayerStatusFlags } from '../types/CareerStats';
import { PlayerDeathState, DamageID } from '../entities/player/CombatTypes';
import { StatusEffectID } from '../types/StatusEffects';
import { GameCanvasProps } from '../types/CanvasTypes';
import { CAMERA_HEIGHT } from '../content/constants';

export class PlayerManager implements System {
    readonly systemId = SystemID.PLAYER_MANAGER;
    id = 'player_manager';
    enabled = true;
    persistent = false;
    isFixedStep = false; // Runs at variable render rates for visual animation smoothness

    private lastTeleportTimestamp = 0;

    // Pre-shaped scratchpad: all fields declared at construction to lock V8 hidden class.
    // Prevents JIT de-optimization caused by dynamic property addition during first update.
    private animStateScratch: any = {
        staminaRatio: 0,
        isMoving: false,
        isRushing: false,
        isDodging: false,
        dodgeStartTime: 0,
        isSpeaking: false,
        isThinking: false,
        isIdleLong: false,
        isWading: false,
        isSwimming: false,
        isStrafing: false,
        isBacking: false,
        strafeDirection: 0,
        moveForward: 0,
        moveRight: 0,
        stridePhase: 0,
        hipYaw: 0,
        leanX: 0,
        leanZ: 0,
        isDead: false,
        deathStartTime: 0,
        isBurning: false,
        isBurningDead: false,
        isShocked: false,
        isFreezing: false,
        isElectrocuted: false,
        isDrowned: false,
        isBiting: false,
        renderTime: 0,
        simTime: 0,
        currentSpeedRatio: 1,
        seed: 0,
        nodes: null,
        baseScale: 1,
        baseY: 0,
        activeWeapon: 0,
        isFiring: false,
        isChargingThrow: false,
        isReloading: false,
        reloadProgress: 0,
        lastShotTime: 0
    };

    constructor(
        private playerGroup: THREE.Group,
        private playerMeshRef: React.MutableRefObject<THREE.Group | null>,
        private refs: any,
        private propsRef: React.MutableRefObject<GameCanvasProps>
    ) { }

    init(session: GameSessionLogic) {
        this.lastTeleportTimestamp = this.refs.lastTeleportRef?.current || 0;
    }

    update(session: GameSessionLogic, delta: number, simTime: number, renderTime: number) {
        if (!session || !session.state) return;

        // --- 1. ZERO-GC TELEPORTATION GATING (Candidate D) ---
        const props = this.propsRef.current;
        if (props && props.teleportTarget && props.teleportTarget.timestamp > this.lastTeleportTimestamp) {
            const state = session.state;
            const isCinematic = state.ui.cinematicActive;
            const isBossIntro = this.refs.bossIntroRef?.current?.active || false;
            const isDead = (state.combat.statusFlags & PlayerStatusFlags.DEAD) !== 0;
            const isTeleportDisabled = state.sectorState?.isTeleportDisabled || false;

            if (!isCinematic && !isBossIntro && !isDead && !isTeleportDisabled) {
                this.teleportTo(session, props.teleportTarget.x, props.teleportTarget.z, props.teleportTarget.timestamp);
            }
        }

        // --- 2. PROCEDURAL ANIMATION POSES (Candidate E) ---
        const playerMesh = this.playerMeshRef.current;
        if (playerMesh) {
            const state = session.state;
            const sb = state.player.statsBuffer;
            const sf = state.combat.statusFlags;

            this.animStateScratch.staminaRatio = sb[StatID.STAMINA] / sb[StatID.MAX_STAMINA];
            this.animStateScratch.isMoving = state.player.isMoving;
            this.animStateScratch.isRushing = state.player.isRushing || (sf & PlayerStatusFlags.RUSHING) !== 0;
            this.animStateScratch.isDodging = state.player.isDodging || (sf & PlayerStatusFlags.DODGING) !== 0;
            this.animStateScratch.dodgeStartTime = state.player.dodgeStartTime;
            this.animStateScratch.isSpeaking = state.player.speakBounce > 0 || simTime < state.player.speakingUntil;
            this.animStateScratch.isThinking = simTime < state.player.thinkingUntil;
            this.animStateScratch.isIdleLong = (simTime - state.player.lastActionTime > 20000);
            this.animStateScratch.isWading = state.player.isWading;
            this.animStateScratch.isSwimming = state.player.isSwimming;

            // Compute Zero-GC movement direction relative to character facing (+Z rotated by playerGroup.rotation.y)
            const vel = state.player.velocity;
            const vx = vel ? vel.x : 0;
            const vz = vel ? vel.z : 0;
            const speedSq = vx * vx + vz * vz;
            if (state.player.isMoving && speedSq > 0.0001) {
                const invSpeed = 1.0 / Math.sqrt(speedSq);
                const mvx = vx * invSpeed;
                const mvz = vz * invSpeed;
                const rotY = this.playerGroup.rotation.y;
                const fwdX = Math.sin(rotY);
                const fwdZ = Math.cos(rotY);
                // Character-right in XZ plane (Three.js Y-up, facing +Z -> local right is -X)
                const rightX = -fwdZ;
                const rightZ = fwdX;
                const fwdDot = mvx * fwdX + mvz * fwdZ;
                const rightDot = mvx * rightX + mvz * rightZ;
                this.animStateScratch.moveForward = fwdDot;
                this.animStateScratch.moveRight = rightDot;
                this.animStateScratch.isBacking = fwdDot < -0.35;
                this.animStateScratch.isStrafing = Math.abs(rightDot) > 0.55 && Math.abs(fwdDot) < 0.75;
                this.animStateScratch.strafeDirection = rightDot >= 0 ? 1 : -1;
            } else if (state.player.isMoving) {
                this.animStateScratch.moveForward = state.player.isBacking ? -1 : 1;
                this.animStateScratch.moveRight = state.player.isStrafing ? (state.player.strafeDirection || 1) : 0;
                this.animStateScratch.isBacking = !!state.player.isBacking;
                this.animStateScratch.isStrafing = !!state.player.isStrafing;
                this.animStateScratch.strafeDirection = state.player.strafeDirection || 0;
            } else {
                this.animStateScratch.moveForward = 0;
                this.animStateScratch.moveRight = 0;
                this.animStateScratch.isBacking = false;
                this.animStateScratch.isStrafing = false;
                this.animStateScratch.strafeDirection = 0;
            }

            this.animStateScratch.isDead = (sf & PlayerStatusFlags.DEAD) !== 0;
            this.animStateScratch.deathStartTime = state.player.deathStartTime;
            this.animStateScratch.isBurning = state.combat.effectDurations[StatusEffectID.BURNING] > 0;
            this.animStateScratch.isBurningDead = state.player.deathState === PlayerDeathState.BURNED;
            this.animStateScratch.isShocked = (sf & PlayerStatusFlags.ELECTRIFIED) !== 0;
            this.animStateScratch.isFreezing = (sf & PlayerStatusFlags.FREEZING) !== 0;
            this.animStateScratch.isElectrocuted = state.player.deathState === PlayerDeathState.ELECTROCUTED;
            this.animStateScratch.isDrowned = state.player.deathState === PlayerDeathState.DROWNED;
            this.animStateScratch.isBiting = state.player.killerSource === DamageID.BITE;
            this.animStateScratch.renderTime = renderTime || state.renderTime;
            this.animStateScratch.simTime = simTime || state.simTime;
            this.animStateScratch.currentSpeedRatio = state.player.currentSpeedRatio;
            this.animStateScratch.seed = 0;
            this.animStateScratch.nodes = state.player.nodes;
            this.animStateScratch.baseScale = state.player.baseScale;
            this.animStateScratch.baseY = state.player.baseY;
            this.animStateScratch.activeWeapon = state.combat.activeWeapon;
            this.animStateScratch.isFiring = !!state.inputState?.fire;
            this.animStateScratch.isChargingThrow = state.combat.throwChargeStart > 0;
            this.animStateScratch.isReloading = !!state.combat.isReloading;
            if (state.combat.isReloading && state.combat.reloadDuration > 0) {
                this.animStateScratch.reloadProgress = Math.max(0, Math.min(1, 1.0 - (state.combat.reloadEndTime - simTime) / state.combat.reloadDuration));
            } else {
                this.animStateScratch.reloadProgress = 0;
            }
            this.animStateScratch.lastShotTime = state.combat.lastShotTime || 0;

            // Zero-GC active 3D weapon model swap
            CharacterModels.setActiveWeapon(state.player.nodes.rig, state.combat.activeWeapon, state.player.nodes);

            PlayerAnimator.update(playerMesh, this.animStateScratch, renderTime, delta);
        }
    }

    public teleportTo(session: GameSessionLogic, x: number, z: number, timestamp: number) {
        const state = session.state;

        // 1. Exit vehicle decoupling checks
        if (state.vehicle.active && state.vehicle.mesh) {
            const vehicleMesh = state.vehicle.mesh;
            const def = vehicleMesh.userData.vehicleDef;
            VehicleManager.exitVehicle(this.playerGroup, vehicleMesh, state, def);
        }

        // 2. Set player coordinates
        this.playerGroup.position.set(x, 0, z);

        // 3. Spawn arrival visuals & audio triggers
        if (session.callbacks?.spawnParticle) {
            session.callbacks.spawnParticle(x, 1, z, FXParticleType.FLASH, 1, undefined, undefined, undefined, 2);
        }
        audioEngine.playSound(SoundID.UI_CHIME);

        // 4. Move accompanying family followers
        const activeFamilyMembers = this.refs.activeFamilyMembers?.current;
        if (activeFamilyMembers) {
            for (let i = 0; i < activeFamilyMembers.length; i++) {
                const fm = activeFamilyMembers[i];
                if (fm.mesh && fm.following) {
                    const offX = (Math.random() - 0.5) * 3;
                    const offZ = (Math.random() - 0.5) * 3;
                    fm.mesh.position.set(x + offX, 0, z + offZ);
                    if (session.callbacks?.spawnParticle) {
                        session.callbacks.spawnParticle(x + offX, 1, z + offZ, FXParticleType.SMOKE, 10);
                    }
                }
            }
        }

        // 5. Update timestamp references & sync camera
        this.lastTeleportTimestamp = timestamp;
        if (this.refs.lastTeleportRef) {
            this.refs.lastTeleportRef.current = timestamp;
        }

        const cameraOffsetZ = this.propsRef.current.currentSectorData?.environment.cameraOffsetZ || 24;
        const cameraHeight = this.propsRef.current.currentSectorData?.environment.cameraHeight || CAMERA_HEIGHT;
        session.engine.camera.setPosition(x, cameraHeight, z + cameraOffsetZ, true);
        session.engine.camera.lookAt(this.playerGroup.position, true);

        if (this.refs.prevPosRef?.current) {
            this.refs.prevPosRef.current.copy(this.playerGroup.position);
        }
    }

    clear() {
        // Zero all fields individually to preserve V8 hidden class — do NOT replace with {}.
        this.animStateScratch.staminaRatio = 0;
        this.animStateScratch.isMoving = false;
        this.animStateScratch.isRushing = false;
        this.animStateScratch.isDodging = false;
        this.animStateScratch.dodgeStartTime = 0;
        this.animStateScratch.isSpeaking = false;
        this.animStateScratch.isThinking = false;
        this.animStateScratch.isIdleLong = false;
        this.animStateScratch.isWading = false;
        this.animStateScratch.isSwimming = false;
        this.animStateScratch.isStrafing = false;
        this.animStateScratch.isBacking = false;
        this.animStateScratch.strafeDirection = 0;
        this.animStateScratch.moveForward = 0;
        this.animStateScratch.moveRight = 0;
        this.animStateScratch.stridePhase = 0;
        this.animStateScratch.hipYaw = 0;
        this.animStateScratch.leanX = 0;
        this.animStateScratch.leanZ = 0;
        this.animStateScratch.isDead = false;
        this.animStateScratch.deathStartTime = 0;
        this.animStateScratch.isBurning = false;
        this.animStateScratch.isBurningDead = false;
        this.animStateScratch.isElectrocuted = false;
        this.animStateScratch.isDrowned = false;
        this.animStateScratch.isBiting = false;
        this.animStateScratch.renderTime = 0;
        this.animStateScratch.simTime = 0;
        this.animStateScratch.currentSpeedRatio = 1;
        this.animStateScratch.seed = 0;
        this.animStateScratch.nodes = null;
        this.animStateScratch.baseScale = 1;
        this.animStateScratch.baseY = 0;
    }
}