import * as THREE from 'three';
import { POIS, PoiCameraPreset, PoiID } from '../content/pois';
import { CAMERA_HEIGHT } from '../content/constants';
import { GameSessionLogic } from '../game/session/GameSessionLogic';
import { FXSystem } from './FXSystem';
import { FXParticleType } from '../types/FXTypes';
import { DataResolver } from '../core/data/DataResolver';

// --- ZERO-GC SCRATCHPADS ---
const _targetPos = new THREE.Vector3();
const _camStartPos = new THREE.Vector3();
const _camStartLook = new THREE.Vector3();
const _shoulderPos = new THREE.Vector3();
const _shoulderLook = new THREE.Vector3();
const _dronePos = new THREE.Vector3();
const _droneLook = new THREE.Vector3();
const _returnPos = new THREE.Vector3();
const _returnLook = new THREE.Vector3();
const _dirXZ = new THREE.Vector3();
const _rightXZ = new THREE.Vector3();
const _tmpLook = new THREE.Vector3();
const _dlgV1 = new THREE.Vector3();
const _dlgV2 = new THREE.Vector3();
const _dlgV3 = new THREE.Vector3();
const _poiBox = new THREE.Box3();
const _poiSize = new THREE.Vector3();
const _poiCenter = new THREE.Vector3();

export interface CutsceneOverlaySnapshot {
    active: boolean;
    poiId: PoiID | null;
    titleKey: string;
    reactionKey: string;
    mode?: 'poi' | 'collectible';
    showText?: boolean;
}

type OverlayListener = (snap: CutsceneOverlaySnapshot) => void;

function shortestAngleDelta(a: number, b: number): number {
    let d = (b - a) % (Math.PI * 2);
    if (d > Math.PI) d -= Math.PI * 2;
    if (d < -Math.PI) d += Math.PI * 2;
    return d;
}

const _headStack: THREE.Object3D[] = [];

function getHeadNode(root: THREE.Object3D): THREE.Object3D | null {
    if (root.userData._cachedHead !== undefined) {
        return root.userData._cachedHead;
    }
    let found: THREE.Object3D | null = null;
    _headStack.length = 0;
    _headStack.push(root);
    while (_headStack.length > 0) {
        const node = _headStack.pop()!;
        if (node.userData?.rig?.head) {
            found = node.userData.rig.head as THREE.Object3D;
            break;
        }
        const ch = node.children;
        for (let i = 0; i < ch.length; i++) {
            _headStack.push(ch[i]);
        }
    }
    _headStack.length = 0;
    root.userData._cachedHead = found;
    return found;
}

/**
 * CutsceneCameraSystem
 *
 * Pure 3D camera, character look/head-tilt and GPU Depth-of-Field + Bloom controller
 * shared across all three cutscene modes:
 *   1. POI Discovery Showcase (shoulder shot -> tailored drone orbit -> return)
 *   2. Boss Intro (shoulder shot -> dramatic low-angle drone sweep -> return)
 *   3. Dialogue Cinematics (NPC midpoint orbit / fixed cabin shot / smooth close + subtle DoF)
 *
 * UI overlays, HUD visibility, audio snapshots and dialogue scripts are handled externally.
 */
class CutsceneCameraController {
    // --- POI SHOWCASE STATE ---
    public poiActive = false;
    public poiId: PoiID | null = null;

    // --- COLLECTIBLE PICKUP CUTSCENE STATE ---
    public collectibleActive = false;
    private colStartTime = 0;
    private colDismissing = false;
    private colDismissStartTime = 0;
    private colDismissStartPos = new THREE.Vector3();
    private colDismissStartLook = new THREE.Vector3();
    private colObject: THREE.Group | null = null;
    private colOriginPos = new THREE.Vector3();
    private colSavedScale = new THREE.Vector3(1, 1, 1);
    private colSavedBodyY = 1.375;
    private colTextShown = false;
    private colLastSparkTime = 0;
    private colOnComplete: (() => void) | null = null;
    private colKeyHandler: ((e: KeyboardEvent) => void) | null = null;
    private colMouseHandler: ((e: MouseEvent) => void) | null = null;
    private colTouchHandler: ((e: TouchEvent) => void) | null = null;

    private startRenderTime = 0;
    private shoulderDur = 1500;
    private droneDur = 4500;
    private returnDur = 1000;
    private approachAngle = 0;
    private heroAngle = 0;
    private focusHeight = 5.0;
    private orbitRadius = 24.0;
    private droneHeight = 14.0;
    private topHeight = 14.0;
    private preset: PoiCameraPreset = PoiCameraPreset.FACADE;
    private savedPlayerYaw = 0;
    private targetPlayerYaw = 0;
    private targetHeadTilt = 0.25;
    private cameraOffsetZ = 40;
    private skipping = false;
    private needsPlayerSetup = false;
    private skipStartTime = 0;
    private skipStartPos = new THREE.Vector3();
    private skipStartLook = new THREE.Vector3();
    private onPoiCompleteCallback: (() => void) | null = null;

    // --- BOSS INTRO STATE ---
    private bossIntroActive = false;
    public isBossIntroActive(): boolean {
        return this.bossIntroActive;
    }
    private bossIntroStartTime = 0;
    private bossIntroDuration = 4500;
    private bossNeedsSetup = false;
    private bossStartPos = new THREE.Vector3();
    private bossStartLook = new THREE.Vector3();
    private bossLastPos = new THREE.Vector3();
    private bossApproachAngle = 0;
    private bossFocusHeight = 4.2;
    private onBossCompleteCallback: (() => void) | null = null;
    private bossKeyHandler: ((e: KeyboardEvent) => void) | null = null;

    public isShowcaseActive(): boolean {
        return this.poiActive || this.collectibleActive;
    }

    // Lightweight state emitter so CutsceneOverlay reacts without camera code owning HUD
    private overlayListeners = new Set<OverlayListener>();
    private overlaySnapshot: CutsceneOverlaySnapshot = {
        active: false,
        poiId: null,
        titleKey: '',
        reactionKey: ''
    };

    private keyHandler: ((e: KeyboardEvent) => void) | null = null;

    public subscribeOverlay(listener: OverlayListener): () => void {
        this.overlayListeners.add(listener);
        listener(this.overlaySnapshot);
        return () => {
            this.overlayListeners.delete(listener);
        };
    }

