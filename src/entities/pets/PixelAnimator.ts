import * as THREE from 'three';

export type PixelAnimMode =
    | 'stand'
    | 'walk'
    | 'trot'
    | 'gallop'
    | 'swim'
    | 'jump'
    | 'bark'
    | 'sit'
    | 'lie_sphinx'
    | 'curl_up'
    | 'track'
    | 'eat'
    | 'drink'
    | 'bite_enemy'
    | 'fetch_ball';

export interface PixelAnimDef {
    readonly id: PixelAnimMode;
    readonly labelSv: string;
    readonly labelEn: string;
}

export const PIXEL_ANIMATIONS: ReadonlyArray<PixelAnimDef> = [
    { id: 'stand',      labelSv: 'Stå',             labelEn: 'Stand' },
    { id: 'walk',       labelSv: 'Gå',              labelEn: 'Walk' },
    { id: 'trot',       labelSv: 'Trava',           labelEn: 'Trot' },
    { id: 'gallop',     labelSv: 'Galoppera',       labelEn: 'Gallop' },
    { id: 'swim',       labelSv: 'Hundsim',         labelEn: 'Dog Paddle' },
    { id: 'jump',       labelSv: 'Hopp',            labelEn: 'Jump' },
    { id: 'bark',       labelSv: 'Skall',           labelEn: 'Bark' },
    { id: 'sit',        labelSv: 'Sitt',            labelEn: 'Sit' },
    { id: 'lie_sphinx', labelSv: 'Ligg',            labelEn: 'Lie Down' },
    { id: 'curl_up',    labelSv: 'Vila',            labelEn: 'Rest' },
    { id: 'track',      labelSv: 'Spåra & Leta',    labelEn: 'Track & Sniff' },
    { id: 'eat',        labelSv: 'Äta / Tugga',     labelEn: 'Eat / Chew' },
    { id: 'drink',      labelSv: 'Dricka',          labelEn: 'Drink' },
    { id: 'bite_enemy', labelSv: 'Jaga & Bita',     labelEn: 'Chase & Bite' },
    { id: 'fetch_ball', labelSv: 'Jaga Boll',       labelEn: 'Fetch Ball' }
];

interface PixelLegRig {
    hip: THREE.Group;
    knee: THREE.Group;
    hock?: THREE.Group; // Extra backward-pointing hock joint ("hasled") on hind legs!
}

export interface PixelRig {
    root: THREE.Group;
    bodyPivot: THREE.Group;
    rearPivot?: THREE.Group;  // Articulated lower spine / waist (curves in Vila, flexes in Gallop!)
    neckPivot: THREE.Group;
    headGroup?: THREE.Group;
    jawPivot: THREE.Group;
    tongue: THREE.Mesh;
    mouthAttach: THREE.Group;
    earL: THREE.Group;
    earR: THREE.Group;
    legFL: PixelLegRig;
    legFR: PixelLegRig;
    legBL: PixelLegRig;
    legBR: PixelLegRig;
    tailPivot: THREE.Group;
    bowlGroup: THREE.Group;
    bowlFillFood: THREE.Mesh;
    bowlFillWater: THREE.Mesh;
    toyBall: THREE.Mesh;
}

function lerp(a: number, b: number, t: number): number {
    return a + (b - a) * t;
}

// ============================================================================
// ANATOMICAL SIGN CONVENTION (Three.js right-hand rule around +X, facing +Z):
//   rotation.x < 0  --> bone swings FORWARD (+Z)
//   rotation.x > 0  --> bone swings BACKWARD (-Z)
//
//   FRONT LEG (elbow points BACKWARD, forearm bends FORWARD when crouching/lying!):
//     To lower shoulders/crouch front: hip > 0 (upper arm back), knee < 0 (forearm forward -> stays vertical or flat!)
//     To tuck paw while lifting:       hip < 0 (upper arm forward), knee > 0 (lower paw folds back under elbow)
//
//   HIND LEG (3-segment Z-leg: hip -> stifle/knee -> hock/hasled):
//     Standing rest: hip = -0.28 (thigh forward), knee = +0.68 (tibia back to hock), hock = -0.40 (meta down) [sum = 0]
//     Flat forward along ground (Ligg/Sitt): sum of (bodyPitch + rearPitch + hip + knee + hock) === -PI/2 (-1.57)!
// ============================================================================
const HIND_HIP_REST = -0.28;
const HIND_KNEE_REST = 0.68;
const HIND_HOCK_REST = -0.40;
const FRONT_HIP_REST = 0.14;
const FRONT_KNEE_REST = -0.14;

// Zero-GC scratch outputs for gallop leg evaluation (4 distinct slots: FL, FR, BL, BR)
const _galFL = { hip: 0, knee: 0 };
const _galFR = { hip: 0, knee: 0 };
const _galBL = { hip: 0, knee: 0, hock: 0 };
const _galBR = { hip: 0, knee: 0, hock: 0 };

