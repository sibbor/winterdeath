import * as THREE from 'three';
import * as BufferGeometryUtils from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { WildlifeSpecies, WildlifeRig } from '../../../types/WildlifeTypes';

// ============================================================================
// CACHED PROCEDURAL COAT TEXTURES (Generated ONCE — Zero-GC)
// ============================================================================
const _coatTextureCache: Record<string, THREE.CanvasTexture> = {};

function seededRand(seed: number): () => number {
    let s = seed >>> 0;
    return () => {
        s = (s * 1664525 + 1013904223) >>> 0;
        return s / 4294967296;
    };
}

/**
 * Authentic Border Collie / Siberian Husky Blue Merle coat texture for Pixel!
 * Silver-grey & soft white speckled base with organic charcoal/black merle patches.
 */
export function getPixelMerleTexture(): THREE.CanvasTexture {
    if (_coatTextureCache.pixel_merle) return _coatTextureCache.pixel_merle;
    if (typeof document === 'undefined') return new THREE.CanvasTexture(undefined as any);

    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    const rand = seededRand(42071);

    // Base cool silver-grey merle fur
    ctx.fillStyle = '#aeb4bc';
    ctx.fillRect(0, 0, size, size);

    // Soft lighter silver/white mottling
    for (let i = 0; i < 160; i++) {
        const x = rand() * size;
        const y = rand() * size;
        const r = 6 + rand() * 22;
        const g = ctx.createRadialGradient(x, y, 1, x, y, r);
        g.addColorStop(0, 'rgba(232, 236, 240, 0.55)');
        g.addColorStop(1, 'rgba(232, 236, 240, 0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
    }

    // Medium slate-grey dapples
    for (let i = 0; i < 140; i++) {
        const x = rand() * size;
        const y = rand() * size;
        const rx = 5 + rand() * 14;
        const ry = 4 + rand() * 12;
        ctx.fillStyle = `rgba(92, 98, 108, ${0.32 + rand() * 0.35})`;
        ctx.beginPath();
        ctx.ellipse(x, y, rx, ry, rand() * Math.PI, 0, Math.PI * 2);
        ctx.fill();
    }

    // Characteristic bold black/charcoal merle patches
    for (let i = 0; i < 55; i++) {
        const x = rand() * size;
        const y = rand() * size;
        const rx = 5 + rand() * 18;
        const ry = 4 + rand() * 14;
        ctx.fillStyle = `rgba(22, 24, 28, ${0.65 + rand() * 0.30})`;
        ctx.beginPath();
        ctx.ellipse(x, y, rx, ry, rand() * Math.PI, 0, Math.PI * 2);
        ctx.fill();
    }

    // Fine speckled merle dots & subtle fur strokes
    for (let i = 0; i < 420; i++) {
        const x = rand() * size;
        const y = rand() * size;
        const dark = rand() > 0.42;
        ctx.fillStyle = dark ? 'rgba(20, 22, 26, 0.55)' : 'rgba(240, 242, 245, 0.45)';
        ctx.fillRect(x, y, 2 + rand() * 3, 1.5 + rand() * 2.5);
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.userData.isSharedAsset = true;
    _coatTextureCache.pixel_merle = tex;
    return tex;
}

function getSpottedFurTexture(key: string, baseHex: string, spotHex: string, spotCount: number, seed: number): THREE.CanvasTexture {
    if (_coatTextureCache[key]) return _coatTextureCache[key];
    if (typeof document === 'undefined') return new THREE.CanvasTexture(undefined as any);

    const size = 128;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    const rand = seededRand(seed);

    ctx.fillStyle = baseHex;
    ctx.fillRect(0, 0, size, size);

    // Subtle fur grain
    for (let i = 0; i < 240; i++) {
        const x = rand() * size;
        const y = rand() * size;
        ctx.fillStyle = rand() > 0.5 ? 'rgba(255,255,255,0.07)' : 'rgba(0,0,0,0.08)';
        ctx.fillRect(x, y, 2, 5 + rand() * 4);
    }

    // Spots / rosettes
    for (let i = 0; i < spotCount; i++) {
        const x = rand() * size;
        const y = rand() * size;
        const r = 2.5 + rand() * 4.5;
        ctx.fillStyle = spotHex;
        ctx.beginPath();
        ctx.ellipse(x, y, r, r * (0.7 + rand() * 0.5), rand() * Math.PI, 0, Math.PI * 2);
        ctx.fill();
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.userData.isSharedAsset = true;
    _coatTextureCache[key] = tex;
    return tex;
}

// ============================================================================
// SHARED MATERIALS & EYE-SHINE HELPERS
// ============================================================================
function createEyeShineMaterial(colorHex: number): THREE.MeshBasicMaterial {
    return new THREE.MeshBasicMaterial({
        color: colorHex,
        transparent: true,
        opacity: 0.0, // Dynamically driven by flashlight cone in WildlifeSystem!
        blending: THREE.AdditiveBlending,
        depthWrite: false
    });
}

function addEyeWithShine(
    parent: THREE.Object3D,
    x: number, y: number, z: number,
    radius: number,
    irisColor: number,
    shineColor: number,
    eyeShineMeshes: THREE.Mesh[],
    addPupil = true
) {
    const eyeMat = new THREE.MeshStandardMaterial({
        color: irisColor,
        emissive: irisColor,
        emissiveIntensity: 0.22,
        roughness: 0.15,
        metalness: 0.1
    });
    const eye = new THREE.Mesh(new THREE.SphereGeometry(radius, 8, 8), eyeMat);
    eye.position.set(x, y, z);
    parent.add(eye);

    if (addPupil) {
        const pupil = new THREE.Mesh(
            new THREE.SphereGeometry(radius * 0.52, 6, 6),
            new THREE.MeshBasicMaterial({ color: 0x09090b })
        );
        pupil.position.set(0, 0, radius * 0.62);
        eye.add(pupil);
    }

    // Reflective tapetum lucidum glint mesh (lights up bright when flashlight hits the animal!)
    const shine = new THREE.Mesh(
        new THREE.SphereGeometry(radius * 1.38, 6, 6),
        createEyeShineMaterial(shineColor)
    );
    shine.position.set(0, 0, radius * 0.35);
    eye.add(shine);
    eyeShineMeshes.push(shine);
}

// ============================================================================
// FAMILY PETS: PIXEL, SOTIS, PANTER (Standing + Curled-up Campfire Pose)
// ============================================================================

/**
 * PIXEL — Male Border Collie / Siberian Husky (Blue Merle)
 * Single unified articulated character model used everywhere (Camp, World & Model Viewer!).
 * Right eye: bright ice-blue (#7fd8ff) with dark merle eye patch.
 * Left eye: warm amber-brown (#b86e22).
 * White chest, socks/paws, muzzle, white-tipped fluffy tail, mustard bandana.
 * Full articulated rig (bodyPivot, neckPivot, jaw, tongue, earL, earR, 4 legs w/ knees, tail, mouthAttach)
 * supporting all 14 PixelAnimator behaviors!
 */
export function createPixelModel(): THREE.Group {
    const root = new THREE.Group();
    const eyeShineMeshes: THREE.Mesh[] = [];

    const merleTex = getPixelMerleTexture();
    const merleMat = new THREE.MeshStandardMaterial({ map: merleTex, roughness: 0.85 });
    const whiteFurMat = new THREE.MeshStandardMaterial({ color: 0xeaecef, roughness: 0.88 });
    const darkFurMat = new THREE.MeshStandardMaterial({ color: 0x1c1e22, roughness: 0.85 });
    const noseMat = new THREE.MeshStandardMaterial({ color: 0x121215, roughness: 0.35, metalness: 0.1 });
    const tongueMat = new THREE.MeshStandardMaterial({ color: 0xe07484, roughness: 0.55 });

    // Body pivot at standing hip height (0.44m) — sleek athletic Border Collie / Husky proportions!
    const bodyPivot = new THREE.Group();
    bodyPivot.position.set(0, 0.44, 0);
    bodyPivot.userData.isBody = true;
    root.add(bodyPivot);

    // 1. Sleek deep chest (front ribcage) — narrow laterally, athletic depth (NO barrel!)
    const chestCore = new THREE.Mesh(new THREE.CapsuleGeometry(0.112, 0.18, 6, 12), merleMat);
    chestCore.rotation.x = Math.PI / 2;
    chestCore.scale.set(0.92, 1.0, 1.08);
    chestCore.position.set(0, 0.01, 0.11);
    chestCore.castShadow = true;
    bodyPivot.add(chestCore);

    // White chest ruff (sleek, no scarf/bandana!)
    const chestWhite = new THREE.Mesh(new THREE.SphereGeometry(0.105, 10, 8), whiteFurMat);
    chestWhite.scale.set(0.88, 1.06, 0.90);
    chestWhite.position.set(0, -0.01, 0.21);
    bodyPivot.add(chestWhite);

    // 2. Articulated Rear Spine / Waist + Hindquarters (tucked athletic waist, curves in Vila & flexes in Gallop!)
    const rearPivot = new THREE.Group();
    rearPivot.position.set(0, 0.015, 0.02);
    bodyPivot.add(rearPivot);

    const waist = new THREE.Mesh(new THREE.CylinderGeometry(0.088, 0.106, 0.22, 10), merleMat);
    waist.rotation.x = Math.PI / 2;
    waist.scale.set(0.90, 1.0, 0.96);
    waist.position.set(0, 0.012, -0.10);
    waist.castShadow = true;
    rearPivot.add(waist);

    const pelvis = new THREE.Mesh(new THREE.SphereGeometry(0.104, 10, 8), merleMat);
    pelvis.scale.set(0.90, 0.98, 1.18);
    pelvis.position.set(0, 0.005, -0.21);
    pelvis.castShadow = true;
    rearPivot.add(pelvis);

    // 3. Articulated Neck + Head (real neck cylinder so nose easily reaches ground without lifting hind legs!)
    const neckPivot = new THREE.Group();
    neckPivot.position.set(0, 0.06, 0.23);
    bodyPivot.add(neckPivot);

    const neckMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.088, 0.21, 9), merleMat);
    neckMesh.rotation.x = 0.42;
    neckMesh.position.set(0, 0.08, 0.055);
    neckMesh.castShadow = true;
    neckPivot.add(neckMesh);

    const neckFrontWhite = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.070, 0.18, 8), whiteFurMat);
    neckFrontWhite.rotation.x = 0.42;
    neckFrontWhite.position.set(0, 0.065, 0.078);
    neckPivot.add(neckFrontWhite);

    const headGroup = new THREE.Group();
    headGroup.position.set(0, 0.165, 0.115);
    neckPivot.add(headGroup);

    const cranium = new THREE.Mesh(new THREE.DodecahedronGeometry(0.122, 1), merleMat);
    cranium.scale.set(0.92, 0.90, 1.08);
    cranium.castShadow = true;
    headGroup.add(cranium);

    // Dark merle patch around right ice-blue eye (-X when facing +Z)
    const eyePatch = new THREE.Mesh(new THREE.SphereGeometry(0.046, 8, 8), darkFurMat);
    eyePatch.scale.set(0.85, 0.9, 0.4);
    eyePatch.position.set(-0.050, 0.016, 0.100);
    headGroup.add(eyePatch);

    // Upper muzzle (white, tapered)
    const upperMuzzle = new THREE.Mesh(new THREE.BoxGeometry(0.076, 0.042, 0.145), whiteFurMat);
    upperMuzzle.position.set(0, -0.010, 0.122);
    headGroup.add(upperMuzzle);

    const nose = new THREE.Mesh(new THREE.SphereGeometry(0.023, 8, 8), noseMat);
    nose.scale.set(1.2, 0.85, 0.9);
    nose.position.set(0, 0.002, 0.195);
    headGroup.add(nose);

    // Articulated Lower Jaw + Pink Tongue
    const jawPivot = new THREE.Group();
    jawPivot.position.set(0, -0.036, 0.060);
    const lowerJaw = new THREE.Mesh(new THREE.BoxGeometry(0.062, 0.024, 0.118), whiteFurMat);
    lowerJaw.position.set(0, -0.008, 0.055);
    jawPivot.add(lowerJaw);

    const tongue = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.012, 0.085), tongueMat);
    tongue.position.set(0, 0.005, 0.064);
    tongue.visible = false;
    jawPivot.add(tongue);
    headGroup.add(jawPivot);

    // Mouth attachment point for holding toy ball
    const mouthAttach = new THREE.Group();
    mouthAttach.position.set(0, -0.028, 0.19);
    headGroup.add(mouthAttach);

    // Heterochromia: Right eye (-X) = Ice-Blue, Left eye (+X) = Amber-Brown
    addEyeWithShine(headGroup, -0.048, 0.022, 0.108, 0.019, 0x7fd8ff, 0x99eeff, eyeShineMeshes);
    addEyeWithShine(headGroup, 0.048, 0.022, 0.108, 0.019, 0xb86e22, 0xffcc77, eyeShineMeshes);

    // Articulated semi-flopped Border Collie ears
    const earGeo = new THREE.ConeGeometry(0.044, 0.115, 5);
    const earR = new THREE.Group();
    earR.position.set(-0.084, 0.090, -0.01);
    const earRMesh = new THREE.Mesh(earGeo, darkFurMat);
    earRMesh.position.set(-0.01, 0.045, 0);
    earRMesh.rotation.set(0.25, 0, 0.50);
    earR.add(earRMesh);
    headGroup.add(earR);

    const earL = new THREE.Group();
    earL.position.set(0.084, 0.090, -0.01);
    const earLMesh = new THREE.Mesh(earGeo, darkFurMat);
    earLMesh.position.set(0.01, 0.045, 0);
    earLMesh.rotation.set(0.25, 0, -0.50);
    earL.add(earLMesh);
    headGroup.add(earL);

    // 4 Sleek Articulated Legs:
    // - Front legs (attached to chest/bodyPivot): 2-segment (shoulder/hip -> elbow/knee -> paw)
    // - Hind legs  (attached to rearPivot):       3-segment Z-leg (hip -> thigh -> stifle/knee -> tibia -> HOCK -> metatarsus + paw)
    const upperLegGeo = new THREE.CylinderGeometry(0.036, 0.029, 0.21, 7);
    const lowerLegGeo = new THREE.CylinderGeometry(0.027, 0.022, 0.19, 7);
    const hindThighGeo = new THREE.CylinderGeometry(0.046, 0.034, 0.17, 7);
    const hindTibiaGeo = new THREE.CylinderGeometry(0.031, 0.024, 0.16, 7);
    const hindMetaGeo = new THREE.CylinderGeometry(0.023, 0.020, 0.15, 7);
    const pawGeo = new THREE.SphereGeometry(0.028, 6, 6);

    const makeFrontLeg = (x: number, y: number, z: number) => {
        const hip = new THREE.Group();
        hip.position.set(x, y, z);
        const upper = new THREE.Mesh(upperLegGeo, merleMat);
        upper.position.y = -0.105;
        upper.castShadow = true;
        hip.add(upper);

        const knee = new THREE.Group();
        knee.position.set(0, -0.20, 0);
        const lower = new THREE.Mesh(lowerLegGeo, whiteFurMat);
        lower.position.y = -0.095;
        lower.castShadow = true;
        knee.add(lower);

        const paw = new THREE.Mesh(pawGeo, whiteFurMat);
        paw.scale.set(1.0, 0.65, 1.3);
        paw.position.set(0, -0.19, 0.016);
        knee.add(paw);

        hip.add(knee);
        bodyPivot.add(hip);
        return { hip, knee };
    };

    const makeHindLeg = (x: number, y: number, z: number) => {
        const hip = new THREE.Group();
        hip.position.set(x, y, z);
        hip.rotation.x = -0.28;
        const thigh = new THREE.Mesh(hindThighGeo, merleMat);
        thigh.position.y = -0.085;
        thigh.castShadow = true;
        hip.add(thigh);

        const knee = new THREE.Group();
        knee.position.set(0, -0.16, 0);
        knee.rotation.x = 0.68;
        const tibia = new THREE.Mesh(hindTibiaGeo, merleMat);
        tibia.position.y = -0.08;
        tibia.castShadow = true;
        knee.add(tibia);

        const hock = new THREE.Group();
        hock.position.set(0, -0.155, 0);
        hock.rotation.x = -0.40;
        const meta = new THREE.Mesh(hindMetaGeo, whiteFurMat);
        meta.position.y = -0.075;
        meta.castShadow = true;
        hock.add(meta);

        const paw = new THREE.Mesh(pawGeo, whiteFurMat);
        paw.scale.set(1.0, 0.65, 1.3);
        paw.position.set(0, -0.145, 0.016);
        hock.add(paw);

        knee.add(hock);
        hip.add(knee);
        rearPivot.add(hip);
        return { hip, knee, hock };
    };

    const legFL = makeFrontLeg(0.082, -0.04, 0.17);
    const legFR = makeFrontLeg(-0.082, -0.04, 0.17);
    const legBL = makeHindLeg(0.080, -0.03, -0.20);
    const legBR = makeHindLeg(-0.080, -0.03, -0.20);

    // Articulated fluffy merle/black tail with white tip (attached to rearPivot so it follows spine curve!)
    const tailPivot = new THREE.Group();
    tailPivot.position.set(0, 0.035, -0.29);
    const tailShaft = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.042, 0.27, 7), darkFurMat);
    tailShaft.rotation.x = -0.75;
    tailShaft.position.set(0, 0.075, -0.095);
    tailPivot.add(tailShaft);
    const tailTip = new THREE.Mesh(new THREE.ConeGeometry(0.034, 0.11, 7), whiteFurMat);
    tailTip.rotation.x = -0.95;
    tailTip.position.set(0, 0.17, -0.21);
    tailPivot.add(tailTip);
    rearPivot.add(tailPivot);

    // Interactive animation props (hidden by default, toggled cleanly by PixelAnimator!)
    const bowlGroup = new THREE.Group();
    bowlGroup.position.set(0, 0.05, 0.62);
    const bowlOuter = new THREE.Mesh(
        new THREE.CylinderGeometry(0.13, 0.16, 0.09, 12),
        new THREE.MeshStandardMaterial({ color: 0x9ca3af, metalness: 0.7, roughness: 0.3 })
    );
    bowlGroup.add(bowlOuter);
    const bowlFillFood = new THREE.Mesh(
        new THREE.CircleGeometry(0.115, 12),
        new THREE.MeshStandardMaterial({ color: 0x6b3f1f, roughness: 0.9 })
    );
    bowlFillFood.rotation.x = -Math.PI / 2;
    bowlFillFood.position.y = 0.038;
    bowlGroup.add(bowlFillFood);
    const bowlFillWater = new THREE.Mesh(
        new THREE.CircleGeometry(0.115, 12),
        new THREE.MeshStandardMaterial({ color: 0x38bdf8, roughness: 0.1, metalness: 0.35 })
    );
    bowlFillWater.rotation.x = -Math.PI / 2;
    bowlFillWater.position.y = 0.040;
    bowlFillWater.visible = false;
    bowlGroup.add(bowlFillWater);
    bowlGroup.visible = false;
    root.add(bowlGroup);

    const toyBall = new THREE.Mesh(
        new THREE.SphereGeometry(0.072, 12, 10),
        new THREE.MeshStandardMaterial({ color: 0xfacc15, emissive: 0x713f12, emissiveIntensity: 0.25, roughness: 0.4 })
    );
    toyBall.castShadow = true;
    toyBall.visible = false;
    root.add(toyBall);

    const rig: WildlifeRig = {
        head: neckPivot,
        tail: tailPivot,
        legs: [legFL.hip, legFR.hip, legBL.hip, legBR.hip],
        legKnees: [legFL.knee, legFR.knee, legBL.knee, legBR.knee],
        hindHocks: [legBL.hock, legBR.hock],
        eyeShineMeshes
    };
    root.userData.wildlifeRig = rig;
    root.userData.pixelRig = {
        root,
        bodyPivot,
        rearPivot,
        neckPivot,
        headGroup,
        jawPivot,
        tongue,
        mouthAttach,
        earL,
        earR,
        legFL,
        legFR,
        legBL,
        legBR,
        tailPivot,
        bowlGroup,
        bowlFillFood,
        bowlFillWater,
        toyBall
    };
    return root;
}

