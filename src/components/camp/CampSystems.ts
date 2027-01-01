import * as THREE from 'three';
import { System, SystemID } from '../../systems/System';
import { CampWorld } from './CampWorld';
import { PlayerAnimator } from '../../entities/player/PlayerAnimator';
import { PixelAnimator } from '../../entities/pets/PixelAnimator';
import { VoiceSounds } from '../../utils/audio/AudioLib';
import { DataResolver } from '../../core/data/DataResolver';
import { audioEngine } from '../../utils/audio/AudioEngine';
import { SoundID } from '../../utils/audio/AudioTypes';
import { FamilyMemberID } from '../../content/constants';
import { t } from '../../utils/i18n';

// Module-level scratchpads for Zero-GC
const _v1 = new THREE.Vector3();

/**
 * Wraps CampWorld effects (Fire, Smoke, Stars, Wind)
 */
export class CampEffectsSystem implements System {
    readonly systemId = SystemID.CAMP_EFFECT_MANAGER;
    id = 'camp_effects';
    enabled = true;

    update(ctx: any, dt: number, simTime: number, renderTime: number): void {
        const { scene, envState, activeMembers } = ctx;
        if (envState) {
            CampWorld.updateEffects(scene, envState, dt, renderTime, activeMembers);
        }
    }
}

/**
 * Handles Family Member animations and highlights
 */
export class CampFamilyAnimationSystem implements System {
    readonly systemId = SystemID.CAMP_FAMILY_ANIMATION;
    id = 'family_anim';
    enabled = true;

