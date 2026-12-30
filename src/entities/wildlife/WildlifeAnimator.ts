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

function dampAlpha(current: number, target: number, alpha: number): number {
    return current + (target - current) * alpha;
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

        // Precompute exponential damping alphas ONCE per update instead of 15-25 Math.exp() calls per animal!
        const cdt = delta < 0.1 ? delta : 0.1;

        // --- DEAD POSE (all species) ---
        if (mode === 'dead') {
            const a10 = 1 - Math.exp(-10 * cdt);
            const a8 = 1 - Math.exp(-8 * cdt);
            mesh.rotation.x = dampAlpha(mesh.rotation.x, 0, a10);
            mesh.rotation.z = dampAlpha(mesh.rotation.z, Math.PI * 0.5, a10);
            if (applyRootY) {
                const deadLift = species === WildlifeSpecies.MOOSE ? 0.42 : (species === WildlifeSpecies.DEER ? 0.22 : 0.14);
                mesh.position.y = dampAlpha(mesh.position.y, baseY + deadLift, a10);
            }
            if (rig.head) {
                rig.head.rotation.x = dampAlpha(rig.head.rotation.x, 0.18, a8);
                rig.head.rotation.y = dampAlpha(rig.head.rotation.y, 0, a8);
                rig.head.position.y = dampAlpha(rig.head.position.y, headRestY, a8);
                rig.head.position.z = dampAlpha(rig.head.position.z, headRestZ, a8);
            }
            if (rig.legs) {
                for (let i = 0; i < rig.legs.length; i++) {
                    rig.legs[i].rotation.x = dampAlpha(rig.legs[i].rotation.x, (i % 2 === 0 ? 0.25 : -0.20), a8);
                }
            }
            if (rig.wingL) rig.wingL.rotation.z = dampAlpha(rig.wingL.rotation.z, species === WildlifeSpecies.CROW ? 0.65 : 0.25, a8);
            if (rig.wingR) rig.wingR.rotation.z = dampAlpha(rig.wingR.rotation.z, species === WildlifeSpecies.CROW ? -0.65 : -0.25, a8);
            return;
        }

        // --- FISH ---
        if (species === WildlifeSpecies.FISH) {
            const a12 = 1 - Math.exp(-12 * cdt);
            const a8 = 1 - Math.exp(-8 * cdt);
            const amp = mode === 'flee' ? 0.58 : 0.34;
            const bodyWiggle = Math.sin(phase) * (mode === 'flee' ? 0.12 : 0.05);
            mesh.rotation.z = dampAlpha(mesh.rotation.z, bodyWiggle, a12);
            mesh.rotation.x = dampAlpha(mesh.rotation.x, Math.sin(phase * 0.5) * 0.04, a8);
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
                // Authentic crow stiff-legged hop! Birds like crows do NOT walk with alternating knees —
                // both stiff legs pivot synchronously from the hip as the crow hops forward!
                const hopCycle = Math.sin(phase);
                const hopLift = Math.max(0, hopCycle);
                targetY = baseY + hopLift * 0.14;
                // Pitch forward slightly on push-off, level on landing
                targetPitch = 0.16 - hopLift * 0.22;
                targetHeadX = -0.06 + hopLift * 0.14;
                // Both legs locked straight together, pivoting from hip
                legSwing = hopLift > 0.05 ? 0.42 * hopLift : -0.18 * Math.abs(hopCycle);
            } else {
                // PERCHED / IDLE — alert quick bird head-tilts
                const lookStep = Math.sin(timeSec * 1.4);
                targetHeadY = Math.abs(lookStep) > 0.55 ? Math.sign(lookStep) * 0.48 : 0;
                targetHeadX = Math.sin(timeSec * 2.8) * 0.08;
            }

            const a12 = 1 - Math.exp(-12 * cdt);
            const a14 = 1 - Math.exp(-14 * cdt);
            const a16 = 1 - Math.exp(-16 * cdt);
            const a20 = 1 - Math.exp(-20 * cdt);
            mesh.rotation.x = dampAlpha(mesh.rotation.x, targetPitch, a14);
            mesh.rotation.z = dampAlpha(mesh.rotation.z, targetRoll, a12);
            if (applyRootY) mesh.position.y = dampAlpha(mesh.position.y, targetY, a16);
            if (rig.head) {
                rig.head.rotation.x = dampAlpha(rig.head.rotation.x, targetHeadX, a16);
                rig.head.rotation.y = dampAlpha(rig.head.rotation.y, targetHeadY, a14);
            }
            if (rig.wingL) rig.wingL.rotation.z = dampAlpha(rig.wingL.rotation.z, targetWingL, a20);
            if (rig.wingR) rig.wingR.rotation.z = dampAlpha(rig.wingR.rotation.z, targetWingR, a20);
            if (rig.legs && rig.legs.length >= 2) {
                // Synchronized stiff-leg hip pivot (both legs move together on hop & tuck back in flight!)
                rig.legs[0].rotation.x = dampAlpha(rig.legs[0].rotation.x, legSwing, a16);
                rig.legs[1].rotation.x = dampAlpha(rig.legs[1].rotation.x, legSwing, a16);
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

            const a14 = 1 - Math.exp(-14 * cdt);
            const a16 = 1 - Math.exp(-16 * cdt);
            const a18 = 1 - Math.exp(-18 * cdt);
            mesh.rotation.x = dampAlpha(mesh.rotation.x, targetPitch, a14);
            mesh.rotation.z = dampAlpha(mesh.rotation.z, targetRoll, a14);
            if (applyRootY) mesh.position.y = dampAlpha(mesh.position.y, targetY, a16);
            if (rig.head) {
                rig.head.rotation.x = dampAlpha(rig.head.rotation.x, targetHeadX, a16);
                rig.head.rotation.y = dampAlpha(rig.head.rotation.y, targetHeadY, a14);
                rig.head.position.z = dampAlpha(rig.head.position.z, targetHeadZ, a16);
            }
            if (rig.wingL) rig.wingL.rotation.z = dampAlpha(rig.wingL.rotation.z, targetWingL, a18);
            if (rig.wingR) rig.wingR.rotation.z = dampAlpha(rig.wingR.rotation.z, targetWingR, a18);
            if (rig.legs && rig.legs.length >= 2) {
                const s = Math.sin(phase) * legAmp;
                rig.legs[0].rotation.x = dampAlpha(rig.legs[0].rotation.x, s, a18);
                rig.legs[1].rotation.x = dampAlpha(rig.legs[1].rotation.x, -s, a18);
            }
            if (rig.tail) {
                rig.tail.rotation.x = tailRestX + (mode === 'run' ? 0.25 : Math.sin(timeSec * 4.5) * 0.08);
            }
            return;
        }

        // --- QUADRUPEDS: DEER, MOOSE, LYNX, CAT, DOG ---
        // Anatomical Z-shaped hind leg baseline (hip: -0.26 forward, knee: +0.64 back to hock, hock: -0.38 down)
        // Front elbow rule: hip > 0 (upper arm back) + knee < 0 (forearm forward) lowers shoulders cleanly!
        const H_HIP = -0.26;
        const H_KNEE = 0.64;
        const H_HOCK = -0.38;
        const F_HIP = 0.10;
        const F_KNEE = -0.10;

        const isDeer = species === WildlifeSpecies.DEER;
        const isMoose = species === WildlifeSpecies.MOOSE;
        const isLynx = species === WildlifeSpecies.LYNX;
        const isHerbivore = isDeer || isMoose;

        let targetPitch = 0;
        let targetRoll = 0;
        let targetY = baseY;
        let rearPitch = 0;
        let rearYaw = 0;
        let targetHeadX = 0;
        let targetHeadY = 0;
        let targetHeadYPos = headRestY;
        let legFL = F_HIP, kneeFL = F_KNEE;
        let legFR = F_HIP, kneeFR = F_KNEE;
        let legBL = H_HIP, kneeBL = H_KNEE, hockBL = H_HOCK;
        let legBR = H_HIP, kneeBR = H_KNEE, hockBR = H_HOCK;

        if (mode === 'graze') {
            // Keep torso almost completely level so hind hooves stay 100% planted on the ground (zero seesaw lift!)
            // Neck & head dip deeply to the grass while front legs brace naturally.
            const chew = Math.sin(timeSec * 4.2) * 0.07;
            const sway = Math.sin(timeSec * 1.1) * 0.18;
            targetPitch = 0.03;
            targetHeadX = (isMoose ? 0.92 : 1.18) + chew;
            targetHeadY = sway;
            targetHeadYPos = headRestY - (isMoose ? 0.24 : 0.16);
            // Natural grazing stance: one front leg stepped slightly forward, one slightly back, hind hooves planted
            legFL = -0.14; kneeFL = 0.04;
            legFR = 0.18; kneeFR = -0.14;
            legBL = H_HIP - 0.04; kneeBL = H_KNEE + 0.04; hockBL = H_HOCK - 0.02;
            legBR = H_HIP + 0.04; kneeBR = H_KNEE - 0.02; hockBR = H_HOCK + 0.01;
        } else if (mode === 'prowl') {
            // Low stalking / sniffing gait for Lynx, Cat, Dog:
            // Anatomically correct front elbow bend (hip > 0 back, knee < 0 forward) + level hindquarters!
            const s = Math.sin(phase) * 0.34;
            const lift = Math.max(0, Math.cos(phase));
            const liftOpp = Math.max(0, -Math.cos(phase));
            legFL = 0.48 - s; kneeFL = -0.52 + lift * 0.30;
            legFR = 0.48 + s; kneeFR = -0.52 + liftOpp * 0.30;
            legBL = H_HIP - 0.20 + s; kneeBL = H_KNEE + 0.34 + liftOpp * 0.24; hockBL = H_HOCK - 0.28 - liftOpp * 0.24;
            legBR = H_HIP - 0.20 - s; kneeBR = H_KNEE + 0.34 + lift * 0.24; hockBR = H_HOCK - 0.28 - lift * 0.24;
            targetY = baseY - (isLynx ? 0.07 : 0.035);
            targetPitch = 0.04;
            rearPitch = -0.04; // Keeps hind legs firmly at ground level!
            rearYaw = Math.sin(phase) * 0.08;
            targetHeadX = 0.42 + Math.sin(timeSec * 3.4) * 0.08;
            targetHeadY = Math.sin(timeSec * 1.9) * 0.24;
            targetHeadYPos = headRestY - 0.04;
        } else if (mode === 'walk') {
            // Smooth 4-beat diagonal quadruped walk with flexing knees & hind hocks
            const amp = isMoose ? 0.32 : (isDeer ? 0.38 : 0.42);
            const sF = Math.sin(phase);
            const lF = Math.max(0, Math.cos(phase));
            const lFOpp = Math.max(0, -Math.cos(phase));
            const sB = Math.sin(phase + 0.55);
            const lB = Math.max(0, Math.cos(phase + 0.55));
            const lBOpp = Math.max(0, -Math.cos(phase + 0.55));

            legFL = F_HIP - sF * amp; kneeFL = F_KNEE + lF * 0.44;
            legFR = F_HIP + sF * amp; kneeFR = F_KNEE + lFOpp * 0.44;
            legBL = H_HIP + sB * amp; kneeBL = H_KNEE + lBOpp * 0.42 - Math.max(0, sB) * 0.18; hockBL = H_HOCK - lBOpp * 0.46 + Math.max(0, sB) * 0.18;
            legBR = H_HIP - sB * amp; kneeBR = H_KNEE + lB * 0.42 - Math.max(0, -sB) * 0.18; hockBR = H_HOCK - lB * 0.46 + Math.max(0, -sB) * 0.18;

            targetY = baseY + Math.abs(sF) * (isMoose ? 0.04 : 0.025);
            targetRoll = sF * 0.032;
            rearYaw = sF * 0.07;
            targetHeadX = Math.sin(phase * 2.0) * 0.05;
            targetHeadY = Math.sin(timeSec * 1.2) * 0.10;
        } else if (mode === 'run') {
            // True 4-phase rotary gallop: high hip rotation, deep knee/hock coiling on gather & explosive backward drive!
            const extF_L = Math.cos(phase);
            const liftF_L = Math.max(0, Math.sin(phase));
            const extF_R = Math.cos(phase - 0.34);
            const liftF_R = Math.max(0, Math.sin(phase - 0.34));

            const extB_L = Math.cos(phase - 0.20);
            const gathB_L = Math.max(0, -extB_L);
            const pushB_L = Math.max(0, extB_L);
            const extB_R = Math.cos(phase - 0.54);
            const gathB_R = Math.max(0, -extB_R);
            const pushB_R = Math.max(0, extB_R);

            const fAmp = isMoose ? 0.72 : 1.02;
            const bAmp = isMoose ? 0.85 : 1.24;

            legFL = -extF_L * fAmp + 0.05;
            kneeFL = liftF_L * (isMoose ? 0.80 : 1.18) + Math.max(0, -extF_L) * 0.48 - Math.max(0, extF_L) * 0.10;
            legFR = -extF_R * fAmp + 0.05;
            kneeFR = liftF_R * (isMoose ? 0.80 : 1.18) + Math.max(0, -extF_R) * 0.48 - Math.max(0, extF_R) * 0.10;

            legBL = H_HIP + extB_L * bAmp;
            kneeBL = H_KNEE + gathB_L * (isMoose ? 0.75 : 1.22) - pushB_L * 0.50;
            hockBL = H_HOCK - gathB_L * (isMoose ? 0.55 : 0.90) + pushB_L * 0.28;

            legBR = H_HIP + extB_R * bAmp;
            kneeBR = H_KNEE + gathB_R * (isMoose ? 0.75 : 1.22) - pushB_R * 0.50;
            hockBR = H_HOCK - gathB_R * (isMoose ? 0.55 : 0.90) + pushB_R * 0.28;

            // Signature bounding leap for Deer & Lynx + agile double-suspension for Cat & Dog
            const hop = (isDeer || isLynx)
                ? Math.abs(Math.cos(phase)) * (isDeer ? 0.52 : 0.42)
                : Math.abs(Math.cos(phase)) * (isMoose ? 0.18 : 0.15);
            targetY = baseY + hop;
            targetPitch = Math.sin(phase) * (isMoose ? 0.10 : 0.20);
            // Articulated predator spine arches strongly on gathered coil & extends flat on full stretch!
            rearPitch = -extB_L * 0.28;
            targetHeadX = isHerbivore ? -0.18 : (-targetPitch * 0.65 + 0.08);
        } else if (mode === 'alert') {
            targetPitch = -0.04;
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

        const a10 = 1 - Math.exp(-10 * cdt);
        const a12 = 1 - Math.exp(-12 * cdt);
        const a14 = 1 - Math.exp(-14 * cdt);
        const a16 = 1 - Math.exp(-16 * cdt);
        const a18 = 1 - Math.exp(-18 * cdt);

        mesh.rotation.x = dampAlpha(mesh.rotation.x, targetPitch, a12);
        mesh.rotation.z = dampAlpha(mesh.rotation.z, targetRoll, a12);
        if (applyRootY) mesh.position.y = dampAlpha(mesh.position.y, targetY, a16);

        if (rig.rearSpine) {
            rig.rearSpine.rotation.x = dampAlpha(rig.rearSpine.rotation.x, rearPitch, a14);
            rig.rearSpine.rotation.y = dampAlpha(rig.rearSpine.rotation.y, rearYaw, a14);
        }

        if (rig.head) {
            rig.head.rotation.x = dampAlpha(rig.head.rotation.x, targetHeadX, a12);
            rig.head.rotation.y = dampAlpha(rig.head.rotation.y, targetHeadY, a10);
            rig.head.position.y = dampAlpha(rig.head.position.y, targetHeadYPos, a10);
        }

        if (rig.legs && rig.legs.length >= 4) {
            // Leg order in WildlifeModels: [0]=FL, [1]=FR, [2]=BL, [3]=BR
            rig.legs[0].rotation.x = dampAlpha(rig.legs[0].rotation.x, legFL, a18);
            rig.legs[1].rotation.x = dampAlpha(rig.legs[1].rotation.x, legFR, a18);
            rig.legs[2].rotation.x = dampAlpha(rig.legs[2].rotation.x, legBL, a18);
            rig.legs[3].rotation.x = dampAlpha(rig.legs[3].rotation.x, legBR, a18);
        }
        if (rig.legKnees && rig.legKnees.length >= 4) {
            rig.legKnees[0].rotation.x = dampAlpha(rig.legKnees[0].rotation.x, kneeFL, a18);
            rig.legKnees[1].rotation.x = dampAlpha(rig.legKnees[1].rotation.x, kneeFR, a18);
            rig.legKnees[2].rotation.x = dampAlpha(rig.legKnees[2].rotation.x, kneeBL, a18);
            rig.legKnees[3].rotation.x = dampAlpha(rig.legKnees[3].rotation.x, kneeBR, a18);
        }
        if (rig.hindHocks && rig.hindHocks.length >= 2) {
            rig.hindHocks[0].rotation.x = dampAlpha(rig.hindHocks[0].rotation.x, hockBL, a18);
            rig.hindHocks[1].rotation.x = dampAlpha(rig.hindHocks[1].rotation.x, hockBR, a18);
        }

        if (rig.tail) {
            const wagFreq = mode === 'run' ? 12.0 : (mode === 'alert' ? 2.5 : 5.2);
            const wagAmp = mode === 'run' ? 0.35 : (mode === 'alert' ? 0.08 : 0.24);
            rig.tail.rotation.y = Math.sin(timeSec * wagFreq) * wagAmp;
        }
    }
};