/**
 * Shared anatomical quadruped leg builder:
 * - Front legs (FL, FR): 2 segments (shoulder/hip -> elbow/knee -> paw/hoof)
 * - Hind legs  (BL, BR): 3 segments Z-leg (hip -> thigh -> stifle/knee -> tibia -> HOCK (hasled) -> metatarsus + paw/hoof!)
 * Populates rig.legs [FL, FR, BL, BR], rig.legKnees [FL, FR, BL, BR], and rig.hindHocks [BL, BR].
 */
function addQuadrupedLegs(
    root: THREE.Group,
    rig: WildlifeRig,
    cfg: {
        frontX: number; frontY: number; frontZ: number;
        hindX: number; hindY: number; hindZ: number;
        legLen: number;
        radiusTop: number;
        radiusBot: number;
        upperMat: THREE.Material;
        lowerMat: THREE.Material;
        hoofMat?: THREE.Material;
        hoofHeight?: number;
        hindParent?: THREE.Object3D;
    }
): void {
    rig.legs = [];
    rig.legKnees = [];
    rig.hindHocks = [];

    const fUpperLen = cfg.legLen * 0.50;
    const fLowerLen = cfg.legLen * 0.50;
    const hThighLen = cfg.legLen * 0.38;
    const hTibiaLen = cfg.legLen * 0.36;
    const hMetaLen  = cfg.legLen * 0.32;
    const midR = (cfg.radiusTop + cfg.radiusBot) * 0.52;

    const fUpperGeo = new THREE.CylinderGeometry(cfg.radiusTop, midR, fUpperLen, 7);
    const fLowerGeo = new THREE.CylinderGeometry(midR * 0.92, cfg.radiusBot, fLowerLen, 7);
    const hThighGeo = new THREE.CylinderGeometry(cfg.radiusTop * 1.18, midR, hThighLen, 7);
    const hTibiaGeo = new THREE.CylinderGeometry(midR * 0.96, cfg.radiusBot * 1.05, hTibiaLen, 7);
    const hMetaGeo  = new THREE.CylinderGeometry(cfg.radiusBot * 1.02, cfg.radiusBot * 0.92, hMetaLen, 7);
    const hoofGeo = cfg.hoofMat && cfg.hoofHeight
        ? new THREE.CylinderGeometry(cfg.radiusBot * 1.02, cfg.radiusBot * 1.24, cfg.hoofHeight, 6)
        : null;

    // Front legs: [0] = FL (-X), [1] = FR (+X)
    for (const side of [-1, 1]) {
        const hip = new THREE.Group();
        hip.position.set(side * cfg.frontX, cfg.frontY, cfg.frontZ);
        hip.rotation.x = 0.06;
        const upper = new THREE.Mesh(fUpperGeo, cfg.upperMat);
        upper.position.y = -fUpperLen * 0.5;
        upper.castShadow = true;
        hip.add(upper);

        const knee = new THREE.Group();
        knee.position.set(0, -fUpperLen, 0);
        knee.rotation.x = -0.06;
        const lower = new THREE.Mesh(fLowerGeo, cfg.lowerMat);
        lower.position.y = -fLowerLen * 0.5;
        lower.castShadow = true;
        knee.add(lower);

        if (hoofGeo && cfg.hoofMat && cfg.hoofHeight) {
            const hoof = new THREE.Mesh(hoofGeo, cfg.hoofMat);
            hoof.position.y = -fLowerLen - cfg.hoofHeight * 0.35;
            knee.add(hoof);
        }

        hip.add(knee);
        root.add(hip);
        rig.legs.push(hip);
        rig.legKnees.push(knee);
    }

    // Hind legs: [2] = BL (-X), [3] = BR (+X) — Z-shaped with prominent backward-pointing hock!
    const hindContainer = cfg.hindParent || root;
    const hindOffY = cfg.hindParent ? cfg.hindParent.position.y : 0;
    const hindOffZ = cfg.hindParent ? cfg.hindParent.position.z : 0;
    for (const side of [-1, 1]) {
        const hip = new THREE.Group();
        hip.position.set(side * cfg.hindX, cfg.hindY - hindOffY, cfg.hindZ - hindOffZ);
        hip.rotation.x = -0.26;
        const thigh = new THREE.Mesh(hThighGeo, cfg.upperMat);
        thigh.position.y = -hThighLen * 0.5;
        thigh.castShadow = true;
        hip.add(thigh);

        const knee = new THREE.Group();
        knee.position.set(0, -hThighLen, 0);
        knee.rotation.x = 0.64;
        const tibia = new THREE.Mesh(hTibiaGeo, cfg.upperMat);
        tibia.position.y = -hTibiaLen * 0.5;
        tibia.castShadow = true;
        knee.add(tibia);

        const hock = new THREE.Group();
        hock.position.set(0, -hTibiaLen, 0);
        hock.rotation.x = -0.38;
        const meta = new THREE.Mesh(hMetaGeo, cfg.lowerMat);
        meta.position.y = -hMetaLen * 0.5;
        meta.castShadow = true;
        hock.add(meta);

        if (hoofGeo && cfg.hoofMat && cfg.hoofHeight) {
            const hoof = new THREE.Mesh(hoofGeo, cfg.hoofMat);
            hoof.position.y = -hMetaLen - cfg.hoofHeight * 0.35;
            hock.add(hoof);
        }

        knee.add(hock);
        hip.add(knee);
        hindContainer.add(hip);
        rig.legs.push(hip);
        rig.legKnees.push(knee);
        rig.hindHocks.push(hock);
    }
}