    update(ctx: any, dt: number, simTime: number, renderTime: number): void {
        const { familyMembers, activeChats, hoveredId } = ctx;
        if (!familyMembers) return;

        for (let i = 0; i < familyMembers.length; i++) {
            const fm = familyMembers[i];
            let isSpeaking = fm.bounce > 0;

            if (!isSpeaking) {
                for (let j = 0; j < activeChats.length; j++) {
                    const c = activeChats[j];
                    if (c.mesh.uuid === fm.mesh.uuid && renderTime >= c.startTime && renderTime <= c.startTime + c.duration) {
                        isSpeaking = true;
                        break;
                    }
                }
            }

            if (fm.bounce > 0) {
                fm.bounce -= 0.02 * (dt / 0.016);
                if (fm.bounce < 0) fm.bounce = 0;
            }

            if (!fm.animState) {
                fm.animState = {
                    isMoving: false,
                    isRushing: false,
                    isDodging: false,
                    dodgeStartTime: 0,
                    staminaRatio: 1.0,
                    isSpeaking: false,
                    isThinking: false,
                    isIdleLong: false,
                    isCampfire: true,
                    seed: fm.seed,
                    renderTime: 0,
                    simTime: 0
                };
            }

            fm.animState.isSpeaking = isSpeaking;
            fm.animState.isIdleLong = renderTime > 5000;
            fm.animState.isCampfire = true;
            fm.animState.renderTime = renderTime;
            fm.animState.simTime = simTime;

            // Pixel autonomous Camp life: smoothly roams/trots among the pines, swims in the lake (hundsim!),
            // sniffs the ground, nibbles something, and trots back to curl up right next to husse Robert!
            if (fm.id === FamilyMemberID.PIXEL) {
                if (!fm.pixelAI) {
                    fm.pixelAI = {
                        phase: 'ROAM' as 'ROAM' | 'SNIFF' | 'EAT' | 'TO_ROBERT' | 'CURL_ROBERT',
                        timer: 0,
                        targetX: -14.0,
                        targetZ: -4.0,
                        gait: 'trot' as 'walk' | 'trot' | 'gallop',
                        roamStopsLeft: 2,
                        vx: 0,
                        vz: 0,
                        rippleTimer: 0
                    };
                }
                const ai = fm.pixelAI;
                const mesh = fm.mesh as THREE.Object3D;
                let animMode: 'stand' | 'walk' | 'trot' | 'gallop' | 'swim' | 'track' | 'eat' | 'sit' | 'curl_up' | 'bark' = 'trot';

                const waterSys = ctx.engine?.systems?.water;
                const inWater = !!(waterSys && waterSys.sampleWaterStatic(mesh.position.x, mesh.position.z));

                // Find husse Robert's position around the campfire
                let robertX = 0;
                let robertZ = 5.0;
                for (let r = 0; r < familyMembers.length; r++) {
                    if (familyMembers[r]?.id === FamilyMemberID.ROBERT || familyMembers[r]?.mesh?.userData?.id?.startsWith('player_')) {
                        robertX = familyMembers[r].mesh.position.x;
                        robertZ = familyMembers[r].mesh.position.z;
                        break;
                    }
                }

                // Smooth velocity-blended steering with continuous campfire repulsion (zero jerky snaps!)
                const steerTowards = (tx: number, tz: number, maxSpeed: number): boolean => {
                    const dx = tx - mesh.position.x;
                    const dz = tz - mesh.position.z;
                    const dist = Math.sqrt(dx * dx + dz * dz);
                    if (dist < 0.65) return true;

                    let dirX = dx / dist;
                    let dirZ = dz / dist;

                    // Smooth tangential + radial campfire avoidance over r in [2.6, 5.0]
                    const fireDistSq = mesh.position.x * mesh.position.x + mesh.position.z * mesh.position.z;
                    if (fireDistSq < 25.0) {
                        const fDist = Math.max(0.2, Math.sqrt(fireDistSq));
                        const rep = Math.max(0, Math.min(1, (5.0 - fDist) / 2.4));
                        const smoothRep = rep * rep * (3 - 2 * rep);
                        const rx = mesh.position.x / fDist;
                        const rz = mesh.position.z / fDist;
                        // Blend radial push + smooth tangent around fire so Pixel arcs cleanly past it
                        const cross = rx * dirZ - rz * dirX;
                        const tangSign = cross >= 0 ? 1 : -1;
                        dirX += (rx * 1.15 - rz * tangSign * 0.95) * smoothRep;
                        dirZ += (rz * 1.15 + rx * tangSign * 0.95) * smoothRep;
                        const norm = Math.sqrt(dirX * dirX + dirZ * dirZ) || 1;
                        dirX /= norm;
                        dirZ /= norm;
                    }

                    // Gentle slowdown as Pixel approaches target + natural swimming speed cap in water
                    const arriveScale = Math.min(1.0, dist / 2.2);
                    const effSpeed = (inWater ? Math.min(maxSpeed, 2.25) : maxSpeed) * (0.35 + 0.65 * arriveScale);
                    const desiredVx = dirX * effSpeed;
                    const desiredVz = dirZ * effSpeed;

                    const accel = Math.min(1, dt * 4.2);
                    ai.vx += (desiredVx - ai.vx) * accel;
                    ai.vz += (desiredVz - ai.vz) * accel;

                    mesh.position.x += ai.vx * dt;
                    mesh.position.z += ai.vz * dt;

                    const curSpeed = Math.sqrt(ai.vx * ai.vx + ai.vz * ai.vz);
                    if (curSpeed > 0.15) {
                        const desiredYaw = Math.atan2(ai.vx, ai.vz);
                        let diff = desiredYaw - mesh.rotation.y;
                        while (diff > Math.PI) diff -= Math.PI * 2;
                        while (diff < -Math.PI) diff += Math.PI * 2;
                        mesh.rotation.y += diff * Math.min(1, dt * 5.2);
                    }
                    return false;
                };

                const dampToStop = () => {
                    const damp = Math.min(1, dt * 5.5);
                    ai.vx += (0 - ai.vx) * damp;
                    ai.vz += (0 - ai.vz) * damp;
                    mesh.position.x += ai.vx * dt;
                    mesh.position.z += ai.vz * dt;
                };

                const pickNextRoamWaypoint = () => {
                    const roll = Math.random();
                    if (roll < 0.22) {
                        // Playful swim into the visible western part of the Camp lake!
                        ai.targetX = 13.5 + Math.random() * 4.8;
                        ai.targetZ = -4.2 + Math.random() * 7.2;
                        ai.gait = 'trot';
                    } else if (roll < 0.48) {
                        // Trot off-camera to the LEFT among the pines
                        ai.targetX = -17.5 - Math.random() * 4.5;
                        ai.targetZ = -8.0 + Math.random() * 14.0;
                        ai.gait = Math.random() > 0.45 ? 'trot' : 'gallop';
                    } else if (roll < 0.72) {
                        // Trot toward the clearing right side
                        ai.targetX = 9.0 + Math.random() * 6.0;
                        ai.targetZ = -6.0 + Math.random() * 11.0;
                        ai.gait = Math.random() > 0.45 ? 'trot' : 'walk';
                    } else {
                        // Playful spot near the pine trees / clearing edge
                        const side = Math.random() > 0.5 ? 1 : -1;
                        ai.targetX = side * (6.5 + Math.random() * 7.5);
                        ai.targetZ = -9.5 + Math.random() * 13.0;
                        ai.gait = Math.random() > 0.4 ? 'walk' : 'trot';
                    }
                };

                if (ai.phase === 'ROAM') {
                    const targetSpeed = ai.gait === 'gallop' ? 5.2 : (ai.gait === 'trot' ? 3.3 : 1.85);
                    const arrived = steerTowards(ai.targetX, ai.targetZ, targetSpeed);
                    const curSpeed = Math.sqrt(ai.vx * ai.vx + ai.vz * ai.vz);
                    animMode = curSpeed > 4.1 ? 'gallop' : (curSpeed > 2.2 ? 'trot' : (curSpeed > 0.25 ? 'walk' : 'stand'));

                    if (arrived) {
                        if (inWater) {
                            // Swim a playful lap or head back to shore
                            ai.roamStopsLeft--;
                            if (ai.roamStopsLeft <= 0) {
                                ai.phase = 'TO_ROBERT';
                            } else {
                                pickNextRoamWaypoint();
                            }
                        } else if (Math.abs(mesh.position.x) > 15.5) {
                            ai.timer = 1.2 + Math.random() * 1.8;
                            ai.targetX = (mesh.position.x > 0 ? 1 : -1) * (6.0 + Math.random() * 5.0);
                            ai.targetZ = -4.0 + Math.random() * 8.0;
                            ai.gait = 'trot';
                        } else {
                            ai.phase = Math.random() < 0.58 ? 'SNIFF' : 'EAT';
                            ai.timer = ai.phase === 'SNIFF' ? (3.2 + Math.random() * 2.5) : (2.6 + Math.random() * 2.0);
                        }
                    }
                } else if (ai.phase === 'SNIFF') {
                    animMode = 'track';
                    ai.timer -= dt;
                    // Smooth gentle meander while sniffing
                    const yawDrift = Math.sin(renderTime * 0.0014) * 0.35;
                    mesh.rotation.y += yawDrift * dt;
                    const desiredVx = Math.sin(mesh.rotation.y) * 0.42;
                    const desiredVz = Math.cos(mesh.rotation.y) * 0.42;
                    const accel = Math.min(1, dt * 3.5);
                    ai.vx += (desiredVx - ai.vx) * accel;
                    ai.vz += (desiredVz - ai.vz) * accel;
                    mesh.position.x += ai.vx * dt;
                    mesh.position.z += ai.vz * dt;

                    if (ai.timer <= 0 || inWater) {
                        ai.roamStopsLeft--;
                        if (ai.roamStopsLeft <= 0) {
                            ai.phase = 'TO_ROBERT';
                        } else {
                            ai.phase = 'ROAM';
                            pickNextRoamWaypoint();
                        }
                    }
                } else if (ai.phase === 'EAT') {
                    dampToStop();
                    animMode = 'eat';
                    ai.timer -= dt;
                    if (ai.timer <= 0) {
                        ai.roamStopsLeft--;
                        if (ai.roamStopsLeft <= 0) {
                            ai.phase = 'TO_ROBERT';
                        } else {
                            ai.phase = 'ROAM';
                            pickNextRoamWaypoint();
                        }
                    }
                } else if (ai.phase === 'TO_ROBERT') {
                    // Trot happily back to husse Robert's side!
                    const spotX = robertX + 1.15;
                    const spotZ = robertZ - 0.35;
                    const arrived = steerTowards(spotX, spotZ, 3.4);
                    const curSpeed = Math.sqrt(ai.vx * ai.vx + ai.vz * ai.vz);
                    animMode = curSpeed > 2.2 ? 'trot' : (curSpeed > 0.25 ? 'walk' : 'stand');
                    if (arrived) {
                        ai.phase = 'CURL_ROBERT';
                        ai.timer = 9.0 + Math.random() * 6.0;
                    }
                } else if (ai.phase === 'CURL_ROBERT') {
                    dampToStop();
                    // Face the campfire warmth & settle down with 'curl_up' ("Vila") right beside Robert!
                    const fireYaw = Math.atan2(-mesh.position.x, -mesh.position.z);
                    let diff = fireYaw - mesh.rotation.y;
                    while (diff > Math.PI) diff -= Math.PI * 2;
                    while (diff < -Math.PI) diff += Math.PI * 2;
                    mesh.rotation.y += diff * Math.min(1, dt * 3.5);

                    animMode = isSpeaking ? 'bark' : 'curl_up';
                    ai.timer -= dt;
                    if (ai.timer <= 0) {
                        ai.phase = 'ROAM';
                        ai.roamStopsLeft = 2 + Math.floor(Math.random() * 2);
                        pickNextRoamWaypoint();
                    }
                }

                // Water override: whenever Pixel enters water (Camp lake!), smoothly drop into dog-paddle ("hundsim") + ripples!
                if (inWater) {
                    animMode = 'swim';
                    mesh.position.y += (-0.24 - mesh.position.y) * Math.min(1, dt * 5.5);
                    ai.rippleTimer = (ai.rippleTimer || 0) - dt;
                    if (ai.rippleTimer <= 0) {
                        ai.rippleTimer = 0.32;
                        waterSys?.spawnRipple(mesh.position.x, mesh.position.z, renderTime, 0.48);
                    }
                } else if (Math.abs(mesh.position.y) > 0.002) {
                    mesh.position.y += (0 - mesh.position.y) * Math.min(1, dt * 6.0);
                    if (Math.abs(mesh.position.y) < 0.002) mesh.position.y = 0;
                }

                PixelAnimator.update(fm.bodyMesh || fm.mesh, animMode, renderTime, dt, true);
            } else if (fm.mesh?.userData?.race === 'animal' || fm.bodyMesh?.userData?.isCurledPet) {
                // Curled-up cats (Sotis, Panter) gently breathe & twitch tail by the fire!
                const breath = 1.0 + Math.sin(renderTime * 0.0028 + fm.phase) * 0.035;
                fm.bodyMesh.scale.set(1.0, breath, 1.0);
                const wRig = fm.bodyMesh?.userData?.wildlifeRig;
                if (wRig?.tail) {
                    wRig.tail.rotation.z = 1.1 + Math.sin(renderTime * 0.0035 + fm.phase) * 0.08;
                }
            } else {
                // Pass bodyMesh (which holds userData.rig) so articulated arms, legs, torso & head animate cleanly!
                PlayerAnimator.update((fm.bodyMesh || fm.mesh) as any, fm.animState, renderTime, dt);
            }

            const isHov = hoveredId === (fm.mesh.userData.id);
            const hoverIntensity = isHov ? 0.5 + Math.sin(renderTime * 0.005) * 0.5 : 0;

            for (let j = 0; j < fm.emissiveMaterials.length; j++) {
                const mat = fm.emissiveMaterials[j];
                if (isHov) {
                    mat.emissive.setHex(0xffffff);
                    mat.emissiveIntensity = hoverIntensity;
                } else {
                    mat.emissive.setHex(mat.userData?.baseEmissiveHex ?? 0x000000);
                    mat.emissiveIntensity = mat.userData?.baseEmissiveIntensity ?? 0;
                }
            }
        }
    }
}


