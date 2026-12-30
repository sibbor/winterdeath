import * as THREE from 'three';
import * as BufferGeometryUtils from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { GEOMETRY as SHARED_GEO, MATERIALS } from '../../../utils/assets';
import { patchWinterSnowMaterial } from '../../../utils/assets/materials_snow';
import { ObjectGenerator } from './ObjectGenerator';
import { MaterialType } from '../../../content/environment';
import { EffectType, SubEffectType } from '../../../systems/EffectManager';
import { FXParticleType } from '../../../types/FXTypes';
import { GeneratorUtils } from './GeneratorUtils';
import { ColliderType } from '../CollisionResolution';

const _v1 = new THREE.Vector3();

let _cobbleTexCache: THREE.CanvasTexture | null = null;
function getCobblestoneTexture(): THREE.CanvasTexture | null {
    if (_cobbleTexCache) return _cobbleTexCache;
    if (typeof document === 'undefined') return null;

    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 256;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    // Deep dark mortar bed
    ctx.fillStyle = '#1b1d20';
    ctx.fillRect(0, 0, 256, 256);

    let seed = 7711;
    const rand = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };

    const rows = 8;
    const rowH = 256 / rows;
    for (let r = 0; r < rows; r++) {
        const y = r * rowH;
        const offset = (r % 2 === 0) ? 0 : 22;
        const cols = 6;
        const colW = 256 / cols;
        for (let c = -1; c <= cols; c++) {
            const x = c * colW + offset;
            const w = colW - 4 - rand() * 3;
            const h = rowH - 4 - rand() * 2;
            const shade = 78 + Math.floor(rand() * 44);
            const greenTint = rand() < 0.25 ? 8 : 0; // subtle damp moss
            ctx.fillStyle = `rgb(${shade},${shade + greenTint},${shade + 4})`;
            ctx.beginPath();
            ctx.roundRect(x + 2, y + 2, w, h, 5);
            ctx.fill();

            // Subtle highlight bevel along top edge of each stone
            ctx.fillStyle = `rgba(255,255,255,${0.08 + rand() * 0.08})`;
            ctx.fillRect(x + 5, y + 4, w - 6, 3);
            // Dark bottom underside crease
            ctx.fillStyle = 'rgba(0,0,0,0.32)';
            ctx.fillRect(x + 4, y + h - 2, w - 4, 3);
        }
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(0.18, 0.18);
    tex.needsUpdate = true;
    _cobbleTexCache = tex;
    return tex;
}

const mergeNormalizedGeos = (geos: THREE.BufferGeometry[]): THREE.BufferGeometry => {
    const normalized = geos.map(g => (g.index ? g.toNonIndexed() : g));
    return BufferGeometryUtils.mergeGeometries(normalized, false);
};

let _icaSignTexCache: {
    fascia: THREE.CanvasTexture | null;
    logoBox: THREE.CanvasTexture | null;
    openSign: THREE.CanvasTexture | null;
    posters: (THREE.CanvasTexture | null)[];
    darkPlanks: THREE.CanvasTexture | null;
} | null = null;

