import * as THREE from 'three';
import { WildlifeRig, WildlifeSpecies, WildlifeState } from '../../types/WildlifeTypes';

export type WildlifeAnimMode =
    | 'idle'
    | 'graze'
    | 'prowl'
    | 'walk'
    | 'run'
    | 'alert'
    | 'perched'
    | 'peck'
    | 'fly'
    | 'swim'
    | 'flee'
    | 'dead';

export interface WildlifeAnimOption {
    id: WildlifeAnimMode;
    labelSv: string;
    labelEn: string;
}

const HERBIVORE_ANIMS: readonly WildlifeAnimOption[] = [
    { id: 'idle', labelSv: 'Stå', labelEn: 'Idle' },
    { id: 'graze', labelSv: 'Beta', labelEn: 'Graze' },
    { id: 'walk', labelSv: 'Gå', labelEn: 'Walk' },
    { id: 'run', labelSv: 'Springa', labelEn: 'Run' },
    { id: 'alert', labelSv: 'Vaksam', labelEn: 'Alert' },
    { id: 'dead', labelSv: 'Död', labelEn: 'Dead' }
];

const PREDATOR_ANIMS: readonly WildlifeAnimOption[] = [
    { id: 'idle', labelSv: 'Stå', labelEn: 'Idle' },
    { id: 'prowl', labelSv: 'Smyga / Nosa', labelEn: 'Prowl / Sniff' },
    { id: 'walk', labelSv: 'Gå', labelEn: 'Walk' },
    { id: 'run', labelSv: 'Springa', labelEn: 'Run' },
    { id: 'alert', labelSv: 'Vaksam', labelEn: 'Alert' },
    { id: 'dead', labelSv: 'Död', labelEn: 'Dead' }
];

const CROW_ANIMS: readonly WildlifeAnimOption[] = [
    { id: 'perched', labelSv: 'Sitta', labelEn: 'Perched' },
    { id: 'peck', labelSv: 'Picka', labelEn: 'Peck' },
    { id: 'walk', labelSv: 'Hoppa / Gå', labelEn: 'Hop / Walk' },
    { id: 'fly', labelSv: 'Flyga', labelEn: 'Fly' },
    { id: 'dead', labelSv: 'Död', labelEn: 'Dead' }
];

const CHICKEN_ANIMS: readonly WildlifeAnimOption[] = [
    { id: 'idle', labelSv: 'Stå', labelEn: 'Idle' },
    { id: 'graze', labelSv: 'Beta / Picka', labelEn: 'Peck / Graze' },
    { id: 'walk', labelSv: 'Gå', labelEn: 'Walk' },
    { id: 'run', labelSv: 'Springa / Flax', labelEn: 'Flee / Flap' },
    { id: 'alert', labelSv: 'Vaksam', labelEn: 'Alert' },
    { id: 'dead', labelSv: 'Död', labelEn: 'Dead' }
];

const FISH_ANIMS: readonly WildlifeAnimOption[] = [
    { id: 'swim', labelSv: 'Simma', labelEn: 'Swim' },
    { id: 'flee', labelSv: 'Pila iväg', labelEn: 'Dart' },
    { id: 'dead', labelSv: 'Död', labelEn: 'Dead' }
];

export function getWildlifeAnimations(species: WildlifeSpecies): readonly WildlifeAnimOption[] {
    switch (species) {
        case WildlifeSpecies.DEER:
        case WildlifeSpecies.MOOSE:
            return HERBIVORE_ANIMS;
        case WildlifeSpecies.LYNX:
        case WildlifeSpecies.CAT:
        case WildlifeSpecies.DOG:
            return PREDATOR_ANIMS;
        case WildlifeSpecies.CROW:
            return CROW_ANIMS;
        case WildlifeSpecies.CHICKEN:
            return CHICKEN_ANIMS;
        case WildlifeSpecies.FISH:
            return FISH_ANIMS;
        default:
            return HERBIVORE_ANIMS;
    }
}