/**
 * Handles automatic chatter and ambient wildlife sounds
 */
export class CampChatterSystem implements System {
    readonly systemId = SystemID.CAMP_CHATTER;
    id = 'camp_chatter';
    enabled = true;

    update(ctx: any, dt: number, simTime: number, renderTime: number): void {
        const { isGameRunning, nextChatterTime, nextWildlifeTime, familyMembers, activeMembers, chatOverlay, activeChats, camera, container } = ctx;
        if (!isGameRunning) return;

        // 1. Ambient Wildlife
        if (renderTime > nextWildlifeTime.val) {
            audioEngine.playSound(SoundID.OWL_HOOT, 0.3);
            nextWildlifeTime.set(renderTime + 30000 + Math.random() * 60000);
        }

        // 2. Chatter Generation (includes creative cooking-only dialogues when meat/fish is simmering in the Camp pot!)
        const hasCampFood = !!ctx.hasCampFood;
        if (renderTime > nextChatterTime.val && activeMembers.length > 1 && familyMembers && familyMembers.length > 0) {
            const numSpeakers = 1 + Math.floor(Math.random() * 2.5);
            let delayOffset = 0;
            for (let i = 0; i < numSpeakers; i++) {
                const speaker = activeMembers[Math.floor(Math.random() * activeMembers.length)];
                if (!speaker || !speaker.mesh) continue;

                let lines: string[] = [];
                if (hasCampFood && Math.random() < 0.65) {
                    const keyMap: Record<number, string> = {
                        [FamilyMemberID.JORDAN]: 'camp.cooking_chatter.jordan',
                        [FamilyMemberID.LOKE]: 'camp.cooking_chatter.loke',
                        [FamilyMemberID.ESMERALDA]: 'camp.cooking_chatter.esmeralda',
                        [FamilyMemberID.NATHALIE]: 'camp.cooking_chatter.nathalie',
                        [FamilyMemberID.ROBERT]: 'camp.cooking_chatter.robert',
                        [FamilyMemberID.SOTIS]: 'camp.cooking_chatter.sotis',
                        [FamilyMemberID.PANTER]: 'camp.cooking_chatter.panter',
                        [FamilyMemberID.PIXEL]: 'camp.cooking_chatter.pixel'
                    };
                    const cookLines = t((keyMap[speaker.id] || 'camp.cooking_chatter.generic') as any) as unknown;
                    if (Array.isArray(cookLines) && cookLines.length > 0) {
                        lines = cookLines;
                    }
                }
                if (lines.length === 0) {
                    lines = DataResolver.getChatterLines(speaker.id);
                }
                if (!lines || lines.length === 0) continue;
                const text = lines[Math.floor(Math.random() * lines.length)];
                const duration = 2000 + text.length * 60;

                const el = document.createElement('div');
                el.className = 'absolute bg-black/80 border-2 border-black text-white px-4 py-2 text-sm font-bold rounded-lg pointer-events-none opacity-0 transition-opacity duration-500 whitespace-normal z-40 w-max max-w-[280px] text-center shadow-lg';
                el.innerText = text;
                if (chatOverlay) {
                    chatOverlay.appendChild(el);
                    el.style.transform = 'translate3d(-50%, -100%, 0)';
                }

                activeChats.push({
                    id: Math.random().toString(36).substr(2, 9),
                    speakerId: speaker.id,
                    mesh: speaker.mesh,
                    text,
                    startTime: renderTime + delayOffset,
                    duration,
                    element: el,
                    playedSound: false,
                    _lastX: -9999,
                    _lastY: -9999,
                    _lastOpacity: -1  // Zero-GC: numeric cache avoids String() per frame
                });
                delayOffset += 2500 + Math.random() * 2000;
            }
            nextChatterTime.set(renderTime + 15000 + Math.random() * 15000);
        }

        // 3. Chatter Updates (O(1) DOM Sync)
        for (let i = activeChats.length - 1; i >= 0; i--) {
            const chat = activeChats[i];
            const elapsed = renderTime - chat.startTime;

            if (elapsed > 0 && !chat.playedSound) {
                VoiceSounds.playDialogueBeep(chat.speakerId);
                chat.playedSound = true;
            }
        }

        // 2. Chat Bubble Positioning & Expiry
        // Guard the window size reads — zero cost when no chats are active.
        if (activeChats.length === 0) return;

        const screenWidth = window.innerWidth;
        const screenHeight = window.innerHeight;

        for (let i = activeChats.length - 1; i >= 0; i--) {
            const c = activeChats[i];

            if (renderTime > c.startTime + c.duration) {
                if (c.element.parentNode) c.element.parentNode.removeChild(c.element);
                activeChats[i] = activeChats[activeChats.length - 1];
                activeChats.pop();
            }

            else if (renderTime >= c.startTime) {

                // 1. Opacity — numeric cache avoids String() allocation every frame.
                // A string is only written during the fade-in/out ramps (first/last 500ms).
                const elapsed = renderTime - c.startTime;
                let targetOpacity: number;
                if (elapsed < 500) {
                    targetOpacity = elapsed / 500;
                } else if (renderTime > c.startTime + c.duration - 500) {
                    targetOpacity = (c.startTime + c.duration - renderTime) / 500;
                } else {
                    targetOpacity = 1.0;
                }
                // Round to 2 dp — avoids micro-updates and keeps the string short
                const roundedOpacity = Math.round(targetOpacity * 100) / 100;
                if (roundedOpacity !== c._lastOpacity) {
                    c._lastOpacity = roundedOpacity;
                    c.element.style.opacity = roundedOpacity.toFixed(2);
                }

                // 2. Positioning (Hardware accelerated & Zero-GC — follows moving pets like Pixel smoothly!)
                const vec = _v1;
                c.mesh.getWorldPosition(vec);
                vec.y += c.mesh.userData?.race === 'animal' ? 1.45 : 3.1;
                vec.project(camera);

                const px = Math.round((vec.x * 0.5 + 0.5) * screenWidth);
                const py = Math.round((-(vec.y * 0.5) + 0.5) * screenHeight);

                // Update DOM ONLY if the bubble has moved at least 1 pixel since the last frame
                if (px !== c._lastX || py !== c._lastY) {
                    c._lastX = px;
                    c._lastY = py;
                    c.element.style.transform = `translate3d(calc(-50% + ${px}px), calc(-100% + ${py}px), 0)`;
                }
            }
        }
    }
}
