import React from 'react';
import * as THREE from 'three';
import { CameraSystem } from './CameraSystem';
import { PlayerAnimator } from '../entities/player/PlayerAnimator';
import { VoiceSounds } from '../utils/audio/AudioLib';
import { STORY_SCRIPTS } from '../content/dialogues';
import { GameSessionState } from '../game/session/GameSessionState';
import { FamilyMemberID } from '../content/constants';
import { System, SystemID } from './System';
import { DialogueLineType } from '../game/session/SectorTypes';
import { DataResolver } from '../core/data/DataResolver';
import { InputAction } from '../core/engine/InputManager';
import { DialogueUIHandle } from '../components/ui/hud/game/DialogueUI';
import { GameSessionLogic } from '../game/session/GameSessionLogic';
import { PlayerStatusFlags } from '../types/CareerStats';
import { CutsceneCameraSystem } from './CutsceneCameraSystem';

// Zero-GC Vectors for camera math (Allocated only at startup)
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();

// Pre-allocated cinematic position scratchpads — eliminates new THREE.Vector3() and .clone() on every startCinematic() call.
const _cinematicLookAtPos = new THREE.Vector3();
const _cinematicTargetPos = new THREE.Vector3();
const _startPos = new THREE.Vector3();
const _startLookAt = new THREE.Vector3();

// Locked V8 Hidden Class for animator data
const _animState = {
    isMoving: false, isRushing: false, isDodging: false,
    dodgeStartTime: 0, staminaRatio: 1.0,
    isSpeaking: false, isThinking: false, isDialogue: true, isIdleLong: false,
    isSwimming: false, isWading: false,
    seed: 0,
    renderTime: 0,
    simTime: 0
};

function shortestAngleDelta(a: number, b: number): number {
    let d = (b - a) % (Math.PI * 2);
    if (d > Math.PI) d -= Math.PI * 2;
    if (d < -Math.PI) d += Math.PI * 2;
    return d;
}

export class DialogueSystem implements System {
    readonly systemId = SystemID.DIALOGUE;
    id = 'dialogue';
    enabled = true;
    persistent = false;

    public cinematicRef: React.MutableRefObject<any>;
    private camera: CameraSystem;
    private playerMeshRef: React.MutableRefObject<THREE.Group | null>;
    private dialogueRef: React.RefObject<DialogueUIHandle>;
    private activeFamilyMembers: React.MutableRefObject<any[]>;
    private callbacks: {
        setCurrentLine: (line: any) => void;
        setCinematicActive: (active: boolean) => void;
        endCinematic: () => void;
        playCinematicLine: (index: number) => void;
        onAction: (action: any) => void;
    };
    private state: GameSessionState;

    constructor(opts: {
        cinematicRef: React.MutableRefObject<any>;
        camera: CameraSystem;
        playerMeshRef: React.MutableRefObject<THREE.Group | null>;
        dialogueRef: React.RefObject<DialogueUIHandle>;
        activeFamilyMembers: React.MutableRefObject<any[]>;
        callbacks: {
            setCurrentLine: (line: any) => void;
            setCinematicActive: (active: boolean) => void;
            endCinematic: () => void;
            playCinematicLine: (index: number) => void;
            onAction: (action: any) => void;
        };
        state: GameSessionState;
    }) {
        this.cinematicRef = opts.cinematicRef;
        this.camera = opts.camera;
        this.playerMeshRef = opts.playerMeshRef;
        this.dialogueRef = opts.dialogueRef;
        this.activeFamilyMembers = opts.activeFamilyMembers;
        this.callbacks = opts.callbacks;
        this.state = opts.state;
    }

