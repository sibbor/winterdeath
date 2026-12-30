import * as THREE from 'three';

export type PixelAnimMode =
    | 'stand'
    | 'walk'
    | 'trot'
    | 'gallop'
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
    { id: 'jump',       labelSv: 'Hopp',            labelEn: 'Jump' },
    { id: 'bark',       labelSv: 'Skall',           labelEn: 'Bark' },
    { id: 'sit',        labelSv: 'Sitt',            labelEn: 'Sit' },
    { id: 'lie_sphinx', labelSv: 'Ligg (Sfinx)',    labelEn: 'Lie (Sphinx)' },
    { id: 'curl_up',    labelSv: 'Lägg dig',        labelEn: 'Curl Up' },
    { id: 'track',      labelSv: 'Spåra & Leta',    labelEn: 'Track & Sniff' },
    { id: 'eat',        labelSv: 'Äta / Tugga',     labelEn: 'Eat / Chew' },
    { id: 'drink',      labelSv: 'Dricka',          labelEn: 'Drink' },
    { id: 'bite_enemy', labelSv: 'Jaga & Bita',     labelEn: 'Chase & Bite' },
    { id: 'fetch_ball', labelSv: 'Jaga Boll',       labelEn: 'Fetch Ball' }
];

interface PixelLegRig {
    hip: THREE.Group;
    knee: THREE.Group;
}

