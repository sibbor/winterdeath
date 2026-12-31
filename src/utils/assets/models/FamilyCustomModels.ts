import * as THREE from 'three';
import { FamilyMemberID } from '../../../content/constants';
import type {
    CharacterRig,
    CharacterStyle,
    CharacterMaterials,
    CharacterModelHelpers,
    CustomBuildHooks,
} from './CharacterModels';

// --- MODULE-LEVEL CACHED FACETED GEOMETRIES & TEXTURES (Zero-GC reuse) ---

const customTexCache = new Map<string, THREE.CanvasTexture>();

function makeFacetedGeo(geo: THREE.BufferGeometry): THREE.BufferGeometry {
    const out = geo.index ? geo.toNonIndexed() : geo;
    out.computeVertexNormals();
    out.userData.isSharedAsset = true;
    return out;
}

/**
 * Sculpted faceted low-poly head tailored to Esmeralda, Loke, or Jordan
 * matching docs/{Esmeralda,Loke,Jordan}.jpeg front & side turnaround silhouettes.
 */
function createCustomHeadGeo(kind: 'esmeralda' | 'loke' | 'jordan'): THREE.BufferGeometry {
    const isChild = kind === 'jordan';
    const r = isChild ? 0.345 : 0.270;
    const geo = new THREE.SphereGeometry(r, 14, 11);
    const pos = geo.attributes.position;
    const uvs = new Float32Array(pos.count * 2);

    const xScale = kind === 'jordan' ? 0.99 : (kind === 'loke' ? 0.90 : 0.85);
    const yScale = isChild ? 0.98 : (kind === 'loke' ? 1.07 : 1.06);
    const jawTaperX = kind === 'jordan' ? 0.14 : (kind === 'loke' ? 0.26 : 0.40);

    for (let i = 0; i < pos.count; i++) {
        let x = pos.getX(i);
        let y = pos.getY(i);
        let z = pos.getZ(i);

        const ny = y / r;
        const nx = x / r;
        const nz = z / r;

        y *= yScale;
        x *= xScale;

        // Taper jaw & chin cleanly below eye line
        if (ny < -0.1) {
            const jawT = Math.min(1, (-0.1 - ny) / 0.9);
            x *= 1.0 - jawT * jawTaperX;
            if (nz < 0) z *= 1.0 - jawT * 0.34;
            else z *= 1.0 - jawT * (isChild ? 0.10 : 0.15);

            // Defined teenage chin on Loke & Esmeralda
            if (!isChild && nz > 0.25 && ny < -0.58) {
                z += (kind === 'loke' ? 0.025 : 0.020) * jawT;
            }
        }

        // Subtle sculpted brow ridge
        if (nz > 0.55 && ny > 0.16 && ny < 0.36 && Math.abs(nx) < 0.68) {
            const browW = Math.sin(((ny - 0.16) / 0.20) * Math.PI);
            z += browW * (kind === 'loke' ? 0.014 : 0.006);
        }

        // Soft chubby toddler cheeks on Jordan; gentle cheekbones on Esmeralda
        if (isChild && nz > 0.28 && ny > -0.48 && ny < 0.0 && Math.abs(nx) > 0.26 && Math.abs(nx) < 0.84) {
            z += 0.018;
            x *= 1.035;
        } else if (kind === 'esmeralda' && nz > 0.35 && ny > -0.25 && ny < 0.05 && Math.abs(nx) > 0.32 && Math.abs(nx) < 0.72) {
            z += 0.008;
        }

        // Full back cranium
        if (nz < -0.2 && ny > -0.15) {
            z *= 1.05;
        }

        pos.setXYZ(i, x, y, z);

        const angle = Math.atan2(x, z);
        uvs[i * 2] = 0.5 + angle / (Math.PI * 2);
        uvs[i * 2 + 1] = Math.max(0.01, Math.min(0.99, 0.5 + ny * 0.5));
    }

    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    const faceted = makeFacetedGeo(geo);
    // Fix atan2 UV wrap seam on the back of the head (prevents vertical skin-colored bald stripe on Loke's nape!)
    const fUv = faceted.attributes.uv;
    for (let i = 0; i < fUv.count; i += 3) {
        const u0 = fUv.getX(i);
        const u1 = fUv.getX(i + 1);
        const u2 = fUv.getX(i + 2);
        const maxU = Math.max(u0, u1, u2);
        const minU = Math.min(u0, u1, u2);
        if (maxU - minU > 0.5) {
            if (u0 < 0.5) fUv.setX(i, u0 + 1.0);
            if (u1 < 0.5) fUv.setX(i + 1, u1 + 1.0);
            if (u2 < 0.5) fUv.setX(i + 2, u2 + 1.0);
        }
    }
    fUv.needsUpdate = true;
    return faceted;
}

/**
 * Faceted low-poly wavy hair ribbon/lock matching Esmeralda's long wavy icy-blue hair in docs/Esmeralda.jpeg.
 * Sweeps downward in sleek, graceful faceted S-waves and tapers to a sculpted point at the tip.
 */
function createWavyHairLockGeo(
    length: number,
    width: number,
    thickness: number,
    waveAmpX: number,
    waveAmpZ: number,
    waves: number,
    phase: number
): THREE.BufferGeometry {
    const segsY = 11;
    const sides = 4; // Diamond cross-section -> crisp faceted low-poly ridge!
    const positions: number[] = [];
    const indices: number[] = [];

    for (let iy = 0; iy <= segsY; iy++) {
        const t = iy / segsY; // 0 = root (top), 1 = tip (bottom)
        const rootBlend = Math.min(1, 0.72 + t * 2.2);
        const tipTaper = t > 0.62 ? Math.max(0.06, 1.0 - ((t - 0.62) / 0.38) * 0.94) : 1.0;
        const w = width * rootBlend * tipTaper;
        const d = thickness * rootBlend * tipTaper;

        const waveEnv = Math.sin(Math.min(1, t * 1.12) * Math.PI * 0.88);
        const cx = Math.sin(t * waves * Math.PI * 2 + phase) * waveAmpX * waveEnv;
        const cz = Math.cos(t * waves * Math.PI * 2 + phase * 0.7) * waveAmpZ * waveEnv;
        const cy = -t * length;

        for (let s = 0; s < sides; s++) {
            const ang = (s / sides) * Math.PI * 2;
            positions.push(cx + Math.cos(ang) * w, cy, cz + Math.sin(ang) * d);
        }
    }

    for (let iy = 0; iy < segsY; iy++) {
        const rowA = iy * sides;
        const rowB = (iy + 1) * sides;
        for (let s = 0; s < sides; s++) {
            const sNext = (s + 1) % sides;
            indices.push(rowA + s, rowB + s, rowA + sNext);
            indices.push(rowA + sNext, rowB + s, rowB + sNext);
        }
    }

    const tipCenterIdx = positions.length / 3;
    const lastRow = segsY * sides;
    positions.push(
        Math.sin(waves * Math.PI * 2 + phase) * waveAmpX * 0.35,
        -length - 0.028,
        Math.cos(waves * Math.PI * 2 + phase * 0.7) * waveAmpZ * 0.35
    );
    for (let s = 0; s < sides; s++) {
        const sNext = (s + 1) % sides;
        indices.push(lastRow + s, tipCenterIdx, lastRow + sNext);
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setIndex(indices);
    return makeFacetedGeo(geo);
}

/**
 * Cohesive sculpted mid-thigh winter parka for Esmeralda with gently sloped shoulders,
 * tailored waist, and A-line flared mid-thigh hem (docs/Esmeralda.jpeg).
 */
function createEsmeraldaParkaGeo(): THREE.BufferGeometry {
    const height = 1.18; // From y = -0.38 (mid-thigh) to y = +0.80 (collar)
    const radialSegs = 12;
    const heightSegs = 6;
    const geo = new THREE.CylinderGeometry(1, 1, height, radialSegs, heightSegs);
    const pos = geo.attributes.position;
    const halfH = height * 0.5;

    for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i);
        const y = pos.getY(i);
        const z = pos.getZ(i);
        const t = (y + halfH) / height; // 0 = mid-thigh hem, 1 = collar/neck

        let rx: number;
        let rz: number;
        if (t > 0.84) {
            // Smooth natural shoulder slope into neck (NO boxy 90-degree corners!)
            const st = (t - 0.84) / 0.16;
            rx = 0.320 - st * 0.155;
            rz = 0.215 - st * 0.065;
        } else if (t > 0.45) {
            // Upper chest to waist
            const ut = (t - 0.45) / 0.39;
            rx = 0.275 + ut * 0.045;
            rz = 0.195 + ut * 0.020;
        } else {
            // Waist flaring smoothly into A-line mid-thigh parka skirt
            const lt = 1.0 - t / 0.45;
            rx = 0.275 + lt * 0.095;
            rz = 0.195 + lt * 0.072;
        }

        const chestBoost = (z > 0 && t > 0.58 && t < 0.84) ? 1.05 : 1.0;
        pos.setXYZ(i, x * rx, y, z * rz * chestBoost);
    }
    return makeFacetedGeo(geo);
}