    public startCinematic(session: GameSessionLogic, target: THREE.Object3D, sectorId: number, dialogueId?: number, params: any = {}) {
        const sectorScripts = STORY_SCRIPTS[sectorId];

        if (!sectorScripts) {
            this.callbacks.setCinematicActive(false);
            return;
        }

        const safeDialogueId = Number(dialogueId || 0);
        const script = (sectorScripts as any)[safeDialogueId];

        if (!script || script.length === 0) {
            this.callbacks.setCinematicActive(false);
            return;
        }

        const cinematic = this.cinematicRef.current;
        if (!cinematic) {
            return;
        }

        cinematic.active = true;
        cinematic.isClosing = false;
        cinematic.target = target || null;
        cinematic.hasTarget = !!target;
        cinematic.script = script;
        cinematic.sectorId = sectorId;
        cinematic.dialogueId = safeDialogueId;
        cinematic.lineIndex = -1;
        cinematic.fadingOut = false;

        const currentNow = this.state.renderTime;
        cinematic.startTime = currentNow;
        cinematic.lastFrameTime = currentNow;
        cinematic.lastVoiceTime = 0;
        cinematic.lastSkipTime = 0;

        cinematic.zoom = params.zoom !== undefined ? params.zoom : 0.4;
        cinematic.rotationSpeed = params.rotationSpeed !== undefined ? params.rotationSpeed : 0.00015;
        cinematic.customPath = params.customPath || null;
        cinematic.pathDuration = params.pathDuration || 0;

        // Zero-GC: Copy into pre-allocated module scratchpads instead of allocating new Vector3s.
        if (params.lookAtPos) { _cinematicLookAtPos.copy(params.lookAtPos); cinematic.lookAtPos = _cinematicLookAtPos; }
        else { cinematic.lookAtPos = null; }
        if (params.targetPos) { _cinematicTargetPos.copy(params.targetPos); cinematic.targetPos = _cinematicTargetPos; }
        else { cinematic.targetPos = null; }

        this.camera.setCinematic(true);

        // Zero-GC: Copy camera state into pre-allocated scratchpads instead of .clone() heap allocs.
        _startPos.copy(this.camera.position);
        cinematic.startPos = _startPos;
        if (this.camera.lookAtTarget) { _startLookAt.copy(this.camera.lookAtTarget); }
        else { _startLookAt.set(0, 0, 0); }
        cinematic.startLookAt = _startLookAt;

        this.state.ui.cinematicActive = true;
        this.callbacks.setCinematicActive(true);

        // Hide laser sight during dialogues so Robert never points a laser/weapon at family members!
        const pRoot = this.playerMeshRef.current?.parent || this.playerMeshRef.current;
        const laser = pRoot?.getObjectByName('laserSight');
        if (laser) laser.visible = false;

        const startLine = params.lineIndex || 0;
        if (cinematic.script && cinematic.script.length > 0) {
            this.playLine(startLine);
        } else {
            cinematic.lineIndex = 0;
            cinematic.lineStartTime = currentNow;
            cinematic.lineDuration = cinematic.pathDuration || 5500;
        }
    }

    /**
     * Executes a specific dialogue line by index.
     * Handles typing speed, duration, voice playback, and engine-to-sector triggers.
     */
    public playLine(index: number) {
        const cinematic = this.cinematicRef.current;
        const currentNow = this.state.renderTime;

        if (!cinematic || !cinematic.active) return;

        // Debounce and bounds checking (RPG Fast-Forward Guard)
        if (cinematic.lineIndex === index && (currentNow - cinematic.lineStartTime) < 100) {
            return;
        }

        // End cinematic
        if (index >= cinematic.script.length) {
            this.stop();
            return;
        }

        const line = cinematic.script[index];
        if (!line) return;

        // Run triggers immediately when the line starts to ensure state changes (e.g. boss spawn, family found) execute.
        if (line.trigger) {
            // Zero-GC: Standard for loop avoids closure allocation from forEach.
            const triggers = Array.isArray(line.trigger) ? line.trigger : [line.trigger];
            for (let ti = 0; ti < triggers.length; ti++) {
                if (this.callbacks.onAction) {
                    const t = triggers[ti];
                    const actionObj = (typeof t === 'string' || typeof t === 'number') ? { type: t } : t;
                    this.callbacks.onAction(actionObj);
                }
            }
        }

        // --- LINE ACTIVATION ---
        cinematic.lineIndex = index;
        cinematic.lineStartTime = currentNow;
        cinematic.fadingOut = false;

        // Calculate durations (Zero-GC word counting)
        const text = line.text || '';
        let wordCount = 0;
        let inWord = false;
        for (let idxChar = 0; idxChar < text.length; idxChar++) {
            const char = text.charCodeAt(idxChar);
            const isSp = char === 32 || char === 9 || char === 10 || char === 13; // Space, Tab, Newline
            if (isSp) {
                inWord = false;
            } else if (!inWord) {
                inWord = true;
                wordCount++;
            }
        }
        if (wordCount === 0) wordCount = 5;

        // Proportional talking duration (audio beeps & mouth movements)
        cinematic.typingDuration = line.typingDuration || Math.max(1000, wordCount * 200);
        // Dynamic auto-proceed duration based on word count (approx. 450ms per word + 2s buffer, min 3s)
        cinematic.lineDuration = line.duration || Math.max(3000, wordCount * 450 + 2000);

        // 5. Update Telemetry and UI Bridge (SMI-Safe)
        const resolvedId = DataResolver.resolveSpeaker(line.speaker);
        cinematic.currentSpeakerId = resolvedId;

        // Sync to the high-performance telemetry bridge for React/HUD
        this.state.ui.cinematicLine.currentSpeakerId = resolvedId;
        this.state.ui.cinematicLine.active = true;
        this.state.ui.cinematicLine.speaker = line.speaker !== undefined ? line.speaker : '';
        this.state.ui.cinematicLine.text = line.text || '';

        // Notify the React layer (Triggers re-render of the CinematicDialogue typewriter)
        this.callbacks.setCurrentLine(line);
    }