/**
 * Detailed Cat builder — used for Sotis (short-haired slate grey, yellow eyes),
 * Panter (long-haired fluffy black, yellow eyes), and stray/wild cats.
 */
export function createCatModel(opts: {
    coatColor: number;
    eyeColor?: number;
    longHair?: boolean;
    curledUp?: boolean;
    tabby?: boolean;
}): THREE.Group {
    const root = new THREE.Group();
    const rig: WildlifeRig = { legs: [], eyeShineMeshes: [] };

    const furMat = opts.tabby
        ? new THREE.MeshStandardMaterial({
            map: getSpottedFurTexture(`cat_${opts.coatColor}`, `#${opts.coatColor.toString(16).padStart(6, '0')}`, 'rgba(30,22,16,0.38)', 28, opts.coatColor),
            roughness: 0.85
        })
        : new THREE.MeshStandardMaterial({
            color: opts.coatColor,
            roughness: opts.longHair ? 0.94 : 0.78
        });

    const earInnerMat = new THREE.MeshStandardMaterial({ color: opts.coatColor < 0x333333 ? 0x352c2f : 0x8f7a82, roughness: 0.85 });
    const noseMat = new THREE.MeshStandardMaterial({ color: opts.coatColor < 0x333333 ? 0x101012 : 0x3c3e44, roughness: 0.4 });
    const eyeHex = opts.eyeColor ?? 0xd8cf4a;

    if (opts.curledUp) {
        const bodyGroup = new THREE.Group();
        bodyGroup.userData.isBody = true;

        const r = opts.longHair ? 0.19 : 0.165;
        const body = new THREE.Mesh(new THREE.SphereGeometry(r, 12, 10), furMat);
        body.scale.set(1.22, 0.72, 1.05);
        body.position.set(0, r * 0.65, 0);
        body.castShadow = true;
        bodyGroup.add(body);

        if (opts.longHair) {
            // Extra fluffy ruff for Panter
            const ruff = new THREE.Mesh(new THREE.DodecahedronGeometry(0.14, 1), furMat);
            ruff.scale.set(1.15, 0.85, 1.0);
            ruff.position.set(0.06, 0.13, 0.10);
            bodyGroup.add(ruff);
        }

        const headGroup = new THREE.Group();
        headGroup.position.set(0.11, 0.21, 0.14);
        headGroup.rotation.set(0.05, -0.35, 0);

        const head = new THREE.Mesh(new THREE.SphereGeometry(opts.longHair ? 0.115 : 0.102, 10, 10), furMat);
        head.scale.set(1.06, 0.92, 0.95);
        head.castShadow = true;
        headGroup.add(head);

        const muzzle = new THREE.Mesh(new THREE.SphereGeometry(0.042, 8, 6), furMat);
        muzzle.scale.set(1.15, 0.8, 0.9);
        muzzle.position.set(0, -0.022, 0.088);
        headGroup.add(muzzle);

        const nose = new THREE.Mesh(new THREE.ConeGeometry(0.016, 0.018, 3), noseMat);
        nose.rotation.x = Math.PI / 2;
        nose.position.set(0, -0.012, 0.125);
        headGroup.add(nose);

        // Pointed cat ears
        const earGeo = new THREE.ConeGeometry(0.038, 0.09, 4);
        const earL = new THREE.Mesh(earGeo, furMat);
        earL.position.set(-0.065, 0.095, 0);
        earL.rotation.z = 0.22;
        headGroup.add(earL);

        const earR = new THREE.Mesh(earGeo, furMat);
        earR.position.set(0.065, 0.095, 0);
        earR.rotation.z = -0.22;
        headGroup.add(earR);

        // Bright yellow eyes
        addEyeWithShine(headGroup, -0.042, 0.016, 0.088, 0.019, eyeHex, 0xd8ff66, rig.eyeShineMeshes!);
        addEyeWithShine(headGroup, 0.042, 0.016, 0.088, 0.019, eyeHex, 0xd8ff66, rig.eyeShineMeshes!);

        bodyGroup.add(headGroup);
        rig.head = headGroup;

        // Curled tail wrapping around body
        const tail = new THREE.Mesh(new THREE.TorusGeometry(0.18, opts.longHair ? 0.042 : 0.026, 6, 12, Math.PI * 0.95), furMat);
        tail.rotation.x = Math.PI / 2;
        tail.rotation.z = 1.1;
        tail.position.set(0, 0.06, 0.02);
        bodyGroup.add(tail);
        rig.tail = tail;

        root.add(bodyGroup);
        root.userData.wildlifeRig = rig;
        root.userData.isCurledPet = true;
        return root;
    }

    // Standing / prowling cat with articulated rear spine for feline flex
    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(opts.longHair ? 0.125 : 0.10, 0.16, 6, 10), furMat);
    torso.rotation.x = Math.PI / 2;
    torso.position.set(0, 0.27, 0.06);
    torso.castShadow = true;
    root.add(torso);

    const catRear = new THREE.Group();
    catRear.position.set(0, 0.27, 0.0);
    const catPelvis = new THREE.Mesh(new THREE.CapsuleGeometry(opts.longHair ? 0.115 : 0.095, 0.14, 6, 10), furMat);
    catPelvis.rotation.x = Math.PI / 2;
    catPelvis.position.set(0, 0, -0.09);
    catPelvis.castShadow = true;
    catRear.add(catPelvis);
    root.add(catRear);
    rig.rearSpine = catRear;

    if (opts.longHair) {
        const chestFluff = new THREE.Mesh(new THREE.DodecahedronGeometry(0.13, 1), furMat);
        chestFluff.position.set(0, 0.28, 0.14);
        root.add(chestFluff);
    }

    const headGroup = new THREE.Group();
    headGroup.position.set(0, 0.37, 0.22);

    const head = new THREE.Mesh(new THREE.SphereGeometry(opts.longHair ? 0.115 : 0.10, 10, 10), furMat);
    head.scale.set(1.06, 0.92, 0.96);
    head.castShadow = true;
    headGroup.add(head);

    const muzzle = new THREE.Mesh(new THREE.SphereGeometry(0.04, 8, 6), furMat);
    muzzle.scale.set(1.15, 0.8, 0.9);
    muzzle.position.set(0, -0.022, 0.088);
    headGroup.add(muzzle);

    const nose = new THREE.Mesh(new THREE.ConeGeometry(0.015, 0.016, 3), noseMat);
    nose.rotation.x = Math.PI / 2;
    nose.position.set(0, -0.012, 0.122);
    headGroup.add(nose);

    const earGeo = new THREE.ConeGeometry(0.038, 0.095, 4);
    const earInnerGeo = new THREE.ConeGeometry(0.022, 0.06, 4);
    for (const side of [-1, 1]) {
        const ear = new THREE.Mesh(earGeo, furMat);
        ear.position.set(side * 0.062, 0.095, 0);
        ear.rotation.z = -side * 0.2;
        headGroup.add(ear);
        const inner = new THREE.Mesh(earInnerGeo, earInnerMat);
        inner.position.set(side * 0.062, 0.092, 0.015);
        inner.rotation.z = -side * 0.2;
        headGroup.add(inner);
    }

    addEyeWithShine(headGroup, -0.042, 0.016, 0.086, 0.019, eyeHex, 0xd8ff66, rig.eyeShineMeshes!);
    addEyeWithShine(headGroup, 0.042, 0.016, 0.086, 0.019, eyeHex, 0xd8ff66, rig.eyeShineMeshes!);

    root.add(headGroup);
    rig.head = headGroup;

    // 4 anatomically articulated legs (front: 2-seg; hind: 3-seg Z-leg on articulated rearSpine!)
    addQuadrupedLegs(root, rig, {
        frontX: 0.065, frontY: 0.22, frontZ: 0.12,
        hindX: 0.065, hindY: 0.23, hindZ: -0.12,
        legLen: 0.22, radiusTop: 0.028, radiusBot: 0.020,
        upperMat: furMat, lowerMat: furMat,
        hindParent: catRear
    });

    // Tail (attached to rearSpine so it flexes with hindquarters!)
    const tailPivot = new THREE.Group();
    tailPivot.position.set(0, 0.03, -0.18);
    const tail = new THREE.Mesh(
        new THREE.CylinderGeometry(opts.longHair ? 0.038 : 0.018, opts.longHair ? 0.045 : 0.024, 0.32, 7),
        furMat
    );
    tail.rotation.x = -0.65;
    tail.position.set(0, 0.12, -0.10);
    tailPivot.add(tail);
    catRear.add(tailPivot);
    rig.tail = tailPivot;

    root.userData.wildlifeRig = rig;
    return root;
}