/**
 * Curved backpack shoulder strap that wraps snugly over the sloped shoulder,
 * contours flush along the chest, and tucks cleanly under the arm into the backpack!
 */
function createCurvedBackpackStrapGeo(side: -1 | 1): THREE.BufferGeometry {
    const pts = [
        new THREE.Vector3(side * 0.155, 0.68, -0.22), // Back pack upper anchor
        new THREE.Vector3(side * 0.185, 0.77, -0.05), // Over top of shoulder
        new THREE.Vector3(side * 0.225, 0.67, 0.155), // Upper front chest
        new THREE.Vector3(side * 0.245, 0.48, 0.198), // Mid chest hugging parka
        new THREE.Vector3(side * 0.265, 0.32, 0.120), // Sweeps under armpit
        new THREE.Vector3(side * 0.215, 0.26, -0.18), // Connects back into lower backpack!
    ];
    const curve = new THREE.CatmullRomCurve3(pts);
    const segs = 12;
    const width = 0.056;
    const thick = 0.018;

    const positions: number[] = [];
    const indices: number[] = [];
    const frames = curve.computeFrenetFrames(segs, false);

    for (let i = 0; i <= segs; i++) {
        const p = curve.getPointAt(i / segs);
        const n = frames.normals[i];
        const b = frames.binormals[i];
        // Build flat ribbon cross-section
        const offsets = [
            [-width * 0.5, -thick * 0.5],
            [width * 0.5, -thick * 0.5],
            [width * 0.5, thick * 0.5],
            [-width * 0.5, thick * 0.5],
        ];
        for (const [ow, ot] of offsets) {
            positions.push(
                p.x + b.x * ow + n.x * ot,
                p.y + b.y * ow + n.y * ot,
                p.z + b.z * ow + n.z * ot
            );
        }
    }

    for (let i = 0; i < segs; i++) {
        const a = i * 4;
        const b = (i + 1) * 4;
        for (let s = 0; s < 4; s++) {
            const sn = (s + 1) % 4;
            indices.push(a + s, b + s, a + sn);
            indices.push(a + sn, b + s, b + sn);
        }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setIndex(indices);
    return makeFacetedGeo(geo);
}

/**
 * Open-front blouson hooded bomber jacket shell for Loke (docs/Loke.jpeg):
 * Sloping natural bomber shoulders, slightly fuller chest, tapering smoothly into the ribbed waist hem,
 * with a clean open front gap showing the dark charcoal t-shirt underneath!
 */
function createOpenBomberShellGeo(): THREE.BufferGeometry {
    const height = 0.76; // y = 0.04 .. 0.80
    const radialSegs = 12;
    const heightSegs = 5;
    // Open C-shell leaving a clean front gap (~52 degrees centered at +Z) for the dark charcoal t-shirt!
    const thetaStart = 0.44;
    const thetaLength = Math.PI * 2 - 0.88;
    const geo = new THREE.CylinderGeometry(1, 1, height, radialSegs, heightSegs, true, thetaStart, thetaLength);
    const pos = geo.attributes.position;
    const halfH = height * 0.5;

    for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i);
        const y = pos.getY(i);
        const z = pos.getZ(i);
        const t = (y + halfH) / height; // 0 = waist hem, 1 = collar

        let rx: number;
        let rz: number;
        if (t > 0.80) {
            // Smooth natural sloping bomber shoulders!
            const st = (t - 0.80) / 0.20;
            rx = 0.355 - st * 0.165;
            rz = 0.240 - st * 0.075;
        } else {
            // Subtle blouson bomber fullness at chest/mid-torso tapering cleanly into ribbed hem
            const blouson = Math.sin(Math.min(1, t / 0.80) * Math.PI) * 0.032;
            rx = 0.305 + (t / 0.80) * 0.050 + blouson;
            rz = 0.212 + (t / 0.80) * 0.028 + blouson * 0.75;
        }

        pos.setXYZ(i, x * rx, y, z * rz);
    }
    return makeFacetedGeo(geo);
}

/**
 * Faceted tapered elliptical cylinder helper.
 */
function createFacetedEllipticalCylinder(
    topRx: number,
    topRz: number,
    botRx: number,
    botRz: number,
    height: number,
    radialSegs = 10,
    heightSegs = 2
): THREE.BufferGeometry {
    const geo = new THREE.CylinderGeometry(1, 1, height, radialSegs, heightSegs);
    const pos = geo.attributes.position;
    const halfH = height * 0.5;
    for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i);
        const y = pos.getY(i);
        const z = pos.getZ(i);
        const t = (y + halfH) / height;
        const rx = botRx + (topRx - botRx) * t;
        const rz = botRz + (topRz - botRz) * t;
        pos.setXYZ(i, x * rx, y, z * rz);
    }
    return makeFacetedGeo(geo);
}

/**
 * Chunky faceted horizontal puffer baffle ring (soft rounded bulge in middle, subtle pinch at seam)
 * matching Jordan's navy quilted puffer jacket in docs/Jordan.jpeg.
 */
function createPufferBaffleGeo(rx: number, rz: number, height: number, radialSegs = 10, slopeTop = false): THREE.BufferGeometry {
    const geo = new THREE.CylinderGeometry(1, 1, height, radialSegs, 3);
    const pos = geo.attributes.position;
    const halfH = height * 0.5;
    for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i);
        const y = pos.getY(i);
        const z = pos.getZ(i);
        const t = (y + halfH) / height;
        let puff = 0.93 + Math.sin(t * Math.PI) * 0.10;
        if (slopeTop && t > 0.5) {
            puff *= 1.0 - ((t - 0.5) / 0.5) * 0.28;
        }
        pos.setXYZ(i, x * rx * puff, y, z * rz * puff);
    }
    return makeFacetedGeo(geo);
}

/**
 * Faceted low-poly nose tailored per character (clear bridge + tip silhouette from front & side).
 */
function createCustomNoseGeo(isChild: boolean, isSlim: boolean): THREE.BufferGeometry {
    const w = isChild ? 0.044 : (isSlim ? 0.038 : 0.046);
    const h = isChild ? 0.056 : (isSlim ? 0.088 : 0.094);
    const d = isChild ? 0.044 : (isSlim ? 0.058 : 0.062);
    const geo = new THREE.BoxGeometry(w, h, d, 2, 2, 1);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
        let x = pos.getX(i);
        let y = pos.getY(i);
        let z = pos.getZ(i);
        const ty = (y + h * 0.5) / h;
        x *= 1.14 - ty * 0.58;
        if (z > 0) {
            z *= (isChild ? 1.25 : 1.32) - ty * 0.72;
        }
        pos.setXYZ(i, x, y, z);
    }
    return makeFacetedGeo(geo);
}

/**
 * Fuller faceted low-poly resting hood behind the neck (Loke & Jordan side profiles in docs/*.jpeg).
 */
function createRestingHoodGeo(scaleX = 1.0, scaleY = 1.0, scaleZ = 1.0): THREE.BufferGeometry {
    const geo = new THREE.DodecahedronGeometry(0.225, 0);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
        let x = pos.getX(i) * scaleX;
        let y = pos.getY(i) * scaleY;
        let z = pos.getZ(i) * scaleZ;
        if (y < -0.05) y *= 0.76;
        if (z < -0.04) {
            y -= (-z) * 0.28;
            z *= 1.18;
            x *= 0.90;
        }
        pos.setXYZ(i, x, y, z);
    }
    return makeFacetedGeo(geo);
}

interface FamilyGeoBundle {
    // Heads & facial micro-parts
    headEsmeralda: THREE.BufferGeometry;
    headLoke: THREE.BufferGeometry;
    headJordan: THREE.BufferGeometry;
    noseEsmeralda: THREE.BufferGeometry;
    noseLoke: THREE.BufferGeometry;
    noseJordan: THREE.BufferGeometry;
    ear: THREE.BufferGeometry;
    eyeSclera: THREE.BufferGeometry;
    eyeIris: THREE.BufferGeometry;
    eyePupil: THREE.BufferGeometry;
    eyeGlint: THREE.BufferGeometry;
    eyeLid: THREE.BufferGeometry;
    eyebrowSeg: THREE.BufferGeometry;
    lipUpper: THREE.BufferGeometry;
    lipLower: THREE.BufferGeometry;