    private emitOverlay() {
        const snap = { ...this.overlaySnapshot };
        this.overlayListeners.forEach((fn) => fn(snap));
    }

    // =========================================================================
    // 1. POI DISCOVERY CAMERA
    // =========================================================================

    public startPoi(
        session: GameSessionLogic,
        poiId: PoiID,
        worldPos: { x: number; y?: number; z: number },
        onComplete?: () => void
    ): boolean {
        if (this.poiActive) return false;
        const def = POIS[poiId];
        if (!def) return false;

        const engine = session.engine;
        const state = session.state;
        const cam = engine.camera;

        if (state.ui.cinematicActive || state.ui.bossIntroActive) {
            return false;
        }

        const profile = def.cameraProfile;
        this.poiActive = true;
        this.poiId = poiId;
        this.preset = profile.preset;
        this.heroAngle = profile.heroYaw;
        this.focusHeight = profile.focusHeight;

        // Measure actual POI bounding size & world rotation in scene so large/rotated POIs always frame their exact FRONT!
        let measuredRadius = 0;
        let measuredHeight = 0;
        let measuredWorldYaw = 0;
        let bestPoiDistSq = Infinity;
        const sceneChildren = engine.scene?.children;
        if (sceneChildren) {
            for (let i = 0; i < sceneChildren.length; i++) {
                const ch = sceneChildren[i];
                if (!ch || !ch.visible || ch.name === 'StaticWorldBatches' || ch.name === 'GROUND') continue;
                const ud = ch.userData;
                if (ud?.isPlayer || ud?.isEnemy || ud?.isFamilyMember || ud?.isNpc || ud?.isWildlife || ud?.isWater || ud?.isEngineStatic) continue;
                const dx = ch.position.x - worldPos.x;
                const dz = ch.position.z - worldPos.z;
                const dSq = dx * dx + dz * dz;
                if (dSq < 14 * 14) {
                    _poiBox.setFromObject(ch);
                    if (!_poiBox.isEmpty()) {
                        _poiBox.getSize(_poiSize);
                        if (_poiSize.x < 90 && _poiSize.z < 90) {
                            const horizR = Math.hypot(_poiSize.x, _poiSize.z) * 0.5;
                            if (horizR > measuredRadius) measuredRadius = horizR;
                            if (_poiSize.y > measuredHeight) measuredHeight = _poiSize.y;
                            if (dSq < bestPoiDistSq && horizR > 2.5) {
                                bestPoiDistSq = dSq;
                                measuredWorldYaw = ch.rotation.y || 0;
                            }
                        }
                    }
                }
            }
        }
        this.heroAngle = profile.heroYaw + measuredWorldYaw;

        // Generous zoom-out: factor in POI bounding size + 1.45x profile radius so entire POI stays framed
        const baseOrbit = profile.orbitRadius * 1.45;
        const sizeOrbit = measuredRadius > 0 ? measuredRadius * 2.25 + 8.0 : 0;
        this.orbitRadius = Math.max(baseOrbit, sizeOrbit);

        const baseDroneH = profile.droneHeight * 1.32;
        const sizeDroneH = measuredHeight > 0 ? measuredHeight * 0.95 + 7.5 : 0;
        this.droneHeight = Math.max(baseDroneH, sizeDroneH);
        this.topHeight = Math.max((profile.topHeight ?? profile.droneHeight) * 1.15, measuredHeight + 6.0);
        if (measuredHeight > 0 && profile.preset !== PoiCameraPreset.TALL_TOWER) {
            this.focusHeight = Math.max(profile.focusHeight, measuredHeight * 0.42);
        }
        this.onPoiCompleteCallback = onComplete || null;

        this.shoulderDur = 1500;
        this.droneDur = profile.preset === PoiCameraPreset.TALL_TOWER
            ? 5600
            : profile.preset === PoiCameraPreset.LARGE_BUILDING
                ? 4800
                : profile.preset === PoiCameraPreset.WALL_PORTAL
                    ? 3600
                    : 4200;
        this.returnDur = 1000;
        this.skipping = false;
        this.needsPlayerSetup = true;
        this.startRenderTime = engine.renderTime;

        _targetPos.set(worldPos.x, worldPos.y || 0, worldPos.z);
        _camStartPos.copy(cam.position);
        if (cam.lookAtTarget) {
            _camStartLook.copy(cam.lookAtTarget);
        } else {
            _camStartLook.copy(_targetPos);
        }

        const sector = session.systems.sector?.getCurrentSector?.();
        this.cameraOffsetZ = sector?.environment?.cameraOffsetZ ?? 40;

        cam.setCinematic(true);

        this.overlaySnapshot = {
            active: true,
            poiId,
            titleKey: def.displayNameKey,
            reactionKey: def.reactionKey,
            mode: 'poi',
            showText: true
        };
        this.emitOverlay();

        // Only Escape skips POI cutscenes
        this.detachSkipListeners();
        this.keyHandler = (e: KeyboardEvent) => {
            if (e.code === 'Escape') {
                e.preventDefault();
                e.stopImmediatePropagation();
                this.requestPoiSkip(engine);
            }
        };
        window.addEventListener('keydown', this.keyHandler, true);

        return true;
    }

    public requestPoiSkip(engine: any) {
        if (!this.poiActive || this.skipping) return;
        const now = engine.renderTime;
        if (now - this.startRenderTime < 300) return;

        this.skipping = true;
        this.skipStartTime = now;
        this.skipStartPos.copy(engine.camera.position);
        if (engine.camera.lookAtTarget) {
            this.skipStartLook.copy(engine.camera.lookAtTarget);
        } else {
            this.skipStartLook.copy(_targetPos);
        }
    }

    private detachSkipListeners() {
        if (this.keyHandler) {
            window.removeEventListener('keydown', this.keyHandler, true);
            this.keyHandler = null;
        }
    }