export interface PixelRig {
    root: THREE.Group;
    bodyPivot: THREE.Group;
    neckPivot: THREE.Group;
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

/**
 * Zero-GC procedural animator for Pixel (Border Collie / Siberian Husky).
 * Works identically in Camp, Gameplay, and Model Viewer.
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

        // Target pose values (neutral standing baseline)
        let bodyY = 0.44;
        let bodyZ = 0;
        let bodyPitch = 0;
        let bodyRoll = 0;
        let bodyYaw = 0;

        let neckPitch = 0;
        let neckYaw = 0;
        let neckRoll = 0;
        let neckY = 0.16;

        let jawPitch = 0;
        let showTongue = false;
        let earTilt = 0;

        let flHip = 0, flKnee = 0;
        let frHip = 0, frKnee = 0;
        let blHip = 0, blKnee = 0;
        let brHip = 0, brKnee = 0;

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
                const breath = Math.sin(t * 2.4) * 0.012;
                bodyY = 0.44 + breath;
                neckYaw = Math.sin(t * 0.85) * 0.18;
                neckPitch = Math.sin(t * 1.4) * 0.05;
                earTilt = Math.sin(t * 3.1) > 0.85 ? -0.18 : 0;
                tailYaw = Math.sin(t * 6.0) * 0.42;
                tailPitch = 0.12;
                break;
            }

            case 'walk': {
                const p = t * 5.2;
                bodyY = 0.44 + Math.abs(Math.sin(p)) * 0.028;
                bodyRoll = Math.sin(p) * 0.04;
                flHip = Math.sin(p) * 0.42;
                flKnee = Math.max(0, -Math.cos(p)) * 0.45;
                brHip = Math.sin(p + 0.4) * 0.42;
                brKnee = Math.max(0, -Math.cos(p + 0.4)) * 0.40;
                frHip = Math.sin(p + Math.PI) * 0.42;
                frKnee = Math.max(0, -Math.cos(p + Math.PI)) * 0.45;
                blHip = Math.sin(p + Math.PI + 0.4) * 0.42;
                blKnee = Math.max(0, -Math.cos(p + Math.PI + 0.4)) * 0.40;
                neckPitch = 0.08 + Math.sin(p * 2) * 0.04;
                tailYaw = Math.sin(p) * 0.35;
                break;
            }

            case 'trot': {
                const p = t * 9.2;
                bodyY = 0.45 + Math.abs(Math.sin(p)) * 0.065;
                bodyPitch = Math.sin(p) * 0.05;
                // Crisp diagonal two-beat trot
                const s1 = Math.sin(p);
                const s2 = Math.sin(p + Math.PI);
                flHip = s1 * 0.62; flKnee = Math.max(0, -Math.cos(p)) * 0.65;
                brHip = s1 * 0.62; brKnee = Math.max(0, -Math.cos(p)) * 0.60;
                frHip = s2 * 0.62; frKnee = Math.max(0, -Math.cos(p + Math.PI)) * 0.65;
                blHip = s2 * 0.62; blKnee = Math.max(0, -Math.cos(p + Math.PI)) * 0.60;
                neckPitch = -0.05 + Math.sin(p * 2) * 0.04;
                showTongue = true;
                jawPitch = 0.16;
                tailPitch = 0.25;
                tailYaw = Math.sin(p * 1.2) * 0.38;
                break;
            }

            case 'gallop': {
                const p = t * 13.5;
                const phase = Math.sin(p);
                const phaseBack = Math.sin(p - 0.9);
                bodyY = 0.48 + Math.max(0, Math.sin(p - 0.4)) * 0.16;
                bodyPitch = -Math.cos(p) * 0.24;
                // Front pair drives forward together, hind pair drives back together
                flHip = phase * 0.95; flKnee = Math.max(0, -Math.cos(p)) * 0.85;
                frHip = Math.sin(p + 0.25) * 0.95; frKnee = Math.max(0, -Math.cos(p + 0.25)) * 0.85;
                blHip = -phaseBack * 0.98; blKnee = Math.max(0, Math.cos(p - 0.9)) * 0.78;
                brHip = -Math.sin(p - 0.65) * 0.98; brKnee = Math.max(0, Math.cos(p - 0.65)) * 0.78;
                neckPitch = 0.18 + Math.cos(p) * 0.14;
                earTilt = 0.38; // Ears swept back in full sprint
                showTongue = true;
                jawPitch = 0.24;
                tailPitch = -0.25;
                tailYaw = Math.sin(p) * 0.22;
                break;
            }

            case 'jump': {
                // 1.6s cyclic leap: crouch wind-up -> explosive arc -> landing
                const cycle = (t % 1.6) / 1.6;
                if (cycle < 0.22) {
                    const u = cycle / 0.22;
                    bodyY = 0.44 - u * 0.14;
                    bodyPitch = -0.22 * u;
                    flHip = -0.45 * u; flKnee = 0.95 * u;
                    frHip = -0.45 * u; frKnee = 0.95 * u;
                    blHip = -0.65 * u; blKnee = 1.15 * u;
                    brHip = -0.65 * u; brKnee = 1.15 * u;
                    neckPitch = -0.25 * u;
                } else if (cycle < 0.72) {
                    const u = (cycle - 0.22) / 0.50;
                    const arc = Math.sin(u * Math.PI);
                    bodyY = 0.44 + arc * 0.62;
                    bodyPitch = (0.5 - u) * 0.68;
                    // Front paws tucked & reaching, hind legs kicked back
                    flHip = 0.85; flKnee = 0.55;
                    frHip = 0.85; frKnee = 0.55;
                    blHip = -0.95; blKnee = 0.25;
                    brHip = -0.95; brKnee = 0.25;
                    neckPitch = -0.15;
                    earTilt = 0.35;
                    tailPitch = -0.3;
                } else {
                    const u = (cycle - 0.72) / 0.28;
                    const absorb = Math.sin(u * Math.PI);
                    bodyY = 0.44 - absorb * 0.11;
                    bodyPitch = 0.15 * absorb;
                    flHip = 0.25 * absorb; flKnee = 0.55 * absorb;
                    frHip = 0.25 * absorb; frKnee = 0.55 * absorb;
                    blHip = -0.25 * absorb; blKnee = 0.45 * absorb;
                    brHip = -0.25 * absorb; brKnee = 0.45 * absorb;
                }
                break;
            }

            case 'bark': {
                // Energetic rhythmic double-bark ("VOFF! VOFF!")
                const cycle = (t * 2.6) % 2.0;
                const pulse = cycle < 0.35 ? Math.sin((cycle / 0.35) * Math.PI)
                    : (cycle > 0.55 && cycle < 0.90 ? Math.sin(((cycle - 0.55) / 0.35) * Math.PI) : 0);
                bodyY = 0.43 + pulse * 0.04;
                bodyZ = pulse * 0.06;
                bodyPitch = -0.08 - pulse * 0.14;
                neckPitch = -0.22 - pulse * 0.22;
                jawPitch = 0.08 + pulse * 0.48;
                showTongue = pulse > 0.25;
                earTilt = -0.25;
                flHip = 0.22 + pulse * 0.15;
                frHip = 0.22 + pulse * 0.15;
                blHip = -0.18;
                brHip = -0.18;
                tailPitch = 0.35;
                tailYaw = Math.sin(t * 14.0) * 0.55;
                break;
            }

            case 'sit': {
                // Proud sitting pose — hindquarters on ground, chest upright, head curious
                bodyY = 0.32;
                bodyPitch = -0.58;
                neckPitch = 0.48;
                neckRoll = Math.sin(t * 1.1) * 0.14; // Cute curious head tilt!
                neckYaw = Math.sin(t * 0.7) * 0.15;
                flHip = 0.55; flKnee = 0.04;
                frHip = 0.55; frKnee = 0.04;
                blHip = 1.48; blKnee = -1.15;
                brHip = 1.48; brKnee = -1.15;
                tailPitch = -0.55;
                tailYaw = Math.sin(t * 6.5) * 0.48;
                break;
            }

            case 'lie_sphinx': {
                // Sphinx pose — belly on snow, front paws stretched forward, head alert!
                bodyY = 0.18 + Math.sin(t * 2.0) * 0.008;
                bodyPitch = 0.04;
                neckY = 0.18;
                neckPitch = -0.14;
                neckYaw = Math.sin(t * 0.9) * 0.28;
                flHip = 1.42; flKnee = -0.08;
                frHip = 1.42; frKnee = -0.08;
                blHip = -1.35; blKnee = 0.85;
                brHip = -1.35; brKnee = 0.85;
                tailPitch = -0.45;
                tailYaw = Math.sin(t * 3.0) * 0.25;
                break;
            }

            case 'curl_up': {
                // Relaxed curled-up sleeping pose (used in Camp by the fire & Model Viewer!)
                const slowBreath = Math.sin(t * 1.65) * 0.012;
                bodyY = 0.16 + slowBreath;
                bodyRoll = 0.42;
                bodyYaw = 0.35;
                neckY = 0.08;
                neckPitch = 0.34;
                neckYaw = -1.18; // Head tucked cozily toward paws/tail!
                neckRoll = -0.25;
                earTilt = 0.35;
                flHip = 1.25; flKnee = 0.75;
                frHip = 1.05; frKnee = 0.95;
                blHip = 1.35; blKnee = -0.95;
                brHip = 1.15; brKnee = -0.85;
                tailPitch = -0.52;
                tailYaw = 1.15 + Math.sin(t * 1.65) * 0.05; // Tail curled snugly around body
                break;
            }

            case 'track': {
                // Nose to the snow, sweeping left-right sniffing with slow purposeful steps!
                const p = t * 4.4;
                bodyY = 0.41 + Math.abs(Math.sin(p)) * 0.02;
                bodyPitch = 0.26;
                neckY = 0.08;
                neckPitch = 0.78 + Math.sin(t * 7.5) * 0.08;
                neckYaw = Math.sin(t * 2.4) * 0.48;
                earTilt = 0.28;
                flHip = Math.sin(p) * 0.34 - 0.18; flKnee = Math.max(0, -Math.cos(p)) * 0.35;
                frHip = Math.sin(p + Math.PI) * 0.34 - 0.18; frKnee = Math.max(0, -Math.cos(p + Math.PI)) * 0.35;
                blHip = Math.sin(p + Math.PI) * 0.34; blKnee = Math.max(0, -Math.cos(p + Math.PI)) * 0.32;
                brHip = Math.sin(p) * 0.34; brKnee = Math.max(0, -Math.cos(p)) * 0.32;
                tailPitch = 0.38;
                tailYaw = Math.sin(t * 5.0) * 0.28;
                break;
            }

            case 'eat': {
                // Head dipped down to eat (shows bowl in Model Viewer, eats off the ground in Camp when hideBowl=true!)
                rig.bowlGroup.visible = !hideBowl;
                rig.bowlFillFood.visible = !hideBowl;
                const chew = Math.abs(Math.sin(t * 9.5));
                bodyY = 0.41;
                bodyPitch = 0.28;
                neckY = 0.08;
                neckPitch = 0.82 + Math.sin(t * 3.8) * 0.09;
                jawPitch = 0.05 + chew * 0.34;
                flHip = -0.18; frHip = -0.18;
                tailPitch = 0.24;
                tailYaw = Math.sin(t * 8.5) * 0.52;
                break;
            }

            case 'drink': {
                // Head lowered to water bowl, fast rhythmic lapping with pink tongue!
                rig.bowlGroup.visible = true;
                rig.bowlFillWater.visible = true;
                const lap = Math.abs(Math.sin(t * 14.0));
                bodyY = 0.41;
                bodyPitch = 0.30;
                neckY = 0.07;
                neckPitch = 0.88 + lap * 0.06;
                jawPitch = 0.12 + lap * 0.26;
                showTongue = true;
                flHip = -0.20; frHip = -0.20;
                tailYaw = Math.sin(t * 5.5) * 0.32;
                break;
            }

            case 'bite_enemy': {
                // Sprint -> leap lunge -> clamp jaws onto enemy & shake head vigorously!
                const cycle = (t % 2.4) / 2.4;
                if (cycle < 0.35) {
                    // Rapid lunge sprint
                    const p = t * 15.0;
                    bodyY = 0.45 + Math.abs(Math.sin(p)) * 0.10;
                    bodyPitch = -Math.cos(p) * 0.20;
                    flHip = Math.sin(p) * 0.90; frHip = Math.sin(p + 0.3) * 0.90;
                    blHip = -Math.sin(p - 0.7) * 0.90; brHip = -Math.sin(p - 0.5) * 0.90;
                    jawPitch = 0.48;
                    earTilt = 0.42;
                } else if (cycle < 0.50) {
                    // Airborne bite lunge forward
                    const u = (cycle - 0.35) / 0.15;
                    const arc = Math.sin(u * Math.PI);
                    bodyY = 0.48 + arc * 0.45;
                    bodyZ = arc * 0.35;
                    bodyPitch = -0.28;
                    flHip = 0.95; frHip = 0.95;
                    blHip = -0.95; brHip = -0.95;
                    jawPitch = 0.55 * (1 - u); // Snaps shut at end of lunge!
                    earTilt = 0.45;
                } else {
                    // Latched on & tugging / shaking head violently left-right!
                    const shake = Math.sin(t * 28.0);
                    bodyY = 0.38;
                    bodyZ = 0.22 - Math.abs(shake) * 0.08;
                    bodyPitch = 0.16;
                    neckYaw = shake * 0.52;
                    neckRoll = shake * 0.35;
                    jawPitch = 0.12; // Clamped tight
                    earTilt = 0.48;
                    flHip = 0.45; flKnee = 0.35;
                    frHip = 0.45; frKnee = 0.35;
                    blHip = -0.55; brHip = -0.55;
                    tailPitch = 0.25;
                    tailYaw = shake * 0.45;
                }
                break;
            }

            case 'fetch_ball': {
                // Chase bouncing yellow ball -> grab it in jaws -> prance proudly!
                rig.toyBall.visible = true;
                const cycle = (t % 3.2) / 3.2;
                if (cycle < 0.45) {
                    // Chasing bouncing ball ahead of Pixel
                    const u = cycle / 0.45;
                    const p = t * 13.0;
                    const ballDist = 1.25 * (1.0 - u) + 0.48;
                    const bounce = Math.abs(Math.sin(u * Math.PI * 3.0)) * 0.42 * (1.0 - u * 0.6);
                    rig.toyBall.position.set(0, 0.08 + bounce, ballDist);

                    bodyY = 0.47 + Math.max(0, Math.sin(p)) * 0.12;
                    bodyPitch = -Math.cos(p) * 0.20;
                    flHip = Math.sin(p) * 0.85; frHip = Math.sin(p + 0.25) * 0.85;
                    blHip = -Math.sin(p - 0.8) * 0.85; brHip = -Math.sin(p - 0.6) * 0.85;
                    neckPitch = 0.15;
                    jawPitch = 0.40;
                    tailYaw = Math.sin(p) * 0.5;
                } else if (cycle < 0.58) {
                    // Dip & grab the ball!
                    const u = (cycle - 0.45) / 0.13;
                    rig.toyBall.position.set(0, 0.08 + u * 0.18, 0.48 - u * 0.10);
                    bodyY = 0.36;
                    bodyPitch = 0.34;
                    neckPitch = 0.72 * (1 - u * 0.4);
                    jawPitch = 0.45 * (1 - u * 0.55);
                    flHip = 0.35; frHip = 0.35;
                } else {
                    // Ball gripped in Pixel's jaws — happy prancing trot!
                    if (rig.toyBall.parent !== rig.mouthAttach) {
                        rig.mouthAttach.add(rig.toyBall);
                        rig.toyBall.position.set(0, 0, 0);
                    }
                    const p = t * 9.5;
                    bodyY = 0.46 + Math.abs(Math.sin(p)) * 0.07;
                    flHip = Math.sin(p) * 0.65; flKnee = Math.max(0, -Math.cos(p)) * 0.70;
                    brHip = Math.sin(p) * 0.65; brKnee = Math.max(0, -Math.cos(p)) * 0.65;
                    frHip = Math.sin(p + Math.PI) * 0.65; frKnee = Math.max(0, -Math.cos(p + Math.PI)) * 0.70;
                    blHip = Math.sin(p + Math.PI) * 0.65; blKnee = Math.max(0, -Math.cos(p + Math.PI)) * 0.65;
                    neckPitch = -0.18;
                    jawPitch = 0.24; // Holding ball cleanly in jaws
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

        rig.neckPivot.position.y = lerp(rig.neckPivot.position.y, neckY, s);
        rig.neckPivot.rotation.x = lerp(rig.neckPivot.rotation.x, neckPitch, s);
        rig.neckPivot.rotation.y = lerp(rig.neckPivot.rotation.y, neckYaw, s);
        rig.neckPivot.rotation.z = lerp(rig.neckPivot.rotation.z, neckRoll, s);

        rig.jawPivot.rotation.x = lerp(rig.jawPivot.rotation.x, jawPitch, s);
        rig.tongue.visible = showTongue;

        rig.earL.rotation.x = lerp(rig.earL.rotation.x, earTilt, s);
        rig.earR.rotation.x = lerp(rig.earR.rotation.x, earTilt, s);

        rig.legFL.hip.rotation.x = lerp(rig.legFL.hip.rotation.x, flHip, s);
        rig.legFL.knee.rotation.x = lerp(rig.legFL.knee.rotation.x, flKnee, s);
        rig.legFR.hip.rotation.x = lerp(rig.legFR.hip.rotation.x, frHip, s);
        rig.legFR.knee.rotation.x = lerp(rig.legFR.knee.rotation.x, frKnee, s);
        rig.legBL.hip.rotation.x = lerp(rig.legBL.hip.rotation.x, blHip, s);
        rig.legBL.knee.rotation.x = lerp(rig.legBL.knee.rotation.x, blKnee, s);
        rig.legBR.hip.rotation.x = lerp(rig.legBR.hip.rotation.x, brHip, s);
        rig.legBR.knee.rotation.x = lerp(rig.legBR.knee.rotation.x, brKnee, s);

        rig.tailPivot.rotation.x = lerp(rig.tailPivot.rotation.x, tailPitch, s);
        rig.tailPivot.rotation.y = lerp(rig.tailPivot.rotation.y, tailYaw, s);
    }
};