    // Esmeralda hair, beanie, long parka & curved backpack straps
    esmeraldaUnderHair: THREE.BufferGeometry;
    esmeraldaPartStrand: THREE.BufferGeometry;
    esmeraldaLockFront: THREE.BufferGeometry;
    esmeraldaLockSide: THREE.BufferGeometry;
    esmeraldaLockBack: THREE.BufferGeometry;
    beanieCrownAdult: THREE.BufferGeometry;
    beanieCuffAdult: THREE.BufferGeometry;
    esmeraldaParkaBody: THREE.BufferGeometry;
    esmeraldaLapel: THREE.BufferGeometry;
    esmeraldaPlacket: THREE.BufferGeometry;
    esmeraldaHipPocket: THREE.BufferGeometry;
    esmeraldaHipFlap: THREE.BufferGeometry;
    esmeraldaArmPocket: THREE.BufferGeometry;
    esmeraldaArmFlap: THREE.BufferGeometry;
    backpackMain: THREE.BufferGeometry;
    backpackLowerPouch: THREE.BufferGeometry;
    backpackTop: THREE.BufferGeometry;
    esmeraldaStrapLeft: THREE.BufferGeometry;
    esmeraldaStrapRight: THREE.BufferGeometry;
    turtleneckCollar: THREE.BufferGeometry;

    // Loke buzzcut, sculpted open hooded bomber jacket, relaxed jeans & high-top sneakers
    lokeHoodRim: THREE.BufferGeometry;
    lokeHoodBack: THREE.BufferGeometry;
    lokeBomberShell: THREE.BufferGeometry;
    lokeTeeTorso: THREE.BufferGeometry;
    lokeZipperStrip: THREE.BufferGeometry;
    lokeRibbedHem: THREE.BufferGeometry;
    lokeRibbedCuff: THREE.BufferGeometry;
    lokeWeltPocket: THREE.BufferGeometry;
    lokeJeansThigh: THREE.BufferGeometry;
    lokeJeansShin: THREE.BufferGeometry;
    lokeJeansCuff: THREE.BufferGeometry;
    sneakerOutsole: THREE.BufferGeometry;
    sneakerMidsole: THREE.BufferGeometry;
    sneakerVampWhite: THREE.BufferGeometry;
    sneakerToeBlue: THREE.BufferGeometry;
    sneakerHeelBlue: THREE.BufferGeometry;
    sneakerCollarBlue: THREE.BufferGeometry;
    sneakerTongueWhite: THREE.BufferGeometry;
    sneakerEyestayBlue: THREE.BufferGeometry;
    sneakerLace: THREE.BufferGeometry;

    // Jordan toddler puffer jacket, sleeve baffles, hood, pom-pom beanie, bangs & snow boots
    beanieCrownChild: THREE.BufferGeometry;
    beanieCuffChild: THREE.BufferGeometry;
    pomPom: THREE.BufferGeometry;
    jordanBangTuft: THREE.BufferGeometry;
    jordanBackHair: THREE.BufferGeometry;
    jordanBaffleTop: THREE.BufferGeometry;
    jordanBaffleMid: THREE.BufferGeometry;
    jordanBaffleBot: THREE.BufferGeometry;
    jordanSleeveBaffleUpper: THREE.BufferGeometry;
    jordanSleeveBaffleLower: THREE.BufferGeometry;
    jordanHoodRim: THREE.BufferGeometry;
    jordanHoodBack: THREE.BufferGeometry;
    jordanZipper: THREE.BufferGeometry;
    jordanPantsThigh: THREE.BufferGeometry;
    jordanPantsShin: THREE.BufferGeometry;
    jordanBootCuff: THREE.BufferGeometry;
    jordanMittenRound: THREE.BufferGeometry;

    // Shared faceted winter boots (Esmeralda & Jordan)
    bootShaft: THREE.BufferGeometry;
    bootVamp: THREE.BufferGeometry;
    bootToe: THREE.BufferGeometry;
    bootSole: THREE.BufferGeometry;
    bootHeel: THREE.BufferGeometry;
    bootLace: THREE.BufferGeometry;
    bootPullTab: THREE.BufferGeometry;
}

let cachedFamilyGeo: FamilyGeoBundle | null = null;