    public updatePoi(
        session: GameSessionLogic,
        playerGroup: THREE.Group,
        activeFamilyMembers: any[],
        renderTime: number
    ) {
        if (!this.poiActive) return;

        const engine = session.engine;
        const cam = engine.camera;
        const px = playerGroup.position.x;
        const py = playerGroup.position.y;
        const pz = playerGroup.position.z;

        if (this.needsPlayerSetup) {
            this.needsPlayerSetup = false;
            this.setupPlayerFraming(playerGroup, this.focusHeight);
        }

        _returnPos.set(px, py + CAMERA_HEIGHT, pz + this.cameraOffsetZ);
        _returnLook.set(px, py, pz);

        if (this.skipping) {
            const skipElapsed = Math.max(0, renderTime - this.skipStartTime);
            const p = Math.min(1, skipElapsed / 320);
            const ease = THREE.MathUtils.smoothstep(p, 0, 1);

            cam.setPosition(
                THREE.MathUtils.lerp(this.skipStartPos.x, _returnPos.x, ease),
                THREE.MathUtils.lerp(this.skipStartPos.y, _returnPos.y, ease),
                THREE.MathUtils.lerp(this.skipStartPos.z, _returnPos.z, ease)
            );
            _tmpLook.lerpVectors(this.skipStartLook, _returnLook, ease);
            cam.lookAt(_tmpLook);

            this.applyHeadTilts(playerGroup, activeFamilyMembers, 1 - ease);
            engine.setPoiFocus(1 - ease);

            if (p >= 1) {
                this.finishPoi(session, playerGroup, activeFamilyMembers);
            }
            return;
        }

        const elapsed = Math.max(0, renderTime - this.startRenderTime);
        const phase1End = this.shoulderDur;
        const phase2End = phase1End + this.droneDur;
        const totalDur = phase2End + this.returnDur;

        if (elapsed < phase1End) {
            const p = elapsed / phase1End;
            const ease = THREE.MathUtils.smoothstep(p, 0, 1);

            const yawDelta = shortestAngleDelta(this.savedPlayerYaw, this.targetPlayerYaw);
            playerGroup.rotation.y = this.savedPlayerYaw + yawDelta * ease;
            this.turnFamilyTowardTarget(activeFamilyMembers, ease);
            this.applyHeadTilts(playerGroup, activeFamilyMembers, ease);

            cam.setPosition(
                THREE.MathUtils.lerp(_camStartPos.x, _shoulderPos.x, ease),
                THREE.MathUtils.lerp(_camStartPos.y, _shoulderPos.y, ease),
                THREE.MathUtils.lerp(_camStartPos.z, _shoulderPos.z, ease)
            );
            _tmpLook.lerpVectors(_camStartLook, _shoulderLook, ease);
            cam.lookAt(_tmpLook);

            engine.setPoiFocus(ease);
            return;
        }

        if (elapsed < phase2End) {
            const p = (elapsed - phase1End) / this.droneDur;
            this.applyHeadTilts(playerGroup, activeFamilyMembers, 1.0);
            engine.setPoiFocus(1.0);

            const liftBlend = THREE.MathUtils.smoothstep(Math.min(1, p / 0.25), 0, 1);
            const heroCenter = this.heroAngle;
            let currAngle: number;
            let orbitR = this.orbitRadius;
            let orbitY = this.droneHeight;
            let lookY = this.focusHeight;

            if (this.preset === PoiCameraPreset.WALL_PORTAL) {
                // Keep camera strictly in front of mountain/cliff-embedded portals and dolly in toward the opening
                const approachOffset = THREE.MathUtils.clamp(shortestAngleDelta(heroCenter, this.approachAngle), -0.18, 0.18);
                const startA = heroCenter + approachOffset;
                const endA = heroCenter;
                const easeP = THREE.MathUtils.smoothstep(p, 0, 1);
                currAngle = THREE.MathUtils.lerp(startA, endA, easeP);
                orbitR = THREE.MathUtils.lerp(this.orbitRadius * 1.15, this.orbitRadius * 0.72, easeP);
                orbitY = THREE.MathUtils.lerp(this.droneHeight, this.focusHeight + 1.2, easeP);
            } else {
                const sweepStart = this.approachAngle;
                const deltaToHero = shortestAngleDelta(sweepStart, heroCenter);
                const sweepSign = deltaToHero >= 0 ? 1 : -1;
                const extraArc = this.preset === PoiCameraPreset.TALL_TOWER ? 1.85 : this.preset === PoiCameraPreset.LARGE_BUILDING ? 1.25 : 0.95;
                const totalArc = deltaToHero + sweepSign * extraArc;
                const easedArcT = p - 0.08 * Math.sin(p * Math.PI * 2);
                currAngle = sweepStart + totalArc * THREE.MathUtils.clamp(easedArcT, 0, 1);

                if (this.preset === PoiCameraPreset.TALL_TOWER) {
                    const climbT = THREE.MathUtils.smoothstep(Math.max(0, (p - 0.35) / 0.65), 0, 1);
                    orbitY = THREE.MathUtils.lerp(this.droneHeight, this.topHeight + 5.0, climbT);
                    lookY = THREE.MathUtils.lerp(this.focusHeight, this.topHeight - 2.0, climbT);
                    orbitR = THREE.MathUtils.lerp(this.orbitRadius, Math.max(15.0, this.orbitRadius * 0.72), climbT);
                } else if (this.preset === PoiCameraPreset.LARGE_BUILDING) {
                    orbitY = this.droneHeight + Math.sin(p * Math.PI) * 5.0;
                    orbitR = this.orbitRadius * (1.0 + Math.sin(p * Math.PI) * 0.08);
                } else {
                    orbitY = this.droneHeight + Math.sin(p * Math.PI) * 2.2;
                }
            }

            const targetX = _targetPos.x + Math.sin(currAngle) * orbitR;
            const targetZ = _targetPos.z + Math.cos(currAngle) * orbitR;

            _dronePos.set(
                THREE.MathUtils.lerp(_shoulderPos.x, targetX, liftBlend),
                THREE.MathUtils.lerp(_shoulderPos.y, orbitY, liftBlend),
                THREE.MathUtils.lerp(_shoulderPos.z, targetZ, liftBlend)
            );
            _droneLook.set(_targetPos.x, lookY, _targetPos.z);

            cam.setPosition(_dronePos.x, _dronePos.y, _dronePos.z);
            cam.lookAt(_droneLook);
            return;
        }

        if (elapsed < totalDur) {
            const p = (elapsed - phase2End) / this.returnDur;
            const ease = THREE.MathUtils.smoothstep(p, 0, 1);

            cam.setPosition(
                THREE.MathUtils.lerp(_dronePos.x, _returnPos.x, ease),
                THREE.MathUtils.lerp(_dronePos.y, _returnPos.y, ease),
                THREE.MathUtils.lerp(_dronePos.z, _returnPos.z, ease)
            );
            _tmpLook.lerpVectors(_droneLook, _returnLook, ease);
            cam.lookAt(_tmpLook);

            this.applyHeadTilts(playerGroup, activeFamilyMembers, 1 - ease);
            engine.setPoiFocus(1 - ease);
            return;
        }

        this.finishPoi(session, playerGroup, activeFamilyMembers);
    }