export function createSotisModel(curledUp = false): THREE.Group {
    return createCatModel({ coatColor: 0x6b717a, eyeColor: 0xd8cf4a, longHair: false, curledUp });
}

export function createPanterModel(curledUp = false): THREE.Group {
    return createCatModel({ coatColor: 0x16171c, eyeColor: 0xe6d644, longHair: true, curledUp });
}

// ============================================================================
// WILDLIFE SPECIES MODELS (7 NORDIC SPECIES)
// ============================================================================

/** LODJUR (Lynx) — Spotted tawny Nordic feline with ear tufts & bobtail */
function createLynxModel(): THREE.Group {
    const root = new THREE.Group();
    const rig: WildlifeRig = { legs: [], eyeShineMeshes: [] };

    const furMat = new THREE.MeshStandardMaterial({
        map: getSpottedFurTexture('lynx_fur', '#b8946c', 'rgba(46, 32, 22, 0.52)', 48, 901),
        roughness: 0.88
    });
    const creamMat = new THREE.MeshStandardMaterial({ color: 0xe6dac8, roughness: 0.9 });
    const darkMat = new THREE.MeshStandardMaterial({ color: 0x1c1816, roughness: 0.8 });

    // Sleek athletic lynx chest + articulated rear spine for explosive feline bounds!
    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.185, 0.26, 6, 12), furMat);
    torso.rotation.x = Math.PI / 2;
    torso.position.set(0, 0.56, 0.11);
    torso.castShadow = true;
    root.add(torso);

    const lynxRear = new THREE.Group();
    lynxRear.position.set(0, 0.56, 0.0);
    const lynxPelvis = new THREE.Mesh(new THREE.CapsuleGeometry(0.175, 0.24, 6, 10), furMat);
    lynxPelvis.rotation.x = Math.PI / 2;
    lynxPelvis.position.set(0, 0.01, -0.14);
    lynxPelvis.castShadow = true;
    lynxRear.add(lynxPelvis);
    root.add(lynxRear);
    rig.rearSpine = lynxRear;

    const belly = new THREE.Mesh(new THREE.SphereGeometry(0.18, 8, 8), creamMat);
    belly.scale.set(0.9, 0.65, 1.55);
    belly.position.set(0, 0.45, 0.02);
    root.add(belly);

    const headGroup = new THREE.Group();
    headGroup.position.set(0, 0.72, 0.36);

    const head = new THREE.Mesh(new THREE.DodecahedronGeometry(0.165, 1), furMat);
    head.scale.set(1.08, 0.95, 0.98);
    head.castShadow = true;
    headGroup.add(head);

    // Characteristic lynx cheek ruffs
    for (const side of [-1, 1]) {
        const ruff = new THREE.Mesh(new THREE.ConeGeometry(0.065, 0.14, 5), creamMat);
        ruff.position.set(side * 0.135, -0.045, 0.02);
        ruff.rotation.z = side * 0.85;
        headGroup.add(ruff);

        // Tall triangular ears + black tufts!
        const ear = new THREE.Mesh(new THREE.ConeGeometry(0.052, 0.13, 4), furMat);
        ear.position.set(side * 0.088, 0.14, -0.01);
        ear.rotation.z = -side * 0.14;
        headGroup.add(ear);

        const tuft = new THREE.Mesh(new THREE.ConeGeometry(0.018, 0.075, 4), darkMat);
        tuft.position.set(side * 0.098, 0.225, -0.01);
        tuft.rotation.z = -side * 0.1;
        headGroup.add(tuft);
    }

    const muzzle = new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.075, 0.11), creamMat);
    muzzle.position.set(0, -0.032, 0.14);
    headGroup.add(muzzle);

    addEyeWithShine(headGroup, -0.062, 0.024, 0.135, 0.024, 0xd8b448, 0xb8ff70, rig.eyeShineMeshes!);
    addEyeWithShine(headGroup, 0.062, 0.024, 0.135, 0.024, 0xd8b448, 0xb8ff70, rig.eyeShineMeshes!);

    root.add(headGroup);
    rig.head = headGroup;

    // Powerful articulated feline legs (3-segment hind legs on articulated rearSpine!)
    addQuadrupedLegs(root, rig, {
        frontX: 0.12, frontY: 0.46, frontZ: 0.23,
        hindX: 0.12, hindY: 0.50, hindZ: -0.23,
        legLen: 0.46, radiusTop: 0.056, radiusBot: 0.038,
        upperMat: furMat, lowerMat: furMat,
        hindParent: lynxRear
    });

    // Short black-tipped bobtail (attached to rearSpine)
    const tailPivot = new THREE.Group();
    tailPivot.position.set(0, 0.04, -0.34);
    const tail = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.045, 0.18, 6), darkMat);
    tail.rotation.x = 0.55;
    tail.position.set(0, -0.04, -0.07);
    tailPivot.add(tail);
    lynxRear.add(tailPivot);
    rig.tail = tailPivot;

    root.userData.wildlifeRig = rig;
    return root;
}