/**
 * Evaluates one front leg of a high-energy canine rotary gallop (Zero-GC, writes into `out`):
 *   cos(p) = +1 -> Full forward reach (extended suspension)
 *   cos(p) = -1 -> Swept far back under ribcage (gathered suspension)
 */
function sampleGallopFront(p: number, out: { hip: number; knee: number }): { hip: number; knee: number } {
    const ext = Math.cos(p);
    const swingFwd = Math.max(0, Math.sin(p));
    // Wide shoulder sweep (-1.15 forward -> +1.00 back under belly)
    out.hip = -ext * 1.08 + 0.06;
    // Deep elbow bend while lifting/sweeping forward, straight on landing/extension
    out.knee = swingFwd * 1.25 + Math.max(0, -ext) * 0.55 - Math.max(0, ext) * 0.12;
    return out;
}

/**
 * Evaluates one hind leg of a canine rotary gallop with HIGH hip rotation & deep knee bend (Zero-GC):
 *   cos(p) = +1 -> Explosive backward extension (push-off & extended suspension)
 *   cos(p) = -1 -> High hip tuck far forward past front legs + deep knee/hock coil (gathered suspension)
 */
function sampleGallopHind(p: number, out: { hip: number; knee: number; hock: number }): { hip: number; knee: number; hock: number } {
    const ext = Math.cos(p);
    const gather = Math.max(0, -ext);
    const push = Math.max(0, ext);
    // Large hip rotation (-1.58 high forward knee lift -> +1.02 full backward drive!)
    out.hip = -0.28 + ext * 1.30;
    // Deep stifle/knee flexion (+1.95 on gather!) straightening dynamically on push-off
    out.knee = 0.68 + gather * 1.28 - push * 0.52;
    // Hock coils tightly under belly and snaps straight on drive
    out.hock = -0.40 - gather * 0.95 + push * 0.28;
    return out;
}

/**
 * Zero-GC procedural animator for Pixel (Border Collie / Siberian Husky).
 * Sleek athletic rig with articulated waist/spine, real neck, and 3-joint hind legs.
 */