    private finishPoi(session: GameSessionLogic, playerGroup: THREE.Group, activeFamilyMembers: any[]) {
        const engine = session.engine;
        const state = session.state;

        this.applyHeadTilts(playerGroup, activeFamilyMembers, 0);
        engine.setPoiFocus(0);
        engine.camera.setCinematic(false);
        engine.isSimulationPaused = false;
        engine.input.clearActions();

        // Grant 1.5s grace invulnerability when world pause releases
        (state.combat as any).poiGraceUntil = (state.simTime || 0) + 1500;

        this.detachSkipListeners();
        this.poiActive = false;
        this.poiId = null;
        this.overlaySnapshot = {
            active: false,
            poiId: null,
            titleKey: '',
            reactionKey: ''
        };
        this.emitOverlay();

        const cb = this.onPoiCompleteCallback;
        this.onPoiCompleteCallback = null;
        if (cb) cb();
    }

    // =========================================================================
    // 2. BOSS INTRO CAMERA
    // =========================================================================

    public startBossIntro(
        engine: any,
        bossMesh: THREE.Object3D,
        durationMs: number = 4500,
        onComplete?: () => void
    ) {
        this.bossIntroActive = true;
        this.bossIntroStartTime = engine.renderTime || performance.now();
        this.bossIntroDuration = durationMs;
        this.bossNeedsSetup = true;
        this.bossFocusHeight = 4.2;
        this.onBossCompleteCallback = onComplete || null;

        this.bossStartPos.copy(engine.camera.position);
        if (engine.camera.lookAtTarget) {
            this.bossStartLook.copy(engine.camera.lookAtTarget);
        } else {
            this.bossStartLook.copy(bossMesh.position);
        }
        this.bossLastPos.copy(this.bossStartPos);
        engine.camera.setCinematic(true);

        // Only Escape skips BossIntro cutscenes
        this.detachBossSkipListeners();
        this.bossKeyHandler = (e: KeyboardEvent) => {
            if (e.code === 'Escape') {
                e.preventDefault();
                e.stopImmediatePropagation();
                this.requestBossIntroSkip();
            }
        };
        window.addEventListener('keydown', this.bossKeyHandler, true);
    }

    public requestBossIntroSkip() {
        if (!this.bossIntroActive) return;
        const cb = this.onBossCompleteCallback;
        this.onBossCompleteCallback = null;
        this.detachBossSkipListeners();
        if (cb) cb();
    }

    private detachBossSkipListeners() {
        if (this.bossKeyHandler) {
            window.removeEventListener('keydown', this.bossKeyHandler, true);
            this.bossKeyHandler = null;
        }
    }

    public updateBossIntro(
        session: GameSessionLogic,
        playerGroup: THREE.Group,
        activeFamilyMembers: any[],
        bossMesh: THREE.Object3D,
        renderTime: number
    ) {
        const engine = session.engine;
        const cam = engine.camera;
        const bx = bossMesh.position.x;
        const by = bossMesh.position.y;
        const bz = bossMesh.position.z;

        _targetPos.set(bx, by, bz);

        if (!this.bossIntroActive) {
            this.startBossIntro(engine, bossMesh, 4500);
        }

        if (this.bossNeedsSetup) {
            this.bossNeedsSetup = false;
            this.bossIntroStartTime = renderTime;
            this.bossStartPos.copy(cam.position);
            if (cam.lookAtTarget) {
                this.bossStartLook.copy(cam.lookAtTarget);
            }
            this.bossLastPos.copy(this.bossStartPos);
            this.setupPlayerFraming(playerGroup, by + this.bossFocusHeight);
            this.bossApproachAngle = this.approachAngle;
            const sector = session.systems.sector?.getCurrentSector?.();
            this.cameraOffsetZ = sector?.environment?.cameraOffsetZ ?? 40;
        }

        const elapsed = Math.max(0, renderTime - this.bossIntroStartTime);
        const phase1End = 1100;
        const phase2End = Math.max(phase1End + 500, this.bossIntroDuration - 900);
        const totalDur = this.bossIntroDuration;

        const px = playerGroup.position.x;
        const py = playerGroup.position.y;
        const pz = playerGroup.position.z;
        _returnPos.set(px, py + CAMERA_HEIGHT, pz + this.cameraOffsetZ);
        _returnLook.set(px, py, pz);

        if (elapsed < phase1End) {
            const p = elapsed / phase1End;
            const ease = THREE.MathUtils.smoothstep(p, 0, 1);

            const yawDelta = shortestAngleDelta(this.savedPlayerYaw, this.targetPlayerYaw);
            playerGroup.rotation.y = this.savedPlayerYaw + yawDelta * ease;
            this.turnFamilyTowardTarget(activeFamilyMembers, ease);
            this.applyHeadTilts(playerGroup, activeFamilyMembers, ease);

            cam.setPosition(
                THREE.MathUtils.lerp(this.bossStartPos.x, _shoulderPos.x, ease),
                THREE.MathUtils.lerp(this.bossStartPos.y, _shoulderPos.y, ease),
                THREE.MathUtils.lerp(this.bossStartPos.z, _shoulderPos.z, ease)
            );
            _tmpLook.lerpVectors(this.bossStartLook, _shoulderLook, ease);
            cam.lookAt(_tmpLook);
            this.bossLastPos.copy(cam.position);
            engine.setPoiFocus(ease);
            return;
        }

        if (elapsed < phase2End) {
            const p = (elapsed - phase1End) / (phase2End - phase1End);
            const liftBlend = THREE.MathUtils.smoothstep(Math.min(1, p / 0.25), 0, 1);

            this.applyHeadTilts(playerGroup, activeFamilyMembers, 1.0);
            engine.setPoiFocus(1.0);

            const currAngle = this.bossApproachAngle + THREE.MathUtils.smoothstep(p, 0, 1) * 1.35;
            const orbitR = THREE.MathUtils.lerp(20.0, 15.5, THREE.MathUtils.smoothstep(p, 0, 1));
            const orbitY = THREE.MathUtils.lerp(10.5, 8.0, THREE.MathUtils.smoothstep(p, 0, 1));

            const targetX = bx + Math.sin(currAngle) * orbitR;
            const targetZ = bz + Math.cos(currAngle) * orbitR;

            _dronePos.set(
                THREE.MathUtils.lerp(_shoulderPos.x, targetX, liftBlend),
                THREE.MathUtils.lerp(_shoulderPos.y, orbitY, liftBlend),
                THREE.MathUtils.lerp(_shoulderPos.z, targetZ, liftBlend)
            );
            _droneLook.set(bx, by + this.bossFocusHeight, bz);

            cam.setPosition(_dronePos.x, _dronePos.y, _dronePos.z);
            cam.lookAt(_droneLook);
            this.bossLastPos.copy(_dronePos);
            return;
        }

        const p = Math.min(1, (elapsed - phase2End) / Math.max(1, totalDur - phase2End));
        const ease = THREE.MathUtils.smoothstep(p, 0, 1);

        cam.setPosition(
            THREE.MathUtils.lerp(this.bossLastPos.x, _returnPos.x, ease),
            THREE.MathUtils.lerp(this.bossLastPos.y, _returnPos.y, ease),
            THREE.MathUtils.lerp(this.bossLastPos.z, _returnPos.z, ease)
        );
        _tmpLook.lerpVectors(_droneLook, _returnLook, ease);
        cam.lookAt(_tmpLook);

        this.applyHeadTilts(playerGroup, activeFamilyMembers, 1 - ease);
        engine.setPoiFocus(1 - ease);
    }