/** RÅDJUR (Roe Deer) — Slender winter coat, bright white rump patch, small antlers */
function createDeerModel(hasAntlers: boolean = true): THREE.Group {
    const root = new THREE.Group();
    const rig: WildlifeRig = { legs: [], eyeShineMeshes: [], breathOrigin: new THREE.Vector3(0, 1.05, 0.62) };

    const furMat = new THREE.MeshStandardMaterial({
        map: getSpottedFurTexture('deer_winter', '#756452', 'rgba(180,165,145,0.2)', 22, 303),
        roughness: 0.9
    });
    const whiteMat = new THREE.MeshStandardMaterial({ color: 0xf2f4f6, roughness: 0.85 });
    const antlerMat = new THREE.MeshStandardMaterial({ color: 0x4c4034, roughness: 0.8 });
    const hoofMat = new THREE.MeshStandardMaterial({ color: 0x1e1b18, roughness: 0.6 });

    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.22, 0.66, 6, 12), furMat);
    torso.rotation.x = Math.PI / 2;
    torso.position.set(0, 0.82, 0);
    torso.castShadow = true;
    root.add(torso);

    // Signature bright white rump patch ("spegel")
    const rump = new THREE.Mesh(new THREE.SphereGeometry(0.175, 8, 8), whiteMat);
    rump.scale.set(1.0, 1.05, 0.65);
    rump.position.set(0, 0.83, -0.37);
    root.add(rump);

    // Graceful neck + head
    const headGroup = new THREE.Group();
    headGroup.position.set(0, 0.92, 0.36);

    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.125, 0.42, 8), furMat);
    neck.rotation.x = 0.36;
    neck.position.set(0, 0.16, 0.08);
    neck.castShadow = true;
    headGroup.add(neck);

    const skull = new THREE.Mesh(new THREE.DodecahedronGeometry(0.125, 1), furMat);
    skull.scale.set(0.85, 0.88, 1.25);
    skull.position.set(0, 0.36, 0.18);
    headGroup.add(skull);

    const snout = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.072, 0.18, 7), furMat);
    snout.rotation.x = Math.PI / 2;
    snout.position.set(0, 0.33, 0.31);
    headGroup.add(snout);

    // Large alert ears
    for (const side of [-1, 1]) {
        const ear = new THREE.Mesh(new THREE.ConeGeometry(0.048, 0.18, 5), furMat);
        ear.position.set(side * 0.095, 0.47, 0.13);
        ear.rotation.set(-0.2, 0, -side * 0.42);
        headGroup.add(ear);

        if (hasAntlers) {
            const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.018, 0.24, 5), antlerMat);
            beam.position.set(side * 0.045, 0.54, 0.15);
            beam.rotation.z = -side * 0.22;
            headGroup.add(beam);
            const tine = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.012, 0.12, 5), antlerMat);
            tine.position.set(side * 0.075, 0.60, 0.19);
            tine.rotation.set(0.45, 0, -side * 0.35);
            headGroup.add(tine);
        }
    }

    addEyeWithShine(headGroup, -0.088, 0.375, 0.23, 0.022, 0x241a14, 0xd8ff99, rig.eyeShineMeshes!, false);
    addEyeWithShine(headGroup, 0.088, 0.375, 0.23, 0.022, 0x241a14, 0xd8ff99, rig.eyeShineMeshes!, false);

    root.add(headGroup);
    rig.head = headGroup;

    // 4 long slender ungulate legs (3-segment hind legs with high hock + hooves!)
    addQuadrupedLegs(root, rig, {
        frontX: 0.12, frontY: 0.72, frontZ: 0.28,
        hindX: 0.12, hindY: 0.74, hindZ: -0.28,
        legLen: 0.70, radiusTop: 0.046, radiusBot: 0.025,
        upperMat: furMat, lowerMat: furMat, hoofMat, hoofHeight: 0.07
    });

    // Little white puff tail
    const tail = new THREE.Mesh(new THREE.SphereGeometry(0.055, 6, 6), whiteMat);
    tail.position.set(0, 0.88, -0.45);
    root.add(tail);
    rig.tail = tail;

    root.userData.wildlifeRig = rig;
    return root;
}