export const PixelAnimator = {
    update(model: THREE.Object3D | null | undefined, mode: PixelAnimMode, timeMs: number, delta: number, hideBowl: boolean = false) {
        if (!model) return;
        const rig: PixelRig | undefined =
            model.userData?.pixelRig ||
            model.children?.[0]?.userData?.pixelRig;
        if (!rig) return;

        const t = timeMs * 0.001;
        const s = Math.min(1, delta * 12);

        // Target pose values (anatomical standing baseline for sleek body)
        let bodyY = 0.43;
        let bodyZ = 0;
        let bodyPitch = 0;
        let bodyRoll = 0;
        let bodyYaw = 0;

        let rearPitch = 0;
        let rearYaw = 0;
        let rearRoll = 0;

        let neckPitch = 0;
        let neckYaw = 0;
        let neckRoll = 0;
        let neckY = 0.06;

        let jawPitch = 0;
        let showTongue = false;
        let earTilt = 0;

        let flHip = FRONT_HIP_REST, flKnee = FRONT_KNEE_REST, flSplay = 0;
        let frHip = FRONT_HIP_REST, frKnee = FRONT_KNEE_REST, frSplay = 0;
        let blHip = HIND_HIP_REST, blKnee = HIND_KNEE_REST, blHock = HIND_HOCK_REST, blSplay = 0;
        let brHip = HIND_HIP_REST, brKnee = HIND_KNEE_REST, brHock = HIND_HOCK_REST, brSplay = 0;

        let tailPitch = 0;
        let tailYaw = Math.sin(t * 4.5) * 0.30;

        // Prop visibility defaults
        rig.bowlGroup.visible = false;
        rig.bowlFillFood.visible = false;
        rig.bowlFillWater.visible = false;
        rig.toyBall.visible = false;
        if (rig.toyBall.parent !== rig.root) {
            rig.root.add(rig.toyBall);
        }

        switch (mode) {
            case 'stand': {
                const breath = Math.sin(t * 2.4) * 0.008;
                bodyY = 0.43 + breath;
                neckYaw = Math.sin(t * 0.85) * 0.18;
                neckPitch = Math.sin(t * 1.4) * 0.05;
                earTilt = Math.sin(t * 3.1) > 0.85 ? -0.18 : 0;
                tailYaw = Math.sin(t * 6.0) * 0.42;
                tailPitch = 0.12;
                break;
            }

            case 'walk': {
                const p = t * 5.2;
                bodyY = 0.43 + Math.abs(Math.sin(p)) * 0.020;
                bodyRoll = Math.sin(p) * 0.035;
                rearYaw = Math.sin(p) * 0.07;

                flHip = FRONT_HIP_REST - Math.sin(p) * 0.38;
                flKnee = FRONT_KNEE_REST + Math.max(0, Math.cos(p)) * 0.42;
                frHip = FRONT_HIP_REST - Math.sin(p + Math.PI) * 0.38;
                frKnee = FRONT_KNEE_REST + Math.max(0, Math.cos(p + Math.PI)) * 0.42;

                const sBR = Math.sin(p + 0.5);
                const liftBR = Math.max(0, Math.cos(p + 0.5));
                brHip = HIND_HIP_REST - sBR * 0.40;
                brKnee = HIND_KNEE_REST + liftBR * 0.45 - Math.max(0, -sBR) * 0.18;
                brHock = HIND_HOCK_REST - liftBR * 0.48 + Math.max(0, -sBR) * 0.20;

                const sBL = Math.sin(p + Math.PI + 0.5);
                const liftBL = Math.max(0, Math.cos(p + Math.PI + 0.5));
                blHip = HIND_HIP_REST - sBL * 0.40;
                blKnee = HIND_KNEE_REST + liftBL * 0.45 - Math.max(0, -sBL) * 0.18;
                blHock = HIND_HOCK_REST - liftBL * 0.48 + Math.max(0, -sBL) * 0.20;

                neckPitch = 0.06 + Math.sin(p * 2) * 0.04;
                tailYaw = Math.sin(p) * 0.35;
                break;
            }

            case 'trot': {
                const p = t * 9.0;
                bodyY = 0.44 + Math.abs(Math.sin(p)) * 0.052;
                bodyPitch = Math.sin(p) * 0.04;
                const s1 = Math.sin(p);
                const s2 = Math.sin(p + Math.PI);
                const l1 = Math.max(0, Math.cos(p));
                const l2 = Math.max(0, Math.cos(p + Math.PI));

                flHip = FRONT_HIP_REST - s1 * 0.60; flKnee = FRONT_KNEE_REST + l1 * 0.65;
                brHip = HIND_HIP_REST - s1 * 0.58; brKnee = HIND_KNEE_REST + l1 * 0.55 - Math.max(0, -s1) * 0.28; brHock = HIND_HOCK_REST - l1 * 0.60 + Math.max(0, -s1) * 0.25;

                frHip = FRONT_HIP_REST - s2 * 0.60; frKnee = FRONT_KNEE_REST + l2 * 0.65;
                blHip = HIND_HIP_REST - s2 * 0.58; blKnee = HIND_KNEE_REST + l2 * 0.55 - Math.max(0, -s2) * 0.28; blHock = HIND_HOCK_REST - l2 * 0.60 + Math.max(0, -s2) * 0.25;

                neckPitch = -0.04 + Math.sin(p * 2) * 0.04;
                showTongue = true;
                jawPitch = 0.16;
                tailPitch = 0.22;
                tailYaw = Math.sin(p * 1.2) * 0.38;
                break;
            }

            case 'gallop': {
                // High-drive rotary gallop with strong spine flex, high hip lift & deep knee bend!
                const p = t * 11.2;
                const fLead = sampleGallopFront(p, _galFL);
                const fTrail = sampleGallopFront(p - 0.36, _galFR);
                const hLead = sampleGallopHind(p - 0.18, _galBL);
                const hTrail = sampleGallopHind(p - 0.54, _galBR);

                const extPhase = Math.cos(p); // +1 = stretched airborne, -1 = coiled gathered
                bodyY = 0.43 + Math.abs(extPhase) * 0.15 + Math.max(0, Math.sin(p)) * 0.05;
                bodyPitch = Math.sin(p) * 0.24;
                // Spine arches strongly upward in gathered coil (extPhase < 0) and flattens on stretch!
                rearPitch = -extPhase * 0.28;
                bodyZ = extPhase * 0.07;

                flHip = fLead.hip; flKnee = fLead.knee;
                frHip = fTrail.hip; frKnee = fTrail.knee;
                blHip = hLead.hip; blKnee = hLead.knee; blHock = hLead.hock;
                brHip = hTrail.hip; brKnee = hTrail.knee; brHock = hTrail.hock;

                neckPitch = -bodyPitch * 0.72 + 0.12;
                earTilt = 0.48;
                showTongue = true;
                jawPitch = 0.28 + Math.max(0, extPhase) * 0.08;
                tailPitch = -0.30 - rearPitch * 0.6;
                tailYaw = Math.sin(p) * 0.14;
                break;
            }

            case 'swim': {
                // Authentic canine dog-paddle ("hundsim"):
                // Chest & snout pitched upward above water, rapid alternating front-paw scooping,
                // opposite-phase hind-leg kicks, gentle buoyant bob & roll, flat rudder tail!
                const p = t * 10.2;
                bodyY = 0.36 + Math.sin(t * 3.6) * 0.032;
                bodyPitch = -0.22 + Math.sin(t * 3.6) * 0.03;
                rearPitch = 0.14;
                bodyRoll = Math.sin(p) * 0.085;

                // Front legs: rapid alternating forward reach & downward/backward scoop
                const sFL = Math.sin(p);
                const cFL = Math.cos(p);
                flHip = -0.45 - sFL * 0.68;
                flKnee = 0.45 + Math.max(0, cFL) * 0.62 - Math.max(0, -sFL) * 0.35;

                const sFR = Math.sin(p + Math.PI);
                const cFR = Math.cos(p + Math.PI);
                frHip = -0.45 - sFR * 0.68;
                frKnee = 0.45 + Math.max(0, cFR) * 0.62 - Math.max(0, -sFR) * 0.35;

                // Hind legs: strong alternating paddle kicks (opposite phase to same-side front leg)
                const sBL = Math.sin(p + Math.PI);
                const cBL = Math.cos(p + Math.PI);
                blHip = -0.05 + sBL * 0.68;
                blKnee = 0.78 + Math.max(0, -sBL) * 0.62 - Math.max(0, sBL) * 0.35;
                blHock = -0.52 - Math.max(0, cBL) * 0.45 + Math.max(0, sBL) * 0.30;

                const sBR = Math.sin(p);
                const cBR = Math.cos(p);
                brHip = -0.05 + sBR * 0.68;
                brKnee = 0.78 + Math.max(0, -sBR) * 0.62 - Math.max(0, sBR) * 0.35;
                brHock = -0.52 - Math.max(0, cBR) * 0.45 + Math.max(0, sBR) * 0.30;

                // Head lifted clear of water, ears slightly back, happy panting tongue
                neckPitch = -0.38 + Math.sin(t * 3.6) * 0.035;
                neckYaw = Math.sin(p * 0.5) * 0.05;
                earTilt = 0.28;
                showTongue = true;
                jawPitch = 0.14;
                // Tail extended flat as a rudder
                tailPitch = -0.26;
                tailYaw = Math.sin(p * 0.5) * 0.28;
                break;
            }

            case 'jump': {
                const cycle = (t % 1.6) / 1.6;
                if (cycle < 0.24) {
                    const u = cycle / 0.24;
                    bodyY = 0.43 - u * 0.15;
                    bodyPitch = -0.22 * u;
                    rearPitch = 0.24 * u;
                    flHip = FRONT_HIP_REST + 0.42 * u; flKnee = FRONT_KNEE_REST - 0.42 * u;
                    frHip = FRONT_HIP_REST + 0.42 * u; frKnee = FRONT_KNEE_REST - 0.42 * u;
                    blHip = HIND_HIP_REST - 0.62 * u; blKnee = HIND_KNEE_REST + 0.95 * u; blHock = HIND_HOCK_REST - 0.80 * u;
                    brHip = HIND_HIP_REST - 0.62 * u; brKnee = HIND_KNEE_REST + 0.95 * u; brHock = HIND_HOCK_REST - 0.80 * u;
                    neckPitch = -0.20 * u;
                } else if (cycle < 0.72) {
                    const u = (cycle - 0.24) / 0.48;
                    const arc = Math.sin(u * Math.PI);
                    bodyY = 0.43 + arc * 0.64;
                    bodyPitch = (u - 0.45) * 0.65;
                    rearPitch = -0.18;
                    flHip = -0.95; flKnee = 0.72;
                    frHip = -0.95; frKnee = 0.72;
                    blHip = 0.90; blKnee = 0.12; blHock = -0.14;
                    brHip = 0.90; brKnee = 0.12; brHock = -0.14;
                    neckPitch = -0.12;
                    earTilt = 0.35;
                    tailPitch = -0.28;
                } else {
                    const u = (cycle - 0.72) / 0.28;
                    const absorb = Math.sin(u * Math.PI);
                    bodyY = 0.43 - absorb * 0.12;
                    bodyPitch = 0.14 * absorb;
                    flHip = FRONT_HIP_REST + 0.35 * absorb; flKnee = FRONT_KNEE_REST - 0.35 * absorb;
                    frHip = FRONT_HIP_REST + 0.35 * absorb; frKnee = FRONT_KNEE_REST - 0.35 * absorb;
                    blHip = HIND_HIP_REST - 0.30 * absorb; blKnee = HIND_KNEE_REST + 0.48 * absorb; blHock = HIND_HOCK_REST - 0.42 * absorb;
                    brHip = HIND_HIP_REST - 0.30 * absorb; brKnee = HIND_KNEE_REST + 0.48 * absorb; brHock = HIND_HOCK_REST - 0.42 * absorb;
                }
                break;
            }

            case 'bark': {
                const cycle = (t * 2.6) % 2.0;
                const pulse = cycle < 0.35 ? Math.sin((cycle / 0.35) * Math.PI)
                    : (cycle > 0.55 && cycle < 0.90 ? Math.sin(((cycle - 0.55) / 0.35) * Math.PI) : 0);
                bodyY = 0.42 + pulse * 0.04;
                bodyZ = pulse * 0.06;
                bodyPitch = -0.08 - pulse * 0.14;
                neckPitch = -0.20 - pulse * 0.22;
                jawPitch = 0.08 + pulse * 0.48;
                showTongue = pulse > 0.25;
                earTilt = -0.25;
                flHip = -0.10 - pulse * 0.12; flKnee = 0.08;
                frHip = -0.10 - pulse * 0.12; frKnee = 0.08;
                blHip = HIND_HIP_REST + 0.12; blKnee = HIND_KNEE_REST + 0.10; blHock = HIND_HOCK_REST - 0.10;
                brHip = HIND_HIP_REST + 0.12; brKnee = HIND_KNEE_REST + 0.10; brHock = HIND_HOCK_REST - 0.10;
                tailPitch = 0.35;
                tailYaw = Math.sin(t * 14.0) * 0.55;
                break;
            }

            case 'sit': {
                // Rump FIRMLY on ground, torso pitched proudly upward, front legs vertical,
                // hind legs folded with hocks on ground and lower legs/paws flat horizontal forward!
                bodyY = 0.255;
                bodyPitch = -0.76;
                rearPitch = -0.10; // Slight natural lower-back tuck onto ground
                neckY = 0.07;
                neckPitch = 0.68;
                neckRoll = Math.sin(t * 1.1) * 0.10;
                neckYaw = Math.sin(t * 0.7) * 0.16;
                // Front legs straight vertical (-0.76 + 0.76 = 0!)
                flHip = 0.76; flKnee = 0.0;
                frHip = 0.76; frKnee = 0.0;
                // Hind legs: sum = -0.76 - 0.10 - 0.38 + 1.98 - 2.31 = -1.57 rad (-90° flat forward!)
                blHip = -0.38; blKnee = 1.98; blHock = -2.31; blSplay = 0.08;
                brHip = -0.38; brKnee = 1.98; brHock = -2.31; brSplay = -0.08;
                tailPitch = -0.68;
                tailYaw = Math.sin(t * 6.5) * 0.42;
                break;
            }

            case 'lie_sphinx': {
                // LIGG: Belly 100% touching ground (bodyY = 0.115), front forearms flat forward (-90°),
                // AND hind lower legs (metatarsus + paws) ALSO lying flat horizontal forward (-90°)!
                bodyY = 0.115 + Math.sin(t * 2.0) * 0.004;
                bodyPitch = 0.0;
                neckY = 0.07;
                neckPitch = -0.06;
                neckYaw = Math.sin(t * 0.9) * 0.28;
                // Front legs: upper arm angles slightly back/down (+0.38) to elbow on floor, forearm bends flat forward (-1.95 => sum -1.57!)
                flHip = 0.38; flKnee = -1.95; flSplay = 0.06;
                frHip = 0.38; frKnee = -1.95; frSplay = -0.06;
                // Hind legs: thigh forward-up (-1.12), tibia drops down to hock on floor (+1.95), lower leg + paw FLAT FORWARD (-2.40 => sum -1.57 = -90°!)
                blHip = -1.12; blKnee = 1.95; blHock = -2.40; blSplay = 0.16;
                brHip = -1.12; brKnee = 1.95; brHock = -2.40; brSplay = -0.16;
                tailPitch = -0.58;
                tailYaw = Math.sin(t * 3.0) * 0.18;
                break;
            }

            case 'curl_up': {
                // VILA: Lying completely FLAT on his side (bodyRoll = 90°), spine gently curved,
                // both hind legs folded to the same side, head resting peacefully on front paws!
                const slowBreath = Math.sin(t * 1.55) * 0.006;
                bodyY = 0.105 + slowBreath;
                bodyPitch = 0.0;
                bodyRoll = 1.52;  // Completely flat on right side (~87°)!
                bodyYaw = 0.15;
                // Rotated / curved spine along the floor!
                rearYaw = 0.42;
                rearPitch = 0.12;
                // Head resting flat & relaxed down onto front paws
                neckY = 0.04;
                neckPitch = 0.58;
                neckYaw = -0.55;
                neckRoll = -0.35;
                earTilt = 0.38;
                // Front paws tucked together forward under head
                flHip = -0.65; flKnee = -0.82; flSplay = -0.22;
                frHip = -0.82; frKnee = -0.68; frSplay = -0.10;
                // Both hind legs folded cleanly toward the SAME side
                blHip = -0.85; blKnee = 1.65; blHock = -1.95; blSplay = -0.26;
                brHip = -1.02; brKnee = 1.75; brHock = -2.05; brSplay = -0.12;
                tailPitch = -0.55;
                tailYaw = 1.15 + Math.sin(t * 1.55) * 0.04;
                break;
            }

            case 'track': {
                // SPÅRA & LETA: Torso stays level so hind legs NEVER float!
                // Front shoulders dip via anatomically correct elbow bend (hip > 0 back, knee < 0 forward)
                // while the articulated neck reaches nose cleanly down to ground level!
                const p = t * 4.4;
                bodyY = 0.39 + Math.abs(Math.sin(p)) * 0.014;
                bodyPitch = 0.08;  // Subtle natural slope — hind paws stay 100% planted on ground!
                rearPitch = -0.08; // Keeps hindquarters completely level at ground height!
                neckY = 0.04;
                neckPitch = 1.08 + Math.sin(t * 6.5) * 0.06; // Nose right down on ground!
                neckYaw = Math.sin(t * 2.2) * 0.42;
                earTilt = 0.24;

                // Front legs: hip angles back (+0.52) & elbow bends FORWARD (-0.58) to lower chest smoothly while stepping!
                const sFL = Math.sin(p);
                const sFR = Math.sin(p + Math.PI);
                flHip = 0.52 - sFL * 0.30; flKnee = -0.58 + Math.max(0, Math.cos(p)) * 0.32;
                frHip = 0.52 - sFR * 0.30; frKnee = -0.58 + Math.max(0, Math.cos(p + Math.PI)) * 0.32;

                // Hind legs firmly on ground level with natural 3-joint hock stride
                const sBL = Math.sin(p + Math.PI + 0.4);
                const lBL = Math.max(0, Math.cos(p + Math.PI + 0.4));
                const sBR = Math.sin(p + 0.4);
                const lBR = Math.max(0, Math.cos(p + 0.4));
                blHip = HIND_HIP_REST - 0.12 - sBL * 0.34; blKnee = HIND_KNEE_REST + 0.16 + lBL * 0.34; blHock = HIND_HOCK_REST - 0.14 - lBL * 0.36;
                brHip = HIND_HIP_REST - 0.12 - sBR * 0.34; brKnee = HIND_KNEE_REST + 0.16 + lBR * 0.34; brHock = HIND_HOCK_REST - 0.14 - lBR * 0.36;

                tailPitch = 0.08;
                tailYaw = Math.sin(t * 4.5) * 0.25;
                break;
            }

            case 'eat': {
                // ÄTA: Hind legs firmly planted on ground, front elbows bent anatomically (hip > 0, knee < 0), neck dipped into food!
                rig.bowlGroup.visible = !hideBowl;
                rig.bowlFillFood.visible = !hideBowl;
                const chew = Math.abs(Math.sin(t * 9.5));
                bodyY = 0.39;
                bodyPitch = 0.08;
                rearPitch = -0.08;
                neckY = 0.04;
                neckPitch = 1.06 + Math.sin(t * 3.8) * 0.08;
                jawPitch = 0.05 + chew * 0.34;
                flHip = 0.50; flKnee = -0.58;
                frHip = 0.50; frKnee = -0.58;
                blHip = HIND_HIP_REST - 0.10; blKnee = HIND_KNEE_REST + 0.14; blHock = HIND_HOCK_REST - 0.10;
                brHip = HIND_HIP_REST - 0.10; brKnee = HIND_KNEE_REST + 0.14; brHock = HIND_HOCK_REST - 0.10;
                tailPitch = 0.20;
                tailYaw = Math.sin(t * 8.5) * 0.50;
                break;
            }

            case 'drink': {
                // DRICKA: Hind legs planted, front elbows bent naturally, neck down to water bowl, lapping tongue!
                rig.bowlGroup.visible = true;
                rig.bowlFillWater.visible = true;
                const lap = Math.abs(Math.sin(t * 14.0));
                bodyY = 0.39;
                bodyPitch = 0.08;
                rearPitch = -0.08;
                neckY = 0.04;
                neckPitch = 1.12 + lap * 0.05;
                jawPitch = 0.12 + lap * 0.26;
                showTongue = true;
                flHip = 0.52; flKnee = -0.60;
                frHip = 0.52; frKnee = -0.60;
                blHip = HIND_HIP_REST - 0.10; blKnee = HIND_KNEE_REST + 0.14; blHock = HIND_HOCK_REST - 0.10;
                brHip = HIND_HIP_REST - 0.10; brKnee = HIND_KNEE_REST + 0.14; brHock = HIND_HOCK_REST - 0.10;
                tailYaw = Math.sin(t * 5.5) * 0.30;
                break;
            }

            case 'bite_enemy': {
                const cycle = (t % 2.4) / 2.4;
                if (cycle < 0.35) {
                    const p = t * 12.5;
                    const fL = sampleGallopFront(p, _galFL);
                    const fR = sampleGallopFront(p - 0.35, _galFR);
                    const hL = sampleGallopHind(p - 0.15, _galBL);
                    const hR = sampleGallopHind(p - 0.50, _galBR);
                    bodyY = 0.43 + Math.abs(Math.cos(p)) * 0.14;
                    bodyPitch = Math.sin(p) * 0.22;
                    rearPitch = -Math.cos(p) * 0.25;
                    flHip = fL.hip; flKnee = fL.knee;
                    frHip = fR.hip; frKnee = fR.knee;
                    blHip = hL.hip; blKnee = hL.knee; blHock = hL.hock;
                    brHip = hR.hip; brKnee = hR.knee; brHock = hR.hock;
                    jawPitch = 0.48;
                    earTilt = 0.42;
                } else if (cycle < 0.50) {
                    const u = (cycle - 0.35) / 0.15;
                    const arc = Math.sin(u * Math.PI);
                    bodyY = 0.46 + arc * 0.45;
                    bodyZ = arc * 0.35;
                    bodyPitch = -0.28;
                    flHip = -0.95; flKnee = 0.45;
                    frHip = -0.95; frKnee = 0.45;
                    blHip = 0.85; blKnee = 0.10; blHock = -0.12;
                    brHip = 0.85; brKnee = 0.10; brHock = -0.12;
                    jawPitch = 0.55 * (1 - u);
                    earTilt = 0.45;
                } else {
                    const shake = Math.sin(t * 28.0);
                    bodyY = 0.37;
                    bodyZ = 0.22 - Math.abs(shake) * 0.08;
                    bodyPitch = 0.12;
                    neckYaw = shake * 0.52;
                    neckRoll = shake * 0.35;
                    jawPitch = 0.12;
                    earTilt = 0.48;
                    flHip = 0.45; flKnee = -0.52;
                    frHip = 0.45; frKnee = -0.52;
                    blHip = HIND_HIP_REST + 0.35; blKnee = HIND_KNEE_REST - 0.20; blHock = HIND_HOCK_REST + 0.15;
                    brHip = HIND_HIP_REST + 0.35; brKnee = HIND_KNEE_REST - 0.20; brHock = HIND_HOCK_REST + 0.15;
                    tailPitch = 0.25;
                    tailYaw = shake * 0.45;
                }
                break;
            }

            case 'fetch_ball': {
                rig.toyBall.visible = true;
                const cycle = (t % 3.2) / 3.2;
                if (cycle < 0.45) {
                    const u = cycle / 0.45;
                    const p = t * 11.2;
                    const ballDist = 1.25 * (1.0 - u) + 0.48;
                    const bounce = Math.abs(Math.sin(u * Math.PI * 3.0)) * 0.42 * (1.0 - u * 0.6);
                    rig.toyBall.position.set(0, 0.08 + bounce, ballDist);

                    const fL = sampleGallopFront(p, _galFL);
                    const fR = sampleGallopFront(p - 0.35, _galFR);
                    const hL = sampleGallopHind(p - 0.18, _galBL);
                    const hR = sampleGallopHind(p - 0.52, _galBR);
                    bodyY = 0.43 + Math.abs(Math.cos(p)) * 0.14;
                    bodyPitch = Math.sin(p) * 0.22;
                    rearPitch = -Math.cos(p) * 0.24;
                    flHip = fL.hip; flKnee = fL.knee;
                    frHip = fR.hip; frKnee = fR.knee;
                    blHip = hL.hip; blKnee = hL.knee; blHock = hL.hock;
                    brHip = hR.hip; brKnee = hR.knee; brHock = hR.hock;
                    neckPitch = 0.12;
                    jawPitch = 0.40;
                    tailYaw = Math.sin(p) * 0.4;
                } else if (cycle < 0.58) {
                    const u = (cycle - 0.45) / 0.13;
                    rig.toyBall.position.set(0, 0.08 + u * 0.18, 0.48 - u * 0.10);
                    bodyY = 0.38;
                    bodyPitch = 0.08;
                    rearPitch = -0.08;
                    neckPitch = 1.02 * (1 - u * 0.4);
                    jawPitch = 0.45 * (1 - u * 0.55);
                    flHip = 0.48; flKnee = -0.55;
                    frHip = 0.48; frKnee = -0.55;
                } else {
                    if (rig.toyBall.parent !== rig.mouthAttach) {
                        rig.mouthAttach.add(rig.toyBall);
                        rig.toyBall.position.set(0, 0, 0);
                    }
                    const p = t * 9.5;
                    const s1 = Math.sin(p);
                    const s2 = Math.sin(p + Math.PI);
                    const l1 = Math.max(0, Math.cos(p));
                    const l2 = Math.max(0, Math.cos(p + Math.PI));
                    bodyY = 0.45 + Math.abs(Math.sin(p)) * 0.06;
                    flHip = FRONT_HIP_REST - s1 * 0.62; flKnee = FRONT_KNEE_REST + l1 * 0.68;
                    brHip = HIND_HIP_REST - s1 * 0.55; brKnee = HIND_KNEE_REST + l1 * 0.48; brHock = HIND_HOCK_REST - l1 * 0.52;
                    frHip = FRONT_HIP_REST - s2 * 0.62; frKnee = FRONT_KNEE_REST + l2 * 0.68;
                    blHip = HIND_HIP_REST - s2 * 0.55; blKnee = HIND_KNEE_REST + l2 * 0.48; blHock = HIND_HOCK_REST - l2 * 0.52;
                    neckPitch = -0.14;
                    jawPitch = 0.24;
                    tailPitch = 0.42;
                    tailYaw = Math.sin(t * 12.0) * 0.65;
                }
                break;
            }
        }

        // Smoothly apply pose to articulated hierarchy (Zero-GC)
        rig.bodyPivot.position.y = lerp(rig.bodyPivot.position.y, bodyY, s);
        rig.bodyPivot.position.z = lerp(rig.bodyPivot.position.z, bodyZ, s);
        rig.bodyPivot.rotation.x = lerp(rig.bodyPivot.rotation.x, bodyPitch, s);
        rig.bodyPivot.rotation.z = lerp(rig.bodyPivot.rotation.z, bodyRoll, s);
        rig.bodyPivot.rotation.y = lerp(rig.bodyPivot.rotation.y, bodyYaw, s);

        if (rig.rearPivot) {
            rig.rearPivot.rotation.x = lerp(rig.rearPivot.rotation.x, rearPitch, s);
            rig.rearPivot.rotation.y = lerp(rig.rearPivot.rotation.y, rearYaw, s);
            rig.rearPivot.rotation.z = lerp(rig.rearPivot.rotation.z, rearRoll, s);
        }

        rig.neckPivot.position.y = lerp(rig.neckPivot.position.y, neckY, s);
        rig.neckPivot.rotation.x = lerp(rig.neckPivot.rotation.x, neckPitch, s);
        rig.neckPivot.rotation.y = lerp(rig.neckPivot.rotation.y, neckYaw, s);
        rig.neckPivot.rotation.z = lerp(rig.neckPivot.rotation.z, neckRoll, s);

        rig.jawPivot.rotation.x = lerp(rig.jawPivot.rotation.x, jawPitch, s);
        rig.tongue.visible = showTongue;

        rig.earL.rotation.x = lerp(rig.earL.rotation.x, earTilt, s);
        rig.earR.rotation.x = lerp(rig.earR.rotation.x, earTilt, s);

        rig.legFL.hip.rotation.x = lerp(rig.legFL.hip.rotation.x, flHip, s);
        rig.legFL.hip.rotation.z = lerp(rig.legFL.hip.rotation.z, flSplay, s);
        rig.legFL.knee.rotation.x = lerp(rig.legFL.knee.rotation.x, flKnee, s);

        rig.legFR.hip.rotation.x = lerp(rig.legFR.hip.rotation.x, frHip, s);
        rig.legFR.hip.rotation.z = lerp(rig.legFR.hip.rotation.z, frSplay, s);
        rig.legFR.knee.rotation.x = lerp(rig.legFR.knee.rotation.x, frKnee, s);

        rig.legBL.hip.rotation.x = lerp(rig.legBL.hip.rotation.x, blHip, s);
        rig.legBL.hip.rotation.z = lerp(rig.legBL.hip.rotation.z, blSplay, s);
        rig.legBL.knee.rotation.x = lerp(rig.legBL.knee.rotation.x, blKnee, s);
        if (rig.legBL.hock) rig.legBL.hock.rotation.x = lerp(rig.legBL.hock.rotation.x, blHock, s);

        rig.legBR.hip.rotation.x = lerp(rig.legBR.hip.rotation.x, brHip, s);
        rig.legBR.hip.rotation.z = lerp(rig.legBR.hip.rotation.z, brSplay, s);
        rig.legBR.knee.rotation.x = lerp(rig.legBR.knee.rotation.x, brKnee, s);
        if (rig.legBR.hock) rig.legBR.hock.rotation.x = lerp(rig.legBR.hock.rotation.x, brHock, s);

        rig.tailPivot.rotation.x = lerp(rig.tailPivot.rotation.x, tailPitch, s);
        rig.tailPivot.rotation.y = lerp(rig.tailPivot.rotation.y, tailYaw, s);
    }
};