    public endBossIntro(engine?: any, playerGroup?: THREE.Group | null, activeFamilyMembers?: any[]) {
        this.detachBossSkipListeners();
        this.bossIntroActive = false;
        this.onBossCompleteCallback = null;
        if (playerGroup) {
            this.applyHeadTilts(playerGroup, activeFamilyMembers || [], 0);
        }
        if (engine) {
            engine.setPoiFocus?.(0);
            engine.camera?.setCinematic?.(false);
        }
    }

    // =========================================================================
    // 3. DIALOGUE CINEMATIC CAMERA
    // =========================================================================

    /**
     * Drives dialogue camera framing (NPC midpoint orbit, group focus, or fixed world pose)
     * plus subtle DoF/Bloom focus. Returns true if the closing transition finished.
     */
    public updateDialogueCamera(
        session: GameSessionLogic,
        cinematic: any,
        playerPos: THREE.Vector3,
        activeFamilyMembers: any[],
        renderTime: number
    ): boolean {
        const engine = session.engine;
        const cam = engine.camera;
        const totalElapsed = renderTime - cinematic.startTime;

        let t = 0;
        if (cinematic.active && !cinematic.isClosing) {
            t = Math.min(1.0, totalElapsed / 2000);
            t = 1.0 - Math.pow(1.0 - t, 3);
            engine.setPoiFocus(t * 0.55); // Subtle cinematic DoF + warm bloom during dialogue
        } else if (cinematic.isClosing) {
            const elapsedSinceClose = renderTime - cinematic.closeStartTime;
            t = 1.0 - Math.min(1.0, Math.pow(elapsedSinceClose / 1500, 2));
            engine.setPoiFocus(t * 0.55);
            if (elapsedSinceClose >= 1500) {
                cinematic.isClosing = false;
                engine.setPoiFocus(0);
                cam.setCinematic(false);
                return true;
            }
        }

        if (cinematic.hasTarget && cinematic.target) {
            if (cinematic.targetPos && cinematic.lookAtPos && cinematic.rotationSpeed === 0) {
                cam.setPosition(cinematic.targetPos.x, cinematic.targetPos.y, cinematic.targetPos.z);
                cam.lookAt(cinematic.lookAtPos);
            } else {
                const isSector3IntroDialogue = cinematic.sectorId === 3 && (cinematic.dialogueId === 0 || cinematic.dialogueId === 1);
                const isPlayerTarget = cinematic.target === session.playerGroup || cinematic.target?.userData?.isPlayer;

                if (isSector3IntroDialogue || isPlayerTarget) {
                    _dlgV3.copy(playerPos);
                    let count = 1;
                    if (activeFamilyMembers) {
                        for (let i = 0; i < activeFamilyMembers.length; i++) {
                            const fm = activeFamilyMembers[i];
                            if (fm.mesh && fm.following && fm.mesh.visible) {
                                _dlgV1.setFromMatrixPosition(fm.mesh.matrixWorld);
                                _dlgV3.add(_dlgV1);
                                count++;
                            }
                        }
                    }
                    _dlgV3.divideScalar(count);
                    _dlgV1.copy(_dlgV3);
                } else {
                    cinematic.target.getWorldPosition(_dlgV3);
                    _dlgV1.set(
                        (_dlgV3.x + playerPos.x) * 0.5,
                        (_dlgV3.y + playerPos.y) * 0.5,
                        (_dlgV3.z + playerPos.z) * 0.5
                    );
                }

                const zoomFactor = 1.0 - (t * (cinematic.zoom || 0.4));
                const angle = totalElapsed * (cinematic.rotationSpeed || 0.00015);
                const focusPosX = _dlgV1.x + Math.sin(angle) * (15 * zoomFactor);
                const focusPosY = _dlgV1.y + (12 * zoomFactor);
                const focusPosZ = _dlgV1.z + Math.cos(angle) * (15 * zoomFactor);

                cam.setPosition(
                    THREE.MathUtils.lerp(cinematic.startPos.x, focusPosX, t),
                    THREE.MathUtils.lerp(cinematic.startPos.y, focusPosY, t),
                    THREE.MathUtils.lerp(cinematic.startPos.z, focusPosZ, t)
                );

                _dlgV1.y += 1.5;
                cam.lookAt(
                    THREE.MathUtils.lerp(cinematic.startLookAt.x, _dlgV1.x, t),
                    THREE.MathUtils.lerp(cinematic.startLookAt.y, _dlgV1.y, t),
                    THREE.MathUtils.lerp(cinematic.startLookAt.z, _dlgV1.z, t)
                );
            }
        } else if (cinematic.hasTarget && cinematic.targetPos) {
            _dlgV1.copy(cinematic.targetPos);
            const tFast = Math.min(1.0, t * 2);
            const angle = totalElapsed * (cinematic.rotationSpeed || 0.00015);
            const radius = 25 * (cinematic.zoom || 0.4);

            cam.setPosition(
                THREE.MathUtils.lerp(cinematic.startPos.x, _dlgV1.x + Math.cos(angle) * radius, tFast),
                THREE.MathUtils.lerp(cinematic.startPos.y, _dlgV1.y + 15 * (cinematic.zoom || 0.4), tFast),
                THREE.MathUtils.lerp(cinematic.startPos.z, _dlgV1.z + Math.sin(angle) * radius, tFast)
            );

            const lookTarget = cinematic.lookAtPos || _dlgV1;
            cam.lookAt(
                THREE.MathUtils.lerp(cinematic.startLookAt.x, lookTarget.x, tFast),
                THREE.MathUtils.lerp(cinematic.startLookAt.y, lookTarget.y, tFast),
                THREE.MathUtils.lerp(cinematic.startLookAt.z, lookTarget.z, tFast)
            );
        }

        return false;
    }