/** ÄLG (Moose) — Massive Nordic bull moose with humped shoulders & broad palmate antlers */
function createMooseModel(): THREE.Group {
    const root = new THREE.Group();
    const rig: WildlifeRig = { legs: [], eyeShineMeshes: [], breathOrigin: new THREE.Vector3(0, 1.82, 1.38) };

    const furMat = new THREE.MeshStandardMaterial({
        map: getSpottedFurTexture('moose_fur', '#3e2f25', 'rgba(22,16,12,0.35)', 30, 777),
        roughness: 0.94
    });
    const legMat = new THREE.MeshStandardMaterial({ color: 0x5c4c3e, roughness: 0.92 });
    const antlerMat = new THREE.MeshStandardMaterial({ color: 0xc2b294, roughness: 0.78 });
    const hoofMat = new THREE.MeshStandardMaterial({ color: 0x161412, roughness: 0.6 });

    // Heavy barrel body
    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.46, 1.15, 8, 12), furMat);
    torso.rotation.x = Math.PI / 2;
    torso.position.set(0, 1.48, 0);
    torso.castShadow = true;
    root.add(torso);

    // Characteristic shoulder hump
    const hump = new THREE.Mesh(new THREE.DodecahedronGeometry(0.46, 1), furMat);
    hump.scale.set(0.95, 1.05, 1.1);
    hump.position.set(0, 1.72, 0.42);
    hump.castShadow = true;
    root.add(hump);

    // Massive head + snout + throat bell + broad palmate antlers
    const headGroup = new THREE.Group();
    headGroup.position.set(0, 1.76, 0.78);

    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.34, 0.56, 8), furMat);
    neck.rotation.x = 0.75;
    neck.position.set(0, 0.08, 0.16);
    headGroup.add(neck);

    const skull = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.30, 0.48), furMat);
    skull.position.set(0, 0.14, 0.44);
    skull.castShadow = true;
    headGroup.add(skull);

    // Long overhanging moose snout
    const snout = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.24, 0.38), furMat);
    snout.position.set(0, 0.06, 0.74);
    snout.rotation.x = 0.18;
    headGroup.add(snout);

    // Throat bell ("skägg")
    const bell = new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.28, 6), furMat);
    bell.rotation.x = Math.PI;
    bell.position.set(0, -0.14, 0.26);
    headGroup.add(bell);

    // Broad palmate antlers (left & right paddles + tines)
    for (const side of [-1, 1]) {
        const ear = new THREE.Mesh(new THREE.ConeGeometry(0.075, 0.24, 5), furMat);
        ear.position.set(side * 0.19, 0.30, 0.32);
        ear.rotation.z = -side * 0.65;
        headGroup.add(ear);

        const paddle = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.07, 0.38), antlerMat);
        paddle.position.set(side * 0.46, 0.46, 0.34);
        paddle.rotation.set(0.25, side * 0.2, side * 0.35);
        paddle.castShadow = true;
        headGroup.add(paddle);

        for (let t = 0; t < 4; t++) {
            const tine = new THREE.Mesh(new THREE.ConeGeometry(0.026, 0.22, 5), antlerMat);
            tine.position.set(side * (0.34 + t * 0.13), 0.56 + t * 0.04, 0.48 - t * 0.09);
            tine.rotation.set(0.35, 0, -side * 0.15);
            headGroup.add(tine);
        }
    }

    addEyeWithShine(headGroup, -0.16, 0.19, 0.52, 0.032, 0x1e140e, 0xffe8a0, rig.eyeShineMeshes!, false);
    addEyeWithShine(headGroup, 0.16, 0.19, 0.52, 0.032, 0x1e140e, 0xffe8a0, rig.eyeShineMeshes!, false);

    root.add(headGroup);
    rig.head = headGroup;

    // 4 tall sturdy moose legs (3-segment hind legs with strong hock + heavy hooves!)
    addQuadrupedLegs(root, rig, {
        frontX: 0.25, frontY: 1.24, frontZ: 0.52,
        hindX: 0.25, hindY: 1.24, hindZ: -0.54,
        legLen: 1.18, radiusTop: 0.095, radiusBot: 0.056,
        upperMat: furMat, lowerMat: legMat, hoofMat, hoofHeight: 0.12
    });

    root.userData.wildlifeRig = rig;
    return root;
}

/** HUND (Stray Dog) — Medium Nordic hound */
function createWildDogModel(variant = 0): THREE.Group {
    const root = new THREE.Group();
    const rig: WildlifeRig = { legs: [], eyeShineMeshes: [] };

    const palette = [0x6e4b2f, 0x3b3532, 0xa88255];
    const coatHex = palette[variant % palette.length];
    const furMat = new THREE.MeshStandardMaterial({ color: coatHex, roughness: 0.88 });
    const darkMat = new THREE.MeshStandardMaterial({ color: 0x1a1715, roughness: 0.7 });

    // Sleek hound chest + articulated rear spine
    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.145, 0.22, 6, 10), furMat);
    torso.rotation.x = Math.PI / 2;
    torso.position.set(0, 0.42, 0.09);
    torso.castShadow = true;
    root.add(torso);

    const dogRear = new THREE.Group();
    dogRear.position.set(0, 0.42, 0.0);
    const dogPelvis = new THREE.Mesh(new THREE.CapsuleGeometry(0.132, 0.20, 6, 10), furMat);
    dogPelvis.rotation.x = Math.PI / 2;
    dogPelvis.position.set(0, 0.01, -0.12);
    dogPelvis.castShadow = true;
    dogRear.add(dogPelvis);
    root.add(dogRear);
    rig.rearSpine = dogRear;

    const headGroup = new THREE.Group();
    headGroup.position.set(0, 0.58, 0.30);

    const head = new THREE.Mesh(new THREE.DodecahedronGeometry(0.145, 1), furMat);
    head.castShadow = true;
    headGroup.add(head);

    const muzzle = new THREE.Mesh(new THREE.BoxGeometry(0.095, 0.075, 0.16), furMat);
    muzzle.position.set(0, -0.025, 0.14);
    headGroup.add(muzzle);

    const nose = new THREE.Mesh(new THREE.SphereGeometry(0.026, 6, 6), darkMat);
    nose.position.set(0, -0.005, 0.22);
    headGroup.add(nose);

    for (const side of [-1, 1]) {
        const ear = new THREE.Mesh(new THREE.ConeGeometry(0.048, 0.13, 4), darkMat);
        ear.position.set(side * 0.10, 0.10, 0);
        ear.rotation.set(0.3, 0, -side * 0.55);
        headGroup.add(ear);
    }

    addEyeWithShine(headGroup, -0.055, 0.025, 0.125, 0.02, 0x553311, 0xffd070, rig.eyeShineMeshes!);
    addEyeWithShine(headGroup, 0.055, 0.025, 0.125, 0.02, 0x553311, 0xffd070, rig.eyeShineMeshes!);

    root.add(headGroup);
    rig.head = headGroup;

    // 4 articulated hound legs (3-segment Z-shaped hind legs on articulated rearSpine!)
    addQuadrupedLegs(root, rig, {
        frontX: 0.095, frontY: 0.34, frontZ: 0.19,
        hindX: 0.095, hindY: 0.36, hindZ: -0.19,
        legLen: 0.34, radiusTop: 0.042, radiusBot: 0.026,
        upperMat: furMat, lowerMat: furMat,
        hindParent: dogRear
    });

    const tailPivot = new THREE.Group();
    tailPivot.position.set(0, 0.03, -0.28);
    const tail = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.036, 0.28, 6), furMat);
    tail.rotation.x = -0.7;
    tail.position.set(0, 0.08, -0.10);
    tailPivot.add(tail);
    dogRear.add(tailPivot);
    rig.tail = tailPivot;

    root.userData.wildlifeRig = rig;
    return root;
}