function getFamilyGeo(): FamilyGeoBundle {
    if (cachedFamilyGeo) return cachedFamilyGeo;

    cachedFamilyGeo = {
        headEsmeralda: createCustomHeadGeo('esmeralda'),
        headLoke: createCustomHeadGeo('loke'),
        headJordan: createCustomHeadGeo('jordan'),
        noseEsmeralda: createCustomNoseGeo(false, true),
        noseLoke: createCustomNoseGeo(false, false),
        noseJordan: createCustomNoseGeo(true, false),
        ear: makeFacetedGeo(new THREE.DodecahedronGeometry(0.042, 0)),
        eyeSclera: makeFacetedGeo(new THREE.SphereGeometry(0.036, 8, 6)),
        eyeIris: makeFacetedGeo(new THREE.SphereGeometry(0.025, 8, 6)),
        eyePupil: makeFacetedGeo(new THREE.SphereGeometry(0.014, 6, 5)),
        eyeGlint: makeFacetedGeo(new THREE.SphereGeometry(0.007, 5, 4)),
        eyeLid: makeFacetedGeo(new THREE.BoxGeometry(0.080, 0.014, 0.022)),
        eyebrowSeg: makeFacetedGeo(new THREE.BoxGeometry(0.050, 0.020, 0.022)),
        lipUpper: makeFacetedGeo(new THREE.BoxGeometry(0.084, 0.016, 0.024)),
        lipLower: makeFacetedGeo(new THREE.BoxGeometry(0.072, 0.018, 0.024)),

        // Esmeralda long wavy icy-blue hair & cohesive dark charcoal knit beanie
        // Snug under-hair veil covering temples, ears & nape under the beanie so zero bare skin gaps show!
        esmeraldaUnderHair: makeFacetedGeo(new THREE.SphereGeometry(0.278, 12, 8, Math.PI * 0.78, Math.PI * 1.44, Math.PI * 0.28, Math.PI * 0.58)),
        esmeraldaPartStrand: createWavyHairLockGeo(0.28, 0.052, 0.026, 0.018, 0.010, 1.0, 0.2),
        esmeraldaLockFront: createWavyHairLockGeo(0.76, 0.050, 0.030, 0.030, 0.016, 2.8, 0.4),
        esmeraldaLockSide: createWavyHairLockGeo(0.84, 0.060, 0.036, 0.036, 0.020, 3.0, 1.5),
        esmeraldaLockBack: createWavyHairLockGeo(0.86, 0.068, 0.038, 0.028, 0.024, 2.8, 2.6),
        beanieCrownAdult: makeFacetedGeo(new THREE.SphereGeometry(0.288, 12, 7, 0, Math.PI * 2, 0, Math.PI * 0.50)),
        beanieCuffAdult: makeFacetedGeo(new THREE.CylinderGeometry(0.286, 0.294, 0.100, 12)),
        esmeraldaParkaBody: createEsmeraldaParkaGeo(),
        esmeraldaLapel: makeFacetedGeo(new THREE.BoxGeometry(0.115, 0.130, 0.036)),
        esmeraldaPlacket: makeFacetedGeo(new THREE.BoxGeometry(0.052, 1.16, 0.022)),
        esmeraldaHipPocket: makeFacetedGeo(new THREE.BoxGeometry(0.165, 0.185, 0.030)),
        esmeraldaHipFlap: makeFacetedGeo(new THREE.BoxGeometry(0.175, 0.052, 0.038)),
        esmeraldaArmPocket: makeFacetedGeo(new THREE.BoxGeometry(0.034, 0.130, 0.088)),
        esmeraldaArmFlap: makeFacetedGeo(new THREE.BoxGeometry(0.042, 0.038, 0.094)),
        backpackMain: makeFacetedGeo(new THREE.BoxGeometry(0.39, 0.54, 0.20)),
        backpackLowerPouch: makeFacetedGeo(new THREE.BoxGeometry(0.33, 0.22, 0.11)),
        backpackTop: makeFacetedGeo(new THREE.BoxGeometry(0.35, 0.11, 0.17)),
        esmeraldaStrapLeft: createCurvedBackpackStrapGeo(1),
        esmeraldaStrapRight: createCurvedBackpackStrapGeo(-1),
        turtleneckCollar: makeFacetedGeo(new THREE.CylinderGeometry(0.145, 0.175, 0.15, 9)),

        // Loke buzzcut, sculpted open hooded bomber jacket, relaxed jeans & white/blue high-tops
        lokeHoodRim: makeFacetedGeo(new THREE.TorusGeometry(0.215, 0.068, 6, 10, Math.PI * 1.50)),
        lokeHoodBack: createRestingHoodGeo(1.22, 0.96, 1.18),
        lokeBomberShell: createOpenBomberShellGeo(),
        lokeTeeTorso: createFacetedEllipticalCylinder(0.285, 0.195, 0.265, 0.182, 0.76, 10, 2),
        lokeZipperStrip: makeFacetedGeo(new THREE.BoxGeometry(0.014, 0.70, 0.022)),
        lokeRibbedHem: createFacetedEllipticalCylinder(0.308, 0.216, 0.295, 0.205, 0.100, 12, 1),
        lokeRibbedCuff: makeFacetedGeo(new THREE.CylinderGeometry(0.088, 0.082, 0.088, 8)),
        lokeWeltPocket: makeFacetedGeo(new THREE.BoxGeometry(0.032, 0.135, 0.026)),
        lokeJeansThigh: makeFacetedGeo(new THREE.CylinderGeometry(0.162, 0.140, 0.58, 8)),
        lokeJeansShin: makeFacetedGeo(new THREE.CylinderGeometry(0.138, 0.122, 0.50, 8)),
        lokeJeansCuff: makeFacetedGeo(new THREE.CylinderGeometry(0.128, 0.114, 0.09, 8)),
        sneakerOutsole: makeFacetedGeo(new THREE.BoxGeometry(0.178, 0.018, 0.305)),
        sneakerMidsole: makeFacetedGeo(new THREE.BoxGeometry(0.174, 0.044, 0.300)),
        sneakerVampWhite: makeFacetedGeo(new THREE.BoxGeometry(0.156, 0.108, 0.195)),
        sneakerToeBlue: makeFacetedGeo(new THREE.SphereGeometry(0.080, 8, 6, 0, Math.PI * 2, 0, Math.PI * 0.52)),
        sneakerHeelBlue: makeFacetedGeo(new THREE.BoxGeometry(0.164, 0.115, 0.105)),
        sneakerCollarBlue: makeFacetedGeo(new THREE.CylinderGeometry(0.096, 0.100, 0.108, 8)),
        sneakerTongueWhite: makeFacetedGeo(new THREE.BoxGeometry(0.098, 0.130, 0.034)),
        sneakerEyestayBlue: makeFacetedGeo(new THREE.BoxGeometry(0.026, 0.092, 0.105)),
        sneakerLace: makeFacetedGeo(new THREE.BoxGeometry(0.088, 0.014, 0.016)),

        // Jordan toddler puffer jacket, sleeve baffles, fuller hood, cohesive pom-pom beanie & snow boots
        beanieCrownChild: makeFacetedGeo(new THREE.SphereGeometry(0.362, 12, 7, 0, Math.PI * 2, 0, Math.PI * 0.52)),
        beanieCuffChild: makeFacetedGeo(new THREE.CylinderGeometry(0.356, 0.364, 0.112, 12)),
        pomPom: makeFacetedGeo(new THREE.DodecahedronGeometry(0.105, 0)),
        jordanBangTuft: makeFacetedGeo(new THREE.ConeGeometry(0.068, 0.155, 5)),
        // Strictly behind the ears and above the nape (leaves front of & below ears 100% skin-colored!)
        jordanBackHair: makeFacetedGeo(new THREE.SphereGeometry(0.350, 10, 7, Math.PI * 1.12, Math.PI * 0.76, Math.PI * 0.42, Math.PI * 0.26)),
        jordanBaffleTop: createPufferBaffleGeo(0.355, 0.275, 0.155, 10, true),
        jordanBaffleMid: createPufferBaffleGeo(0.352, 0.272, 0.152, 10, false),
        jordanBaffleBot: createPufferBaffleGeo(0.340, 0.262, 0.148, 10, false),
        jordanSleeveBaffleUpper: createPufferBaffleGeo(0.130, 0.130, 0.135, 8, false),
        jordanSleeveBaffleLower: createPufferBaffleGeo(0.114, 0.114, 0.125, 8, false),
        jordanHoodRim: makeFacetedGeo(new THREE.TorusGeometry(0.232, 0.076, 6, 10, Math.PI * 1.50)),
        jordanHoodBack: createRestingHoodGeo(1.26, 1.02, 1.24),
        jordanZipper: makeFacetedGeo(new THREE.BoxGeometry(0.022, 0.66, 0.026)),
        jordanPantsThigh: makeFacetedGeo(new THREE.CylinderGeometry(0.148, 0.126, 0.58, 8)),
        jordanPantsShin: makeFacetedGeo(new THREE.CylinderGeometry(0.124, 0.108, 0.50, 8)),
        jordanBootCuff: makeFacetedGeo(new THREE.CylinderGeometry(0.112, 0.110, 0.090, 8)),
        jordanMittenRound: makeFacetedGeo(new THREE.DodecahedronGeometry(0.088, 0)),

        // Shared faceted winter boots
        bootShaft: makeFacetedGeo(new THREE.CylinderGeometry(0.088, 0.096, 0.165, 8)),
        bootVamp: makeFacetedGeo(new THREE.BoxGeometry(0.156, 0.108, 0.195)),
        bootToe: makeFacetedGeo(new THREE.SphereGeometry(0.080, 8, 6, 0, Math.PI * 2, 0, Math.PI * 0.54)),
        bootSole: makeFacetedGeo(new THREE.BoxGeometry(0.174, 0.048, 0.300)),
        bootHeel: makeFacetedGeo(new THREE.BoxGeometry(0.166, 0.056, 0.112)),
        bootLace: makeFacetedGeo(new THREE.BoxGeometry(0.086, 0.014, 0.016)),
        bootPullTab: makeFacetedGeo(new THREE.BoxGeometry(0.028, 0.055, 0.024)),
    };

    return cachedFamilyGeo;
}

function hexToRgb(hex: number, mult = 1.0): string {
    const r = Math.min(255, Math.max(0, Math.round(((hex >> 16) & 255) * mult)));
    const g = Math.min(255, Math.max(0, Math.round(((hex >> 8) & 255) * mult)));
    const b = Math.min(255, Math.max(0, Math.round((hex & 255) * mult)));
    return `rgb(${r},${g},${b})`;
}

/**
 * Custom head skin textures:
 * - Loke: crisp dark-brown buzzcut crown with smooth tapered fade on sides & back (docs/Loke.jpeg)
 * - Jordan: warm fair toddler skin with distinct rosy cheeks (docs/Jordan.jpeg)
 * - Esmeralda: clean fair peach skin with soft natural cheek warmth (docs/Esmeralda.jpeg)
 */