    // =========================================================================
    // SHARED FRAMING & RESET HELPERS
    // =========================================================================

    private setupPlayerFraming(playerGroup: THREE.Group, targetHeight: number) {
        const px = playerGroup.position.x;
        const py = playerGroup.position.y;
        const pz = playerGroup.position.z;

        this.approachAngle = Math.atan2(px - _targetPos.x, pz - _targetPos.z);

        _dirXZ.set(_targetPos.x - px, 0, _targetPos.z - pz);
        const distXZ = Math.max(4.0, _dirXZ.length());
        _dirXZ.normalize();
        _rightXZ.set(-_dirXZ.z, 0, _dirXZ.x);

        _shoulderPos.set(
            px - _dirXZ.x * 3.4 + _rightXZ.x * 1.0,
            py + 2.35,
            pz - _dirXZ.z * 3.4 + _rightXZ.z * 1.0
        );
        _shoulderLook.set(_targetPos.x, targetHeight, _targetPos.z);

        this.savedPlayerYaw = playerGroup.rotation.y;
        this.targetPlayerYaw = Math.atan2(_targetPos.x - px, _targetPos.z - pz);

        const elevAngle = Math.atan2(Math.max(0.5, targetHeight - (py + 1.6)), distXZ);
        this.targetHeadTilt = THREE.MathUtils.clamp(elevAngle * 1.25, 0.12, 0.62);
    }

    private turnFamilyTowardTarget(activeFamilyMembers: any[], ease: number) {
        if (!activeFamilyMembers) return;
        for (let i = 0; i < activeFamilyMembers.length; i++) {
            const fm = activeFamilyMembers[i];
            if (!fm || !fm.following || !fm.mesh || !fm.mesh.visible) continue;
            const targetYaw = Math.atan2(_targetPos.x - fm.mesh.position.x, _targetPos.z - fm.mesh.position.z);
            const delta = shortestAngleDelta(fm.mesh.rotation.y, targetYaw);
            fm.mesh.rotation.y += delta * Math.min(1, ease * 0.25 + 0.08);
        }
    }

    private applyHeadTilts(playerGroup: THREE.Group, activeFamilyMembers: any[], factor: number) {
        const tilt = -this.targetHeadTilt * factor;
        const pHead = getHeadNode(playerGroup);
        if (pHead) pHead.rotation.x = tilt;

        if (!activeFamilyMembers) return;
        for (let i = 0; i < activeFamilyMembers.length; i++) {
            const fm = activeFamilyMembers[i];
            if (!fm || !fm.following || !fm.mesh || !fm.mesh.visible) continue;
            const fHead = getHeadNode(fm.mesh);
            if (fHead) fHead.rotation.x = tilt;
        }
    }

    // =========================================================================
    // 1b. COLLECTIBLE PICKUP CUTSCENE (Crouch & Reach -> Hovering 3D Showcase -> Any Key/Click to Resume)
    // =========================================================================

    public startCollectible(
        session: GameSessionLogic,
        collectibleObj: THREE.Group,
        collectibleId: string | number,
        onComplete?: () => void
    ): boolean {
        if (this.poiActive || this.collectibleActive || this.bossIntroActive) return false;
        const engine = session.engine;
        const state = session.state;
        const cam = engine.camera;
        if (state.ui.cinematicActive || state.ui.bossIntroActive) return false;

        this.collectibleActive = true;
        this.colStartTime = engine.renderTime;
        this.colDismissing = false;
        this.colTextShown = false;
        this.colLastSparkTime = 0;
        this.colObject = collectibleObj;
        this.colOriginPos.copy(collectibleObj.position);
        this.colSavedScale.copy(collectibleObj.scale);
        this.colOnComplete = onComplete || null;

        const playerBody = session.playerGroup?.children?.[0];
        this.colSavedBodyY = playerBody?.userData?.baseY ?? playerBody?.position?.y ?? 1.375;

        collectibleObj.matrixAutoUpdate = true;
        collectibleObj.traverse((ch) => { ch.matrixAutoUpdate = true; });

        _camStartPos.copy(cam.position);
        if (cam.lookAtTarget) _camStartLook.copy(cam.lookAtTarget);
        else _camStartLook.copy(collectibleObj.position);

        const sector = session.systems.sector?.getCurrentSector?.();
        this.cameraOffsetZ = sector?.environment?.cameraOffsetZ ?? 40;

        cam.setCinematic(true);

        const colSmi = DataResolver.resolveCollectibleID(collectibleId);
        const titleKey = colSmi !== undefined ? DataResolver.getCollectibleName(colSmi) : '';
        const descKey = colSmi !== undefined ? DataResolver.getCollectibleDescription(colSmi) : '';

        this.overlaySnapshot = {
            active: true,
            poiId: null,
            titleKey,
            reactionKey: descKey,
            mode: 'collectible',
            showText: false
        };
        this.emitOverlay();

        // Any key or mouse/touch click dismisses once the item has risen and text has faded in
        this.detachCollectibleListeners();
        const tryDismiss = (e: Event) => {
            if (!this.collectibleActive || this.colDismissing) return;
            if (engine.renderTime - this.colStartTime < 750) return;
            e.preventDefault();
            e.stopImmediatePropagation();
            this.requestCollectibleDismiss(engine);
        };
        this.colKeyHandler = (e: KeyboardEvent) => tryDismiss(e);
        this.colMouseHandler = (e: MouseEvent) => tryDismiss(e);
        this.colTouchHandler = (e: TouchEvent) => tryDismiss(e);
        window.addEventListener('keydown', this.colKeyHandler, true);
        window.addEventListener('mousedown', this.colMouseHandler, true);
        window.addEventListener('touchstart', this.colTouchHandler, true);

        return true;
    }