/** KRÅKA (Nordic Hooded Crow) — Glossy black wings/head + grey mantle, animated wings */
function createCrowModel(): THREE.Group {
    const root = new THREE.Group();
    const rig: WildlifeRig = { eyeShineMeshes: [] };

    const blackMat = new THREE.MeshStandardMaterial({ color: 0x16181e, roughness: 0.42, metalness: 0.25 });
    const greyMantleMat = new THREE.MeshStandardMaterial({ color: 0x5c6169, roughness: 0.78 });
    const beakMat = new THREE.MeshStandardMaterial({ color: 0x26282e, roughness: 0.35 });

    // Body (Nordic hooded crow grey torso)
    const body = new THREE.Mesh(new THREE.SphereGeometry(0.115, 8, 8), greyMantleMat);
    body.scale.set(0.85, 0.85, 1.35);
    body.position.set(0, 0.17, 0);
    body.castShadow = true;
    root.add(body);

    // Head + sharp beak
    const headGroup = new THREE.Group();
    headGroup.position.set(0, 0.26, 0.12);

    const head = new THREE.Mesh(new THREE.SphereGeometry(0.072, 8, 8), blackMat);
    headGroup.add(head);

    const beak = new THREE.Mesh(new THREE.ConeGeometry(0.026, 0.105, 5), beakMat);
    beak.rotation.x = Math.PI / 2;
    beak.position.set(0, -0.01, 0.095);
    headGroup.add(beak);

    addEyeWithShine(headGroup, -0.045, 0.015, 0.045, 0.014, 0x111111, 0xffdd99, rig.eyeShineMeshes!, false);
    addEyeWithShine(headGroup, 0.045, 0.015, 0.045, 0.014, 0x111111, 0xffdd99, rig.eyeShineMeshes!, false);

    root.add(headGroup);
    rig.head = headGroup;

    // Articulated wings (folded while perched, flapping wide in flight!)
    const wingGeo = new THREE.BoxGeometry(0.32, 0.025, 0.16);
    const wingL = new THREE.Group();
    wingL.position.set(-0.08, 0.20, 0.0);
    const wMeshL = new THREE.Mesh(wingGeo, blackMat);
    wMeshL.position.x = -0.15;
    wMeshL.castShadow = true;
    wingL.add(wMeshL);
    wingL.rotation.z = 1.25; // Folded at sides by default
    root.add(wingL);
    rig.wingL = wingL;

    const wingR = new THREE.Group();
    wingR.position.set(0.08, 0.20, 0.0);
    const wMeshR = new THREE.Mesh(wingGeo, blackMat);
    wMeshR.position.x = 0.15;
    wMeshR.castShadow = true;
    wingR.add(wMeshR);
    wingR.rotation.z = -1.25;
    root.add(wingR);
    rig.wingR = wingR;

    // Tail feathers
    const tail = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.02, 0.18), blackMat);
    tail.position.set(0, 0.14, -0.19);
    tail.rotation.x = -0.2;
    root.add(tail);
    rig.tail = tail;

    // Two slender legs (articulated pivots so crow can hop/walk cleanly!)
    rig.legs = [];
    const legGeo = new THREE.CylinderGeometry(0.009, 0.009, 0.11, 5);
    for (const side of [-1, 1]) {
        const pivot = new THREE.Group();
        pivot.position.set(side * 0.04, 0.11, 0);
        const leg = new THREE.Mesh(legGeo, beakMat);
        leg.position.y = -0.055;
        pivot.add(leg);
        root.add(pivot);
        rig.legs.push(pivot);
    }

    root.userData.wildlifeRig = rig;
    return root;
}

/** FISK (Nordic Perch / Pike) — Olive-silver swimming fish with animated tail fin */
function createFishModel(): THREE.Group {
    const root = new THREE.Group();
    const rig: WildlifeRig = { eyeShineMeshes: [] };

    const backMat = new THREE.MeshStandardMaterial({ color: 0x3b5944, roughness: 0.35, metalness: 0.35 });
    const bellyMat = new THREE.MeshStandardMaterial({ color: 0xcfdad5, roughness: 0.3, metalness: 0.4 });
    const finMat = new THREE.MeshStandardMaterial({ color: 0x8f4e32, roughness: 0.5, side: THREE.DoubleSide });

    const body = new THREE.Mesh(new THREE.SphereGeometry(0.11, 10, 8), backMat);
    body.scale.set(0.55, 0.85, 2.35);
    body.position.set(0, 0.12, 0);
    root.add(body);

    const belly = new THREE.Mesh(new THREE.SphereGeometry(0.095, 8, 6), bellyMat);
    belly.scale.set(0.5, 0.6, 2.0);
    belly.position.set(0, 0.085, 0.02);
    root.add(belly);

    // Dorsal fin
    const dorsal = new THREE.Mesh(new THREE.ConeGeometry(0.055, 0.14, 3), finMat);
    dorsal.scale.set(0.3, 1.0, 1.8);
    dorsal.position.set(0, 0.22, -0.02);
    dorsal.rotation.x = -0.35;
    root.add(dorsal);

    // Animated forked tail fin
    const tailPivot = new THREE.Group();
    tailPivot.position.set(0, 0.12, -0.24);
    const tailFin = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.16, 3), finMat);
    tailFin.rotation.x = Math.PI / 2;
    tailFin.scale.set(0.25, 1.0, 1.2);
    tailFin.position.z = -0.07;
    tailPivot.add(tailFin);
    root.add(tailPivot);
    rig.tail = tailPivot;

    addEyeWithShine(root, -0.048, 0.14, 0.17, 0.016, 0xe8d068, 0xaaddff, rig.eyeShineMeshes!);
    addEyeWithShine(root, 0.048, 0.14, 0.17, 0.016, 0xe8d068, 0xaaddff, rig.eyeShineMeshes!);

    root.userData.wildlifeRig = rig;
    return root;
}

