import * as THREE from 'three';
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
 * Right eye: bright ice-blue (#7fd8ff) with dark eye patch.
 * Left eye: warm amber-brown (#b86e22).
 * White chest, paws, muzzle, white-tipped fluffy tail, mustard bandana!
 */
export function createPixelModel(curledUp: boolean = false): THREE.Group {
    const root = new THREE.Group();
    const rig: WildlifeRig = { legs: [], eyeShineMeshes: [] };

    const merleTex = getPixelMerleTexture();
    const merleMat = new THREE.MeshStandardMaterial({ map: merleTex, roughness: 0.85 });
    const whiteFurMat = new THREE.MeshStandardMaterial({ color: 0xeaecef, roughness: 0.88 });
    const darkFurMat = new THREE.MeshStandardMaterial({ color: 0x1c1e22, roughness: 0.85 });
    const noseMat = new THREE.MeshStandardMaterial({ color: 0x121215, roughness: 0.35, metalness: 0.1 });
    const bandanaMat = new THREE.MeshStandardMaterial({ color: 0xc28b2c, roughness: 0.82 }); // Warm ochre bandana

    if (curledUp) {
        // Curled up sleeping peacefully by the campfire next to Sotis & Panter!
        const bodyGroup = new THREE.Group();
        bodyGroup.userData.isBody = true;

        // Curled torso (C-shaped crescent using torus arc)
        const curledBody = new THREE.Mesh(new THREE.TorusGeometry(0.28, 0.145, 10, 18, Math.PI * 1.45), merleMat);
        curledBody.rotation.x = Math.PI / 2;
        curledBody.rotation.z = 0.35;
        curledBody.scale.set(1.15, 0.95, 0.82);
        curledBody.position.set(0, 0.13, 0);
        curledBody.castShadow = true;
        bodyGroup.add(curledBody);

        // White chest/paws tucked inside the curl
        const tuckedPaws = new THREE.Mesh(new THREE.SphereGeometry(0.14, 10, 8), whiteFurMat);
        tuckedPaws.scale.set(1.2, 0.65, 1.0);
        tuckedPaws.position.set(0.05, 0.09, 0.08);
        bodyGroup.add(tuckedPaws);

        // Bandana peeking around neck
        const bandana = new THREE.Mesh(new THREE.TorusGeometry(0.12, 0.032, 6, 12), bandanaMat);
        bandana.position.set(0.24, 0.15, 0.12);
        bandana.rotation.set(Math.PI / 2.2, 0.2, 0.5);
        bodyGroup.add(bandana);

        // Head resting on front paws
        const headGroup = new THREE.Group();
        headGroup.position.set(0.28, 0.17, 0.18);
        headGroup.rotation.set(0.12, -0.55, 0.1);

        const cranium = new THREE.Mesh(new THREE.DodecahedronGeometry(0.145, 1), merleMat);
        cranium.scale.set(0.95, 0.88, 1.05);
        cranium.castShadow = true;
        headGroup.add(cranium);

        // Dark merle patch around right eye (Pixel's right = -X when facing +Z)
        const eyePatch = new THREE.Mesh(new THREE.SphereGeometry(0.052, 8, 8), darkFurMat);
        eyePatch.scale.set(0.85, 0.9, 0.4);
        eyePatch.position.set(-0.062, 0.02, 0.115);
        headGroup.add(eyePatch);

        // White snout
        const snout = new THREE.Mesh(new THREE.BoxGeometry(0.095, 0.075, 0.14), whiteFurMat);
        snout.position.set(0, -0.028, 0.135);
        headGroup.add(snout);

        const nose = new THREE.Mesh(new THREE.SphereGeometry(0.026, 8, 8), noseMat);
        nose.scale.set(1.2, 0.85, 0.9);
        nose.position.set(0, -0.008, 0.205);
        headGroup.add(nose);

        // Heterochromia: Right eye (-X) = Ice Blue, Left eye (+X) = Warm Amber-Brown
        addEyeWithShine(headGroup, -0.058, 0.026, 0.125, 0.022, 0x7fd8ff, 0x99eeff, rig.eyeShineMeshes!);
        addEyeWithShine(headGroup, 0.058, 0.026, 0.125, 0.022, 0xb86e22, 0xffcc77, rig.eyeShineMeshes!);

        // Semi-flopped dark-tipped Border Collie ears
        const earGeo = new THREE.ConeGeometry(0.052, 0.13, 5);
        const earR = new THREE.Mesh(earGeo, darkFurMat);
        earR.position.set(-0.11, 0.10, -0.01);
        earR.rotation.set(0.35, 0, 0.72);
        headGroup.add(earR);

        const earL = new THREE.Mesh(earGeo, darkFurMat);
        earL.position.set(0.11, 0.10, -0.01);
        earL.rotation.set(0.35, 0, -0.72);
        headGroup.add(earL);

        bodyGroup.add(headGroup);
        rig.head = headGroup;

        // Fluffy tail curled around nose with white tip
        const tailGroup = new THREE.Group();
        tailGroup.position.set(-0.22, 0.10, 0.16);
        const tailBase = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.055, 0.30, 8), darkFurMat);
        tailBase.rotation.set(Math.PI / 2, 0, -0.75);
        tailBase.position.set(0.09, 0, 0.08);
        tailGroup.add(tailBase);
        const tailTip = new THREE.Mesh(new THREE.ConeGeometry(0.044, 0.13, 7), whiteFurMat);
        tailTip.rotation.set(Math.PI / 2, 0, -1.1);
        tailTip.position.set(0.22, 0.0, 0.14);
        tailGroup.add(tailTip);
        bodyGroup.add(tailGroup);
        rig.tail = tailGroup;

        root.add(bodyGroup);
        root.userData.wildlifeRig = rig;
        root.userData.isCurledPet = true;
        return root;
    }

    // Standing / trotting Pixel (for Model Viewer & world)
    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.17, 0.42, 6, 12), merleMat);
    torso.rotation.x = Math.PI / 2;
    torso.position.set(0, 0.44, 0);
    torso.castShadow = true;
    root.add(torso);

    // White chest ruff
    const chest = new THREE.Mesh(new THREE.SphereGeometry(0.165, 10, 8), whiteFurMat);
    chest.scale.set(0.95, 1.05, 0.9);
    chest.position.set(0, 0.43, 0.22);
    root.add(chest);

    // Ochre patterned bandana triangle on chest
    const bandana = new THREE.Mesh(new THREE.ConeGeometry(0.13, 0.18, 4), bandanaMat);
    bandana.rotation.x = Math.PI;
    bandana.rotation.y = Math.PI / 4;
    bandana.scale.set(1.15, 1.0, 0.45);
    bandana.position.set(0, 0.41, 0.34);
    root.add(bandana);

    // Head
    const headGroup = new THREE.Group();
    headGroup.position.set(0, 0.62, 0.32);

    const cranium = new THREE.Mesh(new THREE.DodecahedronGeometry(0.155, 1), merleMat);
    cranium.scale.set(0.92, 0.9, 1.06);
    cranium.castShadow = true;
    headGroup.add(cranium);

    // Dark eye patch around right ice-blue eye (-X)
    const eyePatch = new THREE.Mesh(new THREE.SphereGeometry(0.055, 8, 8), darkFurMat);
    eyePatch.scale.set(0.85, 0.9, 0.4);
    eyePatch.position.set(-0.062, 0.02, 0.125);
    headGroup.add(eyePatch);

    // White muzzle
    const muzzle = new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.08, 0.16), whiteFurMat);
    muzzle.position.set(0, -0.028, 0.145);
    headGroup.add(muzzle);

    const nose = new THREE.Mesh(new THREE.SphereGeometry(0.028, 8, 8), noseMat);
    nose.scale.set(1.2, 0.85, 0.9);
    nose.position.set(0, -0.008, 0.225);
    headGroup.add(nose);

    // Heterochromia: Right eye (-X) = Ice-Blue, Left eye (+X) = Amber-Brown
    addEyeWithShine(headGroup, -0.060, 0.028, 0.135, 0.023, 0x7fd8ff, 0x99eeff, rig.eyeShineMeshes!);
    addEyeWithShine(headGroup, 0.060, 0.028, 0.135, 0.023, 0xb86e22, 0xffcc77, rig.eyeShineMeshes!);

    // Alert semi-flopped Border Collie ears
    const earGeo = new THREE.ConeGeometry(0.055, 0.14, 5);
    const earR = new THREE.Mesh(earGeo, darkFurMat);
    earR.position.set(-0.115, 0.125, -0.01);
    earR.rotation.set(0.25, 0, 0.52);
    headGroup.add(earR);

    const earL = new THREE.Mesh(earGeo, darkFurMat);
    earL.position.set(0.115, 0.125, -0.01);
    earL.rotation.set(0.25, 0, -0.52);
    headGroup.add(earL);

    root.add(headGroup);
    rig.head = headGroup;

    // 4 slender legs with white socks/paws
    const legOffsets = [
        [-0.10, 0.32, 0.19],
        [0.10, 0.32, 0.19],
        [-0.10, 0.32, -0.19],
        [0.10, 0.32, -0.19]
    ];
    const upperLegGeo = new THREE.CylinderGeometry(0.042, 0.036, 0.20, 7);
    const lowerLegGeo = new THREE.CylinderGeometry(0.034, 0.030, 0.14, 7);
    for (let i = 0; i < 4; i++) {
        const legPivot = new THREE.Group();
        legPivot.position.set(legOffsets[i][0], legOffsets[i][1], legOffsets[i][2]);
        const upper = new THREE.Mesh(upperLegGeo, merleMat);
        upper.position.y = -0.10;
        upper.castShadow = true;
        legPivot.add(upper);
        const lower = new THREE.Mesh(lowerLegGeo, whiteFurMat);
        lower.position.y = -0.25;
        legPivot.add(lower);
        root.add(legPivot);
        rig.legs!.push(legPivot);
    }

    // Fluffy merle/black tail with white tip
    const tailPivot = new THREE.Group();
    tailPivot.position.set(0, 0.48, -0.29);
    const tailShaft = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.052, 0.28, 7), darkFurMat);
    tailShaft.rotation.x = -0.75;
    tailShaft.position.set(0, 0.08, -0.10);
    tailPivot.add(tailShaft);
    const tailTip = new THREE.Mesh(new THREE.ConeGeometry(0.042, 0.12, 7), whiteFurMat);
    tailTip.rotation.x = -0.95;
    tailTip.position.set(0, 0.18, -0.22);
    tailPivot.add(tailTip);
    root.add(tailPivot);
    rig.tail = tailPivot;

    root.userData.wildlifeRig = rig;
    return root;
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

    // Standing / prowling cat
    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(opts.longHair ? 0.135 : 0.11, 0.28, 6, 10), furMat);
    torso.rotation.x = Math.PI / 2;
    torso.position.set(0, 0.27, 0);
    torso.castShadow = true;
    root.add(torso);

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

    // 4 slender legs
    const legGeo = new THREE.CylinderGeometry(0.028, 0.022, 0.22, 6);
    const legCoords = [
        [-0.065, 0.21, 0.12],
        [0.065, 0.21, 0.12],
        [-0.065, 0.21, -0.12],
        [0.065, 0.21, -0.12]
    ];
    for (let i = 0; i < 4; i++) {
        const pivot = new THREE.Group();
        pivot.position.set(legCoords[i][0], legCoords[i][1], legCoords[i][2]);
        const leg = new THREE.Mesh(legGeo, furMat);
        leg.position.y = -0.105;
        leg.castShadow = true;
        pivot.add(leg);
        root.add(pivot);
        rig.legs!.push(pivot);
    }

    // Tail (plumed for long-haired Panter, sleek for Sotis)
    const tailPivot = new THREE.Group();
    tailPivot.position.set(0, 0.30, -0.18);
    const tail = new THREE.Mesh(
        new THREE.CylinderGeometry(opts.longHair ? 0.038 : 0.018, opts.longHair ? 0.045 : 0.024, 0.32, 7),
        furMat
    );
    tail.rotation.x = -0.65;
    tail.position.set(0, 0.12, -0.10);
    tailPivot.add(tail);
    root.add(tailPivot);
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

    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.20, 0.52, 6, 12), furMat);
    torso.rotation.x = Math.PI / 2;
    torso.position.set(0, 0.56, 0);
    torso.castShadow = true;
    root.add(torso);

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

    // Powerful legs (slightly taller hind legs)
    const legCoords = [
        [-0.12, 0.46, 0.23, 0.44],
        [0.12, 0.46, 0.23, 0.44],
        [-0.12, 0.49, -0.23, 0.48],
        [0.12, 0.49, -0.23, 0.48]
    ];
    for (let i = 0; i < 4; i++) {
        const pivot = new THREE.Group();
        pivot.position.set(legCoords[i][0], legCoords[i][1], legCoords[i][2]);
        const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.045, legCoords[i][3], 7), furMat);
        leg.position.y = -legCoords[i][3] * 0.5;
        leg.castShadow = true;
        pivot.add(leg);
        root.add(pivot);
        rig.legs!.push(pivot);
    }

    // Short black-tipped bobtail
    const tailPivot = new THREE.Group();
    tailPivot.position.set(0, 0.60, -0.34);
    const tail = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.045, 0.18, 6), darkMat);
    tail.rotation.x = 0.55;
    tail.position.set(0, -0.04, -0.07);
    tailPivot.add(tail);
    root.add(tailPivot);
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

    // 4 long slender legs
    const legCoords = [
        [-0.12, 0.72, 0.28],
        [0.12, 0.72, 0.28],
        [-0.12, 0.72, -0.28],
        [0.12, 0.72, -0.28]
    ];
    for (let i = 0; i < 4; i++) {
        const pivot = new THREE.Group();
        pivot.position.set(legCoords[i][0], legCoords[i][1], legCoords[i][2]);
        const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.028, 0.66, 6), furMat);
        leg.position.y = -0.33;
        leg.castShadow = true;
        pivot.add(leg);
        const hoof = new THREE.Mesh(new THREE.CylinderGeometry(0.030, 0.034, 0.07, 6), hoofMat);
        hoof.position.y = -0.68;
        pivot.add(hoof);
        root.add(pivot);
        rig.legs!.push(pivot);
    }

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

    // 4 tall sturdy moose legs
    const legCoords = [
        [-0.25, 1.24, 0.52],
        [0.25, 1.24, 0.52],
        [-0.25, 1.22, -0.54],
        [0.25, 1.22, -0.54]
    ];
    for (let i = 0; i < 4; i++) {
        const pivot = new THREE.Group();
        pivot.position.set(legCoords[i][0], legCoords[i][1], legCoords[i][2]);
        const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.088, 0.062, 1.14, 7), legMat);
        leg.position.y = -0.57;
        leg.castShadow = true;
        pivot.add(leg);
        const hoof = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.080, 0.12, 6), hoofMat);
        hoof.position.y = -1.16;
        pivot.add(hoof);
        root.add(pivot);
        rig.legs!.push(pivot);
    }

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

    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.165, 0.44, 6, 10), furMat);
    torso.rotation.x = Math.PI / 2;
    torso.position.set(0, 0.42, 0);
    torso.castShadow = true;
    root.add(torso);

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

    const legCoords = [
        [-0.095, 0.32, 0.19],
        [0.095, 0.32, 0.19],
        [-0.095, 0.32, -0.19],
        [0.095, 0.32, -0.19]
    ];
    for (let i = 0; i < 4; i++) {
        const pivot = new THREE.Group();
        pivot.position.set(legCoords[i][0], legCoords[i][1], legCoords[i][2]);
        const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.030, 0.32, 6), furMat);
        leg.position.y = -0.16;
        leg.castShadow = true;
        pivot.add(leg);
        root.add(pivot);
        rig.legs!.push(pivot);
    }

    const tailPivot = new THREE.Group();
    tailPivot.position.set(0, 0.45, -0.28);
    const tail = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.036, 0.28, 6), furMat);
    tail.rotation.x = -0.7;
    tail.position.set(0, 0.08, -0.10);
    tailPivot.add(tail);
    root.add(tailPivot);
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

    // Two slender legs
    const legGeo = new THREE.CylinderGeometry(0.009, 0.009, 0.11, 5);
    for (const side of [-1, 1]) {
        const leg = new THREE.Mesh(legGeo, beakMat);
        leg.position.set(side * 0.04, 0.055, 0);
        root.add(leg);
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

/**
 * Factory entry point for all 7 wildlife species (used by WildlifeSystem & ModelViewer).
 */
export function createWildlifeModel(species: WildlifeSpecies, variant: number = 0): THREE.Group {
    switch (species) {
        case WildlifeSpecies.LYNX: return createLynxModel();
        case WildlifeSpecies.DEER: return createDeerModel(variant % 2 === 0);
        case WildlifeSpecies.MOOSE: return createMooseModel();
        case WildlifeSpecies.CAT: {
            const coats = [0x8b623c, 0x6b717a, 0x2a2a30, 0xc27d42];
            return createCatModel({ coatColor: coats[variant % coats.length], tabby: variant % 2 === 0, longHair: variant === 2 });
        }
        case WildlifeSpecies.DOG: return createWildDogModel(variant);
        case WildlifeSpecies.CROW: return createCrowModel();
        case WildlifeSpecies.FISH: return createFishModel();
        default: return createDeerModel(true);
    }
}