function getIcaTextures() {
    if (_icaSignTexCache) return _icaSignTexCache;
    if (typeof document === 'undefined') {
        return { fascia: null, logoBox: null, openSign: null, posters: [null, null, null], darkPlanks: null };
    }

    // Dark charcoal vertical wood siding
    const pCanvas = document.createElement('canvas');
    pCanvas.width = 128; pCanvas.height = 128;
    const pCtx = pCanvas.getContext('2d');
    if (pCtx) {
        pCtx.fillStyle = '#232528';
        pCtx.fillRect(0, 0, 128, 128);
        for (let x = 0; x < 128; x += 16) {
            pCtx.fillStyle = x % 32 === 0 ? '#2b2e31' : '#26282b';
            pCtx.fillRect(x + 1, 0, 14, 128);
            pCtx.fillStyle = '#151719';
            pCtx.fillRect(x, 0, 1, 128);
        }
    }
    const darkPlanks = new THREE.CanvasTexture(pCanvas);
    darkPlanks.colorSpace = THREE.SRGBColorSpace;
    darkPlanks.wrapS = THREE.RepeatWrapping;
    darkPlanks.wrapT = THREE.RepeatWrapping;
    darkPlanks.repeat.set(3, 1);

    // Red fascia band: "HJÄRTAT"
    const fCanvas = document.createElement('canvas');
    fCanvas.width = 1024; fCanvas.height = 160;
    const fCtx = fCanvas.getContext('2d');
    if (fCtx) {
        fCtx.fillStyle = '#c91d22';
        fCtx.fillRect(0, 0, 1024, 160);
        fCtx.fillStyle = 'rgba(0,0,0,0.16)';
        fCtx.fillRect(0, 146, 1024, 14);
        fCtx.fillStyle = '#ffffff';
        fCtx.font = 'bold 88px Arial, sans-serif';
        fCtx.textAlign = 'center';
        fCtx.textBaseline = 'middle';
        fCtx.fillText('HJÄRTAT', 610, 84);
    }
    const fascia = new THREE.CanvasTexture(fCanvas);
    fascia.colorSpace = THREE.SRGBColorSpace;

    // White projecting square box: "ICA nära"
    const lCanvas = document.createElement('canvas');
    lCanvas.width = 256; lCanvas.height = 256;
    const lCtx = lCanvas.getContext('2d');
    if (lCtx) {
        lCtx.fillStyle = '#f4f4f2';
        lCtx.fillRect(0, 0, 256, 256);
        lCtx.strokeStyle = '#d4d4d0';
        lCtx.lineWidth = 6;
        lCtx.strokeRect(3, 3, 250, 250);
        lCtx.fillStyle = '#c91d22';
        lCtx.font = '900 104px Arial, sans-serif';
        lCtx.textAlign = 'center';
        lCtx.textBaseline = 'middle';
        lCtx.fillText('ICA', 128, 92);
        lCtx.fillRect(28, 152, 86, 28);
        lCtx.font = 'bold 48px Arial, sans-serif';
        lCtx.textAlign = 'left';
        lCtx.fillText('nära', 124, 166);
    }
    const logoBox = new THREE.CanvasTexture(lCanvas);
    logoBox.colorSpace = THREE.SRGBColorSpace;

    // Corner black sign: "Öppet alla dagar 7-21"
    const oCanvas = document.createElement('canvas');
    oCanvas.width = 256; oCanvas.height = 192;
    const oCtx = oCanvas.getContext('2d');
    if (oCtx) {
        oCtx.fillStyle = '#191b1e';
        oCtx.fillRect(0, 0, 256, 192);
        oCtx.strokeStyle = '#3b3e42';
        oCtx.lineWidth = 6;
        oCtx.strokeRect(3, 3, 250, 186);
        oCtx.fillStyle = '#f2f2ee';
        oCtx.font = 'bold 26px Arial, sans-serif';
        oCtx.textAlign = 'center';
        oCtx.fillText('Öppet alla dagar', 128, 46);
        oCtx.font = '900 94px Arial, sans-serif';
        oCtx.fillText('7-21', 128, 134);
    }
    const openSign = new THREE.CanvasTexture(oCanvas);
    openSign.colorSpace = THREE.SRGBColorSpace;

    // 3 grocery poster variants (red frame + warm produce/store imagery)
    const posterColors = [
        ['#6c8b4f', '#d9a441', '#c94a38'],
        ['#4a738a', '#e2c26b', '#d97236'],
        ['#8b6d4f', '#73a352', '#e0d6c2']
    ];
    const posters = posterColors.map((palette) => {
        const c = document.createElement('canvas');
        c.width = 256; c.height = 160;
        const ctx = c.getContext('2d');
        if (ctx) {
            ctx.fillStyle = '#c91d22';
            ctx.fillRect(0, 0, 256, 160);
            ctx.fillStyle = palette[0];
            ctx.fillRect(10, 10, 236, 140);
            ctx.fillStyle = palette[1];
            ctx.fillRect(18, 28, 110, 96);
            ctx.fillStyle = palette[2];
            ctx.beginPath();
            ctx.arc(182, 82, 42, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = 'rgba(255,255,255,0.82)';
            ctx.fillRect(26, 40, 88, 16);
            ctx.fillRect(26, 66, 68, 10);
        }
        const t = new THREE.CanvasTexture(c);
        t.colorSpace = THREE.SRGBColorSpace;
        return t;
    });

    _icaSignTexCache = { fascia, logoBox, openSign, posters, darkPlanks };
    return _icaSignTexCache;
}

const _poiSignTexCache = new Map<string, THREE.CanvasTexture>();
function getPoiTextSignTexture(key: string, text: string, bg: string, fg: string, border: string, w = 512, h = 128, fontSize = 54): THREE.CanvasTexture | null {
    if (_poiSignTexCache.has(key)) return _poiSignTexCache.get(key)!;
    if (typeof document === 'undefined') return null;
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const ctx = c.getContext('2d');
    if (!ctx) return null;
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = border;
    ctx.lineWidth = 8;
    ctx.strokeRect(4, 4, w - 8, h - 8);
    ctx.fillStyle = fg;
    ctx.font = `bold ${fontSize}px Arial, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, w / 2, h / 2 + 2);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    _poiSignTexCache.set(key, t);
    return t;
}

export const PoiGenerator = {

    createChurch: () => {
        const churchGroup = new THREE.Group();

        // Materials faithful to Gånghesters Kyrka reference photos (Bild 3–6):
        // Warm red-brown brick, pale grey concrete basement plinth, dark slate shingled roofs, weathered dark timber belfry
        const brickMat = new THREE.MeshStandardMaterial({ color: 0xa6503b, roughness: 0.86, metalness: 0.04 });
        const plinthMat = new THREE.MeshStandardMaterial({ color: 0x9b9f9e, roughness: 0.9 });
        const slateRoofMat = patchWinterSnowMaterial(new THREE.MeshStandardMaterial({ color: 0x3f454b, roughness: 0.72, metalness: 0.18 }), { threshold: 0.32, softness: 0.22, strength: 0.94 });
        const copperMat = new THREE.MeshStandardMaterial({ color: 0x5c8576, roughness: 0.45, metalness: 0.55 });
        const darkTimberMat = new THREE.MeshStandardMaterial({ color: 0x2f2b27, roughness: 0.9, metalness: 0.05 });
        const trimMat = new THREE.MeshStandardMaterial({ color: 0xeaeae6, roughness: 0.65 });
        const glassMat = new THREE.MeshStandardMaterial({ color: 0x1c2832, emissive: 0x352a1b, emissiveIntensity: 0.3, roughness: 0.18, metalness: 0.65 });
        const blackMetalMat = new THREE.MeshStandardMaterial({ color: 0x1e2024, roughness: 0.5, metalness: 0.55 });
        const doorMat = new THREE.MeshStandardMaterial({ color: 0x204230, roughness: 0.65, metalness: 0.15 });

        const brickGeos: THREE.BufferGeometry[] = [];
        const plinthGeos: THREE.BufferGeometry[] = [];
        const roofGeos: THREE.BufferGeometry[] = [];
        const copperGeos: THREE.BufferGeometry[] = [];
        const timberGeos: THREE.BufferGeometry[] = [];
        const trimGeos: THREE.BufferGeometry[] = [];
        const glassGeos: THREE.BufferGeometry[] = [];
        const metalGeos: THREE.BufferGeometry[] = [];

        const addWin = (x: number, y: number, z: number, rotY = 0, w = 1.15, h = 1.8) => {
            const m = new THREE.Matrix4().makeRotationY(rotY).setPosition(x, y, z);
            const f = new THREE.BoxGeometry(w + 0.24, h + 0.24, 0.16); f.applyMatrix4(m); trimGeos.push(f);
            const g = new THREE.BoxGeometry(w, h, 0.22); g.applyMatrix4(m); glassGeos.push(g);
            const mh = new THREE.BoxGeometry(w, 0.08, 0.25); mh.applyMatrix4(m); trimGeos.push(mh);
        };

        // Helper: hipped-style pyramidal/ridge roof built from ConeGeometry(4) scaled cleanly
        const addHippedRoof = (w: number, d: number, h: number, cx: number, cyBase: number, cz: number) => {
            const g = new THREE.ConeGeometry(Math.SQRT1_2, h, 4);
            g.rotateY(Math.PI / 4);
            g.scale(w + 1.0, 1.0, d + 1.0);
            g.translate(cx, cyBase + h * 0.5, cz);
            roofGeos.push(g);
        };

        // 1. MAIN SANCTUARY WING (15 × 12, taller)
        const sPlinth = new THREE.BoxGeometry(15.2, 1.3, 12.2); sPlinth.translate(-2, 0.65, 0); plinthGeos.push(sPlinth);
        const sBody = new THREE.BoxGeometry(15.0, 5.4, 12.0); sBody.translate(-2, 1.3 + 2.7, 0); brickGeos.push(sBody);
        addHippedRoof(15.0, 12.0, 4.8, -2, 6.7, 0);

        // Iconic slender copper-green cupola & tall thin spire on top of sanctuary ridge
        const cupola = new THREE.CylinderGeometry(0.65, 0.72, 1.4, 6);
        cupola.translate(-2, 11.4, 0);
        copperGeos.push(cupola);
        const cCap = new THREE.ConeGeometry(0.85, 0.85, 6);
        cCap.translate(-2, 12.5, 0);
        copperGeos.push(cCap);
        const spire = new THREE.CylinderGeometry(0.05, 0.11, 5.2, 6);
        spire.translate(-2, 15.2, 0);
        copperGeos.push(spire);

        // North side sanctuary windows (Bild 4: row of tall windows + basement windows)
        for (const wx of [-6.8, -3.6, -0.4, 2.8]) {
            addWin(wx, 4.2, -6.02, 0, 1.25, 2.1);
            addWin(wx, 0.72, -6.12, 0, 0.95, 0.68);
        }
        // Front (+Z) sanctuary windows facing courtyard
        for (const wx of [-5.8, -2.8]) {
            addWin(wx, 4.2, 6.02, 0, 1.25, 2.1);
            addWin(wx, 0.72, 6.12, 0, 0.95, 0.68);
        }
        // West projecting entry vestibule (-X side) + green double door & stairs
        const vPlinth = new THREE.BoxGeometry(3.4, 1.3, 6.4); vPlinth.translate(-10.2, 0.65, 0.6); plinthGeos.push(vPlinth);
        const vBody = new THREE.BoxGeometry(3.2, 4.4, 6.2); vBody.translate(-10.2, 1.3 + 2.2, 0.6); brickGeos.push(vBody);
        addHippedRoof(3.2, 6.2, 2.4, -10.2, 5.7, 0.6);
        const door = new THREE.Mesh(new THREE.BoxGeometry(0.24, 2.6, 1.8), doorMat);
        door.position.set(-11.82, 2.6, 0.6);
        churchGroup.add(door);
        const stepPad = new THREE.BoxGeometry(2.6, 0.8, 3.2); stepPad.translate(-12.9, 0.4, 0.6); plinthGeos.push(stepPad);

        // Glowing subtle cross mounted on the sanctuary front gable (+Z)
        const crossV = new THREE.BoxGeometry(0.26, 2.4, 0.14); crossV.translate(-2, 8.8, 6.15);
        const crossH = new THREE.BoxGeometry(1.4, 0.26, 0.14); crossH.translate(-2, 9.2, 6.15);
        const crossMesh = new THREE.Mesh(mergeNormalizedGeos([crossV, crossH]), MATERIALS.crossEmissive);
        churchGroup.add(crossMesh);

        // 2. LOWER L-EXTENSION PARISH WING (+X / +Z side, Bild 3, 5 & 6)
        const pPlinth = new THREE.BoxGeometry(11.4, 1.3, 9.8); pPlinth.translate(8.5, 0.65, 2.5); plinthGeos.push(pPlinth);
        const pBody = new THREE.BoxGeometry(11.2, 4.4, 9.6); pBody.translate(8.5, 1.3 + 2.2, 2.5); brickGeos.push(pBody);
        addHippedRoof(11.2, 9.6, 3.8, 8.5, 5.7, 2.5);

        // 3 characteristic small square windows on east/outer gable (Bild 3)
        for (const wz of [0.2, 2.5, 4.8]) {
            addWin(14.12, 3.8, wz, Math.PI / 2, 0.95, 0.95);
        }
        // Courtyard windows on parish wing
        for (const wx of [5.8, 8.8, 11.6]) {
            addWin(wx, 3.8, 7.32, 0, 1.1, 1.25);
        }
        // Tall dark exterior chimney flue on parish wing corner (clearly visible in Bild 3, 5 & 6)
        const flue = new THREE.BoxGeometry(1.2, 8.6, 1.0);
        flue.translate(14.3, 4.3, -0.4);
        metalGeos.push(flue);
        const smallVent = new THREE.BoxGeometry(0.9, 1.1, 0.9);
        smallVent.translate(8.2, 9.4, 2.4);
        copperGeos.push(smallVent);

        // 3. White-roofed covered walkway awning tucked inside the L-angle (Bild 5 & 6)
        const awning1 = new THREE.BoxGeometry(10.5, 0.2, 2.4);
        awning1.rotateX(0.22);
        awning1.translate(-2.5, 2.65, 7.2);
        trimGeos.push(awning1);
        const awning2 = new THREE.BoxGeometry(2.4, 0.2, 5.6);
        awning2.rotateZ(-0.22);
        awning2.translate(3.0, 2.65, 4.8);
        trimGeos.push(awning2);

        // 4. ICONIC FREESTANDING SWEDISH TIMBER BELFRY ("KLOCKSTAPEL", Bild 4, 5 & 6)
        const bx = -10.5;
        const bz = -14.5;
        // Concrete footing pads beneath the angled legs
        const footings: Array<[number, number]> = [
            [-3.8, -3.4], [3.8, -3.4], [-3.8, 3.4], [3.8, 3.4],
            [-1.8, -4.4], [1.8, -4.4], [-1.8, 4.4], [1.8, 4.4]
        ];
        for (const [fx, fz] of footings) {
            const pad = new THREE.BoxGeometry(0.75, 0.55, 0.75);
            pad.translate(bx + fx, 0.27, bz + fz);
            plinthGeos.push(pad);

            // Slanted heavy dark timber leg rising from footing up to bell platform (y = 10.6)
            const topX = fx * 0.34;
            const topZ = fz * 0.34;
            const start = new THREE.Vector3(bx + fx, 0.4, bz + fz);
            const end = new THREE.Vector3(bx + topX, 10.6, bz + topZ);
            const dir = end.clone().sub(start);
            const len = dir.length();
            const leg = new THREE.BoxGeometry(0.42, len, 0.42);
            const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
            leg.applyQuaternion(q);
            const mid = start.add(end).multiplyScalar(0.5);
            leg.translate(mid.x, mid.y, mid.z);
            timberGeos.push(leg);
        }
        // Bell chamber platform & dark wooden railings
        const plat = new THREE.BoxGeometry(3.8, 0.45, 3.8);
        plat.translate(bx, 10.6, bz);
        timberGeos.push(plat);
        const bell = new THREE.ConeGeometry(0.85, 1.35, 8);
        bell.translate(bx, 11.75, bz);
        metalGeos.push(bell);

        // Steeply pitched dark shingled saddle roof atop belfry + slender copper spire
        addHippedRoof(5.6, 5.2, 4.2, bx, 12.2, bz);
        const bSpire = new THREE.CylinderGeometry(0.05, 0.14, 4.4, 6);
        bSpire.translate(bx, 18.2, bz);
        copperGeos.push(bSpire);

        // Merge geometry buckets
        const addBucket = (geos: THREE.BufferGeometry[], mat: THREE.Material, cast = true, receive = true) => {
            if (geos.length === 0) return;
            const m = new THREE.Mesh(mergeNormalizedGeos(geos), mat);
            m.castShadow = cast;
            m.receiveShadow = receive;
            churchGroup.add(m);
        };
        addBucket(brickGeos, brickMat);
        addBucket(plinthGeos, plinthMat);
        addBucket(roofGeos, slateRoofMat);
        addBucket(copperGeos, copperMat);
        addBucket(timberGeos, darkTimberMat);
        addBucket(trimGeos, trimMat);
        addBucket(glassGeos, glassMat, false, false);
        addBucket(metalGeos, blackMetalMat);

        churchGroup.userData = {
            size: new THREE.Vector3(28, 21, 28),
            material: MaterialType.CONCRETE,
            effects: [
                { type: EffectType.FIRE, smoke: true, intensity: 25, distance: 15, onRoof: true, target: 'main' },
                { type: EffectType.FIRE, smoke: true, intensity: 60, distance: 25, onRoof: true, target: 'tower', offset: new THREE.Vector3(bx, 12, bz) }
            ],
            colliders: [
                { type: ColliderType.BOX, size: new THREE.Vector3(16, 12, 13), offset: new THREE.Vector3(-2, 0, 0) },
                { type: ColliderType.BOX, size: new THREE.Vector3(12, 10, 10), offset: new THREE.Vector3(8.5, 0, 2.5) },
                { type: ColliderType.BOX, size: new THREE.Vector3(6, 20, 6), offset: new THREE.Vector3(bx, 0, bz) }
            ]
        };

        return GeneratorUtils.freeze(churchGroup);
    },

    createCafe: () => {
        const group = new THREE.Group();

        // Materials faithful to Café 9:an Google Maps 3D reference:
        // Pale warm-yellow Swedish plaster walls, bright terracotta-red clay tile roofs, white trim, dark glass
        const wallMat = new THREE.MeshStandardMaterial({ color: 0xdcc994, roughness: 0.88, metalness: 0.02 });
        const plinthMat = new THREE.MeshStandardMaterial({ color: 0x8f8c84, roughness: 0.92 });
        const roofMat = patchWinterSnowMaterial(new THREE.MeshStandardMaterial({ color: 0xb24134, roughness: 0.72, metalness: 0.08 }), { threshold: 0.32, softness: 0.22, strength: 0.94 });
        const trimMat = new THREE.MeshStandardMaterial({ color: 0xefefeb, roughness: 0.68, metalness: 0.05 });
        const glassMat = new THREE.MeshStandardMaterial({ color: 0x20303b, emissive: 0x45351e, emissiveIntensity: 0.35, roughness: 0.18, metalness: 0.65 });
        const lawnMat = new THREE.MeshStandardMaterial({ color: 0x526b3c, roughness: 0.96 });
        const pathMat = new THREE.MeshStandardMaterial({ color: 0xa69e8d, roughness: 0.95 });

        const wallGeos: THREE.BufferGeometry[] = [];
        const plinthGeos: THREE.BufferGeometry[] = [];
        const roofGeos: THREE.BufferGeometry[] = [];
        const trimGeos: THREE.BufferGeometry[] = [];
        const glassGeos: THREE.BufferGeometry[] = [];

        const makeGable = (w: number, h: number, d: number, cx: number, cyBase: number, cz: number, alongZ: boolean) => {
            const s = new THREE.Shape();
            if (alongZ) {
                s.moveTo(-w / 2, 0); s.lineTo(w / 2, 0); s.lineTo(0, h); s.closePath();
                const g = new THREE.ExtrudeGeometry(s, { depth: d, bevelEnabled: false });
                g.translate(cx, cyBase, cz - d / 2);
                wallGeos.push(g);
            } else {
                s.moveTo(-d / 2, 0); s.lineTo(d / 2, 0); s.lineTo(0, h); s.closePath();
                const g = new THREE.ExtrudeGeometry(s, { depth: w, bevelEnabled: false });
                g.rotateY(Math.PI / 2);
                g.translate(cx - w / 2, cyBase, cz);
                wallGeos.push(g);
            }
        };

        const addWingRoof = (w: number, wallH: number, ridgeH: number, d: number, cx: number, cz: number, alongZ: boolean) => {
            const over = 0.5;
            if (alongZ) {
                const half = w / 2 + over;
                const angle = Math.atan2(ridgeH, w / 2);
                const slopeLen = Math.hypot(half, ridgeH + (over / (w / 2)) * ridgeH);
                const fullD = d + over * 2;
                const l = new THREE.BoxGeometry(slopeLen, 0.26, fullD);
                l.rotateZ(angle); l.translate(cx - half * 0.5, wallH + ridgeH * 0.5 + 0.08, cz); roofGeos.push(l);
                const r = new THREE.BoxGeometry(slopeLen, 0.26, fullD);
                r.rotateZ(-angle); r.translate(cx + half * 0.5, wallH + ridgeH * 0.5 + 0.08, cz); roofGeos.push(r);
                for (const fz of [cz - d / 2 - over + 0.08, cz + d / 2 + over - 0.08]) {
                    const fl = new THREE.BoxGeometry(slopeLen, 0.3, 0.14);
                    fl.rotateZ(angle); fl.translate(cx - half * 0.5, wallH + ridgeH * 0.5 + 0.02, fz); trimGeos.push(fl);
                    const fr = new THREE.BoxGeometry(slopeLen, 0.3, 0.14);
                    fr.rotateZ(-angle); fr.translate(cx + half * 0.5, wallH + ridgeH * 0.5 + 0.02, fz); trimGeos.push(fr);
                }
            } else {
                const half = d / 2 + over;
                const angle = Math.atan2(ridgeH, d / 2);
                const slopeLen = Math.hypot(half, ridgeH + (over / (d / 2)) * ridgeH);
                const fullW = w + over * 2;
                const f = new THREE.BoxGeometry(fullW, 0.26, slopeLen);
                f.rotateX(angle); f.translate(cx, wallH + ridgeH * 0.5 + 0.08, cz + half * 0.5); roofGeos.push(f);
                const b = new THREE.BoxGeometry(fullW, 0.26, slopeLen);
                b.rotateX(-angle); b.translate(cx, wallH + ridgeH * 0.5 + 0.08, cz - half * 0.5); roofGeos.push(b);
                for (const fx of [cx - w / 2 - over + 0.08, cx + w / 2 + over - 0.08]) {
                    const ff = new THREE.BoxGeometry(0.14, 0.3, slopeLen);
                    ff.rotateX(angle); ff.translate(fx, wallH + ridgeH * 0.5 + 0.02, cz + half * 0.5); trimGeos.push(ff);
                    const fb = new THREE.BoxGeometry(0.14, 0.3, slopeLen);
                    fb.rotateX(-angle); fb.translate(fx, wallH + ridgeH * 0.5 + 0.02, cz - half * 0.5); trimGeos.push(fb);
                }
            }
        };

        const addWin = (x: number, y: number, z: number, rotY = 0, w = 1.05, h = 1.35) => {
            const m = new THREE.Matrix4().makeRotationY(rotY).setPosition(x, y, z);
            const f = new THREE.BoxGeometry(w + 0.24, h + 0.24, 0.14); f.applyMatrix4(m); trimGeos.push(f);
            const g = new THREE.BoxGeometry(w, h, 0.2); g.applyMatrix4(m); glassGeos.push(g);
            const mv = new THREE.BoxGeometry(0.08, h, 0.24); mv.applyMatrix4(m); trimGeos.push(mv);
        };

        const wallH = 6.6;
        const ridgeH = 2.9;

        // 1. Left wing (x: -6.5, 5.6 x 12.4) & Right wing (x: +6.5, 5.6 x 12.4)
        for (const wx of [-6.5, 6.5]) {
            const p = new THREE.BoxGeometry(5.8, 0.7, 12.6); p.translate(wx, 0.35, 0); plinthGeos.push(p);
            const body = new THREE.BoxGeometry(5.6, wallH, 12.4); body.translate(wx, 0.7 + wallH * 0.5, 0); wallGeos.push(body);
            makeGable(5.6, ridgeH, 12.4, wx, 0.7 + wallH, 0, true);
            addWingRoof(5.6, 0.7 + wallH, ridgeH, 12.4, wx, 0, true);

            // Outer facade windows (2 floors)
            const outX = wx < 0 ? wx - 2.82 : wx + 2.82;
            const inX = wx < 0 ? wx + 2.82 : wx - 2.82;
            for (const wz of [-3.8, -1.2, 1.4, 4.0]) {
                addWin(outX, 2.5, wz, Math.PI / 2);
                addWin(outX, 5.4, wz, Math.PI / 2);
            }
            for (const wz of [-0.5, 2.2, 4.6]) {
                addWin(inX, 2.5, wz, Math.PI / 2);
                addWin(inX, 5.4, wz, Math.PI / 2);
            }
            // Front (+Z) & back (-Z) gable windows
            for (const fz of [-6.22, 6.22]) {
                addWin(wx - 1.1, 2.5, fz, 0);
                addWin(wx + 1.1, 2.5, fz, 0);
                addWin(wx - 1.1, 5.4, fz, 0);
                addWin(wx + 1.1, 5.4, fz, 0);
                addWin(wx, 8.2, fz, 0, 0.85, 1.0);
            }

            // Outer roof dormer ("takkupa") facing away from courtyard
            const dormerX = wx < 0 ? wx - 1.8 : wx + 1.8;
            const dBody = new THREE.BoxGeometry(2.2, 1.8, 2.6); dBody.translate(dormerX, 8.2, 0.2); wallGeos.push(dBody);
            const dRoof = new THREE.BoxGeometry(2.7, 0.22, 3.0); dRoof.translate(dormerX, 9.2, 0.2); roofGeos.push(dRoof);
            // Skylight/chimney box on ridge
            const sky = new THREE.BoxGeometry(1.0, 0.65, 1.2); sky.translate(wx, 10.1, -2.5); trimGeos.push(sky);

            // Red-roofed covered entrance porch projection on outer flank
            const porchX = wx < 0 ? wx - 3.45 : wx + 3.45;
            const pBase = new THREE.BoxGeometry(1.3, 2.6, 2.8); pBase.translate(porchX, 1.3, 1.2); wallGeos.push(pBase);
            const pRoof = new THREE.BoxGeometry(1.7, 0.24, 3.1); pRoof.rotateZ(wx < 0 ? 0.25 : -0.25); pRoof.translate(porchX, 2.72, 1.2); roofGeos.push(pRoof);
        }

        // 2. Center rear wing connecting left & right wings (z: -3.2, open courtyard towards +Z)
        const cPlinth = new THREE.BoxGeometry(12.2, 0.7, 5.6); cPlinth.translate(0, 0.35, -3.2); plinthGeos.push(cPlinth);
        const cBody = new THREE.BoxGeometry(12.0, wallH, 5.4); cBody.translate(0, 0.7 + wallH * 0.5, -3.2); wallGeos.push(cBody);
        makeGable(12.0, ridgeH * 0.85, 5.4, 0, 0.7 + wallH, -3.2, false);
        addWingRoof(12.0, 0.7 + wallH, ridgeH * 0.85, 5.4, 0, -3.2, false);
        for (const cx of [-2.4, 0, 2.4]) {
            addWin(cx, 5.4, -0.48, 0);
            addWin(cx, 2.5, -5.92, 0);
            addWin(cx, 5.4, -5.92, 0);
        }
        // Café ground-floor glazed storefront strip inside courtyard (+Z)
        addWin(-2.1, 2.1, -0.48, 0, 2.2, 2.2);
        addWin(2.1, 2.1, -0.48, 0, 2.2, 2.2);
        const cDoor = new THREE.BoxGeometry(1.5, 2.3, 0.2); cDoor.translate(0, 1.2, -0.48); glassGeos.push(cDoor);
        const cDoorFrame = new THREE.BoxGeometry(1.8, 2.5, 0.16); cDoorFrame.translate(0, 1.25, -0.48); trimGeos.push(cDoorFrame);

        // 3. Cozy central courtyard matching Bild 1 (lawn, gravel patio, diagonal walkways, circular bed & perimeter hedge)
        const lawn = new THREE.Mesh(new THREE.BoxGeometry(8.2, 0.1, 8.8), lawnMat);
        lawn.position.set(0, 0.05, 3.4);
        lawn.receiveShadow = true;
        group.add(lawn);

        // Left gravel courtyard patio & walkways (straight + diagonal path to center bed)
        const pathGeos: THREE.BufferGeometry[] = [];
        const patio = new THREE.BoxGeometry(3.2, 0.12, 5.2); patio.translate(-2.0, 0.06, 2.3); pathGeos.push(patio);
        const mainWalk = new THREE.BoxGeometry(1.15, 0.13, 8.8); mainWalk.translate(2.55, 0.065, 3.4); pathGeos.push(mainWalk);
        const diagWalk = new THREE.BoxGeometry(4.8, 0.13, 0.72);
        diagWalk.rotateY(-0.34);
        diagWalk.translate(0.5, 0.065, 4.9);
        pathGeos.push(diagWalk);
        const bedWalk = new THREE.BoxGeometry(0.68, 0.13, 2.6); bedWalk.translate(1.3, 0.065, 3.4); pathGeos.push(bedWalk);
        const pathMesh = new THREE.Mesh(mergeNormalizedGeos(pathGeos), pathMat);
        pathMesh.receiveShadow = true;
        group.add(pathMesh);

        // Circular stone planter bed in courtyard
        const centerRing = new THREE.Mesh(new THREE.CylinderGeometry(1.05, 1.12, 0.24, 10), plinthMat);
        centerRing.position.set(1.3, 0.12, 2.3);
        group.add(centerRing);

        // Low organic courtyard hedge along street edge (+Z) and bordering the gravel patio
        const hedgeMat = MATERIALS.hedge || new THREE.MeshStandardMaterial({ color: 0x3b5930, roughness: 0.92 });
        const hGeos: THREE.BufferGeometry[] = [];
        const addHedgeRun = (x1: number, z1: number, x2: number, z2: number, radius = 0.52) => {
            const dx = x2 - x1; const dz = z2 - z1;
            const len = Math.hypot(dx, dz);
            const steps = Math.max(2, Math.ceil(len / 0.75));
            for (let i = 0; i <= steps; i++) {
                const t = i / steps;
                const b = new THREE.DodecahedronGeometry(radius * (0.9 + (i % 3) * 0.08), 0);
                b.scale(1.05, 1.15, 1.05);
                b.translate(x1 + dx * t, radius * 0.95, z1 + dz * t);
                hGeos.push(b);
            }
        };
        addHedgeRun(-3.6, 7.5, 1.5, 7.5, 0.5);   // Front street hedge along courtyard lawn
        addHedgeRun(-3.6, 5.2, -3.6, 7.5, 0.48); // Left return beside entrance
        addHedgeRun(-0.35, 1.2, -0.35, 4.4, 0.36); // Low divider shrubs between patio & lawn
        const hedgeMesh = new THREE.Mesh(mergeNormalizedGeos(hGeos), hedgeMat);
        hedgeMesh.castShadow = true;
        hedgeMesh.receiveShadow = true;
        group.add(hedgeMesh);

        // Built-in "CAFÉ 9:an" signs (courtyard +Z and street -Z)
        const cafeSignTex = getPoiTextSignTexture('cafe9an', 'CAFÉ 9:an', '#241c18', '#ffbb55', '#b24134', 512, 128, 64);
        const signMat = cafeSignTex
            ? new THREE.MeshStandardMaterial({ map: cafeSignTex, emissive: 0xff9933, emissiveMap: cafeSignTex, emissiveIntensity: 0.4, roughness: 0.4 })
            : new THREE.MeshStandardMaterial({ color: 0xffaa00 });
        const signCourtyard = new THREE.Mesh(new THREE.BoxGeometry(4.4, 1.05, 0.22), signMat);
        signCourtyard.position.set(0, 3.85, -0.36);
        group.add(signCourtyard);
        const signBack = new THREE.Mesh(new THREE.BoxGeometry(4.4, 1.05, 0.22), signMat);
        signBack.position.set(0, 6.9, -6.04);
        group.add(signBack);

        // Merge geometry buckets
        const addBucket = (geos: THREE.BufferGeometry[], mat: THREE.Material, cast = true, receive = true) => {
            if (geos.length === 0) return;
            const m = new THREE.Mesh(mergeNormalizedGeos(geos), mat);
            m.castShadow = cast;
            m.receiveShadow = receive;
            group.add(m);
        };
        addBucket(wallGeos, wallMat);
        addBucket(plinthGeos, plinthMat);
        addBucket(roofGeos, roofMat);
        addBucket(trimGeos, trimMat);
        addBucket(glassGeos, glassMat, false, false);

        group.userData = {
            size: new THREE.Vector3(19, 12, 13),
            material: MaterialType.CONCRETE,
            colliders: [{ type: ColliderType.BOX, size: new THREE.Vector3(18, 12, 12) }]
        };
        return GeneratorUtils.freeze(group);
    },

    createGroceryStore: () => {
        const group = new THREE.Group();
        const tex = getIcaTextures();

        const W = 15;
        const D = 30;
        const baseH = 1.6;
        const eaveH = 4.35;
        const ridgeH = 2.65;

        // Materials faithful to ICA Nära Hjärtat reference photos
        const brickMat = MATERIALS.whiteBrick.clone();
        brickMat.color.setHex(0xdedcd2);
        const darkWoodMat = new THREE.MeshStandardMaterial({
            color: tex.darkPlanks ? 0xffffff : 0x26282b,
            map: tex.darkPlanks || undefined,
            roughness: 0.85,
            metalness: 0.08
        });
        const roofMat = patchWinterSnowMaterial(new THREE.MeshStandardMaterial({
            color: 0x202226,
            roughness: 0.62,
            metalness: 0.32
        }), { threshold: 0.32, softness: 0.22, strength: 0.94 });
        const whiteTrimMat = new THREE.MeshStandardMaterial({ color: 0xeaeae6, roughness: 0.65, metalness: 0.1 });
        const blackMetalMat = new THREE.MeshStandardMaterial({ color: 0x1b1d20, roughness: 0.5, metalness: 0.45 });
        const postWoodMat = new THREE.MeshStandardMaterial({ color: 0x9c7b58, roughness: 0.88, metalness: 0.02 });
        const redMat = new THREE.MeshStandardMaterial({ color: 0xc91d22, roughness: 0.45, metalness: 0.1 });
        const glassMat = new THREE.MeshStandardMaterial({
            color: 0x1e2c36,
            emissive: 0x3a2f1e,
            emissiveIntensity: 0.35,
            roughness: 0.15,
            metalness: 0.7
        });
        const stoneMat = MATERIALS.stone;

        const brickGeos: THREE.BufferGeometry[] = [];
        const woodGeos: THREE.BufferGeometry[] = [];
        const roofGeos: THREE.BufferGeometry[] = [];
        const whiteGeos: THREE.BufferGeometry[] = [];
        const blackGeos: THREE.BufferGeometry[] = [];
        const postGeos: THREE.BufferGeometry[] = [];
        const redGeos: THREE.BufferGeometry[] = [];
        const glassGeos: THREE.BufferGeometry[] = [];

        // 1. Lower white brick plinth wall
        const baseWall = new THREE.BoxGeometry(W, baseH, D);
        baseWall.translate(0, baseH * 0.5, 0);
        brickGeos.push(baseWall);

        // 2. Upper dark charcoal vertical wood body + front/rear gable triangles
        const upperWall = new THREE.BoxGeometry(W, eaveH - baseH, D);
        upperWall.translate(0, baseH + (eaveH - baseH) * 0.5, 0);
        woodGeos.push(upperWall);

        const gableShape = new THREE.Shape();
        gableShape.moveTo(-W / 2, 0);
        gableShape.lineTo(W / 2, 0);
        gableShape.lineTo(0, ridgeH);
        gableShape.closePath();
        const gablePrism = new THREE.ExtrudeGeometry(gableShape, { depth: D, bevelEnabled: false });
        gablePrism.translate(0, eaveH, -D / 2);
        woodGeos.push(gablePrism);

        // 3. Low-pitched dark charcoal gable roof (ridge along Z) + eaves overhang + bargeboards
        const overX = 0.65;
        const overZ = 0.65;
        const halfW = W / 2 + overX;
        const angle = Math.atan2(ridgeH, W / 2);
        const slopeLen = Math.hypot(halfW, ridgeH + (overX / (W / 2)) * ridgeH);
        const fullD = D + overZ * 2;

        const roofL = new THREE.BoxGeometry(slopeLen, 0.28, fullD);
        roofL.rotateZ(angle);
        roofL.translate(-halfW * 0.5, eaveH + ridgeH * 0.5 + 0.08, 0);
        roofGeos.push(roofL);

        const roofR = new THREE.BoxGeometry(slopeLen, 0.28, fullD);
        roofR.rotateZ(-angle);
        roofR.translate(halfW * 0.5, eaveH + ridgeH * 0.5 + 0.08, 0);
        roofGeos.push(roofR);

        // Ridge cap & 2 small roof vents
        const ridgeCap = new THREE.BoxGeometry(0.45, 0.22, fullD);
        ridgeCap.translate(0, eaveH + ridgeH + 0.22, 0);
        blackGeos.push(ridgeCap);
        for (const vz of [-4, 8]) {
            const vent = new THREE.BoxGeometry(1.1, 0.85, 1.1);
            vent.translate(vz === -4 ? -1.4 : 2.1, eaveH + ridgeH * 0.68, vz);
            blackGeos.push(vent);
        }

        // Front & rear dark fascia bargeboards
        for (const fz of [-D / 2 - overZ + 0.08, D / 2 + overZ - 0.08]) {
            const fl = new THREE.BoxGeometry(slopeLen, 0.38, 0.16);
            fl.rotateZ(angle);
            fl.translate(-halfW * 0.5, eaveH + ridgeH * 0.5 + 0.02, fz);
            blackGeos.push(fl);
            const fr = new THREE.BoxGeometry(slopeLen, 0.38, 0.16);
            fr.rotateZ(-angle);
            fr.translate(halfW * 0.5, eaveH + ridgeH * 0.5 + 0.02, fz);
            blackGeos.push(fr);
        }

        // 4. Front flat entrance canopy facing -Z (street side, matches reference Bild 1 & 2)
        const canopyD = 3.2;
        const canopyZ = -D / 2 - canopyD * 0.5;
        const canopyDeck = new THREE.BoxGeometry(W + 0.6, 0.22, canopyD);
        canopyDeck.translate(0, 3.25, canopyZ);
        whiteGeos.push(canopyDeck);

        const canopyRoof = new THREE.BoxGeometry(W + 0.75, 0.18, canopyD + 0.12);
        canopyRoof.translate(0, 4.18, canopyZ);
        blackGeos.push(canopyRoof);

        // Dark trim band behind the red fascia
        const canopyTopBand = new THREE.BoxGeometry(W + 0.7, 0.9, canopyD);
        canopyTopBand.translate(0, 3.72, canopyZ + 0.04);
        blackGeos.push(canopyTopBand);

        // Red fascia band with "HJÄRTAT" text across front edge (-Z)
        const fasciaFrontMat = tex.fascia
            ? new THREE.MeshStandardMaterial({ map: tex.fascia, emissive: 0x3b080a, emissiveMap: tex.fascia, emissiveIntensity: 0.35, roughness: 0.45 })
            : redMat;
        const fasciaMesh = new THREE.Mesh(new THREE.BoxGeometry(W + 0.72, 0.78, 0.16), fasciaFrontMat);
        fasciaMesh.position.set(0, 3.68, -D / 2 - canopyD - 0.02);
        group.add(fasciaMesh);

        // Raised white projecting box sign "ICA nära" (left-of-center when viewing front from -Z => +X!)
        const logoMat = tex.logoBox
            ? new THREE.MeshStandardMaterial({ map: tex.logoBox, emissive: 0xffffff, emissiveMap: tex.logoBox, emissiveIntensity: 0.25, roughness: 0.4 })
            : whiteTrimMat;
        const logoBox = new THREE.Mesh(new THREE.BoxGeometry(2.35, 2.05, 0.32), logoMat);
        logoBox.position.set(2.1, 3.72, -D / 2 - canopyD - 0.22);
        group.add(logoBox);

        // 4 slim wooden support posts under the front canopy
        for (const px of [-6.8, -2.6, 2.4, 6.8]) {
            const post = new THREE.BoxGeometry(0.18, 3.22, 0.18);
            post.translate(px, 1.61, -D / 2 - canopyD + 0.18);
            postGeos.push(post);
        }

        // Concrete apron pad under canopy
        const apron = new THREE.BoxGeometry(W + 1.8, 0.12, canopyD + 2.2);
        apron.translate(0, 0.06, -D / 2 - canopyD * 0.5 - 0.7);
        brickGeos.push(apron);

        // 5. Glazed double entrance doors + sidelights + flanking black-framed display windows (Bild 2)
        const doorFrame = new THREE.BoxGeometry(5.6, 2.95, 0.22);
        doorFrame.translate(0.1, 1.52, -D / 2 - 0.04);
        whiteGeos.push(doorFrame);
        const doorGlass = new THREE.BoxGeometry(4.9, 2.55, 0.28);
        doorGlass.translate(0.1, 1.44, -D / 2 - 0.04);
        glassGeos.push(doorGlass);
        // Center seam & transom bar + push handles
        const seam = new THREE.BoxGeometry(0.14, 2.9, 0.32);
        seam.translate(0.1, 1.48, -D / 2 - 0.04);
        whiteGeos.push(seam);
        const transom = new THREE.BoxGeometry(5.2, 0.12, 0.32);
        transom.translate(0.1, 2.38, -D / 2 - 0.04);
        whiteGeos.push(transom);
        const doorLeftM = new THREE.BoxGeometry(0.12, 2.8, 0.32);
        doorLeftM.translate(-1.25, 1.48, -D / 2 - 0.04);
        whiteGeos.push(doorLeftM);
        const doorRightM = new THREE.BoxGeometry(0.12, 2.8, 0.32);
        doorRightM.translate(1.45, 1.48, -D / 2 - 0.04);
        whiteGeos.push(doorRightM);

        // Dark rubber doormat
        const matGeo = new THREE.BoxGeometry(2.6, 0.06, 1.4);
        matGeo.translate(0.1, 0.14, -D / 2 - 0.9);
        blackGeos.push(matGeo);

        // Left & right large black-framed storefront windows on front facade
        for (const wx of [-4.95, 5.15]) {
            const winF = new THREE.BoxGeometry(3.8, 2.85, 0.22);
            winF.translate(wx, 1.56, -D / 2 - 0.04);
            blackGeos.push(winF);
            const winG = new THREE.BoxGeometry(3.45, 2.05, 0.28);
            winG.translate(wx, 1.82, -D / 2 - 0.04);
            glassGeos.push(winG);
            const mull = new THREE.BoxGeometry(0.14, 2.15, 0.32);
            mull.translate(wx, 1.82, -D / 2 - 0.04);
            blackGeos.push(mull);
            // Red bottom window stripe
            const stripe = new THREE.BoxGeometry(3.45, 0.14, 0.3);
            stripe.translate(wx, 0.88, -D / 2 - 0.04);
            redGeos.push(stripe);
        }

        // 6. AC heat-pump unit on front dark wood gable (above fascia)
        const acBox = new THREE.BoxGeometry(1.15, 0.85, 0.52);
        acBox.translate(-1.35, 4.9, -D / 2 - 0.28);
        whiteGeos.push(acBox);
        const acFan = new THREE.BoxGeometry(0.55, 0.55, 0.56);
        acFan.translate(-1.55, 4.9, -D / 2 - 0.28);
        blackGeos.push(acFan);

        // Subtle wooden/red heart emblem mounted above the fascia on front gable
        const heartGeo = new THREE.OctahedronGeometry(0.45, 0);
        heartGeo.scale(1.1, 1.0, 0.35);
        heartGeo.translate(3.4, 4.85, -D / 2 - 0.18);
        const heartMesh = new THREE.Mesh(heartGeo, new THREE.MeshStandardMaterial({ color: 0xe66f2b, emissive: 0x552208, emissiveIntensity: 0.4, roughness: 0.5 }));
        group.add(heartMesh);

        // 7. Projecting black corner sign "Öppet alla dagar 7-21" (-X, -Z corner facing street)
        const openMat = tex.openSign
            ? new THREE.MeshStandardMaterial({ map: tex.openSign, emissive: 0xffffff, emissiveMap: tex.openSign, emissiveIntensity: 0.18, roughness: 0.5 })
            : blackMetalMat;
        const openSign = new THREE.Mesh(new THREE.BoxGeometry(1.9, 1.55, 0.24), openMat);
        openSign.position.set(-W / 2 - 0.95, 3.65, -D / 2 + 0.15);
        group.add(openSign);

        // 8. Long side facing the gym (-X): 3 storefront windows + awning, then 3 red-framed poster boards
        const sideAwning = new THREE.BoxGeometry(0.85, 0.14, 11.2);
        sideAwning.rotateZ(0.22);
        sideAwning.translate(-W / 2 - 0.42, 3.25, -8.5);
        blackGeos.push(sideAwning);

        for (const wz of [-12.2, -8.5, -4.8]) {
            const sf = new THREE.BoxGeometry(0.22, 2.35, 3.1);
            sf.translate(-W / 2 - 0.04, 1.95, wz);
            blackGeos.push(sf);
            const sg = new THREE.BoxGeometry(0.28, 1.95, 2.78);
            sg.translate(-W / 2 - 0.04, 2.02, wz);
            glassGeos.push(sg);
            const sRed = new THREE.BoxGeometry(0.3, 0.14, 2.78);
            sRed.translate(-W / 2 - 0.04, 1.08, wz);
            redGeos.push(sRed);
        }

        // 3 large red-framed poster boards along the rear two-thirds of the -X wall
        const posterZ = [1.8, 6.8, 11.8];
        for (let i = 0; i < 3; i++) {
            const pMat = tex.posters[i]
                ? new THREE.MeshStandardMaterial({ map: tex.posters[i]!, roughness: 0.55 })
                : redMat;
            const pMesh = new THREE.Mesh(new THREE.BoxGeometry(0.18, 2.0, 3.2), pMat);
            pMesh.position.set(-W / 2 - 0.08, 2.75, posterZ[i]);
            group.add(pMesh);
        }

        // Downpipe near front corner (-X, -Z)
        const pipe = new THREE.CylinderGeometry(0.08, 0.08, eaveH + 0.1, 6);
        pipe.translate(-W / 2 - 0.12, eaveH * 0.5, -D / 2 + 0.2);
        blackGeos.push(pipe);

        // 9. Rear service door (+Z) so 360° camera views look finished
        const backDoorFrame = new THREE.BoxGeometry(2.2, 2.45, 0.22);
        backDoorFrame.translate(-2.0, 1.25, D / 2 + 0.04);
        blackGeos.push(backDoorFrame);
        const backDoor = new THREE.BoxGeometry(1.9, 2.25, 0.28);
        backDoor.translate(-2.0, 1.2, D / 2 + 0.04);
        whiteGeos.push(backDoor);

        // 10. Two tall white flagpoles with red ICA flags on the left front corner (+X, -Z)
        for (const fpx of [8.2, 9.6]) {
            const pole = new THREE.CylinderGeometry(0.07, 0.11, 8.6, 6);
            pole.translate(fpx, 4.3, -D / 2 - 1.2);
            whiteGeos.push(pole);
            const flag = new THREE.BoxGeometry(0.06, 2.8, 1.15);
            flag.rotateY(0.35);
            flag.translate(fpx + 0.3, 6.7, -D / 2 - 0.85);
            redGeos.push(flag);
        }

        // 11. Decorative granite boulders & grey trash bin along front entrance apron
        const boulderGeos: THREE.BufferGeometry[] = [];
        const boulders: Array<[number, number, number, number]> = [
            [-5.2, -D / 2 - 4.1, 0.82, 0.58],
            [0.8, -D / 2 - 4.3, 0.9, 0.62],
            [5.8, -D / 2 - 4.0, 0.78, 0.55]
        ];
        for (const [bx, bz, rx, ry] of boulders) {
            const b = new THREE.DodecahedronGeometry(rx, 0);
            b.scale(1.25, ry / rx, 0.92);
            b.translate(bx, ry * 0.6, bz);
            boulderGeos.push(b);
        }
        const trashBin = new THREE.BoxGeometry(0.65, 0.95, 0.55);
        trashBin.translate(-7.1, 0.54, -D / 2 - 3.3);
        whiteGeos.push(trashBin);
        const trashRim = new THREE.BoxGeometry(0.68, 0.12, 0.58);
        trashRim.translate(-7.1, 0.98, -D / 2 - 3.3);
        blackGeos.push(trashRim);

        // Merge geometry buckets
        const addBucket = (geos: THREE.BufferGeometry[], mat: THREE.Material, cast = true, receive = true) => {
            if (geos.length === 0) return;
            const m = new THREE.Mesh(mergeNormalizedGeos(geos), mat);
            m.castShadow = cast;
            m.receiveShadow = receive;
            group.add(m);
        };
        addBucket(brickGeos, brickMat);
        addBucket(woodGeos, darkWoodMat);
        addBucket(roofGeos, roofMat);
        addBucket(whiteGeos, whiteTrimMat);
        addBucket(blackGeos, blackMetalMat);
        addBucket(postGeos, postWoodMat);
        addBucket(redGeos, redMat, false, false);
        addBucket(glassGeos, glassMat, false, false);
        addBucket(boulderGeos, stoneMat);

        group.userData.size = new THREE.Vector3(W, 8, D);
        group.userData.material = MaterialType.CONCRETE;
        group.userData.colliders = [{ type: ColliderType.BOX, size: new THREE.Vector3(W, 10, D) }];

        return GeneratorUtils.freeze(group);
    },

    createGym: () => {
        const group = new THREE.Group();

        // Materials faithful to Gym Gånghester Google Maps aerial reference:
        // Pale cream-white long commercial hall, light silver-grey metal hipped roof, dark brown/charcoal east tower block
        const wallMat = new THREE.MeshStandardMaterial({ color: 0xe6e4da, roughness: 0.84, metalness: 0.05 });
        const plinthMat = new THREE.MeshStandardMaterial({ color: 0x7b7d7c, roughness: 0.92 });
        const roofMat = patchWinterSnowMaterial(new THREE.MeshStandardMaterial({ color: 0xbac0c4, roughness: 0.48, metalness: 0.42 }), { threshold: 0.32, softness: 0.22, strength: 0.94 });
        const towerMat = new THREE.MeshStandardMaterial({ color: 0x3b2c27, roughness: 0.82, metalness: 0.12 });
        const darkMetalMat = new THREE.MeshStandardMaterial({ color: 0x1e2024, roughness: 0.52, metalness: 0.48 });
        const glassMat = new THREE.MeshStandardMaterial({ color: 0x1e2a34, emissive: 0x2c343d, emissiveIntensity: 0.25, roughness: 0.16, metalness: 0.68 });
        const accentRedMat = new THREE.MeshStandardMaterial({ color: 0x9e2b25, roughness: 0.55 });

        const wallGeos: THREE.BufferGeometry[] = [];
        const plinthGeos: THREE.BufferGeometry[] = [];
        const roofGeos: THREE.BufferGeometry[] = [];
        const towerGeos: THREE.BufferGeometry[] = [];
        const metalGeos: THREE.BufferGeometry[] = [];
        const glassGeos: THREE.BufferGeometry[] = [];
        const redGeos: THREE.BufferGeometry[] = [];

        const W = 40;
        const D = 14;
        const wallH = 7.4;
        const ridgeH = 2.6;

        // 1. Main long 2-story rectangular hall
        const plinth = new THREE.BoxGeometry(W, 0.8, D); plinth.translate(0, 0.4, 0); plinthGeos.push(plinth);
        const body = new THREE.BoxGeometry(W, wallH, D); body.translate(0, 0.8 + wallH * 0.5, 0); wallGeos.push(body);

        // 2. Light grey-silver standing-seam gable roof (ridge along X)
        const overX = 0.6;
        const overZ = 0.6;
        const halfD = D / 2 + overZ;
        const angle = Math.atan2(ridgeH, D / 2);
        const slopeLen = Math.hypot(halfD, ridgeH + (overZ / (D / 2)) * ridgeH);
        const fullW = W + overX * 2;

        const rFront = new THREE.BoxGeometry(fullW - 7.5, 0.26, slopeLen);
        rFront.rotateX(angle); rFront.translate(-3.75, 0.8 + wallH + ridgeH * 0.5 + 0.08, halfD * 0.5); roofGeos.push(rFront);
        const rBack = new THREE.BoxGeometry(fullW - 7.5, 0.26, slopeLen);
        rBack.rotateX(-angle); rBack.translate(-3.75, 0.8 + wallH + ridgeH * 0.5 + 0.08, -halfD * 0.5); roofGeos.push(rBack);

        // Gable triangle on west end (-X)
        const gShape = new THREE.Shape();
        gShape.moveTo(-D / 2, 0); gShape.lineTo(D / 2, 0); gShape.lineTo(0, ridgeH); gShape.closePath();
        const gPrism = new THREE.ExtrudeGeometry(gShape, { depth: W - 7.5, bevelEnabled: false });
        gPrism.rotateY(Math.PI / 2);
        gPrism.translate(-W / 2, 0.8 + wallH, 0);
        wallGeos.push(gPrism);

        // Small terracotta/dark vents on the main silver roof (visible in aerial photo)
        for (const vx of [-16, -2, 8]) {
            const vent = new THREE.BoxGeometry(1.1, 1.0, 1.1);
            vent.translate(vx, 0.8 + wallH + ridgeH * 0.85, vx === -16 ? 0.5 : -0.8);
            towerGeos.push(vent);
        }

        // 3. Glazed white stairwell block on the east end (+X, matches reference photo!)
        const tW = 8.4;
        const tD = D + 0.4;
        const tH = 10.6;
        const tX = W / 2 - tW * 0.5 + 0.3;

        // Concrete plinth base
        const tPlinth = new THREE.BoxGeometry(tW, 1.3, tD);
        tPlinth.translate(tX, 0.65, 0);
        plinthGeos.push(tPlinth);

        // White interior core & upper gable wall band (leaving space around glass curtain walls)
        const tUpperWall = new THREE.BoxGeometry(tW, 3.0, tD);
        tUpperWall.translate(tX, 9.1, 0);
        wallGeos.push(tUpperWall);
        const tMidBand = new THREE.BoxGeometry(tW + 0.16, 0.45, tD + 0.16);
        tMidBand.translate(tX, 4.9, 0);
        wallGeos.push(tMidBand);
        // White lower spandrel panels under ground-floor glass
        const tLowerSpandrel = new THREE.BoxGeometry(tW + 0.08, 1.15, tD + 0.08);
        tLowerSpandrel.translate(tX, 1.88, 0);
        wallGeos.push(tLowerSpandrel);

        // Dark flat roof cap + shallow gable slope over the stairwell
        const tCap = new THREE.BoxGeometry(tW + 0.45, 0.32, tD + 0.45);
        tCap.translate(tX, tH + 0.16, 0);
        metalGeos.push(tCap);

        // Visible interior diagonal staircase inside the glazed stairwell
        const iStair = new THREE.BoxGeometry(0.95, 0.22, 6.8);
        iStair.rotateY(Math.PI / 2);
        iStair.rotateZ(0.55);
        iStair.translate(tX + 0.8, 3.2, 1.5);
        wallGeos.push(iStair);
        const iLanding = new THREE.BoxGeometry(2.2, 0.22, 4.4);
        iLanding.translate(tX + 2.4, 4.9, 2.2);
        wallGeos.push(iLanding);

        // Translucent-looking glazed curtain walls wrapped around +X (east end) and +Z (street side)
        const eastGlass = new THREE.BoxGeometry(0.18, 5.1, tD - 0.5);
        eastGlass.translate(tX + tW * 0.5 - 0.02, 5.0, 0);
        glassGeos.push(eastGlass);
        const southGlass = new THREE.BoxGeometry(tW - 0.5, 5.1, 0.18);
        southGlass.translate(tX, 5.0, tD * 0.5 - 0.02);
        glassGeos.push(southGlass);

        // Iconic red-framed window mullions on east gable (+X)
        const eX = tX + tW * 0.5 + 0.08;
        for (const mz of [-tD * 0.5 + 0.3, -2.3, 2.3, tD * 0.5 - 0.3]) {
            const mv = new THREE.BoxGeometry(0.16, 5.3, 0.18);
            mv.translate(eX, 5.0, mz);
            redGeos.push(mv);
        }
        for (const my of [2.45, 3.7, 5.15, 6.4, 7.6]) {
            const mh = new THREE.BoxGeometry(0.16, 0.14, tD - 0.2);
            mh.translate(eX, my, 0);
            redGeos.push(mh);
        }

        // Red-framed window mullions on street-facing side (+Z) + red entrance door at bottom-left corner
        const sZ = tD * 0.5 + 0.08;
        for (const mx of [tX - tW * 0.5 + 0.3, tX - 1.3, tX + 1.4, tX + tW * 0.5 - 0.3]) {
            const mv = new THREE.BoxGeometry(0.18, 5.3, 0.16);
            mv.translate(mx, 5.0, sZ);
            redGeos.push(mv);
        }
        for (const my of [2.45, 3.7, 5.15, 6.4, 7.6]) {
            const mh = new THREE.BoxGeometry(tW - 0.2, 0.14, 0.16);
            mh.translate(tX, my, sZ);
            redGeos.push(mh);
        }
        const sDoor = new THREE.BoxGeometry(1.5, 2.3, 0.24);
        sDoor.translate(tX - tW * 0.5 + 1.2, 2.45, sZ + 0.04);
        redGeos.push(sDoor);

        // Concrete access ramp & metal railing following the exact slope + platform return to facade (+Z)
        const rPlatX = tX - tW * 0.5 + 1.2;
        const rPlatZ = tD * 0.5 + 1.2;
        const rFrontZ = tD * 0.5 + 2.25;
        const rampPlat = new THREE.BoxGeometry(3.2, 0.28, 2.4);
        rampPlat.translate(rPlatX, 1.22, rPlatZ);
        plinthGeos.push(rampPlat);

        const rampAngle = 0.2;
        const rampSlopeLen = 6.2;
        const rampSlopeX = tX - tW * 0.5 - 3.3;
        const rampSlope = new THREE.BoxGeometry(rampSlopeLen, 0.26, 2.0);
        rampSlope.rotateZ(rampAngle);
        rampSlope.translate(rampSlopeX, 0.62, tD * 0.5 + 1.1);
        plinthGeos.push(rampSlope);

        // Sloped handrail along the ramp (+Z outer edge)
        const slopedRail = new THREE.BoxGeometry(rampSlopeLen + 0.2, 0.09, 0.09);
        slopedRail.rotateZ(rampAngle);
        slopedRail.translate(rampSlopeX, 1.58, rFrontZ);
        metalGeos.push(slopedRail);
        // Sloped handrail vertical posts down into the ramp
        for (let i = 0; i <= 3; i++) {
            const frac = (i / 3) - 0.5;
            const px = rampSlopeX + frac * rampSlopeLen * Math.cos(rampAngle);
            const pyBase = 0.62 + frac * rampSlopeLen * Math.sin(rampAngle);
            const post = new THREE.BoxGeometry(0.08, 0.96, 0.08);
            post.translate(px, pyBase + 0.48, rFrontZ);
            metalGeos.push(post);
        }

        // Horizontal handrail along the front edge of the platform (+Z)
        const platFrontRail = new THREE.BoxGeometry(3.3, 0.09, 0.09);
        platFrontRail.translate(rPlatX, 2.2, rFrontZ);
        metalGeos.push(platFrontRail);
        // Return handrail along the right side of the platform (+X edge) straight back into the facade!
        const platReturnX = rPlatX + 1.55;
        const platReturnRail = new THREE.BoxGeometry(0.09, 0.09, 2.35);
        platReturnRail.translate(platReturnX, 2.2, rPlatZ - 0.05);
        metalGeos.push(platReturnRail);
        // Platform handrail vertical posts
        for (const [px, pz] of [[rPlatX - 1.55, rFrontZ], [platReturnX, rFrontZ], [platReturnX, tD * 0.5 + 0.15]]) {
            const post = new THREE.BoxGeometry(0.08, 1.0, 0.08);
            post.translate(px, 1.72, pz);
            metalGeos.push(post);
        }

        // 4. Two rows of commercial/industrial windows along long facades (+Z street side & -Z rear)
        for (let wx = -17.5; wx <= 10.5; wx += 3.5) {
            for (const fz of [D / 2 + 0.04, -D / 2 - 0.04]) {
                // Upper row
                const uf = new THREE.BoxGeometry(1.65, 1.55, 0.16); uf.translate(wx, 5.7, fz); metalGeos.push(uf);
                const ug = new THREE.BoxGeometry(1.38, 1.3, 0.22); ug.translate(wx, 5.7, fz); glassGeos.push(ug);
                // Lower row (skip right at entrance x = -3.5)
                if (!(fz > 0 && Math.abs(wx + 3.5) < 1.8)) {
                    const lf = new THREE.BoxGeometry(1.65, 1.85, 0.16); lf.translate(wx, 2.55, fz); metalGeos.push(lf);
                    const lg = new THREE.BoxGeometry(1.38, 1.55, 0.22); lg.translate(wx, 2.55, fz); glassGeos.push(lg);
                }
            }
        }
        // Street-facing entrance canopy & glass doors (+Z)
        const entCanopy = new THREE.BoxGeometry(4.8, 0.24, 2.2); entCanopy.translate(-3.5, 3.5, D / 2 + 1.1); metalGeos.push(entCanopy);
        const entGlass = new THREE.BoxGeometry(3.2, 2.75, 0.24); entGlass.translate(-3.5, 1.4, D / 2 + 0.04); glassGeos.push(entGlass);
        const entFrame = new THREE.BoxGeometry(3.55, 3.0, 0.18); entFrame.translate(-3.5, 1.5, D / 2 + 0.04); metalGeos.push(entFrame);

        // 5. Exterior steel fire-escape staircase on west gable end (-X) properly connected to landing + adjacent window
        const stairLanding = new THREE.BoxGeometry(2.6, 0.22, 3.2);
        stairLanding.translate(-W / 2 - 1.3, 4.1, 1.2);
        metalGeos.push(stairLanding);
        // Stair run descending from landing north edge (y = 4.1, z = -0.4) cleanly to ground (y = 0, z = -5.4)
        const stairRun = new THREE.BoxGeometry(1.4, 0.24, 6.48);
        stairRun.rotateX(-0.686);
        stairRun.translate(-W / 2 - 1.3, 2.05, -2.9);
        metalGeos.push(stairRun);
        // Outer stair handrail following the exact descent angle
        const stairRail = new THREE.BoxGeometry(0.08, 0.08, 6.48);
        stairRail.rotateX(-0.686);
        stairRail.translate(-W / 2 - 2.05, 3.0, -2.9);
        metalGeos.push(stairRail);
        // Landing safety guardrails
        const landRailW = new THREE.BoxGeometry(0.08, 0.08, 3.2);
        landRailW.translate(-W / 2 - 2.55, 5.1, 1.2);
        metalGeos.push(landRailW);
        const landRailS = new THREE.BoxGeometry(2.6, 0.08, 0.08);
        landRailS.translate(-W / 2 - 1.3, 5.1, 2.75);
        metalGeos.push(landRailS);
        for (const [px, pz] of [[-W / 2 - 2.5, 2.7], [-W / 2 - 0.2, 2.7], [-W / 2 - 2.5, -0.35]]) {
            const leg = new THREE.BoxGeometry(0.16, 5.1, 0.16);
            leg.translate(px, 2.55, pz);
            metalGeos.push(leg);
        }
        // Upper balcony door on west gable + adjacent window beside the door!
        const wDoor = new THREE.BoxGeometry(0.24, 2.25, 1.45);
        wDoor.translate(-W / 2 - 0.04, 5.25, 1.2);
        metalGeos.push(wDoor);
        const wWinFrame = new THREE.BoxGeometry(0.18, 1.55, 1.7);
        wWinFrame.translate(-W / 2 - 0.04, 5.55, -2.2);
        metalGeos.push(wWinFrame);
        const wWinGlass = new THREE.BoxGeometry(0.24, 1.3, 1.45);
        wWinGlass.translate(-W / 2 - 0.04, 5.55, -2.2);
        glassGeos.push(wWinGlass);

        // 6. Built-in "GÅNGHESTER GYM" sign on street-facing facade (+Z)
        const gymSignTex = getPoiTextSignTexture('ganghester_gym', 'GÅNGHESTER GYM', '#181b20', '#ffbb33', '#3b3f47', 640, 128, 52);
        const gymSignMat = gymSignTex
            ? new THREE.MeshStandardMaterial({ map: gymSignTex, emissive: 0xffaa22, emissiveMap: gymSignTex, emissiveIntensity: 0.35, roughness: 0.4 })
            : new THREE.MeshStandardMaterial({ color: 0xffaa00 });
        const signMesh = new THREE.Mesh(new THREE.BoxGeometry(8.2, 1.35, 0.24), gymSignMat);
        signMesh.position.set(-3.5, 4.45, D / 2 + 0.18);
        group.add(signMesh);

        // Merge geometry buckets
        const addBucket = (geos: THREE.BufferGeometry[], mat: THREE.Material, cast = true, receive = true) => {
            if (geos.length === 0) return;
            const m = new THREE.Mesh(mergeNormalizedGeos(geos), mat);
            m.castShadow = cast;
            m.receiveShadow = receive;
            group.add(m);
        };
        addBucket(wallGeos, wallMat);
        addBucket(plinthGeos, plinthMat);
        addBucket(roofGeos, roofMat);
        addBucket(towerGeos, towerMat);
        addBucket(metalGeos, darkMetalMat);
        addBucket(glassGeos, glassMat, false, false);
        addBucket(redGeos, accentRedMat, false, false);

        group.userData.size = new THREE.Vector3(W, 12, D);
        group.userData.material = MaterialType.CONCRETE;
        group.userData.colliders = [{ type: ColliderType.BOX, size: new THREE.Vector3(W, 12, D) }];

        return GeneratorUtils.freeze(group);
    },

    createPizzeria: () => {
        const group = new THREE.Group();

        // Materials faithful to Gånghester Pizzeria reference photos (Bild 1 & 2):
        // Crisp off-white plaster, terracotta-red tile roof, royal-blue awnings, corrugated grey-green balconies & fenced outdoor terrace
        const wallMat = new THREE.MeshStandardMaterial({ color: 0xeae9e2, roughness: 0.86, metalness: 0.02 });
        const plinthMat = new THREE.MeshStandardMaterial({ color: 0x8d8d87, roughness: 0.92 });
        const roofMat = patchWinterSnowMaterial(new THREE.MeshStandardMaterial({ color: 0xb04838, roughness: 0.72, metalness: 0.08 }), { threshold: 0.32, softness: 0.22, strength: 0.94 });
        const awningMat = new THREE.MeshStandardMaterial({ color: 0x2663c4, roughness: 0.65, metalness: 0.08 });
        const balconyMat = new THREE.MeshStandardMaterial({ color: 0x9fa9a2, roughness: 0.55, metalness: 0.35 });
        const trimMat = new THREE.MeshStandardMaterial({ color: 0xf0f0ec, roughness: 0.62 });
        const glassMat = new THREE.MeshStandardMaterial({ color: 0x1e2c36, emissive: 0x4a3822, emissiveIntensity: 0.32, roughness: 0.16, metalness: 0.68 });
        const redPanelMat = new THREE.MeshStandardMaterial({ color: 0xa82e2a, roughness: 0.65 });
        const ironMat = new THREE.MeshStandardMaterial({ color: 0x222528, roughness: 0.5, metalness: 0.55 });
        const woodMat = new THREE.MeshStandardMaterial({ color: 0x8b623f, roughness: 0.88 });

        const wallGeos: THREE.BufferGeometry[] = [];
        const plinthGeos: THREE.BufferGeometry[] = [];
        const roofGeos: THREE.BufferGeometry[] = [];
        const awningGeos: THREE.BufferGeometry[] = [];
        const balconyGeos: THREE.BufferGeometry[] = [];
        const trimGeos: THREE.BufferGeometry[] = [];
        const glassGeos: THREE.BufferGeometry[] = [];
        const redGeos: THREE.BufferGeometry[] = [];
        const ironGeos: THREE.BufferGeometry[] = [];
        const woodGeos: THREE.BufferGeometry[] = [];

        const W = 18;
        const D = 11.5;
        const plinthH = 0.85;
        const wallH = 7.1;

        // 1. Main white plaster body & grey concrete basement plinth
        const plinth = new THREE.BoxGeometry(W + 0.1, plinthH, D + 0.1);
        plinth.translate(0, plinthH * 0.5, 0);
        plinthGeos.push(plinth);
        const body = new THREE.BoxGeometry(W, wallH, D);
        body.translate(0, plinthH + wallH * 0.5, 0);
        wallGeos.push(body);

        // 2. Terracotta-red hipped clay tile roof + 2 white chimneys + 2 small skylights (Bild 1 & 2)
        const rGeo = new THREE.ConeGeometry(Math.SQRT1_2, 3.2, 4);
        rGeo.rotateY(Math.PI / 4);
        rGeo.scale(W + 1.4, 1.0, D + 1.4);
        rGeo.translate(0, plinthH + wallH + 1.55, 0);
        roofGeos.push(rGeo);
        for (const cx of [-2.4, 2.2]) {
            const chim = new THREE.BoxGeometry(1.15, 2.2, 1.15);
            chim.translate(cx, plinthH + wallH + 2.8, cx < 0 ? -0.8 : -0.4);
            trimGeos.push(chim);
            const cap = new THREE.BoxGeometry(1.3, 0.18, 1.3);
            cap.translate(cx, plinthH + wallH + 3.95, cx < 0 ? -0.8 : -0.4);
            ironGeos.push(cap);
        }

        // White gutters & corner downpipes
        for (const gx of [-W / 2 - 0.1, W / 2 + 0.1]) {
            const pipe = new THREE.CylinderGeometry(0.08, 0.08, wallH + plinthH, 6);
            pipe.translate(gx, (wallH + plinthH) * 0.5, D / 2 + 0.08);
            trimGeos.push(pipe);
        }

        // 3. Front facade (+Z): basement windows, storefront windows, red promo bands, 2 doors, 3 royal-blue awnings
        for (const bx of [-6.8, -5.2, -1.8, 1.8, 5.2, 6.8]) {
            const bw = new THREE.BoxGeometry(0.95, 0.42, 0.18);
            bw.translate(bx, 0.45, D / 2 + 0.06);
            glassGeos.push(bw);
        }
        // Main storefront glass panes & doors
        const frontWindows = [
            { x: -6.2, w: 3.1, h: 2.35, redTop: false },
            { x: -2.0, w: 2.4, h: 1.95, redTop: true },
            { x: 2.0, w: 2.4, h: 1.95, redTop: true },
            { x: 6.2, w: 3.1, h: 2.35, redTop: false }
        ];
        for (const fw of frontWindows) {
            const wf = new THREE.BoxGeometry(fw.w + 0.22, fw.h + 0.22, 0.16);
            wf.translate(fw.x, 2.25, D / 2 + 0.03);
            trimGeos.push(wf);
            const wg = new THREE.BoxGeometry(fw.w, fw.h, 0.22);
            wg.translate(fw.x, 2.25, D / 2 + 0.03);
            glassGeos.push(wg);
            if (fw.redTop) {
                const rb = new THREE.BoxGeometry(fw.w, 0.36, 0.26);
                rb.translate(fw.x, 3.1, D / 2 + 0.04);
                redGeos.push(rb);
            }
        }
        // Center small window + 2 glazed entry doors + concrete steps
        const cWin = new THREE.BoxGeometry(1.0, 1.2, 0.22); cWin.translate(0, 2.35, D / 2 + 0.03); glassGeos.push(cWin);
        for (const dx of [-3.9, 3.9]) {
            const dG = new THREE.BoxGeometry(1.25, 2.35, 0.24); dG.translate(dx, 2.15, D / 2 + 0.03); glassGeos.push(dG);
            const dF = new THREE.BoxGeometry(1.45, 2.55, 0.18); dF.translate(dx, 2.25, D / 2 + 0.03); woodGeos.push(dF);
            const step = new THREE.BoxGeometry(1.9, 0.45, 1.2); step.translate(dx, 0.22, D / 2 + 0.65); plinthGeos.push(step);
        }
        // Front terrace plinth strip across building front
        const frontPad = new THREE.BoxGeometry(W + 0.8, 0.38, 1.8);
        frontPad.translate(0, 0.19, D / 2 + 0.9);
        plinthGeos.push(frontPad);

        // 3 Royal-blue storefront awnings
        for (const ax of [-6.0, 0, 6.0]) {
            const aw = new THREE.BoxGeometry(ax === 0 ? 6.2 : 3.6, 0.14, 1.35);
            aw.rotateX(0.32);
            aw.translate(ax, 3.55, D / 2 + 0.68);
            awningGeos.push(aw);
        }

        // 4. Built-in "GÅNGHESTER PIZZERIA" black-and-white sign centered above entrance
        const pSignTex = getPoiTextSignTexture('ganghester_pizzeria', 'GÅNGHESTER  PIZZERIA', '#1c1e22', '#f6f6f2', '#3a3e44', 768, 128, 52);
        const pSignMat = pSignTex
            ? new THREE.MeshStandardMaterial({ map: pSignTex, emissive: 0xffffff, emissiveMap: pSignTex, emissiveIntensity: 0.25, roughness: 0.45 })
            : ironMat;
        const pSign = new THREE.Mesh(new THREE.BoxGeometry(4.8, 0.95, 0.22), pSignMat);
        pSign.position.set(0, 4.35, D / 2 + 0.18);
        group.add(pSign);

        // 5. Upper floor windows + 2 signature projecting corrugated-metal balconies (Bild 2)
        for (const bx of [-4.6, 4.6]) {
            const slab = new THREE.BoxGeometry(3.8, 0.22, 1.65); slab.translate(bx, 4.85, D / 2 + 0.82); plinthGeos.push(slab);
            const railF = new THREE.BoxGeometry(3.8, 1.05, 0.16); railF.translate(bx, 5.45, D / 2 + 1.58); balconyGeos.push(railF);
            const railL = new THREE.BoxGeometry(0.16, 1.05, 1.65); railL.translate(bx - 1.82, 5.45, D / 2 + 0.82); balconyGeos.push(railL);
            const railR = new THREE.BoxGeometry(0.16, 1.05, 1.65); railR.translate(bx + 1.82, 5.45, D / 2 + 0.82); balconyGeos.push(railR);
            const bWin = new THREE.BoxGeometry(2.1, 1.75, 0.22); bWin.translate(bx, 5.95, D / 2 + 0.03); glassGeos.push(bWin);
            const bFrm = new THREE.BoxGeometry(2.35, 1.98, 0.16); bFrm.translate(bx, 5.95, D / 2 + 0.03); trimGeos.push(bFrm);
        }
        for (const ux of [-1.4, 1.4]) {
            const uf = new THREE.BoxGeometry(1.5, 1.45, 0.16); uf.translate(ux, 6.25, D / 2 + 0.03); trimGeos.push(uf);
            const ug = new THREE.BoxGeometry(1.26, 1.22, 0.22); ug.translate(ux, 6.25, D / 2 + 0.03); glassGeos.push(ug);
        }
        // Rear windows (-Z) so 360° looks finished
        for (const rx of [-5.2, -1.8, 1.8, 5.2]) {
            const rg1 = new THREE.BoxGeometry(1.3, 1.35, 0.22); rg1.translate(rx, 2.75, -D / 2 - 0.03); glassGeos.push(rg1);
            const rg2 = new THREE.BoxGeometry(1.3, 1.35, 0.22); rg2.translate(rx, 5.95, -D / 2 - 0.03); glassGeos.push(rg2);
        }

        // White satellite dish on left gable (-X)
        const dish = new THREE.CylinderGeometry(0.8, 0.8, 0.14, 12);
        dish.rotateZ(Math.PI / 2);
        dish.rotateY(0.35);
        dish.translate(-W / 2 - 0.55, 5.2, 3.6);
        trimGeos.push(dish);

        // 6. UTESERVERING (fenced outdoor terrace on the left side -X, as explicitly requested!)
        const tx = -W / 2 - 3.6;
        const tz = 1.6;
        const tw = 6.8;
        const td = 7.4;
        const tPad = new THREE.BoxGeometry(tw, 0.22, td);
        tPad.translate(tx, 0.11, tz);
        plinthGeos.push(tPad);

        // Low dark iron perimeter railing around outdoor seating
        const railBars: Array<[number, number, number, number]> = [
            [tx, tz + td / 2 - 0.08, tw, 0.12],
            [tx, tz - td / 2 + 0.08, tw, 0.12],
            [tx - tw / 2 + 0.08, tz, 0.12, td]
        ];
        for (const [rx, rz, rw, rd] of railBars) {
            const rTop = new THREE.BoxGeometry(rw, 0.1, rd);
            rTop.translate(rx, 1.12, rz);
            ironGeos.push(rTop);
        }
        for (let i = 0; i <= 4; i++) {
            const p1 = new THREE.BoxGeometry(0.12, 1.05, 0.12);
            p1.translate(tx - tw / 2 + 0.15 + i * (tw - 0.3) / 4, 0.65, tz + td / 2 - 0.08);
            ironGeos.push(p1);
        }
        // Red windbreak/Coca-Cola style divider panels on front edge of terrace
        for (const px of [tx - 1.7, tx + 1.6]) {
            const panel = new THREE.BoxGeometry(2.5, 0.9, 0.12);
            panel.translate(px, 0.72, tz + td / 2 - 0.18);
            redGeos.push(panel);
        }
        // 3 wooden outdoor picnic tables inside the terrace
        for (const tbz of [tz - 2.0, tz + 0.2, tz + 2.2]) {
            const top = new THREE.BoxGeometry(2.2, 0.12, 0.95); top.translate(tx - 0.2, 0.92, tbz); woodGeos.push(top);
            const b1 = new THREE.BoxGeometry(2.2, 0.1, 0.35); b1.translate(tx - 0.2, 0.56, tbz - 0.75); woodGeos.push(b1);
            const b2 = new THREE.BoxGeometry(2.2, 0.1, 0.35); b2.translate(tx - 0.2, 0.56, tbz + 0.75); woodGeos.push(b2);
            const leg = new THREE.BoxGeometry(0.16, 0.78, 1.6); leg.translate(tx - 0.85, 0.52, tbz); woodGeos.push(leg);
            const leg2 = new THREE.BoxGeometry(0.16, 0.78, 1.6); leg2.translate(tx + 0.45, 0.52, tbz); woodGeos.push(leg2);
        }

        // Merge geometry buckets
        const addBucket = (geos: THREE.BufferGeometry[], mat: THREE.Material, cast = true, receive = true) => {
            if (geos.length === 0) return;
            const m = new THREE.Mesh(mergeNormalizedGeos(geos), mat);
            m.castShadow = cast;
            m.receiveShadow = receive;
            group.add(m);
        };
        addBucket(wallGeos, wallMat);
        addBucket(plinthGeos, plinthMat);
        addBucket(roofGeos, roofMat);
        addBucket(awningGeos, awningMat);
        addBucket(balconyGeos, balconyMat);
        addBucket(trimGeos, trimMat);
        addBucket(glassGeos, glassMat, false, false);
        addBucket(redGeos, redPanelMat, false, false);
        addBucket(ironGeos, ironMat);
        addBucket(woodGeos, woodMat);

        group.userData.size = new THREE.Vector3(26, 12, 14);
        group.userData.material = MaterialType.CONCRETE;
        group.userData.colliders = [
            { type: ColliderType.BOX, size: new THREE.Vector3(W, 10, D) },
            { type: ColliderType.BOX, size: new THREE.Vector3(tw, 1.5, td), offset: new THREE.Vector3(tx, 0, tz) }
        ];

        return GeneratorUtils.freeze(group);
    },

    createDealership: () => {
        const group = new THREE.Group();

        // Materials faithful to Borås Bildemontering AB reference photos (Bild 1 & 2):
        // White/light-grey industrial cladding, dark charcoal roofs, blue-grey vertical bay steel
        const whiteWallMat = new THREE.MeshStandardMaterial({ color: 0xe2e4e6, roughness: 0.72, metalness: 0.18 });
        const bayWallMat = new THREE.MeshStandardMaterial({ color: 0x6b7b8c, roughness: 0.58, metalness: 0.35 });
        const darkRoofMat = patchWinterSnowMaterial(new THREE.MeshStandardMaterial({ color: 0x262a30, roughness: 0.65, metalness: 0.28 }), { threshold: 0.32, softness: 0.22, strength: 0.94 });
        const plinthMat = new THREE.MeshStandardMaterial({ color: 0x868a8e, roughness: 0.9 });
        const metalMat = new THREE.MeshStandardMaterial({ color: 0x1e2126, roughness: 0.48, metalness: 0.52 });
        const doorMat = new THREE.MeshStandardMaterial({ color: 0x3b424a, roughness: 0.55, metalness: 0.38 });
        const glassMat = new THREE.MeshStandardMaterial({ color: 0x1c2832, emissive: 0x362a1d, emissiveIntensity: 0.32, roughness: 0.18, metalness: 0.68 });

        const whiteGeos: THREE.BufferGeometry[] = [];
        const bayGeos: THREE.BufferGeometry[] = [];
        const roofGeos: THREE.BufferGeometry[] = [];
        const plinthGeos: THREE.BufferGeometry[] = [];
        const metalGeos: THREE.BufferGeometry[] = [];
        const doorGeos: THREE.BufferGeometry[] = [];
        const glassGeos: THREE.BufferGeometry[] = [];

        // 1. LEFT / LOWER WING: Office & Garage Wing (entrance at +Z where Nathalie waits!)
        const lwW = 20;
        const lwD = 12;
        const lwH = 4.6;
        const lwX = -9;
        const lwZ = 4;

        const lwPlinth = new THREE.BoxGeometry(lwW + 0.2, 0.5, lwD + 0.2);
        lwPlinth.translate(lwX, 0.25, lwZ);
        plinthGeos.push(lwPlinth);
        const lwBody = new THREE.BoxGeometry(lwW, lwH, lwD);
        lwBody.translate(lwX, 0.5 + lwH * 0.5, lwZ);
        whiteGeos.push(lwBody);

        // Gable prism & dark pitched roof running along X
        const lwGable = new THREE.Shape();
        lwGable.moveTo(-lwD / 2, 0); lwGable.lineTo(lwD / 2, 0); lwGable.lineTo(0, 2.2); lwGable.closePath();
        const lwPrism = new THREE.ExtrudeGeometry(lwGable, { depth: lwW, bevelEnabled: false });
        lwPrism.rotateY(Math.PI / 2);
        lwPrism.translate(lwX - lwW / 2, 0.5 + lwH, lwZ);
        whiteGeos.push(lwPrism);

        const lwSlope = Math.hypot(lwD / 2 + 0.5, 2.38);
        const lwAng = Math.atan2(2.2, lwD / 2);
        const lrF = new THREE.BoxGeometry(lwW + 0.9, 0.26, lwSlope);
        lrF.rotateX(lwAng); lrF.translate(lwX, 0.5 + lwH + 1.15, lwZ + lwD * 0.25 + 0.12); roofGeos.push(lrF);
        const lrB = new THREE.BoxGeometry(lwW + 0.9, 0.26, lwSlope);
        lrB.rotateX(-lwAng); lrB.translate(lwX, 0.5 + lwH + 1.15, lwZ - lwD * 0.25 - 0.12); roofGeos.push(lrB);

        // Front garage doors & office glass entrance (+Z facing Nathalie at z = 13)
        for (const dx of [-14.2, -9.4, -4.6]) {
            const gFrame = new THREE.BoxGeometry(3.6, 3.3, 0.2); gFrame.translate(dx, 1.9, lwZ + lwD / 2 + 0.04); metalGeos.push(gFrame);
            const gDoor = new THREE.BoxGeometry(3.2, 3.05, 0.24); gDoor.translate(dx, 1.8, lwZ + lwD / 2 + 0.04); doorGeos.push(gDoor);
        }
        // Locked glazed entry door near right side of wing (-0.8)
        const eFrame = new THREE.BoxGeometry(1.9, 2.6, 0.22); eFrame.translate(-0.8, 1.6, lwZ + lwD / 2 + 0.04); metalGeos.push(eFrame);
        const eGlass = new THREE.BoxGeometry(1.55, 2.35, 0.26); eGlass.translate(-0.8, 1.55, lwZ + lwD / 2 + 0.04); glassGeos.push(eGlass);
        const ePad = new THREE.BoxGeometry(2.6, 0.22, 1.8); ePad.translate(-0.8, 0.11, lwZ + lwD / 2 + 0.9); plinthGeos.push(ePad);

        // Built-in "BORÅS BILDEMONTERING AB" sign above the left wing front (+Z)
        const signTex = getPoiTextSignTexture('boras_bildem', 'BORÅS BILDEMONTERING AB', '#181c22', '#f2f4f6', '#c92a2a', 768, 128, 42);
        const signMat = signTex
            ? new THREE.MeshStandardMaterial({ map: signTex, emissive: 0xffffff, emissiveMap: signTex, emissiveIntensity: 0.22, roughness: 0.42 })
            : metalMat;
        const signMesh = new THREE.Mesh(new THREE.BoxGeometry(10.5, 1.45, 0.26), signMat);
        signMesh.position.set(lwX, 4.45, lwZ + lwD / 2 + 0.2);
        group.add(signMesh);

        // 2. RIGHT / LARGER WAREHOUSE HALL (connected seamlessly on +X, Bild 1 & 2)
        const whW = 22;
        const whD = 20;
        const whH = 7.4;
        const whX = 11;
        const whZ = -2;

        const whPlinth = new THREE.BoxGeometry(whW + 0.2, 0.6, whD + 0.2);
        whPlinth.translate(whX, 0.3, whZ);
        plinthGeos.push(whPlinth);
        const whBody = new THREE.BoxGeometry(whW, whH, whD);
        whBody.translate(whX, 0.6 + whH * 0.5, whZ);
        whiteGeos.push(whBody);

        // Blue-grey vertical corrugated lower bay cladding on +Z and +X facades (iconic in Bild 1 & 2!)
        const bayS = new THREE.BoxGeometry(whW + 0.12, 4.6, 0.22);
        bayS.translate(whX, 2.9, whZ + whD / 2 + 0.04);
        bayGeos.push(bayS);
        const bayE = new THREE.BoxGeometry(0.22, 4.6, whD + 0.12);
        bayE.translate(whX + whW / 2 + 0.04, 2.9, whZ);
        bayGeos.push(bayE);
        // Subtle vertical structural ribs along the blue-grey bay wall
        for (let rx = whX - whW / 2 + 1.8; rx <= whX + whW / 2 - 1.5; rx += 2.6) {
            const rib = new THREE.BoxGeometry(0.18, 4.7, 0.32);
            rib.translate(rx, 2.9, whZ + whD / 2 + 0.08);
            metalGeos.push(rib);
        }

        // Low-pitched dark charcoal warehouse roof + perimeter fascia trim
        const whRoof = new THREE.BoxGeometry(whW + 0.8, 0.55, whD + 0.8);
        whRoof.translate(whX, 0.6 + whH + 0.25, whZ);
        roofGeos.push(whRoof);
        const whFascia = new THREE.BoxGeometry(whW + 0.9, 0.72, whD + 0.9);
        whFascia.translate(whX, 0.6 + whH + 0.02, whZ);
        roofGeos.push(whFascia);

        // Recessed tall truck loading bay door tucked on the warehouse front-west corner
        const loadFrame = new THREE.BoxGeometry(4.4, 4.8, 0.28);
        loadFrame.translate(whX - 6.8, 2.8, whZ + whD / 2 + 0.08);
        metalGeos.push(loadFrame);
        const loadVoid = new THREE.BoxGeometry(3.8, 4.4, 0.32);
        loadVoid.translate(whX - 6.8, 2.6, whZ + whD / 2 + 0.1);
        doorGeos.push(loadVoid);
        const loadPad = new THREE.BoxGeometry(5.2, 0.26, 2.8);
        loadPad.translate(whX - 6.8, 0.13, whZ + whD / 2 + 1.4);
        plinthGeos.push(loadPad);

        // Merge geometry buckets
        const addBucket = (geos: THREE.BufferGeometry[], mat: THREE.Material, cast = true, receive = true) => {
            if (geos.length === 0) return;
            const m = new THREE.Mesh(mergeNormalizedGeos(geos), mat);
            m.castShadow = cast;
            m.receiveShadow = receive;
            group.add(m);
        };
        addBucket(whiteGeos, whiteWallMat);
        addBucket(bayGeos, bayWallMat);
        addBucket(roofGeos, darkRoofMat);
        addBucket(plinthGeos, plinthMat);
        addBucket(metalGeos, metalMat);
        addBucket(doorGeos, doorMat);
        addBucket(glassGeos, glassMat, false, false);

        group.userData.size = new THREE.Vector3(44, 10, 26);
        group.userData.material = MaterialType.CONCRETE;
        group.userData.colliders = [
            { type: ColliderType.BOX, size: new THREE.Vector3(lwW, 8, lwD), offset: new THREE.Vector3(lwX, 0, lwZ) },
            { type: ColliderType.BOX, size: new THREE.Vector3(whW, 10, whD), offset: new THREE.Vector3(whX, 0, whZ) }
        ];
        return GeneratorUtils.freeze(group);
    },

    createFarm: () => {
        const group = ObjectGenerator.createBuilding(22, 7.5, 16, 0x7c2e2e, true, true);

        // White Swedish corner trim & front double garage door
        const trimMat = MATERIALS.plaster;
        const doorMat = MATERIALS.camp_darkerWood || MATERIALS.wood;
        const metalMat = MATERIALS.steel || MATERIALS.blackMetal;

        const trimGeos: THREE.BufferGeometry[] = [];
        const corners: [number, number][] = [[-11.05, -8.05], [11.05, -8.05], [-11.05, 8.05], [11.05, 8.05]];
        for (let i = 0; i < corners.length; i++) {
            const c = new THREE.BoxGeometry(0.45, 7.6, 0.45);
            c.translate(corners[i][0], 3.8, corners[i][1]);
            trimGeos.push(c);
        }
        // Garage door frame lintel & jambs on front (+Z)
        const lintel = new THREE.BoxGeometry(6.8, 0.4, 0.35);
        lintel.translate(-3.5, 4.4, 8.1);
        trimGeos.push(lintel);
        const trimMesh = new THREE.Mesh(BufferGeometryUtils.mergeGeometries(trimGeos), trimMat);
        trimMesh.castShadow = true;
        trimMesh.receiveShadow = true;
        group.add(trimMesh);

        // Double garage doors (dark timber panels with cross braces)
        const doorGeo = new THREE.BoxGeometry(6.2, 4.2, 0.25);
        doorGeo.translate(-3.5, 2.1, 8.08);
        const garageDoor = new THREE.Mesh(doorGeo, doorMat);
        garageDoor.castShadow = true;
        garageDoor.receiveShadow = true;
        group.add(garageDoor);

        // Front porch canopy over main entry (+X side of front wall)
        const canopyGeo = new THREE.BoxGeometry(4.5, 0.3, 2.4);
        canopyGeo.translate(5.5, 3.6, 9.1);
        const canopy = new THREE.Mesh(canopyGeo, metalMat);
        canopy.castShadow = true;
        group.add(canopy);

        // Metallic grain silo beside the farm
        const siloParts: THREE.BufferGeometry[] = [];
        const siloBody = new THREE.CylinderGeometry(3.0, 3.0, 11.0, 12);
        siloBody.translate(14.5, 5.5, -2.5);
        siloParts.push(siloBody);
        const siloCap = new THREE.ConeGeometry(3.15, 2.4, 12);
        siloCap.translate(14.5, 12.2, -2.5);
        siloParts.push(siloCap);
        const siloMesh = new THREE.Mesh(BufferGeometryUtils.mergeGeometries(siloParts), metalMat);
        siloMesh.castShadow = true;
        siloMesh.receiveShadow = true;
        group.add(siloMesh);

        group.userData.colliders = [
            { type: ColliderType.BOX, size: new THREE.Vector3(22, 8, 16) },
            { type: ColliderType.SPHERE, radius: 3.2, offset: new THREE.Vector3(14.5, 0, -2.5) }
        ];
        group.userData.effects = [{ type: EffectType.FIRE, smoke: true, intensity: 35, distance: 35, onRoof: true }];
        return group;
    },

    createEggFarm: () => {
        // Long pale-ochre agricultural poultry & egg packing hall
        const group = ObjectGenerator.createBuilding(28, 6.5, 14, 0x8e7c58, true, true);
        const metalMat = MATERIALS.steel || MATERIALS.blackMetal;
        const darkMetal = MATERIALS.blackMetal || metalMat;
        const woodMat = MATERIALS.wood || MATERIALS.treeTrunk;

        // Wide industrial roll-up corrugated garage door on front (+Z)
        const rollParts: THREE.BufferGeometry[] = [];
        const rollDoor = new THREE.BoxGeometry(6.4, 4.2, 0.25);
        rollDoor.translate(0, 2.1, 7.12);
        rollParts.push(rollDoor);
        for (let r = 0; r < 6; r++) {
            const slat = new THREE.BoxGeometry(6.5, 0.08, 0.34);
            slat.translate(0, 0.6 + r * 0.65, 7.14);
            rollParts.push(slat);
        }
        // 3 Roof ventilation cowls
        for (let v = -8; v <= 8; v += 8) {
            const vent = new THREE.CylinderGeometry(0.65, 0.8, 1.4, 8);
            vent.translate(v, 7.2, 0);
            rollParts.push(vent);
        }
        const metalDetails = new THREE.Mesh(BufferGeometryUtils.mergeGeometries(rollParts), metalMat);
        metalDetails.castShadow = true;
        metalDetails.receiveShadow = true;
        group.add(metalDetails);

        // Concrete loading dock pad in front of the roll-up door
        const dockGeo = new THREE.BoxGeometry(7.6, 0.45, 2.6);
        dockGeo.translate(0, 0.22, 8.3);
        const dock = new THREE.Mesh(dockGeo, MATERIALS.concrete);
        dock.receiveShadow = true;
        group.add(dock);

        // Wooden egg crates & attached Swedish Chicken Coop ("Hönshus") + fenced yard on the west side (-X)
        const woodParts: THREE.BufferGeometry[] = [];
        const crateCoords: [number, number, number][] = [[-5.2, 0.45, 8.4], [-4.2, 0.45, 8.6], [-4.7, 1.25, 8.5], [4.8, 0.45, 8.3]];
        for (let i = 0; i < crateCoords.length; i++) {
            const cr = new THREE.BoxGeometry(0.85, 0.75, 0.85);
            cr.translate(crateCoords[i][0], crateCoords[i][1], crateCoords[i][2]);
            woodParts.push(cr);
        }
        // Chicken run fence posts & rails (open south end so hens & player can roam in/out)
        const penPosts: [number, number][] = [[-14.5, -5.5], [-20.5, -5.5], [-20.5, 0], [-20.5, 5.5], [-14.5, 5.5]];
        for (let i = 0; i < penPosts.length; i++) {
            const p = new THREE.BoxGeometry(0.20, 1.85, 0.20);
            p.translate(penPosts[i][0], 0.92, penPosts[i][1]);
            woodParts.push(p);
        }
        const railN = new THREE.BoxGeometry(6.2, 0.12, 0.12); railN.translate(-17.5, 1.55, -5.5); woodParts.push(railN);
        const railN2 = new THREE.BoxGeometry(6.2, 0.10, 0.10); railN2.translate(-17.5, 0.65, -5.5); woodParts.push(railN2);
        const railW = new THREE.BoxGeometry(0.12, 0.12, 11.2); railW.translate(-20.5, 1.55, 0); woodParts.push(railW);
        const railW2 = new THREE.BoxGeometry(0.10, 0.10, 11.2); railW2.translate(-20.5, 0.65, 0); woodParts.push(railW2);
        // Slatted wooden chicken ramp leading from the coop door into the run
        const ramp = new THREE.BoxGeometry(0.75, 0.08, 2.2);
        ramp.rotateX(0.32);
        ramp.translate(-17.4, 0.42, -0.35);
        woodParts.push(ramp);
        // Feeding trough in the chicken yard
        const trough = new THREE.BoxGeometry(1.6, 0.26, 0.42);
        trough.translate(-17.5, 0.13, 3.2);
        woodParts.push(trough);
        // Coop stilts (4 legs)
        for (const [lx, lz] of [[-19.1, -4.3], [-15.7, -4.3], [-19.1, -1.5], [-15.7, -1.5]]) {
            const stilt = new THREE.BoxGeometry(0.16, 0.72, 0.16);
            stilt.translate(lx, 0.36, lz);
            woodParts.push(stilt);
        }
        const woodMesh = new THREE.Mesh(BufferGeometryUtils.mergeGeometries(woodParts), woodMat);
        woodMesh.castShadow = true;
        woodMesh.receiveShadow = true;
        group.add(woodMesh);

        // Falu-red Chicken Coop house ("Hönshus") with nesting box & snow-dusted gabled roof
        const coopRedMat = new THREE.MeshStandardMaterial({ color: 0x7a221d, roughness: 0.88, userData: { isSharedAsset: true } });
        const coopBody = new THREE.Mesh(new THREE.BoxGeometry(3.7, 1.85, 3.0), coopRedMat);
        coopBody.position.set(-17.4, 1.60, -2.9);
        coopBody.castShadow = true;
        coopBody.receiveShadow = true;
        group.add(coopBody);

        // Side nesting box protrusion
        const nestBox = new THREE.Mesh(new THREE.BoxGeometry(0.65, 0.72, 1.85), coopRedMat);
        nestBox.position.set(-19.55, 1.25, -2.9);
        nestBox.castShadow = true;
        group.add(nestBox);

        // Dark chicken pop-hole opening on south front of coop
        const popHole = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.82, 0.14), darkMetal);
        popHole.position.set(-17.4, 1.15, -1.38);
        group.add(popHole);

        // Snow-dusted pitched roof on the chicken coop
        const coopRoofMat = MATERIALS.snow || new THREE.MeshStandardMaterial({ color: 0xdce4ee, roughness: 0.9, userData: { isSharedAsset: true } });
        const roofL = new THREE.Mesh(new THREE.BoxGeometry(2.35, 0.16, 3.45), coopRoofMat);
        roofL.position.set(-18.35, 2.86, -2.9);
        roofL.rotation.z = 0.42;
        roofL.castShadow = true;
        group.add(roofL);
        const roofR = new THREE.Mesh(new THREE.BoxGeometry(2.35, 0.16, 3.45), coopRoofMat);
        roofR.position.set(-16.45, 2.86, -2.9);
        roofR.rotation.z = -0.42;
        roofR.castShadow = true;
        group.add(roofR);

        // Chicken wire mesh panels on north & west sides of the yard
        if (MATERIALS.fenceMesh) {
            const wireN = new THREE.Mesh(new THREE.PlaneGeometry(6.0, 1.55), MATERIALS.fenceMesh);
            wireN.position.set(-17.5, 0.82, -5.5);
            group.add(wireN);
            const wireW = new THREE.Mesh(new THREE.PlaneGeometry(11.0, 1.55), MATERIALS.fenceMesh);
            wireW.rotation.y = Math.PI / 2;
            wireW.position.set(-20.5, 0.82, 0);
            group.add(wireW);
        }

        // Feed hopper bin on east side (+X)
        const hopper = new THREE.Mesh(new THREE.CylinderGeometry(1.4, 0.6, 4.2, 8), darkMetal);
        hopper.position.set(16.0, 2.8, 2.0);
        hopper.castShadow = true;
        group.add(hopper);

        group.userData.colliders = [
            { type: ColliderType.BOX, size: new THREE.Vector3(28, 7, 14) },
            { type: ColliderType.BOX, size: new THREE.Vector3(4.2, 3.0, 3.4), offset: new THREE.Vector3(-17.4, 0, -2.9) }
        ];
        group.userData.effects = [{ type: EffectType.FIRE, smoke: true, intensity: 90, distance: 35, onRoof: true }];
        return group;
    },

    createBarn: () => {
        // Tall weathered Swedish timber barn — actively burning!
        const group = ObjectGenerator.createBuilding(24, 9.5, 18, 0x6b221e, true, true);
        const trimMat = MATERIALS.plaster;
        const doorMat = MATERIALS.camp_darkerWood || MATERIALS.wood;

        // Large double sliding barn doors with X-bracing on front (+Z)
        const doorParts: THREE.BufferGeometry[] = [];
        const leftDoor = new THREE.BoxGeometry(3.6, 5.6, 0.28);
        leftDoor.translate(-2.2, 2.8, 9.14);
        doorParts.push(leftDoor);
        const rightDoor = new THREE.BoxGeometry(3.6, 5.6, 0.28);
        rightDoor.translate(2.4, 2.8, 9.14);
        doorParts.push(rightDoor);
        // Upper hayloft hatch & protruding hoist beam
        const hatch = new THREE.BoxGeometry(2.6, 2.2, 0.25);
        hatch.translate(0, 7.6, 9.12);
        doorParts.push(hatch);
        const hoistBeam = new THREE.BoxGeometry(0.35, 0.35, 2.4);
        hoistBeam.translate(0, 9.1, 10.1);
        doorParts.push(hoistBeam);
        const doorsMesh = new THREE.Mesh(BufferGeometryUtils.mergeGeometries(doorParts), doorMat);
        doorsMesh.castShadow = true;
        doorsMesh.receiveShadow = true;
        group.add(doorsMesh);

        // White X-braces & top sliding track
        const braceParts: THREE.BufferGeometry[] = [];
        const track = new THREE.BoxGeometry(10.0, 0.24, 0.35);
        track.translate(0, 5.8, 9.2);
        braceParts.push(track);
        const xOffsets = [-2.2, 2.4];
        for (let i = 0; i < xOffsets.length; i++) {
            const b1 = new THREE.BoxGeometry(0.22, 5.8, 0.14);
            b1.rotateZ(0.55);
            b1.translate(xOffsets[i], 2.8, 9.3);
            braceParts.push(b1);
            const b2 = new THREE.BoxGeometry(0.22, 5.8, 0.14);
            b2.rotateZ(-0.55);
            b2.translate(xOffsets[i], 2.8, 9.3);
            braceParts.push(b2);
        }
        const bracesMesh = new THREE.Mesh(BufferGeometryUtils.mergeGeometries(braceParts), trimMat);
        bracesMesh.castShadow = true;
        group.add(bracesMesh);

        group.userData.colliders = [
            { type: ColliderType.BOX, size: new THREE.Vector3(24, 10, 18) }
        ];
        // Actively burning barn roof with heavy smoke & bright firelight
        group.userData.effects = [{ type: EffectType.FIRE, smoke: true, intensity: 145, distance: 45, onRoof: true }];
        return group;
    },

    // Moved from ObjectGenerator — Rebuilt to match Häglaredsmasten (tall steel lattice + red/white spire + 15 guy-wires anchored in concrete)
    createMast: () => {
        const group = new THREE.Group();

        const concreteGeos: THREE.BufferGeometry[] = [];
        const steelGeos: THREE.BufferGeometry[] = [];
        const redGeos: THREE.BufferGeometry[] = [];
        const whiteGeos: THREE.BufferGeometry[] = [];
        const wireGeos: THREE.BufferGeometry[] = [];

        // Helper: create a thin cylinder connecting two 3D points (for lattice braces & guy-wires)
        const _pA = new THREE.Vector3();
        const _pB = new THREE.Vector3();
        const _mid = new THREE.Vector3();
        const _dir = new THREE.Vector3();
        const _upY = new THREE.Vector3(0, 1, 0);
        const _quat = new THREE.Quaternion();
        const _mat4 = new THREE.Matrix4();
        const _scale1 = new THREE.Vector3(1, 1, 1);

        const pushStrut = (target: THREE.BufferGeometry[], x1: number, y1: number, z1: number, x2: number, y2: number, z2: number, radius: number, radialSegs = 4) => {
            _pA.set(x1, y1, z1);
            _pB.set(x2, y2, z2);
            _dir.subVectors(_pB, _pA);
            const len = _dir.length();
            if (len < 0.001) return;
            _mid.addVectors(_pA, _pB).multiplyScalar(0.5);
            _quat.setFromUnitVectors(_upY, _dir.normalize());
            _mat4.compose(_mid, _quat, _scale1);
            const g = new THREE.CylinderGeometry(radius, radius, len, radialSegs, 1, true);
            g.applyMatrix4(_mat4);
            target.push(g);
        };

        // 1. Central concrete pedestal
        const basePedestal = new THREE.BoxGeometry(4.4, 1.8, 4.4);
        basePedestal.translate(0, 0.9, 0);
        concreteGeos.push(basePedestal);

        // 2. Slender triangular steel lattice tower (y = 1.8 -> 50.0m, 16 tiers)
        const latticeBottomY = 1.8;
        const latticeTopY = 50.0;
        const tiers = 16;
        const tierH = (latticeTopY - latticeBottomY) / tiers;
        const legAngles = [Math.PI / 2, Math.PI / 2 + (2 * Math.PI) / 3, Math.PI / 2 + (4 * Math.PI) / 3];

        const radiusAtY = (y: number) => {
            const t = (y - latticeBottomY) / (latticeTopY - latticeBottomY);
            return THREE.MathUtils.lerp(1.45, 0.72, t);
        };

        for (let tier = 0; tier < tiers; tier++) {
            const y0 = latticeBottomY + tier * tierH;
            const y1 = y0 + tierH;
            const r0 = radiusAtY(y0);
            const r1 = radiusAtY(y1);

            for (let k = 0; k < 3; k++) {
                const a0 = legAngles[k];
                const a1 = legAngles[(k + 1) % 3];

                const x00 = Math.cos(a0) * r0, z00 = Math.sin(a0) * r0;
                const x01 = Math.cos(a0) * r1, z01 = Math.sin(a0) * r1;
                const x10 = Math.cos(a1) * r0, z10 = Math.sin(a1) * r0;
                const x11 = Math.cos(a1) * r1, z11 = Math.sin(a1) * r1;

                // Vertical corner leg
                pushStrut(steelGeos, x00, y0, z00, x01, y1, z01, 0.12, 5);
                // Horizontal rung
                pushStrut(steelGeos, x01, y1, z01, x11, y1, z11, 0.06, 4);
                // Cross-bracing X-diagonals
                pushStrut(steelGeos, x00, y0, z00, x11, y1, z11, 0.045, 4);
                pushStrut(steelGeos, x10, y0, z10, x01, y1, z01, 0.045, 4);
            }
        }

        // Transmitter equipment platforms / rings near top of lattice
        const platHeights = [46.0, 50.0, 56.0];
        for (let i = 0; i < platHeights.length; i++) {
            const py = platHeights[i];
            const ring = new THREE.CylinderGeometry(1.15 - i * 0.18, 1.15 - i * 0.18, 0.22, 8);
            ring.translate(0, py, 0);
            steelGeos.push(ring);
        }

        // 3. Red-and-white striped broadcast antenna spire (y = 50 -> 68m)
        const spireBands = 6;
        const spireBottomY = 50.0;
        const spireHeight = 18.0;
        const bandH = spireHeight / spireBands;
        for (let b = 0; b < spireBands; b++) {
            const by0 = spireBottomY + b * bandH;
            const byMid = by0 + bandH * 0.5;
            const rBot = THREE.MathUtils.lerp(0.55, 0.20, b / spireBands);
            const rTop = THREE.MathUtils.lerp(0.55, 0.16, (b + 1) / spireBands);
            const bandGeo = new THREE.CylinderGeometry(rTop, rBot, bandH, 8);
            bandGeo.translate(0, byMid, 0);
            if (b % 2 === 0) redGeos.push(bandGeo);
            else whiteGeos.push(bandGeo);
        }

        // 4. 15 Taut Guy-Wires (3 radial directions × 5 attachment heights) anchored in concrete foundations!
        // Angles: 90° (S), 210° (NW), 330° (NE) — stays clear of the north compound gate at z = -30
        const anchorColliders: Array<{ type: ColliderType; size: THREE.Vector3; offset?: THREE.Vector3 }> = [
            { type: ColliderType.BOX, size: new THREE.Vector3(4.8, 68, 4.8) }
        ];
        const guyAngles = [Math.PI / 2, (7 * Math.PI) / 6, (11 * Math.PI) / 6];
        const guyConfigs: Array<{ attachY: number; anchorDist: number }> = [
            { attachY: 12.0, anchorDist: 16.0 },
            { attachY: 22.0, anchorDist: 16.0 },
            { attachY: 34.0, anchorDist: 26.0 },
            { attachY: 46.0, anchorDist: 26.0 },
            { attachY: 57.5, anchorDist: 26.0 }
        ];

        for (let d = 0; d < guyAngles.length; d++) {
            const ang = guyAngles[d];
            const cosA = Math.cos(ang);
            const sinA = Math.sin(ang);

            // Concrete anchor blocks (inner at r=16m, outer at r=26m)
            const blockRadii = [16.0, 26.0];
            for (let br = 0; br < blockRadii.length; br++) {
                const dist = blockRadii[br];
                const bx = cosA * dist;
                const bz = sinA * dist;
                const block = new THREE.BoxGeometry(2.2, 1.4, 2.2);
                block.rotateY(-ang);
                block.translate(bx, 0.7, bz);
                concreteGeos.push(block);

                // Steel anchor bracket protruding toward the mast
                const bracket = new THREE.BoxGeometry(0.45, 0.6, 0.45);
                bracket.translate(bx - cosA * 0.5, 1.5, bz - sinA * 0.5);
                steelGeos.push(bracket);

                anchorColliders.push({
                    type: ColliderType.BOX,
                    size: new THREE.Vector3(2.4, 1.8, 2.4),
                    offset: new THREE.Vector3(bx, 0, bz)
                });
            }

            // 5 taut guy-wires along this radial line (total 3 × 5 = 15 wires)
            for (let w = 0; w < guyConfigs.length; w++) {
                const cfg = guyConfigs[w];
                const rMast = cfg.attachY <= latticeTopY ? radiusAtY(cfg.attachY) : 0.45;
                const ax = cosA * (cfg.anchorDist - 0.5);
                const az = sinA * (cfg.anchorDist - 0.5);
                const mx = cosA * rMast;
                const mz = sinA * rMast;
                pushStrut(wireGeos, mx, cfg.attachY, mz, ax, 1.45, az, 0.045, 4);
            }
        }

        // Merge & add static meshes
        const concreteMesh = new THREE.Mesh(BufferGeometryUtils.mergeGeometries(concreteGeos), MATERIALS.concrete);
        concreteMesh.castShadow = true;
        concreteMesh.receiveShadow = true;
        group.add(concreteMesh);

        const steelMesh = new THREE.Mesh(BufferGeometryUtils.mergeGeometries(steelGeos), MATERIALS.steel || MATERIALS.mast);
        steelMesh.castShadow = true;
        steelMesh.receiveShadow = true;
        group.add(steelMesh);

        const wireMat = MATERIALS.blackMetal || MATERIALS.steel;
        const wireMesh = new THREE.Mesh(BufferGeometryUtils.mergeGeometries(wireGeos), wireMat);
        wireMesh.castShadow = false;
        group.add(wireMesh);

        const redMat = new THREE.MeshStandardMaterial({ color: 0xcc2222, roughness: 0.45, metalness: 0.25 });
        const redMesh = new THREE.Mesh(BufferGeometryUtils.mergeGeometries(redGeos), redMat);
        redMesh.castShadow = true;
        group.add(redMesh);

        const whiteMat = new THREE.MeshStandardMaterial({ color: 0xeeeeee, roughness: 0.45, metalness: 0.15 });
        const whiteMesh = new THREE.Mesh(BufferGeometryUtils.mergeGeometries(whiteGeos), whiteMat);
        whiteMesh.castShadow = true;
        group.add(whiteMesh);

        // 5. Multi-tier red aircraft warning lights along the mast height + rotating top beacon hub
        const lampMat = new THREE.MeshBasicMaterial({ color: 0xff2211 });
        const tierLightHeights = [22.0, 38.0, 50.5];
        const tierLampGeo = new THREE.SphereGeometry(0.32, 6, 6);
        for (let t = 0; t < tierLightHeights.length; t++) {
            const ly = tierLightHeights[t];
            const lr = radiusAtY(Math.min(ly, latticeTopY)) + 0.35;
            for (let k = 0; k < 3; k++) {
                const la = legAngles[k];
                const lamp = new THREE.Mesh(tierLampGeo, lampMat);
                lamp.position.set(Math.cos(la) * lr, ly, Math.sin(la) * lr);
                group.add(lamp);
            }
        }

        const lightHub = new THREE.Group();
        lightHub.name = "mastWarningLights";
        lightHub.position.y = 68.2;

        // Single large rotating & strongly blinking top red aviation beacon (no small side lamps!)
        const topBeaconMat = new THREE.MeshStandardMaterial({
            color: 0xff2211,
            emissive: 0xff1100,
            emissiveIntensity: 6.5,
            roughness: 0.2,
            metalness: 0.1
        });
        const topBeacon = new THREE.Mesh(new THREE.SphereGeometry(0.68, 10, 10), topBeaconMat);
        topBeacon.userData.needsLogicalLight = true;
        topBeacon.userData.lightColor = 0xff1100;
        topBeacon.userData.lightIntensity = 220.0;
        topBeacon.userData.lightDistance = 140.0;
        lightHub.add(topBeacon);

        // Twin opposite rotating red searchlight beams attached to the beacon hub so rotation is unmistakable
        const beamMat = new THREE.MeshBasicMaterial({
            color: 0xff2200,
            transparent: true,
            opacity: 0.42,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
            side: THREE.DoubleSide
        });
        for (const dir of [-1, 1]) {
            const beamGeo = new THREE.ConeGeometry(2.2, 11.0, 10, 1, true);
            beamGeo.translate(0, -5.5, 0);
            beamGeo.rotateZ(dir * Math.PI * 0.5);
            const beam = new THREE.Mesh(beamGeo, beamMat);
            lightHub.add(beam);
        }

        group.add(lightHub);
        group.userData.colliders = anchorColliders;
        group.userData.pulsingBeaconMat = topBeaconMat;
        group.userData.pulsingBeamMat = beamMat;
        group.userData.rotatingHub = lightHub;

        return GeneratorUtils.freeze(group, ["mastWarningLights"]);
    },

    createTrainTunnel: (points: THREE.Vector3[]) => {
        if (!points || points.length < 2) return new THREE.Group();

        const tunnelWidthOuter = 16;
        const tunnelHeightWalls = 7;
        const tunnelArchRise = 5;
        const tunnelThickness = 2.2;
        const tunnelDepth = 30;

        const start = points[0];
        const end = points[points.length - 1];
        const mid = _v1.copy(start).add(end).multiplyScalar(0.5);

        const tunnelGroup = new THREE.Group();
        tunnelGroup.position.copy(mid);
        tunnelGroup.lookAt(end);

        const halfWidthO = tunnelWidthOuter / 2;
        const controlPointY_O = tunnelHeightWalls + (tunnelArchRise * 2);

        const archShape = new THREE.Shape();
        archShape.moveTo(-halfWidthO, 0);
        archShape.lineTo(-halfWidthO, tunnelHeightWalls);
        archShape.quadraticCurveTo(0, controlPointY_O, halfWidthO, tunnelHeightWalls);
        archShape.lineTo(halfWidthO, 0);
        archShape.lineTo(-halfWidthO, 0);

        const halfWidthI = halfWidthO - tunnelThickness;
        const wallHeightI = tunnelHeightWalls;
        const controlPointY_I = controlPointY_O - tunnelThickness;

        const holePath = new THREE.Path();
        holePath.moveTo(halfWidthI, 0);
        holePath.lineTo(halfWidthI, wallHeightI);
        holePath.quadraticCurveTo(0, controlPointY_I, -halfWidthI, wallHeightI);
        holePath.lineTo(-halfWidthI, 0);
        holePath.lineTo(halfWidthI, 0);

        archShape.holes.push(holePath);

        const archGeo = new THREE.ExtrudeGeometry(archShape, { depth: tunnelDepth, steps: 1, bevelEnabled: false });
        archGeo.translate(0, 0, -tunnelDepth / 2);

        // Cobblestone masonry material with bump map
        const cobbleTex = getCobblestoneTexture();
        const tunnelMat = new THREE.MeshStandardMaterial({
            map: cobbleTex || undefined,
            bumpMap: cobbleTex || undefined,
            bumpScale: 0.45,
            color: cobbleTex ? 0xd8dce0 : 0x62666c,
            roughness: 0.88,
            metalness: 0.08,
            side: THREE.DoubleSide
        });

        const mesh = new THREE.Mesh(archGeo, tunnelMat);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        tunnelGroup.add(mesh);

        // Raised keystone / voussoir stone arch collars on both portals
        const collarGeos: THREE.BufferGeometry[] = [];
        for (const zSign of [-1, 1]) {
            const zPos = zSign * (tunnelDepth * 0.5 + 0.15);
            const steps = 11;
            for (let i = 0; i <= steps; i++) {
                // Front mouth (-Z) is partially collapsed: omit top-center arch stones (i = 4, 5, 6)
                // and tilt adjacent broken voussoirs so rubble visibly came from the fallen arch crown!
                const isFrontMouth = zPos < 0;
                if (isFrontMouth && (i === 4 || i === 5 || i === 6)) continue;

                const t = i / steps;
                const mt = 1 - t;
                const bx = mt * mt * (-halfWidthO + 1.0) + 2 * mt * t * 0 + t * t * (halfWidthO - 1.0);
                const by = mt * mt * tunnelHeightWalls + 2 * mt * t * (controlPointY_O - 0.6) + t * t * tunnelHeightWalls;
                const stone = new THREE.BoxGeometry(i === 5 ? 1.55 : 1.25, i === 5 ? 1.85 : 1.45, 0.75);
                const ang = Math.atan2(by - tunnelHeightWalls, bx) - Math.PI / 2;
                const fractureTilt = isFrontMouth && (i === 3 || i === 7) ? (i === 3 ? -0.35 : 0.35) : 0;
                const fractureDrop = isFrontMouth && (i === 3 || i === 7) ? -0.25 : 0;
                stone.rotateZ(ang * 0.7 + fractureTilt);
                stone.translate(bx, by - 0.1 + fractureDrop, zPos);
                collarGeos.push(stone);
            }
        }
        const collarMat = new THREE.MeshStandardMaterial({
            color: 0x55585e,
            roughness: 0.92,
            metalness: 0.05
        });
        const collarMesh = new THREE.Mesh(BufferGeometryUtils.mergeGeometries(collarGeos), collarMat);
        collarMesh.castShadow = true;
        collarMesh.receiveShadow = true;
        tunnelGroup.add(collarMesh);

        // Gravel trackbed floor
        const floorGeo = new THREE.PlaneGeometry(1, 1);
        const floor = new THREE.Mesh(floorGeo, MATERIALS.gravel);
        floor.scale.set(halfWidthI * 2, tunnelDepth, 1);
        floor.rotation.x = -Math.PI / 2;
        floor.position.y = 0.02;
        floor.receiveShadow = true;
        tunnelGroup.add(floor);

        // Collapsed rockslide / rubble mound blocking the player-facing mouth of the tunnel!
        const rubbleGeos: THREE.BufferGeometry[] = [];
        const rubbleSpecs: Array<[number, number, number, number, number, number, number]> = [
            // Core heavy mound
            [0.0, 1.9, -11.5, 4.4, 2.7, 3.2, 0.25],
            [-3.2, 1.5, -12.1, 2.8, 2.1, 2.6, -0.4],
            [3.1, 1.6, -11.8, 2.9, 2.2, 2.5, 0.35],
            [-1.3, 3.4, -10.8, 2.4, 1.9, 2.2, 0.6],
            [1.6, 3.1, -11.0, 2.2, 1.7, 2.1, -0.5],
            [0.2, 4.5, -10.2, 1.9, 1.4, 1.8, 0.15],
            // Forward spilled boulders near track entrance
            [-4.1, 0.85, -14.2, 1.6, 1.1, 1.4, 0.7],
            [-1.6, 0.9, -14.9, 1.5, 1.15, 1.3, -0.3],
            [1.2, 0.75, -15.2, 1.4, 0.95, 1.3, 0.9],
            [3.7, 0.95, -14.4, 1.7, 1.2, 1.5, -0.6],
            [-0.2, 1.25, -13.9, 1.8, 1.2, 1.6, 0.4],
            [2.4, 2.1, -12.8, 1.5, 1.2, 1.4, -0.8],
            [-2.6, 2.0, -13.1, 1.4, 1.1, 1.3, 0.55],
        ];
        for (let i = 0; i < rubbleSpecs.length; i++) {
            const [rx, ry, rz, sx, sy, sz, rotY] = rubbleSpecs[i];
            const rg = new THREE.DodecahedronGeometry(1.0, 0);
            rg.scale(sx, sy, sz);
            rg.rotateY(rotY);
            rg.translate(rx, ry, rz);
            rubbleGeos.push(rg);
        }
        const rubbleMesh = new THREE.Mesh(BufferGeometryUtils.mergeGeometries(rubbleGeos), MATERIALS.stone);
        rubbleMesh.castShadow = true;
        rubbleMesh.receiveShadow = true;
        tunnelGroup.add(rubbleMesh);

        // Dark void backing behind collapse so you never see sky through the far end
        const voidBack = new THREE.Mesh(
            new THREE.PlaneGeometry(halfWidthI * 2, tunnelHeightWalls + tunnelArchRise),
            new THREE.MeshBasicMaterial({ color: 0x050608, side: THREE.DoubleSide })
        );
        voidBack.position.set(0, (tunnelHeightWalls + tunnelArchRise) * 0.5, 12.0);
        tunnelGroup.add(voidBack);

        // Solid collider across the collapsed mouth so the player cannot walk through
        tunnelGroup.userData.colliders = [
            { type: ColliderType.BOX, size: new THREE.Vector3(halfWidthI * 2, 6, 4.5), offset: new THREE.Vector3(0, 3, -12.5) }
        ];

        return GeneratorUtils.freeze(tunnelGroup);
    },



    createSmu: () => {
        const group = new THREE.Group();

        // Materials: Classic Swedish Falu-red vertical planks, moss-green standing-seam roof, white trim, dark glass
        const wallMat = MATERIALS.redPlanks.clone();
        wallMat.color.setHex(0xb8332a);
        const roofMat = patchWinterSnowMaterial(new THREE.MeshStandardMaterial({
            color: 0x4f6d48, // Iconic moss-green metal roof from reference photo
            roughness: 0.58,
            metalness: 0.32
        }), { threshold: 0.32, softness: 0.22, strength: 0.94 });
        const trimMat = new THREE.MeshStandardMaterial({ color: 0xeeefe9, roughness: 0.72, metalness: 0.05 });
        const glassMat = new THREE.MeshStandardMaterial({ color: 0x1a2630, roughness: 0.18, metalness: 0.65 });
        const doorMat = new THREE.MeshStandardMaterial({ color: 0x0e3b24, roughness: 0.6, metalness: 0.2 });
        const stoneMat = MATERIALS.stone;
        const grassMat = new THREE.MeshStandardMaterial({ color: 0x465c36, roughness: 0.95 });
        const lampPostMat = MATERIALS.blackMetal;

        const redGeos: THREE.BufferGeometry[] = [];
        const roofGeos: THREE.BufferGeometry[] = [];
        const trimGeos: THREE.BufferGeometry[] = [];
        const glassGeos: THREE.BufferGeometry[] = [];

        // Helper: triangular gable prism (ridge running along Z)
        const makeGablePrism = (w: number, h: number, d: number, cx: number, cyBase: number, cz: number): THREE.BufferGeometry => {
            const s = new THREE.Shape();
            s.moveTo(-w / 2, 0);
            s.lineTo(w / 2, 0);
            s.lineTo(0, h);
            s.closePath();
            const g = new THREE.ExtrudeGeometry(s, { depth: d, bevelEnabled: false });
            g.translate(cx, cyBase, cz - d / 2);
            return g;
        };

        // Helper: pitched roof slab pair + white fascia trim along gable edges
        const addGableRoof = (w: number, wallH: number, ridgeH: number, d: number, cx: number, cz: number, overX = 0.7, overZ = 0.7) => {
            const halfW = w / 2 + overX;
            const slopeLen = Math.hypot(halfW, ridgeH + (overX / (w / 2)) * ridgeH);
            const angle = Math.atan2(ridgeH, w / 2);
            const fullD = d + overZ * 2;
            const slabThick = 0.28;

            const leftSlab = new THREE.BoxGeometry(slopeLen, slabThick, fullD);
            leftSlab.rotateZ(angle);
            leftSlab.translate(cx - halfW * 0.5, wallH + ridgeH * 0.5 + 0.08, cz);
            roofGeos.push(leftSlab);

            const rightSlab = new THREE.BoxGeometry(slopeLen, slabThick, fullD);
            rightSlab.rotateZ(-angle);
            rightSlab.translate(cx + halfW * 0.5, wallH + ridgeH * 0.5 + 0.08, cz);
            roofGeos.push(rightSlab);

            // White gable fascia boards on front (+Z) and back (-Z)
            for (const fz of [cz + d / 2 + overZ - 0.1, cz - d / 2 - overZ + 0.1]) {
                const fl = new THREE.BoxGeometry(slopeLen, 0.36, 0.18);
                fl.rotateZ(angle);
                fl.translate(cx - halfW * 0.5, wallH + ridgeH * 0.5 + 0.04, fz);
                trimGeos.push(fl);
                const fr = new THREE.BoxGeometry(slopeLen, 0.36, 0.18);
                fr.rotateZ(-angle);
                fr.translate(cx + halfW * 0.5, wallH + ridgeH * 0.5 + 0.04, fz);
                trimGeos.push(fr);
            }
        };

        // Helper: classic Swedish white-framed paned window
        const addWindow = (wx: number, wy: number, wz: number, ww = 1.6, wh = 1.7, rotY = 0) => {
            const m = new THREE.Matrix4().makeRotationY(rotY).setPosition(wx, wy, wz);
            const frame = new THREE.BoxGeometry(ww + 0.36, wh + 0.36, 0.16);
            frame.applyMatrix4(m);
            trimGeos.push(frame);
            const pane = new THREE.BoxGeometry(ww, wh, 0.22);
            pane.applyMatrix4(m);
            glassGeos.push(pane);
            const mullV = new THREE.BoxGeometry(0.1, wh, 0.26);
            mullV.applyMatrix4(m);
            trimGeos.push(mullV);
            const mullH = new THREE.BoxGeometry(ww, 0.1, 0.26);
            mullH.applyMatrix4(m);
            trimGeos.push(mullH);
        };

        // Helper: signature diamond/rhombus attic & clerestory window
        const addDiamondWindow = (wx: number, wy: number, wz: number, sz = 0.95) => {
            const frame = new THREE.BoxGeometry(sz + 0.32, sz + 0.32, 0.18);
            frame.rotateZ(Math.PI / 4);
            frame.translate(wx, wy, wz);
            trimGeos.push(frame);
            const pane = new THREE.BoxGeometry(sz * 0.85, sz * 0.85, 0.24);
            pane.rotateZ(Math.PI / 4);
            pane.translate(wx, wy, wz);
            glassGeos.push(pane);
        };

        // 1. LEFT FORWARD WING (x: -14, width: 12, depth: 22, protruding to +Z)
        const leftWing = new THREE.BoxGeometry(12, 4.2, 22);
        leftWing.translate(-14, 2.1, 3);
        redGeos.push(leftWing);
        redGeos.push(makeGablePrism(12, 2.8, 22, -14, 4.2, 3));
        addGableRoof(12, 4.2, 2.8, 22, -14, 3);
        for (const wx of [-18.2, -15.4, -12.6, -9.8]) addWindow(wx, 2.2, 14.02, 1.5, 1.65, 0);
        addDiamondWindow(-14, 5.45, 14.02, 0.9);

        // 2. RIGHT FORWARD WING (x: +14, width: 14, depth: 22, slightly broader like reference)
        const rightWing = new THREE.BoxGeometry(14, 4.2, 22);
        rightWing.translate(14, 2.1, 4);
        redGeos.push(rightWing);
        redGeos.push(makeGablePrism(14, 3.0, 22, 14, 4.2, 4));
        addGableRoof(14, 4.2, 3.0, 22, 14, 4);
        for (const wx of [9.0, 12.3, 15.6, 18.9]) addWindow(wx, 2.2, 15.02, 1.7, 1.75, 0);
        addDiamondWindow(14, 5.6, 15.02, 1.05);

        // 3. CENTRAL LOW ENTRANCE HALL (connects both wings, recessed front)
        const centerHall = new THREE.BoxGeometry(17, 4.3, 14);
        centerHall.translate(0, 2.15, -1.5);
        redGeos.push(centerHall);
        // Low moss-green front roof slope over entrance hall
        const hallRoof = new THREE.BoxGeometry(17.8, 0.3, 10.5);
        hallRoof.rotateX(0.32);
        hallRoof.translate(0, 5.2, 1.8);
        roofGeos.push(hallRoof);
        // Entrance windows flanking the porch
        for (const wx of [-6.0, -3.7, 3.7, 6.0]) addWindow(wx, 2.2, 5.52, 1.35, 1.6, 0);

        // White front porch canopy with two white columns & dark green double doors
        const porchRoofL = new THREE.BoxGeometry(3.2, 0.24, 3.6);
        porchRoofL.rotateZ(0.42);
        porchRoofL.translate(-1.3, 4.15, 6.9);
        roofGeos.push(porchRoofL);
        const porchRoofR = new THREE.BoxGeometry(3.2, 0.24, 3.6);
        porchRoofR.rotateZ(-0.42);
        porchRoofR.translate(1.3, 4.15, 6.9);
        roofGeos.push(porchRoofR);
        const porchGable = new THREE.Shape();
        porchGable.moveTo(-2.5, 0); porchGable.lineTo(2.5, 0); porchGable.lineTo(0, 1.15); porchGable.closePath();
        const pGeo = new THREE.ExtrudeGeometry(porchGable, { depth: 0.24, bevelEnabled: false });
        pGeo.translate(0, 3.45, 8.35);
        trimGeos.push(pGeo);
        for (const px of [-2.15, 2.15]) {
            const col = new THREE.BoxGeometry(0.36, 3.55, 0.36);
            col.translate(px, 1.78, 8.2);
            trimGeos.push(col);
        }
        const entryDoor = new THREE.Mesh(new THREE.BoxGeometry(2.6, 3.1, 0.22), doorMat);
        entryDoor.position.set(0, 1.55, 5.55);
        group.add(entryDoor);

        // 4. RAISED CENTRAL ASSEMBLY HALL (behind entrance hall, ridge running along X)
        const upperHall = new THREE.BoxGeometry(30, 8.2, 18);
        upperHall.translate(0, 4.1, -13);
        redGeos.push(upperHall);
        // Long green roof pitched front & back
        const uhRoofF = new THREE.BoxGeometry(31.4, 0.35, 11.2);
        uhRoofF.rotateX(0.3);
        uhRoofF.translate(0, 9.6, -8.5);
        roofGeos.push(uhRoofF);
        const uhRoofB = new THREE.BoxGeometry(31.4, 0.35, 11.2);
        uhRoofB.rotateX(-0.3);
        uhRoofB.translate(0, 9.6, -17.5);
        roofGeos.push(uhRoofB);
        // Iconic row of 4 diamond clerestory windows on the raised hall front face!
        for (const dx of [-7.8, -2.6, 2.6, 7.8]) addDiamondWindow(dx, 7.1, -3.96, 0.92);

        // 5. White vertical corner trim boards on wings
        const corners: Array<[number, number, number]> = [
            [-20.0, 2.1, 14.0], [-8.0, 2.1, 14.0],
            [7.0, 2.1, 15.0], [21.0, 2.1, 15.0]
        ];
        for (const [cx, cy, cz] of corners) {
            const c = new THREE.BoxGeometry(0.38, 4.3, 0.38);
            c.translate(cx, cy, cz);
            trimGeos.push(c);
        }

        // Merge structural geometry buckets (normalize indexed/non-indexed for ExtrudeGeometry compatibility)
        const mergeNormalized = (geos: THREE.BufferGeometry[]): THREE.BufferGeometry => {
            const normalized = geos.map(g => (g.index ? g.toNonIndexed() : g));
            return BufferGeometryUtils.mergeGeometries(normalized, false);
        };

        const redMesh = new THREE.Mesh(mergeNormalized(redGeos), wallMat);
        redMesh.castShadow = true; redMesh.receiveShadow = true; group.add(redMesh);

        const roofMesh = new THREE.Mesh(mergeNormalized(roofGeos), roofMat);
        roofMesh.castShadow = true; roofMesh.receiveShadow = true; group.add(roofMesh);

        const trimMesh = new THREE.Mesh(mergeNormalized(trimGeos), trimMat);
        trimMesh.castShadow = true; group.add(trimMesh);

        const glassMesh = new THREE.Mesh(mergeNormalized(glassGeos), glassMat);
        group.add(glassMesh);

        // 6. Low courtyard lawn & rustic Swedish dry-stone wall in front of entrance (matches reference photo!)
        const lawn = new THREE.Mesh(new THREE.BoxGeometry(15.5, 0.14, 7.5), grassMat);
        lawn.position.set(0, 0.07, 9.2);
        lawn.receiveShadow = true;
        group.add(lawn);

        const wallGeos: THREE.BufferGeometry[] = [];
        for (let i = 0; i < 12; i++) {
            const wx = -6.8 + i * 1.24;
            if (Math.abs(wx) < 1.3) continue; // open walkway gap
            const st = new THREE.DodecahedronGeometry(0.62, 0);
            st.scale(1.15, 0.65, 0.85);
            st.translate(wx, 0.42, 13.0 + Math.sin(i * 1.7) * 0.18);
            wallGeos.push(st);
        }
        const stoneWall = new THREE.Mesh(BufferGeometryUtils.mergeGeometries(wallGeos), stoneMat);
        stoneWall.castShadow = true; stoneWall.receiveShadow = true; group.add(stoneWall);

        // 7. Two classic black outdoor courtyard lamp posts
        for (const lx of [-4.6, 4.6]) {
            const post = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.14, 3.8, 6), lampPostMat);
            post.position.set(lx, 1.9, 10.6);
            post.castShadow = true;
            group.add(post);
            const globe = new THREE.Mesh(new THREE.SphereGeometry(0.28, 6, 6), new THREE.MeshBasicMaterial({ color: 0xffe4aa }));
            globe.position.set(lx, 3.95, 10.6);
            group.add(globe);
        }

        group.userData.colliders = [
            { type: ColliderType.BOX, size: new THREE.Vector3(42, 10, 38), offset: new THREE.Vector3(0, 0, -2) }
        ];
        group.userData.effects = [
            { type: EffectType.FIRE, smoke: true, intensity: 120, distance: 35, onRoof: true }
        ];

        return GeneratorUtils.freeze(group);
    },

    createCampfire: (scale: number = 1.0) => {
        const group = new THREE.Group();
        group.scale.setScalar(scale);

        const ash = new THREE.Mesh(new THREE.CircleGeometry(0.8, 8), MATERIALS.ash);
        ash.rotation.x = -Math.PI / 2;
        ash.position.y = 0.05;
        ash.receiveShadow = true;
        group.add(ash);

        for (let i = 0; i < 10; i++) {
            const s = new THREE.Mesh(new THREE.DodecahedronGeometry(1, 0), MATERIALS.stone);
            const angle = (i / 10) * Math.PI * 2;
            const r = 0.9 + (Math.random() - 0.5) * 0.1;
            s.scale.setScalar(0.25);
            s.position.set(Math.cos(angle) * r, 0.15, Math.sin(angle) * r);
            s.rotation.set(Math.random() * Math.PI, Math.random() * Math.PI, Math.random() * Math.PI);
            s.castShadow = true;
            s.receiveShadow = true;
            group.add(s);
        }

        for (let i = 0; i < 4; i++) {
            const log = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 8), MATERIALS.treeTrunk);
            log.scale.set(0.12, 1.4, 0.12);
            log.rotation.set((Math.random() - 0.5) * 0.2, (i / 4) * Math.PI * 2 + (Math.random() * 0.2), Math.PI / 2);
            log.position.y = 0.25;
            log.castShadow = true;
            log.receiveShadow = true;
            group.add(log);
        }

        group.userData.isFire = true;
        group.userData.effects = [
            { type: SubEffectType.LIGHT, color: 0xff7722, intensity: 30 * scale, distance: 40 * scale, offset: new THREE.Vector3(0, 1, 0), flicker: true },
            { type: SubEffectType.EMITTER, particle: FXParticleType.CAMPFIRE_FLAME, interval: 60, count: 1, offset: new THREE.Vector3(0, 0, 0), spread: 0.5, color: 0xffaa00 },
            { type: SubEffectType.EMITTER, particle: FXParticleType.CAMPFIRE_SPARK, interval: 100, count: 1, offset: new THREE.Vector3(0, 1, 0), spread: 0.8, color: 0xffdd00 },
            { type: SubEffectType.EMITTER, particle: FXParticleType.CAMPFIRE_SMOKE, interval: 200, count: 1, offset: new THREE.Vector3(0, 2, 0), spread: 0.4 }
        ];

        group.userData.colliders = [
            { type: ColliderType.SPHERE, radius: 0.8 * scale }
        ];

        return GeneratorUtils.freeze(group);
    }
};