/** HÖNA (Nordic Farm Chicken) — Plump hen with red comb & wattle, flapping wings, tail fan */
function createChickenModel(variant = 0): THREE.Group {
    const root = new THREE.Group();
    const rig: WildlifeRig = { legs: [], eyeShineMeshes: [] };

    const plumages = [0xf2ece1, 0x9e4b2b, 0xd4a45e]; // White, reddish-brown, golden-buff
    const coatHex = plumages[variant % plumages.length];
    const featherMat = new THREE.MeshStandardMaterial({ color: coatHex, roughness: 0.88 });
    const combMat = new THREE.MeshStandardMaterial({ color: 0xcc2222, roughness: 0.55 });
    const beakMat = new THREE.MeshStandardMaterial({ color: 0xe8a828, roughness: 0.45 });

    // Plump oval body
    const body = new THREE.Mesh(new THREE.SphereGeometry(0.16, 10, 8), featherMat);
    body.scale.set(0.88, 0.92, 1.24);
    body.position.set(0, 0.25, 0);
    body.castShadow = true;
    root.add(body);

    // Bobbing neck & head + comb + wattle + beak
    const headGroup = new THREE.Group();
    headGroup.position.set(0, 0.36, 0.14);

    const head = new THREE.Mesh(new THREE.SphereGeometry(0.082, 8, 8), featherMat);
    head.castShadow = true;
    headGroup.add(head);

    // Bright red comb ("kam") on top of head
    for (let c = 0; c < 3; c++) {
        const lobe = new THREE.Mesh(new THREE.SphereGeometry(0.025, 6, 6), combMat);
        lobe.scale.set(0.55, 1.25, 0.9);
        lobe.position.set(0, 0.088 - c * 0.006, 0.02 - c * 0.028);
        headGroup.add(lobe);
    }

    // Yellow beak & red wattle under chin
    const beak = new THREE.Mesh(new THREE.ConeGeometry(0.024, 0.075, 4), beakMat);
    beak.rotation.x = Math.PI / 2;
    beak.position.set(0, -0.006, 0.10);
    headGroup.add(beak);

    const wattle = new THREE.Mesh(new THREE.SphereGeometry(0.022, 6, 6), combMat);
    wattle.scale.set(0.7, 1.2, 0.7);
    wattle.position.set(0, -0.048, 0.068);
    headGroup.add(wattle);

    addEyeWithShine(headGroup, -0.055, 0.018, 0.048, 0.015, 0x161412, 0xffe088, rig.eyeShineMeshes!, false);
    addEyeWithShine(headGroup, 0.055, 0.018, 0.048, 0.015, 0x161412, 0xffe088, rig.eyeShineMeshes!, false);

    root.add(headGroup);
    rig.head = headGroup;

    // Articulated flapping wings
    const wingGeo = new THREE.BoxGeometry(0.045, 0.14, 0.22);
    const wingL = new THREE.Group();
    wingL.position.set(-0.13, 0.27, 0.0);
    const wMeshL = new THREE.Mesh(wingGeo, featherMat);
    wMeshL.position.set(-0.02, -0.02, -0.02);
    wMeshL.castShadow = true;
    wingL.add(wMeshL);
    root.add(wingL);
    rig.wingL = wingL;

    const wingR = new THREE.Group();
    wingR.position.set(0.13, 0.27, 0.0);
    const wMeshR = new THREE.Mesh(wingGeo, featherMat);
    wMeshR.position.set(0.02, -0.02, -0.02);
    wMeshR.castShadow = true;
    wingR.add(wMeshR);
    root.add(wingR);
    rig.wingR = wingR;

    // Upright fanned tail feathers
    const tailPivot = new THREE.Group();
    tailPivot.position.set(0, 0.30, -0.18);
    const tail = new THREE.Mesh(new THREE.ConeGeometry(0.085, 0.18, 5), featherMat);
    tail.scale.set(0.45, 1.0, 1.15);
    tail.rotation.x = -0.55;
    tail.position.set(0, 0.06, -0.04);
    tailPivot.add(tail);
    root.add(tailPivot);
    rig.tail = tailPivot;

    // Two slender yellow legs
    const legGeo = new THREE.CylinderGeometry(0.012, 0.010, 0.15, 5);
    for (const side of [-1, 1]) {
        const pivot = new THREE.Group();
        pivot.position.set(side * 0.055, 0.15, 0.0);
        const leg = new THREE.Mesh(legGeo, beakMat);
        leg.position.y = -0.075;
        pivot.add(leg);
        root.add(pivot);
        rig.legs!.push(pivot);
    }

    root.userData.wildlifeRig = rig;
    return root;
}

/**
 * Merges static same-material child meshes per bone group (preserving animated rig pivots & eyeShineMeshes)
 * and disables shadow-casting on small wildlife so they don't bloat shadow-map draw calls.
 */
function optimizeWildlifeModel(root: THREE.Group, allowShadows: boolean): THREE.Group {
    const rig = root.userData?.wildlifeRig as WildlifeRig | undefined;
    const protectedSet = new Set<THREE.Object3D>();
    if (rig) {
        if (rig.head) protectedSet.add(rig.head);
        if (rig.tail) protectedSet.add(rig.tail);
        if (rig.wingL) protectedSet.add(rig.wingL);
        if (rig.wingR) protectedSet.add(rig.wingR);
        if (rig.legs) for (let i = 0; i < rig.legs.length; i++) protectedSet.add(rig.legs[i]);
        if (rig.eyeShineMeshes) for (let i = 0; i < rig.eyeShineMeshes.length; i++) protectedSet.add(rig.eyeShineMeshes[i]);
    }

    const groupsToBatch: THREE.Object3D[] = [root];
    root.traverse((obj) => {
        if (obj !== root && obj.children.length >= 2) {
            groupsToBatch.push(obj);
        }
    });

    for (let gi = 0; gi < groupsToBatch.length; gi++) {
        const grp = groupsToBatch[gi];
        const byMat = new Map<THREE.Material, THREE.Mesh[]>();
        for (let i = 0; i < grp.children.length; i++) {
            const c = grp.children[i];
            if (
                c instanceof THREE.Mesh &&
                !protectedSet.has(c) &&
                c.children.length === 0 &&
                c.geometry &&
                !Array.isArray(c.material)
            ) {
                let list = byMat.get(c.material);
                if (!list) {
                    list = [];
                    byMat.set(c.material, list);
                }
                list.push(c);
            }
        }
        byMat.forEach((meshes, mat) => {
            if (meshes.length < 2) return;
            const geos: THREE.BufferGeometry[] = [];
            const valid: THREE.Mesh[] = [];
            let castShadow = false;
            for (let i = 0; i < meshes.length; i++) {
                const m = meshes[i];
                if (!m.geometry.attributes?.position) continue;
                m.updateMatrix();
                const g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
                for (const attrName in g.attributes) {
                    if (attrName !== 'position' && attrName !== 'normal' && attrName !== 'uv') {
                        g.deleteAttribute(attrName);
                    }
                }
                g.morphAttributes = {};
                if (!g.attributes.normal) g.computeVertexNormals();
                if (!g.attributes.uv) {
                    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
                }
                g.applyMatrix4(m.matrix);
                geos.push(g);
                valid.push(m);
                if (m.castShadow) castShadow = true;
            }
            if (geos.length < 2) {
                for (let i = 0; i < geos.length; i++) geos[i].dispose();
                return;
            }
            const merged = BufferGeometryUtils.mergeGeometries(geos, false);
            for (let i = 0; i < geos.length; i++) geos[i].dispose();
            if (merged) {
                for (let i = 0; i < valid.length; i++) {
                    grp.remove(valid[i]);
                    if (!valid[i].geometry.userData?.isSharedAsset) valid[i].geometry.dispose();
                }
                const mm = new THREE.Mesh(merged, mat);
                mm.castShadow = allowShadows && castShadow;
                mm.receiveShadow = allowShadows;
                grp.add(mm);
            }
        });
    }

    if (!allowShadows) {
        root.traverse((obj: any) => {
            if (obj.isMesh) {
                obj.castShadow = false;
            }
        });
    }
    return root;
}

/**
 * Factory entry point for all 8 wildlife species (used by WildlifeSystem & ModelViewer).
 */
export function createWildlifeModel(species: WildlifeSpecies, variant: number = 0): THREE.Group {
    switch (species) {
        case WildlifeSpecies.LYNX: return optimizeWildlifeModel(createLynxModel(), true);
        case WildlifeSpecies.DEER: return optimizeWildlifeModel(createDeerModel(variant % 2 === 0), true);
        case WildlifeSpecies.MOOSE: return optimizeWildlifeModel(createMooseModel(), true);
        case WildlifeSpecies.CAT: {
            const coats = [0x8b623c, 0x6b717a, 0x2a2a30, 0xc27d42];
            return optimizeWildlifeModel(createCatModel({ coatColor: coats[variant % coats.length], tabby: variant % 2 === 0, longHair: variant === 2 }), true);
        }
        case WildlifeSpecies.DOG: return optimizeWildlifeModel(createWildDogModel(variant), true);
        case WildlifeSpecies.CROW: return optimizeWildlifeModel(createCrowModel(), true);
        case WildlifeSpecies.FISH: return optimizeWildlifeModel(createFishModel(), false);
        case WildlifeSpecies.CHICKEN: return optimizeWildlifeModel(createChickenModel(variant), true);
        default: return optimizeWildlifeModel(createDeerModel(true), true);
    }
}