    public requestCollectibleDismiss(engine: any) {
        if (!this.collectibleActive || this.colDismissing) return;
        this.colDismissing = true;
        this.colDismissStartTime = engine.renderTime;
        this.colDismissStartPos.copy(engine.camera.position);
        if (engine.camera.lookAtTarget) this.colDismissStartLook.copy(engine.camera.lookAtTarget);

        // Hide the 3D collectible immediately & fade out title/description
        if (this.colObject) {
            this.colObject.visible = false;
        }
        this.overlaySnapshot = {
            active: false,
            poiId: null,
            titleKey: '',
            reactionKey: '',
            mode: 'collectible',
            showText: false
        };
        this.emitOverlay();
    }

    private detachCollectibleListeners() {
        if (this.colKeyHandler) {
            window.removeEventListener('keydown', this.colKeyHandler, true);
            this.colKeyHandler = null;
        }
        if (this.colMouseHandler) {
            window.removeEventListener('mousedown', this.colMouseHandler, true);
            this.colMouseHandler = null;
        }
        if (this.colTouchHandler) {
            window.removeEventListener('touchstart', this.colTouchHandler, true);
            this.colTouchHandler = null;
        }
    }

    public updateCollectible(
        session: GameSessionLogic,
        playerGroup: THREE.Group,
        renderTime: number
    ) {
        if (!this.collectibleActive) return;

        const engine = session.engine;
        const cam = engine.camera;
        const px = playerGroup.position.x;
        const py = playerGroup.position.y;
        const pz = playerGroup.position.z;
        const elapsed = Math.max(0, renderTime - this.colStartTime);

        _returnPos.set(px, py + CAMERA_HEIGHT, pz + this.cameraOffsetZ);
        _returnLook.set(px, py, pz);

        const body = playerGroup.children[0];
        const rig = playerGroup.userData?.rig || body?.userData?.rig;

        // Smooth camera return on dismiss
        if (this.colDismissing) {
            const dElapsed = Math.max(0, renderTime - this.colDismissStartTime);
            const p = Math.min(1, dElapsed / 380);
            const ease = THREE.MathUtils.smoothstep(p, 0, 1);

            cam.setPosition(
                THREE.MathUtils.lerp(this.colDismissStartPos.x, _returnPos.x, ease),
                THREE.MathUtils.lerp(this.colDismissStartPos.y, _returnPos.y, ease),
                THREE.MathUtils.lerp(this.colDismissStartPos.z, _returnPos.z, ease)
            );
            _tmpLook.set(
                THREE.MathUtils.lerp(this.colDismissStartLook.x, _returnLook.x, ease),
                THREE.MathUtils.lerp(this.colDismissStartLook.y, _returnLook.y, ease),
                THREE.MathUtils.lerp(this.colDismissStartLook.z, _returnLook.z, ease)
            );
            cam.lookAt(_tmpLook);
            engine.setPoiFocus?.(1.0 - ease);

            // Reset player posture smoothly
            if (body) body.position.y = THREE.MathUtils.lerp(body.position.y, this.colSavedBodyY, Math.min(1, ease + 0.25));
            const pHead = getHeadNode(playerGroup);
            if (pHead) pHead.rotation.x *= (1 - ease);
            if (rig?.rightArm) rig.rightArm.rotation.x *= (1 - ease);
            if (rig?.torso) rig.torso.rotation.x *= (1 - ease);

            if (p >= 1) {
                this.finishCollectible(session, playerGroup);
            }
            return;
        }

        // Phase 1 (0..550ms): Player crouches down & reaches toward the collectible
        // Phase 2 (550ms+): Player rises, collectible floats & rotates above head with blue sparkles
        const crouchDuration = 550;
        const riseDuration = 450;

        // Turn player smoothly toward the collectible initially, then slightly toward camera
        const col = this.colObject;
        if (elapsed < crouchDuration) {
            const p = elapsed / crouchDuration;
            const crouchCurve = Math.sin(p * Math.PI); // 0 -> 1 -> 0
            if (body) body.position.y = this.colSavedBodyY - crouchCurve * 0.44;
            if (rig?.torso) rig.torso.rotation.x = crouchCurve * 0.42;
            if (rig?.rightArm) rig.rightArm.rotation.x = -crouchCurve * 1.15;
            const pHead = getHeadNode(playerGroup);
            if (pHead) pHead.rotation.x = crouchCurve * 0.35;

            const toColYaw = Math.atan2(this.colOriginPos.x - px, this.colOriginPos.z - pz);
            playerGroup.rotation.y += shortestAngleDelta(playerGroup.rotation.y, toColYaw) * 0.18;
        } else {
            const riseP = Math.min(1, (elapsed - crouchDuration) / riseDuration);
            const easeRise = THREE.MathUtils.smoothstep(riseP, 0, 1);
            if (body) body.position.y = THREE.MathUtils.lerp(body.position.y, this.colSavedBodyY, 0.2);
            if (rig?.torso) rig.torso.rotation.x *= (1 - easeRise * 0.25);
            if (rig?.rightArm) rig.rightArm.rotation.x *= (1 - easeRise * 0.25);
            // Proudly tilt head slightly up toward the floating 3D collectible
            const pHead = getHeadNode(playerGroup);
            if (pHead) pHead.rotation.x = THREE.MathUtils.lerp(pHead.rotation.x, -0.32, 0.14);
        }

        // Animate the 3D collectible: lift off ground -> float & rotate above player's head
        const hoverY = py + 2.55 + Math.sin(renderTime * 0.0032) * 0.09;
        if (col) {
            // Hide ground beam/ring children once picked up so only the clean 3D model hovers!
            for (let i = 0; i < col.children.length; i++) {
                const ch = col.children[i];
                if (ch.name === 'collectibleRing' || ch.name === 'collectibleInnerRing' || ch.name === 'collectibleBeam') {
                    ch.visible = false;
                }
            }

            if (elapsed < crouchDuration * 0.55) {
                col.position.copy(this.colOriginPos);
            } else {
                const liftP = Math.min(1, (elapsed - crouchDuration * 0.55) / 520);
                const easeLift = 1 - Math.pow(1 - liftP, 3);
                col.position.set(
                    THREE.MathUtils.lerp(this.colOriginPos.x, px, easeLift),
                    THREE.MathUtils.lerp(this.colOriginPos.y + 0.35, hoverY, easeLift),
                    THREE.MathUtils.lerp(this.colOriginPos.z, pz, easeLift)
                );
                const targetScale = 1.65;
                col.scale.set(
                    THREE.MathUtils.lerp(this.colSavedScale.x, this.colSavedScale.x * targetScale, easeLift),
                    THREE.MathUtils.lerp(this.colSavedScale.y, this.colSavedScale.y * targetScale, easeLift),
                    THREE.MathUtils.lerp(this.colSavedScale.z, this.colSavedScale.z * targetScale, easeLift)
                );
            }
            col.rotation.y += 0.022;
        }

        // Emit continuous blue/cyan sparkles orbiting the floating 3D collectible!
        if (renderTime - this.colLastSparkTime > 75 && elapsed > crouchDuration * 0.45) {
            this.colLastSparkTime = renderTime;
            const ang = renderTime * 0.004 + Math.random() * Math.PI * 2;
            const rad = 0.45 + Math.random() * 0.35;
            const sx = (col ? col.position.x : px) + Math.cos(ang) * rad;
            const sy = (col ? col.position.y : hoverY) + (Math.random() - 0.5) * 0.45;
            const sz = (col ? col.position.z : pz) + Math.sin(ang) * rad;
            const sparkColor = Math.random() > 0.35 ? 0x38bdf8 : 0xbae6fd;
            _dlgV1.set(Math.cos(ang) * 0.4, 0.9 + Math.random() * 0.8, Math.sin(ang) * 0.4);
            FXSystem.spawnParticle(
                engine.scene,
                session.state.combat.particles,
                sx, sy, sz,
                FXParticleType.SPARK,
                2,
                _dlgV1,
                undefined,
                sparkColor,
                0.22
            );
        }

        // Fade in title + description below the 3D model after a brief showcase moment
        if (!this.colTextShown && elapsed >= 700) {
            this.colTextShown = true;
            this.overlaySnapshot = {
                ...this.overlaySnapshot,
                showText: true
            };
            this.emitOverlay();
        }

        // Camera zoom-in framing: keep the floating 3D model clearly in the upper-middle of screen
        // above the lower-third text box!
        const camP = Math.min(1, elapsed / 750);
        const camEase = 1 - Math.pow(1 - camP, 3);
        const orbitDrift = Math.sin(elapsed * 0.0006) * 0.22;
        const dist = 4.2;
        const targetCamX = px + Math.sin(orbitDrift) * dist;
        const targetCamY = py + 2.55;
        const targetCamZ = pz + Math.cos(orbitDrift) * dist;

        cam.setPosition(
            THREE.MathUtils.lerp(_camStartPos.x, targetCamX, camEase),
            THREE.MathUtils.lerp(_camStartPos.y, targetCamY, camEase),
            THREE.MathUtils.lerp(_camStartPos.z, targetCamZ, camEase)
        );
        // Look slightly below the floating item so the 3D collectible sits cleanly in the upper center!
        _tmpLook.set(
            THREE.MathUtils.lerp(_camStartLook.x, px, camEase),
            THREE.MathUtils.lerp(_camStartLook.y, py + 1.85, camEase),
            THREE.MathUtils.lerp(_camStartLook.z, pz, camEase)
        );
        cam.lookAt(_tmpLook);
        engine.setPoiFocus?.(camEase * 0.72);
    }