function getCustomHeadTexture(kind: 'esmeralda' | 'loke' | 'jordan', skinHex: number, hairHex: number): THREE.CanvasTexture | null {
    if (typeof document === 'undefined') return null;
    const key = `custom_head_v3_${kind}`;
    const cached = customTexCache.get(key);
    if (cached) return cached;

    const W = 256;
    const H = 256;
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.fillStyle = hexToRgb(skinHex, 1.0);
    ctx.fillRect(0, 0, W, H);

    const cx = W * 0.5;

    if (kind === 'jordan') {
        // Warm rosy toddler cheeks clearly visible in front & 3/4 views (docs/Jordan.jpeg!)
        for (const side of [-1, 1]) {
            const cg = ctx.createRadialGradient(cx + side * 26, H * 0.58, 3, cx + side * 26, H * 0.58, 22);
            cg.addColorStop(0, 'rgba(232, 112, 102, 0.44)');
            cg.addColorStop(0.6, 'rgba(232, 112, 102, 0.20)');
            cg.addColorStop(1, 'rgba(232, 112, 102, 0)');
            ctx.fillStyle = cg;
            ctx.beginPath();
            ctx.arc(cx + side * 26, H * 0.58, 22, 0, Math.PI * 2);
            ctx.fill();
        }
    } else if (kind === 'esmeralda') {
        for (const side of [-1, 1]) {
            const cg = ctx.createRadialGradient(cx + side * 22, H * 0.56, 2, cx + side * 22, H * 0.56, 16);
            cg.addColorStop(0, 'rgba(220, 126, 116, 0.20)');
            cg.addColorStop(1, 'rgba(220, 126, 116, 0)');
            ctx.fillStyle = cg;
            ctx.beginPath();
            ctx.arc(cx + side * 22, H * 0.56, 16, 0, Math.PI * 2);
            ctx.fill();
        }
    } else if (kind === 'loke') {
        // Loke's clean short dark-brown buzzcut fade (warm brown-to-skin blend, zero pale grey cast!)
        const fadeGrad = ctx.createLinearGradient(0, H * 0.24, 0, H * 0.62);
        fadeGrad.addColorStop(0.0, hexToRgb(hairHex, 1.0));
        fadeGrad.addColorStop(0.38, hexToRgb(hairHex, 1.12));
        fadeGrad.addColorStop(0.68, 'rgba(138, 104, 80, 0.62)');
        fadeGrad.addColorStop(0.88, 'rgba(182, 142, 114, 0.28)');
        fadeGrad.addColorStop(1.0, 'rgba(224, 184, 158, 0.0)');

        ctx.fillStyle = fadeGrad;
        ctx.fillRect(0, H * 0.24, W * 0.37, H * 0.40);
        ctx.fillRect(W * 0.63, H * 0.24, W * 0.37, H * 0.40);

        // Darker rich brown crown + lower natural squared-off hairline across forehead
        const crownGrad = ctx.createLinearGradient(0, H * 0.16, 0, H * 0.42);
        crownGrad.addColorStop(0.0, hexToRgb(hairHex, 0.95));
        crownGrad.addColorStop(0.74, hexToRgb(hairHex, 1.0));
        crownGrad.addColorStop(1.0, 'rgba(98, 72, 52, 0.72)');
        ctx.fillStyle = crownGrad;
        ctx.beginPath();
        ctx.moveTo(0, H * 0.38);
        ctx.lineTo(W * 0.34, H * 0.37);
        ctx.lineTo(W * 0.38, H * 0.28);
        ctx.lineTo(W * 0.62, H * 0.28);
        ctx.lineTo(W * 0.66, H * 0.37);
        ctx.lineTo(W, H * 0.38);
        ctx.lineTo(W, 0);
        ctx.lineTo(0, 0);
        ctx.closePath();
        ctx.fill();
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    customTexCache.set(key, tex);
    return tex;
}

/**
 * Builds crisp 3D faceted facial features (eyes, 2-part expressive brows, sculpted nose, clean lips, ears)
 * positioned cleanly on the front surface of each sculpted head so nothing is buried or clipped.
 */
function buildCustomFace(
    head: THREE.Group,
    kind: 'esmeralda' | 'loke' | 'jordan',
    skinHex: number,
    eyeHex: number,
    browHex: number,
    lipHex: number,
    helpers: CharacterModelHelpers
) {
    const geo = getFamilyGeo();
    const { makeFacetedMat, addPart } = helpers;

    const isChild = kind === 'jordan';
    const isFemale = kind === 'esmeralda';

    const matSkin = makeFacetedMat(skinHex, 0.66, 0.02);
    const matSclera = makeFacetedMat(0xf8f8f6, 0.22, 0.0);
    const matIris = makeFacetedMat(eyeHex, 0.18, 0.05);
    const matPupil = makeFacetedMat(0x101216, 0.12, 0.05);
    const matGlint = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const matLash = makeFacetedMat(isFemale ? 0x18151a : 0x2c2018, 0.70, 0.0);
    const matBrow = makeFacetedMat(browHex, 0.78, 0.02);
    const matLip = makeFacetedMat(lipHex, 0.54, 0.04);

    // Sculpted 3D ears
    const earX = isChild ? 0.324 : (kind === 'loke' ? 0.238 : 0.224);
    addPart(head, geo.ear, matSkin, -earX, -0.012, -0.014, 0, 0, 0.08, 0.54, 1.30, 0.88, false);
    addPart(head, geo.ear, matSkin, earX, -0.012, -0.014, 0, 0, -0.08, 0.54, 1.30, 0.88, false);

    // Eyes & two-part sculpted eyebrows
    const eyeX = isChild ? 0.114 : 0.082;
    const eyeY = isChild ? 0.012 : 0.026;
    const eyeZ = isChild ? 0.330 : 0.248;
    const eyeScale = isChild ? 1.68 : (isFemale ? 1.18 : 1.00);

    for (const side of [-1, 1]) {
        const eyeGroup = new THREE.Group();
        eyeGroup.position.set(side * eyeX, eyeY, eyeZ);
        eyeGroup.rotation.y = side * 0.24;
        head.add(eyeGroup);

        // White sclera sitting cleanly on the face curve
        addPart(
            eyeGroup,
            geo.eyeSclera,
            matSclera,
            0, 0, -0.002,
            0, 0, side * (isFemale ? 0.05 : 0.0),
            1.18 * eyeScale,
            (isChild ? 1.06 : (isFemale ? 0.84 : 0.76)) * eyeScale,
            0.38,
            false
        );
        // Colored iris (blue-grey Esmeralda, bright green Loke, warm hazel-olive Jordan)
        addPart(
            eyeGroup,
            geo.eyeIris,
            matIris,
            0, -0.001, 0.009,
            0, 0, 0,
            (isChild ? 1.10 : 1.02) * eyeScale,
            (isChild ? 1.10 : 1.02) * eyeScale,
            0.34,
            false
        );
        // Dark pupil
        addPart(eyeGroup, geo.eyePupil, matPupil, 0, -0.001, 0.016, 0, 0, 0, eyeScale, eyeScale, 0.28, false);
        // Bright catchlight glint
        addPart(eyeGroup, geo.eyeGlint, matGlint, -0.008 * eyeScale, 0.008 * eyeScale, 0.021, 0, 0, 0, eyeScale, eyeScale, 0.38, false);
        // Upper lash / eyelid contour
        addPart(
            eyeGroup,
            geo.eyeLid,
            matLash,
            0,
            (isChild ? 0.036 : 0.026) * eyeScale,
            0.009,
            0.12,
            0,
            side * (isFemale ? -0.10 : (kind === 'loke' ? 0.02 : -0.05)),
            eyeScale * 1.06,
            isFemale ? 1.18 : (isChild ? 0.72 : 0.86),
            0.88,
            false
        );

        // Two-part sculpted eyebrows (graceful arch for Esmeralda & Jordan, focused straight dark brows for Loke!)
        const browY = eyeY + (isChild ? 0.086 : (kind === 'loke' ? 0.050 : 0.058));
        const browZ = eyeZ + (isChild ? 0.012 : 0.014);
        const innerTilt =
            kind === 'loke' ? side * -0.04 :  // Focused straight teenage brow
            isFemale ? side * 0.14 :          // Soft graceful feminine arch (outer rises!)
            side * 0.08;                      // Cute soft toddler arch
        const outerTilt =
            kind === 'loke' ? side * 0.03 :
            isFemale ? side * -0.20 :
            side * -0.12;
        const browThickY = kind === 'loke' ? 0.80 : (isFemale ? 0.74 : 0.84);

        addPart(
            head,
            geo.eyebrowSeg,
            matBrow,
            side * (eyeX - 0.018),
            browY,
            browZ + 0.003,
            -0.06,
            side * 0.16,
            innerTilt,
            isChild ? 1.18 : 1.05,
            browThickY,
            0.95,
            false
        );
        addPart(
            head,
            geo.eyebrowSeg,
            matBrow,
            side * (eyeX + 0.026),
            browY + (isFemale ? 0.003 : -0.002),
            browZ - 0.006,
            -0.06,
            side * 0.34,
            outerTilt,
            isChild ? 1.06 : 0.94,
            browThickY * 0.84,
            0.90,
            false
        );
    }

    // 3D Sculpted Nose (clearly readable in front & side profiles!)
    const noseGeo = kind === 'jordan' ? geo.noseJordan : (kind === 'esmeralda' ? geo.noseEsmeralda : geo.noseLoke);
    addPart(
        head,
        noseGeo,
        matSkin,
        0,
        isChild ? -0.040 : -0.022,
        isChild ? 0.352 : 0.274,
        0.08,
        0,
        0,
        1, 1, 1,
        false
    );

    // 3D Sculpted Lips positioned cleanly proud of front face surface so they read crisply in front view!
    const mouthY = isChild ? -0.126 : -0.120;
    const mouthZ = isChild ? 0.334 : 0.262;
    const lipScaleX = isChild ? 0.88 : (isFemale ? 1.14 : 1.08);
    const lipScaleY = isFemale ? 1.16 : (isChild ? 0.88 : 0.84);
    addPart(head, geo.lipUpper, matLip, 0, mouthY + 0.006, mouthZ, 0.06, 0, 0, lipScaleX, lipScaleY, 0.94, false);
    addPart(head, geo.lipLower, matLip, 0, mouthY - 0.007, mouthZ - 0.001, -0.06, 0, 0, lipScaleX * 0.92, lipScaleY * 1.08, 0.94, false);
}

/**
 * Shared faceted winter lace-up boots (Esmeralda dark brown-grey boots, Jordan brown toddler snow boots).
 */
function buildFacetedWinterBoot(
    knee: THREE.Group,
    bootHex: number,
    soleHex: number,
    laceHex: number | null,
    cuffHex: number | null,
    hasPullTab: boolean,
    helpers: CharacterModelHelpers
) {
    const geo = getFamilyGeo();
    const { makeFacetedMat, addPart } = helpers;
    const matBoot = makeFacetedMat(bootHex, 0.68, 0.06);
    const matSole = makeFacetedMat(soleHex, 0.82, 0.02);

    if (cuffHex !== null) {
        const matCuff = makeFacetedMat(cuffHex, 0.84, 0.02);
        addPart(knee, geo.jordanBootCuff, matCuff, 0, -0.435, 0);
    }

    addPart(knee, geo.bootShaft, matBoot, 0, -0.495, -0.005);
    addPart(knee, geo.bootVamp, matBoot, 0, -0.565, 0.055, 0.10, 0, 0);
    addPart(knee, geo.bootToe, matBoot, 0, -0.605, 0.145, 0, 0, 0, 1.02, 1.04, 1.18);
    addPart(knee, geo.bootSole, matSole, 0, -0.628, 0.055);
    addPart(knee, geo.bootHeel, matSole, 0, -0.625, -0.036);

    if (laceHex !== null) {
        const matLace = makeFacetedMat(laceHex, 0.85, 0.0);
        addPart(knee, geo.bootLace, matLace, 0, -0.455, 0.082, 0.24, 0, 0, 1, 1, 1, false);
        addPart(knee, geo.bootLace, matLace, 0, -0.492, 0.094, 0.28, 0, 0, 1, 1, 1, false);
        addPart(knee, geo.bootLace, matLace, 0, -0.528, 0.112, 0.34, 0, 0, 1, 1, 1, false);
    }

    if (hasPullTab) {
        addPart(knee, geo.bootPullTab, matSole, 0, -0.425, -0.092, -0.25, 0, 0, 1, 1, 1, false);
    }
}

// ============================================================================
// 1. ESMERALDA (docs/Esmeralda.jpeg)
// ============================================================================
function buildEsmeralda(helpers: CharacterModelHelpers): { body: THREE.Group; rig: CharacterRig } {
    const geo = getFamilyGeo();
    const { makeFacetedMat, addPart } = helpers;

    const baseStyle = helpers.CHARACTER_STYLES[FamilyMemberID.ESMERALDA];
    const style: CharacterStyle = {
        ...baseStyle,
        skin: 0xe5bfa8,
        hair: 0x7c98ad,          // Dusty icy steel-blue hair (matches docs/Esmeralda.jpeg under viewer lighting!)
        eyeColor: 0x5282a4,      // Expressive blue-grey eyes
        jacket: 0x26282a,        // Long dark charcoal/black winter parka
        jacketAccent: 0x1d1f22,
        shirt: 0x4e4c3c,         // Olive-grey turtleneck collar
        pants: 0x323940,         // Dark slate slim pants
        boots: 0x473c34,         // Dark brown-grey lace-up boots
        bootSole: 0x221f1d,
        gloves: 0x333a44,        // Dark slate gloves
        gloveCuff: 0x282d34,
        isSlim: true,
        hasBackpack: false,
        hasParkaSkirt: false,
        hasBeanie: false,
        lipColor: 0xb66c64,
    };

    const matParka = makeFacetedMat(0x26282a, 0.78, 0.04);
    const matParkaDark = makeFacetedMat(0x1d1f22, 0.82, 0.04);
    const matTurtleneck = makeFacetedMat(0x4e4c3c, 0.82, 0.02);
    const matPack = makeFacetedMat(0x3d434a, 0.76, 0.05);
    const matPackDark = makeFacetedMat(0x2f353b, 0.80, 0.05);
    // Richer dusty icy-steel-blue hair palette (reads unmistakably as docs/Esmeralda.jpeg steel-blue!)
    const matHairMain = makeFacetedMat(0x7c98ad, 0.62, 0.04);
    const matHairShadow = makeFacetedMat(0x5e7a90, 0.68, 0.04);
    const matHairLight = makeFacetedMat(0x94b0c4, 0.58, 0.04);

    // Cohesive dark charcoal faceted knit beanie (crown & folded cuff match in tone, NO harsh stripe!)
    const matBeanieCrown = makeFacetedMat(0x343a40, 0.86, 0.02);
    const matBeanieCuff = makeFacetedMat(0x2c3137, 0.88, 0.02);

    const hooks: CustomBuildHooks = {
        skipDefaultOuterwear: true,
        skipDefaultFootwear: true,
        skipDefaultFace: true,
        skipDefaultHair: true,
        skipNamePatch: true,

        onTorso: (torso: THREE.Group, _mats: CharacterMaterials) => {
            // Cohesive long dark charcoal winter parka with sloped shoulders & flared mid-thigh A-line skirt
            addPart(torso, geo.esmeraldaParkaBody, matParka, 0, 0.21, 0);

            // Central storm placket from collar down to parka hem
            addPart(torso, geo.esmeraldaPlacket, matParkaDark, 0, 0.20, 0.218);

            // Olive-grey turtleneck collar + open folded parka lapels
            addPart(torso, geo.turtleneckCollar, matTurtleneck, 0, 0.81, 0.008);
            for (const s of [-1, 1]) {
                addPart(torso, geo.esmeraldaLapel, matParkaDark, s * 0.130, 0.76, 0.130, 0.18, s * 0.42, s * -0.28);
            }

            // Two tailored front rectangular hip flap pockets (flatter, flush against skirt)
            for (const s of [-1, 1]) {
                addPart(torso, geo.esmeraldaHipPocket, matParkaDark, s * 0.165, -0.05, 0.228, 0, s * 0.16, 0);
                addPart(torso, geo.esmeraldaHipFlap, matParka, s * 0.168, 0.042, 0.236, 0.10, s * 0.16, 0);
            }

            // Dark slate backpack with lower zippered pouch & curved straps wrapping over shoulders & under arms!
            const packZ = -0.275;
            addPart(torso, geo.backpackMain, matPack, 0, 0.42, packZ);
            addPart(torso, geo.backpackTop, matPackDark, 0, 0.69, packZ + 0.015);
            addPart(torso, geo.backpackLowerPouch, matPackDark, 0, 0.27, packZ - 0.125);
            addPart(torso, geo.esmeraldaStrapLeft, matPack, 0, 0, 0);
            addPart(torso, geo.esmeraldaStrapRight, matPack, 0, 0, 0);
        },

        onArm: (side, arm) => {
            // Upper-arm utility pocket with top flap on both outer sleeves (docs/Esmeralda.jpeg side profile!)
            addPart(arm.shoulder, geo.esmeraldaArmPocket, matParkaDark, side * 0.098, -0.17, 0.0, 0, 0, 0);
            addPart(arm.shoulder, geo.esmeraldaArmFlap, matParka, side * 0.102, -0.105, 0.0, 0, 0, 0);
        },

        onLeg: (_side, leg) => {
            // Dark brown-grey lace-up boots with heel pull-tab
            buildFacetedWinterBoot(leg.knee, 0x473c34, 0x221f1d, 0x201c1a, null, true, helpers);
        },

        onHead: (head: THREE.Group) => {
            head.clear();
            const headTex = getCustomHeadTexture('esmeralda', style.skin, style.hair);
            const matHead = makeFacetedMat(0xffffff, 0.66, 0.02, headTex);
            addPart(head, geo.headEsmeralda, matHead, 0, 0, 0);

            // Sculpted feminine teenage face (expressive blue-grey eyes, soft arched brows, natural rose lips)
            buildCustomFace(head, 'esmeralda', style.skin, 0x5282a4, 0x5c524c, 0xb66c64, helpers);

            // Cohesive dark charcoal faceted knit beanie sitting naturally lower over upper forehead
            addPart(head, geo.beanieCrownAdult, matBeanieCrown, 0, 0.078, -0.016, -0.20, 0, 0, 0.90, 1.00, 0.99);
            addPart(head, geo.beanieCuffAdult, matBeanieCuff, 0, 0.118, -0.004, -0.20, 0, 0, 0.92, 1.0, 1.01);

            // Snug icy-blue under-hair veil covering temples, ears & nape seamlessly underneath the wavy locks
            addPart(head, geo.esmeraldaUnderHair, matHairShadow, 0, 0.015, -0.015, 0.04, 0, 0, 0.87, 1.04, 1.02, false);

            // Soft diagonal parted bangs peeking cleanly at temples under beanie brim (no flat forehead bar!)
            for (const s of [-1, 1]) {
                addPart(head, geo.esmeraldaPartStrand, matHairLight, s * 0.125, 0.155, 0.185, 0.10, s * 0.35, s * -0.45, 0.85, 0.90, 0.85, false);
                // Prominent front-chest wavy icy-blue locks draping forward in front of her shoulders onto upper parka chest (docs/Esmeralda.jpeg!)
                addPart(head, geo.esmeraldaLockFront, matHairLight, s * 0.175, 0.145, 0.145, -0.14, s * 0.18, s * -0.08, 1.00, 1.12, 1.00, false);
                addPart(head, geo.esmeraldaLockFront, matHairMain, s * 0.215, 0.155, 0.105, -0.08, s * 0.42, s * -0.11, 1.06, 1.14, 1.04, false);
                // Full temple & over-ear wavy curtains rooted up under the beanie cuff (covers ears & side of neck completely!)
                addPart(head, geo.esmeraldaLockSide, matHairLight, s * 0.236, 0.165, 0.055, -0.02, s * 0.72, s * -0.12, 1.06, 1.12, 1.04, false);
                addPart(head, geo.esmeraldaLockSide, matHairMain, s * 0.246, 0.165, -0.010, 0.04, s * 1.10, s * -0.12, 1.08, 1.12, 1.04, false);
                // Side & behind-ear cascading wavy locks covering nape & upper shoulders
                addPart(head, geo.esmeraldaLockSide, matHairShadow, s * 0.242, 0.155, -0.095, 0.10, s * 1.65, s * -0.11, 1.08, 1.12, 1.04, false);
                addPart(head, geo.esmeraldaLockBack, matHairMain, s * 0.192, 0.150, -0.185, 0.16, s * 2.15, s * -0.08, 1.08, 1.10, 1.04, false);
                addPart(head, geo.esmeraldaLockBack, matHairShadow, s * 0.105, 0.145, -0.245, 0.20, s * 2.65, s * -0.04, 1.08, 1.10, 1.04, false);
            }
            // Center-back cascading wavy locks over nape & upper backpack
            addPart(head, geo.esmeraldaLockBack, matHairMain, 0.0, 0.145, -0.265, 0.22, 0.3, 0, 1.14, 1.12, 1.04, false);
            addPart(head, geo.esmeraldaLockSide, matHairLight, -0.055, 0.140, -0.255, 0.20, 1.8, 0.04, 0.98, 1.06, 1.02, false);
        },
    };

    const built = helpers.buildArticulatedHuman(style, false, hooks);
    // Natural sloped shoulder placement & subtle relaxed A-pose overhang (eliminates boxy 90-degree shoulders!)
    built.rig.leftShoulder.position.set(0.325, 0.67, 0);
    built.rig.rightShoulder.position.set(-0.325, 0.67, 0);
    built.rig.leftShoulder.rotation.z = 0.16;
    built.rig.rightShoulder.rotation.z = -0.16;
    return built;
}

// ============================================================================
// 2. LOKE (docs/Loke.jpeg)
// ============================================================================
function buildLoke(helpers: CharacterModelHelpers): { body: THREE.Group; rig: CharacterRig } {
    const geo = getFamilyGeo();
    const { makeFacetedMat, addPart } = helpers;

    const baseStyle = helpers.CHARACTER_STYLES[FamilyMemberID.LOKE];
    const style: CharacterStyle = {
        ...baseStyle,
        skin: 0xe0b89e,
        hair: 0x4c392a,          // Short dark-brown buzzcut fade
        eyeColor: 0x2f9646,      // Sharp bright green eyes
        jacket: 0x232528,        // Open black zip-up hooded bomber jacket
        jacketAccent: 0x1a1c1f,
        shirt: 0x3a3e44,         // Dark charcoal inner t-shirt
        pants: 0x2c4266,         // Relaxed medium-dark blue jeans
        boots: 0x2d5b96,         // White & blue high-top sneakers
        bootSole: 0xeceff3,
        gloves: 0xe0b89e,        // Bare hands (NO ice forearm!)
        gloveCuff: undefined,
        hasIceArm: false,
        hasSneakers: false,
        hasOpenJacket: false,
        hasZipperTrim: false,
        hasHighCollar: false,
        lipColor: 0xbc8572,
    };

    const matJacket = makeFacetedMat(0x232528, 0.78, 0.04);
    matJacket.side = THREE.DoubleSide;
    const matRib = makeFacetedMat(0x181a1d, 0.86, 0.02);
    const matTee = makeFacetedMat(0x3a3e44, 0.84, 0.02);
    const matZip = makeFacetedMat(0x8a929c, 0.36, 0.50);
    const matJeans = makeFacetedMat(0x2c4266, 0.82, 0.02);
    const matSneakerWhite = makeFacetedMat(0xeceff3, 0.60, 0.04);
    const matSneakerBlue = makeFacetedMat(0x2d5b96, 0.64, 0.06);
    const matLace = makeFacetedMat(0x636b75, 0.82, 0.02);
    const matBuzzCrown = makeFacetedMat(0x4a3728, 0.86, 0.02);

    const hooks: CustomBuildHooks = {
        skipDefaultOuterwear: true,
        skipDefaultFootwear: true,
        skipDefaultFace: true,
        skipDefaultHair: true,
        skipNamePatch: true,

        onTorso: (torso: THREE.Group) => {
            // Recessed dark charcoal inner t-shirt torso
            addPart(torso, geo.lokeTeeTorso, matTee, 0, 0.40, 0.012);
            // Sculpted open-front blouson black bomber shell with sloped shoulders (NO boxy armor!)
            addPart(torso, geo.lokeBomberShell, matJacket, 0, 0.42, 0);

            // Subtle, thinner grey vertical zipper trims along both inner open edges + slanted welt pockets
            for (const s of [-1, 1]) {
                addPart(torso, geo.lokeZipperStrip, matZip, s * 0.105, 0.41, 0.214, 0, s * 0.35, 0);
                addPart(torso, geo.lokeWeltPocket, matRib, s * 0.245, 0.21, 0.175, 0.06, s * 0.48, s * -0.44);
            }

            // Ribbed black waist hem at bottom of bomber
            addPart(torso, geo.lokeRibbedHem, matRib, 0, 0.025, 0);

            // Fuller, deeper resting black hood behind neck & wrapping collar (docs/Loke.jpeg side profile!)
            addPart(torso, geo.lokeHoodRim, matJacket, 0, 0.810, -0.036, Math.PI * 0.52, 0, Math.PI * 0.75, 1.18, 1.10, 1.06);
            addPart(torso, geo.lokeHoodBack, matRib, 0, 0.745, -0.255, 0.26, 0, 0);
        },

        onArm: (_side, arm) => {
            // Ribbed black bomber wrist cuff above bare hands (clean sleeves, zero ice shards!)
            addPart(arm.elbow, geo.lokeRibbedCuff, matRib, 0, -0.345, 0);
        },

        onLeg: (_side, leg) => {
            // Wider relaxed-fit medium-dark blue jeans through thigh, knee & ankle gather
            addPart(leg.hip, geo.lokeJeansThigh, matJeans, 0, -0.29, 0);
            addPart(leg.knee, geo.lokeJeansShin, matJeans, 0, -0.25, 0);
            addPart(leg.knee, geo.lokeJeansCuff, matJeans, 0, -0.450, 0.005);

            // Classic White & Blue High-Top Sneakers with taller blue ankle collar (docs/Loke.jpeg!)
            addPart(leg.knee, geo.sneakerOutsole, matSneakerBlue, 0, -0.642, 0.048);
            addPart(leg.knee, geo.sneakerMidsole, matSneakerWhite, 0, -0.616, 0.048);
            addPart(leg.knee, geo.sneakerVampWhite, matSneakerWhite, 0, -0.554, 0.042, 0.08, 0, 0);
            addPart(leg.knee, geo.sneakerCollarBlue, matSneakerBlue, 0, -0.482, -0.012);
            addPart(leg.knee, geo.sneakerHeelBlue, matSneakerBlue, 0, -0.554, -0.048);
            addPart(leg.knee, geo.sneakerToeBlue, matSneakerBlue, 0, -0.594, 0.136, 0, 0, 0, 1.03, 0.94, 1.16);
            addPart(leg.knee, geo.sneakerTongueWhite, matSneakerWhite, 0, -0.488, 0.084, -0.24, 0, 0, 1, 1, 1, false);
            for (const s of [-1, 1]) {
                addPart(leg.knee, geo.sneakerEyestayBlue, matSneakerBlue, s * 0.056, -0.524, 0.092, 0.34, 0, 0, 1, 1, 1, false);
            }
            addPart(leg.knee, geo.sneakerLace, matLace, 0, -0.508, 0.104, 0.38, 0, 0, 1, 1, 1, false);
            addPart(leg.knee, geo.sneakerLace, matLace, 0, -0.534, 0.122, 0.38, 0, 0, 1, 1, 1, false);
            addPart(leg.knee, geo.sneakerLace, matLace, 0, -0.560, 0.140, 0.38, 0, 0, 1, 1, 1, false);
        },

        onHead: (head: THREE.Group) => {
            head.clear();
            const headTex = getCustomHeadTexture('loke', style.skin, style.hair);
            const matHead = makeFacetedMat(0xffffff, 0.66, 0.02, headTex);
            addPart(head, geo.headLoke, matHead, 0, 0, 0);

            // Clean flush buzzcut baked seamlessly onto headLoke (removed floating crown cap!)
            // Serious teenage face with sharp bright green eyes, cleaner thinner dark brows, clear nose & mouth
            buildCustomFace(head, 'loke', style.skin, 0x2f9646, 0x3c2c20, 0xa8705e, helpers);
        },
    };

    const built = helpers.buildArticulatedHuman(style, false, hooks);
    // Natural sloped bomber shoulder placement & relaxed A-pose overhang (eliminates boxy robot shoulders!)
    built.rig.leftShoulder.position.set(0.355, 0.66, 0);
    built.rig.rightShoulder.position.set(-0.355, 0.66, 0);
    built.rig.leftShoulder.rotation.z = 0.14;
    built.rig.rightShoulder.rotation.z = -0.14;
    return built;
}

// ============================================================================
// 3. JORDAN (docs/Jordan.jpeg)
// ============================================================================
function buildJordan(helpers: CharacterModelHelpers): { body: THREE.Group; rig: CharacterRig } {
    const geo = getFamilyGeo();
    const { makeFacetedMat, addPart } = helpers;

    const baseStyle = helpers.CHARACTER_STYLES[FamilyMemberID.JORDAN];
    const style: CharacterStyle = {
        ...baseStyle,
        skin: 0xecc6ad,
        hair: 0xb08d4e,          // Sandy-blonde bangs & side hair
        eyeColor: 0x7e8842,      // Big warm hazel-olive toddler eyes
        jacket: 0x253046,        // Navy-blue horizontal quilted puffer jacket
        jacketAccent: 0x202a3f,  // Subtle tonal depth (NO harsh zebra stripes!)
        shirt: 0x253046,
        pants: 0x282c32,         // Dark charcoal toddler trousers
        boots: 0x604d40,         // Brown toddler snow boots
        bootSole: 0x2b2522,
        bootCuff: 0x9aa2ab,      // Light-grey ankle boot cuffs
        gloves: 0x253a58,        // Dark navy mittens/gloves
        hasPufferBands: false,
        hasBeanie: false,
        hasPomPom: false,
        lipColor: 0xc88a7a,
        isChild: true,
    };

    // Cohesive deep quilted navy puffer tones (matches docs/Jordan.jpeg #253046 without zebra striping!)
    const matPuffer = makeFacetedMat(0x212b3f, 0.74, 0.04);
    const matPufferSubtle = makeFacetedMat(0x1d2638, 0.76, 0.04);
    const matZip = makeFacetedMat(0x161d2b, 0.55, 0.25);
    const matPants = makeFacetedMat(0x282c32, 0.82, 0.02);
    const matBangs = makeFacetedMat(0xb08d4e, 0.76, 0.02);
    const matMitten = makeFacetedMat(0x253a58, 0.76, 0.04);

    // Cohesive dark slate-grey ribbed pom-pom beanie (crown, cuff & pom-pom match in tone!)
    const matBeanieCrown = makeFacetedMat(0x4b5764, 0.86, 0.02);
    const matBeanieCuff = makeFacetedMat(0x404b57, 0.88, 0.02);
    const matPomPom = makeFacetedMat(0x4b5764, 0.88, 0.02);

    const hooks: CustomBuildHooks = {
        skipDefaultOuterwear: true,
        skipDefaultFootwear: true,
        skipDefaultFace: true,
        skipDefaultHair: true,
        skipNamePatch: true,

        onTorso: (torso: THREE.Group) => {
            // Chunky navy-blue horizontal quilted puffer jacket (5 soft faceted baffles, sloped top!)
            addPart(torso, geo.jordanBaffleTop, matPuffer, 0, 0.585, 0);
            addPart(torso, geo.jordanBaffleMid, matPufferSubtle, 0, 0.452, 0);
            addPart(torso, geo.jordanBaffleMid, matPuffer, 0, 0.318, 0);
            addPart(torso, geo.jordanBaffleBot, matPufferSubtle, 0, 0.184, 0);
            addPart(torso, geo.jordanBaffleBot, matPuffer, 0, 0.052, 0);

            // Central dark front zipper
            addPart(torso, geo.jordanZipper, matZip, 0, 0.33, 0.268);

            // Fuller cozy navy puffer hood resting behind neck & wrapping collar (docs/Jordan.jpeg side profile!)
            addPart(torso, geo.jordanHoodRim, matPuffer, 0, 0.695, -0.032, Math.PI * 0.52, 0, Math.PI * 0.75, 1.15, 1.08, 1.04);
            addPart(torso, geo.jordanHoodBack, matPufferSubtle, 0, 0.625, -0.265, 0.26, 0, 0);
        },

        onArm: (_side, arm) => {
            // Soft horizontal quilted puffer sleeve baffles
            addPart(arm.shoulder, geo.jordanSleeveBaffleUpper, matPuffer, 0, -0.10, 0);
            addPart(arm.shoulder, geo.jordanSleeveBaffleUpper, matPufferSubtle, 0, -0.24, 0);
            addPart(arm.elbow, geo.jordanSleeveBaffleLower, matPuffer, 0, -0.10, 0);
            addPart(arm.elbow, geo.jordanSleeveBaffleLower, matPufferSubtle, 0, -0.24, 0);
            // Rounder cozy navy toddler mittens
            addPart(arm.hand, geo.jordanMittenRound, matMitten, 0, -0.075, 0.005, 0, 0, 0, 0.92, 1.12, 0.84);
        },

        onLeg: (_side, leg) => {
            addPart(leg.hip, geo.jordanPantsThigh, matPants, 0, -0.29, 0);
            addPart(leg.knee, geo.jordanPantsShin, matPants, 0, -0.25, 0);
            buildFacetedWinterBoot(leg.knee, 0x604d40, 0x2b2522, null, 0x9aa2ab, false, helpers);
        },

        onHead: (head: THREE.Group) => {
            head.clear();
            const headTex = getCustomHeadTexture('jordan', style.skin, style.hair);
            const matHead = makeFacetedMat(0xffffff, 0.66, 0.02, headTex);
            addPart(head, geo.headJordan, matHead, 0, 0, 0);

            // Big adorable warm hazel-olive toddler eyes, rosy cheeks, button nose, sweet tiny mouth!
            buildCustomFace(head, 'jordan', style.skin, 0x7e8842, 0x967848, 0xc88a7a, helpers);

            // Sandy-blonde hair visible behind ears/nape under beanie in side profile (docs/Jordan.jpeg!)
            addPart(head, geo.jordanBackHair, matBangs, 0, 0.015, -0.010, 0, 0, 0, 0.99, 0.98, 1.01, false);

            // Chunky faceted sandy-blonde bangs peeking cleanly UNDER the front beanie cuff (zero cuff clipping; front/below ears stay 100% skin-colored!)
            addPart(head, geo.jordanBangTuft, matBangs, -0.115, 0.144, 0.288, 2.52, 0.26, 0.44, 1.04, 0.92, 0.70, false);
            addPart(head, geo.jordanBangTuft, matBangs, -0.042, 0.152, 0.312, 2.48, 0.10, 0.20, 1.20, 1.04, 0.74, false);
            addPart(head, geo.jordanBangTuft, matBangs, 0.036, 0.154, 0.314, 2.46, -0.08, -0.14, 1.24, 1.08, 0.76, false);
            addPart(head, geo.jordanBangTuft, matBangs, 0.108, 0.145, 0.292, 2.52, -0.24, -0.40, 1.06, 0.94, 0.70, false);

            // Cohesive dark slate-grey ribbed pom-pom beanie + cute faceted pom-pom perched slightly back!
            addPart(head, geo.beanieCrownChild, matBeanieCrown, 0, 0.082, -0.018, -0.22, 0, 0, 1.02, 1.02, 1.02);
            addPart(head, geo.beanieCuffChild, matBeanieCuff, 0, 0.132, -0.006, -0.22, 0, 0, 1.03, 1.0, 1.03);
            addPart(head, geo.pomPom, matPomPom, 0, 0.468, -0.112, 0.2, 0.4, 0.1, 1.15, 1.15, 1.15);
        },
    };

    const built = helpers.buildArticulatedHuman(style, false, hooks);

    // Authentic 2.5-year-old toddler proportions (head ~1/4 height, chunky torso, short sturdy legs, relaxed arms)
    built.rig.hips.position.y = -0.56;
    built.rig.leftHip.scale.set(1.08, 0.64, 1.08);
    built.rig.rightHip.scale.set(1.08, 0.64, 1.08);
    built.rig.leftShoulder.position.set(0.35, 0.56, 0);
    built.rig.rightShoulder.position.set(-0.35, 0.56, 0);
    built.rig.leftShoulder.rotation.z = 0.18;
    built.rig.rightShoulder.rotation.z = -0.18;
    built.rig.leftShoulder.scale.set(1.02, 0.78, 1.02);
    built.rig.rightShoulder.scale.set(1.02, 0.78, 1.02);
    built.rig.head.position.set(0, 1.08, 0.02);
    built.rig.head.scale.setScalar(1.22);

    return built;
}

/**
 * Custom faceted low-poly builders for Esmeralda, Loke, and Jordan.
 * Returns null for other family members so CharacterModels uses its default builder.
 */
export function buildCustomFamilyMember(
    id: FamilyMemberID,
    helpers: CharacterModelHelpers
): { body: THREE.Group; rig: CharacterRig } | null {
    if (id === FamilyMemberID.ESMERALDA) {
        return buildEsmeralda(helpers);
    }
    if (id === FamilyMemberID.LOKE) {
        return buildLoke(helpers);
    }
    if (id === FamilyMemberID.JORDAN) {
        return buildJordan(helpers);
    }
    return null;
}