export function getDefaultWildlifeAnim(species: WildlifeSpecies): WildlifeAnimMode {
    switch (species) {
        case WildlifeSpecies.CROW: return 'perched';
        case WildlifeSpecies.FISH: return 'swim';
        case WildlifeSpecies.DEER:
        case WildlifeSpecies.MOOSE:
        case WildlifeSpecies.CHICKEN:
            return 'graze';
        default:
            return 'idle';
    }
}

function damp(current: number, target: number, lambda: number, dt: number): number {
    return current + (target - current) * (1 - Math.exp(-lambda * Math.min(dt, 0.1)));
}

/**
 * Unified Zero-GC Wildlife Animator (1:1 SSoT between Model Viewer & Gameplay WildlifeSystem).
 */
export const WildlifeAnimator = {
    /**
     * Maps live gameplay WildlifeState -> WildlifeAnimMode.
     */
    stateToMode(species: WildlifeSpecies, state: WildlifeState, isMoving = false): WildlifeAnimMode {
        if (state === WildlifeState.DEAD || state === WildlifeState.LOOTED) return 'dead';

        if (species === WildlifeSpecies.FISH) {
            return state === WildlifeState.FLEE ? 'flee' : 'swim';
        }
        if (species === WildlifeSpecies.CROW) {
            if (state === WildlifeState.FLY_AWAY) return 'fly';
            if (state === WildlifeState.PERCHED) return 'perched';
            if (state === WildlifeState.GRAZE) return 'peck';
            return isMoving ? 'walk' : 'perched';
        }
        if (state === WildlifeState.FLEE) return 'run';
        if (state === WildlifeState.ALERT) return 'alert';
        if (state === WildlifeState.GRAZE) {
            if (species === WildlifeSpecies.LYNX || species === WildlifeSpecies.CAT || species === WildlifeSpecies.DOG) {
                return 'prowl';
            }
            return 'graze';
        }
        return isMoving ? 'walk' : 'idle';
    },

    /**
     * Returns phase advance speed (rad/sec) for a given species & animation mode.
     */
    getPhaseRate(species: WildlifeSpecies, mode: WildlifeAnimMode): number {
        switch (mode) {
            case 'run':
                if (species === WildlifeSpecies.MOOSE) return 9.5;
                if (species === WildlifeSpecies.CHICKEN) return 18.0;
                return 15.0;
            case 'walk':
                if (species === WildlifeSpecies.MOOSE) return 4.2;
                if (species === WildlifeSpecies.CHICKEN || species === WildlifeSpecies.CROW) return 9.0;
                return 6.2;
            case 'prowl': return 4.0;
            case 'fly': return 22.0;
            case 'flee': return 16.0;
            case 'swim': return 5.5;
            case 'graze':
            case 'peck': return 3.6;
            case 'alert': return 2.2;
            case 'perched':
            case 'idle': return 2.0;
            case 'dead': return 0;
        }
    },

    /**
     * Steps the rig of any wildlife model cleanly in-place (Zero-GC).
     * @param mesh Root THREE.Group from createWildlifeModel
     * @param species WildlifeSpecies enum
     * @param mode Target animation mode
     * @param phase Monotonic animation phase (radians)
     * @param timeSec Elapsed time in seconds
     * @param delta Frame delta in seconds
     * @param baseY Ground Y for this model (0 in Model Viewer, terrain height in gameplay)
     * @param applyRootY Whether to set mesh.position.y relative to baseY (true in both viewer & gameplay)
     */
    update(
        mesh: THREE.Group,
        species: WildlifeSpecies,
        mode: WildlifeAnimMode,
        phase: number,
        timeSec: number,
        delta: number,
        baseY = 0,
        applyRootY = true
    ): void {
        const rig = mesh.userData.wildlifeRig as WildlifeRig | undefined;
        if (!rig) return;

        // Cache neutral rest pose once on first update
        if (mesh.userData._wlRestCached !== true) {
            mesh.userData._wlRestCached = true;
            mesh.userData._wlHeadRestY = rig.head ? rig.head.position.y : 0;
            mesh.userData._wlHeadRestZ = rig.head ? rig.head.position.z : 0;
            mesh.userData._wlTailRestX = rig.tail ? rig.tail.rotation.x : 0;
        }

        const headRestY: number = mesh.userData._wlHeadRestY || 0;
        const headRestZ: number = mesh.userData._wlHeadRestZ || 0;
        const tailRestX: number = mesh.userData._wlTailRestX || 0;

        // --- DEAD POSE (all species) ---
        if (mode === 'dead') {
            mesh.rotation.x = damp(mesh.rotation.x, 0, 10, delta);
            mesh.rotation.z = damp(mesh.rotation.z, Math.PI * 0.5, 10, delta);
            if (applyRootY) {
                const deadLift = species === WildlifeSpecies.MOOSE ? 0.42 : (species === WildlifeSpecies.DEER ? 0.22 : 0.14);
                mesh.position.y = damp(mesh.position.y, baseY + deadLift, 10, delta);
            }
            if (rig.head) {
                rig.head.rotation.x = damp(rig.head.rotation.x, 0.18, 8, delta);
                rig.head.rotation.y = damp(rig.head.rotation.y, 0, 8, delta);
                rig.head.position.y = damp(rig.head.position.y, headRestY, 8, delta);
                rig.head.position.z = damp(rig.head.position.z, headRestZ, 8, delta);
            }
            if (rig.legs) {
                for (let i = 0; i < rig.legs.length; i++) {
                    rig.legs[i].rotation.x = damp(rig.legs[i].rotation.x, (i % 2 === 0 ? 0.25 : -0.20), 8, delta);
                }
            }
            if (rig.wingL) rig.wingL.rotation.z = damp(rig.wingL.rotation.z, species === WildlifeSpecies.CROW ? 0.65 : 0.25, 8, delta);
            if (rig.wingR) rig.wingR.rotation.z = damp(rig.wingR.rotation.z, species === WildlifeSpecies.CROW ? -0.65 : -0.25, 8, delta);
            return;
        }

        // --- FISH ---
        if (species === WildlifeSpecies.FISH) {
            const amp = mode === 'flee' ? 0.58 : 0.34;
            const bodyWiggle = Math.sin(phase) * (mode === 'flee' ? 0.12 : 0.05);
            mesh.rotation.z = damp(mesh.rotation.z, bodyWiggle, 12, delta);
            mesh.rotation.x = damp(mesh.rotation.x, Math.sin(phase * 0.5) * 0.04, 8, delta);
            if (applyRootY) {
                mesh.position.y = baseY + Math.sin(timeSec * 2.2) * 0.03;
            }
            if (rig.tail) {
                rig.tail.rotation.y = Math.sin(phase) * amp;
            }
            return;
        }

        // --- CROW ---
        if (species === WildlifeSpecies.CROW) {
            let targetPitch = 0;
            let targetRoll = 0;
            let targetY = baseY;
            let targetHeadX = 0;
            let targetHeadY = 0;
            let targetWingL = 1.25;
            let targetWingR = -1.25;
            let legSwing = 0;

            if (mode === 'fly') {
                const flap = Math.sin(phase) * 0.92;
                targetWingL = flap;
                targetWingR = -flap;
                targetPitch = 0.18 + Math.sin(phase) * 0.06;
                targetRoll = Math.sin(timeSec * 1.8) * 0.12;
                targetHeadX = -0.15;
                // In Model Viewer (baseY === 0), lift crow gently into hovering flight so wings clear floor
                targetY = baseY + (baseY < 0.05 ? 0.42 : 0) + Math.sin(phase) * 0.08;
                legSwing = 0.65; // Legs tucked back in flight
            } else if (mode === 'peck') {
                // Sharp crow pecking cycle down toward ground / food
                const cycle = (phase * 0.55) % (Math.PI * 2);
                const peckDip = Math.max(0, Math.sin(cycle * 2.0)) * (cycle < Math.PI ? 1.0 : 0.15);
                targetPitch = peckDip * 0.42;
                targetHeadX = peckDip * 0.65;
                targetHeadY = Math.sin(timeSec * 1.7) * 0.25;
            } else if (mode === 'walk') {
                // Bouncy crow hop-walk on ground
                const hop = Math.abs(Math.sin(phase));
                targetY = baseY + hop * 0.11;
                targetPitch = 0.12 - hop * 0.15;
                targetHeadX = -0.05 + hop * 0.12;
                legSwing = Math.sin(phase) * 0.45;
            } else {
                // PERCHED / IDLE — alert quick bird head-tilts
                const lookStep = Math.sin(timeSec * 1.4);
                targetHeadY = Math.abs(lookStep) > 0.55 ? Math.sign(lookStep) * 0.48 : 0;
                targetHeadX = Math.sin(timeSec * 2.8) * 0.08;
            }

            mesh.rotation.x = damp(mesh.rotation.x, targetPitch, 14, delta);
            mesh.rotation.z = damp(mesh.rotation.z, targetRoll, 12, delta);
            if (applyRootY) mesh.position.y = damp(mesh.position.y, targetY, 16, delta);
            if (rig.head) {
                rig.head.rotation.x = damp(rig.head.rotation.x, targetHeadX, 16, delta);
                rig.head.rotation.y = damp(rig.head.rotation.y, targetHeadY, 14, delta);
            }
            if (rig.wingL) rig.wingL.rotation.z = damp(rig.wingL.rotation.z, targetWingL, 20, delta);
            if (rig.wingR) rig.wingR.rotation.z = damp(rig.wingR.rotation.z, targetWingR, 20, delta);
            if (rig.legs && rig.legs.length >= 2) {
                if (mode === 'fly') {
                    rig.legs[0].rotation.x = damp(rig.legs[0].rotation.x, legSwing, 12, delta);
                    rig.legs[1].rotation.x = damp(rig.legs[1].rotation.x, legSwing, 12, delta);
                } else {
                    rig.legs[0].rotation.x = legSwing;
                    rig.legs[1].rotation.x = -legSwing;
                }
            }
            if (rig.tail) {
                rig.tail.rotation.x = tailRestX + (mode === 'peck' ? -0.25 : Math.sin(timeSec * 3.0) * 0.06);
            }
            return;
        }

        // --- CHICKEN ---
        if (species === WildlifeSpecies.CHICKEN) {
            let targetPitch = 0;
            let targetRoll = 0;
            let targetY = baseY;
            let targetHeadX = 0;
            let targetHeadY = 0;
            let targetHeadZ = headRestZ;
            let targetWingL = 0;
            let targetWingR = 0;
            let legAmp = 0;

            if (mode === 'graze' || mode === 'peck') {
                // Rapid pecking at seeds/grass with tail tipping up
                const peck = Math.pow(Math.max(0, Math.sin(phase * 1.45)), 2);
                targetPitch = 0.24 + peck * 0.36;
                targetHeadX = 0.45 + peck * 0.65;
                targetHeadY = Math.sin(timeSec * 2.4) * 0.28;
                targetHeadZ = headRestZ + peck * 0.05;
            } else if (mode === 'walk') {
                // Classic chicken head-bobbing stride
                legAmp = 0.52;
                targetHeadZ = headRestZ + Math.sin(phase * 2.0) * 0.045;
                targetHeadX = Math.sin(phase * 2.0) * 0.14;
                targetY = baseY + Math.abs(Math.sin(phase)) * 0.035;
                targetRoll = Math.sin(phase) * 0.07;
            } else if (mode === 'run') {
                // Panicked cackling run with wild wing flapping!
                legAmp = 0.92;
                const flap = Math.abs(Math.sin(phase * 1.5)) * 1.22;
                targetWingL = flap;
                targetWingR = -flap;
                targetPitch = 0.18;
                targetHeadX = -0.22;
                targetHeadZ = headRestZ + 0.04;
                targetY = baseY + Math.abs(Math.sin(phase * 0.9)) * 0.14;
                targetRoll = Math.sin(phase) * 0.12;
            } else if (mode === 'alert') {
                targetPitch = -0.10;
                targetHeadX = -0.20;
                targetHeadY = Math.sin(timeSec * 3.8) * 0.55;
            } else {
                // IDLE
                targetHeadY = Math.sin(timeSec * 1.9) * 0.32;
                targetHeadX = Math.sin(timeSec * 2.5) * 0.06;
            }

            mesh.rotation.x = damp(mesh.rotation.x, targetPitch, 14, delta);
            mesh.rotation.z = damp(mesh.rotation.z, targetRoll, 14, delta);
            if (applyRootY) mesh.position.y = damp(mesh.position.y, targetY, 16, delta);
            if (rig.head) {
                rig.head.rotation.x = damp(rig.head.rotation.x, targetHeadX, 16, delta);
                rig.head.rotation.y = damp(rig.head.rotation.y, targetHeadY, 14, delta);
                rig.head.position.z = damp(rig.head.position.z, targetHeadZ, 16, delta);
            }
            if (rig.wingL) rig.wingL.rotation.z = damp(rig.wingL.rotation.z, targetWingL, 18, delta);
            if (rig.wingR) rig.wingR.rotation.z = damp(rig.wingR.rotation.z, targetWingR, 18, delta);
            if (rig.legs && rig.legs.length >= 2) {
                const s = Math.sin(phase) * legAmp;
                rig.legs[0].rotation.x = damp(rig.legs[0].rotation.x, s, 18, delta);
                rig.legs[1].rotation.x = damp(rig.legs[1].rotation.x, -s, 18, delta);
            }
            if (rig.tail) {
                rig.tail.rotation.x = tailRestX + (mode === 'run' ? 0.25 : Math.sin(timeSec * 4.5) * 0.08);
            }
            return;
        }

        // --- QUADRUPEDS: DEER, MOOSE, LYNX, CAT, DOG ---
        const isDeer = species === WildlifeSpecies.DEER;
        const isMoose = species === WildlifeSpecies.MOOSE;
        const isLynx = species === WildlifeSpecies.LYNX;
        const isHerbivore = isDeer || isMoose;

        let targetPitch = 0;
        let targetRoll = 0;
        let targetY = baseY;
        let targetHeadX = 0;
        let targetHeadY = 0;
        let targetHeadYPos = headRestY;
        let legFL = 0;
        let legFR = 0;
        let legBL = 0;
        let legBR = 0;

        if (mode === 'graze') {
            // Deep authentic herbivore grazing: lower neck & head toward ground + gentle chewing nod
            const chew = Math.sin(timeSec * 4.2) * 0.07;
            const sway = Math.sin(timeSec * 1.1) * 0.16;
            targetPitch = isMoose ? 0.16 : 0.18;
            targetHeadX = (isMoose ? 0.72 : 1.02) + chew;
            targetHeadY = sway;
            targetHeadYPos = headRestY - (isMoose ? 0.22 : 0.14);
            // Slight stable grazing stance (front legs spread gently)
            legFL = 0.14;
            legFR = -0.10;
            legBL = -0.06;
            legBR = 0.06;
        } else if (mode === 'prowl') {
            // Low stalking / sniffing gait for Lynx, Cat, Dog
            const s = Math.sin(phase) * 0.32;
            legFL = s;
            legFR = -s;
            legBL = -s;
            legBR = s;
            targetY = baseY - (isLynx ? 0.08 : 0.04);
            targetPitch = 0.09;
            targetHeadX = 0.38 + Math.sin(timeSec * 3.4) * 0.08;
            targetHeadY = Math.sin(timeSec * 1.9) * 0.22;
            targetHeadYPos = headRestY - 0.05;
        } else if (mode === 'walk') {
            // Smooth 4-beat diagonal quadruped walk
            const amp = isMoose ? 0.32 : (isDeer ? 0.38 : 0.42);
            const s = Math.sin(phase) * amp;
            const sDiag = Math.sin(phase + 0.55) * amp;
            legFL = s;
            legFR = -s;
            legBL = -sDiag;
            legBR = sDiag;
            targetY = baseY + Math.abs(Math.sin(phase)) * (isMoose ? 0.04 : 0.03);
            targetRoll = Math.sin(phase) * 0.035;
            targetHeadX = Math.sin(phase * 2.0) * 0.05;
            targetHeadY = Math.sin(timeSec * 1.2) * 0.10;
        } else if (mode === 'run') {
            // Bounding gallop (front pair & hind pair phase-offset!)
            const frontSwing = Math.sin(phase) * (isMoose ? 0.62 : 0.78);
            const hindSwing = Math.sin(phase - 1.15) * (isMoose ? 0.62 : 0.82);
            legFL = frontSwing;
            legFR = frontSwing * 0.88 + 0.08;
            legBL = -hindSwing;
            legBR = -hindSwing * 0.88 - 0.08;

            // Signature bounding leap for Deer & Lynx!
            const hop = (isDeer || isLynx)
                ? Math.abs(Math.sin(phase * 0.65)) * (isDeer ? 0.54 : 0.44)
                : Math.abs(Math.sin(phase)) * (isMoose ? 0.18 : 0.14);
            targetY = baseY + hop;
            targetPitch = Math.cos(phase) * (isMoose ? 0.09 : 0.15);
            targetHeadX = isHerbivore ? -0.18 : 0.06;
        } else if (mode === 'alert') {
            // Freeze & lift head high, scanning side to side
            targetPitch = -0.05;
            targetHeadX = isMoose ? -0.22 : -0.28;
            targetHeadY = Math.sin(timeSec * 1.8) * 0.36;
            targetHeadYPos = headRestY + (isHerbivore ? 0.04 : 0.02);
        } else {
            // IDLE — calm breathing + subtle look around
            const breathe = Math.sin(timeSec * 2.2);
            targetY = baseY + breathe * 0.008;
            targetHeadX = breathe * 0.04;
            targetHeadY = Math.sin(timeSec * 0.9) * 0.22;
        }

        mesh.rotation.x = damp(mesh.rotation.x, targetPitch, 12, delta);
        mesh.rotation.z = damp(mesh.rotation.z, targetRoll, 12, delta);
        if (applyRootY) mesh.position.y = damp(mesh.position.y, targetY, 16, delta);

        if (rig.head) {
            rig.head.rotation.x = damp(rig.head.rotation.x, targetHeadX, 12, delta);
            rig.head.rotation.y = damp(rig.head.rotation.y, targetHeadY, 10, delta);
            rig.head.position.y = damp(rig.head.position.y, targetHeadYPos, 10, delta);
        }

        if (rig.legs && rig.legs.length >= 4) {
            // Leg order in WildlifeModels: [0]=FL, [1]=FR, [2]=BL, [3]=BR
            rig.legs[0].rotation.x = damp(rig.legs[0].rotation.x, legFL, 18, delta);
            rig.legs[1].rotation.x = damp(rig.legs[1].rotation.x, legFR, 18, delta);
            rig.legs[2].rotation.x = damp(rig.legs[2].rotation.x, legBL, 18, delta);
            rig.legs[3].rotation.x = damp(rig.legs[3].rotation.x, legBR, 18, delta);
        }

        if (rig.tail) {
            const wagFreq = mode === 'run' ? 12.0 : (mode === 'alert' ? 2.5 : 5.2);
            const wagAmp = mode === 'run' ? 0.35 : (mode === 'alert' ? 0.08 : 0.24);
            rig.tail.rotation.y = Math.sin(timeSec * wagFreq) * wagAmp;
        }
    }
};