    private finishCollectible(session: GameSessionLogic, playerGroup: THREE.Group) {
        const engine = session.engine;
        const body = playerGroup.children[0];
        if (body) body.position.y = this.colSavedBodyY;
        const pHead = getHeadNode(playerGroup);
        if (pHead) pHead.rotation.x = 0;
        const rig = playerGroup.userData?.rig || body?.userData?.rig;
        if (rig?.rightArm) rig.rightArm.rotation.x = 0;
        if (rig?.torso) rig.torso.rotation.x = 0;

        this.detachCollectibleListeners();
        this.collectibleActive = false;
        this.colDismissing = false;
        this.colTextShown = false;
        this.colObject = null;

        engine.camera.setCinematic(false);
        engine.setPoiFocus?.(0);
        engine.isSimulationPaused = false;

        this.overlaySnapshot = {
            active: false,
            poiId: null,
            titleKey: '',
            reactionKey: '',
            mode: 'poi',
            showText: false
        };
        this.emitOverlay();

        const cb = this.colOnComplete;
        this.colOnComplete = null;
        if (cb) cb();
    }

    public reset(engine?: any) {
        this.detachSkipListeners();
        this.detachBossSkipListeners();
        this.detachCollectibleListeners();
        this.poiActive = false;
        this.collectibleActive = false;
        this.bossIntroActive = false;
        this.poiId = null;
        this.colObject = null;
        this.onPoiCompleteCallback = null;
        this.onBossCompleteCallback = null;
        this.colOnComplete = null;
        if (engine) {
            engine.setPoiFocus?.(0);
            engine.isSimulationPaused = false;
        }
        this.overlaySnapshot = {
            active: false,
            poiId: null,
            titleKey: '',
            reactionKey: '',
            mode: 'poi',
            showText: false
        };
        this.emitOverlay();
    }
}

export const CutsceneCameraSystem = new CutsceneCameraController();