    public getScript(sectorId: number, dialogueId: number) {
        if (!STORY_SCRIPTS[sectorId]) return null;
        // Handle both numeric and string keys for robustness
        const scripts = STORY_SCRIPTS[sectorId];
        return (scripts as any)[dialogueId] || (scripts as any)[String(dialogueId)] || null;
    }

    public stop() {
        const cinematic = this.cinematicRef.current;
        if (!cinematic.active && !cinematic.isClosing) return;

        VoiceSounds.stopAllDialogueBeeps?.();

        cinematic.active = false;
        cinematic.isClosing = true;
        cinematic.closeStartTime = this.state.renderTime;

        // Reset state & Flush pending triggers
        this.state.sectorState.pendingTrigger = null;

        this.state.ui.cinematicLine.active = false;
        this.state.ui.cinematicLine.speaker = '';
        this.state.ui.cinematicLine.text = '';

        this.state.ui.cinematicActive = false;
        this.callbacks.setCurrentLine(null);
        this.callbacks.setCinematicActive(false);

        // Restore laser sight after dialogue ends
        const pRoot = this.playerMeshRef.current?.parent || this.playerMeshRef.current;
        const laser = pRoot?.getObjectByName('laserSight');
        if (laser) laser.visible = true;

        cinematic.lineIndex = -1;
        cinematic.fadingOut = false;
        // NEVER do cinematic.script.length = 0 — that aliases and permanently wipes STORY_SCRIPTS!
        cinematic.script = null;
    }

    public clear() {
        VoiceSounds.stopAllDialogueBeeps?.();
        const cinematic = this.cinematicRef?.current;
        if (cinematic) {
            cinematic.active = false;
            cinematic.isClosing = false;
            cinematic.lineIndex = -1;
            cinematic.fadingOut = false;
            cinematic.script = null;
        }
        if (this.state?.ui) {
            this.state.ui.cinematicActive = false;
            this.state.ui.cinematicLine.active = false;
            this.state.ui.cinematicLine.speaker = '';
            this.state.ui.cinematicLine.text = '';
        }
    }

    public endCinematic() {
        this.callbacks.endCinematic();
    }

    public update(session: GameSessionLogic, delta: number, simTime: number, renderTime: number) {
        const cinematic = this.cinematicRef.current;
        if (!cinematic.active && !cinematic.isClosing) return;

        const state = session.state;
        const isDead = (state.combat.statusFlags & PlayerStatusFlags.DEAD) !== 0;
        if (isDead) {
            this.stop();
            return;
        }

        // If Boss Intro or POI showcase has taken over camera control, immediately yield closing lerp
        // so dialogue close never fights CutsceneCameraSystem for camera position/lookAt!
        if (cinematic.isClosing && (state.ui.bossIntroActive || CutsceneCameraSystem.isBossIntroActive() || CutsceneCameraSystem.poiActive)) {
            cinematic.isClosing = false;
            return;
        }

        const now = renderTime;
        const totalElapsed = now - cinematic.startTime;

        cinematic.lastFrameTime = now;

        const playerPos = _v2;
        if (this.playerMeshRef.current) {
            this.playerMeshRef.current.getWorldPosition(playerPos);
        }

        // --- CAMERA ORBIT MATH (delegated to CutsceneCameraSystem) ---
        if (cinematic.active || cinematic.isClosing) {
            const closedDone = CutsceneCameraSystem.updateDialogueCamera(
                session,
                cinematic,
                playerPos,
                this.activeFamilyMembers.current,
                now
            );
            if (closedDone) return;
        }

        if (cinematic.isClosing) return;

        const timeInLine = now - cinematic.lineStartTime;
        const activeScriptLine = cinematic.script[cinematic.lineIndex];
        const familyMembers = this.activeFamilyMembers.current;
        const speakerId = activeScriptLine?.speaker ?? FamilyMemberID.UNKNOWN;

        // --- INPUT SKIP HANDLING (RPG Fast-Forward) ---
        const input = (session as any).input || session.engine.input;
        if (input && (input.isPressed(InputAction.INTERACT) || input.isPressed(InputAction.FIRE))) {
            const skipNow = now;
            if (skipNow - (cinematic.lastSkipTime || 0) > 250) {
                cinematic.lastSkipTime = skipNow;
                this.state.ui.cinematicLine.lastSkipTime = skipNow;

                // Advance to next line (This flushes triggers of the current line)
                this.playLine(cinematic.lineIndex + 1);
            }
        }

        // --- AUDIO SYNC ---
        const timeSinceLastVoice = now - (cinematic.lastVoiceTime || 0);
        if (timeInLine < cinematic.typingDuration && timeSinceLastVoice > 150) {
            cinematic.lastVoiceTime = now;
            VoiceSounds.playDialogueBeep(speakerId);
        }

        // --- ZERO-GC ANIMATOR, GROUP TIGHTENING & GAZE SYNC ---
        const currentSpeakerId = cinematic.currentSpeakerId;
        const playerRoot: THREE.Object3D | null = this.playerMeshRef.current?.parent || this.playerMeshRef.current;

        // Compute tight conversation hub between Robert and primary target (or Robert himself)
        const hubX = (cinematic.target && cinematic.target !== playerRoot && cinematic.target !== this.playerMeshRef.current && cinematic.target.visible)
            ? (playerPos.x + cinematic.target.position.x) * 0.5
            : playerPos.x;
        const hubZ = (cinematic.target && cinematic.target !== playerRoot && cinematic.target !== this.playerMeshRef.current && cinematic.target.visible)
            ? (playerPos.z + cinematic.target.position.z) * 0.5
            : playerPos.z;

        // Resolve speaker mesh and primary conversation partner so speakers & listeners naturally look at each other
        let speakerMesh: THREE.Object3D | null = null;
        if (currentSpeakerId === FamilyMemberID.ROBERT) {
            speakerMesh = playerRoot;
        } else {
            for (let i = 0; i < familyMembers.length; i++) {
                if (familyMembers[i]?.id === currentSpeakerId && familyMembers[i]?.mesh?.visible) {
                    speakerMesh = familyMembers[i].mesh;
                    break;
                }
            }
        }

        // Listener for the speaker to look at: if Robert speaks, look at dialogue target or nearest visible family member;
        // if a family member speaks, look at Robert.
        let listenerMesh: THREE.Object3D | null = null;
        if (currentSpeakerId === FamilyMemberID.ROBERT) {
            if (cinematic.target && cinematic.target !== playerRoot && cinematic.target !== this.playerMeshRef.current && cinematic.target.visible) {
                listenerMesh = cinematic.target;
            } else {
                let bestDistSq = Infinity;
                for (let i = 0; i < familyMembers.length; i++) {
                    const fm = familyMembers[i];
                    if (!fm?.mesh || !fm.mesh.visible) continue;
                    const dx = fm.mesh.position.x - playerPos.x;
                    const dz = fm.mesh.position.z - playerPos.z;
                    const dSq = dx * dx + dz * dz;
                    if (dSq < bestDistSq) {
                        bestDistSq = dSq;
                        listenerMesh = fm.mesh;
                    }
                }
            }
        } else {
            listenerMesh = playerRoot;
        }

        const turnAlpha = Math.min(1.0, delta * 7.5);
        const headAlpha = Math.min(1.0, delta * 10.0);

        // Count following family members to arrange them in a tight conversational semicircle
        let gatherSlot = 0;
        for (let i = -1; i < familyMembers.length; i++) {
            const fm = i === -1 ? null : familyMembers[i];
            const mesh = i === -1 ? playerRoot : fm?.mesh;
            const memberId = i === -1 ? FamilyMemberID.ROBERT : fm?.id;

            if (!mesh || !mesh.visible) continue;

            // Tighten following family members into a closer group around the conversation hub
            let isSteppingCloser = false;
            if (fm && fm.following && mesh !== cinematic.target) {
                const slotAngle = (gatherSlot * 1.15) - 0.85 + (playerRoot ? playerRoot.rotation.y : 0);
                gatherSlot++;
                const desiredR = 1.95;
                const gx = hubX + Math.sin(slotAngle) * desiredR;
                const gz = hubZ + Math.cos(slotAngle) * desiredR;
                const mdx = gx - mesh.position.x;
                const mdz = gz - mesh.position.z;
                const mDist = Math.hypot(mdx, mdz);
                // Only gather if reasonably nearby (don't teleport members from far away) and outside 0.45m tolerance
                if (mDist > 0.45 && mDist < 16.0) {
                    const step = Math.min(mDist, 3.2 * delta);
                    mesh.position.x += (mdx / mDist) * step;
                    mesh.position.z += (mdz / mDist) * step;
                    isSteppingCloser = true;
                }
            }

            // Determine gaze target: listeners look at speaker; speaker looks at listener
            const lookTarget = (mesh === speakerMesh) ? listenerMesh : speakerMesh;
            let desiredHeadYaw = 0;
            if (lookTarget && lookTarget !== mesh) {
                const dx = lookTarget.position.x - mesh.position.x;
                const dz = lookTarget.position.z - mesh.position.z;
                if (dx * dx + dz * dz > 0.04) {
                    const targetYaw = Math.atan2(dx, dz);
                    const yawDelta = shortestAngleDelta(mesh.rotation.y, targetYaw);
                    // Large angle (> ~30 deg): turn body AND head toward speaker; small angle: mainly turn head + gentle body ease
                    if (Math.abs(yawDelta) > 0.52 || isSteppingCloser) {
                        mesh.rotation.y += yawDelta * turnAlpha;
                        desiredHeadYaw = THREE.MathUtils.clamp(shortestAngleDelta(mesh.rotation.y, targetYaw), -0.75, 0.75);
                    } else {
                        mesh.rotation.y += yawDelta * (turnAlpha * 0.25);
                        desiredHeadYaw = THREE.MathUtils.clamp(yawDelta, -0.75, 0.75);
                    }
                }
            }

            const isCurrentSpeaker = memberId === currentSpeakerId;
            const isSpeaking = isCurrentSpeaker && timeInLine < cinematic.typingDuration;
            const isThinking = isCurrentSpeaker && activeScriptLine?.type === DialogueLineType.THOUGHT;

            // Zero-GC: Lazy-cache body mesh to avoid mesh.children.find() closure allocation each frame.
            let body = mesh.userData.cachedBody;
            if (!body) {
                const children = mesh.children;
                for (let ci = 0; ci < children.length; ci++) {
                    if ((children[ci] as any).userData?.isBody) {
                        body = children[ci];
                        mesh.userData.cachedBody = body;
                        break;
                    }
                }
                if (!body && mesh.userData.isBody) body = mesh;
            }

            if (body) {
                _animState.isMoving = isSteppingCloser;
                _animState.isSpeaking = isSpeaking;
                _animState.isThinking = isThinking;
                _animState.seed = mesh.userData.seed || 0;
                _animState.renderTime = now;
                _animState.simTime = now;

                PlayerAnimator.update(body as THREE.Mesh, _animState, now, delta);
                _animState.isMoving = false;

                // Apply speaker-tracking head yaw on top of animator so everyone visibly looks at whoever is talking
                const head = body.userData?.rig?.head as THREE.Object3D | undefined;
                if (head) {
                    head.rotation.y += (desiredHeadYaw - head.rotation.y) * headAlpha;
                }
            }
        }

        // Auto-advance line
        if (timeInLine > cinematic.lineDuration && !cinematic.fadingOut) {
            const nextIdx = cinematic.lineIndex + 1;
            this.playLine(nextIdx);
        }
    }
}
